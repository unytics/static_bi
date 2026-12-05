"""BI Components in a Streamlit app: a sandboxed dashboard among native widgets.

    streamlit run docs/examples/streamlit-basic/app.py

The dashboard is HTML (what an application would store, or a model would generate). `dashboard`, from the
Python package (`pip install "bi-components[streamlit]"`), shows it in a sandboxed iframe and gives each of
its queries to `resolve_query`, which a DuckDB semantic engine answers here.

Streamlit page (trusted)                         Sandboxed iframe (untrusted dashboard HTML + JS)
  bi_components.streamlit.dashboard  -------------> BI Components / custom scripts
        |  the queries, one batch                           ^
        v                                                   |  the answers
  resolve_query: validate, row-level security, DuckDB ------+
"""

from __future__ import annotations

import sys
from pathlib import Path

import streamlit as st
from bi_components.streamlit import dashboard

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "playground"))  # the engine is shared with the playground

from core.semantic_engine import SemanticEngine  # noqa: E402

EXAMPLES = HERE.parent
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
def semantic_engine() -> SemanticEngine:
    return SemanticEngine(EXAMPLES / "data" / "orders.csv")


@st.cache_resource
def dashboard_html() -> str:
    """The dashboard with its stylesheet: a <style> block is part of the HTML the frame gets."""
    return f"<style>{(EXAMPLES / 'examples.css').read_text(encoding='utf-8')}</style>\n{DASHBOARD}"


engine = semantic_engine()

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


def resolve_query(spec) -> dict:
    """One query of the dashboard. The engine validates it, applies the rights of the viewer and runs it;
    what it refuses (a ValueError) is shown where the chart would be."""
    if not isinstance(spec, dict):
        raise ValueError("Invalid query")
    # The toggle of the dashboard is an option of the page: it comes next to the query, and becomes a param of the engine
    options = spec.get("options")
    exclude_discounts = isinstance(options, dict) and options.get("exclude_discounts") is True
    query = {key: value for key, value in spec.items() if key != "options"}
    return engine.query({**query, "params": {"exclude_discounts": True} if exclude_discounts else {}}, PROFILES[profile])


# ------------------------------------------------------------------ the dashboard, one element among others
dashboard_tab, source_tab = st.tabs(["Dashboard", "Its HTML"])
with source_tab:
    st.code(DASHBOARD, language="html")
with dashboard_tab:
    dashboard(
        dashboard_html(),
        resolve_query=resolve_query,
        height=720,
        theme="dark" if dark else "light",
        state={
            "date_range": ["2026-06-01", "2026-11-29"],
            # What the answers depend on besides the queries. When one changes, the dashboard asks again,
            # and answers computed before are never shown.
            "variables": {"profile": profile, "locale": "en-GB"},
        },
        # A dashboard per viewer: another viewer starts with no filter (one they could not see would refuse everything)
        key=f"dashboard-{list(PROFILES).index(profile)}",
    )
