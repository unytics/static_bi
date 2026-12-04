# Examples

Every example is in this repository: open it, then read its source on GitHub.

## Playground: a chat that builds dashboards

| Example | What it shows | Source |
|---|---|---|
| [Playground](https://unytics.io/bi-components/examples/playground/) | What generative BI looks like with BI Components: recorded conversations on the left, the dashboards they produced on the right, with the HTML and the system prompt behind them. Not connected to a model; everything after the model is real: the sandboxed frame, queries answered by a DuckDB engine on the server, row-level security for the viewer, and a hostile dashboard being stopped. Served by FastAPI: a static page and two endpoints. | [GitHub](https://github.com/unytics/bi-components/tree/main/docs/examples/playground/servers/fastapi) |
| [Playground, on Streamlit](https://unytics.io/bi-components/examples/playground-streamlit/) | The same playground, served by Streamlit instead: the same interface as one full-page component, the same engine and the same answers. For teams already building with Streamlit. | [GitHub](https://github.com/unytics/bi-components/tree/main/docs/examples/playground/servers/streamlit) |

The two are interchangeable servers for one interface: an application needs only one. See the [playground's README](https://github.com/unytics/bi-components/tree/main/docs/examples/playground).

## In a static page

No backend: DuckDB-WASM runs in the browser. `<source-table>` loads the data into DuckDB-WASM and every component uses `table="..."`.

| Example | What it shows | Source |
|---|---|---|
| [Sales Dashboard](sales-dashboard/index.html) | Local CSV, score cards, bar / line / pie charts, `<data-table measures="...">`, date and dimension filters, cross-filtering with click and `Ctrl` / `Cmd` + click. | [GitHub](https://github.com/unytics/bi-components/tree/main/docs/examples/sales-dashboard) |
| [GitHub Stars](github-stars.md) | Data fetched from an API by a script, then pushed into a source table. | [GitHub](https://github.com/unytics/bi-components/blob/main/docs/examples/github-stars.md) |
| [Conference-Hall Proposals](conference-proposals.md) | A nested JSON API flattened with a SQL view. | [GitHub](https://github.com/unytics/bi-components/blob/main/docs/examples/conference-proposals.md) |

## In a page of your own, with your backend

No frame and no DuckDB-WASM: `<source-api url="...">` makes the components send their queries to your server, one `POST` per batch (the [`http-api.js`](https://github.com/unytics/bi-components/blob/main/src/connectors/http-api.js) connector). For dashboards you write yourself, on data and rules that stay on the server.

| Example | What it shows | Source |
|---|---|---|
| [A dashboard with a FastAPI backend](fastapi-direct.md) | A Markdown page of this site. Semantic mode (no `table` attribute), answered by the FastAPI server of the playground, used as it is: no new service. Score cards with a comparison, charts, a table, filters, and three viewer profiles whose row-level security is applied by the server. All the queries of a render travel in one request, and the page keeps working when reached through the instant navigation of the site. | [GitHub](https://github.com/unytics/bi-components/blob/main/docs/examples/fastapi-direct.md) |

## Embedded in an application

For dashboards written by someone else (a model, another user). The dashboard lives in `<iframe sandbox="allow-scripts">` with no network access, and the application around it (the Host) answers its queries.

| Example | What it shows | Source |
|---|---|---|
| [In a web page, with a semantic layer](sandbox-semantic-layer/host.html) | Semantic mode (no `table` attribute). Generated dashboards including custom ECharts charts and a hostile page, light / dark switch without reload, user profiles with row-level security, `ALLOW_TABLE_MODE` toggle, live `postMessage` console showing score card batching. | [GitHub](https://github.com/unytics/bi-components/tree/main/docs/examples/sandbox-semantic-layer) |
| [In a web page, with direct queries](sandbox-direct-queries/host.html) | Table mode from the iframe; the Host validates each QuerySpec (`validateTableSpec`: the columns of `orders` only), compiles it to SQL, runs it in its own DuckDB-WASM and shows the executed SQL. | [GitHub](https://github.com/unytics/bi-components/tree/main/docs/examples/sandbox-direct-queries) |
| [In a Streamlit app (basic)](https://unytics.io/bi-components/examples/streamlit-basic/) | The same sandboxed dashboard as one element of an ordinary Streamlit page, among native widgets: a select box for the viewer, a toggle for the theme, tabs. Queries are answered in Python by DuckDB, with row-level security. Start here to add dashboards to a Streamlit app. | [GitHub](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic) |

Files of the semantic layer example:

- `host.html`, `host.js`: the Host (controls, `embedDashboard`, security rules).
- `presets.js`: the dashboards given to the iframe.
- `mock_semantic_backend.js`: JavaScript simulation of a measures engine (`query({ metrics, date_range, dimensions, ... })`) on fake data: 50 optical stores over 24 months.

## Run them locally

Serve the repository root with any static server:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/docs/examples/sales-dashboard/>, <http://localhost:8000/docs/examples/sandbox-semantic-layer/host.html> or <http://localhost:8000/docs/examples/sandbox-direct-queries/host.html>.

The FastAPI example is a page of the documentation site, served by `mkdocs serve` (port 8000). It needs the playground's server on another port, allowing that origin:

```bash
pip install -r docs/examples/playground/servers/fastapi/requirements.txt
```

```bash
CORS_ORIGINS=http://127.0.0.1:8000 uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8001
```

Then open <http://127.0.0.1:8000/bi-components/examples/fastapi-direct/?api=http://127.0.0.1:8001/api/queries>. On unytics.io the page and the server share one address, so neither is needed there.

The Markdown examples are pages of the documentation site (`mkdocs serve` at the root of the repository). The playground and the Streamlit example are Python applications: see their READMEs.

`data/orders.csv` is generated by `node docs/examples/data/generate_orders.mjs`. The pages load ECharts and DuckDB-WASM from the jsDelivr CDN, so the browser needs internet access. The sandboxed iframes themselves can only download `dist/bi-components.js`, next to the `dist/bi-components-host.js` their Host imports (run `npm ci && npm run build` once at the root of the repository).
