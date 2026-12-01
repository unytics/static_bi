// Historical entry point of v1 (then named Static BI), kept so existing dashboards keep working.
// The DuckDB-WASM connector now lives in `duckdb-wasm.js` and exposes `window.dashboard`.
export * from './duckdb-wasm.js';
