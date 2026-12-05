# Changelog

The API is still settling: until 2.0.0, a minor version (1.x.0) may change it, and its section says what to change. Pin a version for a page that must not change. From 2.0.0, versions will follow [semantic versioning](https://semver.org/): only a new major version breaks an existing dashboard or integration.

## 1.5.0

Not released yet.

### Added

- A description of every tag and attribute, as data: `src/manifest.js` (`import { MANIFEST } from 'bi-components/manifest'`), with types, allowed values, required attributes and which attributes work with `table="..."` or with named measures. `npm run build` writes it as `dist/bi-components.manifest.json`, and as `dist/components-reference.txt`, a text of about 120 lines to paste in the system prompt of a model. A test fails when a component reads an attribute the manifest or `docs/components.md` does not mention.
- `llms.txt` and `llms-full.txt` at the root of the site: the documentation as plain text, for coding agents.
- A Python package, in `python/` (`import bi_components`; not on PyPI yet): `validate_spec`, `restrict_filters` and `compile_sql`, ports of `sanitizeSpec`, `restrictFilters` and `compileSQL` that run the same test cases (`tests/fixtures/`), `answer_batch` for the protocol of `<source-api>`, and `bi_components.streamlit.dashboard`, a sandboxed dashboard in a Streamlit app with no CDN. The playground and the Streamlit example use it: install them after `npm run build`, and the row-level security of the playground now refuses with the messages of the library. See the [Python guide](https://unytics.io/bi-components/guides/python/).

### Fixed

- The checks of table-mode expressions (`validateExpression`, `checkExpression`, so `sanitizeSpec` and `compileSQL` with `tables`, and their Python ports) refuse five things DuckDB reads differently from them. A `$` or a backtick in strict mode: `$$'$$ || (select ...) || $$'$$` is two dollar-quoted strings around a sub-query for DuckDB, and was read as one quoted string. `from` right after a parenthesis: `(from other_table)` is a whole sub-query in DuckDB. The invisible characters U+200B and U+2060 outside a string: DuckDB reads them as spaces, so `read_csv\u200b('...')` did not look like a call. The words `pivot`, `unpivot`, `table`, `show`, `describe` and `summarize`, in `checkExpression` (strict mode already refused them): each starts a sub-query with no `select`, as `(pivot other_table using max(secret))`; all six are reserved words in DuckDB, so none could be the name of a column in an expression. A word written in another alphabet, in strict mode: only ASCII words were compared with the list of columns, so a column named `薪水` was read without being in the list; such a word is now a word like any other, accepted when it is in the list (`région` too, which was always refused). An expression that held one of these is now refused with "Forbidden characters" or "Forbidden keyword"; `extract(year from date)` and `substring(x from 2)` still pass.

## 1.4.0

Dashboards answered by your own backend with `<source-api>`, and components that follow their attributes, so they work in React, Vue and Svelte as in a plain page. Nothing to change in dashboards, pages or Hosts written for 1.3.

### Added

- `<source-api url="/api/queries">` (`src/connectors/http-api.js`, in `bi-components.js`): a page of your own whose queries are answered by your backend, without a frame or DuckDB-WASM. The queries of a render leave together, as one `POST { ...body, queries: { id: QuerySpec } }`, answered with `{ answers: { id: { rows, meta } | { error } } }`. The cookies of the site go with it; a profile or a token goes in its `body` attribute (JSON) or its `body` / `headers` properties (an object, or a function called for each request). Changing one makes every component ask again.
- `default` on `<date-range-filter>` (a preset or two dates) and `<ui-filter>` (an option or the selected values of a dimension): the value at start, applied when the dashboard has none, so a page needs no script to set its initial period or options.
- Pages changed without reloading (mkdocs-material's instant navigation, single-page applications): each `<source-api>` added to the page installs a new `window.dashboard`, each `<source-table>` or `<source-view>` puts DuckDB-WASM back, and the components move to the new dashboard whenever one is installed, wherever the element is in the page.
- Example: [a dashboard with a FastAPI backend](https://unytics.io/bi-components/examples/fastapi-direct/), a Markdown page of this site, on the FastAPI server of the playground, used as it is.
- The FastAPI server of the playground allows the origins listed in `CORS_ORIGINS` (none by default), for a page served elsewhere during development.
- Components follow their attributes after the first render: a script or a framework (React, Vue, Svelte) that changes `measure`, `by`, `title`, `height`... gets the component updated, with no `key` to give. A component asks again only when its query changed, once for attributes changed together; otherwise it draws its last answer again. A `<ui-filter>` reads its values again, a `<source-table>` or `<source-view>` whose attributes change loads again and refreshes its components.
- A documentation page for [React, Vue and Svelte](https://unytics.io/bi-components/guides/frameworks/): the tags in a component, data from the state of the application, `<source-api>` with a token, a sandboxed dashboard in a component, TypeScript.

### Changed

- The documentation site is organized around the three setups, named the same way everywhere: a static page (`<source-table>`), your backend (`<source-api>`) and the sandbox (`embedDashboard`). Its menu is Home, Examples, Components, Guides. [Get started](https://unytics.io/bi-components/guides/) compares the setups, each has its guide, and new pages cover what a server receives and returns ([Answer the queries](https://unytics.io/bi-components/guides/query-engine/)), [custom charts and scripts](https://unytics.io/bi-components/guides/custom-charts/), [Python](https://unytics.io/bi-components/guides/python/), [install and versions](https://unytics.io/bi-components/guides/install/) and the [security model](https://unytics.io/bi-components/guides/security/). [Components](https://unytics.io/bi-components/components/) lists the attributes of every tag. The previous addresses (`get_started/`, `integrations/`, `architecture/`...) redirect to the new pages.

### Fixed

- In React 19, a component with a `by` attribute (`<bar-chart by="country">`) threw `Cannot set property by ... which has only a getter`: React 19 gives a prop as a property when the element has one of that name. `by` can now be set, and writes the attribute. A test checks that no other property of a component is named like one of its attributes without accepting a value.
- In React 19, `<source-api body='{"profile": "emea"}'>` sent no body: React 19 gives the JSON text to the `body` property, which took it as an object. The property now also takes JSON text, as the attribute does.

## 1.3.0

Two files, each with one job. A static page needs one script tag and no code. A Host imports `embedDashboard` from a small file, and its frames load the components by their address, so a page with many dashboards downloads them once. Dashboards are not affected; pages of your own and Hosts written for 1.2 have a few lines to change (see Removed).

### Added

- `dist/bi-components-host.js` (15 KB, ES module): `embedDashboard`, `restrictFilters` and `validateTableSpec`, for your page. It is what `import ... from 'bi-components'` gives on npm.
- The `components` option of `embedDashboard`: the address of `bi-components.js`, which each frame loads. By default, the file next to `bi-components-host.js`.

### Changed

- `dist/bi-components.js` is a classic script that starts itself: `<script src="https://unytics.io/bi-components/dist/bi-components.js" defer></script>`, with no code to write. In a page of your own it defines the components and puts `window.dashboard` and `window.echarts` in the page. In a frame of `embedDashboard`, which marks its document with `<meta name="bi-components" content="embedded">`, it asks the Host for data. On npm: `import 'bi-components/components'`.
- A frame loads `bi-components.js` by its address, instead of a copy written in its `srcdoc`. The policy of the frame names that one file; `data:` addresses are no longer allowed. The browser downloads the file once for every frame and every dashboard.
- DuckDB-WASM is downloaded when the first table or query of a page needs it, no longer when the page starts: a page with no `<source-table>` downloads none of it.
- `src/bi-components.js` (previously `src/frame.js`) is the same file as a module, without any build: `<script type="module" src=".../src/bi-components.js">`. `src/bi-components-host.js` (previously `src/host.js`) is the source of `dist/bi-components-host.js`: a Host imports the built file.
- Releases are published on npm with Trusted Publishing: no token is stored, and each version carries provenance (the commit and workflow that built it).
- README: the two ways to use the components (a script tag in a page of your own, `embedDashboard` in your application), with where to get them (site, jsDelivr, npm). Its images and links work on the npm page.
- The Python examples import `bi-components-host.js`. `BI_COMPONENTS_URL` gives the address of another `bi-components.js` (for your own build: `http://localhost:8000/dist/bi-components.js`); the value `inline` is gone, and the playground's image no longer carries a build.

### Removed

- `defineComponents()`. `import { defineComponents } from '.../bi-components.js'; defineComponents();` becomes `<script src=".../bi-components.js" defer></script>`; a custom script that awaited it reads `window.dashboard` in a `<script type="module">` placed after.
- `embedDashboard` and `restrictFilters` are no longer in `bi-components.js`: import them from `bi-components-host.js`.
- The `dictionary` option of `embedDashboard`. The Host still checks the shape of every query (lists of plain names, plain filter values, bounded limits); which names exist is for your engine to say, as it has to anyway. Refuse an unknown name in `resolveQuery` or in your server: the message of the error it throws is shown in the component that asked, and can be given back to the model. Passing `dictionary` is now an error, so no Host believes it still applies.
- The `allowTableMode` and `tables` options. Table-mode queries (SQL expressions on a table) reach `resolveQuery`, after the obvious checks the Host still makes: a plain table name, one expression each, no statement, sub-query, comment or `;`, no call to a function outside a list of safe ones. Which table and columns exist, and who may read them, is for `resolveQuery`: refuse `spec.mode === 'table'` there if your engine does not take it (the Python examples' servers do), or call `validateTableSpec(spec, { sales: ['date', 'revenue'] })`, now exported by `bi-components-host.js`, which refuses any other table or column as `tables` did. Passing either option is an error, with that explanation.
- The `namedQueries` option. A named query reaches `resolveQuery` as `{ mode: 'named', name, filters, date_range, params }`, with the filters and period of the viewer as the Host holds them: build the query there, and throw for a name you do not know. `dashboard.query('region_profile')` still works in a dashboard: it is short for `{ mode: 'named', name: 'region_profile' }`. A Host that tested `typeof spec === 'string'` tests `spec.mode === 'named'` instead.

## 1.2.0

One built file for every page: a Host calls one function to embed a dashboard, a page of your own one function to get the components. Hosts written for 1.1.0 have a few lines to change (see Changed and Removed); dashboards and pages of your own are not affected.

### Added

- `embedDashboard(container, options)`: creates the sandboxed iframe in `container`, writes the dashboard in it with the components, and answers its queries. It takes the options `HostBridge` took except `enforce`, plus `html`, `resources`, `css`, `theme`, `lang` and `title`, and refuses an option it does not know. It returns a handle: `setState`, `load(html)` for another dashboard (selection reset, late answers of the previous one dropped), `configure(rules)`, `state`, `destroy`.
- `dist/bi-components.js`: the one file to import, with `embedDashboard`, `defineComponents`, `restrictFilters` and, as text, what a sandboxed frame runs: the components of a dashboard, with ECharts and ssf. Built from `src/` by `npm run build`, published on this site (`https://unytics.io/bi-components/dist/bi-components.js`) and on npm (`bi-components`).
- `defineComponents()`: the same file in a page of your own. `import { defineComponents } from '.../bi-components.js'; defineComponents();` defines every component and installs the DuckDB-WASM connector, which is downloaded from jsDelivr when it is called. It returns a promise of `window.dashboard`; ECharts is on `window.echarts`. Importing the file defines nothing: a Host page keeps its own tags. The modules of `src/` still work as they are, without any build.
- `resources`: stylesheets (`.css`) and classic scripts (`.js`) every dashboard gets, such as a CSS framework or your design system. The frame downloads them, and its policy names each file: not its domain, not another version.
- A reference page: [Libraries and CSS of the frame](https://unytics.io/bi-components/guides/sandbox/).
- The playground gives its dashboards daisyUI and Tailwind. Its recorded dashboards contain no CSS, and a new conversation shows tabs, a band of figures and a ranking written with their classes.

### Changed

- `new HostBridge({ iframe, ... })` + `iframe.srcdoc = buildSrcdoc({ body, ... })` become `embedDashboard(container, { html, ... })`. Give it the element the iframe goes in, not an iframe. `bridge.setState` becomes `dashboard.setState`.
- Import from `dist/bi-components.js`, no longer from `src/connectors/host-bridge.js`.
- Your rules (row-level security with `restrictFilters`, cache keys) go in `resolveQuery`, which gets every validated query: `enforce: (spec) => rules(spec)` becomes `resolveQuery: (spec) => engine(rules(spec))`.

### Removed

- `HostBridge`, `buildSrcdoc`, `buildCsp`, `buildDashboardDocument` and the sanitizers are no longer exported: `embedDashboard` and `restrictFilters` are the public API.
- `enforce`. It did nothing `resolveQuery` cannot do, and it was skipped for named queries given as a list of ids, which reach `resolveQuery` as they are: a Host relying on it could leave those queries without its rules. Passing it is now an error, so no Host keeps it by mistake.
- `bundleModules`, and the `modules` and `importMap` options. The frame no longer receives a list of modules.
- `libraries: 'jsdelivr'` and `libraries: { origin }`, which allowed the frame to request any file of a domain. Anyone can publish on jsDelivr, so a hostile dashboard could use it to send data out. A dashboard that imported another library from jsDelivr gets ECharts on `window.echarts`; anything else goes in `resources`.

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
- Pin the version you use: see [Get started](https://unytics.io/bi-components/guides/install/#versions).
