// Compiles a QuerySpec (`mode: "table"`) into a DuckDB SQL query.
//
// This is the only place where SQL strings are built: BI components never see SQL.
// Pure functions, no DOM: this file runs in the browser and in Node (tests).

import { isAggregate, splitAlias } from '../query_spec.js';

// The SQL of a measure / dimension written with an alias: "sum(ca) as ca" -> "sum(ca)".
// Result columns are always named after the full string of the spec, so the alias never reaches the SQL.
const sql = (text) => splitAlias(text).expression;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const literal = (value) => (
  typeof value === 'number' && Number.isFinite(value) ? String(value) :
  typeof value === 'boolean' ? String(value) :
  `'${String(value).replace(/'/g, "''")}'`
);

const alias = (name) => `"${String(name).replace(/"/g, '""')}"`;


function whereClause(spec, { dateColumns = {} } = {}) {
  const conditions = [];
  if (spec.where) {
    conditions.push(`(${spec.where})`);
  }
  for (const [dimension, value] of Object.entries(spec.filters || {})) {
    // A filter key may be an expression (date_trunc('month', date)): it is isolated in parentheses
    // so that it can never change the meaning of the other conditions.
    const column = /^\w+$/.test(dimension) ? dimension : `(${sql(dimension)})`;
    if (Array.isArray(value)) {
      if (value.length) {
        conditions.push(`${column} in (${value.map(literal).join(', ')})`);
      }
    }
    else if (value !== null && value !== undefined) {
      conditions.push(`${column} = ${literal(value)}`);
    }
  }
  const dateColumn = spec.date_column || dateColumns[spec.table];
  if (spec.date_range && dateColumn) {
    const [start, end] = spec.date_range;
    if (!DATE.test(start) || !DATE.test(end)) {
      throw new Error('date_range must be ["YYYY-MM-DD", "YYYY-MM-DD"]');
    }
    conditions.push(`cast(${dateColumn} as date) between date '${start}' and date '${end}'`);
  }
  return conditions.length ? `where ${conditions.join(' and ')}` : '';
}


function orderClause(spec, fallback) {
  const expression = sql(spec.sort_by || fallback || '');
  return expression ? `${expression} ${spec.sort_ascending ? 'asc' : 'desc'} nulls last` : '';
}


// Options:
// - dateColumns: { [table]: column } used to apply `spec.date_range`
// - tables: { [table]: [columns] } when given, the spec is validated in strict mode
//   (see `validateTableSpec`) before any SQL is produced.
export function compileSQL(spec, options = {}) {
  if (!spec || spec.mode !== 'table' || !spec.table) {
    throw new Error('compileSQL only accepts a QuerySpec with mode "table"');
  }
  if (options.tables) {
    validateTableSpec(spec, options.tables);
  }
  const limit = spec.limit === null || spec.limit === undefined ? null : parseInt(spec.limit, 10);
  if (limit !== null && !(limit > 0)) {
    throw new Error('limit must be a positive integer');
  }
  const where = whereClause(spec, options);
  const metrics = spec.metrics || [];
  const by = spec.dimensions || [];

  if (spec.breakdown) {
    return compileBreakdown(spec, where, limit);
  }

  const columns = [...by, ...(spec.attributes || [])];
  const aggregated = metrics.some(isAggregate);
  const measure = (metric) => (
    spec.normalized && isAggregate(metric) ? `(${sql(metric)}) / nullif(sum(${sql(metric)}) over (), 0)` : sql(metric)
  );
  const selected = [
    ...columns.map((column) => `${sql(column)} as ${alias(column)}`),
    ...metrics.map((metric) => `${measure(metric)} as ${alias(metric)}`),
  ];

  let groupBy = '';
  if (aggregated) {
    groupBy = columns.length ? `group by ${columns.map((_, i) => i + 1).join(', ')}` : '';
  }
  else if (selected.length && (isAggregate(spec.sort_by) || !metrics.length)) {
    // No aggregated measure: distinct rows (optionally sorted by an aggregate)
    groupBy = `group by ${selected.map((_, i) => i + 1).join(', ')}`;
  }

  const order = orderClause(spec);
  return [
    `select ${selected.length ? selected.join(', ') : '*'}`,
    `from ${spec.table}`,
    where,
    groupBy,
    order ? `order by ${order}` : '',
    limit ? `limit ${limit}` : '',
  ].filter(Boolean).join('\n');
}


// One row per (dimension, breakdown) pair, restricted to the top breakdown values
// and to the first `limit` dimension values. The components pivot the result.
function compileBreakdown(spec, where, limit) {
  if (!spec.dimensions[0] || !spec.metrics[0]) {
    throw new Error('A breakdown needs one dimension (by) and one measure');
  }
  const by = sql(spec.dimensions[0]);
  const metric = sql(spec.metrics[0]);
  const breakdown = sql(spec.breakdown);
  const breakdownLimit = parseInt(spec.breakdown_limit, 10) || 6;
  const measure = spec.normalized ? `(${metric}) / nullif(sum(${metric}) over (partition by ${by}), 0)` : metric;
  return [
    'with',
    `__by__ as (select ${by} as k, row_number() over (order by ${orderClause(spec, by)}) as rn from ${spec.table} ${where} group by 1),`,
    `__breakdown__ as (select ${breakdown} as k from ${spec.table} ${where} group by 1 order by ${metric} desc nulls last limit ${breakdownLimit}),`,
    `__groups__ as (select ${by} as d, ${breakdown} as b, ${measure} as m from ${spec.table} ${where} group by 1, 2)`,
    `select g.d as ${alias(spec.dimensions[0])}, g.b as ${alias(spec.breakdown)}, g.m as ${alias(spec.metrics[0])}`,
    'from __groups__ g join __by__ on g.d is not distinct from __by__.k',
    `where g.b in (select k from __breakdown__)${limit ? ` and __by__.rn <= ${limit}` : ''}`,
    'order by __by__.rn, g.b',
  ].join('\n');
}


// Global filters are shared by every component of a page, whatever its table.
// Keeps the filters this table can answer: those whose columns all exist in the table.
export function applicableFilters(filters, columns) {
  const known = new Set(columns.map((column) => column.toLowerCase()));
  const applicable = {};
  for (const [dimension, value] of Object.entries(filters || {})) {
    // Words of the expression, without string literals and function names. SQL keywords and type
    // names (cast(created_at as date), extract(year from date)) are not columns.
    const words = (dimension.replace(/'(?:[^']|'')*'/g, ' ').match(/[A-Za-z_]\w*(?!\w*\s*\()/g) || []).map((word) => word.toLowerCase());
    const columnsUsed = words.filter((word) => known.has(word));
    if (columnsUsed.length && words.every((word) => known.has(word) || SAFE_WORDS.has(word) || word === 'from')) {
      applicable[dimension] = value;
    }
  }
  return applicable;
}


// ---------------------------------------------------------------------------
// Strict mode: used by a Host running SQL on behalf of an untrusted iframe.
// Every identifier of every expression must be a known column or a safe keyword,
// which rules out sub-queries, table functions (read_csv, ...), attach, pragma, etc.
// ---------------------------------------------------------------------------

const SAFE_WORDS = new Set(`
  sum avg min max count median mode any_value first last distinct
  round floor ceil ceiling abs sign sqrt power pow ln log greatest least coalesce nullif ifnull
  cast try_cast as case when then else end and or not is null in between like ilike true false
  date_trunc date_part datepart extract strftime year month day week quarter hour minute dayofweek
  lower upper trim ltrim rtrim length concat substr substring replace left right
  date timestamp varchar text integer int bigint double float decimal numeric boolean interval
`.trim().split(/\s+/));

// What an expression never holds outside its string literals. Quotes, `;`, comments and `\` (statements, and
// text the checks below would not read as the engine does). `$`: in DuckDB $$...$$ is a string too, so
// $$'$$ || (select ...) || $$'$$ would hide a sub-query between what looks like two quotes. U+200B and U+2060:
// invisible characters DuckDB reads as a space and `\s` does not, so read_csv\u200b('x') would not look like a call.
const FORBIDDEN_CHARACTERS = /['"`;$\\\u200b\u2060]|--|\/\*/;
// "(from sales)" is a whole sub-query in DuckDB (select * from sales): `from` never comes first after a parenthesis.
const opensGroup = (before) => /\(\s*$/.test(before);

export function validateExpression(expression, columns = []) {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 500) {
    throw new Error('Invalid expression');
  }
  // A trailing alias ("sum(ca) as ca") only ever becomes a quoted column name: the SQL part is what is checked.
  const withoutStrings = sql(expression).replace(/'(?:[^']|'')*'/g, ' ');
  if (FORBIDDEN_CHARACTERS.test(withoutStrings)) {
    throw new Error(`Forbidden characters in expression: ${expression}`);
  }
  let depth = 0;
  for (const char of withoutStrings) {
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    if (depth < 0) {
      break;
    }
  }
  if (depth !== 0) {
    throw new Error(`Forbidden unbalanced parentheses in expression: ${expression}`);
  }
  const known = new Set(columns.map((column) => column.toLowerCase()));
  // A word: letters of any alphabet (every character that is neither ASCII nor a space), since DuckDB takes them in
  // a name. With ASCII letters only, a column whose whole name is in another alphabet was never looked at.
  for (const match of withoutStrings.matchAll(/(?:[A-Za-z_]|[^\x00-\x7f\s])(?:\w|[^\x00-\x7f\s])*/g)) {
    const word = match[0].toLowerCase();
    // `from` is only accepted inside a call: extract(year from date), substring(x from 2)
    const before = withoutStrings.slice(0, match.index);
    const inCall = before.split('(').length > before.split(')').length;
    const fromInCall = word === 'from' && inCall && !opensGroup(before);
    if (word === 'from' ? !fromInCall : !known.has(word) && !SAFE_WORDS.has(word)) {
      throw new Error(`Unknown column or forbidden keyword "${match[0]}" in expression: ${expression}`);
    }
  }
  return expression;
}

// Obvious checks, without a list of columns: what a Host does before `resolveQuery` gets a table-mode query.
// Each expression stays one expression over the columns of the table: no statement, no sub-query, no
// comment, no call to a function outside SAFE_WORDS. Any other word is taken as the name of a column, which
// the engine behind `resolveQuery` knows, or refuses.
const FORBIDDEN_WORDS = new Set(`
  select from where union intersect except join with values returning
  table pivot unpivot show describe summarize
  insert update delete merge drop create alter truncate rename replace
  attach detach copy export import pragma install load call set reset use
  execute exec prepare deallocate grant revoke vacuum checkpoint begin commit rollback
  current_user session_user user current_role current_catalog current_schema system_user
`.trim().split(/\s+/));
// The second line: in DuckDB each starts a sub-query with no `select`, as (pivot other_table using max(secret)).
// All six are reserved words there: none can be the name of a column in an expression.
// `replace` is also a string function: allowed when it is called, as replace(name, 'a', 'b')
const SAFE_CALLS = new Set(['replace']);

export function checkExpression(expression) {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 500) {
    throw new Error('Invalid expression');
  }
  const withoutStrings = sql(expression).replace(/'(?:[^']|'')*'/g, ' ');
  if (FORBIDDEN_CHARACTERS.test(withoutStrings)) {
    throw new Error(`Forbidden characters in expression: ${expression}`);
  }
  let depth = 0;
  for (const char of withoutStrings) {
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    if (depth < 0) {
      break;
    }
  }
  if (depth !== 0) {
    throw new Error(`Forbidden unbalanced parentheses in expression: ${expression}`);
  }
  for (const match of withoutStrings.matchAll(/[A-Za-z_]\w*/g)) {
    const word = match[0].toLowerCase();
    const before = withoutStrings.slice(0, match.index);
    const inCall = before.split('(').length > before.split(')').length;
    const called = /^\s*\(/.test(withoutStrings.slice(match.index + match[0].length));
    if (word === 'from' && inCall && !opensGroup(before)) {
      continue;  // extract(year from date), substring(x from 2); a sub-query is refused by its `select`, or by `from` coming first
    }
    if (FORBIDDEN_WORDS.has(word) && !(called && SAFE_CALLS.has(word))) {
      throw new Error(`Forbidden keyword "${match[0]}" in expression: ${expression}`);
    }
    if (called && !SAFE_WORDS.has(word)) {
      throw new Error(`Forbidden function "${match[0]}" in expression: ${expression}`);
    }
  }
  return expression;
}

const TABLE_NAME = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*){0,2}$/;

function tableExpressions(spec) {
  return [
    ...(spec.metrics || []),
    ...(spec.dimensions || []),
    ...(spec.attributes || []),
    ...Object.keys(spec.filters || {}),
    ...[spec.breakdown, spec.sort_by, spec.date_column].filter(Boolean),
  ];
}

// The obvious checks of a whole table-mode spec: a plain table name (`sales`, `schema.sales`), one expression
// each. Which table and which columns exist, and who may read them, is for the engine to say.
export function checkTableSpec(spec) {
  if (typeof spec.table !== 'string' || !TABLE_NAME.test(spec.table)) {
    throw new Error(`Invalid table: ${String(spec.table).slice(0, 50)}`);
  }
  if (spec.where) {
    throw new Error('Raw "where" clauses are not allowed');
  }
  tableExpressions(spec).forEach(checkExpression);
  return spec;
}

// Strict: the table and every word of every expression must be known (`tables: { name: [columns] }`). For a
// Host whose engine runs these expressions as SQL without checking them itself: call it in `resolveQuery`.
export function validateTableSpec(spec, tables) {
  const columns = tables[spec.table];
  if (!columns) {
    throw new Error(`Unknown table: ${spec.table}`);
  }
  if (spec.where) {
    throw new Error('Raw "where" clauses are not allowed in strict mode');
  }
  for (const expression of tableExpressions(spec)) {
    validateExpression(expression, columns);
  }
  return spec;
}
