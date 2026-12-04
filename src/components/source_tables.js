// Declares data sources to the duckdb-wasm connector, which they install when the page has another one
// (a page reached without reloading, after a page with <source-api>). In a sandboxed iframe the data lives
// on the Host, and these elements are not defined.
import { whenDashboard } from './base_chart.js';
import { useDuckDB } from '../connectors/duckdb-wasm.js';


// <source-table name="stocks" url="stocks.parquet" columns="*, Close as stock_value" date-column="Date">
// Parquet, CSV and JSON urls are supported. Without `url`, set `element.data = [records]` then call `element.load(true)`.
class SourceTable extends HTMLElement {

  connectedCallback() {
    useDuckDB();
    this.name = this.getAttribute('name');
    this.source_url = this.getAttribute('url');
    this.columns = this.getAttribute('columns');
    this.load();
  }

  async load(force_reload = false) {
    if (!this.data && !this.source_url) {
      return false;
    }
    const dashboard = await whenDashboard();
    await dashboard.registerSource({
      name: this.name,
      url: this.data ? undefined : this.source_url,
      data: this.data,
      columns: this.columns,
      dateColumn: this.getAttribute('date-column') || this.getAttribute('date_column') || undefined,
      format: this.getAttribute('format') || undefined,
      force: force_reload,
    });
    this.dispatchEvent(new CustomEvent(`data-loaded:${this.name}`, { bubbles: true, composed: true }));
    this.dispatchEvent(new CustomEvent('data-loaded', { bubbles: true, composed: true }));
    return true;
  }

}


// <source-view name="top_companies">select company, max(stock_value) as top from stocks group by 1</source-view>
// The view can be used as `table="top_companies"` or as a named query: `window.dashboard.query('top_companies')`.
class SourceView extends HTMLElement {

  async connectedCallback() {
    useDuckDB();
    if (this.sql === undefined) {
      this.sql = this.textContent;
      this.textContent = '';
    }
    this.name = this.getAttribute('name');
    const dashboard = await whenDashboard();
    await dashboard.registerSource({
      name: this.name,
      sql: this.sql,
      dateColumn: this.getAttribute('date-column') || this.getAttribute('date_column') || undefined,
    });
    this.dispatchEvent(new CustomEvent(`data-loaded:${this.name}`, { bubbles: true, composed: true }));
  }

}

customElements.define('source-table', SourceTable);
customElements.define('source-view', SourceView);
