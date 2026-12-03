// What runs where the components are shown, as one entry point. `npm run build` turns it into a function
// inside dist/bi-components.js, called with the mode it runs in (`__BIC_MODE__`):
//
// - 'frame': in the sandboxed frame of embedDashboard, which copies the text of the function there. The
//   data comes from the Host, through postMessage (iframe-bridge.js); the frame has no network access.
// - 'page': in a page of your own, by defineComponents(). The data is read in the browser by DuckDB-WASM,
//   downloaded from jsDelivr when the first <source-table> asks for it.
//
// The connector of the other mode is never run. Every component, ECharts and ssf are shared.
const mode = typeof __BIC_MODE__ === 'string' ? __BIC_MODE__ : 'frame';  // eslint-disable-line no-undef
if (mode === 'page') {
  import('./connectors/duckdb-wasm.js');
  import('./components/source_tables.js');
}
else {
  import('./connectors/iframe-bridge.js');
}

// The components wait for `window.dashboard` (the "dashboard-ready" event): its connector may come after them
import './components/echarts.js';
import './components/score_cards.js';
import './components/datatable.js';
import './components/filters.js';
import './components/date_range_picker.js';
import './components/bar_chart_grid.js';
