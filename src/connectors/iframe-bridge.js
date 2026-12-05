// Sandboxed connector: `window.dashboard` for a page running inside
// <iframe sandbox="allow-scripts" srcdoc="..."> with a CSP `connect-src 'none'`.
//
// No network call, no shared memory: everything goes through `window.postMessage`
// with the parent page (the Host), which runs the queries and owns the state.
//
//   iframe -> Host : BRIDGE_READY, QUERY_REQ, FILTER_SET, DASHBOARD_READY, RUNTIME_ERROR
//   Host -> iframe : QUERY_RES, STATE_SYNC
//   iframe -> Host : DOWNLOAD_REQ, only for a Host that said it takes them (`capabilities` of STATE_SYNC)

import { createDashboard, installDashboard } from '../dashboard.js';

// Subscribers are all notified in the same tick: a few milliseconds are enough to gather the score cards.
const BATCH_WINDOW_MS = 4;

// Semantic queries without dimensions (score cards) return a single row: those that are identical
// apart from their metrics can be merged. The key is the whole spec minus `metrics`, so any field,
// including ones this library knows nothing about, keeps two different queries apart.
// (`sort_by` and `limit` mean nothing on a single row and are left out.)
function batchKey(spec) {
  if (spec?.mode !== 'semantic' || spec.dimensions?.length || spec.attributes?.length || spec.date_granularity) {
    return null;
  }
  const { metrics, sort_by, sort_ascending, limit, ...context } = spec;
  return JSON.stringify(Object.keys(context).sort().map((key) => [key, context[key]]));
}

// Gives back to a batched caller only what belongs to its own metrics.
function slice({ rows, meta }, metrics) {
  const related = metrics.map((metric) => meta.comparisons?.[metric]).filter(Boolean);
  const mine = (key) => metrics.some((metric) => key === metric || key.startsWith(`${metric}_`)) || related.includes(key);
  const pick = (object = {}) => Object.fromEntries(Object.entries(object).filter(([key]) => mine(key)));
  const picked = { ...meta };
  for (const key of ['formats', 'comparisons', 'labels']) {
    if (meta[key]) {
      picked[key] = pick(meta[key]);
    }
  }
  return { rows: rows.map(pick), meta: picked };
}


export function createIframeBridge(win = window) {
  const host = win.parent;
  const pending = new Map();   // reqId -> { callers, timer }
  const latest = new Map();    // options.key (one per component) -> caller
  const batches = new Map();   // batchKey -> { spec, callers, timeoutMs }
  let sequence = 0;
  let markSynced;
  const synced = new Promise((resolve) => {
    markSynced = resolve;
  });

  // Messages are serialized: nothing but plain JSON ever crosses the frame boundary.
  // The sandboxed iframe cannot know the origin of its Host, hence the "*" target.
  const post = (message) => host.postMessage(JSON.parse(JSON.stringify(message)), '*');

  function send(spec, callers, timeoutMs) {
    const reqId = `q${++sequence}`;
    const timer = win.setTimeout(() => settle(reqId, { error: `Query timeout after ${timeoutMs} ms` }), timeoutMs);
    pending.set(reqId, { callers, timer });
    post({ type: 'QUERY_REQ', reqId, spec, batched: callers.length });
  }

  function settle(reqId, { rows = [], meta = {}, error }) {
    const request = pending.get(reqId);
    if (!request) {
      return;  // unknown, timed out or already answered
    }
    pending.delete(reqId);
    win.clearTimeout(request.timer);
    for (const caller of request.callers) {
      if (caller.done) {
        continue;  // replaced by a newer query of the same component
      }
      caller.done = true;
      if (latest.get(caller.key) === caller) {
        latest.delete(caller.key);
      }
      if (error) {
        caller.reject(new Error(error));
      }
      else {
        caller.resolve(caller.metrics ? slice({ rows, meta: meta || {} }, caller.metrics) : { rows, meta: meta || {} });
      }
    }
  }

  function flush(key) {
    const batch = batches.get(key);
    batches.delete(key);
    const callers = batch.callers.filter((caller) => !caller.done);
    if (callers.length) {
      const metrics = [...new Set(callers.flatMap((caller) => caller.metrics))];
      send({ ...batch.spec, metrics, sort_by: null, limit: null }, callers, batch.timeoutMs);
    }
  }

  function query(spec, { timeoutMs = 30000, key } = {}) {
    return new Promise((resolve, reject) => {
      const caller = { resolve, reject, key };
      if (key !== undefined) {
        const previous = latest.get(key);
        if (previous && !previous.done) {
          previous.done = true;
          previous.reject(Object.assign(new Error('Replaced by a newer query'), { name: 'AbortError' }));
        }
        latest.set(key, caller);
      }
      const group = batchKey(spec);
      if (group === null) {
        return send(spec, [caller], timeoutMs);
      }
      caller.metrics = spec.metrics;
      if (!batches.has(group)) {
        batches.set(group, { spec, callers: [], timeoutMs });
        win.setTimeout(() => flush(group), BATCH_WINDOW_MS);
      }
      batches.get(group).callers.push(caller);
    });
  }

  const { dashboard, sync, emit } = createDashboard({
    query,
    whenReady: synced,  // components and queries wait for the first STATE_SYNC
    onLocalChange: (state) => post({ type: 'FILTER_SET', ...state }),
    ready: () => post({ type: 'DASHBOARD_READY' }),
  });

  // A sandboxed frame cannot save a file (no `allow-downloads`): the Host does, after its own checks.
  // Nothing comes back: a file the Host refuses is reported to the Host, not to the dashboard.
  const download = ({ name, type, content }) => {
    post({ type: 'DOWNLOAD_REQ', file: { name: String(name), type: String(type), content: String(content) } });
    return Promise.resolve();
  };

  win.addEventListener('message', (event) => {
    if (event.source !== host || !event.data) {
      return;
    }
    if (event.data.type === 'QUERY_RES') {
      settle(event.data.reqId, event.data);
    }
    else if (event.data.type === 'STATE_SYNC') {
      // `dashboard.download` exists only for a Host that accepts downloads: the components show no button otherwise
      const accepted = event.data.payload?.capabilities?.downloads === true;
      const changed = accepted !== Boolean(dashboard.download);
      if (accepted) {
        dashboard.download = download;
      }
      else {
        delete dashboard.download;
      }
      sync(event.data.payload);
      if (changed) {
        emit('capabilities');  // the components draw again, with or without their button (no new query)
      }
      markSynced();
    }
  });
  win.addEventListener('error', (event) => {
    post({ type: 'RUNTIME_ERROR', message: String(event.message), line: event.lineno, stack: String(event.error?.stack || '') });
  });
  win.addEventListener('unhandledrejection', (event) => {
    post({ type: 'RUNTIME_ERROR', message: String(event.reason?.message || event.reason), stack: String(event.reason?.stack || '') });
  });

  post({ type: 'BRIDGE_READY' });  // the Host answers with the initial STATE_SYNC
  win.setTimeout(markSynced, 3000);  // do not hang forever on a silent Host
  return dashboard;
}


if (typeof window !== 'undefined' && typeof window.dashboard?.query !== 'function' && window.parent !== window) {
  installDashboard(createIframeBridge(window));
}
