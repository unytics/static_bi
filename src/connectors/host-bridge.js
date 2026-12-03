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
// `scripts` and `styles` list what the iframe may download, as addresses of files
// ('https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js': that file only).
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

const libraryText = new Map();  // fetched once per Host page, reused by every iframe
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

// A sandboxed iframe (opaque origin + connect-src 'none') can load nothing by itself. This prepares, on the
// Host side, everything it is given:
//
//     bundleModules({
//       modules: [url, ...],                 imported in every dashboard: the BI Components modules
//       styles: [url, ...],                  stylesheets (a CSS framework, your design system)
//       scripts: [url, ...],                 classic scripts, run before the modules
//       importMap: { key: url, ... },        see below
//       inline: true,                        how all of this reaches the iframe
//     })
//
// - `inline` (true by default):
//     true     everything is copied in the srcdoc: the iframe has no network access at all
//     false    the iframe downloads everything; its CSP names each file, and nothing else.
//              The addresses must be public and send CORS headers.
//   A file written `{ url, inline: true | false }` instead of its address decides for itself, and
//   `{ url, integrity: 'sha384-...' }` makes the browser check a file the iframe downloads.
//   The modules a module imports with a relative address follow it; the libraries the modules import by a
//   full URL (ECharts on jsDelivr) follow `inline`. A module reached both ways is embedded once, for everyone.
// - `importMap` says what the iframe gets when code imports a key, with the rules of a browser import map:
//     { d3: url }                                                  a name: scripts of a dashboard can write
//                                                                  `import ... from 'd3'`. Always available,
//                                                                  loaded only when imported.
//     { 'https://cdn.jsdelivr.net/': 'https://cdn.acme.com/' }     an address, or a prefix ending with "/":
//                                                                  your own copy of what the modules import.
//                                                                  Only applies to what they really import.
// - `source: (url) => url` tells where the Host itself fetches what it embeds or inspects, instead of the address.
// - `base`: what relative addresses are resolved against (the address of the page by default).
//
// `bundleModules([url, ...])` is the short form of `bundleModules({ modules: [url, ...] })`.
//
// Returns `{ modules, importMap, head, csp }`, to spread into `buildSrcdoc`: `modules` are imported in the
// iframe; the import map holds yours, completed with the embedded modules; `head` are the tags of the
// stylesheets and scripts; the CSP lists what the iframe may download. The result is plain JSON: it can be
// computed once (on a server, at build time) and reused.
const BUNDLE_OPTIONS = ['modules', 'styles', 'scripts', 'importMap', 'inline', 'source', 'base'];
const FORMER_OPTIONS = {
  libraries: "use `inline: false` to let the iframe download the files, and an address in `importMap` for your own copies of the libraries",
  components: 'use `inline: false`, or `{ url, inline: false }` for one module',
  resources: 'use `styles`, `scripts`, and a name in `importMap` for a module scripts import',
};
const MODULE_NAME = /^[\w@][\w@./-]*$/;

// The addresses of an import map given by the Host, as rules: the most specific first, as a browser does
function addressRules(entries) {
  const rules = entries.map(([from, to]) => {
    if (typeof to !== 'string' || !/^https?:\/\/[^/]/.test(to) || from.endsWith('/') !== to.endsWith('/')) {
      fail(`importMap: "${from}" must be replaced by an http(s) address of a file, or a prefix ending with "/" by another prefix`);
    }
    return [new URL(from).href, new URL(to).href];
  });
  return rules.sort((a, b) => b[0].length - a[0].length);
}

export async function bundleModules(given = {}, more = {}) {
  const options = Array.isArray(given) ? { ...more, modules: given } : given;
  if (!options || typeof options !== 'object') {
    fail('bundleModules expects { modules, styles, scripts, importMap, inline }');
  }
  for (const name of Object.keys(options)) {
    if (name in FORMER_OPTIONS) {
      fail(`bundleModules no longer has a "${name}" option: ${FORMER_OPTIONS[name]}`);
    }
    if (!BUNDLE_OPTIONS.includes(name)) {
      fail(`bundleModules has no "${name}" option. It takes ${BUNDLE_OPTIONS.join(', ')}`);
    }
  }
  const { base = globalThis.location?.href, inline: embedByDefault = true, importMap: given_map = {}, source } = options;
  if (typeof embedByDefault !== 'boolean') {
    fail(`inline must be true or false, got ${JSON.stringify(embedByDefault)}`);
  }
  if (!given_map || typeof given_map !== 'object' || Array.isArray(given_map)) {
    fail(`importMap must be an object { key: address }, got ${JSON.stringify(given_map)}`);
  }
  // One file of a list: its address, or { url, inline, integrity }
  const fileOf = (entry, where) => {
    const file = typeof entry === 'string' ? { url: entry } : entry;
    const known = file && typeof file === 'object' && Object.keys(file).every((key) => ['url', 'inline', 'integrity'].includes(key));
    if (!known || typeof file.url !== 'string' || !['undefined', 'boolean'].includes(typeof file.inline)) {
      fail(`${where}: a file is its address, or { url, inline: true | false, integrity }, got ${JSON.stringify(entry)}`);
    }
    const embed = file.inline ?? embedByDefault;
    return { url: new URL(file.url, base).href, embed, integrity: !embed && file.integrity ? { integrity: String(file.integrity) } : {} };
  };
  const list = (name) => {
    const entries = options[name] ?? [];
    if (!Array.isArray(entries)) {
      fail(`${name} must be a list of files, got ${JSON.stringify(entries)}`);
    }
    return entries.map((entry) => fileOf(entry, name));
  };
  // The import map of the Host: names for the scripts of a dashboard, addresses for what the modules import
  const isAddress = ([key]) => /^https?:\/\//.test(key);
  const rules = addressRules(Object.entries(given_map).filter(isAddress));
  const names = Object.entries(given_map).filter((entry) => !isAddress(entry)).map(([name, target]) => {
    if (!MODULE_NAME.test(name)) {
      fail(`importMap: "${name}" is neither an http(s) address nor a name such as 'd3'`);
    }
    return [name, fileOf(target, `importMap.${name}`)];
  });
  const unused = new Set(rules.map(([from]) => from).filter((from) => !from.endsWith('/')));
  // Where a module really is: its address, or the one the import map gives instead
  const located = (url) => {
    for (const [from, to] of rules) {
      if (from.endsWith('/') ? url.startsWith(from) : url === from) {
        unused.delete(from);
        return to + url.slice(from.length);
      }
    }
    return url;
  };
  const fetchFile = (url) => fetchLibrary(source ? source(url) : url);

  // A module, read once: its code with every import made absolute (a data: URL cannot resolve a relative
  // one), and what it imports. `thirdParty` is a library: its text is only scanned for relative imports.
  const cache = new Map();
  const read = (url, thirdParty) => {
    if (!cache.has(url)) {
      cache.set(url, forgetOnError(cache, url, (async () => {
        const location = located(url);
        let code = await fetchFile(location);
        const dependencies = [];
        if (!thirdParty) {
          for (const specifier of specifiers(code, 'https?://')) {
            dependencies.push({ url: new URL(specifier).href, thirdParty: true });
          }
        }
        for (const specifier of specifiers(code, '(?:\\.{1,2})?/')) {
          const dependency = new URL(specifier, location).href;
          if (thirdParty) {
            // The scan is textual: in a minified library, something that looks like an import may be
            // an ordinary string. Only what can really be fetched is treated as a dependency; the rest
            // is left untouched instead of breaking the whole dashboard.
            try {
              await fetchFile(located(dependency));
            }
            catch (error) {
              console.warn(`bundleModules: "${specifier}" found in ${url} is not a module that can be fetched, left as is (${error.message})`);
              continue;
            }
          }
          code = replaceSpecifier(code, specifier, dependency);
          dependencies.push({ url: dependency, thirdParty });
        }
        return { location, code, dependencies };
      })()));
    }
    return cache.get(url);
  };

  const imports = {};
  const embedded = new Set();
  const loaded = new Map();  // address -> where the iframe downloads it from
  // Gives a module to the iframe, with everything it imports
  const give = async (entry, embed, thirdParty) => {
    const pending = [{ url: entry, embed, thirdParty }];
    while (pending.length) {
      const file = pending.pop();
      if (embedded.has(file.url) || (!file.embed && loaded.has(file.url))) {
        continue;
      }
      const { location, code, dependencies } = await read(file.url, file.thirdParty);
      if (file.embed) {
        embedded.add(file.url);
        imports[file.url] = toDataUrl(code);
      }
      else {
        loaded.set(file.url, location);
      }
      for (const dependency of dependencies) {
        // A library imported by its full URL follows the option; anything else follows the file importing it
        const library = dependency.thirdParty && !file.thirdParty;
        pending.push({ ...dependency, embed: library ? embedByDefault : file.embed });
      }
    }
  };

  const modules = list('modules');
  for (const { url, embed } of modules) {
    await give(url, embed, false);
  }
  for (const [, { url, embed }] of names) {
    await give(url, embed, true);
  }
  const head = [];
  const allowed = { scripts: new Set(), styles: new Set() };  // what the iframe may download
  for (const { url, embed, integrity } of list('styles')) {
    head.push(embed ? { type: 'style', text: await fetchFile(url) } : { type: 'style', href: url, ...integrity });
    if (!embed) {
      allowed.styles.add(fileSource(url));
    }
  }
  for (const { url, embed, integrity } of list('scripts')) {
    head.push({ type: 'script', src: embed ? toDataUrl(await fetchFile(url)) : url, ...integrity });
    if (!embed) {
      allowed.scripts.add(fileSource(url));
    }
  }

  // What the iframe downloads: named in the CSP, and sent by the import map to where it really is.
  // A module that was also embedded is not downloaded: its entry of the import map serves everyone.
  for (const [url, location] of loaded) {
    if (!embedded.has(url)) {
      allowed.scripts.add(fileSource(location));
      if (location !== url) {
        imports[url] = location;
      }
    }
  }
  const integrity = {};
  for (const file of [...modules, ...names.map(([, file]) => file)]) {
    if (file.integrity.integrity && !embedded.has(file.url)) {
      integrity[imports[file.url] || file.url] = file.integrity.integrity;
    }
  }
  for (const [name, { url }] of names) {
    imports[name] = imports[url] || url;  // an import map is not applied twice: the name gives the final address
  }
  if (unused.size) {
    fail(`importMap: no module imports ${[...unused].join(', ')}. Check the address, and the version it holds`);
  }

  return {
    modules: modules.map(({ url }) => url),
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
