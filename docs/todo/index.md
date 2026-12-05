---
title: Roadmap
search:
  exclude: true
robots: noindex, nofollow
---

# Roadmap: the ten next developments

This list comes from the four comparison pages ([Evidence](../compare/evidence.md), [Mosaic](../compare/mosaic.md), [Streamlit](../compare/streamlit.md), [nao](../compare/nao.md)). Each of them ends with what the other product has and BI Components does not. The ten items below are the gaps that came back most often, ordered by priority.

No page of the site links here. Each item has its own page, written as a brief: give the page to a coding agent, it holds the context, the design, the files to change, the tests and what "done" means.

## How the order was decided

1. **What the promise depends on comes first.** BI Components is made for dashboards written by a model. A model needs a reference it can read and a way to know its dashboard is wrong before a person sees it. All four products have some of this; BI Components has none.
2. **Then what blocks adoption.** Most teams that would embed a dashboard have a Python backend. Today they copy a 250-line example.
3. **Then what a viewer misses in the first five minutes**: a chart with two measures, a table with totals, a key figure with a trend, a period such as "last month".
4. **Then what makes a dashboard travel**: a link to a filtered view, a CSV, a place inside Claude or ChatGPT.
5. **A dependency goes before what needs it**: the manifest (1) is used by the validator (2), and every item that adds an attribute declares it there.

## The list

| # | Development | Asked by the comparison with | Size | Needs |
|---|---|---|---|---|
| 1 | [A reference a model can read](01-agent-reference.md): manifest of tags and attributes, `llms.txt` | Evidence, Mosaic, Streamlit, nao | S | |
| 2 | [A validator](02-validator.md): the errors of a dashboard, before it is shown | Evidence, Mosaic, Streamlit, nao | M | 1 |
| 3 | [A Python package](03-python-package.md): answer the queries without copying an example | Evidence, Streamlit, nao | L | |
| 4 | [Several measures in a chart](04-multi-measure-charts.md): combined bars and lines, areas, reference lines | Evidence, Streamlit | M | 1 |
| 5 | [A richer data table](05-data-table.md): totals, search, pages, bars and colors in cells | Evidence, Mosaic, Streamlit, nao | M | 1 |
| 6 | [A richer score card](06-score-card.md): trend line, target, comparison on any table | Evidence, Streamlit | M | 1 |
| 7 | [More filters](07-filters.md): calendar periods, measure switch, searchable and dependent lists | Evidence, Mosaic, Streamlit | M | 1, 6 |
| 8 | [The selection in the address](08-url-state.md): share a filtered view | Evidence, Streamlit | S | 1 |
| 9 | [Export](09-export.md): CSV of a component, chart as an image | Evidence, Streamlit, nao | M | 1 |
| 10 | [MCP Apps](10-mcp-app.md): a dashboard inside Claude or ChatGPT | nao, Streamlit | L | |

Sizes: S is about a day for an agent with a review, M two to three days, L a week.

## Why each one

### 1 · A reference a model can read

Evidence ships a documentation server for agents, Mosaic a JSON Schema and `llms.txt`, Streamlit `llms.txt` and skills, nao the rules of its agent. In BI Components the only text written for a model is the prompt of the playground, kept by hand. An attribute added to a component reaches no model until someone edits that prompt. One manifest, generated files, and a test that fails when a component reads an attribute the manifest does not know. Small, and the next two items build on it. [Brief](01-agent-reference.md)

### 2 · A validator

The gap named by all four comparisons. `evidence validate`, `nao test`, Streamlit's `AppTest` and the schema of Mosaic all answer "is this correct?" without a person looking. A dashboard written by a model fails today in the worst way: a red box in the place of a chart, in front of the viewer, or a tag the browser ignores silently. With a validator the loop is: generate, validate, give the errors back to the model, show only what passes. [Brief](02-validator.md)

### 3 · A Python package

Setups 2 and 3 need a server that checks each query, applies the rights of the user and runs it. The JavaScript side has `validateTableSpec`, `restrictFilters` and `compileSQL`. The Python side has an example to copy, with no SQL compiler. Streamlit and nao are `pip install` away, and data teams write Python. This is also where security mistakes are made: a copied validator ages, a package gets fixes. [Brief](03-python-package.md)

### 4 · Several measures in a chart

"Revenue and margin rate by month" is one of the first charts anyone asks for, and the answer today is a custom script. Evidence and Streamlit draw it with one tag. The queries already carry several measures (tables use them), so the work is in the drawing. [Brief](04-multi-measure-charts.md)

### 5 · A richer data table

All four products have a better table. Totals come first: a viewer adds the column up by eye, and a total of ratios computed in the browser would be wrong, so the engine must compute it. Search, pages and bars in cells make a table of two hundred rows usable. [Brief](05-data-table.md)

### 6 · A richer score card

A key figure alone says little: is it going up, is it on target? Streamlit's `st.metric` has a trend line, Evidence's `BigValue` a comparison on any query. In BI Components the comparison only works with named measures, so a static page on a Parquet file has none. [Brief](06-score-card.md)

### 7 · More filters

The period filter knows "last 30 days" but not "last month" or "this quarter", which is how people read a report. There is no way to switch the measure of a chart, a list of 500 values cannot be searched, and the cities offered do not follow the selected country. [Brief](07-filters.md)

### 8 · The selection in the address

Evidence and Streamlit keep the filters in the address, so a link shows the same view to a colleague. In BI Components a reload loses the selection. The sandbox makes it less obvious, because a frame cannot read the address: the Host does it, with two functions. [Brief](08-url-state.md)

### 9 · Export

"Can I get this in Excel?" is the question every dashboard gets. The three other tools that show tables export them. The sandbox blocks downloads by design, so the frame asks the Host, which decides. [Brief](09-export.md)

### 10 · MCP Apps

nao shows its charts inside Claude and ChatGPT through MCP Apps, and Streamlit has an agent API. A dashboard of BI Components is already an HTML fragment made for a sandboxed frame with no network: the format fits. This is last because it is the most exploratory and the specification still moves. [Brief](10-mcp-app.md)

## Not in the ten

Seen in the comparisons, left for later:

- **Selecting an interval on a chart** (a brush on a time axis, as Mosaic does) and filters on a range of numbers. Filters are equalities today; ranges change the query format and its validation in every engine.
- **A cache and one query for identical components.** Mosaic does both. Worth it once dashboards are large.
- **New chart types**: scatter, heatmap, histogram, map, funnel. Custom scripts cover them for now.
- **A chart described in JSON** (an ECharts option in an attribute), safer than a script for a model.
- **Automatic refresh**, **alternative text for charts**, **Arrow instead of JSON rows**.
- **Subtotals, pivot and trend lines in table cells.**

## Not planned

What the comparison pages list as choices, not gaps: a hosted service, a notebook, connectors to warehouses, an agent that writes SQL, a visual editor.
