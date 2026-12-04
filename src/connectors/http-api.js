// HTTP connector: `window.dashboard` for a page of your own whose queries are answered by your backend
// (FastAPI, Flask, Express...). No frame, no DuckDB-WASM: each batch of queries is one POST.
//
//   <meta name="bi-components-api" content="/api/queries">
//   <script src=".../bi-components.js" defer></script>
//
// or, as a module, without any build:
//
//   <meta name="bi-components-api" content="/api/queries">
//   <script type="module" src=".../src/connectors/http-api.js"></script>
//
// The protocol, one request per batch:
//
//   POST <url>   { ...body, "queries": { id: QuerySpec } }
//            ->  { "answers": { id: { rows, meta } | { error } } }
//
// What the page adds to every request (who is looking, a token...) goes in `dashboard.api`. Set it when
// the connector installs `window.dashboard`, before the first query leaves:
//
//   document.addEventListener('dashboard-ready', () => {
//     dashboard.api.headers = () => ({ authorization: `Bearer ${token}` });     // an object, or a function of the dashboard,
//     dashboard.api.body = ({ variables }) => ({ profile: variables.profile }); // called for each request
//   }, { once: true });
//
//   dashboard.sync({ variables: { profile: 'western_europe' } });   // later: every component asks again
//
// The page runs in the visitor's browser: the server validates every query and applies the rights of the
// signed-in user itself. This connector decides nothing about security.

import { createDashboard, installDashboard } from '../dashboard.js';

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


// options: { url, headers, body, credentials, batchWindowMs, maxQueriesPerRequest, fetch, win }
export function createHttpConnector(options = {}) {
  const win = options.win || globalThis.window;
  const fetchFn = options.fetch || globalThis.fetch.bind(globalThis);
  const batchWindowMs = options.batchWindowMs ?? BATCH_WINDOW_MS;
  const maxQueries = options.maxQueriesPerRequest || MAX_QUERIES_PER_REQUEST;
  const api = {
    url: options.url,
    headers: options.headers || {},
    body: options.body || {},
    credentials: options.credentials || 'same-origin',  // cookies of the site go with a request to the same site
  };
  if (!api.url) {
    throw new Error('The http-api connector needs the address of the API: <meta name="bi-components-api" content="/api/queries">');
  }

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
      const response = await fetchFn(new URL(api.url, win.document?.baseURI).href, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...evaluate(api.headers, dashboard) },
        credentials: api.credentials,
        body: JSON.stringify({ ...evaluate(api.body, dashboard), queries }),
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
  });
  dashboard.api = api;
  // Asks every component again, for instance with new credentials
  dashboard.refresh = () => emit('variables');
  return dashboard;
}


if (typeof window !== 'undefined' && typeof window.dashboard?.query !== 'function') {
  const url = document.querySelector('meta[name="bi-components-api"]')?.content;
  if (url) {
    installDashboard(createHttpConnector({ url }));
  }
  else {
    console.error('The http-api connector needs <meta name="bi-components-api" content="/api/queries"> in the page');
  }
}
