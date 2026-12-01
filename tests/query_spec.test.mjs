import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMeasures, parseSort, buildQuerySpec, isAggregate, splitAlias, displayName } from '../src/query_spec.js';

test('parseMeasures ignores commas inside SQL parentheses', () => {
  assert.deepEqual(parseMeasures('sum(ca), round(avg(marge), 2)'), ['sum(ca)', 'round(avg(marge), 2)']);
  assert.deepEqual(parseMeasures('revenue,gross_margin , average_basket'), ['revenue', 'gross_margin', 'average_basket']);
  // Same output as the reference regular expression on its nominal case
  const raw = 'round(avg(marge), 2), sum(volume)';
  assert.deepEqual(parseMeasures(raw), raw.split(/,(?![^()]*\))/).map((s) => s.trim()).filter(Boolean));
});

test('parseMeasures also handles nested calls and quoted commas', () => {
  assert.deepEqual(parseMeasures('round(sum(a) / sum(b), 2), count(*)'), ['round(sum(a) / sum(b), 2)', 'count(*)']);
  assert.deepEqual(parseMeasures("string_agg(name, ', '), max(x)"), ["string_agg(name, ', ')", 'max(x)']);
  assert.deepEqual(parseMeasures(''), []);
  assert.deepEqual(parseMeasures(undefined), []);
});

test('parseSort reads the historical "expression desc" syntax', () => {
  assert.deepEqual(parseSort('sum(cost) desc'), { sort_by: 'sum(cost)', sort_ascending: false });
  assert.deepEqual(parseSort('date ASC'), { sort_by: 'date', sort_ascending: true });
  assert.deepEqual(parseSort('month'), { sort_by: 'month', sort_ascending: null });
  assert.deepEqual(parseSort(''), { sort_by: null, sort_ascending: null });
});

test('isAggregate', () => {
  assert.equal(isAggregate('avg(stock_value)'), true);
  assert.equal(isAggregate('count(distinct id)'), true);
  assert.equal(isAggregate('nb_stars'), false);
  assert.equal(isAggregate("strftime(month, '%Y')"), false);
});

test('table attribute -> mode "table"', () => {
  const spec = buildQuerySpec(
    { table: 'stocks', measure: 'avg(stock_value)', by: 'company', breakdown_by: 'sector', order_by: 'avg(stock_value) desc', limit: '20' },
    { filters: { country: ['US', 'FR'], company: 'AMZN' }, dateRange: ['2026-01-01', '2026-11-30'] },
  );
  assert.deepEqual(spec, {
    mode: 'table',
    table: 'stocks',
    metrics: ['avg(stock_value)'],
    dimensions: ['company'],
    breakdown: 'sector',
    attributes: [],
    filters: { country: ['US', 'FR'] },  // the chart's own dimension is not applied to itself
    date_range: ['2026-01-01', '2026-11-30'],
    sort_by: 'avg(stock_value)',
    sort_ascending: false,
    limit: 20,
    breakdown_limit: 6,
  });
});

test('charts keep a single measure, tables accept several', () => {
  const attrs = { table: 't', measures: 'sum(a), round(avg(b), 2)', by: 'x' };
  assert.deepEqual(buildQuerySpec(attrs, {}, { multi: true }).metrics, ['sum(a)', 'round(avg(b), 2)']);
  assert.deepEqual(buildQuerySpec({ table: 't', measure: 'round(avg(b), 2)' }).metrics, ['round(avg(b), 2)']);
  assert.deepEqual(buildQuerySpec({ table: 't', value: 'max(nb_stars)' }).metrics, ['max(nb_stars)']);  // v1 <score-card value="...">
});

test('no table attribute -> mode "semantic", aligned with the Python signature', () => {
  const spec = buildQuerySpec(
    { measure: 'revenue', by: 'region', 'breakdown-by': 'channel', compare: 'yoy', 'sort-by': 'revenue', limit: '5' },
    { filters: { brand: 'Vision Plus', region: 'Bretagne' }, dateRange: ['2026-01-01', '2026-11-30'] },
  );
  assert.deepEqual(spec, {
    mode: 'semantic',
    metrics: ['revenue'],
    dimensions: ['region', 'channel'],
    attributes: null,
    date_granularity: null,
    date_range: ['2026-01-01', '2026-11-30'],
    filters: { brand: 'Vision Plus' },
    period_comparison_method: 'yoy',
    sort_by: 'revenue',
    sort_ascending: false,
    limit: 5,
  });
});

test('semantic score card: null dimensions / filters, only documented attributes reach the spec', () => {
  const spec = buildQuerySpec({ measure: 'revenue', is_admin: 'true', user_scope: 'all' }, {});
  assert.equal(spec.dimensions, null);
  assert.equal(spec.attributes, null);
  assert.equal(spec.filters, null);
  assert.equal(spec.date_range, null);
  assert.equal('is_admin' in spec, false);
  assert.equal('user_scope' in spec, false);
  assert.equal('params' in spec, false);
});

test('semantic data table: attributes and several measures', () => {
  const spec = buildQuerySpec(
    { by: 'store_code', attributes: 'city,brand', measures: 'revenue,gross_margin,average_basket', 'sort-by': 'city' },
    {}, { multi: true },
  );
  assert.deepEqual(spec.dimensions, ['store_code']);
  assert.deepEqual(spec.attributes, ['city', 'brand']);
  assert.deepEqual(spec.metrics, ['revenue', 'gross_margin', 'average_basket']);
  assert.equal(spec.sort_ascending, true);  // sorting on a non-metric column goes A -> Z
});

test('granularity / compare: explicit value, or global option when the attribute is empty', () => {
  const options = { date_granularity: 'week', period_comparison_method: 'mom' };
  assert.equal(buildQuerySpec({ measure: 'm', granularity: 'month' }, { options }).date_granularity, 'month');
  assert.equal(buildQuerySpec({ measure: 'm', granularity: '' }, { options }).date_granularity, 'week');
  assert.equal(buildQuerySpec({ measure: 'm', granularity: '' }, {}).date_granularity, 'month');
  assert.equal(buildQuerySpec({ measure: 'm' }, { options }).date_granularity, null);
  assert.equal(buildQuerySpec({ measure: 'm', compare: '' }, { options }).period_comparison_method, 'mom');
  assert.equal(buildQuerySpec({ measure: 'm' }, { options }).period_comparison_method, null);
});

test('sort-asc attribute and default sort', () => {
  assert.equal(buildQuerySpec({ measure: 'm', by: 'd', 'sort-by': 'm', 'sort-asc': '' }).sort_ascending, true);
  const byDefault = buildQuerySpec({ table: 't', measure: 'sum(x)', by: 'month' }, {}, { defaultSort: { sort_by: 'month', sort_ascending: true } });
  assert.equal(byDefault.sort_by, 'month');
  assert.equal(byDefault.sort_ascending, true);
});

test('splitAlias only reads a trailing, top-level alias', () => {
  assert.deepEqual(splitAlias('sum(ca) as ca'), { expression: 'sum(ca)', alias: 'ca' });
  assert.deepEqual(splitAlias('sum(ca) AS "Chiffre d\'affaires"'), { expression: 'sum(ca)', alias: "Chiffre d'affaires" });
  assert.deepEqual(splitAlias('cast(d as date)'), { expression: 'cast(d as date)', alias: null });
  assert.deepEqual(splitAlias('max(cast(d as date)) as last_day'), { expression: 'max(cast(d as date))', alias: 'last_day' });
  assert.deepEqual(splitAlias('revenue'), { expression: 'revenue', alias: null });
  assert.equal(displayName('sum(ca) as ca'), 'ca');
  assert.equal(displayName('sum(ca)'), 'sum(ca)');
});

test('order_by may name the alias of a measure or dimension', () => {
  const attrs = { table: 'orders', by: "date_trunc('month', date) as Month", measures: 'sum(revenue) as Total, count(*)' };
  const byMeasure = buildQuerySpec({ ...attrs, order_by: 'total desc' }, {}, { multi: true });
  assert.equal(byMeasure.sort_by, 'sum(revenue) as Total');
  assert.equal(byMeasure.sort_ascending, false);
  const byDefault = buildQuerySpec({ ...attrs, order_by: 'Total' }, {}, { multi: true });
  assert.equal(byDefault.sort_ascending, false);  // a measure: biggest first
  const byDimension = buildQuerySpec({ ...attrs, order_by: 'Month' }, {}, { multi: true });
  assert.equal(byDimension.sort_by, "date_trunc('month', date) as Month");
  assert.equal(byDimension.sort_ascending, true);
  assert.equal(buildQuerySpec({ ...attrs, order_by: 'count(*) desc' }, {}, { multi: true }).sort_by, 'count(*)');
});

test('param-* attributes travel in spec.params, in both modes', () => {
  const semantic = buildQuerySpec({ measure: 'revenue', 'param-scope': 'like_for_like', 'param-with-tax': '', 'param-draft': 'false', 'param-': 'ignored' }, {});
  assert.deepEqual(semantic.params, { scope: 'like_for_like', with_tax: true, draft: false });
  const table = buildQuerySpec({ table: 'orders', measure: 'sum(revenue)', by: 'country', 'param-currency': 'EUR' }, {});
  assert.deepEqual(table.params, { currency: 'EUR' });
  assert.equal('params' in buildQuerySpec({ measure: 'revenue' }, {}), false);
});
