import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuerySpec } from '../src/query_spec.js';
import { compileSQL } from '../src/connectors/sql_compiler.js';
import { sanitizeSpec } from '../src/connectors/host-bridge.js';
import { totalsSpec } from '../src/components/table_helpers.js';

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
