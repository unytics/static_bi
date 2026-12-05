import { ChartElement, escapeHtml, formatValue, t, titleify } from './base_chart.js';
import { sparklinePoints } from './sparkline.js';
import { NAMED_FORMATS, formatDelta, readDelta } from '../format.js';
import { previousRange } from '../periods.js';
import { displayName } from '../query_spec.js';

// Formats: eur | pct | int | dec, or a spreadsheet pattern such as '#,##0' / '$#,##0.0,"k"'
// https://customformats.com/
async function format(value, pattern) {
  if (!pattern || NAMED_FORMATS.includes(pattern) || typeof value !== 'number') {
    return formatValue(value, pattern);
  }
  const { default: ssf } = await import('https://cdn.jsdelivr.net/npm/ssf@0.11.2/+esm');
  return ssf.format(pattern, value);
}


class SimpleValue extends ChartElement {

  get show_title() {
    return false;
  }

  get css() {
    return ':host { display: inline-block; } .bic-body { min-height: 1.2em; min-width: 2em; }';
  }

  // A value is a single row: the first one when the query returns several rows.
  build_spec() {
    const spec = super.build_spec();
    return spec.mode === 'table' ? { ...spec, limit: 1 } : spec;
  }

  async formatted_value({ rows, meta = {} }, spec) {
    const metric = spec.metrics[0];
    return format(rows[0][metric], this.getAttribute('format') || meta.formats?.[metric]);
  }

  async generate_html(result, spec) {
    this.contentElement.textContent = await this.formatted_value(result, spec);
  }

}


// `compare` alone (or `compare="auto"`) follows the option of the page, as `choice()` does in buildQuerySpec.
// `value` is undefined when the attribute is absent.
const follow = (value, option) => (value === undefined ? null : value === '' || value === 'auto' ? (option ?? null) : value);

const SPARKLINE_WIDTH = 120;
const SPARKLINE_HEIGHT = 28;


class ScoreCard extends SimpleValue {

  get css() {
    return `
      .container { text-align: center; }
      p { margin: 0; }
      .title { opacity: .75; }
      .value { font-size: 1.2rem; font-weight: 500; white-space: pre-line; }
      .delta { display: inline-block; margin-top: .2em; padding: .05em .5em; border-radius: 999px; font-size: .8rem; font-weight: 600; }
      .delta.good { color: var(--bic-success, #15803d); background: color-mix(in srgb, var(--bic-success, #15803d) 14%, transparent); }
      .delta.bad { color: var(--bic-error, #b91c1c); background: color-mix(in srgb, var(--bic-error, #b91c1c) 14%, transparent); }
      .delta.neutral { background: color-mix(in srgb, currentColor 10%, transparent); }
      .delta-label, .target-text { font-size: .8rem; opacity: .75; }
      .sparkline { display: block; margin: .4em auto 0; max-width: 100%; overflow: visible; }
      .sparkline polyline { fill: none; stroke: var(--bic-primary, #00bdd6); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
      .target { margin: .5em auto 0; max-width: 12em; }
      .target-bar { height: 4px; border-radius: 2px; overflow: hidden; background: color-mix(in srgb, currentColor 12%, transparent); }
      .target-fill { height: 100%; border-radius: 2px; background: var(--bic-primary, #00bdd6); }
      .target.reached .target-fill { background: var(--bic-success, #15803d); }
      .target-text { margin-top: .25em; }
    `;
  }

  // The queries a card sends besides the one of its value:
  // - previous: with `table` and `compare`, the same query on the period of comparison. (With named
  //   measures the engine computes the comparison itself: `period_comparison_method` of the main query.)
  // - trend: the measure over time, for the sparkline.
  extra_specs(spec) {
    const options = this.dashboard.filters.getOptions();
    const extras = {};
    if (spec.mode === 'table') {
      const method = follow(this.attr('compare'), options.period_comparison_method);
      // Without a selected period there is nothing to compare with
      const range = method && spec.date_range ? previousRange(spec.date_range, method) : null;
      if (range) {
        extras.previous = { ...spec, date_range: range };
      }
      const by = (this.attr('sparkline-by') || '').trim();
      if (by) {
        extras.trend = { ...spec, dimensions: [by], sort_by: by, sort_ascending: true, limit: null };
      }
    }
    else {
      const granularity = follow(this.attr('sparkline'), options.date_granularity ?? 'month');
      if (granularity) {
        extras.trend = { ...spec, dimensions: null, date_granularity: granularity, period_comparison_method: null, sort_by: null, limit: null };
      }
    }
    return extras;
  }

  // Up to three queries, sent together: with <source-api> they leave in one request.
  // Each has its own key: a connector drops the previous query of a key when a new one arrives, so three
  // queries with the key of the component would cancel each other.
  async get_data(spec) {
    const extras = this.extra_specs(spec);
    this.extras_json = JSON.stringify(extras);
    // A failed comparison or sparkline must not hide the value: the card is drawn without that part
    const optional = (name) => (extras[name] ? this.dashboard.query(extras[name], { key: `${this.uid}:${name}` }).catch(() => null) : null);
    const [result, previous, trend] = await Promise.all([super.get_data(spec), optional('previous'), optional('trend')]);
    return { ...result, previous, trend };
  }

  // `render` asks again when the query of the value changed. The comparison and the sparkline may change
  // alone (the option of the page they follow, their attribute): the last answer is then forgotten.
  forget_stale_extras() {
    if (!this.dashboard || !this.last_result) {
      return;
    }
    try {
      if (JSON.stringify(this.extra_specs(this.build_spec())) !== this.extras_json) {
        this.last_spec_json = undefined;
      }
    }
    catch {
      // an invalid query: `render` reports it
    }
  }

  on_change(change) {
    if (change.type === 'options') {
      this.forget_stale_extras();
    }
    super.on_change(change);
  }

  on_attributes_change(names) {
    this.forget_stale_extras();
    super.on_attributes_change(names);
  }

  // The variation against the period of comparison, as a ratio, or null.
  read_delta(result, metric) {
    if (!result.previous) {
      return readDelta(result.rows[0], result.meta, metric);
    }
    // The same SQL for both periods (duckdb-wasm gives it): no date column is known for this table,
    // the period did not apply and the variation would always be 0.
    if (result.meta?.sql && result.meta.sql === result.previous.meta?.sql) {
      return null;
    }
    return readDelta({ [metric]: result.rows[0][metric], previous: result.previous.rows?.[0]?.[metric] }, { comparisons: { [metric]: 'previous' } }, metric);
  }

  badge_html(delta) {
    if (delta === null) {
      return '';
    }
    // good="down": a cost or a churn rate, where a decrease is the good news. good="none": no judgement.
    const good = this.getAttribute('good');
    const tone = good === 'none' ? 'neutral' : (good === 'down' ? delta <= 0 : delta >= 0) ? 'good' : 'bad';
    const label = this.getAttribute('compare-label');
    return `<p><span class="delta ${delta < 0 ? 'down' : 'up'} ${tone}">${escapeHtml(formatDelta(delta))}</span>${label ? ` <span class="delta-label">${escapeHtml(label)}</span>` : ''}</p>`;
  }

  // An inline SVG: a card stays light, without ECharts.
  async sparkline_html(result, spec, pattern) {
    const rows = result.trend?.rows;
    if (!rows) {
      return '';
    }
    const metric = spec.metrics[0];
    const values = rows.map((row) => (typeof row[metric] === 'number' && Number.isFinite(row[metric]) ? row[metric] : null));
    const lines = sparklinePoints(values, SPARKLINE_WIDTH, SPARKLINE_HEIGHT);
    if (!lines.length) {
      return '';
    }
    // First and last values, with their period: for screen readers and the tooltip
    const time = spec.mode === 'table' ? (this.attr('sparkline-by') || '').trim() : result.trend.meta?.time_col;
    const describe = async (index) => {
      // (a period that is a number, such as a year, is written as it is: 2026, not 2,026)
      const at = time ? rows[index][time] : null;
      const period = typeof at === 'number' ? String(at) : formatValue(at).replace(/T00:00:00(\.000)?Z?$/, '');
      return `${period === '—' ? '' : `${period}: `}${await format(values[index], pattern)}`;
    };
    const title = escapeHtml(`${await describe(values.findIndex((value) => value !== null))} → ${await describe(values.findLastIndex((value) => value !== null))}`);
    return `
      <svg class="sparkline" viewBox="0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}" width="${SPARKLINE_WIDTH}" height="${SPARKLINE_HEIGHT}" role="img" aria-label="${title}">
        <title>${title}</title>
        ${lines.map((points) => `<polyline points="${points}"></polyline>`).join('')}
      </svg>
    `;
  }

  // target="1200000": a thin progress bar and "82% of target". The bar is full and green from 100 %.
  target_html(value) {
    // A number as a whole: "1,200,000" or "1.2M" draws nothing, rather than the progress to 1
    const raw = (this.getAttribute('target') || '').trim();
    const target = raw ? Number(raw) : NaN;
    if (!Number.isFinite(target) || target <= 0 || typeof value !== 'number' || !Number.isFinite(value)) {
      return '';
    }
    const percent = Math.round((value / target) * 100);
    const filled = Math.max(0, Math.min(100, percent));
    const share = formatValue(percent / 100, 'pct');
    const label = this.getAttribute('target-label');
    const text = label ? t(`${share} de ${label}`, `${share} of ${label}`) : t(`${share} de l'objectif`, `${share} of target`);
    return `
      <div class="target${value >= target ? ' reached' : ''}">
        <div class="target-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${filled}" aria-label="${escapeHtml(text)}">
          <div class="target-fill" style="width: ${value >= target ? 100 : Math.min(filled, 99)}%"></div>
        </div>
        <p class="target-text">${escapeHtml(text)}</p>
      </div>
    `;
  }

  async generate_html(result, spec) {
    const metric = spec.metrics[0];
    const title = this.getAttribute('title') || result.meta?.labels?.[metric] || titleify(displayName(metric));
    const value = await this.formatted_value(result, spec);
    // Comparison (compare="yoy"): colored badge with the variation versus the comparison period
    const badge = this.badge_html(this.read_delta(result, metric));
    const sparkline = await this.sparkline_html(result, spec, this.getAttribute('format') || result.meta?.formats?.[metric]);
    this.contentElement.innerHTML = `
      <div class="container">
        <p class="title">${escapeHtml(title)}</p>
        <p class="value" style="${escapeHtml(this.getAttribute('style_value') || '')}"><code>${escapeHtml(value)}</code></p>
        ${badge}
        ${sparkline}
        ${this.target_html(result.rows[0][metric])}
      </div>
    `;
  }

}

customElements.define('simple-value', SimpleValue);
customElements.define('score-card', ScoreCard);
