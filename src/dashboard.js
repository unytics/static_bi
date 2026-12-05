// The `window.dashboard` contract shared by every connector.
//
// A connector (duckdb-wasm.js, iframe-bridge.js, or your own) only provides an
// "engine" able to run a QuerySpec. This module provides everything else:
// the filter store, date range, options, variables, theme and subscriptions.
// It has no dependency and never touches the network.

export const DEFAULT_PALETTE = [
  '#00bdd6', '#5470c6', '#91cc75', '#fac858', '#ee6666',
  '#73c0de', '#3ba272', '#fc8452', '#9a60b4', '#ea7ccc',
];

const THEME_CSS = `
:root {
  --bic-bg: var(--color-base-100, #ffffff);
  --bic-fg: var(--color-base-content, #1f2937);
  --bic-border: var(--color-base-300, #e5e7eb);
  --bic-primary: var(--color-primary, #00bdd6);
  --bic-success: var(--color-success, #15803d);
  --bic-error: var(--color-error, #b91c1c);
}
:root[data-theme="dark"] {
  --bic-bg: var(--color-base-100, #1d232a);
  --bic-fg: var(--color-base-content, #e5e7eb);
  --bic-border: var(--color-base-300, #374151);
  --bic-success: var(--color-success, #4ade80);
  --bic-error: var(--color-error, #f87171);
}`;

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isEmpty = (value) => value === null || value === undefined || (Array.isArray(value) && value.length === 0);


export function createDashboard(engine, initialState = {}) {
  const doc = globalThis.document;
  const state = {
    filters: {},
    dateRange: null,
    options: {},
    variables: {},
    theme: { mode: doc?.documentElement?.dataset?.theme === 'dark' ? 'dark' : 'light', palette: DEFAULT_PALETTE },
    ...clone(initialState),
  };
  const listeners = new Set();

  if (doc?.head && !doc.getElementById('bic-theme')) {
    const style = doc.createElement('style');
    style.id = 'bic-theme';
    style.textContent = THEME_CSS;
    doc.head.prepend(style);
  }

  function emit(type, detail = {}) {
    for (const callback of [...listeners]) {
      try {
        callback({ type, ...detail });
      }
      catch (error) {
        console.error(error);
      }
    }
  }

  // A change made in this page (click on a chart, filter component...)
  function changed(type) {
    emit(type);
    engine.onLocalChange?.({
      filters: clone(state.filters),
      dateRange: clone(state.dateRange),
      options: clone(state.options),
    });
  }

  const filters = {
    get: (dimension) => clone(state.filters[dimension]),
    getAll: () => clone(state.filters),
    set(dimension, value) {
      if (isEmpty(value)) {
        delete state.filters[dimension];
      }
      else {
        state.filters[dimension] = clone(value);
      }
      changed('filters');
    },
    // Simple click: select the value (or unselect it if it was the only one selected).
    // Ctrl/Cmd + click (`multi: true`): add / remove the value from the selection.
    toggle(dimension, value, { multi = false } = {}) {
      const current = isEmpty(state.filters[dimension]) ? [] : [].concat(state.filters[dimension]);
      let next;
      if (multi) {
        next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
      }
      else {
        next = current.length === 1 && current[0] === value ? [] : [value];
      }
      filters.set(dimension, next.length > 1 ? next : next[0]);
    },
    clear() {
      state.filters = {};
      changed('filters');
    },
    getDateRange: () => clone(state.dateRange),
    setDateRange(range) {
      state.dateRange = range ? [String(range[0]), String(range[1])] : null;
      changed('dateRange');
    },
    getOptions: () => clone(state.options),
    setOption(key, value) {
      if (value === null || value === undefined) {
        delete state.options[key];
      }
      else {
        state.options[key] = value;
      }
      changed('options');
    },
  };

  // State pushed by the connector / the Host (STATE_SYNC). Never echoed back to the Host.
  function sync(payload = {}) {
    for (const key of ['filters', 'dateRange', 'options', 'variables', 'theme']) {
      if (payload[key] === undefined) {
        continue;
      }
      const value = key === 'theme' ? { ...state.theme, ...payload.theme } : (payload[key] ?? (key === 'dateRange' ? null : {}));
      if (same(state[key], value)) {
        continue;
      }
      state[key] = clone(value);
      if (key === 'theme' && doc?.documentElement) {
        doc.documentElement.dataset.theme = state.theme.mode;
      }
      emit(key);
    }
  }

  // Custom scripts can omit `filters` / `date_range`: the current global state is used.
  function withState(spec) {
    return {
      ...spec,
      mode: spec.mode || (spec.table ? 'table' : 'semantic'),
      filters: spec.filters === undefined ? clone(state.filters) : spec.filters,
      date_range: spec.date_range === undefined ? clone(state.dateRange) : spec.date_range,
    };
  }

  // Resolved when the connector knows the initial state (first STATE_SYNC of a Host).
  // Queries wait for it, so that they never run with a stale state.
  const whenReady = Promise.resolve(engine.whenReady);

  const dashboard = {
    whenReady,
    query(specOrQueryId, options = {}) {
      return whenReady.then(() => {
        const spec = typeof specOrQueryId === 'string' ? specOrQueryId : withState(specOrQueryId);
        return engine.query(spec, { timeoutMs: 30000, ...options });
      });
    },
    filters,
    get variables() {
      return Object.freeze(clone(state.variables));
    },
    get theme() {
      return clone(state.theme);
    },
    subscribe(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    registerSource(sourceConfig) {
      if (!engine.registerSource) {
        console.warn('registerSource is ignored by this connector: data sources live on the Host side.');
        return Promise.resolve();
      }
      return engine.registerSource(sourceConfig);
    },
    ready() {
      engine.ready?.();
    },
    sync,
  };
  // Only a connector able to save a file has it: a component shows its download button when it is there.
  if (engine.download) {
    dashboard.download = (file) => Promise.resolve(engine.download(file));
  }

  return { dashboard, sync, emit };
}


// Publishes the dashboard on `window` and wakes up the components waiting for it.
export function installDashboard(dashboard, win = globalThis.window) {
  win.dashboard = dashboard;
  win.document?.dispatchEvent(new CustomEvent('dashboard-ready'));
  return dashboard;
}
