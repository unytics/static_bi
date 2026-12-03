// Host side of the sandboxed iframe architecture (the counterpart of iframe-bridge.js).
//
// The Host page owns the data, the state and the security rules. The iframe is untrusted:
// every incoming message is checked (sender identity + strict schema) before anything runs.
//
//   const bridge = new HostBridge({
//     iframe,                              // <iframe sandbox="allow-scripts">
//     resolveQuery: (spec) => backend(spec),   // returns { rows, meta }
//     dictionary: { metrics: [...], dimensions: [...], attributes: [...] },
//     enforce: (spec) => ({ ...spec, filters: restrictFilters(spec.filters, { region: user.regions }) }),
//   });

import { validateTableSpec } from './sql_compiler.js';

// Content Security Policy of the sandboxed iframe. No network at all by default.
// `scripts` and `styles` list what the iframe may download: the address of one file
// ('https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js': that file only),
// or an origin ('https://cdn.acme.com': everything it serves).
export function buildCsp(allow = {}) {
  const { scripts = [], styles = [] } = Array.isArray(allow) ? { scripts: allow } : allow;
  return [
    "default-src 'none'",
    ["script-src 'unsafe-inline' data:", ...scripts].join(' '),  // inline scripts + inlined modules
    ["style-src 'unsafe-inline'", ...styles].join(' '),
    'img-src data: blob:',
    'font-src data:',
    "connect-src 'none'",   // no fetch / XHR / WebSocket / EventSource / beacon
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",     // a frame of the document cannot be navigated to another address
  ].join('; ') + ';';
}

export const DEFAULT_CSP = buildCsp();

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IDENTIFIER = /^\w{1,100}$/;
const GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year'];
const COMPARISONS = ['yoy', 'mom', 'prev_period'];

// Everything coming from the iframe is bounded: a value the Host stores, logs or forwards
// must not be usable to carry large amounts of data out of the dashboard.
const MAX_TEXT = 256;
const isPrimitive = (value) => ['number', 'boolean'].includes(typeof value) || (typeof value === 'string' && value.length <= MAX_TEXT);
const clip = (value, length) => String(value ?? '').slice(0, length);

function fail(message) {
  throw new Error(message);
}

function names(value, allowed, label, { nullable = true } = {}) {
  if (value === null || value === undefined) {
    return nullable ? null : fail(`${label} is required`);
  }
  if (!Array.isArray(value) || value.length > 50 || value.some((name) => typeof name !== 'string')) {
    fail(`${label} must be a list of strings`);
  }
  for (const name of value) {
    if (allowed && !allowed.includes(name)) {
      fail(`Unknown ${label}: ${name}`);
    }
  }
  return value.length ? [...value] : (nullable ? null : fail(`${label} is required`));
}

function oneOf(value, allowed, label) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return typeof value === 'string' && allowed.includes(value) ? value : fail(`Invalid ${label}: ${String(value).slice(0, 50)}`);
}

export function sanitizeFilters(filters, allowedDimensions) {
  if (filters === null || filters === undefined) {
    return null;
  }
  if (typeof filters !== 'object' || Array.isArray(filters)) {
    fail('filters must be an object');
  }
  const clean = {};
  if (Object.keys(filters).length > 100) {
    fail('Too many filters');
  }
  for (const [dimension, value] of Object.entries(filters)) {
    if (allowedDimensions ? !allowedDimensions.includes(dimension) : dimension.length > 200) {
      fail(`Unknown filter dimension: ${dimension.slice(0, 50)}`);
    }
    const values = Array.isArray(value) ? value : [value];
    if (values.length > 1000 || !values.every(isPrimitive)) {
      fail(`Filter values must be primitives of at most ${MAX_TEXT} characters (dimension ${dimension})`);
    }
    clean[dimension] = Array.isArray(value) ? [...value] : value;
  }
  return Object.keys(clean).length ? clean : null;
}

// Row-level security: restricts the filters asked by the iframe to what the user may see.
// On a dimension the user is limited on, the asked values are intersected with the allowed ones,
// so a click on one allowed value still narrows the result (it is not overwritten by the whole list).
// Asking only for values outside the allowed ones is an access error.
// A user allowed nothing on a dimension (empty list) is refused: the function never returns an empty filter.
//   restrictFilters({ store_code: 'M001' }, { store_code: ['M001', 'M002'] })  ->  { store_code: 'M001' }
export function restrictFilters(filters, rowLevelFilters) {
  const restricted = { ...(filters || {}) };
  for (const [dimension, allowedValues] of Object.entries(rowLevelFilters || {})) {
    const allowed = [].concat(allowedValues ?? []);
    if (!allowed.length) {
      // An empty scope means "nothing", never "no restriction": an empty filter would be ignored downstream.
      fail(`Access denied: no access to any ${dimension}`);
    }
    const asked = restricted[dimension];
    if (asked === undefined || asked === null || (Array.isArray(asked) && !asked.length)) {
      restricted[dimension] = allowedValues;
      continue;
    }
    const kept = [].concat(asked).filter((value) => allowed.includes(value));
    if (!kept.length) {
      fail(`Access denied: no access to the requested ${dimension}`);
    }
    restricted[dimension] = Array.isArray(asked) && kept.length > 1 ? kept : kept[0];
  }
  return restricted;
}

export function sanitizeDateRange(range) {
  if (range === null || range === undefined) {
    return null;
  }
  const valid = Array.isArray(range) && range.length === 2 && range.every((date) => typeof date === 'string' && DATE.test(date));
  return valid ? [range[0], range[1]] : fail('date_range must be ["YYYY-MM-DD", "YYYY-MM-DD"]');
}

function sanitizeLimit(limit, maxLimit) {
  if (limit === null || limit === undefined) {
    return null;
  }
  return Number.isInteger(limit) && limit > 0 && limit <= maxLimit ? limit : fail('Invalid limit');
}

// `spec.params` is the extension point of a QuerySpec (`param-*` attributes of the components).
// The library does not know what they mean: they are kept only if the Host gives `sanitizeParams`,
// a function returning the clean params (or throwing). Without it they are dropped.
function sanitizeParams(params, config) {
  if (params === null || params === undefined || !config.sanitizeParams) {
    return {};
  }
  if (typeof params !== 'object' || Array.isArray(params)) {
    fail('params must be an object');
  }
  const clean = config.sanitizeParams({ ...params });
  return clean && Object.keys(clean).length ? { params: clean } : {};
}

// Rebuilds a clean QuerySpec from an untrusted message. Unknown keys are dropped: an iframe cannot
// add arguments to the query. What depends on the user (rights, cache keys...) is added by `enforce`,
// which is Host code.
//
// config: { dictionary: { metrics, dimensions, attributes }, valuesMetric, timeColumn, allowTableMode, tables: { name: [columns] },
//           namedQueries: [ids] or { id: spec }, comparisons, sanitizeParams, maxLimit }
export function sanitizeSpec(raw, config = {}) {
  const maxLimit = config.maxLimit || 10000;
  if (typeof raw === 'string') {
    // A string is never SQL: it is the id of a query registered by the Host.
    const known = Array.isArray(config.namedQueries) ? config.namedQueries.includes(raw) : Object.hasOwn(config.namedQueries || {}, raw);
    return IDENTIFIER.test(raw) && known ? raw : fail(`Unknown named query: ${raw.slice(0, 50)}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('Invalid query spec');
  }

  if (raw.mode === 'table') {
    if (!config.allowTableMode) {
      fail('Table mode (raw SQL expressions) is disabled on this Host');
    }
    const spec = {
      mode: 'table',
      table: typeof raw.table === 'string' ? raw.table : fail('Invalid table'),
      metrics: names(raw.metrics, null, 'metrics') || [],
      dimensions: names(raw.dimensions, null, 'dimensions') || [],
      breakdown: typeof raw.breakdown === 'string' ? raw.breakdown : null,
      attributes: names(raw.attributes, null, 'attributes') || [],
      filters: sanitizeFilters(raw.filters) || {},
      date_range: sanitizeDateRange(raw.date_range),
      sort_by: typeof raw.sort_by === 'string' ? raw.sort_by : null,
      sort_ascending: raw.sort_ascending === true,
      limit: sanitizeLimit(raw.limit, maxLimit),
    };
    if (raw.breakdown_limit !== undefined) {
      spec.breakdown_limit = sanitizeLimit(raw.breakdown_limit, 100);
    }
    if (raw.normalized === true) {
      spec.normalized = true;
    }
    if (raw.where) {
      fail('Raw "where" clauses are not allowed from an iframe');
    }
    Object.assign(spec, sanitizeParams(raw.params, config));
    // Every expression must only reference known columns and safe functions.
    return validateTableSpec(spec, config.tables || {});
  }

  if (raw.mode !== 'semantic') {
    fail(`Unsupported query mode: ${String(raw.mode).slice(0, 50)}`);
  }
  const dictionary = config.dictionary || {};
  const dimensions = names(raw.dimensions, dictionary.dimensions, 'dimensions');
  let metrics = names(raw.metrics, dictionary.metrics, 'metrics') || [];
  if (!metrics.length) {
    // No metric but a dimension: "which values does this dimension have?" (asked by <ui-filter>).
    // `valuesMetric` names the metric to use for engines that cannot run a query without one.
    if (!dimensions) {
      fail('metrics is required');
    }
    metrics = config.valuesMetric ? [config.valuesMetric] : [];
  }
  const attributes = names(raw.attributes, dictionary.attributes, 'attributes');
  const date_granularity = oneOf(raw.date_granularity, GRANULARITIES, 'date_granularity');
  // A time series also has a time column (`meta.time_col` of the answer), which can be sorted on.
  const sortable = [...metrics, ...(dimensions || []), ...(attributes || []), ...(date_granularity ? [config.timeColumn || 'date'] : [])];
  return {
    mode: 'semantic',
    metrics,
    dimensions,
    attributes,
    date_granularity,
    date_range: sanitizeDateRange(raw.date_range),
    filters: sanitizeFilters(raw.filters, dictionary.dimensions),
    period_comparison_method: oneOf(raw.period_comparison_method, config.comparisons || COMPARISONS, 'period_comparison_method'),
    sort_by: oneOf(raw.sort_by, sortable, 'sort_by'),
    sort_ascending: raw.sort_ascending === true,
    limit: sanitizeLimit(raw.limit, maxLimit),
    ...sanitizeParams(raw.params, config),
  };
}


export class HostBridge {

  // options:
  // - iframe: the sandboxed <iframe> element
  // - resolveQuery(spec): async, returns { rows, meta } (spec is sanitized then enforced)
  // - enforce(spec): Host-only rules applied after validation (row-level security, cache keys...)
  // - state: initial { filters, dateRange, options, variables, theme }
  // - onStateChange(state), onLog({ direction, message }), onReady(), onRuntimeError(message)
  // - maxPendingQueries: queries of the iframe running at the same time (200); the others are refused
  // - every `sanitizeSpec` config key (dictionary, allowTableMode, tables, namedQueries, ...)
  constructor(options) {
    Object.assign(this, { state: {}, target: globalThis.window, maxPendingQueries: 200 }, options);
    // The whole design relies on this attribute: scripts only. With allow-same-origin the dashboard
    // would run as the Host itself (cookies, storage, DOM); the other flags open ways out of the frame.
    const sandbox = this.iframe?.getAttribute ? this.iframe.getAttribute('sandbox') : 'allow-scripts';
    if (sandbox === null || sandbox.trim() !== 'allow-scripts') {
      throw new Error('HostBridge needs <iframe sandbox="allow-scripts"> (and no other sandbox flag)');
    }
    this.pendingQueries = 0;
    this.state = { filters: {}, dateRange: null, options: {}, variables: {}, theme: { mode: 'light' }, ...this.state };
    this.listener = (event) => this.handleMessage(event);
    this.target?.addEventListener('message', this.listener);
  }

  destroy() {
    this.target?.removeEventListener('message', this.listener);
  }

  post(message) {
    this.onLog?.({ direction: 'out', message });
    // A sandboxed iframe has the opaque origin "null": "*" is the only usable target origin.
    this.iframe.contentWindow?.postMessage(message, '*');
  }

  // Updates the Host state and pushes it to the iframe (no reload of the iframe needed).
  setState(partial = {}) {
    Object.assign(this.state, partial);
    this.post({ type: 'STATE_SYNC', payload: this.state });
  }

  async handleMessage(event) {
    // `event.origin` is "null" for a sandboxed iframe: the only reliable check is the sender window.
    if (!this.iframe?.contentWindow || event.source !== this.iframe.contentWindow) {
      return false;
    }
    const message = event.data;
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
      return false;
    }
    this.onLog?.({ direction: 'in', message });
    switch (message.type) {
      case 'BRIDGE_READY':
        // A new dashboard document has loaded in the iframe. Answers to the queries of the previous
        // one must not reach it: both number their requests from q1.
        this.generation = (this.generation || 0) + 1;
        this.setState();
        break;
      case 'QUERY_REQ':
        await this.handleQuery(message);
        break;
      case 'FILTER_SET':
        this.handleFilterSet(message);
        break;
      case 'DASHBOARD_READY':
        this.onReady?.();
        break;
      case 'RUNTIME_ERROR':
        // Written by the dashboard: text of unknown origin, clipped. Never show it to someone else than the viewer.
        this.onRuntimeError?.({ type: 'RUNTIME_ERROR', message: clip(message.message, 500), line: Number(message.line) || undefined, stack: clip(message.stack, 2000) });
        break;
      default:
        return false;
    }
    return true;
  }

  async handleQuery({ reqId, spec }) {
    if (typeof reqId !== 'string' || reqId.length > 50) {
      return;
    }
    if (this.pendingQueries >= this.maxPendingQueries) {
      // A dashboard cannot flood the engine with the rights of the person looking at it
      return this.post({ type: 'QUERY_RES', reqId, error: 'Too many queries are running' });
    }
    this.pendingQueries += 1;
    const generation = this.generation;
    const post = (message) => generation === this.generation && this.post(message);
    try {
      let clean = sanitizeSpec(spec, this);
      if (typeof clean === 'string' && !Array.isArray(this.namedQueries)) {
        // namedQueries: { id: spec | (state) => spec }, written by the Host (trusted)
        const named = this.namedQueries[clean];
        clean = typeof named === 'function' ? named(this.state) : { ...named };
      }
      const enforced = this.enforce && typeof clean === 'object' ? this.enforce(clean) : clean;
      const { rows, meta } = await this.resolveQuery(enforced);
      post({ type: 'QUERY_RES', reqId, rows, meta: meta || {} });
    }
    catch (error) {
      post({ type: 'QUERY_RES', reqId, error: String(error?.message || error) });
    }
    finally {
      this.pendingQueries -= 1;
    }
  }

  handleFilterSet({ filters, dateRange, options }) {
    try {
      const clean = {
        filters: sanitizeFilters(filters, this.allowTableMode ? null : this.dictionary?.dimensions) || {},
        dateRange: sanitizeDateRange(dateRange),
        options: Object.fromEntries(Object.entries(options || {}).filter(([key, value]) => IDENTIFIER.test(key) && isPrimitive(value))),
      };
      Object.assign(this.state, clean);
      this.onStateChange?.(this.state);
    }
    catch (error) {
      this.onRuntimeError?.({ type: 'RUNTIME_ERROR', message: `Rejected FILTER_SET: ${error.message}` });
    }
  }

}


// ---------------------------------------------------------------------------
// Building the iframe document
// ---------------------------------------------------------------------------

const IMPORT = (prefix) => new RegExp(`(?:from|import)\\s*\\(?\\s*['"](${prefix}[^'"]+)['"]`, 'g');
const specifiers = (code, prefix) => [...new Set([...code.matchAll(IMPORT(prefix))].map((match) => match[1]))];
const replaceSpecifier = (code, from, to) => code.replaceAll(`'${from}'`, `'${to}'`).replaceAll(`"${from}"`, `"${to}"`);

function toDataUrl(code) {
  const bytes = new TextEncoder().encode(code);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:text/javascript;base64,${btoa(binary)}`;
}

async function fetchText(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while fetching ${url}`);
  }
  return response.text();
}

const libraryCache = new Map();  // fetched once per Host page, reused by every iframe
const libraryText = new Map();
// A failed download is forgotten, so that the next call tries again instead of failing forever.
const forgetOnError = (cache, key, promise) => promise.catch((error) => {
  cache.delete(key);
  throw error;
});
const fetchLibrary = (url) => libraryText.get(url) || libraryText.set(url, forgetOnError(libraryText, url, fetchText(url))).get(url);

// One file the iframe is allowed to download, as a CSP source: this address and no other
// (a query string is not part of what a CSP compares).
function fileSource(url) {
  const { protocol, origin, pathname } = new URL(url);
  if (!/^https?:$/.test(protocol) || pathname.endsWith('/') || /[;,']/.test(pathname)) {
    fail(`The iframe cannot be allowed to load ${url}: give the address of one file, without ";", "," or "'"`);
  }
  return origin + pathname;
}

// A sandboxed iframe (opaque origin + connect-src 'none') cannot load ES modules from the Host
// server. This prepares everything the iframe needs, on the Host side:
//
// - the BI Components modules (`urls`) and their relative imports are handled according to `components`:
//     'inline' (default)                 fetched and embedded in the srcdoc as `data:` URLs
//     'url'                              loaded by the iframe from these addresses, which must be public and
//                                        send CORS headers; its CSP names each file. The Host still reads
//                                        them, to list the files they import.
// - the third-party libraries they import by their jsDelivr URL (ECharts...) are handled according to `libraries`:
//     'inline' (default)                 copies embedded in the srcdoc: the iframe has no network access at all
//     'url'                              loaded by the iframe from the URLs written in the components; its CSP
//                                        allows these files (and the files they import), nothing else
//     { origin: 'https://cdn.acme.com' } loaded by the iframe from your own CDN, the only origin its CSP allows.
//                                        Files are expected at the same paths as on jsDelivr; give
//                                        `url: (libraryUrl) => yourUrl` for another layout. The CDN must send CORS headers.
// - `resources` are files of your choice, added to every dashboard:
//     { style: url }                     a stylesheet (a CSS framework, your design system)
//     { script: url }                    a classic script, run before the components
//     { module: url, as: 'd3' }          an ES module a custom script can import by that name; loaded only if imported
//   Each one is embedded or loaded by the iframe like the libraries; `inline: true | false` decides for one
//   resource. A file the iframe loads may carry `integrity: 'sha384-...'`.
// - `source: (url) => url` tells where the Host itself fetches what it embeds or inspects
//   (for instance copies served from its own domain), instead of the URL itself.
//
// Returns `{ modules, importMap, head, csp }`, to spread into `buildSrcdoc`. The import map holds the inlined
// modules and redirects the library URLs written in the components to the chosen location; `modules` are
// the names to import in the iframe; `head` are the tags of the resources; the CSP lists what the iframe
// may download. The result is plain JSON: it can be computed once (on a server, at build time) and reused.
export async function bundleModules(urls, { base = globalThis.location?.href, components = 'inline', libraries = 'inline', resources = [], source } = {}) {
  const cdn = libraries?.origin ? new URL(libraries.origin).origin : null;
  if (libraries !== 'inline' && libraries !== 'url' && !cdn) {
    fail(`libraries must be 'inline', 'url' or { origin: 'https://your-cdn' }, got ${JSON.stringify(libraries)}`);
  }
  if (components !== 'inline' && components !== 'url') {
    fail(`components must be 'inline' or 'url', got ${JSON.stringify(components)}`);
  }
  const allowed = { scripts: new Set(cdn ? [cdn] : []), styles: new Set(cdn ? [cdn] : []) };  // what the iframe may download
  const coveredByCdn = (url) => new URL(url).origin === cdn;
  // Each BI Components module is read once, with the modules it imports.
  // - 'inline': it is embedded under a name of the import map. Its relative imports are rewritten to those
  //   names, so a module shared by several others is not duplicated.
  // - 'url': the iframe downloads it from its address. Nothing is rewritten: the CSP names each file.
  const imports = {};
  const name = (url) => (components === 'url' ? url : `@bi-components${new URL(url).pathname}`);
  const cache = new Map();
  const externals = new Set();
  const load = (url) => {
    if (!cache.has(url)) {
      cache.set(url, (async () => {
        let code = await fetchText(url);
        specifiers(code, 'https?://').forEach((library) => externals.add(library));
        for (const specifier of specifiers(code, '\\.{1,2}/')) {
          const dependency = new URL(specifier, url).href;
          code = replaceSpecifier(code, specifier, name(dependency));
          await load(dependency);
        }
        if (components === 'inline') {
          imports[name(url)] = toDataUrl(code);
        }
        else if (!coveredByCdn(url)) {
          allowed.scripts.add(fileSource(url));
        }
      })());
    }
    return cache.get(url);
  };
  const entries = urls.map((url) => new URL(url, base).href);
  await Promise.all(entries.map(load));
  const modules = entries.map(name);

  // A library file as a data: URL, with the files it imports itself.
  const read = (library) => {
    const key = `${library}\n${source ? source(library) : ''}`;
    if (!libraryCache.has(key)) {
      libraryCache.set(key, forgetOnError(libraryCache, key, (async () => {
        let code = await fetchLibrary(source ? source(library) : library);
        const dependencies = [];
        for (const specifier of specifiers(code, '(?:\\.{1,2})?/')) {
          // The scan is textual: in a minified library, something that looks like an import may be
          // an ordinary string. Only what can really be fetched is treated as a dependency; the rest
          // is left untouched instead of breaking the whole dashboard.
          const dependency = new URL(specifier, library).href;
          try {
            await fetchLibrary(source ? source(dependency) : dependency);
          }
          catch (error) {
            console.warn(`bundleModules: "${specifier}" found in ${library} is not a module that can be fetched, left as is (${error.message})`);
            continue;
          }
          code = replaceSpecifier(code, specifier, dependency);
          dependencies.push(dependency);
        }
        return { dataUrl: toDataUrl(code), dependencies };
      })()));
    }
    return libraryCache.get(key);
  };
  // A module and every file it imports, each one visited once.
  const walk = async (library, visit) => {
    const pending = [library];
    const seen = new Set();
    while (pending.length) {
      const url = pending.pop();
      if (!seen.has(url)) {
        seen.add(url);
        const { dataUrl, dependencies } = await read(url);
        visit(url, dataUrl);
        pending.push(...dependencies);
      }
    }
  };

  const embedModule = (url) => walk(url, (file, dataUrl) => { imports[file] = dataUrl; });
  // The iframe downloads the module itself: the CSP names it, and the files it imports
  const allowModule = async (url) => {
    if (!coveredByCdn(url)) {
      await walk(url, (file) => allowed.scripts.add(fileSource(file)));
    }
  };

  for (const library of externals) {
    if (libraries === 'inline') {
      await embedModule(library);
    }
    else if (cdn) {
      imports[library] = (libraries.url || ((url) => cdn + new URL(url).pathname))(library);
    }
    else {
      await allowModule(library);
    }
  }

  const head = [];
  const integrity = {};
  for (const resource of resources) {
    const kinds = ['style', 'script', 'module'].filter((kind) => typeof resource?.[kind] === 'string');
    if (kinds.length !== 1) {
      fail(`A resource is { style: url }, { script: url } or { module: url, as: name }, got ${JSON.stringify(resource)}`);
    }
    const [kind] = kinds;
    const url = new URL(resource[kind], base).href;
    const inline = resource.inline ?? libraries === 'inline';
    const text = () => fetchLibrary(source ? source(url) : url);
    const checked = !inline && resource.integrity ? { integrity: String(resource.integrity) } : {};
    if (kind === 'module') {
      if (typeof resource.as !== 'string' || !/^[\w@][\w@./-]*$/.test(resource.as)) {
        fail(`A module resource needs the name scripts import it by, such as { module: url, as: 'd3' }, got ${JSON.stringify(resource)}`);
      }
      if (inline) {
        await embedModule(url);
        imports[resource.as] = imports[url];
      }
      else {
        await allowModule(url);
        imports[resource.as] = url;
        Object.assign(integrity, checked.integrity ? { [url]: checked.integrity } : {});
      }
    }
    else if (kind === 'style') {
      head.push(inline ? { type: 'style', text: await text() } : { type: 'style', href: url, ...checked });
      if (!inline && !coveredByCdn(url)) {
        allowed.styles.add(fileSource(url));
      }
    }
    else {
      head.push({ type: 'script', src: inline ? toDataUrl(await text()) : url, ...checked });
      if (!inline && !coveredByCdn(url)) {
        allowed.scripts.add(fileSource(url));
      }
    }
  }

  return {
    modules,
    importMap: { imports, ...(Object.keys(integrity).length ? { integrity } : {}) },
    head,
    csp: buildCsp({ scripts: [...allowed.scripts], styles: [...allowed.styles] }),
  };
}

// First script of the iframe. Defense in depth for what a CSP <meta> does not cover:
// - WebRTC ignores connect-src (the name of a STUN server leaks through DNS): its constructors are removed;
// - a nested frame would get them back in a fresh window: frames are removed as soon as they are added,
//   in the document and in every shadow root, and the APIs creating shadow roots from HTML text are disabled.
// A dashboard has no use for any of these. See "What the sandbox does not cover" in docs/architecture.md.
const LOCKDOWN = `(() => {
  const remove = (object, name) => { try { Object.defineProperty(object, name, { value: undefined, writable: false, configurable: false }); } catch (error) {} };
  ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport'].forEach((name) => remove(window, name));
  [[Document.prototype, 'write'], [Document.prototype, 'writeln'], [Document, 'parseHTMLUnsafe'], [Element.prototype, 'setHTMLUnsafe'], [ShadowRoot.prototype, 'setHTMLUnsafe']].forEach(([object, name]) => remove(object, name));
  [HTMLIFrameElement, HTMLObjectElement, HTMLEmbedElement, window.HTMLFrameElement].filter(Boolean).forEach((type) => ['contentWindow', 'contentDocument', 'getSVGDocument'].forEach((name) => remove(type.prototype, name)));
  const FRAMES = 'iframe, frame, object, embed';
  const watch = (root) => new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === 1) (node.matches(FRAMES) ? [node] : node.querySelectorAll(FRAMES)).forEach((frame) => frame.remove());
    }
  }).observe(root, { childList: true, subtree: true });
  watch(document);
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) { const root = attachShadow.call(this, init); watch(root); return root; };
})();`;

const attribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

// The tag of one resource prepared by `bundleModules` (or by a server doing the same work).
function resourceTag({ type, href, src, text, integrity }) {
  const remote = (url) => (/^data:/.test(url) ? '' : ` crossorigin="anonymous"${integrity ? ` integrity="${attribute(integrity)}"` : ''}`);
  if (type === 'style') {
    return href ? `<link rel="stylesheet" href="${attribute(href)}"${remote(href)}>` : `<style>${String(text).replace(/<\/style/gi, '<\\/style')}</style>`;
  }
  if (type === 'script' && src) {
    return `<script src="${attribute(src)}"${remote(src)}></script>`;
  }
  return fail(`Unknown resource in head: ${JSON.stringify({ type, href, src })}`);
}

// The document of the dashboard itself. The CSP <meta> is the very first element of <head>,
// so that it applies to everything that follows. The policy is `csp`, or is built from `allow`
// (`{ scripts, styles }`, see buildCsp) when the bundle was prepared outside of `bundleModules`.
export function buildDashboardDocument({ body = '', modules = [], importMap, head = [], css = '', csp, allow, theme = 'light', lang = 'en' } = {}) {
  return [
    '<!doctype html>',
    `<html lang="${attribute(lang)}" data-theme="${attribute(theme)}">`,
    '<head>',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(csp || buildCsp(allow))}">`,
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    // The stylesheets of the Host come first: `css` can override them
    ...head.filter((resource) => resource.type === 'style').map(resourceTag),
    `<style>${css}</style>`,
    `<script>${LOCKDOWN}</script>`,
    ...head.filter((resource) => resource.type !== 'style').map(resourceTag),
    // The import map must come before the first module script
    ...(importMap ? [`<script type="importmap">${JSON.stringify(importMap).replace(/</g, '\\u003c')}</script>`] : []),
    ...modules.map((specifier) => `<script type="module">import ${JSON.stringify(specifier)};</script>`),
    '</head>',
    // Shadow roots declared in HTML are the one place the lockdown script cannot watch
    `<body>${String(body).replace(/shadowroot(?=mode|clonable|delegatesfocus|serializable)/gi, 'data-blocked-shadowroot')}</body>`,
    '</html>',
  ].join('\n');
}

// Assembles the `srcdoc` to give to <iframe sandbox="allow-scripts">.
//   iframe.srcdoc = buildSrcdoc({ body, css, ...await bundleModules([...]) });
//
// The dashboard does not sit directly in that iframe but in a second sandboxed frame inside it.
// The document in between is written here, never by the dashboard author: its CSP (`frame-src 'none'`)
// is what stops the dashboard from navigating itself to another address with data in the URL, which
// neither the sandbox nor a CSP inside the dashboard can prevent. It only relays messages both ways.
export function buildSrcdoc(options = {}) {
  const csp = options.csp || buildCsp(options.allow);
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(csp)}">`,
    '<meta charset="utf-8">',
    '<style>html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; } iframe { display: block; border: 0; width: 100%; height: 100%; }</style>',
    '</head>',
    '<body>',
    `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attribute(buildDashboardDocument(options))}"></iframe>`,
    `<script>(() => {
  const dashboard = document.querySelector('iframe').contentWindow;
  addEventListener('message', (event) => {
    if (event.source === dashboard) { parent.postMessage(event.data, '*'); }
    else if (event.source === parent) { dashboard.postMessage(event.data, '*'); }
  });
})();</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}
