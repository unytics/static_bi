import { ChartElement, escapeHtml, formatValue } from './base_chart.js';
import { parseFormats } from '../format.js';
import { displayName } from '../query_spec.js';


// <data-table by="store_code" attributes="city, brand" measures="revenue, gross_margin" formats="revenue:eur">
// - columns are always displayed in the declared order: dimensions, attributes, measures
// - click on a column header to sort, click on a row to filter the other components
//   (Ctrl / Cmd + click to select several rows)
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

  on_attributes_change(names) {
    // A new order given by the page replaces the one chosen by clicking a column
    if (names.some((name) => /sort|order/.test(name))) {
      this.sort = undefined;
    }
    super.on_attributes_change(names);
  }

  generate_html({ rows, meta = {} }, spec) {
    const declared = [...(spec.dimensions || []), ...(spec.attributes || []), ...(spec.metrics || [])];
    const columns = declared.length ? declared : Object.keys(rows[0]);
    const formats = { ...(meta.formats || {}), ...parseFormats(this.getAttribute('formats')) };
    const is_number = Object.fromEntries(columns.map((column) => [column, rows.some((row) => typeof row[column] === 'number')]));
    const by = this.by;
    const selection = [].concat(by ? (this.dashboard.filters.get(by) ?? []) : []).map(String);
    this.row_values = rows.map((row) => (by ? row[by] : undefined));

    const arrow = (column) => (spec.sort_by !== column ? '' : spec.sort_ascending ? ' ▲' : ' ▼');
    const header = columns.map((column) => `
      <th class="${is_number[column] ? 'number' : ''}" data-column="${escapeHtml(column)}">${escapeHtml(meta.labels?.[column] || displayName(column))}${arrow(column)}</th>
    `).join('');
    const body = rows.map((row, index) => `
      <tr data-index="${index}" ${by ? 'data-value' : ''} class="${by && selection.includes(String(row[by])) ? 'selected' : ''}">
        ${columns.map((column) => `<td class="${is_number[column] ? 'number' : ''}">${escapeHtml(formatValue(row[column], formats[column] ?? formats[displayName(column)]))}</td>`).join('')}
      </tr>
    `).join('');
    this.contentElement.innerHTML = `<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>`;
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
