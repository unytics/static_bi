// The source of dist/bi-components-host.js, which `npm run build` makes from it: embedDashboard,
// restrictFilters and validateTableSpec, for a Host that shows dashboards written by someone else.
//
// Import the built file, not this one:
//
//   import { embedDashboard, restrictFilters } from 'https://cdn.jsdelivr.net/npm/bi-components@1.4.0/dist/bi-components-host.js';
//   embedDashboard(container, { html, resolveQuery });
//
// Each frame loads the built bi-components.js next to it (one classic script: a frame never loads the modules
// of src/). `components` gives another address.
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
// The selection in the address of the Host page, so a view can be shared as a link:
// embedDashboard(container, { html, resolveQuery, state: readUrlState(), onStateChange: writeUrlState }).
export { readUrlState, writeUrlState } from './url_state.js';
