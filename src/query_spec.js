// Turns the HTML attributes of a BI component into a `QuerySpec`:
// - `mode: "table"` when the `table` attribute is present (SQL / open source mode)
// - `mode: "semantic"` otherwise (measures dictionary, resolved by the Host)
//
// Pure functions, no DOM: this file runs in the browser and in Node (tests).


// Splits on top-level commas only: "sum(a), round(avg(b), 2)" -> ["sum(a)", "round(avg(b), 2)"].
// Same result as `raw.split(/,(?![^()]*\))/)` on simple cases, and also correct with nested parentheses.
export function splitList(raw) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const char of raw || '') {
    if (quote) {
      quote = char === quote ? null : quote;
    }
    else if (char === "'" || char === '"') {
      quote = char;
    }
    else if (char === '(') {
      depth += 1;
    }
    else if (char === ')') {
      depth -= 1;
    }
    if (char === ',' && depth === 0 && !quote) {
      parts.push(current);
      current = '';
    }
    else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

export const parseMeasures = splitList;


// "sum(ca) as ca" -> { expression: "sum(ca)", alias: "ca" }  (only a top-level, trailing alias)
export function splitAlias(text) {
  const match = String(text ?? '').match(/^(.*\S)\s+as\s+(?:"([^"]+)"|([A-Za-z_]\w*))$/is);
  const count = (char) => (match ? match[1].split(char).length : 0);
  if (match && count('(') === count(')')) {  // balanced: the alias is not inside a call such as cast(x as date)
    return { expression: match[1], alias: match[2] || match[3] };
  }
  return { expression: String(text ?? ''), alias: null };
}

// Name shown to people for a measure or a dimension: its alias when it has one.
export const displayName = (text) => splitAlias(text).alias || text;


// "sum(cost) desc" -> { sort_by: "sum(cost)", sort_ascending: false }
export function parseSort(raw) {
  const value = (raw || '').trim();
  if (!value) {
    return { sort_by: null, sort_ascending: null };
  }
  const match = value.match(/^(.*?)\s+(asc|desc)$/i);
  if (match) {
    return { sort_by: match[1].trim(), sort_ascending: match[2].toLowerCase() === 'asc' };
  }
  return { sort_by: value, sort_ascending: null };
}


const AGGREGATE = /\b(sum|avg|mean|min|max|count|median|mode|any_value|first|last|arg_max|arg_min|max_by|min_by|string_agg|group_concat|listagg|list|array_agg|product|bool_and|bool_or|bit_and|bit_or|bit_xor|histogram|entropy|kurtosis|skewness|mad|corr|stddev\w*|var_\w+|variance|covar_\w+|regr_\w+|quantile\w*|percentile_\w+|approx_\w+)\s*\(/i;

export const isAggregate = (expression) => AGGREGATE.test(expression || '');


// Builds the QuerySpec of a component.
// - attrs: { [attribute name]: value } (as written in the HTML)
// - state: { filters, dateRange, options } (from window.dashboard.filters)
// - multi: several measures allowed (<data-table> only)
// - defaultSort: { sort_by, sort_ascending } used when no sort attribute is given
// - excludeOwnFilter: the filter on the component's own dimension is not applied to it,
//   so a clicked chart keeps showing every value (with the selection highlighted).
export function buildQuerySpec(attrs, state = {}, { multi = false, defaultSort = {}, excludeOwnFilter = true } = {}) {
  const get = (...names) => {
    for (const name of names) {
      if (attrs[name] !== undefined && attrs[name] !== null) {
        return attrs[name];
      }
    }
    return undefined;
  };
  const flag = (...names) => {
    const value = get(...names);
    return value !== undefined && value !== 'false';
  };
  // `compare` alone (or `compare="auto"`) follows the global option; `compare="yoy"` forces a value.
  const choice = (attribute, option, fallback = null) => {
    const value = get(attribute);
    if (value === undefined) {
      return null;
    }
    return value === '' || value === 'auto' ? (state.options?.[option] ?? fallback) : value;
  };

  // Extension point: `param-*` attributes travel as-is in `spec.params`, for whatever the connector
  // (or the engine behind the Host) understands beyond the standard fields.
  //   <score-card measure="revenue" param-scope="like_for_like" param-with-tax>  ->  params: { scope: "like_for_like", with_tax: true }
  const params = {};
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('param-') && name.length > 6 && value !== null && value !== undefined) {
      params[name.slice(6).replace(/-/g, '_')] = value === '' || value === 'true' ? true : value === 'false' ? false : value;
    }
  }
  const withParams = (spec) => (Object.keys(params).length ? { ...spec, params } : spec);

  const rawMeasures = get('measures') ?? get('measure') ?? get('value') ?? '';
  const metrics = multi ? parseMeasures(rawMeasures) : [rawMeasures.trim()].filter(Boolean);
  const dimensions = splitList(get('by'));
  const breakdown = (get('breakdown-by', 'breakdown_by') || '').trim() || null;
  const attributes = splitList(get('attributes'));
  const table = (get('table') || '').trim() || null;

  const filters = { ...(state.filters || {}) };
  if (excludeOwnFilter && dimensions.length) {
    delete filters[dimensions[0]];
  }

  let { sort_by, sort_ascending } = parseSort(get('sort-by', 'sort_by', 'order-by', 'order_by'));
  if (sort_by === null) {
    sort_by = defaultSort.sort_by ?? null;
    sort_ascending = defaultSort.sort_ascending ?? null;
  }
  if (sort_by !== null) {
    // order_by="Total desc" where measures="sum(revenue) as Total": sort on the column that carries the alias
    const aliased = [...metrics, ...dimensions, ...attributes].find((column) => splitAlias(column).alias?.toLowerCase() === sort_by.toLowerCase());
    sort_by = aliased || sort_by;
  }
  if (get('sort-asc', 'sort_asc') !== undefined) {
    sort_ascending = flag('sort-asc', 'sort_asc');
  }
  if (sort_ascending === null) {
    // Sorting on a dimension goes A -> Z, sorting on a metric shows the biggest values first.
    sort_ascending = sort_by !== null && !metrics.includes(sort_by) && !(table && isAggregate(sort_by));
  }

  const limit = parseInt(get('limit'), 10) || null;
  const date_range = state.dateRange || null;

  if (table) {
    const spec = {
      mode: 'table',
      table,
      metrics,
      dimensions,
      breakdown,
      attributes,
      filters,
      date_range,
      sort_by,
      sort_ascending,
      limit,
    };
    // Optional extensions of the table mode (all compiled by the SQL connector).
    if (get('where')) {
      spec.where = get('where');
    }
    if (get('date-column', 'date_column')) {
      spec.date_column = get('date-column', 'date_column');
    }
    if (breakdown) {
      spec.breakdown_limit = parseInt(get('breakdown-limit', 'breakdown_limit'), 10) || 6;
    }
    if (flag('normalized')) {
      spec.normalized = true;
    }
    return withParams(spec);
  }

  const semanticDimensions = [...dimensions, ...(breakdown ? [breakdown] : [])];
  return withParams({
    mode: 'semantic',
    metrics,
    dimensions: semanticDimensions.length ? semanticDimensions : null,
    attributes: attributes.length ? attributes : null,
    date_granularity: choice('granularity', 'date_granularity', 'month'),
    date_range,
    filters: Object.keys(filters).length ? filters : null,
    period_comparison_method: choice('compare', 'period_comparison_method'),
    sort_by,
    sort_ascending,
    limit,
  });
}
