
<p align="center">
  <img src="docs/assets/bi_components_logo.svg" alt="BI Components logo" width="120">
</p>

<h1 align="center">BI Components</h1>


<p align="center">
    <em>Embed Analytics Everywhere</em>
</p>

---

<br>


## BI Components?

BI Components is **the easiest way to embed <u>Interactive Dashboards</u> in your website**.

<br>


## Your first dashboard

To create a dashboard, you only need to:

> 1. [Add BI components in a html file](#1-add-bi-components-in-a-html-file)
> 2. [Open the file in a browser](#2-open-the-file-in-a-browser)
> 3. [Play with your dashboard](#3-play-with-your-dashboard)
> 4. [Deploy Anywhere](#4-deploy-anywhere)

<br>

#### 1. Add BI components in a html file

To follow the evolution of stocks value of some companies over time, create an html file with this content:


``` html title="my_first_dashboard.html"
<source-table
  name="stocks"
  url="https://idl.uw.edu/mosaic/data/stocks.parquet"
  columns="*, Symbol as company, Close as stock_value, date_trunc('month', Date) as month">
</source-table>

<bar-chart
  table="stocks"
  measure="avg(stock_value)"
  by="company">
</bar-chart>

<line-chart
  table="stocks"
  measure="avg(stock_value)"
  by="month"
  order_by="month">
</line-chart>


<script type="module" src="https://unytics.io/bi-components/src/connectors/duckdb-wasm.js"></script>
<script type="module" src="https://unytics.io/bi-components/src/components/source_tables.js"></script>
<script type="module" src="https://unytics.io/bi-components/src/components/echarts.js"></script>
```
<br>

#### 2. Open the file in a browser

Open the file in Google Chrome (or any browser) and you'll get this simple dashboard:

![simple_dashboard](docs/assets/simple_dashboard.png)

<br>

#### 3. Play with your dashboard

The dashboard is interactive! Click on `AMZN` bar in the bar chart to filter the data in other charts:

![simple_dashboard_filtered](docs/assets/simple_dashboard_filtered.png)

<br>

#### 4. Deploy Anywhere

You can deploy a website with BI Components anywhere:

- in your own website, web app
- in static websites hosting services: github pages, gitlab pages, s3, google cloud storage, netlify, vercel, etc

<br>


## Key Features

1. **Declarative UI**
    - *Define data sources and charts using simple custom HTML tags (e.g., `<bar-chart>`, `<score-card>`, `<source-table>`).*
    - *Includes Rich & Customizable Component Library.*
2. **Interactive Filtering**
    - *Click on chart elements (bars, lines, pie slices) to filter the data across other components on the page.*
    - *Supports multi-select with `Ctrl`/`Cmd` key.*
3. **Serverless Analytics**
    - *Runs entirely in the browser after loading static assets (HTML, JS, CSS, data files).*
    - *Can be deployed anywhere*



<br>


## Architecture: one interface, `window.dashboard`

BI components never build SQL and never talk to a database. They turn their HTML attributes into a **`QuerySpec`** and hand it to **`window.dashboard`**, a small interface installed by a **connector**. The same components therefore run in two architectures:

| | Connector | Where queries run |
|---|---|---|
| **Standalone, in the browser** | [`src/connectors/duckdb-wasm.js`](src/connectors/duckdb-wasm.js) | DuckDB-WASM (Web Worker) in the page, on Parquet / CSV / JSON files declared with `<source-table>` |
| **Sandboxed iframe ↔ Host** | [`src/connectors/iframe-bridge.js`](src/connectors/iframe-bridge.js) | In the parent application: the page lives in `<iframe sandbox="allow-scripts">` with `connect-src 'none'` and only exchanges `postMessage` messages with its Host ([`host-bridge.js`](src/connectors/host-bridge.js)) |

and with two query grammars:

| | Example | QuerySpec |
|---|---|---|
| **Table mode** (SQL expressions) | `<bar-chart table="stocks" measure="avg(stock_value)" by="company">` | `{ mode: "table", table, metrics, dimensions, breakdown, filters, ... }` compiled to SQL by the connector |
| **Semantic mode** (no `table` attribute) | `<bar-chart measure="revenue" by="region" compare="yoy">` | `{ mode: "semantic", metrics, dimensions, filters, date_range, period_comparison_method, ... }` resolved by the Host's measures dictionary |

```js
const { rows, meta } = await window.dashboard.query(spec);      // or query('a_named_query')
window.dashboard.filters.toggle('country', 'France', { multi: true });   // what a Ctrl + click does
window.dashboard.filters.setDateRange(['2026-01-01', '2026-11-30']);
window.dashboard.subscribe((change) => render());               // filters, dateRange, options, variables, theme, sourcesReady
```

Custom scripts (for instance a hand-written ECharts chart) use exactly the same API as the built-in components.

👉 Details: [Architecture](docs/architecture.md) · runnable demos: [`examples/`](docs/examples/README.md) · Python: [Streamlit integration](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit) (`st.components.v2` + DuckDB)

<br>


## Run the examples and the tests

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/docs/examples/> followed by the path of an example:

- [`01-duckdb-wasm-standalone/`](docs/examples/01-duckdb-wasm-standalone/index.html) : static page, DuckDB-WASM in the browser
- [`02-iframe-semantic-playground/host.html`](docs/examples/02-iframe-semantic-playground/host.html) : Host + sandboxed iframe, semantic mode, security playground
- [`03-iframe-duckdb-host-worker/host.html`](docs/examples/03-iframe-duckdb-host-worker/host.html) : sandboxed iframe in table mode, DuckDB-WASM running in the Host

```bash
npm test
```

```bash
npm install && npm run test:e2e
```

`npm test` runs the unit tests (no dependency needed). `npm run test:e2e` opens the examples in headless Chromium (needs Playwright).

<br>


<details markdown>

<summary>How it works</summary>

BI Components is powered by [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview), [ECharts](https://echarts.apache.org/) and [Web Components](https://developer.mozilla.org/en-US/docs/Web/API/Web_Components). No build step: everything is vanilla ES modules.

1.  **Connector:** a connector script installs `window.dashboard` (DuckDB-WASM in the page, or a `postMessage` bridge to a Host).
2.  **Data Management (standalone):** `<source-table>` components register their file (Parquet, CSV, JSON) with `window.dashboard.registerSource`; the connector loads it into the in-browser database.
3.  **Data Querying:** when the page loads or filters change, each component builds a `QuerySpec` from its attributes (`table`, `measure`, `by`, `breakdown-by`...) and the global filters, and calls `window.dashboard.query(spec)`. The connector compiles it to SQL (or forwards it to the Host).
4.  **Rendering:** the component receives `{ rows, meta }` and renders with ECharts or plain HTML (tables, score cards), with loading / empty / error states.
5.  **Interactivity:** a click on a chart element calls `window.dashboard.filters.toggle(dimension, value)`. Every subscribed component queries again and re-renders.

</details>


<details markdown>

<summary>Inspiration</summary>

- [Evidence](https://evidence.dev/)
- [Rill Data](https://www.rilldata.com/)
- [Mosaic](https://idl.uw.edu/mosaic/)
- [Lightdash](http://lightdash.com/)

</details>


<br>


## Contribute!

BI Components is fully open-source (MIT License). Any contribution is more than welcome 🤗!

- Add a ⭐ on the [repo](https://github.com/unytics/bi-components) to show your support
- [Join our Slack](https://join.slack.com/t/unytics/shared_invite/zt-1gbv491mu-cs03EJbQ1fsHdQMcFN7E1Q) and talk with us
- [Raise an issue](https://github.com/unytics/bi-components/issues/new/choose)
- Open a Pull-Request!


<details markdown>
  <summary>Todo Ideas</summary>

- Add Examples
- Add Documentation
- Create a playground to edit dashboard code online and see result in realtime
- Add connectors to:
    - cubejs
    - supabase
    - Postgrest: `docker run --rm -p 3000:3000 -e PGRST_DB_URI="postgres://cube:12345@demo-db.cube.dev/ecom" -e PGRST_DB_ANON_ROLE=cube -e PGRST_DB_AGGREGATES_ENABLED=true postgrest/postgrest`
    - buckets
    - data-warehouses...
    - unytics
  - Add layout components?
    - tabs
    - grid / columns

</details>

<br>
