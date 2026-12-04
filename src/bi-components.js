// The components, as one script that starts itself: `npm run build` turns this file into
// dist/bi-components.js, a classic script with ECharts and ssf inside.
//
//   <script src="https://cdn.jsdelivr.net/npm/bi-components@1.3.0/dist/bi-components.js" defer></script>
//
// Where it runs decides where the data comes from:
// - in a page of your own: DuckDB-WASM, in the browser, on the files of <source-table> (downloaded from
//   jsDelivr when the first table or query needs it);
// - in a frame of embedDashboard, which says so with <meta name="bi-components" content="embedded"> before
//   the dashboard: the Host, through postMessage (iframe-bridge.js). The frame has no other network access.
//
// - in a page of your own with <meta name="bi-components-api" content="/api/queries">: your backend, one POST
//   per batch of queries (http-api.js).
//
// The connectors of the other cases are never run. Without any build, this file also works as a module:
// <script type="module" src=".../src/bi-components.js">.
const embedded = document.querySelector('meta[name="bi-components"]')?.content === 'embedded';
if (embedded) {
  import('./connectors/iframe-bridge.js');
}
else if (document.querySelector('meta[name="bi-components-api"]')) {
  import('./connectors/http-api.js');
}
else {
  import('./connectors/duckdb-wasm.js');
  import('./components/source_tables.js');
}

// The components wait for `window.dashboard` (the "dashboard-ready" event): its connector may come after them
import './components/echarts.js';
import './components/score_cards.js';
import './components/datatable.js';
import './components/filters.js';
import './components/date_range_picker.js';
import './components/bar_chart_grid.js';
