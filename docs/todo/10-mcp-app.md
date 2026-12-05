---
title: 10 · MCP Apps
search:
  exclude: true
robots: noindex, nofollow
---

# 10 · MCP Apps: a dashboard inside Claude or ChatGPT

Priority 10 of the [roadmap](index.md). Size: L. Needs nothing; better after [item 2](02-validator.md). This one is exploratory: the first step is a short written finding, before any code.

## Why

MCP Apps lets a tool of an MCP server answer with an interface: the chat application (Claude, ChatGPT and others) shows an HTML document in a sandboxed frame, inside the conversation. nao shows its charts this way, and Streamlit has an API for agents.

A dashboard of BI Components is already an HTML fragment made for a sandboxed frame without network, whose data comes through messages. The format fits. What is missing is the piece between the two protocols: a connector that asks the MCP server for the data instead of a Host page, and an example server.

The result: a company gives its assistant one MCP server, and "show me revenue by region this quarter" answers with a live, cross-filtering dashboard in the conversation, on data the server checked.

## Read first

The specification moves. Before writing code, read the current state and write down what you found in the pull request:

- the MCP Apps extension of the Model Context Protocol (search "MCP Apps" on <https://modelcontextprotocol.io>) and its SDK, `@modelcontextprotocol/ext-apps` on npm;
- how a tool declares its interface (a `ui://` resource, an HTML MIME type with an MCP profile, metadata on the tool pointing at the resource);
- how the frame talks to the application (JSON-RPC over `postMessage`): receiving the arguments and the result of the tool, calling another tool of the same server, being told the theme and the size;
- what the frame may load: the content security policy, and how a server asks for allowed domains;
- which applications support it today, and what differs between them.

Questions the finding must answer, because the design depends on them:

1. Can the frame call a tool of the server at any time, and how many times? Every chart needs it.
2. Is there a size limit on the HTML resource? `dist/bi-components.js` holds ECharts and weighs 1.2 MB.
3. May the frame load a script from jsDelivr, or must everything be inline?
4. Can the HTML differ for each call of the tool (the dashboard is written by the model), or is the resource fixed and the dashboard passed as tool arguments?

## Goal

An example MCP server, in Node, with two tools:

- `show_dashboard({ html })`: the model writes the dashboard, as it does in the playground. The tool validates it and answers with the interface that displays it.
- `run_queries({ queries })`: called by the interface, never useful to the model. Same contract as `<source-api>`: `{ queries: { id: spec } }` gives `{ answers: { id: { rows, meta } | { error } } }`.

And in the library, what makes it short to write: a connector and a function that builds the document.

## Design

To adjust after the finding. The likely shape:

### A connector: `src/connectors/mcp-app.js`

It implements the engine that `createDashboard` (`src/dashboard.js`) expects, as `src/connectors/http-api.js` does. Take that file as the model: it already groups the queries of a render (a window of 10 ms, 100 queries at most) into one call and gives each caller its answer or its error. Only the transport changes: instead of `fetch`, a call of the tool `run_queries` through the application.

- The theme of the application (light or dark) goes to `dashboard.sync({ theme })`.
- The frame reports its height when the content changes (a `ResizeObserver` on `document.body`), if the protocol has a message for it.
- `window.dashboard.filters` works as everywhere: cross-filtering stays inside the frame and only sends new queries.

### A document: `buildMcpAppDocument({ html, components, css })`

`buildDashboardDocument` in `src/connectors/host-bridge.js` already writes the document of a sandboxed dashboard: content security policy, theme, the components script, then the dashboard. Reuse it. The difference is the marker that selects the connector: `src/bi-components.js` picks `iframe-bridge.js` when it finds `<meta name="bi-components" content="embedded">`. Add a second value, `content="mcp-app"`, that picks `mcp-app.js`, and never loads the connectors of a page (DuckDB-WASM needs the network).

If scripts must be inline (question 3), the function takes the text of `dist/bi-components.js` and inlines it. Escape `</script` in it.

### Two frames or one

The dashboard is written by a model: it is untrusted, as in the sandbox setup. The application already isolates the interface from itself and from the network. What it does not do is isolate the dashboard from the bridge to the server: a script in the dashboard could call any tool the interface may call.

So the server is the guard, as in the backend setup: `run_queries` validates every query (`sanitizeSpec`), applies the rights of the user, and is the only tool the interface needs. Say in the documentation that the tools reachable from the interface must be safe to call with any arguments. Do not nest a second sandboxed frame unless the finding shows the first one is not enough.

### The example server: `docs/examples/mcp-app/`

- Node, the official MCP SDK, the data of the playground (`docs/examples/data/`) in DuckDB, or the semantic engine rewritten in thirty lines of JavaScript with `sanitizeSpec`, `restrictFilters` and `compileSQL`.
- `show_dashboard` validates the HTML with `validateDashboard` ([item 2](02-validator.md)) with `setup: 'sandbox'` and the dictionary; on errors it answers with the errors as text, so the model corrects itself, and shows nothing.
- The description of the tool carries what the model needs to write a dashboard: `dist/components-reference.txt` ([item 1](01-agent-reference.md)) and the dictionary of measures. Without item 1, use the "Components" section of `docs/examples/playground/core/system_prompt.md`.
- Styles: the playground gives its dashboards Tailwind and daisyUI (`docs/examples/playground/core/bundler.py` and `dashboard.css`). Read how, and give the same to this document, so that a dashboard written for one works in the other.
- A `README.md`: how to run it, how to connect it to one application, a screenshot.

Add the folder to `exclude_docs` in `mkdocs.yml` if it holds files mkdocs should not publish, as `/examples/playground/` is.

## Files

| File | Change |
|---|---|
| `src/connectors/mcp-app.js` | New |
| `src/bi-components.js` | The `mcp-app` marker |
| `src/connectors/host-bridge.js`, `src/bi-components-host.js` | `buildMcpAppDocument`, exported |
| `tests/mcp_app.test.mjs` | The connector against a fake application: batching, an error for one query only, timeout, theme |
| `docs/examples/mcp-app/` | New: server, README |
| `docs/guides/mcp-apps.md` | New page, in the navigation under "Go further": what it is, the two tools, the security model, the example |
| `docs/guides/generative-ai.md` | A paragraph and a link |
| `CHANGELOG.md` | One entry under "Added" |

## Steps

1. The finding: the four questions, answered with links, in the pull request. Stop and ask if an answer makes the design above impossible.
2. The smallest thing that works: a fixed dashboard, the example server, one application.
3. The connector in the library, with its tests.
4. The dashboard written by the model, validated.
5. Theme and height.
6. A second application, and the list of differences in the guide.
7. Documentation.

## Out of scope

- A hosted MCP server.
- The model reading the selection of the viewer ("what did I just click?"). Possible later: the interface can send its state to the conversation in some applications.
- The server in Python. After [item 3](03-python-package.md), a port is short.

## Done when

- In one chat application, asking for a dashboard shows it in the conversation, and a click on a bar filters the other charts.
- A dashboard with an unknown measure is not shown: the model receives the error and writes a second one.
- A query the user has no right to (a region outside their scope in the example) is refused by `run_queries`, whatever the dashboard does.
- The guide says which applications were tested, with dates.

## Rules of the repository

Read `CONTRIBUTING.md` first. What matters most for this task:

- Vanilla ES modules in `src/`, no build step needed to run them, no new runtime dependency. `npm run build` (esbuild, `scripts/build.mjs`) only bundles `src/` into `dist/`.
- A component never builds SQL and never imports a connector. It turns its attributes into a query (`buildQuerySpec` in `src/query_spec.js`), asks `window.dashboard.query(spec)`, and draws `{ rows, meta }`. Keep it that way.
- The same dashboard must work in the three setups: a static page (DuckDB-WASM, `src/connectors/duckdb-wasm.js`), your backend (`<source-api>`, `src/connectors/http-api.js`) and the sandbox (`embedDashboard`, `src/connectors/host-bridge.js` and `iframe-bridge.js`).
- A field added to the query must be accepted by `sanitizeSpec` in `src/connectors/host-bridge.js`, which builds a clean copy and drops what it does not know. Anything that touches the sandboxed frame or the validation of its queries must say which threat it addresses.
- Existing dashboards keep working: new attributes only, no change of a default.
- Code that can be tested without a browser goes in a pure module (no DOM, no CDN import), as `src/query_spec.js` and `src/format.js` do. `src/components/echarts.js` imports ECharts from a CDN and cannot be imported in Node.
- A change in behaviour comes with a test and a line in `CHANGELOG.md` (a new section above `## 1.4.0`).
- Documentation is in English, in short plain sentences. Every tag and attribute is listed in `docs/components.md`.

Checks to run before you finish:

```bash
npm test
```

```bash
npm install && npm install --no-save playwright && npx playwright install chromium && npm run test:e2e
```

```bash
pip install mkdocs-material mkdocs-redirects && mkdocs build --strict
```

[Back to the list](index.md)
