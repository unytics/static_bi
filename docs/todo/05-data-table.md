---
title: 5 · A richer data table
search:
  exclude: true
robots: noindex, nofollow
---

# 5 · A richer data table

Priority 5 of the [roadmap](index.md). Size: M. Needs [item 1](01-agent-reference.md), which is merged. The five parts below are independent: one pull request each is fine.

## Why

`<data-table>` (`src/components/datatable.js`, 113 lines) shows rows, sorts on a click of a header and filters the page on a click of a row. Evidence, Mosaic, Streamlit and nao all have more: totals, search, pages, bars or colors in cells. A table is where a viewer goes to check a number, and a table of two hundred rows without a total or a search box does not help.

## Goal

```html
<data-table by="store" attributes="city" measures="revenue, margin_rate, growth"
            totals search page-size="20"
            bars="revenue" heatmap="margin_rate" deltas="growth"
            sort-by="revenue" limit="500"></data-table>
```

## Design

### 1. `totals`: a total row computed by the engine

A total must not be computed in the browser: the sum of a column of rates is wrong, and the table may show only the first rows of the result (`limit`).

- When `totals` is present, the table sends a second query: the same one without `dimensions`, `attributes`, `sort_by` and `limit`. It returns one row. Both go through `this.dashboard.query` at the same time; with `<source-api>` they leave in the same request.
- Give the second query its own key: `this.dashboard.query(spec, { key: `${this.uid}:totals` })`. A connector drops the previous query of a key when a new one arrives (see `latest` in `src/connectors/iframe-bridge.js`), so two queries with the key of the component would cancel each other.
- The row is drawn in a `<tfoot>`, sticky at the bottom as the header is at the top, with "Total" (`t('Total', 'Total')`) in the first column.
- The filters of the page apply to it as to the rows. The table excludes the filter on its own `by` from its query (`excludeOwnFilter` in `buildQuerySpec`), so the total does too: it is the total of what the table shows.
- If the total query fails, the rows are still shown, without the total row.

Override `get_data(spec)` in `DataTable` to run both and return `{ rows, meta, totals }`. Note that `render` in `base_chart.js` only asks again when the query changed: the totals follow the same rule since both derive from the same spec.

### 2. `search`: a search box

- A text input above the table. It filters the rows already loaded, in the browser, on the text of every cell as displayed, ignoring case and accents (`normalize('NFD')`).
- When the result was cut by `limit` (the number of rows equals the limit), show under the table: "Search covers the first 500 rows".
- The search text is local to the table. It is not a filter of the page.

### 3. `page-size="20"`: pages

- Shows the rows by pages of this size, with previous and next buttons and "1–20 of 143".
- The pages are made in the browser from the loaded rows. `limit` still bounds what is asked from the engine. No new field in the query.
- Sorting on a header asks the engine again (already the case) and goes back to the first page. The total row stays visible on every page.

### 4. `bars`, `heatmap`, `deltas`: cells that read at a glance

Each takes a list of measures, by name or alias.

| Attribute | Drawing |
|---|---|
| `bars="revenue"` | A horizontal bar behind the number, its length is the value over the largest absolute value of the column. Negative values go left of a center line. Color: `var(--bic-primary)` at 25 %. |
| `heatmap="margin_rate"` | The background of the cell goes from transparent (smallest value) to `var(--bic-primary)` at 45 % (largest). |
| `deltas="growth"` | The value with its sign, in `var(--bic-success)` when positive and `var(--bic-error)` when negative, as the badge of `<score-card>` does. |

Use the theme variables only, so the cells follow light and dark themes. The scales are computed on the loaded rows, never on the total row.

### 5. Smaller things in the same file

- Numbers of the comparison: with `compare`, a table in semantic mode receives `meta.comparisons`; show the variation as a `deltas` column named "Δ" next to its measure. Use `readDelta` from `src/format.js`.
- `max-height` is read but not documented: document it.

### Where the code goes

Keep `datatable.js` for the DOM. Put what can be tested without a browser in a new pure module `src/components/table_helpers.js`: `totalsSpec(spec)`, `searchRows(rows, columns, text, format)`, `pageOf(rows, page, size)`, `columnScale(rows, column)`.

The row index used for the click (`data-index`, `this.row_values`) must keep pointing at the right row once the rows are searched and paged: build `row_values` from the rows actually drawn.

## Files

| File | Change |
|---|---|
| `src/components/table_helpers.js` | New, pure |
| `src/components/datatable.js` | The five parts |
| `tests/table_helpers.test.mjs` | New |
| `tests/e2e/pages/data_table.html`, `tests/e2e/run.mjs` | Total equals what DuckDB returns for the whole table; search narrows the rows; next page; a click on a row of page 2 filters on the right value |
| `src/manifest.js` | The new attributes. Required: `tests/manifest.test.mjs` fails when a component reads an attribute the manifest does not list |
| `docs/components.md` | Section "Data table": the attributes and one live example with all of them |
| `docs/guides/query-engine.md` | Under "What each component expects": the total query (no dimension, one row) |
| `CHANGELOG.md` | One entry under "Added" |

## Out of scope

- Subtotals by group and pivot tables. They need a new query shape; see "Not in the ten" of the [roadmap](index.md).
- Loading more rows from the engine while scrolling. It needs an `offset` in the query and in every engine.
- Trend lines in cells, links and images in cells.
- CSV download: it is [item 9](09-export.md).

## Done when

- The example of "Goal" works in the three setups.
- The total of a rate (`sum(margin) / sum(revenue)` in table mode) is the rate of the whole, not the sum of the rows: a browser test proves it.
- A table without any of the new attributes renders exactly as before.
- With a filter set by clicking a row of the table, the total does not change (own filter excluded), and it changes when another component filters.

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
