"""A sandboxed dashboard in a Streamlit app.

    import streamlit as st
    from bi_components.streamlit import dashboard

    dashboard(html, resolve_query=resolve, height=600, key="sales")

Needs Streamlit: `pip install "bi-components[streamlit]"`. It is imported when `dashboard` is called, so
this module can be imported without it.

Streamlit page (trusted)                         Sandboxed iframe (untrusted dashboard HTML + JS)
  st.components.v2 component  -- embedDashboard --> BI Components / custom scripts
        |  pending_queries (one batch)                      ^
        v                                                   |  settled_queries
  Python: resolve_query(spec) for each query  --------------+

The component (`frontend/dashboard_component.js`) gathers the queries of the dashboard and gives them to
Python as one value. `dashboard` answers them with `resolve_query`, then reruns the script once: that
rerun hands the answers to the component, and the loop stops there.
"""

from __future__ import annotations

import copy
import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable

from .batch import answer_batch

__all__ = ["dashboard"]

FRONTEND = Path(__file__).resolve().parent / "frontend"
# What the wheel holds besides the component: copied from dist/ of the repository when it is built
BUILT_FILES = ("bi-components.js", "bi-components-host.js")
# "<name of the project>.<name of the component>", as declared in the pyproject.toml next to this file:
# Streamlit finds the folder of the component with it, and serves its files.
COMPONENT = "bi-components.dashboard"
# The dashboard decides how many queries it asks. Past this number the batch is refused as a whole.
MAX_QUERIES = 1000


@lru_cache(maxsize=1)
def _component():
    """Registered once per server process."""
    import streamlit as st

    missing = [name for name in BUILT_FILES if not (FRONTEND / name).is_file()]
    if missing:
        raise RuntimeError(
            f"bi_components was not installed from a built package: {', '.join(missing)} missing in {FRONTEND}. "
            "From the repository: `npm ci && npm run build`, then `pip install ./python`."
        )
    return st.components.v2.component(
        COMPONENT,
        html='<div class="bic-host-root"></div>\n',
        css=".bic-host-root { border: 1px solid rgba(128, 128, 128, .25); border-radius: .6rem; overflow: hidden; }\n",
        js="dashboard_component.js",
    )


def _host_state(state: dict[str, Any] | None, theme: str | None) -> dict[str, Any]:
    """The state as `embedDashboard` names it. Only what was given: the rest is left to the dashboard."""
    state = dict(state or {})
    unknown = set(state) - {"filters", "date_range", "options", "variables"}
    if unknown:
        raise ValueError(f"state takes filters, date_range, options and variables, not {', '.join(sorted(unknown))}")
    if theme not in (None, "light", "dark"):
        raise ValueError(f'theme is "light" or "dark", not {theme!r}')
    if "date_range" in state:
        state["dateRange"] = state.pop("date_range")
    if theme:
        state["theme"] = {"mode": theme}
    return state


def dashboard(
    html: str,
    *,
    resolve_query: Callable[[Any], Any],
    height: int = 600,
    theme: str | None = None,
    state: dict[str, Any] | None = None,
    key: str | None = None,
) -> None:
    """Shows a dashboard written by someone else (a user, a model) and answers its queries.

    - `html`: the dashboard. It is untrusted: it only ever runs in a sandboxed frame, with no network.
    - `resolve_query(spec)`: your function. It gets each query as the page sent it and returns
      `{"rows": [...], "meta": {...}}`. The page runs in the browser of the viewer: check the query there
      (`validate_spec`) and apply the rights of the user (`restrict_filters`). Errors are handled as by
      `answer_batch`: a `QueryError` is shown where the chart would be, anything else is logged.
      When the dashboard has options (`<ui-filter option="with_tax" type="toggle">`), the query holds them
      under `"options"`: `validate_spec` drops that key, so read it before, as any input of the page.
    - `height`: in pixels.
    - `theme`: `"light"` or `"dark"`.
    - `state`: what the dashboard starts with: `{"filters": {...}, "date_range": [start, end], "options": {...},
      "variables": {...}}`. When you change one of these later, it is pushed to the running dashboard, which
      asks its queries again; what the viewer chose in the dashboard for the others stays.
    - `key`: as for any Streamlit element. Give one when a page shows several dashboards.

    Whatever the answers depend on besides the query (who is looking, a widget of the page) goes in
    `state["variables"]`: answers computed before it changed are then never shown.
    """
    import streamlit as st

    if not callable(resolve_query):
        raise TypeError("dashboard needs resolve_query(spec), which returns {'rows': [...], 'meta': {...}}")
    host_state = _host_state(state, theme)
    # rpc id -> {"spec", "answer"}: the answers of the batch being served. "pending": the batch seen during the previous run.
    memory = st.session_state.setdefault(f"bi_components.dashboard.{key}", {"answers": {}, "pending": {}, "given": None})
    given = json.dumps([html, host_state], sort_keys=True, default=str)
    if memory["given"] != given:
        memory["answers"] = {}  # computed for another dashboard, state or viewer: never served again
        memory["given"] = given

    # Answers for the batch seen during the previous run (an entry only counts for the exact spec it answered).
    settled = {
        rpc_id: memory["answers"][rpc_id]["answer"]
        for rpc_id, spec in memory["pending"].items()
        if memory["answers"].get(rpc_id, {}).get("spec") == spec
    }
    result = _component()(
        key=key,
        data={"html": str(html), "height": int(height), "state": host_state, "settled_queries": settled},
        on_pending_queries_change=lambda: None,
    )

    # The component sends every query still waiting for an answer, in one batch. Only the ones not
    # answered yet are executed; one rerun then delivers the whole batch, and the loop stops there.
    pending = (result.pending_queries or {}).get("queries") if isinstance(result.pending_queries, dict) else None
    pending = pending if isinstance(pending, dict) and len(pending) <= MAX_QUERIES else {}
    memory["pending"] = pending
    memory["answers"] = {rpc_id: answer for rpc_id, answer in memory["answers"].items() if rpc_id in pending}  # bounded: the current batch only
    missing = {rpc_id: spec for rpc_id, spec in pending.items() if memory["answers"].get(rpc_id, {}).get("spec") != spec}
    if missing:
        # A copy: what `resolve_query` does to a query must not change the one its answer is kept for
        answers = answer_batch(copy.deepcopy(missing), resolve_query, max_queries=MAX_QUERIES)["answers"]
        for rpc_id, answer in answers.items():
            memory["answers"][rpc_id] = {"spec": pending[rpc_id], "answer": answer}
        st.rerun()
