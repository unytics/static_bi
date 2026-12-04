---
hide:
  - navigation
  - toc
---

<div class="hero" markdown>
<div markdown>
<span class="hero__eyebrow">Open source · no build step</span>

# <span class="hero__keep">AI-generated dashboards,</span> <span class="hero__keep"><em>safe</em> to embed</span>

**BI Components** are HTML tags like `<bar-chart>`. Write a dashboard by hand, or let a language model write it for your users: it runs in a sandbox, on your data, with the rights of the person looking at it.

<div class="hero__actions" markdown>
[Open the playground](https://unytics.io/bi-components/examples/playground/){ .md-button .md-button--primary }
[Get started](guides/index.md){ .md-button }
</div>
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

    <div class="grid cards kpis" markdown>

    -   <score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>

    -   <score-card title="Orders" table="orders" measure="count(*)" format="int"></score-card>

    -   <score-card title="Average order" table="orders" measure="avg(revenue)" format="eur"></score-card>

    </div>

    <div class="grid" markdown>

    <bar-chart table="orders" measure="sum(revenue)" by="country" sort-by="sum(revenue) desc" format="eur" height="300px"></bar-chart>

    <line-chart table="orders" measure="sum(revenue)" by="date_trunc('month', date)" breakdown-by="channel" format="eur" height="300px"></line-chart>

    </div>

=== "HTML"

    ``` html
    <source-table name="orders" url="orders.csv" date-column="date"></source-table>

    <score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>
    <score-card title="Orders" table="orders" measure="count(*)" format="int"></score-card>
    <score-card title="Average order" table="orders" measure="avg(revenue)" format="eur"></score-card>

    <bar-chart table="orders" measure="sum(revenue)" by="country" sort-by="sum(revenue) desc" format="eur"></bar-chart>
    <line-chart table="orders" measure="sum(revenue)" by="date_trunc('month', date)" breakdown-by="channel" format="eur"></line-chart>

    <script src="https://unytics.io/bi-components/dist/bi-components.js" defer></script>
    ```

No build step, no framework, nothing to install. The tags describe *what* to show; where the data comes from is a separate choice, and there are three.

<br>

## Three ways to use it

The same tags work in three setups. Which one you need depends on **who writes the dashboard** and **where the data is**.

<div class="grid cards setups" markdown>

-   <span class="setup__tag">1 · Static page</span>

    **You write the dashboard. The data is a file.**

    The browser downloads a CSV, Parquet or JSON file and queries it locally with DuckDB-WASM. The file can be public, or served to each viewer with their own rows. No query server.

    ``` html
    <source-table name="orders" url="orders.csv">
    ```

    For reports, documentation, prototypes, a dashboard per customer. The dashboard above works this way.

    [Guide](guides/static-page.md) · [Example](https://unytics.io/bi-components/examples/sales-dashboard/)

-   <span class="setup__tag">2 · Your backend</span>

    **You write the dashboard. The data stays on your server.**

    The components send their queries to one endpoint of your API, which answers with the rights of the signed-in user. Named measures, SQL expressions or named queries: it accepts those you choose.

    ``` html
    <source-api url="/api/queries">
    ```

    For the dashboards of your own product, on your own engine and access rules.

    [Guide](guides/backend.md) · [Example](examples/fastapi-direct.md)

-   <span class="setup__tag setup__tag--accent">3 · Sandbox</span>

    **A model or your users write the dashboard.**

    Untrusted HTML runs in an isolated frame with no network access. Your application checks and answers every query.

    ``` js
    embedDashboard(element, { html, resolveQuery })
    ```

    For generative BI, "chat with your data", dashboards your customers build and share.

    [Guide](guides/sandbox.md) · [Example](https://unytics.io/bi-components/examples/playground/)

</div>

[Compare the three setups and pick yours](guides/index.md){ .md-button }

<br>

## Made for generated dashboards

Letting a model write what your users will run is first a security question. The third setup is where most of the work went.

<div class="grid cards" markdown>

-   **A grammar a model gets right**

    A dozen declarative tags and a handful of attributes. The [system prompt](guides/generative-ai.md#the-system-prompt) that teaches them fits on one screen.

-   **A sandbox for what it writes**

    Generated HTML and JavaScript run in an isolated frame with no network access. They cannot read your application, its cookies or its tokens.

-   **A semantic layer, or SQL expressions**

    Give the model the names of your measures (`revenue`, `margin_rate`), or let it write SQL expressions on tables you expose. Either way your application checks every request before it runs.

-   **The viewer's rights, always**

    Every query is validated and answered by your application, which applies row-level security for the person looking at the dashboard, whoever wrote it.

-   **Custom charts, contained**

    When no component fits, the model writes a script with ECharts and the same data access as the components. It runs in the same sandbox.

-   **Errors that correct themselves**

    A refused query shows its reason in the component. Send that text back to the model and the next version is fixed.

</div>

The [playground](https://unytics.io/bi-components/examples/playground/) shows the result: a chat on the left, the dashboards it produced on the right, the HTML behind each of them, and a hostile dashboard being stopped. The [Generative AI guide](guides/generative-ai.md) explains how to build it on your data.

<br>

## Where to go next

<div class="grid cards" markdown>

-   **[Get started](guides/index.md)**

    The three setups side by side, and a first dashboard in five minutes.

-   **[Components](components.md)**

    Every tag and its attributes, with live examples.

-   **[Examples](examples/README.md)**

    Working pages for each setup, with their source.

</div>

<br>

## Open source

BI Components is MIT licensed, on [GitHub](https://github.com/unytics/bi-components), and made by [Unytics](https://unytics.io). It is built on [Apache ECharts](https://echarts.apache.org/), [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview) and standard [Web Components](https://developer.mozilla.org/en-US/docs/Web/API/Web_Components).

<script type="module" src="src/bi-components.js"></script>
