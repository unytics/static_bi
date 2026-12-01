"""BI Components inside Streamlit: a sandboxed dashboard answered by a DuckDB semantic engine.

    streamlit run docs/examples/streamlit/app.py

Streamlit page (trusted)                         Sandboxed iframe (untrusted dashboard HTML + JS)
  st.components.v2 component  -- HostBridge -->    BI Components / custom scripts
        |  pending_queries (one batch)                      ^
        v                                                   |  settled_queries
  Python: validate, row-level security, DuckDB  ------------+
"""

from __future__ import annotations

import time

import streamlit as st

from bundler import REPO_ROOT, build_host_component_js
from semantic_engine import NAMED_QUERIES, SemanticEngine

st.set_page_config(page_title="BI Components in Streamlit", layout="wide")


@st.cache_resource
def dashboard_host():
    """Registered once per server process: the component code holds the whole BI Components bundle."""
    return st.components.v2.component(
        "bi_components_host",
        html='<div class="bic-host-root"></div>\n',
        css=".bic-host-root { width: 100%; }\n.bic-host-root iframe { width: 100%; height: 82vh; border: 0; display: block; }\n",
        js=build_host_component_js(),  # inline ES module exporting `export default function(args)`
    )


@st.cache_resource
def semantic_engine() -> SemanticEngine:
    return SemanticEngine(REPO_ROOT / "docs" / "examples" / "data" / "orders.csv")


_DASHBOARD_HOST = dashboard_host()
engine = semantic_engine()

# Who is looking, and what they may see. Decided here, on the server.
PROFILES = {
    "global_hq": {"label": "Global HQ", "row_level_filters": {}},
    "western_europe": {"label": "Western Europe (France, Germany, Spain)", "row_level_filters": {"country": ["France", "Germany", "Spain"]}},
    "unprovisioned": {"label": "Unprovisioned (no country granted)", "row_level_filters": {"country": []}},
}

TOOLBAR = """
<div class="toolbar">
  <date-range-filter max="2026-11-30" presets="all,30d,90d,365d,ytd"></date-range-filter>
  <ui-filter dimension="channel" type="segmented" label="Channel"></ui-filter>
  <ui-filter dimension="category" type="select" label="Category"></ui-filter>
  <ui-filter option="exclude_discounts" type="toggle" label="Exclude discounted orders"></ui-filter>
</div>
"""

# Dashboards as plain HTML: what an application would store, or a model would generate.
PRESETS = {
    "executive": {
        "label": "Executive Overview",
        "body": f"""
<h1>Executive overview</h1>
<p class="lead">Click a country to filter (Ctrl / Cmd + click to select several). Every query is answered by DuckDB in the Streamlit server.</p>
{TOOLBAR}
<div class="grid cards">
  <div class="card"><score-card measure="revenue" compare="yoy"></score-card></div>
  <div class="card"><score-card measure="orders" compare="yoy"></score-card></div>
  <div class="card"><score-card measure="avg_order_value" compare="yoy"></score-card></div>
  <div class="card"><score-card measure="discount_rate" compare="yoy"></score-card></div>
</div>
<div class="grid">
  <div class="card">
    <h2>Monthly revenue vs last year</h2>
    <line-chart measure="revenue" granularity="month" compare="yoy" height="300px"></line-chart>
  </div>
  <div class="card">
    <h2>Revenue by country and channel</h2>
    <bar-chart measure="revenue" by="country" breakdown-by="channel" horizontal stacked height="300px"></bar-chart>
  </div>
  <div class="card wide">
    <h2>Countries</h2>
    <data-table by="country" measures="revenue,orders,avg_order_value,discount_rate" sort-by="revenue"></data-table>
  </div>
</div>
""",
    },
    "hybrid": {
        "label": "Hybrid Custom ECharts",
        "body": f"""
<h1>Category mix</h1>
<p class="lead">The chart below is hand-written ECharts: it uses the same <code>window.dashboard</code> API and the same <code>"app"</code> theme as the components.</p>
{TOOLBAR}
<div class="grid cards">
  <div class="card"><score-card measure="net_revenue"></score-card></div>
  <div class="card"><score-card measure="units"></score-card></div>
</div>
<div class="grid">
  <div class="card wide">
    <h2>Revenue and average order value by category <small>(custom ECharts, named query)</small></h2>
    <div id="mix" style="height: 340px"></div>
  </div>
</div>
<script type="module">
  const {{ dashboard, echarts }} = window;
  const element = document.getElementById('mix');
  let chart;

  async function render(change) {{
    if (!chart || change?.type === 'theme') {{
      chart?.dispose();
      chart = echarts.init(element, 'app');  // re-created when the Host switches light / dark
    }}
    // Named query: defined on the server, the page only knows its id
    const {{ rows, meta }} = await dashboard.query('category_mix');
    chart.setOption({{
      tooltip: {{ trigger: 'axis' }},
      legend: {{ top: 0 }},
      grid: {{ containLabel: true, left: 12, right: 12, top: 40, bottom: 12 }},
      xAxis: {{ type: 'category', data: rows.map((row) => row.category) }},
      yAxis: [{{ type: 'value', name: meta.labels.revenue }}, {{ type: 'value', name: meta.labels.avg_order_value, splitLine: {{ show: false }} }}],
      series: [
        {{ name: meta.labels.revenue, type: 'bar', data: rows.map((row) => Math.round(row.revenue)) }},
        {{ name: meta.labels.avg_order_value, type: 'line', yAxisIndex: 1, data: rows.map((row) => Math.round(row.avg_order_value)) }},
      ],
    }}, true);
  }}

  new ResizeObserver(() => chart?.resize()).observe(element);
  dashboard.subscribe(render);
  render();
</script>
""",
    },
}

# ------------------------------------------------------------------ sidebar
state = st.session_state
state.setdefault("settled_cache", {})   # rpc id -> {"spec", "outcome"}: answers of the batch being served
state.setdefault("pending", {})         # batch seen during the previous run
state.setdefault("last_batch_log", None)

with st.sidebar:
    st.header("BI Components in Streamlit")
    preset_id = st.selectbox("Dashboard", list(PRESETS), format_func=lambda key: PRESETS[key]["label"])
    theme_mode = st.radio("Theme", ["light", "dark"], format_func=str.capitalize, horizontal=True)
    profile_id = st.selectbox("User profile (row-level security)", list(PROFILES), format_func=lambda key: PROFILES[key]["label"])
    with st.expander("Last coalesced batch"):
        if state.last_batch_log:
            log = state.last_batch_log
            st.caption(f"Batch #{log['seq']}: {log['executed']} of {log['total']} queries executed in one rerun, {log['engine_ms']} ms in DuckDB.")
            st.dataframe(log["queries"], hide_index=True, width="stretch")
        else:
            st.caption("No query yet.")

if state.get("profile_id") != profile_id:
    # Answers computed for another profile must never be served again
    state.settled_cache = {}
    state.profile_id = profile_id


def run_query(payload) -> dict:
    """One answer of a batch. Errors go back to the component that asked."""
    try:
        return engine.query(payload, PROFILES[profile_id]["row_level_filters"])
    except PermissionError as error:
        return {"error": str(error)}
    except Exception as error:  # noqa: BLE001 - shown in the component, like any refused query
        return {"error": f"Invalid query: {error}"}


def describe(payload) -> str:
    if "named" in payload:
        return f"named: {payload['named']}"
    return ", ".join(payload.get("metrics") or ["(values)"]) + (f" by {', '.join(payload['dimensions'])}" if payload.get("dimensions") else "")


# ------------------------------------------------------------------ dashboard
# Answers for the batch seen during the previous run (an entry only counts for the exact spec it answered).
settled = {
    rpc_id: state.settled_cache[rpc_id]["outcome"]
    for rpc_id, spec in state.pending.items()
    if state.settled_cache.get(rpc_id, {}).get("spec") == spec
}

result = _DASHBOARD_HOST(
    key="dashboard",
    data={
        "preset_id": preset_id,
        "body_html": PRESETS[preset_id]["body"],
        "dashboard_css": (REPO_ROOT / "docs" / "examples" / "examples.css").read_text(encoding="utf-8"),
        "theme": {"mode": theme_mode},
        "profile_id": profile_id,
        "date_range": ["2026-06-01", "2026-11-30"],
        "dictionary": engine.dictionary,
        "named_queries": list(NAMED_QUERIES),
        "settled_queries": settled,
    },
    on_pending_queries_change=lambda: None,
)

# The component sends every query still waiting for an answer, in one batch. Only the ones not
# answered yet are executed; one rerun then delivers the whole batch, and the loop stops there.
batch = result.pending_queries or {}
pending = batch.get("queries", {})
state.pending = pending
missing = [rpc_id for rpc_id, spec in pending.items() if state.settled_cache.get(rpc_id, {}).get("spec") != spec]
if missing:
    started = time.perf_counter()
    for rpc_id in missing:
        state.settled_cache[rpc_id] = {"spec": pending[rpc_id], "outcome": run_query(pending[rpc_id])}
    state.settled_cache = {rpc_id: state.settled_cache[rpc_id] for rpc_id in pending}  # bounded: the current batch only
    state.last_batch_log = {
        "seq": batch.get("seq"),
        "total": len(pending),
        "executed": len(missing),
        "engine_ms": round((time.perf_counter() - started) * 1000, 1),
        "queries": [
            {"rpc": rpc_id, "query": describe(pending[rpc_id]), "result": state.settled_cache[rpc_id]["outcome"].get("error") or f"{len(state.settled_cache[rpc_id]['outcome']['rows'])} row(s)"}
            for rpc_id in pending
        ],
    }
    st.rerun()
