// The components, as one script that starts itself: `npm run build` turns this file into
// dist/bi-components.js, a classic script with ECharts and ssf inside.
//
//   <script src="https://cdn.jsdelivr.net/npm/bi-components@1.4.0/dist/bi-components.js" defer></script>
//
// Where it runs decides where the data comes from:
// - in a page of your own: DuckDB-WASM, in the browser, on the files of <source-table> (downloaded from
//   jsDelivr when the first table or query needs it);
// - in a page of your own with <source-api url="/api/queries">: your backend, one POST per batch of queries
//   (http-api.js). Each <source-api> added to the page installs it, with a fresh state, and each
//   <source-table> puts DuckDB-WASM back: a site that changes pages without reloading them (instant
//   navigation) gets the right connector on every page. <url-state> keeps the selection in the address;
// - in a frame of embedDashboard, which says so with <meta name="bi-components" content="embedded"> before
//   the dashboard: the Host, through postMessage (iframe-bridge.js). The frame has no other network access,
//   and the connectors of a page are never run there.
//
// Without any build, this file also works as a module:
// <script type="module" src=".../src/bi-components.js">.
const embedded = document.querySelector('meta[name="bi-components"]')?.content === 'embedded';
if (embedded) {
  import('./connectors/iframe-bridge.js');
}
else {
  import('./connectors/http-api.js');
  import('./connectors/duckdb-wasm.js');  // installed at once unless the page has a <source-api>
  import('./components/source_tables.js');
  import('./components/url_state.js');  // <url-state>: a frame cannot read or write the address of the page
}

// The components wait for `window.dashboard` (the "dashboard-ready" event): its connector may come after them
import './components/echarts.js';
import './components/score_cards.js';
import './components/datatable.js';
import './components/filters.js';
import './components/date_range_picker.js';
import './components/bar_chart_grid.js';
