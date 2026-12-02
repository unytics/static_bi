# Changelog

Versions follow [semantic versioning](https://semver.org/): a change that can break an existing dashboard or integration raises the first number.

## 1.0.0

First stable version. Compared with the `0.x` scripts published until now:

### Added

- `window.dashboard`: one small interface between components and data, installed by a connector. Custom scripts use it like the built-in components.
- Sandboxed frame for dashboards written by someone else (a model, another user): `iframe-bridge.js` in the frame, `HostBridge`, `bundleModules` and `buildSrcdoc` in your page. The frame has no network access; every query is validated by the Host, which applies row-level security with `restrictFilters`.
- Semantic mode: components without a `table` attribute ask for named measures and dimensions (`measure="revenue" by="country"`, `compare="yoy"`, `granularity="month"`).
- Direct queries from the sandbox, with SQL expressions checked against the columns you expose and a list of safe functions.
- New components and attributes: `<data-table>`, `<ui-filter>`, `<date-range-filter>`, `<pie-chart>`, `breakdown-by`, `stacked`, `horizontal`, `formats`, named formats (`eur`, `pct`, `int`, `dec`).
- Light and dark themes, CSS variables (`--bic-*`), an ECharts theme named `app` for custom charts.
- Playground: a chat with recorded conversations and the dashboards they produced, on Streamlit and DuckDB. A smaller Streamlit example with native widgets.

### Changed

- Labels and number formats are in English by default. Set `<html lang="fr">` (labels) or `variables.locale` (numbers) for another language.
- The project is named BI Components (formerly Static BI). Old addresses redirect.

### Compatibility

- Pages written for `0.x` keep working: `duckdb.js`, the historical tags and attributes are still supported.
- Pin the version you use: see [Get started](https://unytics.io/bi-components/get_started/#pin-a-version).
