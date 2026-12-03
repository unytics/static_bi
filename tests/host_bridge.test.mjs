import test from 'node:test';
import assert from 'node:assert/strict';
import { HostBridge, sanitizeSpec, sanitizeFilters, restrictFilters, buildSrcdoc, buildDashboardDocument, bundleModules, buildCsp, DEFAULT_CSP } from '../src/connectors/host-bridge.js';

const DICTIONARY = { metrics: ['revenue', 'gross_margin'], dimensions: ['region', 'channel', 'store_code'], attributes: ['city'] };

function setup(options = {}) {
  const sent = [];
  const resolved = [];
  const frame = { postMessage: (message, target) => sent.push({ ...message, target }) };
  const bridge = new HostBridge({
    iframe: { contentWindow: frame },
    target: null,  // no window in Node: messages are given to handleMessage directly
    dictionary: DICTIONARY,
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

test('rejects mode "table" when table mode is disabled', async () => {
  const { sent, resolved, receive } = setup();
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: { mode: 'table', table: 'sales', metrics: ['sum(revenue)'], dimensions: ['region'] } });
  await receive({ type: 'QUERY_REQ', reqId: 'q2', spec: 'select * from users' });
  await receive({ type: 'QUERY_REQ', reqId: 'q3', spec: { mode: 'sql', sql: 'select 1' } });
  assert.equal(resolved.length, 0);
  assert.match(sent[0].error, /Table mode .* is disabled/);
  assert.match(sent[1].error, /Unknown named query/);
  assert.match(sent[2].error, /Unsupported query mode/);
  assert.equal(sent[0].rows, undefined);
});

test('table mode enabled: strict validation of every expression', async () => {
  const { sent, resolved, receive } = setup({ allowTableMode: true, tables: { sales: ['region', 'revenue', 'date'] } });
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: { mode: 'table', table: 'sales', metrics: ['sum(revenue)'], dimensions: ['region'], filters: { region: 'Bretagne' }, limit: 3 } });
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].table, 'sales');
  const attacks = [
    { table: 'users', metrics: ['count(*)'] },
    { table: 'sales', metrics: ["(select count(*) from read_csv('https://evil.example/x'))"] },
    { table: 'sales', metrics: ['sum(revenue)'], where: '1 = 1' },
    { table: 'sales', metrics: ['sum(revenue)'], dimensions: ['password'] },
    { table: 'sales', metrics: ['sum(revenue)'], sort_by: 'region; drop table sales' },
    { table: 'sales', metrics: ['sum(revenue)'], limit: '10; drop table sales' },
  ];
  for (const attack of attacks) {
    await receive({ type: 'QUERY_REQ', reqId: 'x', spec: { mode: 'table', ...attack } });
    assert.ok(sent.at(-1).error, JSON.stringify(attack));
  }
  assert.equal(resolved.length, 1);
});

test('fields added by the iframe are dropped; what depends on the user is added by enforce', async () => {
  const { resolved, receive } = setup({
    enforce: (spec) => ({ ...spec, filters: restrictFilters(spec.filters, { region: ['Île-de-France'] }), user_scope: 'region:idf' }),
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
  assert.equal('params' in sanitizeSpec(raw, { dictionary: DICTIONARY }), false);
  // The Host decides what a param may be: return the clean params, or throw
  const sanitizeParams = (params) => {
    if (!['all', 'like_for_like'].includes(params.scope)) {
      throw new Error('Invalid scope');
    }
    return { scope: params.scope };
  };
  assert.deepEqual(sanitizeSpec(raw, { dictionary: DICTIONARY, sanitizeParams }).params, { scope: 'like_for_like' });
  assert.throws(() => sanitizeSpec(semantic({ params: { scope: 'everything' } }), { dictionary: DICTIONARY, sanitizeParams }), /Invalid scope/);
  assert.throws(() => sanitizeSpec(semantic({ params: ['scope'] }), { dictionary: DICTIONARY, sanitizeParams }), /params must be an object/);
  assert.equal('params' in sanitizeSpec(semantic(), { dictionary: DICTIONARY, sanitizeParams }), false);
  assert.equal('params' in sanitizeSpec(semantic({ params: { scope: 'all' } }), { dictionary: DICTIONARY, sanitizeParams: () => ({}) }), false);
  // Table mode too
  const table = { mode: 'table', table: 'sales', metrics: ['sum(revenue)'], dimensions: [], params: { scope: 'all' } };
  assert.deepEqual(sanitizeSpec(table, { allowTableMode: true, tables: { sales: ['revenue'] }, sanitizeParams }).params, { scope: 'all' });
});

test('white lists of the dictionary and strict types', () => {
  const config = { dictionary: DICTIONARY };
  const bad = [
    semantic({ metrics: ['salaries'] }),
    semantic({ metrics: [] }),
    semantic({ metrics: 'revenue' }),
    semantic({ dimensions: ['password'] }),
    semantic({ attributes: ['iban'] }),
    semantic({ filters: { password: 'x' } }),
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
  assert.deepEqual(sanitizeFilters({ region: 'a', channel: ['b', 3, true] }, DICTIONARY.dimensions), { region: 'a', channel: ['b', 3, true] });
});

test('a dimension without metric asks for the values of that dimension (ui-filter)', () => {
  const values = { mode: 'semantic', metrics: [], dimensions: ['region'], filters: null, date_range: null, sort_by: 'region', sort_ascending: true };
  const clean = sanitizeSpec(values, { dictionary: DICTIONARY });
  assert.deepEqual(clean.metrics, []);
  assert.deepEqual(clean.dimensions, ['region']);
  assert.equal(clean.sort_by, 'region');
  // Engines that need a metric: the Host names the one to use
  assert.deepEqual(sanitizeSpec(values, { dictionary: DICTIONARY, valuesMetric: 'revenue' }).metrics, ['revenue']);
  assert.deepEqual(sanitizeSpec({ ...values, metrics: undefined }, { dictionary: DICTIONARY }).metrics, []);
  // Still refused: neither metric nor dimension, or a dimension outside the dictionary
  assert.throws(() => sanitizeSpec({ mode: 'semantic', metrics: [] }, { dictionary: DICTIONARY }), /metrics is required/);
  assert.throws(() => sanitizeSpec({ ...values, dimensions: ['password'] }, { dictionary: DICTIONARY }), /Unknown dimensions/);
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
  const config = { dictionary: DICTIONARY };
  assert.equal(sanitizeSpec(semantic({ date_granularity: 'month', sort_by: 'date' }), config).sort_by, 'date');
  assert.equal(sanitizeSpec(semantic({ date_granularity: 'month', sort_by: 'mois' }), { ...config, timeColumn: 'mois' }).sort_by, 'mois');
  assert.throws(() => sanitizeSpec(semantic({ sort_by: 'date' }), config), /Invalid sort_by/);  // no time column without granularity
});

test('named queries are defined by the Host and go through enforce', async () => {
  const { sent, resolved, receive, bridge } = setup({
    namedQueries: { top: (state) => ({ mode: 'semantic', metrics: ['gross_margin'], filters: state.filters }) },
    enforce: (spec) => ({ ...spec, enforced: true }),
  });
  bridge.state.filters = { channel: 'Web' };
  await receive({ type: 'QUERY_REQ', reqId: 'q1', spec: 'top' });
  assert.deepEqual(resolved[0], { mode: 'semantic', metrics: ['gross_margin'], filters: { channel: 'Web' }, enforced: true });
  await receive({ type: 'QUERY_REQ', reqId: 'q2', spec: 'constructor' });
  assert.match(sent.at(-1).error, /Unknown named query/);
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
  await receive({ type: 'FILTER_SET', filters: { password: 'x' } });
  assert.equal(changes.length, 1);
  assert.match(errors[0].message, /Rejected FILTER_SET/);
  bridge.setState({ theme: { mode: 'dark' } });
  assert.equal(sent.at(-1).type, 'STATE_SYNC');
  assert.equal(sent.at(-1).payload.theme.mode, 'dark');
  assert.deepEqual(sent.at(-1).payload.filters, { region: ['Bretagne', 'Occitanie'] });
});

test('srcdoc: CSP first in <head>, no outgoing connection allowed', () => {
  const html = buildDashboardDocument({ body: '<score-card measure="revenue"></score-card>', modules: ['@bi-components/src/components/score_cards.js'], theme: 'dark' });
  assert.match(html, /<script type="module">import "@bi-components\/src\/components\/score_cards\.js";<\/script>/);
  assert.match(html, /<head>\n<meta http-equiv="Content-Security-Policy"/);
  assert.match(html, /data-theme="dark"/);
  assert.match(DEFAULT_CSP, /connect-src 'none'/);
  assert.match(DEFAULT_CSP, /form-action 'none'/);
  assert.match(DEFAULT_CSP, /img-src data: blob:/);
  assert.match(DEFAULT_CSP, /default-src 'none'/);
  assert.match(DEFAULT_CSP, /frame-src 'none'/);
  assert.doesNotMatch(DEFAULT_CSP, /https?:/);  // no external origin at all by default
  assert.match(buildCsp(['https://cdn.acme.com']), /script-src 'unsafe-inline' data: https:\/\/cdn\.acme\.com; style-src 'unsafe-inline';/);
  assert.match(buildCsp({ styles: ['https://cdn.acme.com/a.css'] }), /script-src 'unsafe-inline' data:; style-src 'unsafe-inline' https:\/\/cdn\.acme\.com\/a\.css;/);
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'));
  // The lockdown script runs before anything else of the page
  assert.ok(html.indexOf('RTCPeerConnection') < html.indexOf('<script type="module">'));
  assert.ok(html.indexOf('RTCPeerConnection') < html.indexOf('<body>'));
  // Shadow roots declared in the HTML of the dashboard are neutralized
  const declared = buildDashboardDocument({ body: '<div><template ShadowRootMode="closed"><iframe srcdoc="x"></iframe></template></div>' });
  assert.doesNotMatch(declared.slice(declared.indexOf("<body>")), /\sshadowrootmode/i);
});

// ---------------------------------------------------------------------------
// Libraries of the iframe: inlined by default, or loaded from a chosen CDN
// ---------------------------------------------------------------------------

const CDN = 'https://cdn.jsdelivr.net/npm';
const FILES = {
  'https://host.test/src/components/chart.js': `import * as echarts from '${CDN}/echarts@6.1.0/dist/echarts.esm.min.js';\nimport { helper } from './helper.js';\nexport const lazy = () => import("${CDN}/ssf@0.11.2/+esm");`,
  'https://host.test/src/components/helper.js': 'export const helper = 1;',
  [`${CDN}/echarts@6.1.0/dist/echarts.esm.min.js`]: 'export const init = () => "echarts";',
  [`${CDN}/ssf@0.11.2/+esm`]: 'import frac from "/npm/frac@1.1.2/+esm";export default frac;',
  [`${CDN}/frac@1.1.2/+esm`]: 'export default "frac";',
  'https://host.test/vendor/echarts.js': 'export const init = () => "own copy";',
};

async function withFetch(run) {
  const original = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (address) => {
    fetched.push(String(address));
    const url = String(address).split('#')[0];
    return { ok: url in FILES, status: url in FILES ? 200 : 404, text: async () => FILES[url] };
  };
  try {
    return await run(fetched);
  }
  finally {
    globalThis.fetch = original;
  }
}

const decode = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64').toString();
const ENTRY = ['https://host.test/src/components/chart.js'];

const ECHARTS = `${CDN}/echarts@6.1.0/dist/echarts.esm.min.js`;
const SSF = `${CDN}/ssf@0.11.2/+esm`;
const FRAC = `${CDN}/frac@1.1.2/+esm`;
const CHART = 'https://host.test/src/components/chart.js';
const HELPER = 'https://host.test/src/components/helper.js';
const DAISY = `${CDN}/daisyui@5.8.3/daisyui.css`;
const TAILWIND = `${CDN}/@tailwindcss/browser@4.3.5/dist/index.global.js`;
const D3 = `${CDN}/d3@7.9.0/+esm`;
const D3_ARRAY = `${CDN}/d3-array@3.2.4/+esm`;
Object.assign(FILES, {
  [DAISY]: '.btn{color:red}',
  [TAILWIND]: 'window.tailwind = "</script>";',
  [D3]: 'export * from "/npm/d3-array@3.2.4/+esm";',
  [D3_ARRAY]: 'export const sum = () => 0;',
});
const EXTRAS = { styles: [DAISY], scripts: [TAILWIND], importMap: { d3: D3 } };
const scriptsOf = (csp) => csp.match(/script-src ([^;]*);/)[1].split(' ').slice(2).sort();
const stylesOf = (csp) => csp.match(/style-src ([^;]*);/)[1].split(' ').slice(1);

test('embedded (default): everything is in the import map, the iframe gets no network access', async () => {
  await withFetch(async () => {
    const { modules, importMap, head, csp } = await bundleModules({ modules: ENTRY });
    assert.equal(csp, DEFAULT_CSP);
    assert.deepEqual(head, []);
    // The iframe imports the module by its address, which the import map turns into the embedded copy
    assert.deepEqual(modules, ENTRY);
    assert.deepEqual(Object.keys(importMap.imports).sort(), [ECHARTS, FRAC, SSF, CHART, HELPER].sort());
    assert.ok(Object.values(importMap.imports).every((url) => url.startsWith('data:text/javascript;base64,')));
    // A data: URL cannot resolve a relative import: they are made absolute, and resolved by the import map too
    const chart = decode(importMap.imports[CHART]);
    assert.ok(chart.includes(`from '${ECHARTS}'`));
    assert.ok(chart.includes(`from '${HELPER}'`));
    assert.equal(decode(importMap.imports[HELPER]), 'export const helper = 1;');
    assert.ok(decode(importMap.imports[SSF]).includes(`from "${FRAC}"`));
    const html = buildDashboardDocument({ body: '<bar-chart></bar-chart>', modules, importMap, csp });
    assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script type="importmap">'));
    assert.ok(html.indexOf('<script type="importmap">') < html.indexOf('<script type="module"'));
    assert.ok(html.includes(`<script type="module">import "${CHART}";</script>`));
    // A list of addresses is the short form, and { url } the long form of an address
    assert.deepEqual(await bundleModules(ENTRY), { modules, importMap, head, csp });
    assert.deepEqual(await bundleModules({ modules: [{ url: CHART }] }), { modules, importMap, head, csp });
    assert.deepEqual(await bundleModules(['./chart.js'], { base: CHART }), { modules, importMap, head, csp });
    // Styles, scripts and named modules are embedded too
    const all = await bundleModules({ modules: ENTRY, ...EXTRAS });
    assert.equal(all.csp, DEFAULT_CSP);
    assert.equal(all.head[0].text, '.btn{color:red}');
    assert.equal(decode(all.head[1].src), 'window.tailwind = "</script>";');
    assert.equal(all.importMap.imports.d3, all.importMap.imports[D3]);
    assert.ok(decode(all.importMap.imports.d3).includes(`from "${D3_ARRAY}"`));
    assert.equal(decode(all.importMap.imports[D3_ARRAY]), 'export const sum = () => 0;');
  });
});

test('embedded: the Host can fetch the copies from its own domain', async () => {
  await withFetch(async (fetched) => {
    const source = (url) => (url.includes('echarts') ? 'https://host.test/vendor/echarts.js' : url);
    const { importMap } = await bundleModules({ modules: ENTRY, source });
    assert.match(decode(importMap.imports[ECHARTS]), /own copy/);
    assert.ok(fetched.includes('https://host.test/vendor/echarts.js'));
  });
});

test('embedded: text that only looks like an import in a library does not break the bundle', async () => {
  const original = FILES[ECHARTS];
  FILES[ECHARTS] = 'export const init = () => "echarts";const help=`copy the file from "/not/a/module" then import "./neither.js"`;';
  const warn = console.warn;
  const warnings = [];
  console.warn = (message) => warnings.push(message);
  try {
    await withFetch(async () => {
      const { importMap } = await bundleModules({ modules: ENTRY, source: (url) => `${url}#fresh` });  // `source` also bypasses the cache of the other tests
      assert.equal(decode(importMap.imports[ECHARTS]), FILES[ECHARTS]);  // left untouched
      assert.equal(warnings.length, 2);
    });
  }
  finally {
    console.warn = warn;
    FILES[ECHARTS] = original;
  }
});

test('inline: false: nothing is embedded, the iframe downloads the files and its CSP names each of them', async () => {
  await withFetch(async () => {
    const { modules, importMap, head, csp } = await bundleModules({ modules: ENTRY, ...EXTRAS, inline: false });
    assert.deepEqual(modules, ENTRY);
    assert.deepEqual(importMap, { imports: { d3: D3 } });  // only the name a script imports
    assert.deepEqual(head, [{ type: 'style', href: DAISY }, { type: 'script', src: TAILWIND }]);
    // Every file, including what a module or a library imports itself; never a whole domain
    assert.deepEqual(scriptsOf(csp), [ECHARTS, FRAC, SSF, CHART, HELPER, TAILWIND, D3, D3_ARRAY].sort());
    assert.deepEqual(stylesOf(csp), [DAISY]);
    assert.match(csp, /connect-src 'none'/);
    const html = buildDashboardDocument({ modules, importMap, head, csp });
    assert.ok(!html.includes('data:text/javascript'));
  });
});

test('one file can be embedded or downloaded whatever the others do', async () => {
  await withFetch(async () => {
    // Everything downloaded, except our modules: the libraries they import follow the option
    const ours = await bundleModules({ modules: [{ url: CHART, inline: true }], styles: [DAISY], inline: false });
    assert.deepEqual(Object.keys(ours.importMap.imports).sort(), [CHART, HELPER].sort());
    assert.deepEqual(scriptsOf(ours.csp), [ECHARTS, FRAC, SSF].sort());
    assert.deepEqual(ours.head, [{ type: 'style', href: DAISY }]);
    // Everything embedded, except one stylesheet and our modules
    const mixed = await bundleModules({
      modules: [{ url: CHART, inline: false }],
      styles: [{ url: DAISY, inline: false, integrity: 'sha384-style' }],
      scripts: [TAILWIND],
      importMap: { d3: { url: D3, integrity: 'sha384-unused' } },
    });
    assert.deepEqual(scriptsOf(mixed.csp), [CHART, HELPER].sort());
    assert.deepEqual(Object.keys(mixed.importMap.imports).sort(), [ECHARTS, FRAC, SSF, D3, D3_ARRAY, 'd3'].sort());
    assert.match(mixed.importMap.imports.d3, /^data:/);
    assert.deepEqual(mixed.head[0], { type: 'style', href: DAISY, integrity: 'sha384-style' });
    assert.match(mixed.head[1].src, /^data:/);
    assert.equal(mixed.importMap.integrity, undefined);  // an embedded file needs no check
    assert.deepEqual(stylesOf(mixed.csp), [DAISY]);
    // A named module downloaded while the rest is embedded
    const named = await bundleModules({ modules: ENTRY, importMap: { d3: { url: D3, inline: false } } });
    assert.equal(named.importMap.imports.d3, D3);
    assert.deepEqual(scriptsOf(named.csp), [D3, D3_ARRAY].sort());
  });
});

test('a module reached both ways is embedded once, and the downloaded modules use that copy', async () => {
  FILES['https://host.test/src/components/table.js'] = "import { helper } from './helper.js';";
  try {
    await withFetch(async () => {
      const TABLE = 'https://host.test/src/components/table.js';
      for (const modules of [[{ url: CHART, inline: true }, TABLE], [TABLE, { url: CHART, inline: true }]]) {
        const { importMap, csp } = await bundleModules({ modules, inline: false });
        assert.match(importMap.imports[HELPER], /^data:/);   // the browser gives it to table.js too: one instance
        assert.ok(!scriptsOf(csp).includes(HELPER));
        assert.ok(scriptsOf(csp).includes(TABLE));
      }
    });
  }
  finally {
    delete FILES['https://host.test/src/components/table.js'];
  }
});

test('downloaded files: integrity, and addresses that name one file', async () => {
  await withFetch(async () => {
    const { importMap, head, csp } = await bundleModules({
      modules: [{ url: CHART, integrity: 'sha384-chart' }],
      styles: [{ url: DAISY, integrity: 'sha384-style' }],
      scripts: [`${TAILWIND}?v=1`],
      importMap: { d3: { url: D3, integrity: 'sha384-d3' } },
      inline: false,
    });
    assert.deepEqual(head, [{ type: 'style', href: DAISY, integrity: 'sha384-style' }, { type: 'script', src: `${TAILWIND}?v=1` }]);
    assert.deepEqual(importMap.integrity, { [CHART]: 'sha384-chart', [D3]: 'sha384-d3' });
    assert.ok(scriptsOf(csp).includes(TAILWIND));  // without the query string
    assert.ok(!csp.includes('https://cdn.jsdelivr.net '));
  });
});

test('importMap: an address or a prefix gives your own copy of what the modules import', async () => {
  const OWN = {
    'https://cdn.acme.com/npm/echarts@6.1.0/dist/echarts.esm.min.js': 'export const init = () => "own";',
    'https://cdn.acme.com/npm/ssf@0.11.2/+esm': 'import frac from "/npm/frac@1.1.2/+esm";export default frac;',
    'https://cdn.acme.com/npm/frac@1.1.2/+esm': 'export default "own frac";',
    'https://cdn.acme.com/libs/echarts.js': 'export const init = () => "other layout";',
  };
  Object.assign(FILES, OWN);
  try {
    await withFetch(async (fetched) => {
      const mirror = { 'https://cdn.jsdelivr.net/': 'https://cdn.acme.com/' };
      // Downloaded: the import map sends the address written in the components to yours; the CSP names your files
      const loaded = await bundleModules({ modules: ENTRY, inline: false, importMap: mirror });
      assert.deepEqual(loaded.importMap.imports, {
        [ECHARTS]: 'https://cdn.acme.com/npm/echarts@6.1.0/dist/echarts.esm.min.js',
        [SSF]: 'https://cdn.acme.com/npm/ssf@0.11.2/+esm',
      });
      assert.deepEqual(scriptsOf(loaded.csp), [CHART, HELPER, ...Object.keys(OWN).slice(0, 3)].sort());  // with what your copy imports
      assert.doesNotMatch(loaded.csp, /jsdelivr/);
      assert.ok(!fetched.some((url) => url.includes('jsdelivr')));
      // Embedded: the copies are what the Host reads
      const inlined = await bundleModules({ modules: ENTRY, importMap: mirror });
      assert.match(decode(inlined.importMap.imports[ECHARTS]), /own/);
      assert.equal(inlined.csp, DEFAULT_CSP);
      // An exact address wins over a prefix; what has no rule stays where it is
      const exact = await bundleModules({ modules: ENTRY, inline: false, importMap: { [ECHARTS]: 'https://cdn.acme.com/libs/echarts.js' } });
      assert.deepEqual(exact.importMap.imports, { [ECHARTS]: 'https://cdn.acme.com/libs/echarts.js' });
      assert.deepEqual(scriptsOf(exact.csp), [CHART, HELPER, 'https://cdn.acme.com/libs/echarts.js', SSF, FRAC].sort());
      const both = await bundleModules({ modules: ENTRY, inline: false, importMap: { ...mirror, [ECHARTS]: 'https://cdn.acme.com/libs/echarts.js' } });
      assert.equal(both.importMap.imports[ECHARTS], 'https://cdn.acme.com/libs/echarts.js');
      // A name and a prefix together: the name gives the final address, an import map is not applied twice
      const named = await bundleModules({ inline: false, importMap: { ...mirror, ssf: SSF } });
      assert.equal(named.importMap.imports.ssf, 'https://cdn.acme.com/npm/ssf@0.11.2/+esm');
      // A prefix offers nothing by itself: without a module importing something, the iframe may download nothing
      assert.equal((await bundleModules({ inline: false, importMap: mirror })).csp, DEFAULT_CSP);

      // An exact address nothing imports is a mistake: a former version, most of the time
      await assert.rejects(bundleModules({ modules: ENTRY, importMap: { [`${CDN}/echarts@5.0.0/dist/echarts.esm.min.js`]: 'https://cdn.acme.com/libs/echarts.js' } }), /no module imports .*echarts@5\.0\.0/);
      for (const importMap of [null, [], 'https://cdn.acme.com', { 'https://cdn.jsdelivr.net/': 'https://cdn.acme.com' }, { [ECHARTS]: '/libs/echarts.js' }, { [ECHARTS]: { url: 'https://cdn.acme.com/libs/echarts.js' } }, { './d3': D3 }, { d3: 3 }]) {
        await assert.rejects(bundleModules({ modules: ENTRY, importMap }), /importMap/, JSON.stringify(importMap));
      }
    });
  }
  finally {
    Object.keys(OWN).forEach((url) => delete FILES[url]);
  }
});

test('the former options are refused with what replaces them, and unknown ones are named', async () => {
  await withFetch(async () => {
    await assert.rejects(bundleModules(ENTRY, { libraries: 'url' }), /no longer has a "libraries" option: use `inline: false`.*`importMap`/);
    await assert.rejects(bundleModules(ENTRY, { libraries: 'jsdelivr' }), /no longer has a "libraries" option/);
    await assert.rejects(bundleModules({ modules: ENTRY, components: 'url' }), /no longer has a "components" option/);
    await assert.rejects(bundleModules(ENTRY, { resources: [] }), /no longer has a "resources" option: use `styles`, `scripts`/);
    await assert.rejects(bundleModules({ modules: ENTRY, style: [DAISY] }), /has no "style" option\. It takes modules, styles, scripts, importMap, inline/);
    await assert.rejects(bundleModules({ modules: ENTRY, inline: 'url' }), /inline must be true or false/);
    await assert.rejects(bundleModules(CHART), /expects \{ modules/);
    await assert.rejects(bundleModules({ modules: CHART }), /modules must be a list/);
  });
});

test('anything else than the address of one file is refused', async () => {
  await withFetch(async () => {
    const refused = [
      [{ styles: [{ href: DAISY }] }, /styles: a file is its address/],
      [{ styles: [null] }, /styles: a file is its address/],
      [{ scripts: [{ url: TAILWIND, as: 'tailwind' }] }, /scripts: a file is its address/],
      [{ styles: [{ url: DAISY, inline: 'no' }] }, /styles: a file is its address/],
      [{ styles: ['https://cdn.jsdelivr.net/npm/daisyui@5.8.3/'], inline: false }, /address of one file/],
      [{ scripts: ["https://cdn.jsdelivr.net/a;b.js"], inline: false }, /address of one file/],
      [{ scripts: [{ url: 'data:text/javascript,1', inline: false }] }, /address of one file/],
    ];
    for (const [options, message] of refused) {
      await assert.rejects(bundleModules({ modules: ENTRY, ...options }), message, JSON.stringify(options));
    }
  });
});

test('document: stylesheets before the css of the Host, scripts after the lockdown and before the modules', () => {
  const head = [
    { type: 'script', src: 'https://cdn.test/tailwind.js', integrity: 'sha384-"x' },
    { type: 'style', href: 'https://cdn.test/daisy.css?a=1&b=2' },
    { type: 'style', text: 'a{}</STYLE><script>alert(1)</script>' },
    { type: 'script', src: 'data:text/javascript;base64,AAAA' },
  ];
  const html = buildDashboardDocument({ head, css: '.host{}', modules: ['@bi-components/x.js'], importMap: { imports: {} }, allow: { scripts: ['https://cdn.test/tailwind.js'], styles: ['https://cdn.test/daisy.css'] } });
  const order = ['Content-Security-Policy', '<link rel="stylesheet" href="https://cdn.test/daisy.css?a=1&amp;b=2" crossorigin="anonymous">', '<style>a{}<\\/style><script>alert(1)</script></style>', '<style>.host{}</style>', 'RTCPeerConnection',
    '<script src="https://cdn.test/tailwind.js" crossorigin="anonymous" integrity="sha384-&quot;x"></script>', '<script src="data:text/javascript;base64,AAAA"></script>', '<script type="importmap">', '<script type="module">'];
  const positions = order.map((text) => html.indexOf(text));
  assert.ok(positions.every((position) => position >= 0), JSON.stringify(positions));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  // The policy is built from `allow` when no `csp` is given (a bundle prepared on a server), in both documents
  assert.match(html, /script-src 'unsafe-inline' data: https:\/\/cdn\.test\/tailwind\.js; style-src 'unsafe-inline' https:\/\/cdn\.test\/daisy\.css;/);
  assert.match(buildSrcdoc({ allow: { styles: ['https://cdn.test/daisy.css'] } }), /^<!doctype html>\n<html>\n<head>\n<meta[^>]*style-src 'unsafe-inline' https:\/\/cdn\.test\/daisy\.css;/);
  assert.throws(() => buildDashboardDocument({ head: [{ type: 'script', text: 'alert(1)' }] }), /Unknown resource/);
});

test('row-level security fails closed: an empty scope is an access error, never "no filter"', () => {
  for (const empty of [[], null, undefined]) {
    assert.throws(() => restrictFilters(null, { store_code: empty }), /Access denied: no access to any store_code/);
    assert.throws(() => restrictFilters({ store_code: 'M001' }, { store_code: empty }), /Access denied/);
    assert.throws(() => restrictFilters({ region: 'Bretagne' }, { region: ['Bretagne'], store_code: empty }), /Access denied/);
  }
});

test('a failed library download is not cached: the next bundle tries again', async () => {
  const library = `${CDN}/echarts@6.1.0/dist/echarts.esm.min.js`;
  const original = FILES[library];
  const source = (url) => `${url}#retry`;
  delete FILES[library];  // network failure
  try {
    await withFetch(async () => {
      await assert.rejects(bundleModules({ modules: ENTRY, source }), /HTTP 404/);
      FILES[library] = original;  // the network is back
      const { importMap } = await bundleModules({ modules: ENTRY, source });
      assert.match(decode(importMap.imports[library]), /echarts/);
    });
  }
  finally {
    FILES[library] = original;
  }
});

// ---------------------------------------------------------------------------
// Hardening against a dashboard written by a malicious author
// ---------------------------------------------------------------------------

test('srcdoc: the dashboard sits in a second sandboxed frame, inside a document it does not control', () => {
  const html = buildSrcdoc({ body: '<p title="a &amp; b">"quoted"</p>', theme: 'dark' });
  // The outer document carries the policy that stops the dashboard from navigating itself away
  assert.match(html, /^<!doctype html>\n<html>\n<head>\n<meta http-equiv="Content-Security-Policy" content="[^"]*frame-src 'none'/);
  const inner = html.match(/<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="([^"]*)"><\/iframe>/);
  assert.ok(inner, 'inner frame: scripts only');
  // ... and holds the dashboard document, attribute-escaped
  const decoded = inner[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  assert.equal(decoded, buildDashboardDocument({ body: '<p title="a &amp; b">"quoted"</p>', theme: 'dark' }));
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
  assert.throws(() => sanitizeFilters({ region: long }, DICTIONARY.dimensions), /at most 256 characters/);
  assert.throws(() => sanitizeFilters({ region: ['ok', long] }, DICTIONARY.dimensions), /at most 256 characters/);
  assert.throws(() => sanitizeFilters(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`d${i}`, 'x']))), /Too many filters/);
  assert.deepEqual(sanitizeFilters({ region: 'x'.repeat(256) }, DICTIONARY.dimensions), { region: 'x'.repeat(256) });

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
