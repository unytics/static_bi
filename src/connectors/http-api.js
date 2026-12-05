// HTTP connector: `window.dashboard` for a page of your own whose queries are answered by your backend
// (FastAPI, Flask, Express...). No frame, no DuckDB-WASM: each batch of queries is one POST.
//
//   <source-api url="/api/queries"></source-api>
//   <script src=".../bi-components.js" defer></script>
//
// The protocol, one request per batch:
//
//   POST <url>   { ...body, "queries": { id: QuerySpec } }
//            ->  { "answers": { id: { rows, meta } | { error } } }
//
// Each time a <source-api> is added to the page, it installs a new `window.dashboard`: a site that changes
// pages without reloading them (mkdocs-material's instant navigation, a single-page application) gets the
// connector and a fresh state on every page.
//
// The page runs in the visitor's browser: the server validates every query and applies the rights of the
// signed-in user itself. This connector decides nothing about security.

import { createDashboard, installDashboard } from '../dashboard.js';
import { saveFile } from '../export.js';

// Charts (sent at once) and score cards of the same render leave in the same request.
const BATCH_WINDOW_MS = 10;
const MAX_QUERIES_PER_REQUEST = 100;

const evaluate = (value, dashboard) => (typeof value === 'function' ? value(dashboard) : value) || {};

// What a request failed with: the `detail` (FastAPI) or `error` of the body when there is one.
async function failure(response) {
  let reason = '';
  try {
    const body = await response.json();
    reason = typeof body?.detail === 'string' ? body.detail : typeof body?.error === 'string' ? body.error : '';
  }
  catch {
    // not JSON
  }
  return new Error(reason ? `${reason} (HTTP ${response.status})` : `The server refused the queries (HTTP ${response.status})`);
}


// settings: { url, headers, body, credentials }, read again for each request (headers and body: an object,
// or a function of the dashboard returning one).
// options: { batchWindowMs, maxQueriesPerRequest, fetch, win }
export function createHttpConnector(settings, options = {}) {
  const win = options.win || globalThis.window;
  const fetchFn = options.fetch || globalThis.fetch.bind(globalThis);
  const batchWindowMs = options.batchWindowMs ?? BATCH_WINDOW_MS;
  const maxQueries = options.maxQueriesPerRequest || MAX_QUERIES_PER_REQUEST;

  const latest = new Map();  // options.key (one per component) -> caller
  let waiting = [];          // callers of the next request
  let timer = null;
  let sequence = 0;

  function settle(caller, { rows = [], meta = {}, error } = {}) {
    if (caller.done) {
      return;  // replaced by a newer query of the same component, or timed out
    }
    caller.done = true;
    win.clearTimeout(caller.timer);
    if (latest.get(caller.key) === caller) {
      latest.delete(caller.key);
    }
    if (error) {
      caller.reject(new Error(String(error)));
    }
    else {
      caller.resolve({ rows: Array.isArray(rows) ? rows : [], meta: meta || {} });
    }
  }

  async function post(callers) {
    const queries = Object.fromEntries(callers.map((caller) => [caller.id, caller.spec]));
    try {
      if (!settings.url) {
        throw new Error('No address to send the queries to: <source-api url="/api/queries">');
      }
      const response = await fetchFn(new URL(settings.url, win.document?.baseURI).href, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...evaluate(settings.headers, dashboard) },
        credentials: settings.credentials || 'same-origin',  // cookies of the site go with a request to the same site
        body: JSON.stringify({ ...evaluate(settings.body, dashboard), queries }),
      });
      if (!response.ok) {
        throw await failure(response);
      }
      const { answers } = await response.json();
      for (const caller of callers) {
        settle(caller, answers?.[caller.id] || { error: 'No answer from the server for this query' });
      }
    }
    catch (error) {
      callers.forEach((caller) => settle(caller, { error: error.message || 'The queries could not reach the server' }));
    }
  }

  function flush() {
    timer = null;
    const callers = waiting.filter((caller) => !caller.done);
    waiting = [];
    for (let start = 0; start < callers.length; start += maxQueries) {
      post(callers.slice(start, start + maxQueries));
    }
  }

  function query(spec, { timeoutMs = 30000, key } = {}) {
    return new Promise((resolve, reject) => {
      if (typeof spec === 'string') {
        // A query the server defines, by its name: it gets the selection of the page
        const filters = dashboard.filters.getAll();
        spec = { mode: 'named', name: spec, filters: Object.keys(filters).length ? filters : null, date_range: dashboard.filters.getDateRange() };
      }
      const caller = { id: `q${++sequence}`, spec, resolve, reject, key };
      if (key !== undefined) {
        const previous = latest.get(key);
        if (previous && !previous.done) {
          previous.done = true;
          win.clearTimeout(previous.timer);
          previous.reject(Object.assign(new Error('Replaced by a newer query'), { name: 'AbortError' }));
        }
        latest.set(key, caller);
      }
      caller.timer = win.setTimeout(() => settle(caller, { error: `Query timeout after ${timeoutMs} ms` }), timeoutMs);
      waiting.push(caller);
      // Fixed window, opened by the first query and never restarted
      timer ||= win.setTimeout(flush, batchWindowMs);
    });
  }

  const { dashboard, emit } = createDashboard({
    query,
    ready: () => win.document?.dispatchEvent(new CustomEvent('dashboard-rendered')),
    download: (file) => saveFile(file, win.document),
  });
  // Every component asks again (as when the Host changes the variables)
  dashboard.refresh = () => emit('variables');
  return dashboard;
}


// <source-api url="/api/queries" body='{"profile": "global_hq"}' credentials="include">
//
// - url: where the queries go, relative to the page.
// - body: a JSON object added to every request. The `body` property also takes an object, or a function
//   of the dashboard called for each request.
// - credentials: 'same-origin' (default: the cookies of the site go with a request to the same site), or
//   'include' for an API on another site, which must then allow it with CORS.
// - headers (property only): an object, or a function of the dashboard, e.g. () => ({ authorization: `Bearer ${token}` }).
//
// Changing any of them makes every component ask again. `element.dashboard` is the dashboard it installed.
// (in a browser only: the connector itself also runs in Node, for the tests)
if (typeof HTMLElement !== 'undefined' && !customElements.get('source-api')) {

  class SourceApi extends HTMLElement {

    static get observedAttributes() {
      return ['url', 'body', 'credentials'];
    }

    connectedCallback() {
      // A new element (a new page) gets a new dashboard; the same element moved in the page keeps its own
      if (!this.dashboard || window.dashboard !== this.dashboard) {
        this.dashboard = createHttpConnector(this);
        installDashboard(this.dashboard);
      }
    }

    attributeChangedCallback(name, before, after) {
      if (before !== after) {
        this.refresh();
      }
    }

    refresh() {
      if (this.dashboard && window.dashboard === this.dashboard) {
        this.dashboard.refresh();
      }
    }

    get url() {
      return this.getAttribute('url');
    }

    set url(value) {
      this.setAttribute('url', value);
    }

    get credentials() {
      return this.getAttribute('credentials') || 'same-origin';
    }

    set credentials(value) {
      this.setAttribute('credentials', value);
    }

    get body() {
      if (this._body !== undefined) {
        return this._body;
      }
      const text = this.getAttribute('body');
      try {
        return text ? JSON.parse(text) : {};
      }
      catch {
        throw new Error('The body attribute of <source-api> is not a JSON object');
      }
    }

    set body(value) {
      if (typeof value === 'string') {
        // JSON text, as in the attribute: what React 19 gives the property for body='{"profile": "emea"}'
        this._body = undefined;
        if (this.getAttribute('body') === value) {
          this.refresh();  // the attribute does not change: an object given before no longer applies
        }
        else {
          this.setAttribute('body', value);  // asks again through attributeChangedCallback
        }
        return;
      }
      this._body = value;
      this.refresh();
    }

    get headers() {
      return this._headers;
    }

    set headers(value) {
      this._headers = value;
      this.refresh();
    }

  }

  customElements.define('source-api', SourceApi);
}
