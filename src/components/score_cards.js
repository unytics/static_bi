import { ChartElement, escapeHtml, formatValue, titleify } from './base_chart.js';
import { NAMED_FORMATS, formatDelta, readDelta } from '../format.js';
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
    return ':host { display: inline-block; } .sbi-body { min-height: 1.2em; min-width: 2em; }';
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


class ScoreCard extends SimpleValue {

  get css() {
    return `
      .container { text-align: center; }
      p { margin: 0; }
      .title { opacity: .75; }
      .value { font-size: 1.2rem; font-weight: 500; white-space: pre-line; }
      .delta { display: inline-block; margin-top: .2em; padding: .05em .5em; border-radius: 999px; font-size: .8rem; font-weight: 600; }
      .delta.up { color: var(--sbi-success, #15803d); background: color-mix(in srgb, var(--sbi-success, #15803d) 14%, transparent); }
      .delta.down { color: var(--sbi-error, #b91c1c); background: color-mix(in srgb, var(--sbi-error, #b91c1c) 14%, transparent); }
    `;
  }

  async generate_html(result, spec) {
    const metric = spec.metrics[0];
    const title = this.getAttribute('title') || result.meta?.labels?.[metric] || titleify(displayName(metric));
    const value = await this.formatted_value(result, spec);
    // Comparison (compare="yoy"): colored badge with the variation versus the comparison period
    const delta = readDelta(result.rows[0], result.meta, metric);
    const badge = delta === null ? '' : `<p><span class="delta ${delta < 0 ? 'down' : 'up'}">${escapeHtml(formatDelta(delta))}</span></p>`;
    this.contentElement.innerHTML = `
      <div class="container">
        <p class="title">${escapeHtml(title)}</p>
        <p class="value" style="${escapeHtml(this.getAttribute('style_value') || '')}"><code>${escapeHtml(value)}</code></p>
        ${badge}
      </div>
    `;
  }

}

customElements.define('simple-value', SimpleValue);
customElements.define('score-card', ScoreCard);
