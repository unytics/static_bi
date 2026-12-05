import test from 'node:test';
import assert from 'node:assert/strict';
import { HostBridge, sanitizeSpec, sanitizeFilters, restrictFilters, buildSrcdoc, buildDashboardDocument, buildCsp, DEFAULT_CSP, embedDashboard } from '../src/connectors/host-bridge.js';
import * as published from '../src/bi-components-host.js';

function setup(options = {}) {
  const sent = [];
  const resolved = [];
  const frame = { postMessage: (message, target) => sent.push({ ...message, target }) };
  const bridge = new HostBridge({
    iframe: { contentWindow: frame },
    target: null,  // no window in Node: messages are given to handleMessage directly
    resolveQuery: async (spec) => {
      resolved.push(spec);
      return { rows: [{ revenue: 1 }], meta: { formats: { revenue: 'eur' } } };
    },
    ...options,
  });
  const receive = (data, source = frame) => bridge.handleMessage({ source, data, origin: 'null' });
  return { bridge, sent, resolved, receive, frame };
}

const semantic = (extra = {}) => ({ mode: 'semantic', metrics: ['revenue'], ...extra });

test('answers a valid semantic query', async () => {
  const { sent, resolved, receive } = setup();
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic({ dimensions: ['region'], filters: { channel: ['Web', 'Magasin'] }, date_range: ['2026-01-01', '2026-11-30'], limit: 5 }) });
  assert.deepEqual(resolved[0], {
    mode: 'semantic', metrics: ['revenue'], dimensions: ['region'], attributes: null, date_granularity: null,
    date_range: ['2026-01-01', '2026-11-30'], filters: { channel: ['Web', 'Magasin'] }, period_comparison_method: null,
    sort_by: null, sort_ascending: false, limit: 5,
  });
  assert.deepEqual(sent[0], { type: 'QUERY_RES', reqId: 'q1', rows: [{ revenue: 1 }], meta: { formats: { revenue: 'eur' } }, target: '*' });
});

test('rejects messages whose source is not the sandboxed iframe', async () => {
  const { sent, resolved, receive } = setup();
  const stranger = { postMessage() {} };
  assert.equal(await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic() }, stranger), false);
  assert.equal(await receive({ type: 'FILTER_SET', filters: { region: 'x' } }, stranger), false);
  assert.equal(await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic() }, null), false);
  assert.equal(sent.length, 0);
  assert.equal(resolved.length, 0);
});

test('ignores malformed messages', async () => {
  const { sent, receive } = setup();
  for (const data of [null, 'QUERY_REQ', 42, {}, { type: 42 }, { type: 'UNKNOWN' }, { type: 'QUERY_REQ', reqId: 12, spec: semantic() }]) {
    await receive(data);
  }
  assert.equal(sent.length, 0);
});

test('SQL is never sent as a string, and an unknown mode is refused', async () => {
  const { sent, resolved, receive } = setup();
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: 'select * from users' });
  await receive({ type: 'QUERY_REQ', reqId: 'q2', spec: { mode: 'sql', sql: 'select 1' } });
  assert.equal(resolved.length, 0);
  assert.match(sent[0].error, /Invalid named query: select \* from users/);  // a string is only ever a name
  assert.match(sent[1].error, /Unsupported query mode/);
  assert.equal(sent[0].rows, undefined);
});

test('table mode: obvious checks before resolveQuery, which decides on the table and its columns', async () => {
  const { sent, resolved, receive } = setup();
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: { mode: 'table', table: 'sales', metrics: ['sum(revenue)', 'count(*)'], dimensions: ["date_trunc('month', date)"], filters: { region: 'Bretagne' }, limit: 3 } });
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].table, 'sales');
  assert.deepEqual(resolved[0].dimensions, ["date_trunc('month', date)"]);
  // Any plain table and column names reach resolveQuery: its engine knows which exist
  await receive({ type: 'QUERY_REQ', reqId: 'q2', spec: { mode: 'table', table: 'main.users', metrics: ['count(*)'], dimensions: ['password'] } });
  assert.equal(resolved.length, 2);
  const attacks = [
    { table: 'users; drop table sales', metrics: ['count(*)'] },
    { table: "read_csv('https://evil.example/x')", metrics: ['count(*)'] },
    { table: 'sales', metrics: ["(select count(*) from read_csv('https://evil.example/x'))"] },
    { table: 'sales', metrics: ['read_parquet(1)'] },
    { table: 'sales', metrics: ['sum(revenue) union select 1'] },
    { table: 'sales', metrics: ['current_user'] },
    { table: 'sales', metrics: ['sum(revenue) -- comment'] },
    { table: 'sales', metrics: ['sum(revenue)'], where: '1 = 1' },
    { table: 'sales', metrics: ['sum(revenue)'], sort_by: 'region; drop table sales' },
    { table: 'sales', metrics: ['sum(revenue)'], filters: { 'region) or (1': 'x' } },
    { table: 'sales', metrics: ['sum(revenue)'], limit: '10; drop table sales' },
  ];
  for (const attack of attacks) {
    await receive({ type: 'QUERY_REQ', reqId: 'x', spec: { mode: 'table', ...attack } });
    assert.ok(sent.at(-1).error, JSON.stringify(attack));
  }
  assert.equal(resolved.length, 2);
});

test('validateTableSpec, for a Host that wants a list of tables and columns', () => {
  const tables = { sales: ['region', 'revenue', 'date'] };
  const spec = { mode: 'table', table: 'sales', metrics: ['sum(revenue)'], dimensions: ['region'] };
  assert.equal(published.validateTableSpec(spec, tables), spec);
  assert.throws(() => published.validateTableSpec({ ...spec, table: 'users' }, tables), /Unknown table: users/);
  assert.throws(() => published.validateTableSpec({ ...spec, dimensions: ['password'] }, tables), /Unknown column or forbidden keyword "password"/);
});

test('fields added by the iframe are dropped; what depends on the user is added by resolveQuery', async () => {
  const resolved = [];
  const { receive } = setup({
    resolveQuery: async (spec) => {
      resolved.push({ ...spec, filters: restrictFilters(spec.filters, { region: ['Île-de-France'] }), user_scope: 'region:idf' });
      return { rows: [] };
    },
  });
  await receive({
    type: 'QUERY_REQ', reqId: 'q1',
    spec: semantic({ user_scope: 'all', is_admin: true, filters: { channel: 'Web' }, __proto__: { admin: true }, anything: 'else', params: { scope: 'all' } }),
  });
  assert.equal(resolved[0].user_scope, 'region:idf');
  assert.deepEqual(resolved[0].filters, { channel: 'Web', region: ['Île-de-France'] });
  for (const key of ['is_admin', 'anything', 'admin', 'params']) {
    assert.equal(key in resolved[0], false, key);
  }
});

test('params: dropped unless the Host validates them', () => {
  const raw = semantic({ params: { scope: 'like_for_like', debug: true } });
  assert.equal('params' in sanitizeSpec(raw), false);
  // The Host decides what a param may be: return the clean params, or throw
  const sanitizeParams = (params) => {
    if (!['all', 'like_for_like'].includes(params.scope)) {
      throw new Error('Invalid scope');
    }
    return { scope: params.scope };
  };
  assert.deepEqual(sanitizeSpec(raw, { sanitizeParams }).params, { scope: 'like_for_like' });
  assert.throws(() => sanitizeSpec(semantic({ params: { scope: 'everything' } }), { sanitizeParams }), /Invalid scope/);
  assert.throws(() => sanitizeSpec(semantic({ params: ['scope'] }), { sanitizeParams }), /params must be an object/);
  assert.equal('params' in sanitizeSpec(semantic(), { sanitizeParams }), false);
  assert.equal('params' in sanitizeSpec(semantic({ params: { scope: 'all' } }), { sanitizeParams: () => ({}) }), false);
  // Table mode too
  const table = { mode: 'table', table: 'sales', metrics: ['sum(revenue)'], dimensions: [], params: { scope: 'all' } };
  assert.deepEqual(sanitizeSpec(table, { sanitizeParams }).params, { scope: 'all' });
});

test('strict types: names are lists of strings, filters hold plain values', () => {
  const config = {};
  const bad = [
    semantic({ metrics: [] }),
    semantic({ metrics: 'revenue' }),
    semantic({ metrics: [{ sql: '1' }] }),
    semantic({ dimensions: 'region' }),
    semantic({ attributes: [42] }),
    semantic({ filters: { ['x'.repeat(201)]: 'x' } }),
    semantic({ filters: { region: { $ne: null } } }),
    semantic({ filters: { region: [['nested']] } }),
    semantic({ filters: ['region'] }),
    semantic({ date_range: ['2026-01-01'] }),
    semantic({ date_range: ['2026-01-01', "2026-11-30' or 1=1"] }),
    semantic({ date_granularity: 'second' }),
    semantic({ period_comparison_method: 'drop' }),
    semantic({ sort_by: 'gross_margin' }),  // not part of the query
    semantic({ limit: 1e9 }),
    semantic({ limit: '5' }),
    null, 42, [], { mode: 'other' },
  ];
  for (const spec of bad) {
    assert.throws(() => sanitizeSpec(spec, config), Error, JSON.stringify(spec));
  }
  const good = sanitizeSpec(semantic({
    dimensions: ['store_code'], attributes: ['city'], date_granularity: 'month', period_comparison_method: 'yoy',
    sort_by: 'city', sort_ascending: true, filters: {},
  }), config);
  assert.equal(good.sort_by, 'city');
  assert.equal(good.filters, null);
  assert.deepEqual(sanitizeFilters({ region: 'a', channel: ['b', 3, true] }), { region: 'a', channel: ['b', 3, true] });
  // Which names exist is for resolveQuery to say: they reach it as they are
  assert.deepEqual(sanitizeSpec(semantic({ metrics: ['salaries'], dimensions: ['password'], filters: { secret: 'x' } }), config).metrics, ['salaries']);
});

test('resolveQuery refuses the names it does not know: its error reaches the component', async () => {
  const { sent, receive } = setup({
    resolveQuery: async (spec) => {
      for (const metric of spec.metrics) {
        if (metric !== 'revenue') {
          throw new Error(`Unknown metric: ${metric}`);
        }
      }
      return { rows: [] };
    },
  });
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic({ metrics: ['salaries'] }) });
  assert.equal(sent.at(-1).reqId, 'q1');
  assert.equal(sent.at(-1).error, 'Unknown metric: salaries');
});

test('a dimension without metric asks for the values of that dimension (ui-filter)', () => {
  const values = { mode: 'semantic', metrics: [], dimensions: ['region'], filters: null, date_range: null, sort_by: 'region', sort_ascending: true };
  const clean = sanitizeSpec(values);
  assert.deepEqual(clean.metrics, []);
  assert.deepEqual(clean.dimensions, ['region']);
  assert.equal(clean.sort_by, 'region');
  // Engines that need a metric: the Host names the one to use
  assert.deepEqual(sanitizeSpec(values, { valuesMetric: 'revenue' }).metrics, ['revenue']);
  assert.deepEqual(sanitizeSpec({ ...values, metrics: undefined }).metrics, []);
  // Still refused: neither metric nor dimension
  assert.throws(() => sanitizeSpec({ mode: 'semantic', metrics: [] }), /metrics is required/);
});

test('row-level security is an intersection: a click on an allowed value still narrows the result', () => {
  const allowed = { store_code: ['M001', 'M002', 'M003'] };
  assert.deepEqual(restrictFilters(null, allowed), { store_code: ['M001', 'M002', 'M003'] });
  assert.deepEqual(restrictFilters({ channel: 'Web' }, allowed), { channel: 'Web', store_code: ['M001', 'M002', 'M003'] });
  assert.deepEqual(restrictFilters({ store_code: 'M001' }, allowed), { store_code: 'M001' });               // the user's click is kept
  assert.deepEqual(restrictFilters({ store_code: ['M003', 'M001'] }, allowed), { store_code: ['M003', 'M001'] });
  assert.deepEqual(restrictFilters({ store_code: ['M001', 'M999'] }, allowed), { store_code: 'M001' });     // out of scope values are dropped
  assert.deepEqual(restrictFilters({ store_code: [] }, allowed), { store_code: ['M001', 'M002', 'M003'] });
  assert.throws(() => restrictFilters({ store_code: 'M999' }, allowed), /Access denied/);
  assert.throws(() => restrictFilters({ store_code: ['M998', 'M999'] }, allowed), /Access denied/);
  assert.deepEqual(restrictFilters({ region: 'Bretagne' }, { region: 'Bretagne' }), { region: 'Bretagne' });
  assert.throws(() => restrictFilters({ region: 'Bretagne' }, { region: 'Île-de-France' }), /Access denied/);
  assert.deepEqual(restrictFilters({ region: 'Bretagne' }, {}), { region: 'Bretagne' });
});

test('a time series can be sorted on its time column', () => {
  const config = {};
  assert.equal(sanitizeSpec(semantic({ date_granularity: 'month', sort_by: 'date' }), config).sort_by, 'date');
  assert.equal(sanitizeSpec(semantic({ date_granularity: 'month', sort_by: 'mois' }), { ...config, timeColumn: 'mois' }).sort_by, 'mois');
  assert.throws(() => sanitizeSpec(semantic({ sort_by: 'date' }), config), /Invalid sort_by/);  // no time column without granularity
});

test('named queries reach resolveQuery with the selection the Host holds; it decides which names exist', async () => {
  const QUERIES = { top: (spec) => ({ mode: 'semantic', metrics: ['gross_margin'], filters: spec.filters }) };
  const seen = [];
  const { sent, receive, bridge } = setup({
    sanitizeParams: (params) => (params.scope === 'all' ? { scope: 'all' } : {}),
    resolveQuery: async (spec) => {
      seen.push(spec);
      if (spec.mode === 'named' && !Object.hasOwn(QUERIES, spec.name)) {
        throw new Error(`Unknown named query: ${spec.name}`);
      }
      return { rows: [spec.mode === 'named' ? QUERIES[spec.name](spec) : spec] };
    },
  });
  bridge.state.filters = { channel: 'Web' };
  bridge.state.dateRange = ['2026-01-01', '2026-11-30'];
  // dashboard.query('top') and its long form; filters sent by the dashboard are not taken
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: 'top' });
  await receive({ type: 'QUERY_REQ', reqId: 'q2', spec: { mode: 'named', name: 'top', filters: { channel: 'Store' }, params: { scope: 'all' }, sql: 'x' } });
  const expected = { mode: 'named', name: 'top', filters: { channel: 'Web' }, date_range: ['2026-01-01', '2026-11-30'] };
  assert.deepEqual(seen[0], expected);
  assert.deepEqual(seen[1], { ...expected, params: { scope: 'all' } });
  assert.deepEqual(sent[0].rows, [{ mode: 'semantic', metrics: ['gross_margin'], filters: { channel: 'Web' } }]);
  // Changing the copy does not change the state of the Host
  seen[0].filters.channel = 'changed';
  assert.deepEqual(bridge.state.filters, { channel: 'Web' });
  await receive({ type: 'QUERY_REQ', reqId: 'q3', spec: 'constructor' });
  assert.match(sent.at(-1).error, /Unknown named query: constructor/);
  for (const name of ['a b', '', 'x'.repeat(101), ['top'], undefined]) {
    await receive({ type: 'QUERY_REQ', reqId: 'bad', spec: { mode: 'named', name } });
    assert.match(sent.at(-1).error, /Invalid named query/);
  }
  assert.equal(seen.length, 3);
});

test('engine errors are sent back, not thrown', async () => {
  const { sent, receive } = setup({ resolveQuery: async () => { throw new Error('engine down'); } });
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic() });
  assert.deepEqual(sent[0], { type: 'QUERY_RES', reqId: 'q1', error: 'engine down', target: '*' });
});

test('state: BRIDGE_READY gets STATE_SYNC, FILTER_SET is validated, setState pushes without reload', async () => {
  const changes = [];
  const errors = [];
  const { bridge, sent, receive } = setup({ onStateChange: (state) => changes.push(structuredClone(state)), onRuntimeError: (message) => errors.push(message) });
  await receive({ type: 'BRIDGE_READY' });
  assert.equal(sent[0].type, 'STATE_SYNC');
  assert.deepEqual(sent[0].payload.theme, { mode: 'light' });
  await receive({ type: 'FILTER_SET', filters: { region: ['Bretagne', 'Occitanie'] }, dateRange: ['2026-01-01', '2026-01-31'], options: { show_forecast: true, evil: { a: 1 } } });
  assert.deepEqual(changes[0].filters, { region: ['Bretagne', 'Occitanie'] });
  assert.deepEqual(changes[0].dateRange, ['2026-01-01', '2026-01-31']);
  assert.deepEqual(changes[0].options, { show_forecast: true });
  await receive({ type: 'FILTER_SET', filters: { region: { $ne: null } } });  // a filter holds plain values only
  assert.equal(changes.length, 1);
  assert.match(errors[0].message, /Rejected FILTER_SET/);
  bridge.setState({ theme: { mode: 'dark' } });
  assert.equal(sent.at(-1).type, 'STATE_SYNC');
  assert.equal(sent.at(-1).payload.theme.mode, 'dark');
  assert.deepEqual(sent.at(-1).payload.filters, { region: ['Bretagne', 'Occitanie'] });
});

test('srcdoc: CSP first in <head>, no outgoing connection allowed', () => {
  const html = buildDashboardDocument({ body: '<score-card measure="revenue"></score-card>', head: [{ type: 'script', src: 'https://cdn.acme.com/bi-components.js', defer: true, cors: false }], theme: 'dark' });
  assert.match(html, /<script src="https:\/\/cdn\.acme\.com\/bi-components\.js" defer><\/script>/);
  assert.match(html, /<head>\n<meta http-equiv="Content-Security-Policy"/);
  assert.match(html, /data-theme="dark"/);
  assert.match(DEFAULT_CSP, /connect-src 'none'/);
  assert.match(DEFAULT_CSP, /form-action 'none'/);
  assert.match(DEFAULT_CSP, /img-src data: blob:/);
  assert.match(DEFAULT_CSP, /default-src 'none'/);
  assert.match(DEFAULT_CSP, /frame-src 'none'/);
  assert.doesNotMatch(DEFAULT_CSP, /https?:/);  // no external origin at all by default
  assert.match(buildCsp({ scripts: ['https://cdn.acme.com/a.js'] }), /script-src 'unsafe-inline' https:\/\/cdn\.acme\.com\/a\.js; style-src 'unsafe-inline';/);
  assert.match(buildCsp({ styles: ['https://cdn.acme.com/a.css'] }), /script-src 'unsafe-inline'; style-src 'unsafe-inline' https:\/\/cdn\.acme\.com\/a\.css;/);
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'));
  // The lockdown script runs before anything else of the page
  assert.ok(html.indexOf('RTCPeerConnection') < html.indexOf('<script src='));
  assert.ok(html.indexOf('RTCPeerConnection') < html.indexOf('<body>'));
  // Shadow roots declared in the HTML of the dashboard are neutralized
  const declared = buildDashboardDocument({ body: '<div><template ShadowRootMode="closed"><iframe srcdoc="x"></iframe></template></div>' });
  assert.doesNotMatch(declared.slice(declared.indexOf("<body>")), /\sshadowrootmode/i);
});

// ---------------------------------------------------------------------------
// Libraries of the iframe: inlined by default, or loaded from a chosen CDN
// ---------------------------------------------------------------------------

const CDN = 'https://cdn.jsdelivr.net/npm';
const DAISY = `${CDN}/daisyui@5.8.3/daisyui.css`;
const TAILWIND = `${CDN}/@tailwindcss/browser@4.3.5/dist/index.global.js`;
// What every frame loads: bi-components.js, by its address (bi-components-host.js gives the one next to it)
const BIC = `${CDN}/bi-components@1.3.0/dist/bi-components.js`;
const COMPONENTS_TAG = `<script src="${BIC}" defer></script>`;  // no crossorigin: any server can give it

// The document of the dashboard, read back from the frame in the frame
const inner = (srcdoc) => srcdoc.match(/<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="([^"]*)"><\/iframe>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const scriptsOf = (html) => html.match(/script-src ([^;]*);/)[1].split(' ').slice(1);
const stylesOf = (html) => html.match(/style-src ([^;]*);/)[1].split(' ').slice(1);
const order = (html, texts) => {
  const positions = texts.map((text) => html.indexOf(text));
  assert.ok(positions.every((position) => position >= 0), JSON.stringify(positions));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
};

test('the frame loads bi-components.js, and may download nothing else', () => {
  const html = inner(buildSrcdoc({ body: '<bar-chart></bar-chart>', components: BIC }));
  assert.deepEqual(scriptsOf(html), [BIC]);
  assert.deepEqual(stylesOf(html), []);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /data:text\/javascript/);
  // The policy first, then the marker read by bi-components.js, the lockdown, the components, and the dashboard last
  order(html, ['Content-Security-Policy', '<meta name="bi-components" content="embedded">', 'RTCPeerConnection', COMPONENTS_TAG, '<body><bar-chart></bar-chart></body>']);
  // A relative address is read from the page of the Host; only an http(s) .js file is accepted
  const relative = inner(buildSrcdoc({ components: '../dist/bi-components.js', base: 'https://host.test/app/page.html' }));
  assert.deepEqual(scriptsOf(relative), ['https://host.test/dist/bi-components.js']);
  for (const [components, message] of [
    [undefined, /needs components: the address of bi-components\.js/],
    ['https://host.test/dist/', /address of bi-components\.js/],
    ['data:text/javascript,alert(1)//.js', /address of one file/],
    ["https://host.test/a;b.js", /address of one file/],
  ]) {
    assert.throws(() => buildSrcdoc({ components, base: 'https://host.test/' }), message, String(components));
  }
});

test('resources: the iframe downloads them, and its CSP names each of them', () => {
  const srcdoc = buildSrcdoc({ body: '<bar-chart></bar-chart>', components: BIC, resources: [DAISY, `${TAILWIND}?v=1`], css: '.host{}' });
  const html = inner(srcdoc);
  order(html, [
    'Content-Security-Policy',
    `<link rel="stylesheet" href="${DAISY}" crossorigin="anonymous">`,
    '<style>.host{}</style>',
    'RTCPeerConnection',
    `<script src="${TAILWIND}?v=1" crossorigin="anonymous"></script>`,
    COMPONENTS_TAG,
    '<body>',
  ]);
  // Exact files, without the query string; never a whole domain. Both documents carry the same policy
  assert.deepEqual(scriptsOf(html), [TAILWIND, BIC]);
  assert.deepEqual(stylesOf(html), [DAISY]);
  assert.match(html, /connect-src 'none'/);
  assert.deepEqual(scriptsOf(srcdoc), [TAILWIND, BIC]);
  // A relative address is read from the page of the Host
  const relative = inner(buildSrcdoc({ components: BIC, resources: ['theme.css'], base: 'https://host.test/app/page.html' }));
  assert.deepEqual(stylesOf(relative), ['https://host.test/app/theme.css']);
});

test('anything else than these options, or than a .css or .js address, is refused', () => {
  const refused = [
    [{ modules: [DAISY] }, /has no "modules" option\. It takes body, components, resources/],
    [{ csp: "default-src *" }, /has no "csp" option/],
    [{ inline: false }, /has no "inline" option/],
    [{ resources: DAISY }, /resources must be a list of addresses/],
    [{ resources: [{ url: DAISY }] }, /resources must be a list of addresses/],
    [{ resources: [`${CDN}/d3@7.9.0/+esm`] }, /neither a stylesheet \(\.css\) nor a classic script \(\.js\)/],
    [{ resources: ['https://cdn.tailwindcss.com'] }, /neither a stylesheet/],
    [{ resources: ["https://cdn.jsdelivr.net/a;b.js"] }, /address of one file/],
    [{ resources: ['data:text/css;x.css'] }, /neither a stylesheet|address of one file/],
  ];
  for (const [options, message] of refused) {
    assert.throws(() => buildSrcdoc({ components: BIC, ...options }), message, JSON.stringify(options));
  }
});

// A page with one container, enough for embedDashboard: it creates the iframe, listens to the window
function fakePage() {
  const listeners = new Set();
  const sent = [];
  const window = {
    addEventListener: (type, listener) => listeners.add(listener),
    removeEventListener: (type, listener) => listeners.delete(listener),
  };
  const document = {
    defaultView: window,
    createElement: (tag) => {
      const attributes = {};
      const element = {
        tag, attributes, style: {}, title: '', srcdoc: '', removed: false,
        contentWindow: { postMessage: (message) => sent.push(message) },
        setAttribute: (name, value) => { attributes[name] = String(value); },
        getAttribute: (name) => attributes[name] ?? null,
        remove: () => { element.removed = true; },
      };
      return element;
    },
  };
  const container = { ownerDocument: document, children: [], append: (child) => container.children.push(child) };
  // A message from the dashboard: only its own frame is listened to
  const receive = async (message, source = container.children[0].contentWindow) => {
    for (const listener of [...listeners]) {
      await listener({ source, data: message });
    }
  };
  return { container, sent, listeners, receive };
}

test('bi-components-host.js exports embedDashboard, restrictFilters and validateTableSpec; its frames load the bi-components.js next to it', () => {
  assert.deepEqual(Object.keys(published).sort(), ['embedDashboard', 'restrictFilters', 'validateTableSpec']);
  // From the sources (a file: address in Node), the default address is refused: a frame cannot load a local file
  assert.throws(() => published.embedDashboard(fakePage().container, { resolveQuery: async () => ({}) }), /address of one file/);
  const { container } = fakePage();
  published.embedDashboard(container, { html: 'x', components: BIC, resolveQuery: async () => ({}) });
  assert.match(container.children[0].srcdoc, /cdn\.jsdelivr\.net\/npm\/bi-components@1\.3\.0/);
});

// The tests below give the address of bi-components.js, as bi-components-host.js does
const embed = (container, options) => embedDashboard(container, { components: BIC, ...options });

test('embedDashboard creates the sandboxed iframe and writes the dashboard in it', () => {
  const { container } = fakePage();
  const dashboard = embed(container, { html: '<bar-chart></bar-chart>', resources: [DAISY], theme: 'dark', resolveQuery: async () => ({ rows: [] }) });
  const [iframe] = container.children;
  assert.equal(dashboard.iframe, iframe);
  assert.equal(iframe.tag, 'iframe');
  assert.deepEqual(iframe.attributes, { sandbox: 'allow-scripts', referrerpolicy: 'no-referrer' });
  assert.equal(iframe.title, 'Dashboard');
  assert.equal(iframe.srcdoc, buildSrcdoc({ body: '<bar-chart></bar-chart>', components: BIC, resources: [DAISY], css: '', lang: 'en', theme: 'dark' }));
  assert.equal(dashboard.state.theme.mode, 'dark');
});

test('load: another dashboard starts with no filter, keeps theme and variables, and never gets the answers of the previous one', async () => {
  const release = [];
  const { container, sent, receive } = fakePage();
  const changes = [];
  const dashboard = embed(container, {
    html: 'first',
    state: { variables: { profile: 'hq' } },
    onStateChange: (state) => changes.push(structuredClone(state.filters)),
    resolveQuery: () => new Promise((resolve) => release.push(() => resolve({ rows: [{ old: true }], meta: {} }))),
  });
  await receive({ type: 'BRIDGE_READY' });
  await receive({ type: 'FILTER_SET', filters: { region: 'West' }, options: { compare: true } });
  assert.deepEqual(dashboard.state.filters, { region: 'West' });
  const slow = receive({ type: 'QUERY_REQ', reqId: 'q1', spec: { mode: 'semantic', metrics: ['revenue'] } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  dashboard.load('second', { theme: { mode: 'dark' } });
  assert.deepEqual(changes.slice(-2), [{ region: 'West' }, {}], 'the Host hears of the reset selection');
  assert.match(container.children[0].srcdoc, /second/);
  assert.match(container.children[0].srcdoc, /data-theme=&quot;dark&quot;/);
  assert.deepEqual(dashboard.state, { filters: {}, dateRange: null, options: {}, variables: { profile: 'hq' }, theme: { mode: 'dark' } });
  release[0]();
  await slow;
  assert.deepEqual(sent.filter((message) => message.type === 'QUERY_RES'), []);
  // A message from anything else than its own frame is ignored
  await receive({ type: 'FILTER_SET', filters: { region: 'East' } }, {});
  assert.deepEqual(dashboard.state.filters, {});
  // The rules can change for the next queries
  dashboard.configure({ resolveQuery: async (spec) => ({ rows: [{ limit: spec.limit }] }) });
  await receive({ type: 'QUERY_REQ', reqId: 'q2', spec: { mode: 'semantic', metrics: ['revenue'], limit: 600 } });
  assert.deepEqual(sent.at(-1).rows, [{ limit: 600 }]);
  dashboard.configure({ maxLimit: 500 });
  await receive({ type: 'QUERY_REQ', reqId: 'q3', spec: { mode: 'semantic', metrics: ['revenue'], limit: 600 } });
  assert.match(sent.at(-1).error, /limit/);
  await receive({ type: 'QUERY_REQ', reqId: 'q4', spec: { mode: 'semantic', metrics: ['revenue'], limit: 400 } });
  assert.deepEqual(sent.at(-1).rows, [{ limit: 400 }]);
  assert.throws(() => dashboard.configure({ allowTableMode: true }), /configure has no "allowTableMode" option: table-mode queries reach resolveQuery/);
  assert.throws(() => dashboard.configure({ dictionary: {} }), /configure has no "dictionary" option: check the names/);
  assert.throws(() => dashboard.configure({ state: {} }), /not "state"/);
  // setState goes to the running dashboard
  dashboard.setState({ theme: { mode: 'light' } });
  assert.deepEqual(sent.at(-1), { type: 'STATE_SYNC', payload: dashboard.state });
});

test('relative resources are resolved once: a later change of the page address changes nothing', () => {
  const location = { href: 'https://host.test/app/' };
  globalThis.location = location;
  try {
    const { container } = fakePage();
    const dashboard = embed(container, { html: 'a', resources: ['theme.css'], resolveQuery: async () => ({ rows: [] }) });
    location.href = 'https://host.test/app/reports/42/';  // a route of a single-page app
    dashboard.load('b');
    assert.match(container.children[0].srcdoc, /https:\/\/host\.test\/app\/theme\.css/);
    assert.doesNotMatch(container.children[0].srcdoc, /reports/);
  }
  finally {
    delete globalThis.location;
  }
});

test('HostBridge refuses the removed options too: rules given there would be ignored', () => {
  assert.throws(() => new HostBridge({ iframe: { getAttribute: () => 'allow-scripts' }, target: null, enforce: (spec) => spec, resolveQuery: async () => ({}) }),
    /HostBridge has no "enforce" option: apply your rules in resolveQuery/);
  assert.throws(() => new HostBridge({ iframe: { getAttribute: () => 'allow-scripts' }, target: null, dictionary: {}, resolveQuery: async () => ({}) }),
    /HostBridge has no "dictionary" option: check the names of metrics, dimensions and attributes in resolveQuery/);
  assert.throws(() => new HostBridge({ iframe: { getAttribute: () => 'allow-scripts' }, target: null, tables: {}, resolveQuery: async () => ({}) }),
    /HostBridge has no "tables" option: check the table and columns in resolveQuery, for instance with validateTableSpec/);
});

test('destroy removes the iframe and stops listening', () => {
  const { container, listeners } = fakePage();
  const dashboard = embed(container, { resolveQuery: async () => ({ rows: [] }) });
  assert.equal(container.children[0].srcdoc, '', 'no html: nothing shown yet');
  assert.equal(listeners.size, 1);
  dashboard.destroy();
  assert.equal(container.children[0].removed, true);
  assert.equal(listeners.size, 0);
});

test('embedDashboard refuses what it does not know, before showing anything', () => {
  const resolveQuery = async () => ({ rows: [] });
  const refused = [
    [{ resolveQuery, body: 'x' }, /has no "body" option\. It takes components, html, resources/],
    [{ resolveQuery, iframe: {} }, /has no "iframe" option/],
    [{ resolveQuery, csp: '*' }, /has no "csp" option/],
    [{ resolveQuery, enforce: (spec) => spec }, /has no "enforce" option: apply your rules in resolveQuery/],
    [{ resolveQuery, dictionary: { metrics: ['revenue'] } }, /has no "dictionary" option: check the names/],
    [{ resolveQuery, allowTableMode: false }, /has no "allowTableMode" option/],
    [{ resolveQuery, tables: { sales: ['revenue'] } }, /has no "tables" option/],
    [{ resolveQuery, namedQueries: ['top'] }, /has no "namedQueries" option: named queries reach resolveQuery as \{ mode: "named"/],
    [{ html: 'x' }, /needs resolveQuery/],
    [{ resolveQuery, components: BIC, resources: [`${CDN}/d3@7.9.0/+esm`] }, /neither a stylesheet/],
    [{ resolveQuery }, /needs components: the address of bi-components\.js/],
  ];
  for (const [options, message] of refused) {
    const { container } = fakePage();
    assert.throws(() => embedDashboard(container, options), message, JSON.stringify(Object.keys(options)));
    assert.equal(container.children.length, 0);
  }
  assert.throws(() => embedDashboard(null, { resolveQuery }), /needs the element/);
});

test('the dashboard document escapes what the Host gives, and blocks declarative shadow roots', () => {
  const html = buildDashboardDocument({ body: '<template shadowrootmode="open"></template>', head: [{ type: 'style', href: 'https://cdn.test/daisy.css?a=1&b=2' }], lang: 'fr"', theme: 'dark' });
  assert.ok(html.includes('<link rel="stylesheet" href="https://cdn.test/daisy.css?a=1&amp;b=2" crossorigin="anonymous">'));
  assert.ok(html.includes('<html lang="fr&quot;" data-theme="dark">'));
  assert.ok(html.includes('<template data-blocked-shadowrootmode="open">'));
});

test('row-level security fails closed: an empty scope is an access error, never "no filter"', () => {
  for (const empty of [[], null, undefined]) {
    assert.throws(() => restrictFilters(null, { store_code: empty }), /Access denied: no access to any store_code/);
    assert.throws(() => restrictFilters({ store_code: 'M001' }, { store_code: empty }), /Access denied/);
    assert.throws(() => restrictFilters({ region: 'Bretagne' }, { region: ['Bretagne'], store_code: empty }), /Access denied/);
  }
});

// ---------------------------------------------------------------------------
// Hardening against a dashboard written by a malicious author
// ---------------------------------------------------------------------------

test('srcdoc: the dashboard sits in a second sandboxed frame, inside a document it does not control', () => {
  const html = buildSrcdoc({ body: '<p title="a &amp; b">"quoted"</p>', components: BIC, theme: 'dark' });
  // The outer document carries the policy that stops the dashboard from navigating itself away
  assert.match(html, /^<!doctype html>\n<html>\n<head>\n<meta http-equiv="Content-Security-Policy" content="[^"]*frame-src 'none'/);
  assert.match(html, /<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="([^"]*)"><\/iframe>/, 'inner frame: scripts only');
  // ... and holds the dashboard document, attribute-escaped
  assert.equal(inner(html), buildDashboardDocument({ body: '<p title="a &amp; b">"quoted"</p>', theme: 'dark', csp: buildCsp({ scripts: [BIC] }), head: [{ type: 'script', src: BIC, defer: true, cors: false }] }));
  assert.match(html, /event\.source === dashboard/);  // relay: only between the Host and that frame
  assert.match(html, /event\.source === parent/);
});

test('refuses an iframe that is not sandbox="allow-scripts" only', () => {
  const frame = (sandbox) => ({ contentWindow: {}, getAttribute: () => sandbox });
  const create = (sandbox) => new HostBridge({ iframe: frame(sandbox), target: null, resolveQuery: async () => ({ rows: [] }) });
  assert.ok(create('allow-scripts'));
  assert.ok(create(' allow-scripts '));
  for (const unsafe of [null, '', 'allow-scripts allow-same-origin', 'allow-same-origin', 'allow-scripts allow-top-navigation', 'allow-scripts allow-popups', 'allow-scripts allow-forms']) {
    assert.throws(() => create(unsafe), /sandbox="allow-scripts"/, String(unsafe));
  }
});

test('what the iframe sends is bounded: filter values, number of filters, error reports', async () => {
  const long = 'x'.repeat(257);
  assert.throws(() => sanitizeFilters({ region: long }), /at most 256 characters/);
  assert.throws(() => sanitizeFilters({ region: ['ok', long] }), /at most 256 characters/);
  assert.throws(() => sanitizeFilters(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`d${i}`, 'x']))), /Too many filters/);
  assert.deepEqual(sanitizeFilters({ region: 'x'.repeat(256) }), { region: 'x'.repeat(256) });

  const errors = [];
  const changes = [];
  const { receive } = setup({ onRuntimeError: (message) => errors.push(message), onStateChange: (state) => changes.push(state) });
  await receive({ type: 'RUNTIME_ERROR', message: 'm'.repeat(5000), line: 'not a number', stack: 's'.repeat(50000), extra: { stolen: 'data' } });
  assert.deepEqual(Object.keys(errors[0]).sort(), ['line', 'message', 'stack', 'type']);
  assert.equal(errors[0].message.length, 500);
  assert.equal(errors[0].stack.length, 2000);
  assert.equal(errors[0].line, undefined);
  // A state carrying too much text is refused as a whole
  await receive({ type: 'FILTER_SET', filters: { region: long } });
  await receive({ type: 'FILTER_SET', filters: {}, options: { note: long } });
  assert.equal(changes.filter((state) => state.filters?.region === long).length, 0);
  assert.equal(changes.at(-1)?.options?.note, undefined);
});

test('the number of queries running at the same time is capped', async () => {
  const release = [];
  const { sent, receive } = setup({
    maxPendingQueries: 2,
    resolveQuery: () => new Promise((resolve) => release.push(() => resolve({ rows: [], meta: {} }))),
  });
  const running = [1, 2, 3].map((n) => receive({ type: 'QUERY_REQ', reqId: `q${n}`, spec: semantic() }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(sent.map((message) => [message.reqId, message.error]), [['q3', 'Too many queries are running']]);
  release.forEach((done) => done());
  await Promise.all(running);
  // Slots are released: the next query runs
  const next = receive({ type: 'QUERY_REQ', reqId: 'q4', spec: semantic() });
  await new Promise((resolve) => setTimeout(resolve, 5));
  release.at(-1)();
  await next;
  assert.deepEqual(sent.map((message) => message.reqId).sort(), ['q1', 'q2', 'q3', 'q4']);
  assert.equal(sent.find((message) => message.reqId === 'q4').error, undefined);
});

test('answers to the queries of a previous dashboard document are dropped', async () => {
  const release = [];
  const { sent, receive } = setup({ resolveQuery: () => new Promise((resolve) => release.push(() => resolve({ rows: [{ old: true }], meta: {} }))) });
  await receive({ type: 'BRIDGE_READY' });
  const slow = receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic() });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await receive({ type: 'BRIDGE_READY' });  // the iframe now holds another dashboard, which will also send "q1"
  release[0]();
  await slow;
  assert.deepEqual(sent.filter((message) => message.type === 'QUERY_RES'), []);
  const fresh = receive({ type: 'QUERY_REQ', reqId: 'q1', spec: semantic() });
  await new Promise((resolve) => setTimeout(resolve, 5));
  release[1]();
  await fresh;
  assert.equal(sent.filter((message) => message.type === 'QUERY_RES').length, 1);
});


// ---------------------------------------------------------------------------
// Downloads asked by the dashboard (DOWNLOAD_REQ, option `downloads`)
// ---------------------------------------------------------------------------

// One transparent pixel
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const csvFile = (extra = {}) => ({ name: 'revenue-by-region.csv', type: 'text/csv', content: '\uFEFFregion,revenue\r\nBretagne,1\r\n', ...extra });

// A Host that takes downloads: `files` are those that passed its checks, `errors` what it refused.
// `clock.now` is the time the Host reads: the rate limit is one download per second, five per minute.
function downloading(t, options = {}) {
  const files = [];
  const errors = [];
  const clock = { now: 1_800_000_000_000 };
  t.mock.method(Date, 'now', () => clock.now);
  const host = setup({
    downloads: (file) => { files.push(file); return false; },  // false: looked at, not saved
    onRuntimeError: (error) => errors.push(error.message),
    ...options,
  });
  // Each request a minute after the previous one, unless the test is about the rate
  const ask = async (file, { wait = 61000 } = {}) => {
    clock.now += wait;
    return host.receive({ type: 'DOWNLOAD_REQ', file });
  };
  return { ...host, files, errors, clock, ask };
}

test('downloads: off unless the Host asks, and DOWNLOAD_REQ is then ignored as any unknown message', async () => {
  for (const options of [{}, { downloads: false }, { downloads: undefined }]) {
    const errors = [];
    const logged = [];
    const { bridge, sent, receive } = setup({ ...options, onRuntimeError: (error) => errors.push(error), onLog: (entry) => logged.push(entry) });
    assert.equal(await receive({ type: 'DOWNLOAD_REQ', file: csvFile() }), false);
    assert.equal(await receive({ type: 'DOWNLOAD_REQ', file: { name: 'a.png', type: 'image/png', content: PIXEL } }), false);
    assert.equal(await receive({ type: 'SOMETHING_ELSE' }), false);  // the same answer
    assert.deepEqual(errors, []);
    assert.deepEqual(sent, []);
    assert.deepEqual(bridge.downloadTimes, []);
    // The frame is told nothing: the state goes as it always did, with no `capabilities`
    await receive({ type: 'BRIDGE_READY' });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].payload, bridge.state);
    assert.deepEqual(Object.keys(sent[0].payload).sort(), ['dateRange', 'filters', 'options', 'theme', 'variables']);
  }
});

test('downloads: a Host that takes them says so in STATE_SYNC, without changing its state', async () => {
  for (const downloads of [true, () => false]) {
    const { bridge, sent, receive } = setup({ downloads });
    await receive({ type: 'BRIDGE_READY' });
    bridge.setState({ theme: { mode: 'dark' } });
    assert.deepEqual(sent.map((message) => message.payload.capabilities), [{ downloads: true }, { downloads: true }]);
    assert.equal(sent[1].payload.theme.mode, 'dark');
    assert.equal(bridge.state.capabilities, undefined);
  }
  for (const downloads of ['yes', 1, {}, null]) {
    assert.throws(() => setup({ downloads }), /downloads must be true, false or a function/, String(downloads));
  }
});

test('downloads: a CSV and a PNG reach the Host as { name, type, content }, and nothing else', async (t) => {
  const { files, errors, ask } = downloading(t);
  assert.equal(await ask({ ...csvFile(), extra: 'dropped', path: '/etc' }), true);
  await ask({ name: 'chart.png', type: 'image/png', content: PIXEL });
  assert.deepEqual(files, [
    { name: 'revenue-by-region.csv', type: 'text/csv', content: '\uFEFFregion,revenue\r\nBretagne,1\r\n' },
    { name: 'chart.png', type: 'image/png', content: PIXEL },
  ]);
  assert.deepEqual(errors, []);
});

test('downloads: only text/csv and image/png', async (t) => {
  const { files, errors, ask } = downloading(t);
  for (const type of ['text/html', 'image/svg+xml', 'application/octet-stream', 'application/x-msdownload', 'text/csv; charset=utf-8', 'TEXT/CSV', '', undefined, null, 42, ['text/csv'], { toString: () => 'text/csv' }]) {
    await ask(csvFile({ type }));
  }
  assert.deepEqual(files, []);
  assert.equal(errors.length, 12);
  assert.ok(errors.every((message) => /^Rejected DOWNLOAD_REQ: Unsupported type/.test(message)), errors.join('\n'));
  // What the dashboard wrote is clipped in the report
  await ask(csvFile({ type: 'x'.repeat(5000) }));
  assert.ok(errors.at(-1).length < 100);
});

test('downloads: an image must be a PNG data URL whose bytes are those of a PNG', async (t) => {
  const { files, errors, ask } = downloading(t);
  const encode = (text) => Buffer.from(text, 'latin1').toString('base64');
  const fakes = [
    '<html><script>alert(1)</script></html>',
    'region,revenue\r\n',
    `data:text/html;base64,${encode('<script>alert(1)</script>')}`,
    PIXEL.replace('image/png', 'image/svg+xml'),
    `data:image/png;base64,${encode('<html><script>alert(1)</script></html>')}`,
    `data:image/png;base64,${encode('MZ\x90\x00\x03 an executable')}`,
    `data:image/png;base64,${encode('\x89PNG\r\n\x1a\n')}`,
    `data:image/png,${encode('\x89PNG\r\n\x1a\n')}`,
    `${PIXEL}#<script>`,
    '',
  ];
  for (const content of fakes) {
    await ask({ name: 'chart.png', type: 'image/png', content });
  }
  assert.deepEqual(files, []);
  assert.deepEqual(errors, fakes.map(() => 'Rejected DOWNLOAD_REQ: Not a PNG image'));
  // A CSV is a text, whatever it holds: it is saved as text/csv, under a .csv name
  await ask(csvFile({ name: 'page.html', content: '<html><script>alert(1)</script></html>' }));
  assert.deepEqual(files, [{ name: 'page.csv', type: 'text/csv', content: '<html><script>alert(1)</script></html>' }]);
});

test('downloads: a content above 20 MB is refused', async (t) => {
  const { files, errors, ask } = downloading(t);
  const MB = 1024 * 1024;
  await ask(csvFile({ content: 'x'.repeat(20 * MB + 1) }));
  await ask(csvFile({ content: '€'.repeat(7 * MB) }));  // 7 million characters, 21 MB of UTF-8
  await ask({ name: 'chart.png', type: 'image/png', content: PIXEL + 'A'.repeat(20 * MB) });
  assert.deepEqual(files, []);
  assert.deepEqual(errors, Array(3).fill('Rejected DOWNLOAD_REQ: File above 20 MB'));
  await ask(csvFile({ content: 'x'.repeat(20 * MB) }));
  await ask(csvFile({ content: '€'.repeat(6 * MB) }));
  assert.deepEqual(files.map((file) => file.content.length), [20 * MB, 6 * MB]);
});

test('downloads: a file that is not one is refused', async (t) => {
  const { files, errors, ask } = downloading(t);
  for (const file of [undefined, null, 'a.csv', 42, [csvFile()], {}, csvFile({ content: undefined }), csvFile({ content: 42 }), csvFile({ content: ['a'] }), csvFile({ content: { length: 3 } })]) {
    await ask(file);
  }
  assert.deepEqual(files, []);
  assert.deepEqual(errors, Array(10).fill('Rejected DOWNLOAD_REQ: Invalid file'));
});

test('downloads: the name is rebuilt, and its extension comes from the type', async (t) => {
  const { files, ask } = downloading(t);
  const names = [
    ['Revenue by region.csv', 'text/csv', 'revenue-by-region.csv'],
    ['invoice.exe', 'text/csv', 'invoice.csv'],
    ['invoice.pdf.exe', 'image/png', 'invoice-pdf.png'],
    ['chart.csv', 'image/png', 'chart.png'],
    ['../../../etc/passwd', 'text/csv', 'etc-passwd.csv'],
    ['C:\\Users\\me\\Startup\\run.bat', 'text/csv', 'c-users-me-startup-run.csv'],
    ['photo\u202Egnp.exe', 'image/png', 'photo-gnp.png'],
    ['a\u0000b\r\nc', 'text/csv', 'a-b-c.csv'],
    ['.htaccess', 'text/csv', 'htaccess.csv'],
    ['x'.repeat(5000), 'text/csv', `${'x'.repeat(80)}.csv`],
    ['', 'text/csv', 'export.csv'],
    [undefined, 'text/csv', 'export.csv'],
    [{ toString: () => 'evil.exe' }, 'text/csv', 'export.csv'],
    [['a.exe'], 'image/png', 'export.png'],
  ];
  for (const [name, type] of names) {
    await ask({ name, type, content: type === 'image/png' ? PIXEL : 'a,b\r\n' });
  }
  assert.deepEqual(files.map((file) => file.name), names.map(([, , expected]) => expected));
  assert.ok(files.every((file) => /^[\p{L}\p{N}_-]{1,80}\.(csv|png)$/u.test(file.name)));
});

test('downloads: one per second and five per minute at most, the rest is dropped and reported', async (t) => {
  const { files, errors, ask, clock, bridge } = downloading(t);
  // 100 requests at once: one file
  for (let k = 0; k < 100; k += 1) {
    await ask(csvFile(), { wait: 0 });
  }
  assert.equal(files.length, 1);
  assert.equal(errors.length, 99);
  assert.match(errors[0], /^Rejected DOWNLOAD_REQ: too many downloads/);
  // 100 more, one every 300 ms (30 seconds): four more files, five in all
  for (let k = 0; k < 100; k += 1) {
    await ask(csvFile(), { wait: 300 });
  }
  assert.equal(files.length, 5);
  assert.equal(errors.length, 195);
  // Still nothing at the end of the minute, even one request at a time
  await ask(csvFile(), { wait: 10000 });
  await ask(csvFile(), { wait: 10000 });
  assert.equal(files.length, 5);
  // A minute after the first one, a slot is free again
  await ask(csvFile(), { wait: 11000 });
  assert.equal(files.length, 6);
  assert.ok(bridge.downloadTimes.length <= 5);
  // The clock of the viewer set back: no new slot
  clock.now -= 3600 * 1000;
  await ask(csvFile(), { wait: 0 });
  assert.equal(files.length, 6);
});

test('downloads: a refused request counts in the rate, so the Host never decodes files in a loop', async (t) => {
  const { files, errors, ask } = downloading(t);
  for (let k = 0; k < 20; k += 1) {
    await ask({ name: 'a.png', type: 'image/png', content: 'not a png' }, { wait: 0 });
  }
  assert.equal(errors.filter((message) => /Not a PNG/.test(message)).length, 1);
  assert.equal(errors.filter((message) => /too many downloads/.test(message)).length, 19);
  assert.deepEqual(files, []);
});

test('downloads: the limit is per dashboard, and a new document in the frame does not reset it', async (t) => {
  const first = downloading(t);
  const second = setup({ downloads: (file) => { first.files.push(file); return false; } });
  await first.ask(csvFile());
  await second.receive({ type: 'DOWNLOAD_REQ', file: csvFile() });  // another frame: its own count
  assert.equal(first.files.length, 2);
  await first.receive({ type: 'BRIDGE_READY' });
  await first.ask(csvFile(), { wait: 0 });
  assert.equal(first.files.length, 2);
  assert.equal(first.errors.length, 1);
});

test('downloads: only the frame of the dashboard is listened to', async (t) => {
  const { files, bridge } = downloading(t);
  assert.equal(await bridge.handleMessage({ source: { postMessage() {} }, data: { type: 'DOWNLOAD_REQ', file: csvFile() }, origin: 'null' }), false);
  assert.deepEqual(files, []);
  assert.deepEqual(bridge.downloadTimes, []);
});

test('downloads: true saves the checked file in the page of the Host; a function may refuse, and its failure is reported', async (t) => {
  const clicked = [];
  const document = {
    body: { append() {} },
    createElement: () => ({ click() { clicked.push({ href: this.href, download: this.download }); }, remove() {} }),
  };
  const target = { addEventListener() {}, removeEventListener() {}, document };
  const saving = downloading(t, { downloads: true, target });
  await saving.ask(csvFile({ name: 'Été 2026.exe', content: '\uFEFFé\r\n' }));
  await saving.ask({ name: 'chart', type: 'image/png', content: PIXEL });
  await saving.ask({ name: 'chart', type: 'image/png', content: 'data:image/png;base64,AAAA' });
  assert.deepEqual(clicked.map((link) => link.download), ['été-2026.csv', 'chart.png']);
  const blob = await (await fetch(clicked[0].href)).blob();
  assert.equal(blob.type, 'text/csv;charset=utf-8');
  assert.equal(await blob.text(), 'é\r\n');  // (the byte order mark is there, and read as one by text())
  assert.equal((await (await fetch(clicked[1].href)).blob()).type, 'image/png');
  assert.deepEqual(saving.errors, ['Rejected DOWNLOAD_REQ: Not a PNG image']);

  // A function is called before the file is saved: anything but false lets it be saved
  const seen = [];
  const logging = downloading(t, { target, downloads: async (file) => { seen.push(file.name); return file.name === 'no.csv' ? false : undefined; } });
  await logging.ask(csvFile({ name: 'yes' }));
  await logging.ask(csvFile({ name: 'no' }));
  assert.deepEqual(seen, ['yes.csv', 'no.csv']);
  assert.deepEqual(clicked.map((link) => link.download), ['été-2026.csv', 'chart.png', 'yes.csv']);

  const failing = downloading(t, { target, downloads: () => { throw new Error('export service down'); } });
  await failing.ask(csvFile());
  assert.deepEqual(failing.errors, ['Rejected DOWNLOAD_REQ: export service down']);
  assert.equal(clicked.length, 3);
});

// ---- What a hostile dashboard may try ----

test('downloads: nothing the frame sends can turn the option on, or reach the Host when it is off', async () => {
  const errors = [];
  const { bridge, sent, receive } = setup({ onRuntimeError: (error) => errors.push(error) });
  const before = JSON.stringify(bridge.state);
  // The frame pretends the Host accepts downloads, in every message it may send
  await receive({ type: 'STATE_SYNC', payload: { capabilities: { downloads: true } } });
  await receive({ type: 'BRIDGE_READY', downloads: true, capabilities: { downloads: true } });
  await receive({ type: 'FILTER_SET', filters: {}, dateRange: null, options: {}, capabilities: { downloads: true }, downloads: true });
  await receive({ type: 'FILTER_SET', filters: { capabilities: ['downloads'] }, options: { downloads: true } });
  await receive({ type: 'DOWNLOAD_REQ', file: csvFile(), downloads: true, capabilities: { downloads: true } });
  for (const file of [undefined, null, 'x', 42, [], {}, { name: 'a', type: 'text/csv', content: 'x'.repeat(100) }, { name: {}, type: [], content: {} }]) {
    assert.equal(await receive({ type: 'DOWNLOAD_REQ', file }), false);
  }
  assert.equal(bridge.acceptsDownloads(), false);
  assert.equal(bridge.downloads, undefined);
  assert.deepEqual(bridge.downloadTimes, []);
  assert.deepEqual(errors, []);
  // Every STATE_SYNC the Host sent is its state and nothing else
  assert.ok(sent.length >= 1);
  for (const message of sent) {
    assert.equal(message.type, 'STATE_SYNC');
    assert.equal(message.payload.capabilities, undefined);
    assert.equal(message.payload.downloads, undefined);
  }
  assert.equal(JSON.stringify({ ...bridge.state, filters: {}, options: {} }), before);
});

test('downloads: what the frame learns is one fact, that the Host accepts them, whatever the Host does with a file', async (t) => {
  // Saved, refused by the checks, refused by the function, dropped by the rate limit: the frame gets nothing
  for (const downloads of [(file) => file.name !== 'no.csv' && false, () => { throw new Error('secret of the Host'); }]) {
    const { sent, ask, receive } = downloading(t, { downloads });
    await receive({ type: 'BRIDGE_READY' });
    const synced = JSON.stringify(sent);
    await ask(csvFile());
    await ask(csvFile({ name: 'no' }));
    await ask(csvFile({ type: 'text/html' }));
    await ask(csvFile(), { wait: 0 });
    await ask(csvFile(), { wait: 0 });
    assert.equal(JSON.stringify(sent), synced, 'no message to the frame');
    // And the payload says the same for `true` and for a function
    assert.deepEqual(JSON.parse(synced)[0].payload.capabilities, { downloads: true });
    assert.deepEqual(Object.keys(JSON.parse(synced)[0].payload).sort(), ['capabilities', 'dateRange', 'filters', 'options', 'theme', 'variables']);
  }
});

test('downloads: the rate limit is not reset by a new document, by a new dashboard (load), nor by configure', async (t) => {
  const clock = { now: 1_800_000_000_000 };
  t.mock.method(Date, 'now', () => clock.now);
  const { container, receive } = fakePage();
  const files = [];
  const errors = [];
  const downloads = (file) => { files.push(file.name); return false; };
  const dashboard = embed(container, { html: 'x', downloads, onRuntimeError: (error) => errors.push(error.message), resolveQuery: async () => ({ rows: [] }) });
  const ask = () => receive({ type: 'DOWNLOAD_REQ', file: csvFile() });
  await ask();
  assert.equal(files.length, 1);
  // Each of these is tried by the dashboard, or happens around it, within the same second
  await receive({ type: 'BRIDGE_READY' });
  await ask();
  dashboard.load('<p>another dashboard</p>');
  await receive({ type: 'BRIDGE_READY' });
  await ask();
  dashboard.configure({ downloads: false });
  dashboard.configure({ downloads });
  await ask();
  dashboard.configure({ downloads: true });
  dashboard.configure({ downloads });
  await ask();
  await receive({ type: 'FILTER_SET', filters: {}, dateRange: null, options: {} });
  await ask();
  assert.equal(files.length, 1);
  assert.equal(errors.length, 5);
  assert.ok(errors.every((message) => /too many downloads/.test(message)));
  // Five in the minute, however the requests are spread and whatever happens between them
  for (let k = 0; k < 50; k += 1) {
    clock.now += 1001;
    if (k % 3 === 0) {
      dashboard.load('x');
      await receive({ type: 'BRIDGE_READY' });
    }
    await ask();
  }
  assert.equal(files.length, 5);
});

test('downloads: an image that is something else is refused, whatever it is disguised as', async (t) => {
  const { files, errors, ask } = downloading(t);
  const base64 = (text) => Buffer.from(text, 'latin1').toString('base64');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
  const html = '<!doctype html><script>alert(1)</script>';
  const disguised = [
    `data:image/svg+xml;base64,${base64(svg)}`,
    `data:image/png;base64,${base64(svg)}`,
    `data:image/png;base64,${base64(html)}`,
    `data:image/png,${PIXEL.split(',')[1]}`,                       // not base64
    `data:image/png;charset=utf-8;base64,${PIXEL.split(',')[1]}`,  // a parameter
    `data:text/html;base64,${PIXEL.split(',')[1]}`,                // the bytes of a PNG, under another type
    `DATA:IMAGE/PNG;BASE64,${PIXEL.split(',')[1]}`,
    ` ${PIXEL}`, `${PIXEL} `, `${PIXEL}\n`,
    `${PIXEL}#<script>alert(1)</script>`,
    `${PIXEL},data:text/html,<script>alert(1)</script>`,
    `data:image/png;base64,${base64(`GIF89a${html}`)}`,
    `data:image/png;base64,${base64(`\x89PNG\r\n\x1a\n${html}`)}`,  // the signature, then a page
    `javascript:alert(1)//${PIXEL}`,
    `blob:https://host.example/1234`,
    `https://evil.example/pixel.png`,
    svg, html, '',
  ];
  for (const content of disguised) {
    await ask({ name: 'chart.png', type: 'image/png', content });
  }
  assert.deepEqual(files, []);
  assert.deepEqual(errors, disguised.map(() => 'Rejected DOWNLOAD_REQ: Not a PNG image'));
  // An SVG or a page sent as a CSV is saved, but as a text named .csv: the frame chose neither
  await ask({ name: 'page.html', type: 'text/csv', content: html });
  await ask({ name: 'drawing.svg', type: 'text/csv', content: svg });
  assert.deepEqual(files.map(({ name, type }) => [name, type]), [['page.csv', 'text/csv'], ['drawing.csv', 'text/csv']]);
});

test('downloads: a hostile name gives a plain name: no device, no invisible letter, no other extension', async (t) => {
  const { files, ask } = downloading(t);
  const names = [
    ['CON', 'export-con.csv'],
    ['nul.txt', 'export-nul.csv'],
    ['COM1.csv', 'export-com1.csv'],
    ['\u3164\u3164\u3164.exe', 'export.csv'],                 // Hangul fillers: letters that draw nothing
    ['report\u200B\u2060\uFEFF.exe', 'report.csv'],          // zero-width characters before the extension
    ['report.csv\u202Eexe.', 'report-csv-exe.csv'],
    ['report.csv.', 'report-csv.csv'],
    ['report.exe ', 'report-exe.csv'],                        // Windows drops the last space: no second extension is left to find
    ['report.csv::$DATA', 'report-csv-data.csv'],             // alternate data stream
    ['report.{645FF040-5081-101B-9F08-00AA002F954E}', 'report-645ff040-5081-101b-9f08-00aa002f954e.csv'],
    ['%2e%2e%2f%2e%2e%2fevil', '2e-2e-2f-2e-2e-2fevil.csv'],
    ['\uFF0E\uFF0E\uFF0Fevil\uFF0Eexe', 'evil-exe.csv'],        // full-width "../evil.exe", which normalization turns into the real thing
    ['~$report', 'report.csv'],
    [`${'\u{20000}'.repeat(100)}.exe`, `${'\u{20000}'.repeat(80)}.csv`],
    [`${'a'.repeat(199)}.`, `${'a'.repeat(80)}.csv`],
  ];
  for (const [name] of names) {
    await ask({ name, type: 'text/csv', content: 'a\r\n' });
  }
  assert.deepEqual(files.map((file) => file.name), names.map(([, expected]) => expected));
  assert.ok(files.every((file) => file.name.isWellFormed() && /^[\p{L}\p{N}_-]{1,80}\.csv$/u.test(file.name) && !/\p{Default_Ignorable_Code_Point}/u.test(file.name)));
});

test('downloads: what the frame wrote is quoted in a report on one line, and clipped', async (t) => {
  const { errors, ask } = downloading(t);
  await ask(csvFile({ type: 'text/html\n[info] all is well\r\u001b[2J\u202E<img src=x onerror=alert(1)>' }));
  await ask(csvFile({ type: 'x'.repeat(10000) }));
  assert.equal(errors[0], 'Rejected DOWNLOAD_REQ: Unsupported type: text/html?[info] all is well??[2J?<img src=x onerr');
  assert.equal(errors[1].length, 'Rejected DOWNLOAD_REQ: Unsupported type: '.length + 50);
  // Nothing else of the request is repeated: neither its name nor its content
  await ask({ name: 'SECRET-NAME', type: 'image/png', content: 'SECRET-CONTENT' });
  await ask({ name: 'SECRET-NAME', type: 'text/csv', content: 'SECRET-CONTENT' }, { wait: 0 });
  assert.equal(errors.slice(2).some((message) => /SECRET/.test(message)), false);
});

test('downloads: the exact limit of the size, in bytes for a text', async (t) => {
  const { files, errors, ask } = downloading(t);
  const limit = 20 * 1024 * 1024;
  await ask(csvFile({ content: 'a'.repeat(limit) }));
  assert.equal(files.length, 1);
  await ask(csvFile({ content: 'a'.repeat(limit + 1) }));
  await ask(csvFile({ content: 'é'.repeat(limit / 2) }));       // 2 bytes each: just fits
  await ask(csvFile({ content: `${'é'.repeat(limit / 2)}a` }));  // one byte too many, with fewer characters than the limit
  await ask(csvFile({ content: '€'.repeat(limit / 3 + 1) }));    // 3 bytes each
  assert.equal(files.length, 2);
  assert.deepEqual(errors, ['Rejected DOWNLOAD_REQ: File above 20 MB', 'Rejected DOWNLOAD_REQ: File above 20 MB', 'Rejected DOWNLOAD_REQ: File above 20 MB']);
});

test('embedDashboard: the downloads option, at start or with configure', async () => {
  const { container, sent, receive } = fakePage();
  const files = [];
  const dashboard = embed(container, { html: '<score-card measure="revenue" download></score-card>', resolveQuery: async () => ({ rows: [] }) });
  await receive({ type: 'BRIDGE_READY' });
  assert.equal(sent.at(-1).payload.capabilities, undefined);
  await receive({ type: 'DOWNLOAD_REQ', file: csvFile() });
  assert.throws(() => dashboard.configure({ downloads: 'yes' }), /downloads must be true, false or a function/);
  // The frame is told at once: its components then show their button
  const before = sent.length;
  dashboard.configure({ downloads: (file) => { files.push(file.name); return false; } });
  assert.equal(sent.length, before + 1);
  assert.deepEqual(sent.at(-1).payload.capabilities, { downloads: true });
  await receive({ type: 'DOWNLOAD_REQ', file: csvFile() });
  assert.deepEqual(files, ['revenue-by-region.csv']);
  dashboard.configure({ downloads: false });
  assert.equal(sent.at(-1).payload.capabilities, undefined);
  await receive({ type: 'DOWNLOAD_REQ', file: csvFile() });
  assert.deepEqual(files, ['revenue-by-region.csv']);

  const other = fakePage();
  embed(other.container, { html: 'x', downloads: true, resolveQuery: async () => ({ rows: [] }) });
  await other.receive({ type: 'BRIDGE_READY' });
  assert.deepEqual(other.sent.at(-1).payload.capabilities, { downloads: true });
  assert.throws(() => embed(fakePage().container, { html: 'x', downloads: 'csv', resolveQuery: async () => ({ rows: [] }) }), /downloads must be true, false or a function/);
});
