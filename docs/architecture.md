# Architecture

BI Components are **decoupled from the way queries are executed**.
A component only knows one thing: **`window.dashboard`**.

```
 <score-card>  <bar-chart>  <line-chart>  <data-table>  <ui-filter>   custom scripts
        \            |            |             |            |            /
         +-------------------- window.dashboard ---------------------+
                |                         |                          |
   connectors/duckdb-wasm.js   connectors/iframe-bridge.js     connectors/http-api.js
   DuckDB-WASM in the browser  postMessage <-> Host            fetch  ->  your backend
   (static files, no backend)  (connectors/host-bridge.js)     (one POST per batch of queries)
                               (sandboxed iframe, queries
                                run in the parent app)
```

The connector is the only thing that changes. `npm run build` makes two files from `src/`:

| File | Where it runs | Connector |
|---|---|---|
| `bi-components.js`: `<script src=".../bi-components.js" defer>` | In your page | `duckdb-wasm.js`, with `<source-table>` and `<source-view>` |
| | In a frame of `embedDashboard`, which marks its document with `<meta name="bi-components" content="embedded">` | `iframe-bridge.js` |
| | In your page, with `<source-api url="/api/queries">` | `http-api.js`: your backend answers the queries |
| `bi-components-host.js`: `import { embedDashboard } from '.../bi-components-host.js'` | In your page, for dashboards in sandboxed frames | `host-bridge.js` |

`bi-components.js` holds the components and ECharts. In a frame it only runs `iframe-bridge.js`. In a page, `<source-api>` installs `http-api.js` and `<source-table>` DuckDB-WASM, each time one is added to the page: a site that changes pages without reloading them gets the right connector on every page. Without the built file, `src/bi-components.js` does the same as a module. You can also pick a connector with one script tag, then load the components you use:

``` html
<script type="module" src="https://unytics.io/bi-components/src/connectors/duckdb-wasm.js"></script>
<!-- or, inside a sandboxed iframe -->
<script type="module" src="https://unytics.io/bi-components/src/connectors/iframe-bridge.js"></script>
<!-- or, to send the queries to your backend: it defines <source-api url="/api/queries"> -->
<script type="module" src="https://unytics.io/bi-components/src/connectors/http-api.js"></script>
```

## The `window.dashboard` contract

| Member | Description |
|---|---|
| `query(specOrQueryId, { timeoutMs = 30000 })` | Returns `Promise<{ rows, meta }>`. Takes a `QuerySpec` object, or the name (string) of a named query: in a sandboxed frame, a query the Host defines (`'region_profile'` is short for `{ mode: 'named', name: 'region_profile' }`); with the DuckDB connector, a `<source-view>` of the page. `meta` is optional rendering help: `{ time_col, formats, comparisons, labels }`. When `filters` / `date_range` are omitted from the spec, the current global state is used. |
| `filters.get(dimension)` / `filters.getAll()` | Current selection: `string`, `string[]` or `undefined`. |
| `filters.set(dimension, value)` | Sets a filter, or removes it with `null`. |
| `filters.toggle(dimension, value, { multi })` | What a click does. Simple click: select / unselect the value. `multi: true` (`Ctrl` / `Cmd` + click): add / remove the value of a multi-selection. |
| `filters.clear()` | Removes every dimension filter. |
| `filters.getDateRange()` / `filters.setDateRange([start, end] \| null)` | The date range (`"YYYY-MM-DD"` strings), kept apart from dimension filters. |
| `filters.getOptions()` / `filters.setOption(key, value)` | Global options (`period_comparison_method`, `date_granularity`, or any key of your own). |
| `variables` | Read-only configuration values given by the Host. |
| `theme` | `{ mode: "light" \| "dark", palette: string[] }`. |
| `subscribe(callback)` | `callback({ type })` is called on every change: `filters`, `dateRange`, `options`, `variables`, `theme`, `sourcesReady`. Returns `unsubscribe()`. |
| `registerSource(config)` | Used by `<source-table>` / `<source-view>` with the DuckDB connector: `{ name, url \| data \| sql, columns, dateColumn }`. |
| `ready()` | Tells the Host that the initial render is done. Called automatically when every component has rendered once. |

Two additions exist for scripts: `sync({ theme, variables, ... })` pushes a state from outside (this is what a Host's `STATE_SYNC` does, and how a standalone page switches to dark mode), and with the DuckDB connector `sql(query)` runs raw SQL on the local database.

## The `QuerySpec`, in two modes

The presence of the `table` attribute decides the mode.

### Table mode: `table="..."` is present

``` html
<bar-chart table="stocks" measure="avg(stock_value)" by="company" breakdown-by="sector" order_by="avg(stock_value) desc" limit="20">
```

``` json
{
  "mode": "table",
  "table": "stocks",
  "metrics": ["avg(stock_value)"],
  "dimensions": ["company"],
  "breakdown": "sector",
  "attributes": [],
  "filters": { "country": ["US", "FR"] },
  "date_range": ["2026-01-01", "2026-11-30"],
  "sort_by": "avg(stock_value)",
  "sort_ascending": false,
  "limit": 20
}
```

Measures and dimensions are SQL expressions; a trailing alias (`measures="sum(ca) as ca"`) is used as the displayed name. The SQL itself is only written by the connector
([`sql_compiler.js`](https://github.com/unytics/bi-components/blob/main/src/connectors/sql_compiler.js)): `WHERE` (with `IN (...)` for multi-selections and the date range when the table has a `date-column`), `GROUP BY`, `ORDER BY`, `LIMIT`.
Result rows are keyed by the exact strings of the spec (`row["avg(stock_value)"]`).

### Semantic mode: no `table` attribute

``` html
<bar-chart measure="revenue" by="region" compare="yoy">
```

The component sends an intention expressed with the names of a measures dictionary. The spec is what the engine behind the Host receives:

| HTML attribute | QuerySpec key |
|---|---|
| `measure` (charts, score cards) / `measures` (`<data-table>` only) | `metrics: string[]` |
| `by` + `breakdown-by` | `dimensions: string[] \| null` |
| `attributes="store_name,city"` | `attributes: string[] \| null` |
| `granularity="day\|week\|month\|quarter\|year"` | `date_granularity` |
| `compare="yoy\|mom\|prev_period"` | `period_comparison_method` |
| `sort-by` (or `order_by`), `sort-asc`, `limit` | `sort_by`, `sort_ascending`, `limit` |
| `param-*` | `params` (see below) |
| global filters, minus the component's own dimension | `filters` |
| global date range | `date_range` |

`granularity` and `compare` written without a value follow the global option of the same meaning (`date_granularity`, `period_comparison_method`), so a `<ui-filter option="date_granularity">` can drive them.

### Extending the spec: `params`

The standard fields above are all the library knows. Anything specific to your connector or engine goes through `param-*` attributes, in both modes:

``` html
<score-card measure="revenue" param-scope="like_for_like" param-with-tax>
```

``` json
{ "mode": "semantic", "metrics": ["revenue"], "params": { "scope": "like_for_like", "with_tax": true } }
```

The library carries `params` without interpreting them (they also keep two score cards apart when batching). On the Host side they are **dropped unless you validate them**: give `sanitizeParams: (params) => cleanParams` to `embedDashboard`, a function that returns what it accepts or throws.

!!! warning "Decided by the Host only"
    An iframe cannot add arguments to a query: unknown keys are dropped, and `params` only pass your validator.
    Whatever depends on the user (rights, row-level security, cache keys) is added by `resolveQuery`, which is Host code.

### One measure per chart, several per table

Charts and score cards take a single `measure` (one coherent Y axis); several series come from `breakdown-by`.
Only `<data-table>` accepts `measures="sum(a), round(avg(b), 2)"`: commas inside parentheses do not split.

### What `meta` is used for

- `time_col`: name of the time column of a semantic time series (`<line-chart measure="revenue" granularity="month">` has no `by`).
- `formats`: `{ column: "eur" | "pct" | "int" | "dec" }`, used by axes, tooltips, score cards and tables. An explicit `format` / `formats="revenue:eur"` attribute wins.
- `comparisons`: `{ metric: column holding the comparison value }`. Score cards show a colored variation badge, line and bar charts draw the comparison period.
- `labels`: `{ column: display name }`.

## Connector 1: `duckdb-wasm.js`

`window.dashboard` powered by DuckDB-WASM in a Web Worker. It registers the sources declared by `<source-table>` (Parquet, CSV, JSON, records) and `<source-view>` (SQL), compiles table-mode specs and runs them locally. Queries wait for their table to be loaded.
A global filter only applies to the tables that have the filtered column.
`src/connectors/duckdb.js` (v1 url) re-exports it.

## Connector 2: `iframe-bridge.js` + `host-bridge.js`

For untrusted or generated dashboards. The page runs in

``` html
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="..."></iframe>
```

with a CSP `connect-src 'none'` as first element of its `<head>`: opaque origin, no network but the files the Host names, no access to the parent DOM, cookies or storage.
`iframe-bridge.js` implements `window.dashboard` with serialized `postMessage` messages only:

| Message | Direction | Payload |
|---|---|---|
| `BRIDGE_READY` | iframe → Host | the bridge is installed, waiting for the state |
| `STATE_SYNC` | Host → iframe | `{ payload: { filters, dateRange, options, variables, theme } }` |
| `QUERY_REQ` | iframe → Host | `{ reqId, spec }` |
| `QUERY_RES` | Host → iframe | `{ reqId, rows, meta }` or `{ reqId, error }` |
| `FILTER_SET` | iframe → Host | `{ filters, dateRange, options }` after a user interaction |
| `DASHBOARD_READY` | iframe → Host | initial render done |
| `RUNTIME_ERROR` | iframe → Host | `{ message, line, stack }` from `window.onerror` / unhandled rejections |

- **Batching**: semantic queries without dimensions (score cards) that are identical apart from their metrics, issued within 4 ms, travel as one `QUERY_REQ` with all their metrics. Each caller gets back its own metric.
- **Timeouts and replacement**: a request times out after 30 s by default; a new query of a component replaces its previous one, whose late answer is ignored.
- **No flicker**: theme or filter changes are pushed with `STATE_SYNC`; the `srcdoc` is never reloaded.

On the Host side, `embedDashboard(container, options)` creates the sandboxed iframe in `container`, writes the dashboard in it and answers its queries:

``` js
import { embedDashboard, restrictFilters } from './dist/bi-components-host.js';   // built from src/ by `npm run build`

const dashboard = embedDashboard(container, {
  html: dashboardHtml,
  resolveQuery: (spec) => callYourEngine({                                 // every validated query -> { rows, meta }; unknown names: throw
    ...spec,
    filters: restrictFilters(spec.filters, { region: user.regions }),      // your rules: row-level security
  }),
});

dashboard.setState({ theme: { mode: 'dark' } });                           // STATE_SYNC, no reload
dashboard.load(otherHtml);                                                 // another dashboard
```

| Option | |
|---|---|
| `html` | The dashboard. Without it, nothing is shown until `load(html)`. |
| `components` | The address of `bi-components.js`, which each frame loads. `bi-components-host.js` gives the one next to it; set it when you serve the file elsewhere. |
| `resources`, `css`, `theme`, `lang`, `title` | What every dashboard gets besides the components, its theme at start, its language, and the title of the iframe (for screen readers). See [Libraries and CSS of the frame](frame_resources.md). |
| `resolveQuery(spec)` | Required. Gets every query once validated, and answers it: `{ rows, meta }`. Your rules go here: row-level security, cache keys. `spec.mode` says what it is: `'semantic'` (names of measures), `'table'` (SQL expressions on a table) or `'named'` (`{ mode: 'named', name, filters, date_range, params }`: a query you define, by its name). Throw for what you do not accept: its message is shown in the component that asked. |
| `valuesMetric`, `timeColumn`, `comparisons`, `maxLimit`, `sanitizeParams` | What a query may contain. |
| `state` | `{ filters, dateRange, options, variables, theme }` at start. |
| `onReady()`, `onStateChange(state)`, `onRuntimeError(error)`, `onLog({ direction, message })` | What happens in the frame. |
| `maxPendingQueries` | Queries running at the same time (200); the others are refused. |

An unknown option is refused. The handle it returns:

| | |
|---|---|
| `setState(partial)` | Pushes theme, filters, period or variables to the running dashboard. |
| `load(html, state)` | Shows another dashboard. Filters, period and options go back to those given at start; theme and variables are kept, or replaced by `state`. Answers to the previous dashboard never reach the new one. |
| `configure(rules)` | Changes a rule for the next queries, for instance `{ maxLimit: 500 }` or another `resolveQuery`. |
| `state` | The current state, including what the viewer selected. |
| `iframe` | The element it created. |
| `destroy()` | Removes the iframe and stops listening. |

Every query of the dashboard is checked before `resolveQuery` sees it:

- a message is accepted only if `event.source` is the iframe it created (the origin of a sandboxed iframe is `"null"`, so it proves nothing);
- every spec is rebuilt from a strict schema: names as lists of strings, primitives only in `filters`, bounded `limit`, `sort_by` among the returned columns (including the time column of a time series, `timeColumn`, `"date"` by default); unknown keys are dropped;
- a named query has a plain name (letters, digits, `_`), and comes with the filters and period of the viewer as the Host holds them, not as the dashboard describes them; which names exist is for `resolveQuery`;
- a query with a dimension and no metric is "the values of this dimension" (asked by `<ui-filter>`); `valuesMetric` names the metric to use if your engine needs one;
- in table mode (`spec.mode === 'table'`), the table is a plain name (`sales`, `schema.sales`) and each SQL expression is one expression: no statement or sub-query (`select`, `union`, `attach`, `pragma`…), no comment, no `;`, no quote outside string literals, no call to a function outside a list of safe ones (aggregates, dates, text, math), no `current_user` and the like. Any other word is a column name. Which table and columns exist, and who may read them, is for `resolveQuery`: refuse table mode there if your engine does not take it, or call `validateTableSpec(spec, { sales: ['date', 'revenue'] })` (exported by `bi-components-host.js`), which also refuses any other table or column.

The document of the frame starts with its CSP, which names each file it may download, then the marker of the frame, `bi-components.js` (the components and ECharts, one classic script, downloaded once by the browser for every frame), then [what else you give every dashboard](frame_resources.md).

### Calling a server from `resolveQuery`

`resolveQuery` usually forwards the validated spec to your backend with an HTTP call (`fetch`), one call per `QUERY_REQ`.

!!! warning "Streamlit"
    A Streamlit component value is not a message queue but a single state value, overwritten by each call. A dashboard sends several requests in the same millisecond (the batch of score cards, each chart, each table): sent one by one, only the last one would reach Python and the other components would wait until their timeout.

    The [Streamlit server of the playground](https://github.com/unytics/bi-components/tree/main/docs/examples/playground/servers/streamlit) shows the pattern that works, with `st.components.v2`: `resolveQuery` gathers the queries during a fixed 10 ms window, then sends every query still waiting for an answer as one value; Python answers the missing ones and reruns once. See [Embed in your app](integrations.md#streamlit).

### Row-level security

Apply the user's restrictions in `resolveQuery` with `restrictFilters`, which **intersects** them with what the iframe asked instead of overwriting it:

``` js
import { restrictFilters } from './dist/bi-components-host.js';

resolveQuery: (spec) => callYourEngine({ ...spec, filters: restrictFilters(spec.filters, { store_code: ['M001', 'M002', 'M003'] }) })
```

- no filter asked on the dimension: the user's three stores;
- a click on `M001`: `M001` only, so cross-filtering keeps working on restricted dimensions;
- only values outside the user's scope (`M999`): the query is refused with an access error;
- a user whose allowed list is empty: refused as well. An empty list never means "no restriction".

Every query of the frame goes through `resolveQuery`, and nothing else reaches your engine: there is no second path to protect. The Host runs in the viewer's browser, so these rules stop a dashboard, not the viewer, who can change them with the developer tools of the browser. Your server applies the rights of the session again, as the [Python examples](integrations.md#streamlit) do.

### Security model: a dashboard written by someone else

The case to design for: a malicious author writes a dashboard (HTML **and JavaScript**, both allowed), and another person opens it. The dashboard then runs with the rights of the person looking at it.

**What the author's code can do, by design**

- Query anything the viewer is allowed to see (your engine and row-level security apply to the viewer, not to the author), and display whatever it wants inside its frame, including wrong numbers or a fake form.
- Send messages to the Host: queries, filter changes, error reports.

**What it cannot do**

| Attack | Stopped by |
|---|---|
| Read the Host page, its cookies, storage or tokens | `sandbox="allow-scripts"` without `allow-same-origin`: the dashboard has its own empty origin. `embedDashboard` creates the iframe itself, with this attribute and no other. |
| Send data out with `fetch`, images, CSS, fonts, forms, beacons | The CSP of the dashboard (`default-src 'none'`, `connect-src 'none'`, `form-action 'none'`). The frame downloads `bi-components.js` and the [files the Host gives it](frame_resources.md#what-the-frame-can-reach): the policy names each file, and no other address can be requested. |
| Navigate itself to `https://evil.example/?data=...` | `embedDashboard` puts the dashboard in a second sandboxed frame, inside a small document written by the library whose CSP is `frame-src 'none'`. The Host needs no configuration for this. |
| Navigate the Host page, open popups or dialogs, start downloads | The sandbox (no `allow-top-navigation`, `allow-popups`, `allow-modals`, `allow-downloads`). |
| Run SQL or ask for anything outside the dictionary | The validation of every query (no statement, sub-query or unsafe function), then your engine in `resolveQuery`, which refuses table mode, tables, columns or names it does not allow. |
| See more than the viewer | `restrictFilters` in `resolveQuery`, on the Host, and the rights checked again by your server. |
| Flood the engine in the viewer's name | `maxPendingQueries` (200 at a time by default). |

**What remains, and what the Host must do about it**

The browser no longer lets data out directly, so the remaining ways out go **through the Host** or **through the viewer**:

1. **Anything the Host stores or shows to other people is a way out.** The dashboard chooses the filter values, the options and the text of its error reports. If the Host saves that state in a shared place (a saved view, a shareable URL) or shows a dashboard's errors to its author, the author can encode the viewer's data in it and read it later.
    - Keep what comes from the iframe private to the viewer. Do not persist it in anything the author can read.
    - Never give `onRuntimeError` messages to the author or to a shared log without review. `embedDashboard` clips them (500 characters, 2000 for the stack) and bounds filter values (256 characters), which limits the volume but does not close the channel.
2. **`variables` are readable by the dashboard.** Never put tokens, e-mail addresses or anything secret in them.
3. **Other message listeners of your page.** The dashboard can call `postMessage` on any window above it. `embedDashboard` only accepts messages from its own iframe; your other `message` listeners must check `event.source` or `event.origin` (which is `"null"` for the dashboard) too.
4. **The viewer can be fooled.** The dashboard can ask the viewer to copy a text, scan a QR code or type a password. Show clearly, outside the frame, who wrote the dashboard, and never let a dashboard's content look like your own interface.
5. **Low-volume technical channels.** WebRTC and DNS hints are not covered by `connect-src`. The first script of the dashboard removes the WebRTC constructors and any nested frame (which would get them back), but this is JavaScript defense in depth, not a browser guarantee. A determined author may still leak a few bytes per second.
6. **Availability.** A dashboard can freeze the tab with an endless loop. Nothing here prevents it; reloading without the dashboard does.

In short: with these protections a malicious dashboard cannot take over the viewer's session or the Host, and has no direct way to send data out. Treat what it shows as untrusted, and treat what it sends you as untrusted text you keep private.

Checked in Chromium by the end-to-end tests (navigation, nested frames, WebRTC, network requests). Other browsers have not been tested.

### What the frame loads

The frame downloads nothing by default: `embedDashboard` copies the components and ECharts into the `srcdoc`, from the file the Host imported. The Host can add files of its own to every dashboard (a CSS framework) with `resources`: the frame downloads those, and its policy names each file, never a domain.

The options, how the document of the frame is written, and what the frame can reach are in [Libraries and CSS of the frame](frame_resources.md).

## Connector 3: `http-api.js`

For dashboards you write yourself, in a page of your own, whose data stays behind your backend: no frame, no DuckDB-WASM. One element says where the queries go:

``` html
<script src="https://unytics.io/bi-components/dist/bi-components.js" defer></script>

<source-api url="/api/queries"></source-api>
<score-card measure="revenue" compare="yoy"></score-card>
<bar-chart measure="revenue" by="country"></bar-chart>
```

The queries a render asks within 10 ms leave together, as one request:

```
POST /api/queries   { ...body, "queries": { "q1": QuerySpec, "q2": QuerySpec } }
                ->  { "answers": { "q1": { "rows": [...], "meta": {...} }, "q2": { "error": "Unknown metrics: margin" } } }
```

- The address is relative to the page. A request to the same site carries its cookies (`credentials: 'same-origin'`): a backend that already knows the signed-in user needs nothing more.
- An error of one query goes to the component that asked; a refused request (HTTP 4xx / 5xx) to every query it held, with the `detail` or `error` of its body.
- A new query of a component replaces its previous one, whose answer is ignored. A batch of more than 100 queries is split. A query times out after 30 s.
- A named query, `dashboard.query('category_mix')`, leaves as `{ mode: 'named', name: 'category_mix', filters, date_range }`, with the selection of the page.

| `<source-api>` | |
|---|---|
| `url` attribute | Where the queries go, relative to the page. |
| `body` attribute | A JSON object added to every request: `body='{"profile": "global_hq"}'`. |
| `credentials` attribute | `same-origin` by default. `include` for an API on another site, which must then allow it with CORS. |
| `body` and `headers` properties | An object, or a function of the dashboard called for each request: ``api.headers = () => ({ authorization: `Bearer ${getToken()}` })``. A `body` property replaces the attribute. |
| `dashboard` property, `refresh()` | The dashboard it installed; ask every component again. |

Changing any attribute or property makes every component ask again, for instance another profile:

``` js
document.querySelector('source-api').body = { profile: 'western_europe' };
```

Each `<source-api>` added to the page installs a new `window.dashboard`, with a fresh selection; the components move to it, wherever the element is in the page. A site that replaces its content without reloading (mkdocs-material's instant navigation, a single-page application) thus gets the connector and an empty selection on each page, and a `<source-table>` puts DuckDB-WASM back on the next page that has one. A page has one or the other, not both. Each page starts from the `default` of its filters (`<date-range-filter default="90d">`, `<ui-filter option="period_comparison_method" default="yoy">`): no script to run when the page is shown.

The page runs in the viewer's browser and anyone can call the API with any spec: the server validates every query and applies the rights of the signed-in user, as it would for any API. The [FastAPI server of the playground](https://github.com/unytics/bi-components/blob/main/docs/examples/playground/servers/fastapi/main.py) does (rebuilt specs, names from white lists, values as query parameters, row-level security that fails closed). Example: [a dashboard with a FastAPI backend](examples/fastapi-direct.md), a Markdown page of this site, which calls that server as it is.

Never use it for a dashboard written by someone else: its scripts would run in your page, with your cookies. That is what the sandboxed frame is for.

## Theme

`window.dashboard.theme.mode` drives `data-theme` on `<html>`. Components read CSS variables: `--bic-bg`, `--bic-fg`, `--bic-border`, `--bic-primary`, `--bic-success`, `--bic-error`, which default to the DaisyUI variables (`--color-base-100`, `--color-base-content`, `--color-base-300`, `--color-primary`...) when the page defines them.
The same values feed an ECharts theme named `"app"`, so custom charts match the built-in ones:

``` js
const chart = window.echarts.init(element, 'app');
window.dashboard.subscribe((change) => change.type === 'theme' && rebuildMyChart());
```
