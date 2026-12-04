// Declares data sources to the duckdb-wasm connector, which they install when the page has another one
// (a page reached without reloading, after a page with <source-api>). In a sandboxed iframe the data lives
// on the Host, and these elements are not defined.
import { whenDashboard, watchAttributes } from './base_chart.js';
import { useDuckDB } from '../connectors/duckdb-wasm.js';


// <source-table name="stocks" url="stocks.parquet" columns="*, Close as stock_value" date-column="Date">
// Parquet, CSV and JSON urls are supported. Without `url`, set `element.data = [records]` then call `element.load(true)`.
// Changing an attribute (another `url`, other `columns`) loads the table again and refreshes its components.
class SourceTable extends HTMLElement {

  connectedCallback() {
    useDuckDB();
    this.read_attributes();
    this.load();
    this.stop_watching?.();
    this.stop_watching = watchAttributes(this, () => {
      this.read_attributes();
      this.load(true);
    });
  }

  disconnectedCallback() {
    this.stop_watching?.();
  }

  read_attributes() {
    this.name = this.getAttribute('name');
    this.source_url = this.getAttribute('url');
    this.columns = this.getAttribute('columns');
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
    this.stop_watching?.();
    this.stop_watching = watchAttributes(this, () => this.register(true));
    await this.register();
  }

  disconnectedCallback() {
    this.stop_watching?.();
  }

  async register(force = false) {
    this.name = this.getAttribute('name');
    const dashboard = await whenDashboard();
    await dashboard.registerSource({
      name: this.name,
      sql: this.sql,
      dateColumn: this.getAttribute('date-column') || this.getAttribute('date_column') || undefined,
      force,
    });
    this.dispatchEvent(new CustomEvent(`data-loaded:${this.name}`, { bubbles: true, composed: true }));
  }

}

customElements.define('source-table', SourceTable);
customElements.define('source-view', SourceView);
