// Host application of the playground: owns the data, the state and the security rules.
// The sandboxed iframe only receives HTML + the BI Components modules, and talks through postMessage.

import { HostBridge, bundleModules, buildSrcdoc, restrictFilters } from '../../src/connectors/host-bridge.js';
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
const iframe = $('sandbox');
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

const bridge = new HostBridge({
  iframe,
  state: {
    filters: {},
    dateRange: ['2026-01-01', '2026-11-30'],
    options: { date_granularity: 'month' },
    variables: { profile: 'head_office', allow_table_mode: false, locale: 'en-GB' },
    theme: { mode: 'light' },
  },

  // --- validation: white lists of the measures dictionary ---
  dictionary: engine.DICTIONARY,
  allowTableMode: false,
  tables: engine.TABLES,
  namedQueries: {
    region_profile: (state) => ({
      mode: 'semantic',
      metrics: ['revenue', 'gross_margin', 'margin_rate', 'average_basket', 'sales_count'],
      dimensions: ['region'],
      date_range: state.dateRange,
      filters: state.filters,
    }),
  },

  // --- security: applied AFTER validation, whatever the iframe sent ---
  enforce(spec) {
    const profile = PROFILES[bridge.state.variables.profile];
    // Intersection, not overwrite: a click on one allowed value keeps narrowing the result,
    // and asking only for values outside the user's scope is an access error.
    const filters = restrictFilters(spec.filters, profile.rowLevelSecurity);
    return { ...spec, filters };
  },

  // --- execution: in production, an HTTP call to the server that runs the measures engine ---
  async resolveQuery(spec) {
    const { mode, ...args } = spec;
    log({ direction: 'engine', message: { type: mode === 'table' ? 'table engine' : 'engine.query(...)', spec } });
    await new Promise((resolve) => setTimeout(resolve, 150));  // simulated network latency
    return mode === 'table' ? engine.queryTable(spec) : engine.query(args);
  },

  onLog: log,
  onRuntimeError: (message) => console.warn('iframe runtime error', message),
});

// The BI Components modules and the libraries they use (ECharts) are fetched by the Host and embedded:
// the iframe itself has no network access. With host.html?libraries=url, the modules stay embedded
// (`inline: true` on each of them) and the iframe downloads the libraries itself: its CSP then allows
// these files and nothing else. An address in `importMap` would make it take them from your own domain.
const requested = new URLSearchParams(location.search).get('libraries');
const inline = !['url', 'jsdelivr'].includes(requested);  // "jsdelivr" is the former name of "url"
const bundle = bundleModules({
  inline,
  modules: [
    '../../src/connectors/iframe-bridge.js',
    '../../src/components/echarts.js',
    '../../src/components/score_cards.js',
    '../../src/components/datatable.js',
    '../../src/components/filters.js',
    '../../src/components/bar_chart_grid.js',
  ].map((url) => ({ url, inline: true })),
});
const css = fetch('../examples.css').then((response) => response.text());

async function loadPreset() {
  const preset = PRESETS.find(({ id }) => id === $('preset').value);
  $('preset-description').textContent = preset.description;
  bridge.state.filters = {};
  iframe.srcdoc = buildSrcdoc({
    body: preset.body,
    ...(await bundle),
    css: await css,
    theme: bridge.state.theme.mode,
    lang: 'en',
  });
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
  bridge.setState({ filters: {}, variables: { ...bridge.state.variables, profile: $('profile').value } });
};
$('allow-table').onchange = () => {
  bridge.allowTableMode = $('allow-table').checked;
  bridge.setState({ variables: { ...bridge.state.variables, allow_table_mode: bridge.allowTableMode } });
};
$('dark').onchange = () => {
  const mode = $('dark').checked ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
  bridge.setState({ theme: { mode } });
};
$('clear').onclick = () => {
  consoleElement.replaceChildren();
  messageCount = 0;
  $('counter').textContent = '';
};

$('profile-description').textContent = PROFILES.head_office.description;
loadPreset();
window.bridge = bridge;  // handy from the devtools console
