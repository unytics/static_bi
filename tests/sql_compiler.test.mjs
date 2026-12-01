import test from 'node:test';
import assert from 'node:assert/strict';
import { compileSQL, validateExpression, validateTableSpec } from '../src/connectors/sql_compiler.js';

const base = { mode: 'table', table: 'stocks', metrics: ['avg(stock_value)'], dimensions: ['company'], filters: {} };
const flat = (sql) => sql.replace(/\s+/g, ' ').trim();

test('simple aggregation', () => {
  assert.equal(
    flat(compileSQL(base)),
    'select company as "company", avg(stock_value) as "avg(stock_value)" from stocks group by 1',
  );
});

test('simple filter and multi-selection (IN), with escaped quotes', () => {
  const sql = flat(compileSQL({ ...base, filters: { country: ['US', 'FR'], sector: "Tech'n", year: 2024 } }));
  assert.match(sql, /where country in \('US', 'FR'\) and sector = 'Tech''n' and year = 2024 group by 1/);
});

test('empty selections and null filters are ignored', () => {
  assert.doesNotMatch(compileSQL({ ...base, filters: { country: [], sector: null } }), /where/);
});

test('order by and limit', () => {
  const sql = flat(compileSQL({ ...base, sort_by: 'avg(stock_value)', sort_ascending: false, limit: 20 }));
  assert.match(sql, /group by 1 order by avg\(stock_value\) desc nulls last limit 20$/);
  assert.match(compileSQL({ ...base, sort_by: 'company', sort_ascending: true }), /order by company asc/);
  assert.throws(() => compileSQL({ ...base, limit: '10; drop table stocks' === 10 ? 1 : -1 }), /limit/);
});

test('date range needs a configured date column', () => {
  const spec = { ...base, date_range: ['2026-01-01', '2026-11-30'] };
  assert.doesNotMatch(compileSQL(spec), /between/);
  assert.match(compileSQL(spec, { dateColumns: { stocks: 'Date' } }), /where cast\(Date as date\) between date '2026-01-01' and date '2026-11-30'/);
  assert.match(compileSQL({ ...spec, date_column: 'day' }), /cast\(day as date\) between/);
  assert.throws(() => compileSQL({ ...spec, date_range: ["2026-01-01' or 1=1 --", '2026-11-30'] }, { dateColumns: { stocks: 'Date' } }), /date_range/);
});

test('several measures, dimensions and attributes (data table)', () => {
  const sql = flat(compileSQL({
    mode: 'table', table: 'orders', metrics: ['sum(revenue)', 'round(avg(revenue), 2)'], dimensions: ['country'], attributes: ['currency'], filters: {},
  }));
  assert.equal(sql, 'select country as "country", currency as "currency", sum(revenue) as "sum(revenue)", round(avg(revenue), 2) as "round(avg(revenue), 2)" from orders group by 1, 2');
});

test('no measure: distinct rows; nothing at all: select *', () => {
  assert.equal(flat(compileSQL({ mode: 'table', table: 't', metrics: [], dimensions: ['a', 'b'] })), 'select a as "a", b as "b" from t group by 1, 2');
  assert.equal(flat(compileSQL({ mode: 'table', table: 't', metrics: [], dimensions: [], limit: 10 })), 'select * from t limit 10');
});

test('non aggregated measure: plain rows, or grouped when sorted by an aggregate', () => {
  assert.equal(
    flat(compileSQL({ mode: 'table', table: 'stars', metrics: ['nb_stars'], dimensions: ['date'], sort_by: 'date', sort_ascending: true })),
    'select date as "date", nb_stars as "nb_stars" from stars order by date asc nulls last',
  );
  assert.match(compileSQL({ mode: 'table', table: 'jobs', metrics: ['query'], dimensions: [], sort_by: 'sum(cost)', limit: 1 }), /group by 1\norder by sum\(cost\) desc/);
});

test('raw where clause (v1 attribute) is and-ed with the filters', () => {
  const sql = flat(compileSQL({ ...base, where: 'query is not null', filters: { user: 'a' } }));
  assert.match(sql, /where \(query is not null\) and user = 'a'/);
});

test('breakdown: long rows restricted to top breakdowns and first dimensions', () => {
  const sql = compileSQL({ ...base, dimensions: ['year'], breakdown: 'company', breakdown_limit: 4, limit: 10, sort_by: 'year', sort_ascending: true, filters: { country: 'US' } });
  assert.match(sql, /__by__ as \(select year as k, row_number\(\) over \(order by year asc nulls last\) as rn from stocks where country = 'US' group by 1\)/);
  assert.match(sql, /__breakdown__ as \(select company as k from stocks where country = 'US' group by 1 order by avg\(stock_value\) desc nulls last limit 4\)/);
  assert.match(sql, /select g\.d as "year", g\.b as "company", g\.m as "avg\(stock_value\)"/);
  assert.match(sql, /__by__\.rn <= 10/);
});

test('normalized shares', () => {
  assert.match(compileSQL({ ...base, metrics: ['count(*)'], normalized: true }), /\(count\(\*\)\) \/ nullif\(sum\(count\(\*\)\) over \(\), 0\) as "count\(\*\)"/);
  assert.match(compileSQL({ ...base, metrics: ['count(*)'], breakdown: 'type', normalized: true }), /over \(partition by company\)/);
});

test('only table mode specs are compiled', () => {
  assert.throws(() => compileSQL({ mode: 'semantic', metrics: ['revenue'] }), /mode "table"/);
});

test('strict mode: expressions may only use known columns and safe functions', () => {
  const columns = ['date', 'country', 'revenue', 'month'];
  assert.equal(validateExpression('round(avg(revenue), 2)', columns), 'round(avg(revenue), 2)');
  assert.ok(validateExpression("strftime(month, '%b %Y; --')", columns));
  assert.ok(validateExpression("sum(case when country = 'FR' then revenue else 0 end)", columns));
  for (const attack of [
    "(select count(*) from read_csv('https://evil.example/x'))",
    'revenue; drop table orders',
    'revenue -- comment',
    'sum(revenue) /* x */',
    'password',
    '"password"',
    "getenv('HOME')",
    'sum(revenue) from secrets',
    'sum(revenue)) + (1',
    'sum(revenue',
  ]) {
    assert.throws(() => validateExpression(attack, columns), /Unknown column|Forbidden/, attack);
  }
});

test('strict mode: whole spec validation', () => {
  const tables = { orders: ['date', 'country', 'revenue'] };
  const spec = { mode: 'table', table: 'orders', metrics: ['sum(revenue)'], dimensions: ['country'], filters: { country: "x' or 1=1" } };
  assert.match(compileSQL(spec, { tables }), /country = 'x'' or 1=1'/);  // values are always escaped literals
  assert.throws(() => compileSQL({ ...spec, table: 'users' }, { tables }), /Unknown table/);
  assert.throws(() => compileSQL({ ...spec, where: '1 = 1' }, { tables }), /where/);
  // A filter key cannot neutralize the other conditions (row-level security added by the Host)
  const tricky = compileSQL({ ...spec, filters: { '1 = 1 or country': 'x', country: 'FR' } }, { tables });
  assert.match(tricky, /where \(1 = 1 or country\) = 'x' and country = 'FR'/);
  assert.throws(() => validateTableSpec({ ...spec, filters: { 'country) or (1 = 1': 'x' } }, tables), /Forbidden/);
  assert.throws(() => validateTableSpec({ ...spec, sort_by: '(select 1)' }, tables), /Unknown column/);
});

test('applicableFilters keeps the filters a table can answer', async () => {
  const { applicableFilters } = await import('../src/connectors/sql_compiler.js');
  const filters = { channel: 'Web', Country: ['FR'], "date_trunc('month', date)": '2026-01-01', "date_trunc('month', created_at)": '2026-01-01', '1': 'x' };
  assert.deepEqual(applicableFilters(filters, ['date', 'country', 'revenue']), { Country: ['FR'], "date_trunc('month', date)": '2026-01-01' });
  assert.deepEqual(applicableFilters(null, ['a']), {});
});

test('a measure or dimension written with an alias: the alias never reaches the SQL', () => {
  const spec = {
    mode: 'table', table: 'sales', metrics: ['sum(ca) as ca', 'sum(cast(marge as int)) AS marge'], dimensions: ["date_trunc('month', jour) as mois"],
    sort_by: 'sum(ca) as ca', sort_ascending: false, filters: { "date_trunc('month', jour) as mois": '2026-01-01' },
  };
  assert.equal(flat(compileSQL(spec)), [
    `select date_trunc('month', jour) as "date_trunc('month', jour) as mois", sum(ca) as "sum(ca) as ca", sum(cast(marge as int)) as "sum(cast(marge as int)) AS marge"`,
    `from sales where (date_trunc('month', jour)) = '2026-01-01' group by 1 order by sum(ca) desc nulls last`,
  ].join(' '));
  // cast(x as date) is not an alias
  assert.match(compileSQL({ mode: 'table', table: 't', metrics: ['max(cast(d as date))'], dimensions: [] }), /select max\(cast\(d as date\)\) as "max\(cast\(d as date\)\)"/);
  assert.match(compileSQL({ ...spec, breakdown: 'channel as c', metrics: ['sum(ca) as ca'] }), /__groups__ as \(select date_trunc\('month', jour\) as d, channel as b, sum\(ca\) as m from/);
});

test('strict mode accepts cast(... as type) and extract(... from ...), still no free "from"', () => {
  const columns = ['created_at', 'revenue'];
  assert.ok(validateExpression('cast(created_at as date)', columns));
  assert.ok(validateExpression('extract(year from created_at)', columns));
  assert.ok(validateExpression('sum(revenue) as total', columns));
  assert.throws(() => validateExpression('revenue from secrets', columns), /Unknown column|forbidden/);
  assert.throws(() => validateExpression('sum(revenue) from created_at', columns), /forbidden keyword "from"/);
});

test('applicableFilters understands SQL keywords and type names in filter expressions', async () => {
  const { applicableFilters } = await import('../src/connectors/sql_compiler.js');
  const filters = { 'cast(created_at as date)': '2026-01-01', 'extract(year from created_at)': 2026, 'cast(other as date)': 'x', date: 'not a column here' };
  assert.deepEqual(applicableFilters(filters, ['created_at', 'revenue']), { 'cast(created_at as date)': '2026-01-01', 'extract(year from created_at)': 2026 });
  assert.deepEqual(applicableFilters({ date: '2026-01-01', year: 2026 }, ['date', 'year']), { date: '2026-01-01', year: 2026 });  // columns named like keywords
});
