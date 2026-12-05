// src/components/series.js turns the rows of an answer into the series of a chart. No browser needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { axisBounds, buildSeries, checkSeriesOptions, roundBeyond, toPercent } from '../src/components/series.js';
import { buildQuerySpec } from '../src/query_spec.js';

const MONTHS = [
  { month: '2026-01-01', revenue: 100, margin_rate: 0.2, revenue_prev: 80 },
  { month: '2026-02-01', revenue: 120, margin_rate: 0.25, revenue_prev: 90 },
];

test('one measure: one series, named by its label or its alias, as before', () => {
  const { labels, labelValues, series } = buildSeries(MONTHS, { metrics: ['revenue'], labelKey: 'month', labels: { revenue: 'Revenue' } });
  assert.deepEqual(labels, ['2026-01-01', '2026-02-01']);
  assert.deepEqual(series, [{ name: 'Revenue', metric: 'revenue', kind: 'main', axis: 0, stack: null, values: [100, 120] }]);
  assert.equal(labelValues.get('2026-01-01'), '2026-01-01');
  // With an alias and no label from the server
  const aliased = buildSeries([{ country: 'France', 'sum(revenue) as Total': 5 }], { metrics: ['sum(revenue) as Total'], labelKey: 'country' });
  assert.equal(aliased.series[0].name, 'Total');
  // The raw value of a label is kept: a click filters on it, not on its text
  const numbers = buildSeries([{ year: 2025, n: 1 }, { year: 2026, n: 2 }], { metrics: ['n'], labelKey: 'year' });
  assert.deepEqual(numbers.labels, ['2025', '2026']);
  assert.equal(numbers.labelValues.get('2026'), 2026);
});

test('a breakdown: one series per value, in the order of the rows, null where a label has no row', () => {
  const rows = [
    { month: 'Jan', channel: 'Web', revenue: 1 },
    { month: 'Jan', channel: 'Store', revenue: 2 },
    { month: 'Feb', channel: 'Store', revenue: 4 },
  ];
  const { labels, series } = buildSeries(rows, { metrics: ['revenue'], breakdown: 'channel', labelKey: 'month', stacked: true });
  assert.deepEqual(labels, ['Jan', 'Feb']);
  assert.deepEqual(series.map((item) => [item.name, item.values, item.stack]), [['Web', [1, null], 'total'], ['Store', [2, 4], 'total']]);
  // The comparison period is not drawn with a breakdown
  const compared = buildSeries(rows.map((row) => ({ ...row, previous: 1 })), { metrics: ['revenue'], breakdown: 'channel', labelKey: 'month', comparison: { column: 'previous', name: 'Before' } });
  assert.deepEqual(compared.series.map((item) => item.name), ['Web', 'Store']);
});

test('one measure with a comparison: the other period is one more series, never stacked', () => {
  const { series } = buildSeries(MONTHS, { metrics: ['revenue'], labelKey: 'month', comparison: { column: 'revenue_prev', name: 'Comparison period' }, stacked: true });
  assert.deepEqual(series.map((item) => [item.name, item.kind, item.stack, item.values]), [
    ['revenue', 'main', 'total', [100, 120]],
    ['Comparison period', 'comparison', null, [80, 90]],
  ]);
  // No comparison column in the rows, or none named: no series
  assert.equal(buildSeries([{ month: 'Jan', revenue: 1 }], { metrics: ['revenue'], labelKey: 'month', comparison: { column: 'revenue_prev', name: 'x' } }).series.length, 1);
  assert.equal(buildSeries(MONTHS, { metrics: ['revenue'], labelKey: 'month', comparison: { column: undefined, name: 'x' } }).series.length, 1);
});

test('several measures: one series each, and no comparison period', () => {
  const { series } = buildSeries(MONTHS, {
    metrics: ['revenue', 'margin_rate'],
    labelKey: 'month',
    labels: { margin_rate: 'Margin rate' },
    comparison: { column: 'revenue_prev', name: 'Comparison period' },
  });
  assert.deepEqual(series.map((item) => [item.name, item.metric, item.values]), [
    ['revenue', 'revenue', [100, 120]],
    ['Margin rate', 'margin_rate', [0.2, 0.25]],
  ]);
});

test('lines and right-axis: named by the measure or by its alias', () => {
  const rows = [{ country: 'France', 'sum(revenue) as revenue': 10, 'avg(rate) as rate': 0.5, 'count(*)': 3 }];
  const { series } = buildSeries(rows, {
    metrics: ['sum(revenue) as revenue', 'avg(rate) as rate', 'count(*)'],
    labelKey: 'country',
    lines: ['rate'],
    rightAxis: ['rate', 'count(*)'],
    stacked: true,
  });
  assert.deepEqual(series.map((item) => [item.name, item.kind, item.axis, item.stack]), [
    ['revenue', 'main', 0, 'total'],
    ['rate', 'line', 1, null],        // a line over the bars is not added to them
    ['count(*)', 'main', 1, 'right'],  // each axis has its own stack
  ]);
});

test('toPercent: the share of each label, with nulls and zeros', () => {
  const series = [
    { name: 'Web', stack: 'total', values: [1, null, 0, 30] },
    { name: 'Store', stack: 'total', values: [3, 5, 0, 10] },
    { name: 'Target', stack: null, values: [9, 9, 9, 9] },
  ];
  const [web, store, target] = toPercent(series);
  assert.deepEqual(web.values, [0.25, null, 0, 0.75]);
  assert.deepEqual(store.values, [0.75, 1, 0, 0.25]);
  assert.deepEqual(web.raw, [1, null, 0, 30]);
  // Outside a stack: untouched
  assert.equal(target, series[2]);
  // Each stack has its own sums
  const [left, right] = toPercent([{ stack: 'total', values: [2] }, { stack: 'right', values: [8] }]);
  assert.deepEqual([left.values, right.values], [[1], [1]]);
});

test('checkSeriesOptions refuses what a chart cannot draw, and says why', () => {
  const measures = ['sum(revenue) as revenue', 'margin_rate'];
  checkSeriesOptions({ measures, lines: ['margin_rate'], rightAxis: ['revenue'], formats: { revenue: 'eur', 'sum(revenue) as revenue': 'eur' }, references: [100] });
  checkSeriesOptions({ measures: ['revenue'], breakdown: 'channel' });
  checkSeriesOptions({ measures: ['revenue'], single: true, tag: 'pie-chart' });
  // Both attributes are named
  assert.throws(() => checkSeriesOptions({ measures, breakdown: 'channel' }), /measures=.*breakdown-by="channel".*keep one of the two/);
  assert.throws(() => checkSeriesOptions({ measures, single: true, tag: 'pie-chart' }), /<pie-chart> shows one measure/);
  assert.throws(() => checkSeriesOptions({ measures, lines: ['margin'] }), /lines: "margin" is not one of the measures of this chart \(revenue, margin_rate\)/);
  assert.throws(() => checkSeriesOptions({ measures, rightAxis: ['orders'] }), /right-axis: "orders"/);
  assert.throws(() => checkSeriesOptions({ measures, formats: { orders: 'int' } }), /formats: "orders"/);
  assert.throws(() => checkSeriesOptions({ measures, references: [100, NaN] }), /reference-line takes numbers/);
});

test('roundBeyond: a round end for an axis that must show a value', () => {
  assert.equal(roundBeyond(100000), 120000);
  assert.equal(roundBeyond(450), 460);
  assert.equal(roundBeyond(0.5), 0.52);
  assert.equal(roundBeyond(-30), -32);
  assert.equal(roundBeyond(0), 0);
});

test('axisBounds: an axis is moved only by a reference line beyond the values and beyond zero', () => {
  // Above the bars: the axis goes up to it
  assert.deepEqual(axisBounds([100000], { min: 7000, max: 33000 }), { min: null, max: 120000 });
  // Between zero and the bars: the axis already shows it, and must keep starting at zero
  assert.deepEqual(axisBounds([2000], { min: 7000, max: 33000 }), { min: null, max: null });
  assert.deepEqual(axisBounds([-5000], { min: -33000, max: -7000 }), { min: null, max: null });
  // Below zero under positive values, and under negative ones
  assert.deepEqual(axisBounds([-30], { min: 7, max: 33 }), { min: -32, max: null });
  assert.deepEqual(axisBounds([-60000], { min: -33000, max: -7000 }), { min: -62000, max: null });
  // Several lines: the lowest and the highest
  assert.deepEqual(axisBounds([-30, 20, 450], { min: 7, max: 33 }), { min: -32, max: 460 });
});

test('a chart with several measures: sort-by on an alias, and the default sort of a ranking', () => {
  const attrs = { table: 'orders', measures: 'sum(revenue) as Revenue, count(*) as Orders', by: 'country', 'sort-by': 'orders desc' };
  const spec = buildQuerySpec(attrs, {}, { multi: true });
  assert.deepEqual(spec.metrics, ['sum(revenue) as Revenue', 'count(*) as Orders']);
  assert.equal(spec.sort_by, 'count(*) as Orders');
  assert.equal(spec.sort_ascending, false);
  // Horizontal bars sort on their first measure (BarChart.default_sort): the biggest first
  const ranking = buildQuerySpec({ measures: 'revenue, margin_rate', by: 'country' }, {}, { multi: true, defaultSort: { sort_by: 'revenue', sort_ascending: false } });
  assert.equal(ranking.sort_by, 'revenue');
  assert.equal(ranking.sort_ascending, false);
});
