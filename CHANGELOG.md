# Changelog

Versions follow [semantic versioning](https://semver.org/): a change that can break an existing dashboard or integration raises the first number.

## 2.0.0

What a sandboxed frame is given is now chosen file by file, each one embedded or downloaded by the frame. One option of `bundleModules` was removed, which is why the first number changes; `bundleModules([urls])`, dashboards and pages of your own are not affected.

### Added

- `bundleModules({ modules, styles, scripts, importMap, inline })`: everything a dashboard gets, in one call. `styles` and `scripts` give every dashboard a CSS framework or your design system.
- `inline: false`: the frame downloads the files instead of carrying them in its `srcdoc`. Its policy names each file, including the libraries the components import (ECharts): nothing else can be requested. A file written `{ url, inline, integrity }` decides for itself, and `integrity` makes the browser check a downloaded file.
- `importMap`: with a name (`{ d3: url }`), a module custom scripts import by that name; with an address or a prefix (`{ 'https://cdn.jsdelivr.net/': 'https://your-cdn/' }`), your own copies of the libraries the components import.
- `buildCsp({ scripts, styles })`, and `buildSrcdoc({ allow })` for a bundle prepared on a server.
- A reference page: [Libraries and CSS of the frame](https://unytics.io/bi-components/frame_resources/).
- The playground gives its dashboards daisyUI and Tailwind, and embeds no code in the frame: components, libraries and CSS are downloaded from their addresses. Its recorded dashboards contain no CSS, and a new conversation shows tabs, a band of figures and a ranking written with their classes.

### Removed

- The `libraries` option of `bundleModules`. `bundleModules` refuses it and says what replaces it:
    - `libraries: 'inline'` was the default, and still is: remove it.
    - `libraries: { origin }` allowed the frame to request everything a domain serves. Use `inline: false` and `importMap: { 'https://cdn.jsdelivr.net/': 'https://your-cdn/' }`: same files, named one by one.
    - `libraries: 'jsdelivr'` allowed the frame to request any file of `cdn.jsdelivr.net`. Anyone can publish there, so a hostile dashboard could use it to send data out. Use `inline: false`, with `{ url, inline: true }` on the BI Components modules to keep them embedded. A dashboard that loaded other jsDelivr files by itself must now get them through `styles`, `scripts` or `importMap`.

### Changed

- In the import map of the frame, an embedded BI Components module is known by its address, no longer by a name starting with `@bi-components/`. Nothing changes if you spread the result of `bundleModules` into `buildSrcdoc`.

## 1.1.0

Library upgrades. Dashboards keep the same look and the same figures: every example was compared before and after, component by component and pixel by pixel.

### Changed

- **DuckDB-WASM 1.32.0** (DuckDB 1.4.3, was 0.9.2) in the standalone connector: two years of SQL features and fixes.
- **Apache ECharts 6.1.0** (was 5.6.0). The `app` theme pins the few sizes that changed (line symbols, pie label lines, legend spacing), so charts look the same. Custom charts that use another theme get the new ECharts defaults, for instance a legend at the bottom.
- The standalone connector no longer loads the Flechette library: results are decoded by the Arrow reader shipped with DuckDB-WASM.

- The playground has one interface and two interchangeable servers, FastAPI (the live one) and Streamlit. The first Streamlit example is now `streamlit-basic`.

### To know

- With the new DuckDB, the **Parquet** and **JSON** readers are extensions that the browser downloads from `extensions.duckdb.org` the first time a page reads such a file. CSV files and records pushed by a script need nothing. A page that must work without access to that domain should use CSV.
- List columns are now real arrays in query results (they were array-like objects).
- Interval columns are not converted to a usable value: cast them in SQL (for instance `epoch(interval)`).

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
