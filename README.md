<p align="center">
  <img src="https://raw.githubusercontent.com/unytics/bi-components/main/docs/assets/bi_components_logo.svg" alt="BI Components logo" width="120">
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

1. **Let a language model build dashboards for your users, safely.** A dashboard is a few lines of plain HTML, simple enough for a model to write correctly. Your application shows it in a sandbox: the generated code cannot reach your page or the network, and every query is checked against the viewer's access rights before it runs.
2. **Turn a static HTML page into a dashboard.** The same tags query data files in the browser, with no backend.

<p align="center">
  <a href="https://unytics.io/bi-components/examples/playground/">
    <img src="https://raw.githubusercontent.com/unytics/bi-components/main/docs/assets/playground.png" alt="The playground: a conversation on the left, the dashboard it produced on the right" width="900">
  </a>
</p>

<br>

## Add it to your project

Two files, one for each way to use BI Components:

| You want | Add | Queries run |
|---|---|---|
| A dashboard in a page you write | `bi-components.js`, with a script tag | In the browser, with DuckDB-WASM, on CSV / Parquet / JSON files; or in your backend, with `<meta name="bi-components-api" content="/api/queries">` |
| A dashboard written by a model or by your users, inside your application | `bi-components-host.js`, then `embedDashboard(element, options)` | In your backend, through your code, with the viewer's rights |

### In a static page

``` html
<script src="https://unytics.io/bi-components/dist/bi-components.js" defer></script>

<source-table name="orders" url="https://unytics.io/bi-components/examples/data/orders.csv" date-column="date"></source-table>

<score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>
<bar-chart table="orders" measure="sum(revenue)" by="country"></bar-chart>
```

Save it as an `.html` file and open it: a click on a bar filters the rest of the page. No code to write. → [Get started](https://unytics.io/bi-components/get_started/)

When the data stays on your server, add `<meta name="bi-components-api" content="/api/queries">` and drop `table`: the components send their queries to your API, one `POST` per batch. → [With your backend](https://unytics.io/bi-components/integrations/#with-your-backend)

### In your application, in a sandbox

``` js
import { embedDashboard } from 'https://unytics.io/bi-components/dist/bi-components-host.js';

embedDashboard(document.getElementById('dashboard'), {
  html: dashboardHtml,                                          // written by a model or a user: untrusted
  resolveQuery: (query) => fetch('/api/query', { method: 'POST', body: JSON.stringify(query) }).then((r) => r.json()),  // { rows, meta }
});
```

The dashboard runs in `<iframe sandbox="allow-scripts">`, which can only download `bi-components.js` (once for all the dashboards of the page). Every query it makes is checked (plain names and values, SQL expressions without statements or unsafe functions), then answered by your `resolveQuery`: your backend refuses the names it does not know and applies the viewer's rights. → [Embed in your app](https://unytics.io/bi-components/integrations/)

### Where to get the files

| | |
|---|---|
| Latest, from the site | `https://unytics.io/bi-components/dist/bi-components.js` and `.../bi-components-host.js` |
| A fixed version, from jsDelivr | `https://cdn.jsdelivr.net/npm/bi-components@1.3.0/dist/bi-components.js` and `.../bi-components-host.js` |
| An application built with npm | `npm install bi-components`, then `import 'bi-components/components'` (a page of your own) or `import { embedDashboard } from 'bi-components'` (a Host, [which serves `bi-components.js` to its frames](https://unytics.io/bi-components/frame_resources/#two-files)) |
| Python: FastAPI or Streamlit | [Examples and patterns](https://unytics.io/bi-components/integrations/#streamlit) |

Without any build, the ES modules of [`src/`](https://github.com/unytics/bi-components/tree/main/src) also work in a page as they are: see [Get started](https://unytics.io/bi-components/get_started/#without-the-built-file). Versions and changes: [changelog](https://github.com/unytics/bi-components/blob/main/CHANGELOG.md).

<br>

## From a question to a dashboard

> *"Give me an overview of our sales: revenue, orders and average order value, with the monthly trend compared with last year."*

A model that was given the [system prompt](https://github.com/unytics/bi-components/blob/main/docs/examples/playground/core/system_prompt.md) (one screen: the tags, and the names of your measures) answers with this:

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

Here the model only uses the **names** of your measures (a semantic layer). It can also write SQL expressions on tables you expose (`table="orders" measure="sum(revenue)"`). Either way, your application shows that HTML with `embedDashboard` and checks every query before answering it.

<br>

## Why it fits generative AI

- **A grammar a model gets right.** A dozen declarative tags and a handful of attributes. No code to get wrong.
- **A sandbox for what it writes.** Generated HTML and JavaScript cannot read your application, its cookies or its tokens, and cannot send data out.
- **A semantic layer, or direct queries.** Give the model the names of your measures, or let it write SQL expressions on tables you expose. What is not allowed is refused, with an error ready to be fed back to the model.
- **The viewer's rights, always.** Every query is answered by your application, for the person looking at the dashboard, whoever wrote it.
- **Custom charts when needed.** Scripts in the dashboard use ECharts and the same data access as the components, in the same sandbox.

The [playground](https://unytics.io/bi-components/examples/playground/) shows the whole loop on recorded conversations (it is not connected to a model): the chat, the dashboards, the HTML behind them, the system prompt, and a hostile dashboard being stopped. To plug it on a model and on your data: [Generative AI guide](https://unytics.io/bi-components/generative_ai/).

<br>

## Documentation

- [Get started](https://unytics.io/bi-components/get_started/): your first dashboard in a static page
- [Components](https://unytics.io/bi-components/bi_components/): every tag and its attributes
- [Embed in your app](https://unytics.io/bi-components/integrations/): your pages, the sandboxed frame, Python and Streamlit
- [Generative AI](https://unytics.io/bi-components/generative_ai/): the system prompt, the loop, what a generated dashboard can and cannot do
- [Architecture and security](https://unytics.io/bi-components/architecture/): `window.dashboard`, the protocol of the frame, the security model
- [Examples](https://unytics.io/bi-components/examples/)

<br>

## Run it locally

```bash
npm ci && npm run build          # writes dist/bi-components.js and bi-components-host.js, which the examples use
python3 -m http.server 8000
```

- <http://localhost:8000/docs/examples/sales-dashboard/>: static page, DuckDB-WASM in the browser
- <http://localhost:8000/docs/examples/sandbox-semantic-layer/host.html>: sandboxed dashboard and its Host, with a hostile dashboard to try
- <http://localhost:8000/docs/examples/sandbox-direct-queries/host.html>: sandboxed dashboard in table mode, DuckDB-WASM in the Host
- <http://localhost:8000/docs/examples/fastapi-direct/?api=http://localhost:8001/api/queries>: static page whose queries go to the playground's FastAPI server (run it on port 8001 with `CORS_ORIGINS=http://localhost:8000`, see [the examples](https://github.com/unytics/bi-components/tree/main/docs/examples#run-them-locally))

The playground runs on FastAPI or Streamlit: see [its README](https://github.com/unytics/bi-components/tree/main/docs/examples/playground).

Tests:

```bash
npm test                                                   # unit tests, no dependency needed
npm run test:e2e                                           # browser tests (needs Playwright; BROWSER=firefox or webkit)
python3 -m unittest docs/examples/playground/test_playground.py
```

<br>

## How it is built

No framework: standard [Web Components](https://developer.mozilla.org/en-US/docs/Web/API/Web_Components) written as plain ES modules, [Apache ECharts](https://echarts.apache.org/) for the charts and [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) to query files in the browser. `npm run build` bundles the components and ECharts into `dist/bi-components.js`, and `embedDashboard` into `dist/bi-components-host.js`; DuckDB-WASM is downloaded from jsDelivr only by pages that query a table.

Inspiration: [Evidence](https://evidence.dev/), [Rill Data](https://www.rilldata.com/), [Mosaic](https://idl.uw.edu/mosaic/), [Lightdash](http://lightdash.com/).

<br>

## Contribute

BI Components is open source (MIT License), made by [Unytics](https://unytics.io), and contributions are welcome.

- Add a ⭐ on the [repository](https://github.com/unytics/bi-components) to show your support
- [Raise an issue](https://github.com/unytics/bi-components/issues/new/choose) or open a pull request: see [CONTRIBUTING.md](https://github.com/unytics/bi-components/blob/main/CONTRIBUTING.md)
- Found a way out of the sandbox? See [SECURITY.md](https://github.com/unytics/bi-components/blob/main/SECURITY.md)
- [Join the Slack](https://join.slack.com/t/unytics/shared_invite/zt-1gbv491mu-cs03EJbQ1fsHdQMcFN7E1Q)

Ideas: more connectors (Cube, Supabase, PostgREST, warehouses), layout components (tabs, columns), more examples.
