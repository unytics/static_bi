import * as echarts from 'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js';
import { ChartElement, followDashboard, t } from './base_chart.js';
import { DEFAULT_PALETTE } from '../dashboard.js';
import { formatValue, parseFormats } from '../format.js';
import { displayName, splitList } from '../query_spec.js';
import { buildSeries, checkSeriesOptions, roundBeyond, toPercent } from './series.js';


// ---------------------------------------------------------------------------
// ECharts theme "app": follows `window.dashboard.theme` (light / dark + palette) and the
// DaisyUI CSS variables of the page when present. Custom charts can use it too:
//
//   const chart = window.echarts.init(element, 'app');
// ---------------------------------------------------------------------------

// Resolves a CSS variable to a plain `rgba(...)` string ECharts can manipulate
// (DaisyUI colors are written in oklch).
let colorContext;  // one canvas for every conversion

function cssColor(variable, fallback) {
  const probe = document.createElement('span');
  probe.style.cssText = `display: none; color: var(${variable}, ${fallback})`;
  document.documentElement.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  colorContext = colorContext || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const context = colorContext;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
}

let registeredTheme;

// Called by the module and by every chart on a theme change: the work is done once per theme.
export function registerAppTheme(theme = {}) {
  const signature = JSON.stringify([theme, document.documentElement.dataset.theme]);
  if (signature === registeredTheme) {
    return;
  }
  registeredTheme = signature;
  const dark = theme.mode === 'dark';
  const text = cssColor('--bic-fg', dark ? '#e5e7eb' : '#1f2937');
  const muted = echarts.color.modifyAlpha(text, 0.65);
  const line = cssColor('--bic-border', dark ? '#374151' : '#e5e7eb');
  const background = cssColor('--bic-bg', dark ? '#1d232a' : '#ffffff');
  const axis = {
    axisLine: { lineStyle: { color: line } },
    axisTick: { lineStyle: { color: line } },
    axisLabel: { color: muted },
    splitLine: { lineStyle: { color: line } },
    nameTextStyle: { color: muted },
  };
  echarts.registerTheme('app', {
    color: theme.palette?.length ? theme.palette : DEFAULT_PALETTE,
    backgroundColor: 'transparent',
    textStyle: { color: text },
    title: { textStyle: { color: text }, subtextStyle: { color: muted } },
    legend: { textStyle: { color: text }, pageTextStyle: { color: muted }, pageIconColor: muted, itemGap: 10 },
    // Sizes kept from ECharts 5, so that charts look the same in ECharts 6
    line: { symbolSize: 4 },
    pie: { labelLine: { length2: 15 } },
    tooltip: { backgroundColor: background, borderColor: line, textStyle: { color: text } },
    categoryAxis: { ...axis, splitLine: { show: false } },
    valueAxis: axis,
    timeAxis: axis,
    logAxis: axis,
    radar: { axisName: { color: muted }, splitLine: { lineStyle: { color: line } }, axisLine: { lineStyle: { color: line } }, splitArea: { show: false } },
    toolbox: { iconStyle: { borderColor: muted } },
  });
}

registerAppTheme();
window.echarts = window.echarts || echarts;
let unsubscribeTheme;
followDashboard((dashboard) => {
  registerAppTheme(dashboard.theme);
  unsubscribeTheme?.();
  unsubscribeTheme = dashboard.subscribe((change) => change.type === 'theme' && registerAppTheme(dashboard.theme));
});


const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const SELECT_ICON = 'path://M432.45,595.444c0,2.177-4.661,6.82-11.305,6.82c-6.475,0-11.306-4.567-11.306-6.82s4.852-6.812,11.306-6.812C427.841,588.632,432.452,593.191,432.45,595.444L432.45,595.444z M421.155,589.876c-3.009,0-5.448,2.495-5.448,5.572s2.439,5.572,5.448,5.572c3.01,0,5.449-2.495,5.449-5.572C426.604,592.371,424.165,589.876,421.155,589.876L421.155,589.876z M421.146,591.891c-1.916,0-3.47,1.589-3.47,3.549c0,1.959,1.554,3.548,3.47,3.548s3.469-1.589,3.469-3.548C424.614,593.479,423.062,591.891,421.146,591.891L421.146,591.891zM421.146,591.891';


class Chart extends ChartElement {

  get chart_type() {
    return this.getAttribute('type') || 'bar';
  }

  get is_horizontal() {
    return this.hasAttribute('horizontal') && this.getAttribute('horizontal') !== 'false';
  }

  // Filled series: <area-chart>
  get is_area() {
    return false;
  }

  // Several measures (`measures="a, b"`), one series each. A pie shows one.
  get multi_measures() {
    return !['pie', 'doughnut'].includes(this.chart_type);
  }

  get default_sort() {
    // Without explicit sort: follow the dimension (time, categories A -> Z)
    return { sort_by: this.attr('by') || null, sort_ascending: true };
  }

  get css() {
    return `.bic-content { width: 100%; height: ${this.getAttribute('height') || '400px'}; }`;
  }

  connectedCallback() {
    super.connectedCallback();
    this.resize_observer = this.resize_observer || new ResizeObserver(() => this.chart?.resize());
    this.resize_observer.observe(this.contentElement);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.resize_observer?.disconnect();
    this.chart?.dispose();
    this.chart = undefined;
  }

  // Label of the element under the mouse: `name` on a category axis, one item of `value` on a time axis
  label_of(params) {
    return String(Array.isArray(params.value) ? params.value[this.label_index] : params.name);
  }

  // (Re)creates the ECharts instance, with the current "app" theme.
  mount_chart() {
    this.chart?.dispose();
    this.chart = echarts.init(this.contentElement, 'app');
    this.chart.on('click', (params) => {
      const dimension = this.by;
      const value = this.label_values?.get(this.label_of(params));
      if (dimension && value !== undefined) {
        const event = params.event?.event || {};
        // Ctrl / Cmd + click adds the value to the selection
        this.dashboard.filters.toggle(dimension, value, { multi: Boolean(event.ctrlKey || event.metaKey) });
      }
    });
    this.chart.getZr().on('click', (event) => {
      // Click on the background: reset the selection made on this chart
      if (!event.target && this.by && this.dashboard.filters.get(this.by) !== undefined) {
        this.dashboard.filters.set(this.by, null);
      }
    });
  }

  on_theme_change() {
    registerAppTheme(this.dashboard.theme);
    if (this.chart && this.last_result && this.state === 'ready') {
      this.mount_chart();
      this.generate_html(this.last_result, this.build_spec());
    }
  }

  // What the chart draws beyond its query: read from the attributes in one place, checked before the query
  // leaves (`build_spec`) and used by the drawing (`generate_html`).
  get series_options() {
    return {
      // (measures of `lines` are drawn over bars: on another chart every series is already a line)
      lines: this.chart_type === 'bar' ? splitList(this.getAttribute('lines')) : [],
      right_axis: splitList(this.getAttribute('right-axis')),
      formats: parseFormats(this.getAttribute('formats')),
      stacked: this.hasAttribute('stacked'),
      percent: this.getAttribute('stacked') === 'percent',
      references: splitList(this.getAttribute('reference-line')).map(Number),
      reference_labels: splitList(this.getAttribute('reference-label')),
    };
  }

  // What the chart cannot draw is an error shown in the component, before any query.
  build_spec() {
    const spec = super.build_spec();
    if (!this.multi_measures) {
      checkSeriesOptions({ measures: splitList(this.getAttribute('measures')), single: true, tag: this.localName });
      return spec;
    }
    const { lines, right_axis, formats, references } = this.series_options;
    checkSeriesOptions({
      measures: spec.metrics,
      breakdown: this.attr('breakdown-by', 'breakdown_by'),
      lines,
      rightAxis: right_axis,
      formats,
      references,
    });
    return spec;
  }

  generate_html({ rows, meta = {} }, spec) {
    if (!this.chart) {
      this.mount_chart();
    }
    const metrics = spec.metrics;
    const metric = metrics[0];
    const by = this.by;
    const breakdown = this.attr('breakdown-by', 'breakdown_by');
    // Semantic time series (granularity="month") have no `by`: the Host names the time column.
    const has_by = Boolean(by);
    const label_key = has_by ? by : (meta.time_col || Object.keys(rows[0]).find((key) => !metrics.includes(key) && key !== breakdown));
    const options = this.series_options;
    // The format of a measure: its own (`formats`), else the one of the chart, else the one the server gives
    const shared_format = this.getAttribute('format');
    const format_of = (name) => options.formats[name] ?? options.formats[displayName(name)] ?? (shared_format || meta.formats?.[name] || (spec.normalized ? 'pct' : undefined));
    const format = format_of(metric);
    const palette = this.dashboard.theme.palette;

    // Long rows (label, breakdown, value) -> one series per measure, or per breakdown value
    const built = buildSeries(rows, {
      metrics,
      breakdown,
      labelKey: label_key,
      labels: meta.labels,
      comparison: { column: meta.comparisons?.[metric], name: t('Période de comparaison', 'Comparison period') },
      lines: options.lines,
      rightAxis: options.right_axis,
      stacked: options.stacked,
    });
    this.label_values = built.labelValues;
    const labels = built.labels;
    const is_time = labels.length > 0 && labels.every((label) => ISO_DATE.test(label));
    const selection = [].concat(has_by ? (this.dashboard.filters.get(by) ?? []) : []).map(String);
    const horizontal = this.is_horizontal;
    // On a time axis a point is [time, value]; with horizontal bars time is the Y axis: [value, time]
    this.label_index = horizontal ? 1 : 0;
    const is_selected = (params) => selection.includes(this.label_of(params));
    const multiple_series = built.series.length > 1;

    if (['pie', 'doughnut'].includes(this.chart_type)) {
      const values = built.series[0].values;
      this.chart.setOption({
        tooltip: { trigger: 'item', valueFormatter: (value) => formatValue(value, format) },
        legend: { type: 'scroll', top: 0 },
        animationDuration: 250,
        series: [{
          type: 'pie',
          radius: this.chart_type === 'doughnut' ? ['45%', '70%'] : '70%',
          center: ['50%', '55%'],
          data: labels.map((label, k) => ({
            name: label,
            value: values[k],
            itemStyle: { opacity: selection.length && !selection.includes(label) ? 0.3 : 1, color: palette[k % palette.length] },
          })),
        }],
      }, true);
      return;
    }

    // `stacked="percent"`: computed here, for each label. (the `normalized` field of a query divides by the
    // total of the whole answer)
    const drawn = options.percent ? toPercent(built.series) : built.series;
    // Two value axes only when each has a series: one with nothing on it would have no scale
    const has_right_axis = drawn.some((item) => item.axis === 1) && drawn.some((item) => item.axis === 0);
    const axis_of = (item) => (has_right_axis ? item.axis : 0);
    const value_of = (value) => (Array.isArray(value) ? value[1 - this.label_index] : value);
    const series = drawn.map((item, k) => {
      const color = palette[k % palette.length];
      const is_reference = item.kind === 'comparison';  // comparison period
      const type = item.kind === 'line' ? 'line' : this.chart_type;
      const item_format = format_of(item.metric);
      return {
        name: item.name,
        type,
        [horizontal ? 'xAxisIndex' : 'yAxisIndex']: axis_of(item),
        symbol: 'circle',
        showSymbol: labels.length <= 60 || selection.length > 0,
        connectNulls: false,
        stack: item.stack || undefined,
        lineStyle: { color, type: is_reference ? 'dashed' : 'solid' },
        // Areas that are not stacked overlap: light enough to see the ones behind
        areaStyle: this.is_area && !is_reference ? { color, opacity: item.stack ? 0.6 : 0.2 } : undefined,
        itemStyle: {
          color: selection.length ? (params) => (is_selected(params) ? color : echarts.color.modifyAlpha(color, 0.25)) : color,
          opacity: is_reference && type === 'bar' ? 0.45 : 1,
        },
        tooltip: {
          // A share is shown with the value it comes from
          valueFormatter: (value, index) => (item.raw
            ? `${formatValue(value_of(value), 'pct')} (${formatValue(item.raw[index], item_format)})`
            : formatValue(value_of(value), item_format)),
        },
        data: item.values.map((value, index) => {
          const label = labels[index];
          return !is_time ? value : horizontal ? [value, label] : [label, value];
        }),
      };
    });

    // One value axis, or two with `right-axis`. Each takes the format of its first measure.
    const references = options.references;
    const first_on = (index) => drawn.find((item) => axis_of(item) === index);
    const is_percent = (index) => drawn.some((item) => item.raw && axis_of(item) === index);
    const format_of_axis = (index) => (is_percent(index) ? 'pct' : format_of(first_on(index)?.metric));
    const value_axis = (index) => {
      // A reference line beyond the values would be out of the chart: the axis goes as far as it
      const beyond = index === 0 && references.length > 0 && !is_percent(index);
      return {
        type: 'value',
        name: index === 1 || multiple_series || this.hasAttribute('hide-axis-names') ? undefined : (meta.labels?.[metric] || displayName(metric)),
        axisLabel: { formatter: (value) => formatValue(value, format_of_axis(index), { compact: true }) },
        min: is_percent(index) ? 0 : beyond ? (extent) => (Math.min(...references) < extent.min ? roundBeyond(Math.min(...references)) : null) : undefined,
        max: is_percent(index) ? 1 : beyond ? (extent) => (Math.max(...references) > extent.max ? roundBeyond(Math.max(...references)) : null) : undefined,
        // The grid lines of the first axis are enough: two sets would not fall on the same values
        ...(index === 1 ? { position: horizontal ? 'top' : 'right', alignTicks: true, splitLine: { show: false } } : {}),
      };
    };
    const value_axes = (change) => (has_right_axis ? [change(value_axis(0)), change(value_axis(1))] : change(value_axis(0)));
    if (references.length) {
      // Drawn with the first series of the first axis, in the color of the text: it belongs to no series
      const text = cssColor('--bic-fg', this.dashboard.theme.mode === 'dark' ? '#e5e7eb' : '#1f2937');
      series[drawn.indexOf(first_on(0))].markLine = {
        silent: true,
        symbol: 'none',
        animation: false,
        lineStyle: { color: text, type: 'dashed', width: 1.5, opacity: 0.75 },
        // Above a vertical line, where a horizontal chart is empty; along it when the second axis is there
        label: { color: text, position: !horizontal || has_right_axis ? 'insideEndTop' : 'start' },
        data: references.map((value, k) => {
          const label = options.reference_labels[k] || formatValue(value, format_of_axis(0), { compact: true });
          return { [horizontal ? 'xAxis' : 'yAxis']: value, label: { formatter: () => label } };
        }),
      };
    }
    const label_axis = {
      type: is_time ? 'time' : 'category',
      data: is_time ? undefined : labels,
      name: this.hasAttribute('hide-axis-names') ? undefined : displayName(label_key),
      nameLocation: 'middle',
      nameGap: 28,
    };
    const select_tool = this.getAttribute('select_tool');
    // The measures of a label are read together: the tooltip lists them all
    const several_measures = metrics.length > 1 && !breakdown;
    this.chart.setOption({
      useUTC: true,
      animationDuration: 250,
      tooltip: {
        trigger: this.chart_type === 'line' || is_time || several_measures ? 'axis' : 'item',
        axisPointer: several_measures && this.chart_type === 'bar' && !is_time ? { type: 'shadow' } : undefined,
      },
      legend: multiple_series ? { type: 'scroll', top: 0 } : { show: false },
      grid: { containLabel: true, left: 12, right: 24, top: multiple_series ? 40 : 30, bottom: horizontal ? 12 : 34 },
      xAxis: horizontal ? value_axes((axis) => ({ ...axis, name: undefined })) : label_axis,
      yAxis: horizontal ? { ...label_axis, name: undefined, inverse: true } : value_axes((axis) => ({ ...axis, nameTextStyle: { align: 'left' } })),
      series,
      toolbox: select_tool ? {
        feature: {
          myTool1: {
            show: true,
            title: 'Select',
            icon: SELECT_ICON,
            onclick: () => {
              this.dispatchEvent(new CustomEvent('custom-select', { detail: select_tool, bubbles: true, composed: true }));
            },
          },
        },
      } : undefined,
    }, true);
  }

}


class LineChart extends Chart {

  get chart_type() {
    return 'line';
  }

}

// A line chart whose series are filled.
class AreaChart extends LineChart {

  get is_area() {
    return true;
  }

}

class BarChart extends Chart {

  get chart_type() {
    return 'bar';
  }

  get default_sort() {
    // Horizontal bars are rankings: biggest values first (with several measures, of the first one)
    const measure = this.hasAttribute('measures') ? splitList(this.getAttribute('measures'))[0] : this.attr('measure');
    return this.is_horizontal ? { sort_by: measure, sort_ascending: false } : super.default_sort;
  }

}

class DoughnutChart extends Chart {

  get chart_type() {
    return 'doughnut';
  }

}

class PieChart extends Chart {

  get chart_type() {
    return 'pie';
  }

  get default_sort() {
    return { sort_by: this.attr('measure'), sort_ascending: false };
  }

}


customElements.define('generic-chart', Chart);
customElements.define('line-chart', LineChart);
customElements.define('area-chart', AreaChart);
customElements.define('bar-chart', BarChart);
customElements.define('doughnut-chart', DoughnutChart);
customElements.define('pie-chart', PieChart);

export { echarts, Chart };
