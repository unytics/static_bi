// Host side of the sandboxed iframe architecture (the counterpart of iframe-bridge.js).
//
// The Host page owns the data, the state and the security rules. The iframe is untrusted:
// every incoming message is checked (sender identity + strict schema) before anything runs.
//
//   const dashboard = embedDashboard(container, {
//     components: 'https://cdn.jsdelivr.net/npm/bi-components@1.4.0/dist/bi-components.js',  // what each frame loads
//     html: dashboardHtml,                      // untrusted
//     // a validated query -> { rows, meta }; your rules go here, and your server checks the names it knows
//     resolveQuery: (spec) => backend({ ...spec, filters: restrictFilters(spec.filters, { region: user.regions }) }),
//   });
//
// `embedDashboard` is the public API: dist/bi-components-host.js (src/bi-components-host.js), which gives `components` the
// bi-components.js next to it. `HostBridge` and `buildSrcdoc` are its parts, exported for the tests.

import { checkTableSpec } from './sql_compiler.js';
import { CSV, PNG, EXTENSIONS, fileName, pngBytes, saveFile } from '../export.js';

// Content Security Policy of the sandboxed iframe. No network at all by default.
// `scripts` and `styles` list what the iframe may download, as addresses of files
// ('https://cdn.jsdelivr.net/npm/bi-components@1.4.0/dist/bi-components.js': that file only).
export function buildCsp({ scripts = [], styles = [] } = {}) {
  return [
    "default-src 'none'",
    ["script-src 'unsafe-inline'", ...scripts].join(' '),  // inline scripts + the files named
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

export function sanitizeFilters(filters) {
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
    if (!dimension || dimension.length > 200) {
      fail(`Invalid filter dimension: ${dimension.slice(0, 50)}`);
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
// add arguments to the query. What depends on the user (rights, cache keys...) is added by
// `resolveQuery`, which is Host code.
//
// config: { valuesMetric, timeColumn, comparisons, sanitizeParams, maxLimit, state }
export function sanitizeSpec(raw, config = {}) {
  const maxLimit = config.maxLimit || 10000;
  if (typeof raw === 'string') {
    raw = { mode: 'named', name: raw };  // dashboard.query('region_profile'): short for a named query
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('Invalid query spec');
  }

  if (raw.mode === 'named') {
    // A query the Host defines, by its name: resolveQuery knows which exist. It gets the selection of the
    // viewer as the Host holds it (`state`, already checked), not as the dashboard would describe it.
    const name = typeof raw.name === 'string' && IDENTIFIER.test(raw.name) ? raw.name : fail(`Invalid named query: ${String(raw.name).slice(0, 50)}`);
    const { filters = {}, dateRange = null } = config.state || {};
    return {
      mode: 'named',
      name,
      filters: Object.keys(filters).length ? structuredClone(filters) : null,
      date_range: dateRange ? [...dateRange] : null,
      ...sanitizeParams(raw.params, config),
    };
  }

  if (raw.mode === 'table') {
    // SQL expressions on a table. Refuse them in resolveQuery if your engine does not take them.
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
    // Obvious checks only: a plain table name, one expression each, no statement or unsafe function.
    // Which table and columns exist, and who may read them, is for resolveQuery to say.
    return checkTableSpec(spec);
  }

  if (raw.mode !== 'semantic') {
    fail(`Unsupported query mode: ${String(raw.mode).slice(0, 50)}`);
  }
  // Names are checked for their shape only: which ones exist is for `resolveQuery` (your engine) to say.
  const dimensions = names(raw.dimensions, null, 'dimensions');
  let metrics = names(raw.metrics, null, 'metrics') || [];
  if (!metrics.length) {
    // No metric but a dimension: "which values does this dimension have?" (asked by <ui-filter>).
    // `valuesMetric` names the metric to use for engines that cannot run a query without one.
    if (!dimensions) {
      fail('metrics is required');
    }
    metrics = config.valuesMetric ? [config.valuesMetric] : [];
  }
  const attributes = names(raw.attributes, null, 'attributes');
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
    filters: sanitizeFilters(raw.filters),
    period_comparison_method: oneOf(raw.period_comparison_method, config.comparisons || COMPARISONS, 'period_comparison_method'),
    sort_by: oneOf(raw.sort_by, sortable, 'sort_by'),
    sort_ascending: raw.sort_ascending === true,
    limit: sanitizeLimit(raw.limit, maxLimit),
    ...sanitizeParams(raw.params, config),
  };
}


// Removed options: a Host that kept one would believe its rules apply, while they would be ignored.
// `enforce` (1.2.0), `dictionary`, `allowTableMode`, `tables` and `namedQueries` (1.3.0): they belong in resolveQuery,
// which gets every validated query.
const REMOVED = {
  enforce: 'apply your rules in resolveQuery, which gets every validated query',
  dictionary: 'check the names of metrics, dimensions and attributes in resolveQuery (or your server): throw an Error, its message is shown in the component that asked',
  allowTableMode: 'table-mode queries reach resolveQuery (spec.mode === "table"): throw there to refuse them',
  tables: 'check the table and columns in resolveQuery, for instance with validateTableSpec(spec, tables) of bi-components-host.js',
  namedQueries: 'named queries reach resolveQuery as { mode: "named", name, filters, date_range }: build the query there, and throw for a name you do not know',
};

function refuseRemoved(options, where) {
  for (const [name, instead] of Object.entries(REMOVED)) {
    if (options && name in options) {
      fail(`${where} has no "${name}" option: ${instead}`);
    }
  }
}

// Downloads asked by a dashboard (DOWNLOAD_REQ). A frame cannot prove that the viewer clicked: a dashboard
// could drop files on the viewer's disk by itself. Hence the limits, per HostBridge, and the option being off
// unless the Host asks.
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const DOWNLOAD_INTERVAL_MS = 1000;   // one download per second
const DOWNLOADS_PER_MINUTE = 5;

// `downloads`: true, or a function called with each checked file. Any other value is a mistake of the Host,
// refused rather than guessed.
function checkDownloadsOption(options) {
  const value = options?.downloads;
  if (value !== undefined && typeof value !== 'boolean' && typeof value !== 'function') {
    fail('downloads must be true, false or a function');
  }
}

// A text of the frame quoted in a report of the Host: on one line, so that it cannot write a line of its own
// in a log, nor hide what follows it (line breaks, escape sequences, right-to-left marks).
const printable = (text) => text.replace(/[^\x20-\x7e]/g, '?');

// Rebuilds a clean file from an untrusted message, or throws. The frame chooses neither the extension nor
// the type the browser will see: a file is a CSV saved as text, or an image whose bytes are those of a PNG.
export function sanitizeDownload(file) {
  if (!file || typeof file !== 'object' || Array.isArray(file) || typeof file.content !== 'string') {
    fail('Invalid file');
  }
  const { content } = file;
  const type = [CSV, PNG].includes(file.type) ? file.type : fail(`Unsupported type: ${printable(clip(file.type, 50))}`);
  // (a character is at most 3 bytes of UTF-8: the exact size of a text is only computed when it may fit)
  if (content.length > MAX_DOWNLOAD_BYTES || (type === CSV && content.length * 3 > MAX_DOWNLOAD_BYTES && new TextEncoder().encode(content).length > MAX_DOWNLOAD_BYTES)) {
    fail('File above 20 MB');
  }
  if (type === PNG && !pngBytes(content)) {
    fail('Not a PNG image');
  }
  // The name the frame gave, without the extension it gave: "report.exe" becomes "report.png"
  const base = clip(typeof file.name === 'string' ? file.name : '', 200).replace(/\.[A-Za-z0-9]{1,5}$/, '');
  return { name: fileName(base, EXTENSIONS[type]), type, content };
}

export class HostBridge {

  // options:
  // - iframe: the sandboxed <iframe> element
  // - resolveQuery(spec): async, returns { rows, meta }. Gets every query once validated, by its `mode`:
  //   'semantic', 'table' or 'named'. Where the Host's rules go (which names exist, row-level security...)
  // - state: initial { filters, dateRange, options, variables, theme }
  // - onStateChange(state), onLog({ direction, message }), onReady(), onRuntimeError(message)
  // - maxPendingQueries: queries of the iframe running at the same time (200); the others are refused
  // - downloads: true to save the files the dashboard asks to download (false: its requests are ignored), or a
  //   function called with each checked file { name, type, content } before it is saved; returning false stops there
  // - every `sanitizeSpec` config key (valuesMetric, sanitizeParams, maxLimit, ...)
  constructor(options) {
    refuseRemoved(options, 'HostBridge');
    checkDownloadsOption(options);
    Object.assign(this, { state: {}, target: globalThis.window, maxPendingQueries: 200 }, options);
    // The whole design relies on this attribute: scripts only. With allow-same-origin the dashboard
    // would run as the Host itself (cookies, storage, DOM); the other flags open ways out of the frame.
    const sandbox = this.iframe?.getAttribute ? this.iframe.getAttribute('sandbox') : 'allow-scripts';
    if (sandbox === null || sandbox.trim() !== 'allow-scripts') {
      throw new Error('HostBridge needs <iframe sandbox="allow-scripts"> (and no other sandbox flag)');
    }
    this.pendingQueries = 0;
    this.downloadTimes = [];  // when the last accepted downloads were, for the rate limit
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
    // `capabilities` tells the frame what this Host accepts: its components then show their download button
    this.post({ type: 'STATE_SYNC', payload: this.acceptsDownloads() ? { ...this.state, capabilities: { downloads: true } } : this.state });
  }

  acceptsDownloads() {
    return this.downloads === true || typeof this.downloads === 'function';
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
      case 'DOWNLOAD_REQ':
        // Without the `downloads` option the message does not exist, as for any unknown type
        if (!this.acceptsDownloads()) {
          return false;
        }
        await this.handleDownload(message);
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
      const clean = sanitizeSpec(spec, this);
      const { rows, meta } = await this.resolveQuery(clean);
      post({ type: 'QUERY_RES', reqId, rows, meta: meta || {} });
    }
    catch (error) {
      post({ type: 'QUERY_RES', reqId, error: String(error?.message || error) });
    }
    finally {
      this.pendingQueries -= 1;
    }
  }

  async handleDownload({ file }) {
    try {
      // First, and whatever the request is worth: a dashboard cannot make the Host decode files in a loop
      const now = Date.now();
      this.downloadTimes = this.downloadTimes.filter((time) => now - time < 60000);
      if (this.downloadTimes.length >= DOWNLOADS_PER_MINUTE || now - this.downloadTimes.at(-1) < DOWNLOAD_INTERVAL_MS) {
        fail('too many downloads (one per second and five per minute at most)');
      }
      this.downloadTimes.push(now);
      const clean = sanitizeDownload(file);
      const downloads = this.downloads;
      if (typeof downloads === 'function' && await downloads(clean) === false) {
        return;  // refused, or handled, by the Host
      }
      saveFile(clean, this.target?.document);
    }
    catch (error) {
      this.onRuntimeError?.({ type: 'RUNTIME_ERROR', message: `Rejected DOWNLOAD_REQ: ${clip(error?.message || error, 300)}` });
    }
  }

  handleFilterSet({ filters, dateRange, options }) {
    try {
      const clean = {
        filters: sanitizeFilters(filters) || {},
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

// One file the iframe is allowed to download, as a CSP source: this address and no other
// (a query string is not part of what a CSP compares).
function fileSource(url) {
  const { protocol, origin, pathname } = new URL(url);
  if (!/^https?:$/.test(protocol) || pathname.endsWith('/') || /[;,']/.test(pathname)) {
    fail(`The iframe cannot be allowed to load ${url}: give the address of one file, without ";", "," or "'"`);
  }
  return origin + pathname;
}

// First script of the iframe. Defense in depth for what a CSP <meta> does not cover:
// - WebRTC ignores connect-src (the name of a STUN server leaks through DNS): its constructors are removed;
// - a nested frame would get them back in a fresh window: frames are removed as soon as they are added,
//   in the document and in every shadow root, and the APIs creating shadow roots from HTML text are disabled.
// A dashboard has no use for any of these. See "What your application must do" in docs/guides/security.md.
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

// `crossorigin`: never a cookie with a request of the frame. The server of the file must then allow it (CORS),
// as jsDelivr does. bi-components.js goes without (`cors: false`), so that any server can give it to the frames.
function resourceTag({ type, href, src, text, defer, cors = true }) {
  const remote = cors ? ' crossorigin="anonymous"' : '';
  if (type === 'style') {
    return href ? `<link rel="stylesheet" href="${attribute(href)}"${remote}>` : `<style>${String(text).replace(/<\/style/gi, '<\\/style')}</style>`;
  }
  return `<script src="${attribute(src)}"${remote}${defer ? ' defer' : ''}></script>`;
}

// The document of the dashboard itself. The CSP <meta> is the very first element of <head>,
// so that it applies to everything that follows.
export function buildDashboardDocument({ body = '', head = [], css = '', csp = DEFAULT_CSP, theme = 'light', lang = 'en' } = {}) {
  return [
    '<!doctype html>',
    `<html lang="${attribute(lang)}" data-theme="${attribute(theme)}">`,
    '<head>',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(csp)}">`,
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    // Read by bi-components.js: here, the data comes from the Host. A script of the dashboard runs before it and
    // could remove it: bi-components.js would then try to start DuckDB-WASM, which the CSP does not let it
    // download. The frame only breaks itself; it still has no network and no access to the page.
    '<meta name="bi-components" content="embedded">',
    // The stylesheets of the Host come first: `css` can override them
    ...head.filter((resource) => resource.type === 'style').map(resourceTag),
    `<style>${css}</style>`,
    `<script>${LOCKDOWN}</script>`,
    ...head.filter((resource) => resource.type !== 'style').map(resourceTag),
    '</head>',
    // Shadow roots declared in HTML are the one place the lockdown script cannot watch
    `<body>${String(body).replace(/shadowroot(?=mode|clonable|delegatesfocus|serializable)/gi, 'data-blocked-shadowroot')}</body>`,
    '</html>',
  ].join('\n');
}

// Stylesheets (.css) and classic scripts (.js) the Host gives every dashboard, by their URL (relative to
// `base`, the address of the page by default). The iframe downloads them: its policy names each file.
function frameResources(resources = [], base = globalThis.location?.href) {
  if (!Array.isArray(resources) || resources.some((resource) => typeof resource !== 'string')) {
    fail(`resources must be a list of addresses, got ${JSON.stringify(resources)}`);
  }
  const allowed = { scripts: [], styles: [] };  // what the iframe may download
  const head = resources.map((resource) => {
    const url = new URL(resource, base).href;
    const extension = new URL(url).pathname.match(/\.(css|js)$/i)?.[1].toLowerCase();
    if (!extension) {
      fail(`resources: ${resource} is neither a stylesheet (.css) nor a classic script (.js)`);
    }
    const type = extension === 'css' ? 'style' : 'script';
    allowed[`${type}s`].push(fileSource(url));
    return type === 'style' ? { type, href: url } : { type, src: url };
  });
  return { allowed, head };
}

// bi-components.js, which every frame loads: the address of that file (relative to `base`).
function componentsFile(components, base = globalThis.location?.href) {
  if (typeof components !== 'string' && !(components instanceof URL)) {
    fail('embedDashboard needs components: the address of bi-components.js, which each frame loads (bi-components-host.js gives the one next to it)');
  }
  const url = new URL(components, base).href;
  if (!new URL(url).pathname.endsWith('.js')) {
    fail(`components is the address of bi-components.js, got ${url}`);
  }
  fileSource(url);  // one file, http(s)
  return url;
}

const SRCDOC_OPTIONS = ['body', 'components', 'resources', 'css', 'theme', 'lang', 'base'];

// The `srcdoc` of <iframe sandbox="allow-scripts">: the dashboard (`body`, untrusted), and all it needs.
// The iframe may download bi-components.js (`components`) and the `resources`, those files and nothing else.
export function buildSrcdoc(options = {}) {
  for (const name of Object.keys(options)) {
    if (!SRCDOC_OPTIONS.includes(name)) {
      fail(`buildSrcdoc has no "${name}" option. It takes ${SRCDOC_OPTIONS.join(', ')}`);
    }
  }
  const components = componentsFile(options.components, options.base);
  const { allowed, head } = frameResources(options.resources, options.base);
  // The components come last, and run when the document is parsed (`defer`), before any dashboard script
  allowed.scripts.push(fileSource(components));
  head.push({ type: 'script', src: components, defer: true, cors: false });
  const csp = buildCsp(allowed);
  const { body, css, theme, lang } = options;
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(csp)}">`,
    '<meta charset="utf-8">',
    '<style>html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; } iframe { display: block; border: 0; width: 100%; height: 100%; }</style>',
    '</head>',
    '<body>',
    `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attribute(buildDashboardDocument({ body, head, css, csp, theme, lang }))}"></iframe>`,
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


// ---------------------------------------------------------------------------
// embedDashboard: the one function a Host calls
// ---------------------------------------------------------------------------

const DOCUMENT_OPTIONS = ['components', 'html', 'resources', 'css', 'theme', 'lang', 'title', 'base'];
const BRIDGE_OPTIONS = [
  'resolveQuery', 'state', 'valuesMetric',
  'timeColumn', 'comparisons', 'maxLimit', 'sanitizeParams', 'maxPendingQueries',
  'onReady', 'onStateChange', 'onRuntimeError', 'onLog',
  'downloads',
];

// Shows an untrusted dashboard in `container`, inside a sandboxed iframe this function creates, and
// answers its queries. Returns a handle:
//
//   dashboard.setState({ theme: { mode: 'dark' } });   // pushed to the running dashboard, no reload
//   dashboard.load(otherHtml);                         // another dashboard: selection reset, late answers dropped
//   dashboard.state                                    // { filters, dateRange, options, variables, theme }
//   dashboard.configure({ maxLimit: 500 });             // change a rule of the Host for the next queries
//   dashboard.destroy();                               // removes the iframe and the listener
export function embedDashboard(container, options = {}) {
  if (!container || typeof container.append !== 'function') {
    fail('embedDashboard needs the element the dashboard goes in');
  }
  refuseRemoved(options, 'embedDashboard');
  for (const name of Object.keys(options)) {
    if (!DOCUMENT_OPTIONS.includes(name) && !BRIDGE_OPTIONS.includes(name)) {
      fail(`embedDashboard has no "${name}" option. It takes ${[...DOCUMENT_OPTIONS, ...BRIDGE_OPTIONS].join(', ')}`);
    }
  }
  if (typeof options.resolveQuery !== 'function') {
    fail('embedDashboard needs resolveQuery(spec), which returns { rows, meta }');
  }
  const { components, html, resources = [], css = '', theme, lang = 'en', title = 'Dashboard', base, ...bridgeOptions } = options;
  // Checked now, not when the first dashboard is shown, and resolved once: a page whose address changes
  // (a route of a single-page app) still gives every dashboard the same files.
  const script = componentsFile(components, base);
  const files = frameResources(resources, base).head.map((resource) => resource.href || resource.src);

  const iframe = container.ownerDocument.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');  // scripts only: never allow-same-origin
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.title = title;
  iframe.style.cssText = 'display: block; width: 100%; height: 100%; border: 0;';
  container.append(iframe);

  const state = { ...bridgeOptions.state };
  if (theme) {
    state.theme = { ...state.theme, mode: theme };
  }
  const bridge = new HostBridge({ ...bridgeOptions, state, iframe, target: container.ownerDocument.defaultView });
  // What a new dashboard starts from: the selection given at first (filters, period, options), never what
  // the viewer chose in the previous one. Theme and variables (who is looking) are kept.
  const { filters, dateRange, options: initialOptions } = bridge.state;
  const selection = JSON.stringify({ filters, dateRange, options: initialOptions });

  const dashboard = {
    iframe,
    get state() {
      return bridge.state;
    },
    setState(partial) {
      bridge.setState(partial);
    },
    configure(rules = {}) {
      refuseRemoved(rules, 'configure');
      for (const name of Object.keys(rules)) {
        if (!BRIDGE_OPTIONS.includes(name) || name === 'state') {
          fail(`configure takes the rules of embedDashboard (${BRIDGE_OPTIONS.filter((option) => option !== 'state').join(', ')}), not "${name}"`);
        }
      }
      checkDownloadsOption(rules);
      Object.assign(bridge, rules);
      if ('downloads' in rules) {
        bridge.setState();  // the frame learns whether its components may show their download button
      }
    },
    load(nextHtml, nextState = {}) {
      Object.assign(bridge.state, JSON.parse(selection), nextState);
      bridge.generation = (bridge.generation || 0) + 1;  // answers to the previous dashboard are dropped
      iframe.srcdoc = buildSrcdoc({ body: String(nextHtml ?? ''), components: script, resources: files, css, lang, theme: bridge.state.theme?.mode });
      bridge.onStateChange?.(bridge.state);  // the selection was reset
    },
    destroy() {
      bridge.destroy();
      iframe.remove();
    },
  };
  if (html !== undefined) {
    dashboard.load(html);
  }
  return dashboard;
}
