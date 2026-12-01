// Standalone connector: `window.dashboard` powered by DuckDB-WASM, running in a Web Worker
// inside the browser. Everything is static: data files are fetched then queried locally.
//
//   <script type="module" src=".../src/connectors/duckdb-wasm.js"></script>
//
// Only `mode: "table"` QuerySpecs are supported (components with a `table` attribute).

import * as duckdb from 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.28.1-dev106.0/+esm';
import { tableFromIPC } from 'https://cdn.jsdelivr.net/npm/@uwdata/flechette@2.8.1/+esm';
import { createDashboard, installDashboard } from '../dashboard.js';
import { compileSQL, validateTableSpec, validateExpression, applicableFilters } from './sql_compiler.js';

export { compileSQL, validateTableSpec, validateExpression };


const IDENTIFIER = /^\w+$/;

function toPlainValue(value) {
  if (value instanceof Date) {
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  return typeof value === 'bigint' ? Number(value) : value;
}

const isFlat = (records) => (
  Array.isArray(records) && records.length > 0 &&
  records.every((record) => record && typeof record === 'object' && Object.values(record).every((value) => value === null || typeof value !== 'object'))
);

function toCSV(records) {
  const columns = [...new Set(records.flatMap((record) => Object.keys(record)))];
  const cell = (value) => (value === null || value === undefined ? '' : `"${String(value).replace(/"/g, '""')}"`);
  return [columns, ...records.map((record) => columns.map((column) => record[column]))].map((row) => row.map(cell).join(',')).join('\n');
}

function timeout(promise, ms, message) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}


class DuckDBEngine {

  constructor() {
    this.sources = new Map();  // name -> { ready: Promise, resolve, loaded, error }
    this.dateColumns = {};
    this.columns = new Map();  // table -> column names (cache)
    this.started = this.start();
    this.started.catch((error) => console.error('DuckDB-WASM failed to start', error));
  }

  async start() {
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
    const workerUrl = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' })
    );
    const worker = new Worker(workerUrl);
    this.db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
    await this.db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    URL.revokeObjectURL(workerUrl);
    this.conn = await this.db.connect();
  }

  // Runs raw SQL and returns plain rows (dates as ISO strings, no BigInt).
  async sql(query) {
    await this.started;
    // FROM https://github.com/uwdata/mosaic/blob/main/packages/core/src/connectors/wasm.js#L6
    const ipc = await new Promise((resolve, reject) => {
      this.conn.useUnsafe(async (bindings, conn) => {
        try {
          resolve(await bindings.runQuery(conn, query));
        }
        catch (error) {
          reject(error);
        }
      });
    });
    const table = tableFromIPC(ipc, { useDate: true, useBigInt: false, useDecimalInt: false, useProxy: false });
    return table.toArray().map((row) => {
      for (const key in row) {
        row[key] = toPlainValue(row[key]);
      }
      return row;
    });
  }

  async columnsOf(table) {
    if (!this.columns.has(table)) {
      const rows = await this.sql(`select name from pragma_table_info('${table}')`);
      this.columns.set(table, rows.map((row) => row.name));
    }
    return this.columns.get(table);
  }

  source(name) {
    if (!this.sources.has(name)) {
      const source = { loaded: false };
      source.ready = new Promise((resolve) => {
        source.resolve = resolve;
      });
      this.sources.set(name, source);
    }
    return this.sources.get(name);
  }

  async whenSource(name, timeoutMs) {
    if (!IDENTIFIER.test(name || '')) {
      throw new Error(`Invalid table name: ${name}`);
    }
    const source = this.source(name);
    await timeout(source.ready, timeoutMs, `Table "${name}" is not available (no <source-table name="${name}"> loaded)`);
    if (source.error) {
      throw source.error;
    }
  }

  // sourceConfig: { name, url | data | sql, columns?, dateColumn?, format?, force? }
  // - url: Parquet, CSV or JSON file     - data: array of records     - sql: a view over other sources
  async registerSource({ name, url, data, sql, columns, dateColumn, format, force = false }) {
    if (!IDENTIFIER.test(name || '')) {
      throw new Error(`Invalid source name: ${name}`);
    }
    const source = this.source(name);
    if ((source.loading || source.loaded) && !force) {
      return source.ready;
    }
    const reload = source.loaded;
    source.loading = true;
    source.error = undefined;
    if (dateColumn) {
      this.dateColumns[name] = dateColumn;
    }
    try {
      await this.started;
      if (sql) {
        await this.createView(name, sql);
      }
      else {
        const from = await this.registerFile(name, { url, data, format });
        await this.sql(`create or replace view ${name} as select ${columns || '*'} from ${from}`);
      }
    }
    catch (error) {
      console.error(`Could not load source "${name}"`, error);
      source.error = error;
    }
    this.columns.clear();
    source.loading = false;
    source.loaded = true;
    source.resolve();
    this.onSourceReady?.({ name, reload });
    return source.ready;
  }

  async registerFile(name, { url, data, format }) {
    format = format || (data ? 'json' : (url.match(/\.(parquet|csv|tsv|json)\b/i) || [])[1] || 'json').toLowerCase();
    if (data && isFlat(data)) {
      // Flat records are loaded as CSV: no need to download the DuckDB JSON extension.
      await this.db.registerFileText(`${name}.csv`, toCSV(data));
      return `read_csv('${name}.csv', auto_detect=true, header=true)`;
    }
    if (format === 'json') {
      // JSON is parsed in the page: APIs returning a single object become a one-row table.
      const records = data || await (await fetch(url, { cache: 'force-cache' })).json();
      await this.db.registerFileText(`${name}.json`, JSON.stringify(Array.isArray(records) ? records : [records]));
      return `read_json('${name}.json', auto_detect=true)`;
    }
    const response = await fetch(url, { cache: 'force-cache' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching ${url}`);
    }
    await this.db.registerFileBuffer(`${name}.${format}`, new Uint8Array(await response.arrayBuffer()));
    return format === 'parquet' ? `parquet_scan('${name}.parquet')` : `read_csv('${name}.${format}', auto_detect=true)`;
  }

  // A view may be declared before the tables it reads: retry each time another source gets ready.
  async createView(name, sql) {
    const self = this.source(name);
    let lastTry = false;
    for (;;) {
      try {
        await this.sql(`create or replace view ${name} as ${sql}`);
        return;
      }
      catch (error) {
        const othersLoading = [...this.sources.values()].some((source) => source !== self && source.loading && !source.waiting);
        if (!othersLoading) {
          if (lastTry) {
            throw error;
          }
          lastTry = true;
          continue;
        }
        self.waiting = true;
        await new Promise((resolve) => {
          this.viewWaiters = [...(this.viewWaiters || []), resolve];
        });
        self.waiting = false;
      }
    }
  }

  async query(spec, { timeoutMs = 30000 } = {}) {
    if (typeof spec === 'string') {
      // Named query = a source or SQL view declared in the page (<source-view name="...">)
      await this.whenSource(spec, timeoutMs);
      return { rows: await this.sql(`select * from ${spec}`), meta: {} };
    }
    if (spec.mode === 'tables') {
      return { rows: await this.sql('show tables'), meta: {} };
    }
    if (spec.mode !== 'table' && spec.mode !== 'describe') {
      throw new Error('The duckdb-wasm connector needs a table="..." attribute (the semantic mode is served by a Host through iframe-bridge.js)');
    }
    await this.whenSource(spec.table, timeoutMs);
    if (spec.mode === 'describe') {
      const rows = await this.sql(`select name as column_name, type as column_type from pragma_table_info('${spec.table}')`);
      return { rows, meta: {} };
    }
    // A filter set from a chart of another table only applies here if this table has the column.
    const filters = applicableFilters(spec.filters, await this.columnsOf(spec.table));
    const sql = compileSQL({ ...spec, filters }, { dateColumns: this.dateColumns });
    try {
      return { rows: await this.sql(sql), meta: { sql } };
    }
    catch (error) {
      console.error('ERROR in QUERY\n' + sql);
      throw error;
    }
  }

}


if (typeof window.dashboard?.query !== 'function') {  // (an element with id="dashboard" also shows up as window.dashboard)
  const engine = new DuckDBEngine();
  const { dashboard, emit } = createDashboard({
    query: (spec, options) => engine.query(spec, options),
    registerSource: (config) => engine.registerSource(config),
    ready: () => document.dispatchEvent(new CustomEvent('dashboard-rendered')),
  });
  engine.onSourceReady = (detail) => {
    (engine.viewWaiters || []).splice(0).forEach((resolve) => resolve());
    emit('sourcesReady', detail);
  };
  // Escape hatch for custom scripts: raw SQL on the local database.
  dashboard.sql = (query) => engine.sql(query);
  installDashboard(dashboard);
}
