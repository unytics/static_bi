// Host application of the playground: owns the data, the state and the security rules.
// The sandboxed iframe only receives HTML + BI Components, and talks through postMessage.

import { embedDashboard, restrictFilters, validateTableSpec } from '../../dist/bi-components-host.js';  // built by `npm run build`
import * as engine from './mock_semantic_backend.js';
import { PRESETS } from './presets.js';

// What the authenticated user is allowed to see. Decided here, never by the iframe.
const PROFILES = {
  head_office: {
    label: 'Head Office',
    description: 'Sees the whole network.',
    rowLevelSecurity: {},
  },
  idf: {
    label: 'Regional Manager, Île-de-France',
    description: 'The Host restricts every query to region = "Île-de-France".',
    rowLevelSecurity: { region: ['Île-de-France'] },
  },
};

const $ = (id) => document.getElementById(id);
const consoleElement = $('console');
let messageCount = 0;

function log({ direction, message }, isError = false) {
  messageCount += 1;
  $('counter').textContent = `(${messageCount})`;
  const spec = message.spec;
  const summary = [
    message.type,
    message.reqId || '',
    typeof spec === 'string' ? `"${spec}"` : spec ? `${spec.mode || ''} ${JSON.stringify(spec.metrics || [])}${spec.dimensions?.length ? ' by ' + spec.dimensions.join(', ') : ''}` : '',
    message.type === 'QUERY_RES' ? (message.error ? `REJECTED: ${message.error}` : `${message.rows.length} row(s)`) : '',
    message.type === 'RUNTIME_ERROR' ? message.message : '',
  ].filter(Boolean).join(' ');
  const entry = document.createElement('details');
  entry.className = `${direction} ${isError || message.error || message.type === 'RUNTIME_ERROR' ? 'error' : ''}`;
  const line = document.createElement('summary');
  line.textContent = summary;
  if (message.batched > 1) {
    const badge = document.createElement('span');
    badge.className = 'batch';
    badge.textContent = `batch ×${message.batched}`;
    line.append(badge);
  }
  const detail = document.createElement('pre');
  detail.textContent = JSON.stringify(message, null, 2);
  entry.append(line, detail);
  consoleElement.append(entry);
  while (consoleElement.childElementCount > 300) {
    consoleElement.firstElementChild.remove();
  }
  consoleElement.scrollTop = consoleElement.scrollHeight;
}

// BI Components (the components and ECharts) is in the file imported above, and copied in the srcdoc:
// the iframe itself has no network access.
// Queries a dashboard can only ask by name: dashboard.query('region_profile'). The viewer's selection
// (filters, period) comes with the name.
const NAMED_QUERIES = {
  region_profile: { metrics: ['revenue', 'gross_margin', 'margin_rate', 'average_basket', 'sales_count'], dimensions: ['region'] },
};

const dashboard = embedDashboard($('sandbox'), {
  css: await fetch('../examples.css').then((response) => response.text()),
  title: 'Sandboxed dashboard',
  state: {
    filters: {},
    dateRange: ['2026-01-01', '2026-11-30'],
    options: { date_granularity: 'month' },
    variables: { profile: 'head_office', allow_table_mode: false, locale: 'en-GB' },
    theme: { mode: 'light' },
  },

  // --- what a query may contain (names, table mode: decided in resolveQuery, below) ---

  // --- every validated query, whatever the iframe sent: the viewer's rights, then the engine ---
  // In production, an HTTP call to the server that runs the measures engine, which checks the rights again.
  async resolveQuery(query) {
    // A named query (dashboard.query('region_profile')): its definition stays here, with the Host
    if (query.mode === 'named') {
      const named = NAMED_QUERIES[query.name];
      if (!named) {
        throw new Error(`Unknown named query: ${query.name}`);
      }
      query = { mode: 'semantic', ...named, filters: query.filters, date_range: query.date_range };
    }
    // Table mode (SQL expressions) only when the checkbox allows it, and only on the columns of TABLES:
    // the demo engine runs them as they are.
    if (query.mode === 'table') {
      if (!$('allow-table').checked) {
        throw new Error('Table mode (raw SQL expressions) is disabled on this Host');
      }
      validateTableSpec(query, engine.TABLES);
    }
    const profile = PROFILES[dashboard.state.variables.profile];
    // Intersection, not overwrite: a click on one allowed value keeps narrowing the result,
    // and asking only for values outside the user's scope is an access error.
    const spec = { ...query, filters: restrictFilters(query.filters, profile.rowLevelSecurity) };
    const { mode, ...args } = spec;
    log({ direction: 'engine', message: { type: mode === 'table' ? 'table engine' : 'engine.query(...)', spec } });
    await new Promise((resolve) => setTimeout(resolve, 150));  // simulated network latency
    return mode === 'table' ? engine.queryTable(spec) : engine.query(args);
  },

  onLog: log,
  onRuntimeError: (message) => console.warn('iframe runtime error', message),
});

function loadPreset() {
  const preset = PRESETS.find(({ id }) => id === $('preset').value);
  $('preset-description').textContent = preset.description;
  dashboard.load(preset.body);  // the selection is reset; profile and theme are kept
}

for (const preset of PRESETS) {
  $('preset').add(new Option(preset.title, preset.id));
}
for (const [id, profile] of Object.entries(PROFILES)) {
  $('profile').add(new Option(profile.label, id));
}

$('preset').onchange = loadPreset;
$('profile').onchange = () => {
  $('profile-description').textContent = PROFILES[$('profile').value].description;
  // `variables` changed: every component of the iframe queries again, with the new rights.
  // The selection is reset: values picked under the previous profile may be outside the new scope.
  dashboard.setState({ filters: {}, variables: { ...dashboard.state.variables, profile: $('profile').value } });
};
$('allow-table').onchange = () => {
  dashboard.setState({ variables: { ...dashboard.state.variables, allow_table_mode: $('allow-table').checked } });
};
$('dark').onchange = () => {
  const mode = $('dark').checked ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
  dashboard.setState({ theme: { mode } });
};
$('clear').onclick = () => {
  consoleElement.replaceChildren();
  messageCount = 0;
  $('counter').textContent = '';
};

$('profile-description').textContent = PROFILES.head_office.description;
loadPreset();
window.embedded = dashboard;  // handy from the devtools console
