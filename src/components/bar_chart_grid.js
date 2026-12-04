import { ChartElement, escapeHtml } from './base_chart.js';
import { splitList } from '../query_spec.js';
import './echarts.js';

// <bar-chart-grid table="release_notes" measure="count(*)" by="release_note_type, product_name" time_by="month" limit="15" horizontal>
// One small bar chart per dimension (and one line chart per `time_by` column), all cross-filtering each other.
// Without `by` (table mode only), every text column of the table gets its chart.
class BarChartGrid extends ChartElement {

  constructor() {
    super();
    // "Select" tool of a chart: break every other chart down by the dimension of that chart
    this.addEventListener('custom-select', (event) => {
      this.breakdown_by = this.breakdown_by === event.detail ? undefined : event.detail;
      this.shadowRoot.querySelectorAll('bar-chart, line-chart').forEach((chart) => {
        const breakdown = chart.getAttribute('by') !== this.breakdown_by ? this.breakdown_by : undefined;
        chart.toggleAttribute('breakdown-by', Boolean(breakdown));
        if (breakdown) {
          chart.setAttribute('breakdown-by', breakdown);
        }
        chart.toggleAttribute('stacked', Boolean(breakdown) && chart.localName === 'bar-chart');
        // (each chart follows its attributes: no render to call)
      });
    });
  }

  get rerender_when_filter_changes() {
    return false;
  }

  // The charts of the grid come from its attributes (`by`, `measure`...), not from its query: build them again
  on_attributes_change() {
    this.render({ force: true });
  }

  get css() {
    return `
      .container {
        display: grid;
        grid-gap: .4rem;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
        margin: 1em 0;
      }
      line-chart, bar-chart {
        border: .05rem solid color-mix(in srgb, currentColor 8%, transparent);
        padding: .8rem;
        transition: border 0.25s, box-shadow 0.25s;
        min-width: 0;
      }
      line-chart:hover, bar-chart:hover {
        border-color: #0000;
        box-shadow: 0 0.2rem 0.5rem #0000001a, 0 0 0.05rem #00000040;
      }
    `;
  }

  build_spec() {
    return { mode: 'describe', table: this.getAttribute('table') };
  }

  // The data of the grid is its list of dimensions
  async get_data(spec) {
    const by = splitList(this.attr('by'));
    if (by.length || !this.is_table_mode) {
      return { rows: by.map((dimension) => ({ dimension })) };
    }
    const { rows } = await this.dashboard.query(spec);
    return { rows: rows.filter((row) => row.column_type === 'VARCHAR').map((row) => ({ dimension: row.column_name })) };
  }

  is_empty() {
    return false;
  }

  generate_html({ rows }) {
    // Attributes forwarded as-is to every chart of the grid
    const forwarded = [...this.attributes].map((attribute) => attribute.name)
      .filter((name) => ['table', 'measure', 'where', 'date-column', 'compare', 'format'].includes(name) || name.startsWith('param-'))
      .map((name) => `${name}="${escapeHtml(this.getAttribute(name))}"`)
      .join(' ');
    // Table mode: one line chart per time column. Semantic mode: time is not a dimension of the
    // dictionary but a granularity of the query (time_by="date" means a daily series).
    const line_charts = splitList(this.attr('time_by', 'time-by')).map((by) => (this.is_table_mode
      ? `<line-chart ${forwarded} by="${escapeHtml(by === 'month' ? "date_trunc('month', date)" : by)}"></line-chart>`
      : `<line-chart ${forwarded} granularity="${escapeHtml(by === 'date' ? 'day' : by)}"></line-chart>`
    )).join('');
    const order_by = this.attr('sort-by', 'order_by');
    const bar_charts = rows.map(({ dimension }) => `
      <bar-chart
        ${forwarded}
        by="${escapeHtml(dimension)}"
        ${order_by ? `order_by="${escapeHtml(order_by)}"` : ''}
        ${this.hasAttribute('limit') ? `limit="${escapeHtml(this.getAttribute('limit'))}"` : ''}
        ${this.hasAttribute('horizontal') && this.getAttribute('horizontal') !== 'false' ? 'horizontal' : ''}
        ${this.is_table_mode ? 'normalized' : ''}
        select_tool="${escapeHtml(dimension)}">
      </bar-chart>
    `).join('');
    this.contentElement.innerHTML = `
      ${line_charts ? `<div class="container">${line_charts}</div>` : ''}
      ${bar_charts ? `<div class="container">${bar_charts}</div>` : ''}
    `;
  }

}

customElements.define('bar-chart-grid', BarChartGrid);
