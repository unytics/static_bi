// From the rows of an answer to the series of a chart: one per measure, or one per value of `breakdown-by`.
// Pure functions, no DOM and no ECharts: this file runs in the browser and in Node (tests).
// `src/components/echarts.js` turns the result into ECharts series.

import { displayName } from '../query_spec.js';


// A measure is named in `lines`, `right-axis` and `formats` by its whole text or by its alias:
// "margin" finds "sum(margin) / sum(revenue) as margin".
export const namesMeasure = (name, metric) => name === metric || name === displayName(metric);

const listed = (names, metric) => names.some((name) => namesMeasure(name, metric));


// Refuses, with a message for the author of the dashboard, what a chart cannot draw.
// - measures: the measures of the chart
// - breakdown: its `breakdown-by`
// - lines, rightAxis: lists of measures; formats: { measure: format }; references: the values of `reference-line`
// - single: the tag takes one measure only (pies), `tag` names it in the message
export function checkSeriesOptions({ measures = [], breakdown, lines = [], rightAxis = [], formats = {}, references = [], single = false, tag = 'chart' }) {
  if (single && measures.length > 1) {
    throw new Error(`<${tag}> shows one measure: write measure="${measures[0]}" instead of measures="${measures.join(', ')}".`);
  }
  if (measures.length > 1 && breakdown) {
    throw new Error(`measures="${measures.join(', ')}" and breakdown-by="${breakdown}" cannot be used together: keep one of the two (several measures, or one measure and breakdown-by).`);
  }
  const named = { lines, 'right-axis': rightAxis, formats: Object.keys(formats) };
  for (const [attribute, names] of Object.entries(named)) {
    const unknown = names.find((name) => !measures.some((metric) => namesMeasure(name, metric)));
    if (unknown !== undefined) {
      throw new Error(`${attribute}: "${unknown}" is not one of the measures of this chart (${measures.map(displayName).join(', ')}).`);
    }
  }
  const invalid = references.find((value) => !Number.isFinite(value));
  if (invalid !== undefined) {
    throw new Error('reference-line takes numbers: reference-line="100000", or reference-line="80000, 100000".');
  }
}


// Long rows -> { labels, labelValues, series }.
// - metrics: the measures of the query; with `breakdown`, only the first is drawn
// - breakdown: the column whose values make the series, when there is one
// - labelKey: the column of the labels (the dimension, or the time column)
// - labels: { measure: displayed name } (`meta.labels`)
// - comparison: { column, name }, the comparison period of the first measure, drawn as one more series.
//   Ignored with a breakdown or several measures: the legend would be unreadable.
// - lines: measures drawn as lines whatever the chart; rightAxis: measures on the second value axis
// - stacked: the series are added up (never the lines over bars, never the comparison period)
//
// A series: { name, metric, kind, axis, stack, values }
// - kind: 'main' (drawn as the chart is), 'line' (a measure of `lines`) or 'comparison'
// - axis: 0, or 1 for the second value axis
// - stack: the name of its stack, or null. Each axis has its own: values of two scales are not added up.
// - values: one per label, null where the rows have none
// `labelValues` gives back the raw value of a label (a click filters on it).
export function buildSeries(rows, { metrics, breakdown, labelKey, labels = {}, comparison, lines = [], rightAxis = [], stacked = false }) {
  const several = metrics.length > 1;
  const drawn = breakdown ? metrics.slice(0, 1) : metrics;
  const compared = !breakdown && !several && comparison?.column ? comparison : undefined;
  const labelValues = new Map();
  const collected = new Map();  // name -> { series, values: label -> value }, in the order the rows give them
  const add = (name, label, value, description) => {
    if (!collected.has(name)) {
      collected.set(name, { ...description, name, values: new Map() });
    }
    collected.get(name).values.set(label, value);
  };
  const describe = (metric) => {
    const axis = listed(rightAxis, metric) ? 1 : 0;
    const kind = listed(lines, metric) ? 'line' : 'main';
    return { metric, kind, axis, stack: stacked && kind === 'main' ? (axis ? 'right' : 'total') : null };
  };
  const descriptions = new Map(drawn.map((metric) => [metric, describe(metric)]));

  for (const row of rows) {
    const label = String(row[labelKey]);
    labelValues.set(label, row[labelKey]);
    for (const metric of drawn) {
      add(breakdown ? String(row[breakdown]) : (labels[metric] || displayName(metric)), label, row[metric], descriptions.get(metric));
    }
    if (compared && row[compared.column] !== undefined) {
      add(compared.name, label, row[compared.column], { metric: drawn[0], kind: 'comparison', axis: descriptions.get(drawn[0]).axis, stack: null });
    }
  }
  const allLabels = [...labelValues.keys()];
  const series = [...collected.values()].map((item) => ({ ...item, values: allLabels.map((label) => item.values.get(label) ?? null) }));
  return { labels: allLabels, labelValues, series };
}


// `stacked="percent"`: in each stack, the values of a label become their share of the sum of that label.
// The series outside a stack (lines over bars, comparison period) are left as they are.
// A stacked series keeps its values in `raw`, for the tooltip. No value stays no value; a label whose
// sum is zero gets zeros.
export function toPercent(series) {
  const sums = new Map();  // stack -> one sum per label
  for (const item of series.filter((one) => one.stack)) {
    const sum = sums.get(item.stack) || item.values.map(() => 0);
    item.values.forEach((value, index) => { sum[index] += Number(value) || 0; });
    sums.set(item.stack, sum);
  }
  return series.map((item) => (!item.stack ? item : {
    ...item,
    raw: item.values,
    values: item.values.map((value, index) => (value === null || value === undefined ? null : sums.get(item.stack)[index] ? Number(value) / sums.get(item.stack)[index] : 0)),
  }));
}


// The end of a value axis that must show `value` (a reference line above the bars): a round number a
// little beyond it. 100000 -> 120000, 450 -> 460, -30 -> -32.
export function roundBeyond(value) {
  if (!value) {
    return 0;
  }
  const size = Math.abs(value);
  const step = 10 ** Math.floor(Math.log10(size)) / 5;
  const rounded = Math.ceil((size * 1.02) / step) * step;
  return Math.sign(value) * Number(rounded.toPrecision(12));
}


// The ends of a value axis that must show reference lines: { min, max }, each null when the axis
// already goes that far. `extent` is { min, max } of the values drawn. A value axis always shows zero,
// so only a line beyond both the values and zero moves an end: a target of 2000 under bars of 8000 and
// more changes nothing (the axis starts at zero, below the line).
export function axisBounds(references, extent) {
  const lowest = Math.min(...references);
  const highest = Math.max(...references);
  return {
    min: lowest < Math.min(extent.min, 0) ? roundBeyond(lowest) : null,
    max: highest > Math.max(extent.max, 0) ? roundBeyond(highest) : null,
  };
}
