# Generative AI

Language models are good at writing HTML. BI Components turn that into dashboards: the model writes a short page made of a dozen tags, and your application displays it in a sandbox, on real data, with the rights of the person looking at it.

[Open the playground](https://unytics.io/bi-components/examples/playground/){ .md-button .md-button--primary }

The playground is a chat with recorded conversations. For each answer you can see the dashboard, the HTML behind it and the system prompt. It is not connected to a model, but everything after the model is real: the sandbox, the validation, the queries.

## Why this format suits a model

- **Small and declarative.** `<bar-chart measure="revenue" by="country">` is the whole chart. There is no code to get wrong, no library version, no build.
- **No access to your database.** In semantic mode (no `table` attribute), the model only uses the *names* of your measures and dimensions. It never sees SQL, tables or columns.
- **Mistakes are visible, not dangerous.** A measure that does not exist is refused and the component shows the reason, which is also what you feed back to the model.
- **Custom code is possible, and contained.** When no component fits, the model can write a script with [ECharts](https://echarts.apache.org/) and the same data access as the components. It runs in the same sandbox.
- **Iteration is cheap.** "Compare with last year" changes one attribute. The whole page is small enough to be rewritten at each turn.

## How it fits together

```
 person ──► your chat ──► model (with the system prompt)
                               │  HTML
                               ▼
              sandboxed frame: BI Components, custom scripts
                               │  "revenue by country, last 90 days"   (never SQL)
                               ▼
              Host (your page): checks every request against your dictionary
                               │
                               ▼
              your backend: applies the viewer's rights, computes, answers
```

1. Your chat sends the conversation to a model, with a **system prompt** that describes the components and your data dictionary.
2. The model answers with HTML. Your application puts it in a **sandboxed frame** (`buildSrcdoc`), which has no network access.
3. Components ask for data by *name*. The **Host** (`HostBridge`) rejects anything outside your dictionary.
4. Your **backend** adds what depends on the person (row-level security) and computes the answer.

Steps 2 to 4 are what this project provides. See [Embed in your app](integrations.md) for the code, and [Architecture and security](architecture.md#security-model-a-dashboard-written-by-someone-else) for what the sandbox guarantees.

## The system prompt

This is the prompt used by the playground. The two placeholders at the end are filled with your own measures and dimensions.

``` text
--8<-- "docs/examples/playground/system_prompt.md"
```

Things that work well in practice:

- **Give labels and units** with each measure (`avg_order_value: Average order value (eur)`), so the model picks the right one from a business question.
- **Describe your layout classes**, as the prompt does with `toolbar`, `grid` and `card`. Generated pages then look like the rest of your product.
- **Feed errors back.** When a component shows "Unknown metrics: profit_margin", send that text to the model: it corrects the page in one turn. The playground has a recorded example of this.
- **Keep one measure per chart.** It is a rule of the components, and it keeps generated charts readable.

## What a generated dashboard can and cannot do

A dashboard written by a model, or by another user, is untrusted code. It runs with the rights of the **viewer**, not of its author.

| It can | It cannot |
|---|---|
| Ask for any measure of the dictionary, within the viewer's rights | Run SQL, or name a measure, dimension or table you did not declare |
| Display anything inside its frame, including custom charts | Read your page, cookies, storage or tokens |
| Set filters and options | See more rows than the viewer is allowed to |
| | Send data to another server |

The details, including what remains your application's responsibility, are in the [security model](architecture.md#security-model-a-dashboard-written-by-someone-else).

## Want this on your data?

The playground runs on sample data. Setting it up in a company means plugging your measures (a semantic layer, dbt metrics, or plain SQL views) behind the Host, and connecting the model of your choice. [Contact me on LinkedIn](https://www.linkedin.com/in/paul-marcombes) or [open an issue](https://github.com/unytics/bi-components/issues).
