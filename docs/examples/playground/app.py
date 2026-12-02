"""BI Components playground: what a "chat with your data" product looks like once a model writes the dashboards.

    streamlit run docs/examples/playground/app.py

No language model runs here: the conversations are recorded examples (conversations.py). Everything
else is real. Each dashboard is the HTML a model would write, running in a sandboxed iframe and
answered by a DuckDB semantic engine on the server, with the rights of the person looking at it.

The whole interface (sidebar, thread, panel) is one component, playground_ui.js. This file is the server:

Streamlit page (trusted)                         Sandboxed iframe (untrusted dashboard HTML + JS)
  st.components.v2 component  -- HostBridge -->    BI Components / custom scripts
        |  pending_queries (one batch)                      ^
        v                                                   |  settled_queries
  Python: validate, row-level security, DuckDB  ------------+
"""

from __future__ import annotations

import base64
import os
import time
from pathlib import Path

import streamlit as st

from bundler import REPO_ROOT, build_host_component_js
from conversations import CONVERSATIONS
from semantic_engine import METRICS, NAMED_QUERIES, SemanticEngine

HERE = Path(__file__).resolve().parent
DOCS_URL = "https://unytics.io/bi-components/"
REPO_URL = "https://github.com/unytics/bi-components"
# Where "set this up at my company" leads. Given by the deployment; without it, the repository.
CONTACT_URL = os.environ.get("CONTACT_URL") or f"{REPO_URL}/issues"
CONTACT_LABEL = os.environ.get("CONTACT_LABEL", "Get in touch") if os.environ.get("CONTACT_URL") else "Open an issue on GitHub"

st.set_page_config(page_title="BI Components playground", page_icon=":material/dashboard:", layout="wide")
# The component covers the whole page: nothing of Streamlit's own chrome is shown
st.html("""<style>
  header[data-testid="stHeader"], [data-testid="stToolbar"], [data-testid="stStatusWidget"], .stAppDeployButton, #MainMenu { display: none !important; }
  .stApp, html, body { background: #faf9f5; }
  .stMainBlockContainer { padding: 0; max-width: none; }
  [data-testid="stElementContainer"][data-stale="true"] { opacity: 1 !important; }
</style>""")


@st.cache_resource
def playground():
    """Registered once per server process: the component code holds the whole BI Components bundle."""
    return st.components.v2.component(
        "bi_components_playground",
        html='<div class="pg"></div>\n',
        css=(HERE / "playground_ui.css").read_text(encoding="utf-8"),
        js=build_host_component_js(),  # inline ES module exporting `export default function(args)`
    )


@st.cache_resource
def semantic_engine() -> SemanticEngine:
    return SemanticEngine(REPO_ROOT / "docs" / "examples" / "data" / "orders.csv")


@st.cache_data
def system_prompt() -> str:
    """The instructions a model would receive: the grammar of the components and the data dictionary."""
    template = (HERE / "system_prompt.md").read_text(encoding="utf-8")
    metrics = "\n".join(f"- {name}: {label} ({kind})" for name, (_, label, kind) in METRICS.items())
    dimensions = "\n".join(f"- {name}" for name in semantic_engine().dictionary["dimensions"])
    return template.replace("{{metrics}}", metrics).replace("{{dimensions}}", dimensions)


@st.cache_data
def static_data() -> dict:
    """What the interface shows and never changes during a session."""
    logo = base64.b64encode((REPO_ROOT / "docs" / "assets" / "bi_components_logo.svg").read_bytes()).decode()
    # The dashboards sit on the warm paper of the page (light mode only; the dark theme keeps its own colors)
    dashboard_css = (REPO_ROOT / "docs" / "examples" / "examples.css").read_text(encoding="utf-8") + """
:root:not([data-theme="dark"]) { --color-base-200: #faf9f5; --color-base-300: #e8e6dc; }
"""
    return {
        "conversations": CONVERSATIONS,
        "system_prompt": system_prompt(),
        "dashboard_css": dashboard_css,
        "logo": f"data:image/svg+xml;base64,{logo}",
        "links": {"docs": DOCS_URL, "guide": f"{DOCS_URL}generative_ai/", "source": f"{REPO_URL}/tree/main/docs/examples/playground"},
        "contact": {"url": CONTACT_URL, "label": CONTACT_LABEL},
        "profiles": [{"id": profile_id, **{key: profile[key] for key in ("name", "initials", "description")}} for profile_id, profile in PROFILES.items()],
        "date_range": ["2026-06-01", "2026-11-29"],  # whole weeks, up to the last day of data
        "dictionary": semantic_engine().dictionary,
        "named_queries": list(NAMED_QUERIES),
    }


# Who is looking, and what they may see. In a real application this comes from the signed-in user;
# here the visitor picks a profile in the account menu, and the rules are applied on the server.
PROFILES = {
    "global_hq": {"name": "Global HQ", "initials": "HQ", "description": "Sees every country", "row_level_filters": {}},
    "western_europe": {"name": "Western Europe", "initials": "WE", "description": "France, Germany and Spain only", "row_level_filters": {"country": ["France", "Germany", "Spain"]}},
    "unprovisioned": {"name": "Unprovisioned", "initials": "?", "description": "No country granted: refused everywhere", "row_level_filters": {"country": []}},
}
NO_ACCESS = {"country": []}  # an unknown profile sees nothing

_PLAYGROUND = playground()
engine = semantic_engine()

state = st.session_state
state.setdefault("settled_cache", {})   # rpc id -> {"spec", "outcome"}: answers of the batch being served
state.setdefault("pending", {})         # batch seen during the previous run
state.setdefault("last_batch", None)
state.setdefault("profile_id", None)    # profile the cached answers were computed for


def run_query(payload, row_level_filters) -> dict:
    """One answer of a batch. Errors go back to the component that asked."""
    try:
        return engine.query(payload, row_level_filters)
    except PermissionError as error:
        return {"error": str(error)}
    except Exception as error:  # noqa: BLE001 - shown in the component, like any refused query
        return {"error": f"Invalid query: {error}"}


# Answers for the batch seen during the previous run (an entry only counts for the exact spec it answered).
settled = {
    rpc_id: state.settled_cache[rpc_id]["outcome"]
    for rpc_id, spec in state.pending.items()
    if state.settled_cache.get(rpc_id, {}).get("spec") == spec
}

result = _PLAYGROUND(
    key="playground",
    data={**static_data(), "settled_queries": settled, "last_batch": state.last_batch},
    on_pending_queries_change=lambda: None,
)

# The component sends every query still waiting for an answer, in one batch. Only the ones not
# answered yet are executed; one rerun then delivers the whole batch, and the loop stops there.
batch = result.pending_queries or {}
pending = batch.get("queries", {})
profile_id = batch.get("profile")
if state.profile_id != profile_id:
    # Answers computed for another profile must never be served again
    state.settled_cache = {}
    state.profile_id = profile_id
state.pending = pending
missing = [rpc_id for rpc_id, spec in pending.items() if state.settled_cache.get(rpc_id, {}).get("spec") != spec]
if missing:
    row_level_filters = PROFILES[profile_id]["row_level_filters"] if profile_id in PROFILES else NO_ACCESS
    started = time.perf_counter()
    for rpc_id in missing:
        state.settled_cache[rpc_id] = {"spec": pending[rpc_id], "outcome": run_query(pending[rpc_id], row_level_filters)}
    state.settled_cache = {rpc_id: state.settled_cache[rpc_id] for rpc_id in pending}  # bounded: the current batch only
    state.last_batch = {"total": len(pending), "executed": len(missing), "engine_ms": round((time.perf_counter() - started) * 1000, 1)}
    st.rerun()
