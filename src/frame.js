// Everything a dashboard needs inside a sandboxed frame, as one entry point.
//
// `npm run build` turns it into `dist/bi-components.js`: a single file with no import, ECharts and ssf
// included. `embedDashboard` (connectors/host-bridge.js) copies that file into each frame.
//
// Not here, on purpose: <source-table> and the DuckDB connector. In a frame the data stays on the Host,
// which answers the queries; the frame itself has no network access to load a file.
import './connectors/iframe-bridge.js';
import './components/echarts.js';
import './components/score_cards.js';
import './components/datatable.js';
import './components/filters.js';
import './components/date_range_picker.js';
import './components/bar_chart_grid.js';
