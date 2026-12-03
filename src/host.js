// What a page imports: `npm run build` turns this file into dist/bi-components.js, with the components
// inside (src/frame.js).
//
//   import { embedDashboard, restrictFilters } from 'https://unytics.io/bi-components/dist/bi-components.js';
//   embedDashboard(container, { html, resolveQuery })    a dashboard written by someone else, in a sandboxed frame
//
//   import { defineComponents } from 'https://unytics.io/bi-components/dist/bi-components.js';
//   defineComponents();                                   the components in this page, on files read by DuckDB-WASM
export { embedDashboard, defineComponents, restrictFilters } from './connectors/host-bridge.js';
