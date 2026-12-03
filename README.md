<p align="center">
  <img src="docs/assets/bi_components_logo.svg" alt="BI Components logo" width="120">
</p>

<h1 align="center">BI Components</h1>

<p align="center">
  <em>AI-generated dashboards, safe to embed.</em>
</p>

<p align="center">
  <a href="https://unytics.io/bi-components/examples/playground/"><b>Playground</b></a> ·
  <a href="https://unytics.io/bi-components/">Documentation</a> ·
  <a href="https://unytics.io/bi-components/examples/">Examples</a>
</p>

---

**BI Components** are HTML tags for dashboards (`<score-card>`, `<bar-chart>`, `<data-table>`…). Use them to:

1. **Let a language model build dashboards for your users, safely.** A dashboard is a few lines of plain HTML, simple enough for a model to write correctly. Your application displays it in a sandbox: the generated code cannot reach your page or the network, and every query is checked against the viewer's access rights before it runs.
2. **Turn a static HTML page into a dashboard.** The same tags query data files in the browser, with no backend and no build step.

<p align="center">
  <a href="https://unytics.io/bi-components/examples/playground/">
    <img src="docs/assets/playground.png" alt="The playground: a conversation on the left, the dashboard it produced on the right" width="900">
  </a>
</p>

<br>

## From a question to a dashboard

> *"Give me an overview of our sales: revenue, orders and average order value, with the monthly trend compared with last year."*

A model that was given the [system prompt](docs/examples/playground/core/system_prompt.md) (one screen: the tags, and the names of your measures) answers with this:

``` html
<h1>Sales overview</h1>
<div class="toolbar">
  <date-range-filter presets="all,30d,90d,365d,ytd"></date-range-filter>
  <ui-filter dimension="channel" type="segmented" label="Channel"></ui-filter>
</div>
<div class="grid cards">
  <score-card measure="revenue" compare="yoy"></score-card>
  <score-card measure="orders" compare="yoy"></score-card>
  <score-card measure="avg_order_value" compare="yoy"></score-card>
</div>
<div class="card wide">
  <h2>Revenue per month</h2>
  <line-chart measure="revenue" granularity="month" compare="yoy"></line-chart>
</div>
<div class="card wide">
  <h2>By country</h2>
  <data-table by="country" measures="revenue,orders,avg_order_value" sort-by="revenue"></data-table>
</div>
```

Here the model only uses the **names** of your measures (a semantic layer). It can also write SQL expressions on tables you expose (`table="orders" measure="sum(revenue)"`): both work. Either way, your application displays that HTML in a sandboxed frame and checks every query before answering it.

<br>

## Why it fits generative AI

- **A grammar a model gets right.** A dozen declarative tags and a handful of attributes. No code to get wrong, no build.
- **A sandbox for what it writes.** Generated HTML and JavaScript run in `<iframe sandbox="allow-scripts">` with no network access. They cannot read your application, its cookies or its tokens.
- **A semantic layer, or direct queries.** Give the model the names of your measures (`revenue`), or let it write SQL expressions on tables you expose. Every request is validated by your application; what is not allowed is refused, and the error is ready to be fed back to the model.
- **The viewer's rights, always.** Every query is validated and answered by your application, which applies row-level security for the person looking at the dashboard, whoever wrote it.
- **Custom charts when needed.** Scripts in the frame use the same data access as the components, and stay in the same sandbox.

The [playground](https://unytics.io/bi-components/examples/playground/) shows the whole loop on recorded conversations (it is not connected to a model): the chat, the dashboards, the HTML behind them, the system prompt, and a hostile dashboard being stopped. Read the [Generative AI guide](https://unytics.io/bi-components/generative_ai/) to plug it on a model and on your data.

<br>

## Also great without a model: a dashboard in a static page

The same components run on their own, with [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) querying files in the browser. No backend, no build step:

``` html
<source-table
  name="orders"
  url="https://unytics.io/bi-components/examples/data/orders.csv"
  date-column="date">
</source-table>

<score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>
<bar-chart table="orders" measure="sum(revenue)" by="country"></bar-chart>
<line-chart table="orders" measure="sum(revenue)" by="date_trunc('month', date)"></line-chart>

<script type="module" src="https://unytics.io/bi-components/src/connectors/duckdb-wasm.js"></script>
<script type="module" src="https://unytics.io/bi-components/src/components/source_tables.js"></script>
<script type="module" src="https://unytics.io/bi-components/src/components/echarts.js"></script>
<script type="module" src="https://unytics.io/bi-components/src/components/score_cards.js"></script>
```

Save it as an `.html` file and open it: charts are interactive, a click on a bar filters the rest of the page. [Get started](https://unytics.io/bi-components/get_started/).

These addresses serve the latest version. To pin one, load the scripts from `https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.1.0/src/...` (see the [changelog](CHANGELOG.md)).

<br>

## Two ways to run the same components

| | Where queries run | Use it for |
|---|---|---|
| **Standalone** ([`duckdb-wasm.js`](src/connectors/duckdb-wasm.js)) | In the browser, on Parquet / CSV / JSON files. Measures are SQL expressions: `measure="sum(revenue)"` | Static sites, documentation, reports |
| **Sandboxed frame + Host** ([`iframe-bridge.js`](src/connectors/iframe-bridge.js), [`host-bridge.js`](src/connectors/host-bridge.js)) | In your backend. Measures are names of your dictionary: `measure="revenue"` | Dashboards written by a model or by your users, inside your product |

Components never build SQL and never talk to a database: they describe what they need and hand it to one small interface, `window.dashboard`, installed by a connector. Custom scripts use the same interface:

```js
const { rows, meta } = await window.dashboard.query({ metrics: ['revenue'], dimensions: ['country'] });
window.dashboard.filters.toggle('country', 'France');       // what a click on a bar does
window.dashboard.subscribe((change) => render());           // filters, period, theme...
```

<br>

## Documentation

- [Get started](https://unytics.io/bi-components/get_started/): your first dashboard in a static page
- [Generative AI](https://unytics.io/bi-components/generative_ai/): the system prompt, the loop, what a generated dashboard can and cannot do
- [Components](https://unytics.io/bi-components/bi_components/): every tag and its attributes
- [Embed in your app](https://unytics.io/bi-components/integrations/): your pages, the sandboxed frame, Python and Streamlit
- [Architecture and security](https://unytics.io/bi-components/architecture/): `window.dashboard`, the protocol of the frame, the security model
- [Examples](https://unytics.io/bi-components/examples/)

<br>

## Run it locally

The examples are static pages. Serve the repository and open them:

```bash
python3 -m http.server 8000
```

- <http://localhost:8000/docs/examples/sales-dashboard/> : static page, DuckDB-WASM in the browser
- <http://localhost:8000/docs/examples/sandbox-semantic-layer/host.html> : Host and sandboxed frame, with a hostile dashboard to try
- <http://localhost:8000/docs/examples/sandbox-direct-queries/host.html> : sandboxed frame in table mode, DuckDB-WASM in the Host

The playground has two interchangeable servers, FastAPI or Streamlit; you only need one (see its [README](docs/examples/playground)). With FastAPI:

```bash
pip install -r docs/examples/playground/servers/fastapi/requirements.txt
```

```bash
uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8000
```

Tests:

```bash
npm test
```

```bash
npm install && npm run test:e2e
```

```bash
python3 -m unittest docs/examples/playground/test_playground.py
```

`npm test` runs the unit tests (no dependency needed). `npm run build` writes `dist/bi-components.js` (after `npm ci`): the file a Host imports to run a dashboard in a sandboxed frame. `npm run test:e2e` builds, then opens the examples in headless Chromium (needs Playwright).

<br>

## How it is built

No framework, and no build step to use the components in a page: vanilla ES modules, standard [Web Components](https://developer.mozilla.org/en-US/docs/Web/API/Web_Components), [Apache ECharts](https://echarts.apache.org/) for the charts and [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) for the standalone mode. Only the file a Host imports to run a sandboxed frame is built: `HostBridge`, `buildSrcdoc` and the components, with ECharts inside.

Inspiration: [Evidence](https://evidence.dev/), [Rill Data](https://www.rilldata.com/), [Mosaic](https://idl.uw.edu/mosaic/), [Lightdash](http://lightdash.com/).

<br>

## Contribute

BI Components is open source (MIT License), made by [Unytics](https://unytics.io), and contributions are welcome.

- Add a ⭐ on the [repository](https://github.com/unytics/bi-components) to show your support
- [Raise an issue](https://github.com/unytics/bi-components/issues/new/choose) or open a pull request: see [CONTRIBUTING.md](CONTRIBUTING.md)
- Found a way out of the sandbox? See [SECURITY.md](SECURITY.md)
- [Join the Slack](https://join.slack.com/t/unytics/shared_invite/zt-1gbv491mu-cs03EJbQ1fsHdQMcFN7E1Q)

Ideas: more connectors (Cube, Supabase, PostgREST, warehouses), layout components (tabs, columns), more examples.
