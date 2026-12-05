---
title: 9 · Export
search:
  exclude: true
robots: noindex, nofollow
---

# 9 · Export

Priority 9 of the [roadmap](index.md). Size: M. Needs [item 1](01-agent-reference.md), which is merged.

## Why

"Can I get this in Excel?" is asked of every dashboard. Evidence, Streamlit and nao export the data of a table and the image of a chart. BI Components exports nothing, and its sandbox makes it harder: a frame with `sandbox="allow-scripts"` cannot start a download (that needs `allow-downloads`, which `embedDashboard` does not give, on purpose).

## Goal

```html
<data-table by="store" measures="revenue, margin_rate" download></data-table>
<bar-chart measure="revenue" by="region" download="csv, png"></bar-chart>
```

A small button appears at the top right of the component when the pointer is over it or it has the focus. It downloads what the component shows.

A Host decides whether sandboxed dashboards may download:

```js
embedDashboard(container, { html, resolveQuery, downloads: true });
```

## Design

### The attribute

`download` on charts, tables and score cards. Alone, it offers every format the component has: `csv` for all, `png` for charts. `download="csv"` offers only that one. One format: the button downloads at once. Several: it opens a menu of two entries.

The button lives in the shadow DOM built by `ChartElement.init_html` (`src/components/base_chart.js`), in the same row as the title. It is a real `<button>` with an `aria-label` ("Download", "Télécharger" with `t()`), hidden while the component is loading, empty or in error.

### CSV

A pure function `toCsv(rows, columns, { labels })` in a new `src/export.js`:

- the columns in the order the component shows them: dimensions, attributes, measures (as `DataTable.generate_html` computes `declared`). For a chart with `breakdown-by`, the long rows as the engine returned them;
- the header uses `meta.labels` or `displayName`, as the table header does;
- raw values, not formatted ones: `1234.5`, not `€1,235`. Dates as `YYYY-MM-DD`. Nulls as empty;
- quotes, commas and line breaks escaped by the usual CSV rules; `\r\n` line ends; a UTF-8 byte order mark first, so Excel reads accents;
- a text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe. The threat: a value in the data such as `=HYPERLINK(...)` runs as a formula when the file is opened in a spreadsheet (CSV injection). Numbers are not touched, so `-12` stays a number.

The rows are those of the last answer (`this.last_result`): what the component shows, bounded by `limit`. No new query. The file name is the title of the component, or its measure, made safe by a pure `fileName(text, extension)` (letters, digits, `-`, `_`; 80 characters at most).

### PNG

For charts, `this.chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor })` of ECharts, with the background of the theme (`--bic-bg`, see `cssColor` in `src/components/echarts.js`): the charts are transparent, and a transparent PNG pasted in a dark slide is unreadable.

### Who starts the download

Components never download by themselves. They call a new method of the dashboard:

```js
await this.dashboard.download({ name: 'revenue-by-region.csv', type: 'text/csv', content });
```

`content` is a string: the CSV text, or the data URL of the image. `createDashboard` (`src/dashboard.js`) exposes `download` only when the engine has one, and a component shows its button only when `this.dashboard.download` exists. So a connector that cannot download shows no button, and a custom connector keeps working unchanged.

- **In a page** (`duckdb-wasm.js`, `http-api.js`): a shared helper `saveFile({ name, type, content })` in `src/export.js` makes a `Blob`, an `<a download>` and clicks it.
- **In a sandboxed frame** (`iframe-bridge.js`): the frame cannot download. It posts a new message `DOWNLOAD_REQ { name, type, content }` to the Host. `download` is exposed in the frame only when the Host said it accepts them: add `capabilities: { downloads: true }` to the payload of `STATE_SYNC`.
- **The Host** (`HostBridge` in `src/connectors/host-bridge.js`): a new option `downloads`, in `BRIDGE_OPTIONS`. `false` by default: nothing changes for existing Hosts. `true` saves the file with `saveFile`. A function `downloads(file)` lets the Host do something else (send it to its own export service, log it) and returning `false` refuses.

### What the Host checks, and why

The dashboard in the frame is untrusted. It only holds data the viewer may see (the Host answered each query), so a download leaks nothing new to the viewer. The threats are a dashboard that drops files on the viewer's disk without being asked, files that are not what they claim, and very large messages. The Host therefore:

- accepts only `text/csv` and `image/png`, and checks the content matches: a PNG must be a `data:image/png;base64,` URL whose decoded bytes start with the PNG signature; a CSV is saved as text, with the type `text/csv`, whatever it contains;
- rebuilds the name with `fileName` and forces the extension from the type. The frame never chooses an extension;
- refuses a content above 20 MB;
- accepts at most one download per second and five per minute per dashboard; the rest is dropped with a call to `onRuntimeError`;
- ignores `DOWNLOAD_REQ` entirely when `downloads` is not set.

A frame cannot prove that the viewer clicked. The rate limit is the answer to that, and the reason `downloads` is off unless the Host asks. Write this in `docs/guides/security.md`.

## Files

| File | Change |
|---|---|
| `src/export.js` | New: `toCsv`, `fileName` (pure), `saveFile` |
| `src/dashboard.js` | `download`, present when the engine has it |
| `src/components/base_chart.js` | The button, `download_formats`, `export_csv()` |
| `src/components/echarts.js` | `png` |
| `src/connectors/duckdb-wasm.js`, `http-api.js` | `download: saveFile` in their engine |
| `src/connectors/iframe-bridge.js` | `DOWNLOAD_REQ`, `capabilities` |
| `src/connectors/host-bridge.js` | The `downloads` option and the checks |
| `tests/export.test.mjs` | Quoting, byte order mark, formula cells, numbers untouched, file names |
| `tests/host_bridge.test.mjs`, `tests/iframe_bridge.test.mjs` | Refused when the option is off; wrong type; fake PNG; too large; rate limit; name rebuilt |
| `tests/e2e/pages/export.html`, `tests/e2e/run.mjs` | Playwright's `page.waitForEvent('download')`: the CSV of a table in a page, and of a sandboxed table with `downloads: true`; no button with `downloads` off |
| `src/manifest.js` | The attribute. Required: `tests/manifest.test.mjs` fails when a component reads an attribute the manifest does not list |
| `docs/components.md` | `download` in "Common attributes" |
| `docs/guides/api.md` | `downloads` in the options of `embedDashboard`; `DOWNLOAD_REQ` in the table of messages; `dashboard.download` |
| `docs/guides/security.md` | The paragraph above |
| `CHANGELOG.md` | One entry under "Added" |

## Steps

1. `src/export.js` and its tests.
2. The button and CSV in a page.
3. PNG.
4. The sandbox: message, option, checks, tests. Review this part as security code.
5. Documentation.

## Out of scope

- Every row of a table beyond `limit`. It needs a query the engine streams, and a decision of the server.
- Excel files, PDF, a print layout of the whole dashboard.
- A snapshot of the dashboard as one HTML file with its data.
- Copy to the clipboard. A sandboxed frame has no clipboard permission either; same route through the Host if it is wanted later.

## Done when

- The two examples of "Goal" download a CSV that opens in a spreadsheet with accents right and numbers as numbers.
- A cell `=1+1` in the data is a text in the spreadsheet.
- A sandboxed dashboard downloads only when the Host passed `downloads`, and a script in the frame that posts 100 `DOWNLOAD_REQ` saves at most five files.
- Components without `download` render exactly as before.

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
