// Historical entry point of static_bi v1, kept so existing dashboards keep working.
// The DuckDB-WASM connector now lives in `duckdb-wasm.js` and exposes `window.dashboard`.
export * from './duckdb-wasm.js';
