// What a Host imports to show dashboards written by someone else: embedDashboard, restrictFilters and
// validateTableSpec. `npm run build` turns this file into dist/bi-components-host.js, one small module.
//
//   import { embedDashboard, restrictFilters } from 'https://cdn.jsdelivr.net/npm/bi-components@1.3.0/dist/bi-components-host.js';
//   embedDashboard(container, { html, resolveQuery });
//
// It also works without any build, from src/ (https://unytics.io/bi-components/src/bi-components-host.js).
//
// Each frame loads the components as one classic script: the built bi-components.js. By default, the one
// published with this file: next to it once built (dist/), in dist/ next to src/ otherwise (the site, npm and
// a repository after `npm run build` have both). `components` gives another address.
import { embedDashboard as embed, restrictFilters } from './connectors/host-bridge.js';
import { validateTableSpec } from './connectors/sql_compiler.js';

/* global __BIC_COMPONENTS_FILE__ */
// Set by the build (scripts/build.mjs) to the file next to the built one; absent in src/
const FILE = typeof __BIC_COMPONENTS_FILE__ === 'string' ? __BIC_COMPONENTS_FILE__ : '../dist/bi-components.js';
const COMPONENTS = new URL(FILE, import.meta.url).href;

export function embedDashboard(container, options = {}) {
  return embed(container, { components: COMPONENTS, ...options });
}

// Table mode: before resolveQuery, the Host only makes the obvious checks (one expression each, no statement,
// no unsafe function). `validateTableSpec(spec, { sales: ['date', 'revenue'] })` also refuses any other table
// or column, for an engine that runs the expressions as they are.
export { restrictFilters, validateTableSpec };
