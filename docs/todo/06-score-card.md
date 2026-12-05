---
title: 6 · A richer score card
search:
  exclude: true
robots: noindex, nofollow
---

# 6 · A richer score card

Priority 6 of the [roadmap](index.md). Size: M. Needs [item 1](01-agent-reference.md), which is merged.

## Why

`<score-card>` (`src/components/score_cards.js`, 77 lines) shows a title, a value and, with `compare`, a badge with the variation. Three limits came out of the comparisons:

- `compare` only works with named measures. In `buildQuerySpec`, `period_comparison_method` exists only in the semantic branch. A static page on a Parquet file (`table="..."`) gets no variation at all. Evidence compares on any query.
- No trend. Streamlit's `st.metric` draws a small line under the value.
- No target, and green always means "up", which is wrong for costs or churn.

## Goal

```html
<!-- named measure -->
<score-card measure="revenue" compare="yoy" compare-label="vs last year" sparkline="month"></score-card>

<!-- SQL expression on a table -->
<score-card table="sales" measure="sum(revenue) as revenue" date-column="date"
            compare="prev_period" sparkline-by="date_trunc('month', date)"></score-card>

<!-- a target, and a measure where down is good -->
<score-card measure="revenue" target="1200000" target-label="Budget"></score-card>
<score-card measure="churn_rate" compare="mom" good="down"></score-card>
```

## Design

### 1. `compare` with `table="..."`

No change to the query format. In table mode the card sends a second query: the same one, with the period of comparison as `date_range`. The variation is computed in the browser from the two values.

- It needs a selected period (`dashboard.filters.getDateRange()`) and a date column (`date-column`, or the one the engine knows for the table). Without a period there is nothing to compare with: no badge, no error.
- A new pure module `src/periods.js` with `previousRange([start, end], method)`:
  - `yoy`: both dates one year earlier (29 February becomes 28);
  - `mom`: both dates one month earlier, clamped to the end of the month;
  - `prev_period`: the same number of days, ending the day before `start`.
- `compare` alone or `compare="auto"` follows the option of the page (`period_comparison_method`), as `choice()` does in `buildQuerySpec` for the semantic mode.
- The sandbox accepts it as it is: in table mode `sanitizeSpec` reads `date_range` from the query of the frame.
- The semantic mode does not change: the engine still returns `meta.comparisons`, read by `readDelta` (`src/format.js`).

### 2. `compare-label`

A short text after the badge: `+4.2 % vs last year`. Without it, nothing is added (today's rendering).

### 3. `good="down"`

Reverses the colors of the badge: a negative variation is green, a positive one red. Default `up`. `good="none"` draws the badge in a neutral color.

### 4. `sparkline`

A small line under the value, showing the measure over time, for the selected period.

- Semantic mode: `sparkline="month"` (or `day`, `week`, `quarter`, `year`; alone, it follows the `date_granularity` option, default `month`). The card sends a second query: the same measure, filters and period, with `date_granularity`. The time column is `meta.time_col` of the answer, as in `Chart.generate_html`.
- Table mode: `sparkline-by="date_trunc('month', date)"`, an expression used as the dimension of the second query, sorted ascending.
- Draw it as an inline SVG `<polyline>` (about 120 × 28 pixels, `stroke: var(--bic-primary)`, no axis, no point). `score_cards.js` does not import ECharts today: keep it that way, a card must stay light.
- Fewer than two points: draw nothing.
- A `<title>` in the SVG gives the first and last values, for screen readers and the tooltip.
- A pure function `sparklinePoints(values, width, height)` in `src/components/sparkline.js` returns the `points` attribute; nulls break the line.

### 5. `target`

- `target="1200000"`: under the value, a thin progress bar and "82 % of Budget" (`target-label`, default "target"). The bar is full and green from 100 %.
- The target is a number in the page for this version. A target that comes from the data is a second measure: out of scope here.

### Queries of one card

A card may now send up to three queries (value, comparison, sparkline). Override `get_data(spec)` in `ScoreCard` to send them together and return `{ rows, meta, previous, trend }`: with `<source-api>` they leave in one request.

Give each its own key (`{ key: `${this.uid}:previous` }`, `{ key: `${this.uid}:trend` }`). A connector drops the previous query of a key when a new one arrives (see `latest` in `src/connectors/iframe-bridge.js`), so three queries with the key of the component would cancel each other. A failed comparison or sparkline query must not hide the value: catch it and draw the card without that part.

`<simple-value>` keeps showing the value alone.

## Files

| File | Change |
|---|---|
| `src/periods.js` | New, pure: `previousRange` |
| `src/components/sparkline.js` | New, pure: `sparklinePoints` |
| `src/components/score_cards.js` | The five parts |
| `tests/periods.test.mjs`, `tests/sparkline.test.mjs` | New. Leap years, ends of months, a period of one day |
| `tests/e2e/pages/score_card.html`, `tests/e2e/run.mjs` | On `orders_sample.parquet`: the variation equals the one computed by two SQL queries; the sparkline has one point per month; `good="down"` swaps the classes |
| `src/manifest.js` | The new attributes. Required: `tests/manifest.test.mjs` fails when a component reads an attribute the manifest does not list |
| `docs/components.md` | Section "Score card" |
| `docs/guides/query-engine.md` | Section "A comparison": what a card asks in table mode |
| `docs/examples/sales-dashboard/` | Add `compare` and `sparkline-by` to its cards: the static example then shows them |
| `CHANGELOG.md` | One entry under "Added" |

## Out of scope

- `compare` with `table` on charts and tables. Same technique, another task.
- A target read from the data, a comparison with another measure.
- Gauges.

## Done when

- The four examples of "Goal" render; the second one in a static page, with no server.
- With no period selected, a card in table mode shows its value and no badge.
- A card without any of the new attributes renders exactly as before, and sends one query.
- In the sandbox, a card with `compare` and `sparkline` gets its three answers, also after a quick change of filter: a browser test changes the period twice in a row and checks the final values.
- With `<source-api>`, the three queries of a card leave in one request.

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
