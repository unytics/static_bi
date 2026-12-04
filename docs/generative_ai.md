# Generative AI

Language models are good at writing HTML. BI Components turn that into dashboards: the model writes a short page made of a dozen tags, and your application displays it in a sandbox, on real data, with the rights of the person looking at it.

[Open the playground](https://unytics.io/bi-components/examples/playground/){ .md-button .md-button--primary }

The playground is a chat with recorded conversations. For each answer you can see the dashboard, the HTML behind it and the system prompt. It is not connected to a model, but everything after the model is real: the sandbox, the validation, the queries.

## Why this format suits a model

Letting a model write what your users will run is first a security question. That is where most of the work went:

- **What it writes is contained.** Generated HTML and JavaScript run in a sandboxed frame that can reach no server. They cannot read your page, its cookies or its tokens, and cannot send data anywhere.
- **Every request is checked.** The frame can only *ask* your application for data. Your application validates each request, and refuses anything you did not allow.
- **The viewer's rights apply, whoever wrote the page.** Row-level security is added by your application for the person looking at the dashboard. A dashboard shared by someone else never shows more than its viewer may see.
- **Mistakes are visible, not dangerous.** A refused request shows its reason in the component, which is also what you feed back to the model.

The format itself helps too:

- **Small and declarative.** `<bar-chart measure="revenue" by="country">` is the whole chart. There is no code to get wrong, no library version, no build.
- **Custom code is possible, and contained.** When no component fits, the model can write a script with [ECharts](https://echarts.apache.org/) and the same data access as the components. It runs in the same sandbox.
- **Iteration is cheap.** "Compare with last year" changes one attribute. The whole page is small enough to be rewritten at each turn.

## A semantic layer, or direct queries

Both work, with the same components and the same sandbox. You choose what the model is allowed to ask for:

| | The model writes | Your application checks | Choose it when |
|---|---|---|---|
| **Semantic layer** | Names of your dictionary: `measure="revenue" by="country"` | That each name exists; it then computes the measure its own way | You have governed definitions (a semantic layer, dbt metrics, SQL views) and want one definition of each figure |
| **Direct queries** | SQL expressions on tables you expose: `table="orders" measure="sum(revenue)" by="country"` | The Host refuses statements, sub-queries and unsafe functions; you check the table and the columns, with `validateTableSpec` or in your engine | You want the model to explore tables freely, without defining measures first |

In both cases the model never sends a full SQL statement: it sends a description of a chart, and your application builds the query. The playground uses a semantic layer; the [direct queries example](examples/sandbox-direct-queries/host.html) shows the other mode, with the SQL that was run.

## How it fits together

```
 person ──► your chat ──► model (with the system prompt)
                               │  HTML
                               ▼
              sandboxed frame: BI Components, custom scripts
                               │  "revenue by country, last 90 days"   (never SQL)
                               ▼
              Host (your page): checks the shape of every request
                               │
                               ▼
              your backend: refuses unknown names, applies the viewer's rights, answers
```

1. Your chat sends the conversation to a model, with a **system prompt** that describes the components and your data dictionary.
2. The model answers with HTML. Your application puts it in a **sandboxed frame** (`embedDashboard`), which can only load the files you chose, or none.
3. Components ask for data: names of your dictionary, or expressions on the tables you expose. The **Host** (`embedDashboard`) rejects anything else than plain names and values, and your engine, in `resolveQuery`, rejects the names it does not know.
4. Your **backend** adds what depends on the person (row-level security) and computes the answer.

Steps 2 to 4 are what this project provides. See [Embed in your app](integrations.md) for the code, and [Architecture and security](architecture.md#security-model-a-dashboard-written-by-someone-else) for what the sandbox guarantees.

## The system prompt

This is the prompt used by the playground. The two placeholders at the end are filled with your own measures and dimensions.

``` text
--8<-- "docs/examples/playground/core/system_prompt.md"
```

Things that work well in practice:

- **Give labels and units** with each measure (`avg_order_value: Average order value (eur)`), so the model picks the right one from a business question.
- **Give the frame a CSS framework, and forbid CSS.** The playground gives every dashboard [daisyUI and Tailwind](frame_resources.md#a-css-framework-for-generated-dashboards), which models already know: the prompt names them and a few patterns (a card, a grid), and the model writes class names only. To make generated pages look like your product instead, give the frame your own stylesheet and describe its classes.
- **Feed errors back.** When a component shows "Unknown metrics: profit_margin", send that text to the model: it corrects the page in one turn. The playground has a recorded example of this.
- **Keep one measure per chart.** It is a rule of the components, and it keeps generated charts readable.

## What a generated dashboard can and cannot do

A dashboard written by a model, or by another user, is untrusted code. It runs with the rights of the **viewer**, not of its author.

| It can | It cannot |
|---|---|
| Ask for what your engine allows (measures of the dictionary, or expressions on exposed tables), within the viewer's rights | Send a SQL statement or a sub-query, or get a measure, table or column your engine refuses |
| Display anything inside its frame, including custom charts | Read your page, cookies, storage or tokens |
| Set filters and options | See more rows than the viewer is allowed to |
| | Send data to another server |

The details, including what remains your application's responsibility, are in the [security model](architecture.md#security-model-a-dashboard-written-by-someone-else).

## Want this on your data?

The playground runs on sample data. Setting it up in a company means plugging your measures (a semantic layer, dbt metrics, or plain SQL views) behind the Host, and connecting the model of your choice. [Contact me on LinkedIn](https://www.linkedin.com/in/paul-marcombes) or [open an issue](https://github.com/unytics/bi-components/issues).
