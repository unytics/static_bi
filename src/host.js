// What a Host imports: `npm run build` turns this file into dist/bi-components.js, which also carries,
// as text, what a sandboxed frame runs (src/frame.js).
//
//   import { embedDashboard, restrictFilters } from 'https://unytics.io/bi-components/dist/bi-components.js';
export { embedDashboard, restrictFilters } from './connectors/host-bridge.js';
