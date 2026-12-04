// What a Host imports to show dashboards written by someone else: `npm run build` turns this file into
// dist/bi-components-host.js, a small module without the components.
//
//   import { embedDashboard, restrictFilters } from 'https://cdn.jsdelivr.net/npm/bi-components@1.3.0/dist/bi-components-host.js';
//   embedDashboard(container, { html, resolveQuery });
//
// Each frame loads bi-components.js. By default, the one next to this file: same place, same version.
// `components` gives another address, for instance when a bundler moved this file.
import { embedDashboard as embed, restrictFilters } from './connectors/host-bridge.js';
import { validateTableSpec } from './connectors/sql_compiler.js';

const COMPONENTS = new URL('./bi-components.js', import.meta.url).href;

export function embedDashboard(container, options = {}) {
  return embed(container, { components: COMPONENTS, ...options });
}

// Table mode: before resolveQuery, the Host only makes the obvious checks (one expression each, no statement,
// no unsafe function). `validateTableSpec(spec, { sales: ['date', 'revenue'] })` also refuses any other table
// or column, for an engine that runs the expressions as they are.
export { restrictFilters, validateTableSpec };
