"""The playground, without a web framework: what the interface shows, and how a batch of queries is answered.

Two servers use this module (servers/fastapi and servers/streamlit). They serve the same interface
(frontend/) and give the same answers; only the way the page talks to Python differs.
"""

from __future__ import annotations

import base64
import os
import time
from functools import lru_cache

from .bundler import COMPONENTS_URL, DASHBOARD_MODULES, FRONTEND, REPO_ROOT, build_host_component_js
from .conversations import CONVERSATIONS
from .semantic_engine import METRICS, NAMED_QUERIES, SemanticEngine

DOCS_URL = "https://unytics.io/bi-components/"
REPO_URL = "https://github.com/unytics/bi-components"
MAX_QUERIES_PER_BATCH = 100

# What every dashboard gets besides the components: daisyUI (the look) and the Tailwind runtime (layout
# classes), so that a model writes class names and no CSS. Versions are exact: the frame may load these
# files and no other. See docs/frame_resources.md.
DASHBOARD_RESOURCES = [
    {"style": "https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css"},
    {"script": "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js"},
]

# Who is looking, and what they may see. In a real application this comes from the signed-in user;
# here the visitor picks a profile in the account menu, and the rules are applied on the server.
PROFILES = {
    "global_hq": {"name": "Global HQ", "initials": "HQ", "description": "Sees every country", "row_level_filters": {}},
    "western_europe": {"name": "Western Europe", "initials": "WE", "description": "France, Germany and Spain only", "row_level_filters": {"country": ["France", "Germany", "Spain"]}},
    "unprovisioned": {"name": "Unprovisioned", "initials": "?", "description": "No country granted: refused everywhere", "row_level_filters": {"country": []}},
}
NO_ACCESS = {"country": []}  # an unknown profile sees nothing


@lru_cache(maxsize=1)
def engine() -> SemanticEngine:
    return SemanticEngine(REPO_ROOT / "docs" / "examples" / "data" / "orders.csv")


@lru_cache(maxsize=1)
def interface_js() -> str:
    """The interface as one ES module. Nothing the frame runs is embedded in it: the sandboxed frame downloads
    the BI Components modules, their libraries (ECharts) and the CSS itself, its policy naming each file.

    The modules come from the published `src/` (the main branch). To try a change made to `src/` here,
    start the server with `BI_COMPONENTS_URL=inline`: the local modules are then embedded in the frame.
    `BI_COMPONENTS_URL` can also be the address of another published `src/`, ending with "/"."""
    published = os.environ.get("BI_COMPONENTS_URL") or COMPONENTS_URL
    if published == "inline":
        components = [{"module": module, "inline": True} for module in DASHBOARD_MODULES]
        return build_host_component_js(files=[*components, *DASHBOARD_RESOURCES], inline=False)
    return build_host_component_js(files=[*DASHBOARD_MODULES, *DASHBOARD_RESOURCES], inline=False, src_url=published)


def interface_css() -> str:
    return (FRONTEND / "playground_ui.css").read_text(encoding="utf-8")


@lru_cache(maxsize=1)
def system_prompt() -> str:
    """The instructions a model would receive: the grammar of the components and the data dictionary."""
    template = (FRONTEND.parent / "core" / "system_prompt.md").read_text(encoding="utf-8")
    metrics = "\n".join(f"- {name}: {label} ({kind})" for name, (_, label, kind) in METRICS.items())
    dimensions = "\n".join(f"- {name}" for name in engine().dictionary["dimensions"])
    return template.replace("{{metrics}}", metrics).replace("{{dimensions}}", dimensions)


def logo() -> str:
    svg = (REPO_ROOT / "docs" / "assets" / "bi_components_logo.svg").read_bytes()
    return f"data:image/svg+xml;base64,{base64.b64encode(svg).decode()}"


def static_data(server: str) -> dict:
    """What the interface shows and never changes during a visit. `server` is named in the page."""
    # Where "set this up at my company" leads. Given by the deployment; without it, the repository.
    contact_url = os.environ.get("CONTACT_URL")
    dashboard_css = (FRONTEND.parent / "core" / "dashboard.css").read_text(encoding="utf-8")
    return {
        "server": server,
        "conversations": CONVERSATIONS,
        "system_prompt": system_prompt(),
        "dashboard_css": dashboard_css,
        "logo": logo(),
        "links": {"docs": DOCS_URL, "guide": f"{DOCS_URL}generative_ai/", "source": f"{REPO_URL}/tree/main/docs/examples/playground"},
        "contact": {
            "url": contact_url or f"{REPO_URL}/issues",
            "label": os.environ.get("CONTACT_LABEL", "Get in touch") if contact_url else "Open an issue on GitHub",
        },
        "profiles": [{"id": profile_id, **{key: profile[key] for key in ("name", "initials", "description")}} for profile_id, profile in PROFILES.items()],
        "date_range": ["2026-06-01", "2026-11-29"],  # whole weeks, up to the last day of data
        "dictionary": engine().dictionary,
        "named_queries": list(NAMED_QUERIES),
    }


def row_level_filters(profile_id) -> dict:
    return PROFILES[profile_id]["row_level_filters"] if profile_id in PROFILES else NO_ACCESS


def run_query(payload, profile_id) -> dict:
    """One answer. Errors go back to the component that asked."""
    try:
        return engine().query(payload, row_level_filters(profile_id))
    except PermissionError as error:
        return {"error": str(error)}
    except Exception as error:  # noqa: BLE001 - shown in the component, like any refused query
        return {"error": f"Invalid query: {error}"}


def answer_batch(queries: dict, profile_id) -> tuple[dict, dict]:
    """Answers `{id: query}` for one viewer. Returns `({id: answer}, figures about the batch)`."""
    if not isinstance(queries, dict) or len(queries) > MAX_QUERIES_PER_BATCH:
        raise ValueError(f"A batch is at most {MAX_QUERIES_PER_BATCH} queries")
    started = time.perf_counter()
    answers = {str(query_id): run_query(payload, profile_id) for query_id, payload in queries.items()}
    return answers, {"total": len(answers), "engine_ms": round((time.perf_counter() - started) * 1000, 1)}
