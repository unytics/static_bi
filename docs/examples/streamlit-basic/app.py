"""BI Components in a Streamlit app: a sandboxed dashboard among native widgets.

    streamlit run docs/examples/streamlit-basic/app.py

The dashboard is HTML (what an application would store, or a model would generate). It runs in a
sandboxed iframe mounted by one component; every query is answered here, by a DuckDB semantic engine.

Streamlit page (trusted)                         Sandboxed iframe (untrusted dashboard HTML + JS)
  st.components.v2 component  -- embedDashboard --> BI Components / custom scripts
        |  pending_queries (one batch)                      ^
        v                                                   |  settled_queries
  Python: validate, row-level security, DuckDB  ------------+
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

import streamlit as st

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "playground"))  # the bundler and the engine are shared with the playground

from core.bundler import REPO_ROOT, build_host_component_js, components_url  # noqa: E402
from core.semantic_engine import NAMED_QUERIES, SemanticEngine  # noqa: E402

st.set_page_config(page_title="BI Components in Streamlit", layout="wide")

# A dashboard as plain HTML. Measures and dimensions are names of the engine's dictionary.
DASHBOARD = """
<div class="toolbar">
  <date-range-filter presets="all,30d,90d,365d,ytd"></date-range-filter>
  <ui-filter dimension="channel" type="segmented" label="Channel"></ui-filter>
  <ui-filter option="exclude_discounts" type="toggle" label="Exclude discounted orders"></ui-filter>
</div>
<div class="grid cards">
  <div class="card"><score-card measure="revenue" compare="yoy"></score-card></div>
  <div class="card"><score-card measure="orders" compare="yoy"></score-card></div>
  <div class="card"><score-card measure="avg_order_value" compare="yoy"></score-card></div>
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
"""

# Who is looking, and what they may see. Decided here, on the server.
PROFILES = {
    "Global HQ": {},
    "Western Europe (France, Germany, Spain)": {"country": ["France", "Germany", "Spain"]},
    "Unprovisioned (no country granted)": {"country": []},
}


@st.cache_resource
def dashboard_component():
    """Registered once per server process. The component imports bi-components-host.js; the frame it creates
    loads the bi-components.js next to it (`BI_COMPONENTS_URL` gives another one)."""
    return st.components.v2.component(
        "bi_components_dashboard",
        html='<div class="bic-host-root"></div>\n',
        css=".bic-host-root { height: 75vh; border: 1px solid rgba(128, 128, 128, .25); border-radius: .6rem; overflow: hidden; }\n",
        js=build_host_component_js(template=HERE / "dashboard_component.js", url=components_url()),
    )


@st.cache_resource
def semantic_engine() -> SemanticEngine:
    return SemanticEngine(REPO_ROOT / "docs" / "examples" / "data" / "orders.csv")


_DASHBOARD = dashboard_component()
engine = semantic_engine()
state = st.session_state
state.setdefault("settled_cache", {})   # rpc id -> {"spec", "outcome"}: answers of the batch being served
state.setdefault("pending", {})         # batch seen during the previous run
state.setdefault("last_batch", None)

# ------------------------------------------------------------------ native widgets
st.title("Sales")
st.caption(
    "A [BI Components](https://unytics.io/bi-components/) dashboard among native Streamlit widgets. "
    "[Source](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic) · "
    "[Playground](https://unytics.io/bi-components/examples/playground/)"
)
left, right = st.columns([3, 1])
profile = left.selectbox("Viewer (row-level security)", list(PROFILES))
dark = right.toggle("Dark dashboard")

if state.get("profile") != profile:
    # Answers computed for another profile must never be served again
    state.settled_cache = {}
    state.profile = profile


def run_query(payload) -> dict:
    """One answer of a batch. Errors go back to the component that asked."""
    try:
        return engine.query(payload, PROFILES[profile])
    except PermissionError as error:
        return {"error": str(error)}
    except Exception as error:  # noqa: BLE001 - shown in the component, like any refused query
        return {"error": f"Invalid query: {error}"}


# ------------------------------------------------------------------ the dashboard, one element among others
# Answers for the batch seen during the previous run (an entry only counts for the exact spec it answered).
settled = {
    rpc_id: state.settled_cache[rpc_id]["outcome"]
    for rpc_id, spec in state.pending.items()
    if state.settled_cache.get(rpc_id, {}).get("spec") == spec
}
dashboard_tab, source_tab = st.tabs(["Dashboard", "Its HTML"])
with dashboard_tab:
    result = _DASHBOARD(
        key="dashboard",
        data={
            "preset_id": "sales",
            "body_html": DASHBOARD,
            "dashboard_css": (REPO_ROOT / "docs" / "examples" / "examples.css").read_text(encoding="utf-8"),
            "theme": {"mode": "dark" if dark else "light"},
            "profile_id": profile,
            "date_range": ["2026-06-01", "2026-11-29"],
            "dictionary": engine.dictionary,
            "named_queries": list(NAMED_QUERIES),
            "settled_queries": settled,
        },
        on_pending_queries_change=lambda: None,
    )
with source_tab:
    st.code(DASHBOARD, language="html")
if state.last_batch:
    st.caption("Last batch: {total} queries answered in one rerun, {engine_ms} ms in DuckDB.".format(**state.last_batch))

# The component sends every query still waiting for an answer, in one batch. Only the ones not
# answered yet are executed; one rerun then delivers the whole batch, and the loop stops there.
pending = (result.pending_queries or {}).get("queries", {})
state.pending = pending
missing = [rpc_id for rpc_id, spec in pending.items() if state.settled_cache.get(rpc_id, {}).get("spec") != spec]
if missing:
    started = time.perf_counter()
    for rpc_id in missing:
        state.settled_cache[rpc_id] = {"spec": pending[rpc_id], "outcome": run_query(pending[rpc_id])}
    state.settled_cache = {rpc_id: state.settled_cache[rpc_id] for rpc_id in pending}  # bounded: the current batch only
    state.last_batch = {"total": len(pending), "engine_ms": round((time.perf_counter() - started) * 1000, 1)}
    st.rerun()
