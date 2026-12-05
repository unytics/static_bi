---
title: 4 · Several measures in a chart
search:
  exclude: true
robots: noindex, nofollow
---

# 4 · Several measures in a chart

Priority 4 of the [roadmap](index.md). Size: M. Needs [item 1](01-agent-reference.md), which is merged.

## Why

"Revenue and margin rate by month" and "orders against target" are among the first charts people ask for. A chart of BI Components takes one measure (`get multi_measures()` returns `false` in `src/components/base_chart.js`), so the answer today is a custom script. Evidence and Streamlit draw these with one tag. The prompt of the playground even has to say "One measure per chart".

The queries are ready: `<data-table measures="a, b">` already sends several measures, `compileSQL` selects them all, and the sandbox bridge already groups them (`slice` in `src/connectors/iframe-bridge.js`). The work is in the drawing.

## Goal

```html
<!-- two lines -->
<line-chart measures="revenue, gross_margin" granularity="month"></line-chart>

<!-- bars and a line, the line on its own axis -->
<bar-chart measures="revenue, margin_rate" by="month" lines="margin_rate" right-axis="margin_rate"
           formats="revenue:eur, margin_rate:pct"></bar-chart>

<!-- areas, stacked to 100 % -->
<area-chart measure="revenue" by="month" breakdown-by="channel" stacked="percent"></area-chart>

<!-- a target -->
<bar-chart measure="revenue" by="region" reference-line="100000" reference-label="Target"></bar-chart>
```

## Design

### Attributes

| Attribute | On | Meaning |
|---|---|---|
| `measures="a, b"` | `<line-chart>`, `<bar-chart>`, `<area-chart>`, `<generic-chart>` | One series per measure, named by its label (`meta.labels`) or its alias (`displayName`). `measure` keeps working. |
| `lines="b"` | `<bar-chart>` | The measures of this list are drawn as lines over the bars. |
| `right-axis="b"` | the same four | The measures of this list use a second value axis, on the right. |
| `formats="a:eur, b:pct"` | the same four | One format per measure, read with `parseFormats` (`src/format.js`), as `<data-table>` does. `format` still applies to all. |
| `stacked="percent"` | bars and areas | Each bar or point adds up to 100 %. `stacked` alone keeps its meaning. |
| `reference-line="100000"` | bars, lines, areas | A horizontal line at this value (vertical on a horizontal chart), with `reference-label`. Several values: `reference-line="80000, 100000"`. |
| `<area-chart>` | new tag | A `<line-chart>` whose series are filled. |

Rules to enforce, each with a clear error in the component (`set_state('error', ...)`):

- `measures` with several names and `breakdown-by` together: refuse. The message says to keep one of the two.
- `measures` on `<pie-chart>` and `<doughnut-chart>`: refuse.
- A name in `lines`, `right-axis` or `formats` that is not one of the measures: refuse.

Behaviour to keep or decide:

- Sorting: the default sort of a horizontal bar chart is its measure (`BarChart.default_sort`). With several, the first one.
- `compare` draws the comparison period as a dashed series today. With several measures, draw none: the legend would be unreadable. Say so in the documentation.
- Clicking a bar or a point still filters on the value of `by`, whichever series is clicked.
- The name of the value axis is hidden when there are several series (already the case). With `right-axis`, each axis takes the format of its first measure.
- The tooltip formats each value with the format of its series.

### `stacked="percent"`

Compute it in the browser, on the series that were just built: for each label, divide each value by the sum of the values of that label. Do not use the `normalized` field of the query: it divides by the total of the whole result, not of each label. The value axis goes from 0 to 1 with the `pct` format. The tooltip shows the share and the raw value.

### Where the code goes

`src/components/echarts.js` imports ECharts from a CDN, so nothing in it can be tested in Node. `Chart.generate_html` (about 130 lines) mixes two jobs: turning rows into series, and building the ECharts option. Split it:

- a new pure module `src/components/series.js` with `buildSeries(rows, { metrics, by, breakdown, labelKey, labels, comparison, lines, rightAxis, stacked })` returning `{ labels, series: [{ name, metric, kind, axis, values }] }`, and `toPercent(series)`. No ECharts, no DOM;
- `generate_html` calls it and maps the result to ECharts series (`type`, `yAxisIndex`, `areaStyle`, `markLine`).

Then:

- `get multi_measures()` returns `true` for the four tags, `false` for pies;
- in `src/manifest.js`, these tags get `measures` (type `measures`) and it joins the `requires` group of `measure`;
- `class AreaChart extends LineChart` and `customElements.define('area-chart', AreaChart)`;
- nothing to change in `src/query_spec.js`: `buildQuerySpec` already splits `measures` when `multi` is true. Check that `sort-by` on an alias still works with several measures.

## Files

| File | Change |
|---|---|
| `src/components/series.js` | New, pure |
| `src/components/echarts.js` | Several series, second axis, areas, reference lines, `<area-chart>` |
| `tests/series.test.mjs` | New: one measure (same output as before), several, with comparison, `lines`, `right-axis`, percent with nulls and zeros |
| `tests/e2e/pages/multi_measures.html`, `tests/e2e/run.mjs` | A page with the four examples of "Goal" on `tests/e2e/data/orders_sample.parquet`; check the number of series and axes, and that a click still filters |
| `src/manifest.js` | The new attributes and tag. Required: `tests/manifest.test.mjs` fails when a component reads an attribute the manifest does not list |
| `docs/components.md` | Sections "Bar chart" and "Line chart": the attributes, a live example of bars with a line; new section "Area chart" |
| `docs/examples/playground/core/system_prompt.md` | Replace "One measure per chart" by the new line of syntax |
| `CHANGELOG.md` | One entry under "Added" |

## Steps

1. Extract `buildSeries` without changing any behaviour. The existing browser tests must pass unchanged.
2. Several measures on lines and bars.
3. `lines` and `right-axis`.
4. `<area-chart>` and `stacked="percent"`.
5. `reference-line`.
6. Documentation, with screenshots in light and dark themes in the pull request.

## Out of scope

- Scatter plots, histograms, heatmaps, maps.
- A measure per breakdown value (small multiples). `<bar-chart-grid>` covers a part of it.
- A reference line computed by the engine (an average, a target measure).

## Done when

- The four examples of "Goal" render in the three setups: the static page of the browser tests, `tests/e2e/pages/source_api.html` adapted, and one sandbox example.
- A dashboard written for 1.4 looks the same, pixel for pixel, in the existing browser tests.
- `measures="a, b"` with `breakdown-by` shows an error that names both attributes.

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
