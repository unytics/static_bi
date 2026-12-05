import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuerySpec } from '../src/query_spec.js';
import { compileSQL } from '../src/connectors/sql_compiler.js';
import { sanitizeSpec } from '../src/connectors/host-bridge.js';
import { barOf, columnScale, foldText, pageOf, pickColumns, searchRows, shareOf, totalsSpec } from '../src/components/table_helpers.js';

const state = { filters: { country: 'France', channel: ['Web'] }, dateRange: ['2026-01-01', '2026-11-30'] };

test('totalsSpec: the same query without dimensions, attributes, order and limit', () => {
  const spec = buildQuerySpec(
    { table: 'orders', by: 'country, category', attributes: 'channel', measures: 'sum(revenue) as Revenue, sum(margin) / sum(revenue) as Rate', 'sort-by': 'Revenue desc', limit: '20', 'date-column': 'date' },
    state, { multi: true });
  const totals = totalsSpec(spec);
  assert.deepEqual(totals, {
    mode: 'table',
    table: 'orders',
    metrics: ['sum(revenue) as Revenue', 'sum(margin) / sum(revenue) as Rate'],
    dimensions: [],
    breakdown: null,
    attributes: [],
    filters: { channel: ['Web'] },  // the filter on its own dimension is left out, as for the rows
    date_range: ['2026-01-01', '2026-11-30'],
    sort_by: null,
    sort_ascending: false,
    limit: null,
    date_column: 'date',
  });
  assert.equal(spec.limit, 20);  // the query of the rows is not changed
  // One row: the rate of the whole, computed by the engine
  assert.equal(compileSQL(totals), [
    'select sum(revenue) as "sum(revenue) as Revenue", sum(margin) / sum(revenue) as "sum(margin) / sum(revenue) as Rate"',
    'from orders',
    "where channel in ('Web') and cast(date as date) between date '2026-01-01' and date '2026-11-30'",
  ].join('\n'));
});

test('totalsSpec: named measures keep the comparison and the parameters', () => {
  const spec = buildQuerySpec(
    { by: 'store', attributes: 'city', measures: 'revenue, margin_rate', 'sort-by': 'revenue', limit: '500', compare: 'yoy', 'param-scope': 'like_for_like' },
    state, { multi: true });
  const totals = totalsSpec(spec);
  assert.deepEqual(totals, {
    mode: 'semantic',
    metrics: ['revenue', 'margin_rate'],
    dimensions: null,
    attributes: null,
    date_granularity: null,
    date_range: ['2026-01-01', '2026-11-30'],
    filters: { country: 'France', channel: ['Web'] },
    period_comparison_method: 'yoy',
    sort_by: null,
    sort_ascending: false,
    limit: null,
    params: { scope: 'like_for_like' },
  });
  // A sandboxed dashboard: the Host accepts it as it is
  assert.deepEqual(sanitizeSpec(totals, { sanitizeParams: (params) => params }), totals);
});

test('totalsSpec: a table mode total passes the checks of the Host', () => {
  const spec = buildQuerySpec({ table: 'orders', by: 'country', measures: 'sum(revenue), count(*)', limit: '5' }, {}, { multi: true });
  const totals = totalsSpec(spec);
  assert.deepEqual(sanitizeSpec(totals), totals);
});

test('totalsSpec: nothing to ask for', () => {
  assert.equal(totalsSpec({ mode: 'describe', table: 'orders' }), null);
  assert.equal(totalsSpec({ mode: 'tables' }), null);
  assert.equal(totalsSpec(undefined), null);
  // No measure: the values of a dimension
  assert.equal(totalsSpec(buildQuerySpec({ table: 'orders', by: 'country' }, {}, { multi: true })), null);
  // No dimension: the table is already one row
  assert.equal(totalsSpec(buildQuerySpec({ table: 'orders', measures: 'sum(revenue)' }, {}, { multi: true })), null);
  assert.equal(totalsSpec(buildQuerySpec({ measures: 'revenue' }, {}, { multi: true })), null);
  // Measures that are not aggregates: the rows of the table as they are, which have no total
  assert.equal(totalsSpec(buildQuerySpec({ table: 'orders', by: 'date', measures: 'revenue' }, {}, { multi: true })), null);
});

test('totalsSpec: a table of periods gets one total, not one per period', () => {
  const spec = buildQuerySpec({ by: 'store', measures: 'revenue', granularity: 'month' }, {}, { multi: true });
  assert.equal(spec.date_granularity, 'month');
  assert.equal(totalsSpec(spec).date_granularity, null);
});

const STORES = [
  { store: 'Orléans Centre', city: 'Orléans', revenue: 1200 },
  { store: 'Lyon Part-Dieu', city: 'Lyon', revenue: 3400.5 },
  { store: 'ÎLE DE RÉ', city: 'La Flotte', revenue: null },
];
const display = (row, column) => (column === 'revenue' ? (row.revenue === null ? '—' : `€${row.revenue.toLocaleString('en-US')}`) : String(row[column]));

test('searchRows: the text of every cell as displayed, whatever the case and the accents', () => {
  const search = (text) => searchRows(STORES, ['store', 'city', 'revenue'], text, display).map((row) => row.city);
  assert.equal(foldText('ÎLE DE RÉ'), 'ile de re');
  assert.deepEqual(search('orleans'), ['Orléans']);
  assert.deepEqual(search('ORLÉANS'), ['Orléans']);
  assert.deepEqual(search('île'), ['La Flotte']);
  assert.deepEqual(search('part-dieu'), ['Lyon']);
  // A number is searched as it is written in the table, not as the value behind it
  assert.deepEqual(search('€1,200'), ['Orléans']);
  assert.deepEqual(search('1200'), []);
  // Several words: all of them, in any cell
  assert.deepEqual(search('lyon 3,400'), ['Lyon']);
  assert.deepEqual(search('lyon orleans'), []);
  assert.deepEqual(search('nothing'), []);
});

test('searchRows: no text, every row, in the same order', () => {
  for (const text of ['', '   ', undefined, null]) {
    assert.equal(searchRows(STORES, ['store'], text, display), STORES);
  }
  // Only the columns given are searched
  assert.deepEqual(searchRows(STORES, ['store'], 'flotte', display), []);
});

test('searchRows: with a cache, the text of a row is read once, and the rows found are the same', () => {
  let read = 0;
  const counted = (row, column) => { read += 1; return display(row, column); };
  const cache = new Map();
  const columns = ['store', 'city', 'revenue'];
  for (const text of ['o', 'or', 'orleans', 'lyon 3,400', 'île', 'nothing', '€1,200']) {
    assert.deepEqual(searchRows(STORES, columns, text, counted, cache), searchRows(STORES, columns, text, display), text);
  }
  assert.equal(read, STORES.length * columns.length);
  // A word is not found across two cells
  assert.deepEqual(searchRows([{ store: 'ab', city: 'cd' }], ['store', 'city'], 'bc', (row, column) => row[column], new Map()), []);
  assert.deepEqual(searchRows([{ store: 'ab', city: 'cd' }], ['store', 'city'], 'bc', (row, column) => row[column]), []);
});

test('pageOf: the rows of a page and what the pager says', () => {
  const rows = Array.from({ length: 143 }, (_, index) => index + 1);
  const first = pageOf(rows, 0, 20);
  assert.deepEqual(first.rows, rows.slice(0, 20));
  assert.deepEqual({ ...first, rows: null }, { rows: null, page: 0, pages: 8, from: 1, to: 20, total: 143 });
  const last = pageOf(rows, 7, 20);
  assert.deepEqual(last.rows, [141, 142, 143]);
  assert.deepEqual([last.from, last.to], [141, 143]);
  // A full last page
  assert.deepEqual(pageOf(rows.slice(0, 40), 1, 20).rows, rows.slice(20, 40));
  assert.equal(pageOf(rows.slice(0, 40), 1, 20).pages, 2);
});

test('pageOf: a page that does not exist becomes the nearest one', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(pageOf(rows, 9, 2), { rows: ['e'], page: 2, pages: 3, from: 5, to: 5, total: 5 });
  assert.equal(pageOf(rows, -1, 2).page, 0);
  assert.equal(pageOf(rows, undefined, 2).page, 0);
  assert.equal(pageOf(rows, NaN, 2).page, 0);
  // The search found nothing: one empty page
  assert.deepEqual(pageOf([], 3, 2), { rows: [], page: 0, pages: 1, from: 0, to: 0, total: 0 });
});

test('pageOf: without a size, every row on one page', () => {
  const rows = ['a', 'b', 'c'];
  for (const size of [0, undefined, NaN, -5]) {
    const page = pageOf(rows, 4, size);
    assert.equal(page.rows, rows);
    assert.deepEqual({ ...page, rows: null }, { rows: null, page: 0, pages: 1, from: 1, to: 3, total: 3 });
  }
});

test('pickColumns: measures by name or by alias', () => {
  const columns = ['country', 'sum(revenue) as Revenue', 'round(avg(revenue), 2)', 'margin_rate'];
  assert.deepEqual(pickColumns('Revenue', columns), ['sum(revenue) as Revenue']);
  assert.deepEqual(pickColumns('revenue, margin_rate', columns), ['sum(revenue) as Revenue', 'margin_rate']);
  assert.deepEqual(pickColumns('sum(revenue) as Revenue', columns), ['sum(revenue) as Revenue']);
  // A comma inside parentheses does not split
  assert.deepEqual(pickColumns('round(avg(revenue), 2)', columns), ['round(avg(revenue), 2)']);
  assert.deepEqual(pickColumns('unknown', columns), []);
  assert.deepEqual(pickColumns(null, columns), []);
  assert.deepEqual(pickColumns('', columns), []);
});

test('columnScale: the numbers of the rows given, and nothing else', () => {
  const rows = [{ v: 10 }, { v: -40 }, { v: null }, { v: 'n/a' }, { v: 25 }, { v: NaN }, {}];
  assert.deepEqual(columnScale(rows, 'v'), { min: -40, max: 25, maxAbs: 40 });
  assert.deepEqual(columnScale([{ v: 3 }], 'v'), { min: 3, max: 3, maxAbs: 3 });
  assert.equal(columnScale(rows, 'other'), null);
  assert.equal(columnScale([], 'v'), null);
  // A long table: more rows than a function call takes arguments
  const many = Array.from({ length: 300000 }, (_, index) => ({ v: index - 1000 }));
  assert.deepEqual(columnScale(many, 'v'), { min: -1000, max: 298999, maxAbs: 298999 });
});

test('barOf: the value over the largest absolute value of the column', () => {
  const scale = columnScale([{ v: 200 }, { v: 50 }, { v: 0 }], 'v');
  assert.deepEqual(barOf(200, scale), { from: 0, to: 100, centered: false });
  assert.deepEqual(barOf(50, scale), { from: 0, to: 25, centered: false });
  assert.deepEqual(barOf(0, scale), { from: 0, to: 0, centered: false });
  assert.deepEqual(barOf(null, scale), { from: 0, to: 0, centered: false });
  assert.deepEqual(barOf(1, columnScale([{ v: 3 }], 'v')), { from: 0, to: 33.33, centered: false });
  // Only zeros: no bar, and no division by zero
  assert.deepEqual(barOf(0, columnScale([{ v: 0 }], 'v')), { from: 0, to: 0, centered: false });
});

test('barOf: with negative values, bars start from a center line and negative ones go left', () => {
  const scale = columnScale([{ v: 10 }, { v: -40 }, { v: 20 }], 'v');
  assert.deepEqual(barOf(-40, scale), { from: 0, to: 50, centered: true });
  assert.deepEqual(barOf(20, scale), { from: 50, to: 75, centered: true });
  assert.deepEqual(barOf(-10, scale), { from: 37.5, to: 50, centered: true });
  assert.deepEqual(barOf(null, scale), { from: 50, to: 50, centered: true });
});

test('shareOf: from the smallest value of the column (0) to the largest (1)', () => {
  const scale = columnScale([{ v: 0.2 }, { v: 0.6 }, { v: 0.4 }], 'v');
  assert.equal(shareOf(0.2, scale), 0);
  assert.equal(shareOf(0.6, scale), 1);
  assert.ok(Math.abs(shareOf(0.4, scale) - 0.5) < 1e-9);
  assert.equal(shareOf(null, scale), 0);
  // One value only: nothing to compare it with
  assert.equal(shareOf(3, columnScale([{ v: 3 }], 'v')), 0);
});
