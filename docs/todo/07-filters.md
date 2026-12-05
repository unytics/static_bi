---
title: 7 · More filters
search:
  exclude: true
robots: noindex, nofollow
---

# 7 · More filters

Priority 7 of the [roadmap](index.md). Size: M. Start after [item 6](06-score-card.md) is merged: it creates `src/periods.js`, which this item extends. The four parts are independent.

## Why

The two filter tags (`src/components/filters.js`, 348 lines) cover the basics: a period with presets and two date inputs, and a list, segmented buttons or a toggle on a dimension or an option. The comparisons with Evidence, Mosaic and Streamlit show four everyday needs they do not cover:

- "Last month" and "this quarter". The presets are a number of days, month to date and year to date (`range_of` in `DateRangeFilter`).
- Choosing which measure a chart shows.
- Finding a value in a list of several hundred.
- A list of cities that follows the selected country. The values of a `<ui-filter>` are asked without any filter (`filters: null` in `load_choices`).

## Goal

```html
<date-range-filter presets="last_month, this_quarter, last_quarter, ytd, last_year, all" default="last_month"></date-range-filter>

<ui-filter option="metric" type="segmented" options="revenue:Revenue, orders:Orders, margin_rate:Margin" default="revenue"></ui-filter>
<line-chart measure-option="metric" granularity="month"></line-chart>

<ui-filter dimension="store" searchable></ui-filter>

<ui-filter dimension="country"></ui-filter>
<ui-filter dimension="city" depends-on="country"></ui-filter>
```

## Design

### 1. Calendar periods

New presets, next to the existing ones (`all`, `<N>d`, `mtd`, `ytd`), all computed in UTC from `max` or today, as `range_of` does:

| Preset | Range | English label | French label |
|---|---|---|---|
| `today` | today | Today | Aujourd'hui |
| `yesterday` | yesterday | Yesterday | Hier |
| `wtd` | Monday of this week to today | Week to date | Semaine en cours |
| `last_week` | Monday to Sunday of the previous week | Last week | Semaine dernière |
| `this_month` | alias of `mtd` | | |
| `last_month` | first to last day of the previous month | Last month | Mois dernier |
| `qtd`, `this_quarter` | first day of the quarter to today | Quarter to date | Trimestre en cours |
| `last_quarter` | the previous quarter, whole | Last quarter | Trimestre dernier |
| `this_year` | alias of `ytd` | | |
| `last_year` | 1 January to 31 December of the previous year | Last year | Année dernière |
| `<N>m` | the last N months, ending today | Last N months | N derniers mois |

- Move the computation to a pure function `presetRange(preset, today)` in `src/periods.js`, created by [item 6](06-score-card.md). `range_of` calls it.
- A label can be given in the attribute, as for `options`: `presets="last_month:Previous month, ytd"`.
- An unknown preset is ignored with a `console.warn`, not shown as a broken entry.
- The default list (`all,7d,30d,90d,365d,mtd,ytd`) does not change.

### 2. `measure-option`: a measure chosen by the viewer

Options of the page already exist: `<ui-filter option="...">` calls `dashboard.filters.setOption`, and components render again when an option changes. `granularity` and `compare` already follow an option when left empty (`choice()` in `src/query_spec.js`).

- New attributes on every chart, value and table: `measure-option="metric"`. Add `measure-option` to the `requires` group of `measure` in `src/manifest.js`, so a tag with `measure-option` alone is valid. The measure is the value of that option. While the option has no value, `measure` is used if present; otherwise the component waits in its loading state.
- Same for `by-option` and `breakdown-by-option`, so a viewer can also choose the dimension.
- Implement it in `buildQuerySpec`: it receives `state.options` already. Resolve the three attributes at the top of the function, before `rawMeasures` and `dimensions` are read. `ChartElement.by` (`src/components/base_chart.js`) is used for the click that filters: it must return the resolved dimension too.
- With `table="..."`, the option holds an SQL expression (`options="sum(revenue) as Revenue, count(*) as Orders"`). In the sandbox it is checked like any expression, since it arrives in the query.
- The title of a `<score-card>` and the axis names follow the chosen measure with no extra work: they come from the query.

### 3. `searchable`: find a value in a long list

- On `<ui-filter type="select">` (the default type). Replaces the native `<select>` by a text input with a list under it, filtered while typing on the label, ignoring case and accents.
- Keyboard: arrows move, Enter selects, Escape closes. Roles `combobox` and `listbox`, `aria-activedescendant`, `aria-expanded`.
- With `multiple`, the selected values show as removable chips.
- Above 200 values, draw only the first 200 matches.
- Read how the control is built in `UiFilter.init` and styled in `CSS` at the top of the file. Use the theme variables.

### 4. `depends-on`: values that follow other filters

- `depends-on="country"` or `depends-on="country, brand"`: the query that reads the values (`load_choices`) carries the current filters on these dimensions instead of `filters: null`.
- The filter reloads its values when one of them changes: extend `reloads_on(change)`.
- When the selected value is no longer in the new list, the filter clears its dimension (`filters.set(dimension, null)`), once, after the values are loaded.
- `depends-on="*"` means every other filter and the period.
- A filter must never depend on its own dimension: remove it from the list.

### A bug to fix on the way

Found while building [item 8](08-url-state.md), present before it. A page with two `<ui-filter dimension="...">` that both have `default` logs `TypeError: Cannot read properties of undefined (reading 'querySelectorAll')`: the default of the second fires `update()` on the first while its control is still loading. Reproduce it in a browser test first, then make `update()` wait for (or skip until) the control is built.

## Files

| File | Change |
|---|---|
| `src/periods.js` | Extended: `presetRange` |
| `src/query_spec.js` | `measure-option`, `by-option`, `breakdown-by-option` |
| `src/components/base_chart.js` | `get by()` resolves `by-option` |
| `src/components/filters.js` | Presets, `searchable`, `depends-on` |
| `tests/periods.test.mjs` | Every preset on fixed dates: a Monday, a 31 March, a 1 January, a 29 February |
| `tests/query_spec.test.mjs` | The three `*-option` attributes, with and without a value in the options |
| `tests/e2e/pages/filters.html`, `tests/e2e/run.mjs` | Switch the measure and read the chart; type in a searchable filter and select with the keyboard; choose a country and read the cities |
| `src/manifest.js` | The new attributes. Required: `tests/manifest.test.mjs` fails when a component reads an attribute the manifest does not list |
| `docs/components.md` | Sections "Period", "Dimension filter", "Option of the page", and `measure-option` in "Common attributes" |
| `docs/examples/playground/core/system_prompt.md` | The new presets and one line for the measure switch |
| `CHANGELOG.md` | One entry under "Added" |

## Out of scope

- Filters that are not equalities: a range of numbers (slider), "contains" on a text, an interval selected on a chart. A filter is a value or a list of values everywhere today (`sanitizeFilters` in `src/connectors/host-bridge.js`, `whereClause` in `src/connectors/sql_compiler.js`, every server). Changing that needs its own design.
- A calendar with two months side by side. The two native date inputs stay.
- Weeks that start on Sunday.

## Done when

- The four examples of "Goal" work in the three setups.
- `last_month` on 31 March gives 1 to 28 or 29 February.
- A dashboard written for 1.4 behaves the same.
- The searchable filter can be used with the keyboard alone.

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
