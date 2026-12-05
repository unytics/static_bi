import { ChartElement, escapeHtml, formatValue, t } from './base_chart.js';
import { parseFormats } from '../format.js';
import { displayName } from '../query_spec.js';
import { totalsSpec } from './table_helpers.js';


// <data-table by="store_code" attributes="city, brand" measures="revenue, gross_margin" formats="revenue:eur">
// - columns are always displayed in the declared order: dimensions, attributes, measures
// - click on a column header to sort, click on a row to filter the other components
//   (Ctrl / Cmd + click to select several rows)
// - totals: a total row, computed by the engine with a second query
class DataTable extends ChartElement {

  get multi_measures() {
    return true;
  }

  get css() {
    return `
      .bic-content { overflow: auto; max-height: ${this.getAttribute('max-height') || 'none'}; }
      table { width: 100%; border-collapse: collapse; font-size: .9em; }
      th, td { border-bottom: 1px solid var(--bic-border, #ddd); padding: .45em .6em; text-align: left; overflow-wrap: anywhere; vertical-align: top; }
      th { position: sticky; top: 0; background: var(--bic-bg, #fff); cursor: pointer; user-select: none; white-space: nowrap; }
      th:hover { color: var(--bic-primary, #00bdd6); }
      td.number, th.number { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      tbody tr[data-value] { cursor: pointer; }
      tbody tr:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
      tbody tr.selected { background: color-mix(in srgb, var(--bic-primary, #00bdd6) 22%, transparent); }
      /* (a line drawn as a shadow: the border of a sticky cell does not follow it when borders are collapsed) */
      tfoot td { position: sticky; bottom: 0; background: var(--bic-bg, #fff); font-weight: 600; border-bottom: 0; box-shadow: inset 0 1px 0 var(--bic-border, #ddd); }
    `;
  }

  init_html() {
    super.init_html();
    this.contentElement.addEventListener('click', (event) => {
      const header = event.target.closest('th');
      const row = event.target.closest('tbody tr');
      if (header) {
        // Same column again: reverse the order
        const ascending = this.sort?.sort_by === header.dataset.column ? !this.sort.sort_ascending : false;
        this.sort = { sort_by: header.dataset.column, sort_ascending: ascending };
        this.render();
      }
      else if (row && this.by && this.row_values?.[row.dataset.index] !== undefined) {
        const value = this.row_values[row.dataset.index];
        this.dashboard.filters.toggle(this.by, value, { multi: event.ctrlKey || event.metaKey });
      }
    });
  }

  build_spec() {
    return { ...super.build_spec(), ...(this.sort || {}) };
  }

  // A flag is on when the attribute is there, unless it says "false"
  get has_totals() {
    return this.hasAttribute('totals') && this.getAttribute('totals') !== 'false';
  }

  // The rows, and with `totals` the total row: two queries sent together (one request with <source-api>).
  // The second has its own key: a connector drops the previous query of a key when a new one arrives, so
  // with the key of the component the two would cancel each other.
  async get_data(spec) {
    const rows = this.dashboard.query(spec, { key: this.uid });
    const totals_spec = this.has_totals ? totalsSpec(spec) : null;
    if (!totals_spec) {
      return rows;
    }
    // A total that fails does not hide the rows: the table is drawn without its total row
    const totals = this.dashboard.query(totals_spec, { key: `${this.uid}:totals` }).catch(() => null);
    const [result, total] = await Promise.all([rows, totals]);
    return { ...result, totals: total?.rows?.[0] ? total : undefined };
  }

  on_attributes_change(names) {
    // A new order given by the page replaces the one chosen by clicking a column
    if (names.some((name) => /sort|order/.test(name))) {
      this.sort = undefined;
    }
    // The total row is not part of the query of the rows: without this, `render` would draw the last answer again
    if (names.includes('totals')) {
      this.last_result = undefined;
    }
    super.on_attributes_change(names);
  }

  generate_html({ rows, meta = {}, totals }, spec) {
    const declared = [...(spec.dimensions || []), ...(spec.attributes || []), ...(spec.metrics || [])];
    const names = declared.length ? declared : Object.keys(rows[0]);
    const formats = { ...(meta.formats || {}), ...parseFormats(this.getAttribute('formats')) };
    const columns = names.map((name) => ({
      name,
      label: meta.labels?.[name] || displayName(name),
      format: formats[name] ?? formats[displayName(name)],
      number: rows.some((row) => typeof row[name] === 'number'),
    }));
    const by = this.by;
    const selection = [].concat(by ? (this.dashboard.filters.get(by) ?? []) : []).map(String);
    this.row_values = rows.map((row) => (by ? row[by] : undefined));

    const cell = (row, column) => `<td class="${column.number ? 'number' : ''}">${escapeHtml(formatValue(row[column.name], column.format))}</td>`;
    const arrow = (column) => (spec.sort_by !== column.name ? '' : spec.sort_ascending ? ' ▲' : ' ▼');
    const header = columns.map((column) => `
      <th class="${column.number ? 'number' : ''}" data-column="${escapeHtml(column.name)}">${escapeHtml(column.label)}${arrow(column)}</th>
    `).join('');
    const body = rows.map((row, index) => `
      <tr data-index="${index}" ${by ? 'data-value' : ''} class="${by && selection.includes(String(row[by])) ? 'selected' : ''}">
        ${columns.map((column) => cell(row, column)).join('')}
      </tr>
    `).join('');
    this.contentElement.innerHTML = `<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody>${this.total_row(totals, columns, spec)}</table>`;
  }

  // The total row: "Total" in the first column, nothing under the other dimensions and attributes
  total_row(totals, columns, spec) {
    if (!totals) {
      return '';
    }
    const metrics = spec.metrics || [];
    const cells = columns.map((column, index) => (
      index === 0 ? `<td>${escapeHtml(t('Total', 'Total'))}</td>` :
      metrics.includes(column.name) ? `<td class="${column.number ? 'number' : ''}">${escapeHtml(formatValue(totals.rows[0][column.name], column.format))}</td>` :
      '<td></td>'
    ));
    return `<tfoot><tr>${cells.join('')}</tr></tfoot>`;
  }

}


// <table-description-chart table="stocks">: columns and types of a table
class TableDescriptionChart extends DataTable {

  build_spec() {
    return { mode: 'describe', table: this.getAttribute('table') };
  }

}


// <tables-list-chart>: every table known by the connector
class TablesListChart extends DataTable {

  build_spec() {
    return { mode: 'tables' };
  }

  on_change(change) {
    if (change.type === 'sourcesReady') {
      this.render({ force: true });
    }
  }

}


customElements.define('data-table', DataTable);
customElements.define('table-chart', class extends DataTable {});  // historical name
customElements.define('table-description-chart', TableDescriptionChart);
customElements.define('tables-list-chart', TablesListChart);
