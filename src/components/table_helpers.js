// What <data-table> computes before it draws: the query of its total row, and the rows it shows.
// Pure functions, no DOM: this file runs in the browser and in Node (tests).

import { isAggregate } from '../query_spec.js';


// The query of the total row: the same one without dimensions, attributes, order and limit. It returns one
// row, computed by the engine: the sum of a column of rates would be wrong, and the table may hold only the
// first rows of the result. Filters, period and comparison are kept, so the total is the total of what the
// table shows.
// Returns null when there is no total to ask for: another kind of query (describe, tables), no measure, no
// column to group by (the table is already one row), or measures that are not aggregates (the rows of the
// table, as they are).
export function totalsSpec(spec) {
  if (!spec || (spec.mode !== 'table' && spec.mode !== 'semantic') || !spec.metrics?.length) {
    return null;
  }
  if (!spec.dimensions?.length && !spec.attributes?.length) {
    return null;
  }
  if (spec.mode === 'table' && !spec.metrics.every(isAggregate)) {
    return null;
  }
  // Each mode keeps its own way of saying "none": [] in table mode, null in semantic mode
  const none = () => (spec.mode === 'table' ? [] : null);
  const totals = {
    ...spec,
    dimensions: none(),
    attributes: none(),
    sort_by: null,
    sort_ascending: false,
    limit: null,
  };
  // One row for the whole table: no series, no period per row
  for (const field of ['breakdown', 'date_granularity']) {
    if (field in totals) {
      totals[field] = null;
    }
  }
  delete totals.breakdown_limit;
  return totals;
}
