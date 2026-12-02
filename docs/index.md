---
hide:
  - navigation
  - toc
---

<div class="hero" markdown>
<div markdown>
<span class="hero__eyebrow">Open source · no build step</span>

# Dashboards your LLM can write, and your app can <em>safely</em> run

**BI Components** are HTML tags for dashboards (`<score-card>`, `<bar-chart>`, `<data-table>`…). Use them to:

1. **Let a language model build dashboards for your users, safely.** It writes a few lines of HTML; your app runs them in a sandbox and checks every query against the viewer's access rights.
2. **Turn a static HTML page into a dashboard**, with no backend and no build step.

<div class="hero__actions" markdown>
[Open the playground](https://unytics.io/bi-components/examples/playground/){ .md-button .md-button--primary }
[Get started](get_started.md){ .md-button }
</div>

<p class="hero__more"><a href="generative_ai/">Read the generative AI guide →</a></p>

<ul class="hero__points">
  <li>Sandboxed by design</li>
  <li>Semantic layer or direct queries</li>
  <li>Runs in a static page too</li>
</ul>
</div>
<a class="hero__shot" href="https://unytics.io/bi-components/examples/playground/" title="Open the playground"><img src="assets/playground.png" alt="The playground: a conversation on the left, the dashboard it produced on the right"></a>
</div>

<br>

## A dashboard is a few lines of HTML

This is the whole source of the dashboard below. It is live: click a bar to filter the rest, `Ctrl` / `Cmd` + click to select several.

=== "Result"

    <source-table
      name="orders"
      url="examples/data/orders.csv"
      date-column="date">
    </source-table>

    <div class="grid cards" markdown>

    -   <score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>

    -   <score-card title="Orders" table="orders" measure="count(*)" format="int"></score-card>

    -   <score-card title="Average order" table="orders" measure="avg(revenue)" format="eur"></score-card>

    </div>

    <div class="grid" markdown>

    <bar-chart table="orders" measure="sum(revenue)" by="country" order_by="sum(revenue) desc" format="eur" height="300px"></bar-chart>

    <line-chart table="orders" measure="sum(revenue)" by="date_trunc('month', date)" breakdown-by="channel" format="eur" height="300px"></line-chart>

    </div>

=== "HTML"

    ``` html
    <source-table name="orders" url="orders.csv" date-column="date"></source-table>

    <score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>
    <score-card title="Orders" table="orders" measure="count(*)" format="int"></score-card>
    <score-card title="Average order" table="orders" measure="avg(revenue)" format="eur"></score-card>

    <bar-chart table="orders" measure="sum(revenue)" by="country" order_by="sum(revenue) desc" format="eur"></bar-chart>
    <line-chart table="orders" measure="sum(revenue)" by="date_trunc('month', date)" breakdown-by="channel" format="eur"></line-chart>

    <script type="module" src="https://unytics.io/bi-components/src/connectors/duckdb-wasm.js"></script>
    <script type="module" src="https://unytics.io/bi-components/src/components/source_tables.js"></script>
    <script type="module" src="https://unytics.io/bi-components/src/components/echarts.js"></script>
    <script type="module" src="https://unytics.io/bi-components/src/components/score_cards.js"></script>
    ```

No build step, no framework: the page above queries a CSV file with [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) inside your browser.

<br>

## Made for generated dashboards

<div class="grid cards" markdown>

-   **A grammar a model gets right**

    A dozen declarative tags and a handful of attributes. The [system prompt](generative_ai.md#the-system-prompt) that teaches them fits on one screen.

-   **A sandbox for what it writes**

    Generated HTML and JavaScript run in an isolated frame with no network access. They cannot read your application, its cookies or its tokens.

-   **A semantic layer, or direct queries**

    Give the model the names of your measures (`revenue`, `margin_rate`), or let it write SQL expressions on tables you expose. Either way your application checks every request before it runs.

-   **The viewer's rights, always**

    Every query is validated and answered by your application, which applies row-level security for the person looking at the dashboard.

-   **Custom charts, contained**

    When no component fits, the model writes a script with ECharts and the same data access as the components. It runs in the same sandbox.

-   **Errors that correct themselves**

    A refused query shows its reason in the component. Send that text back to the model and the next version is fixed.

</div>

The [playground](https://unytics.io/bi-components/examples/playground/) shows the result: a chat on the left, the dashboards it produced on the right, and the HTML behind each of them.

<br>

## Two ways to run the same components

| | Where queries run | Use it for |
|---|---|---|
| **Standalone** | In the browser, with DuckDB-WASM, on Parquet / CSV / JSON files | Static sites, documentation, reports, data apps without a backend. [Get started](get_started.md) |
| **Embedded in your application** | In your backend, through a sandboxed frame and a small Host | Dashboards generated or written by your users, on your own engine and access rules. [Embed in your app](integrations.md) |

<br>

## Open source

BI Components is MIT licensed, on [GitHub](https://github.com/unytics/bi-components), and made by [Unytics](https://unytics.io). It is built on [Apache ECharts](https://echarts.apache.org/), [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) and standard [Web Components](https://developer.mozilla.org/en-US/docs/Web/API/Web_Components).

<script type="module" src="src/connectors/duckdb-wasm.js"></script>
<script type="module" src="src/components/source_tables.js"></script>
<script type="module" src="src/components/echarts.js"></script>
<script type="module" src="src/components/score_cards.js"></script>
