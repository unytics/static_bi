"""`bi_components.streamlit` and the files it needs, without a browser.

    python3 -m unittest discover python/tests

What runs here: the import, the signature, the loop that answers the queries (with a stand-in for Streamlit),
the files of the package and the build that copies dist/ into it. With Streamlit and the package installed,
one more test mounts the real component in Streamlit's own test runner. What a browser does with it
(the frame, the files it downloads) is not tested here.
"""

from __future__ import annotations

import importlib.metadata
import importlib.util
import inspect
import json
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
PYTHON = HERE.parent
sys.path.insert(0, str(PYTHON / "src"))

import bi_components  # noqa: E402
import bi_components.streamlit as module  # noqa: E402

PACKAGE = Path(bi_components.__file__).resolve().parent


class Rerun(Exception):
    """What `st.rerun()` does: it stops the script."""


def fake_streamlit(batches: list):
    """A stand-in for Streamlit: a session, `rerun`, and a component that returns the given batches in turn."""
    st = types.SimpleNamespace(session_state={}, mounted=[])

    def rerun():
        raise Rerun

    def component(*, key, data, on_pending_queries_change):
        st.mounted.append({"key": key, "data": json.loads(json.dumps(data))})
        return types.SimpleNamespace(pending_queries=batches.pop(0) if batches else None)

    st.rerun = rerun
    return st, component


class DashboardTest(unittest.TestCase):

    def test_importing_the_module_does_not_import_streamlit(self):
        code = "import sys; import bi_components.streamlit; print('streamlit' in sys.modules)"
        result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=PYTHON / "src", check=True)
        self.assertEqual(result.stdout.strip(), "False")

    def test_signature(self):
        parameters = inspect.signature(module.dashboard).parameters
        self.assertEqual(list(parameters), ["html", "resolve_query", "height", "theme", "state", "key"])
        self.assertEqual({name: parameter.default for name, parameter in parameters.items() if name not in ("html", "resolve_query")}, {"height": 600, "theme": None, "state": None, "key": None})
        self.assertTrue(all(parameter.kind is inspect.Parameter.KEYWORD_ONLY for name, parameter in parameters.items() if name != "html"))

    def run_script(self, st, component, resolve, **options):
        with mock.patch.dict(sys.modules, {"streamlit": st}), mock.patch.object(module, "_component", return_value=component):
            module.dashboard("<score-card measure='revenue'></score-card>", resolve_query=resolve, key="sales", **options)

    def test_a_batch_is_answered_then_delivered_by_one_rerun(self):
        asked = []

        def resolve(spec):
            asked.append(spec)
            if spec == "refused":
                raise bi_components.QueryError("Access denied: no access to any region")
            return {"rows": [{"revenue": 1}], "meta": {}}

        batch = {"seq": 1, "queries": {"r1": {"mode": "semantic", "metrics": ["revenue"]}, "r2": "refused"}}
        st, component = fake_streamlit([None, batch, batch, {"seq": 2, "queries": {}}])
        self.run_script(st, component, resolve, height=400, theme="dark", state={"date_range": ["2026-01-01", "2026-01-31"], "variables": {"profile": "emea"}})
        first = st.mounted[0]
        self.assertEqual(first["key"], "sales")
        self.assertEqual(first["data"], {
            "html": "<score-card measure='revenue'></score-card>", "height": 400, "settled_queries": {},
            "state": {"dateRange": ["2026-01-01", "2026-01-31"], "variables": {"profile": "emea"}, "theme": {"mode": "dark"}},
        })
        self.assertEqual(asked, [])
        # The component sends a batch: every query is answered, then the script reruns
        with self.assertRaises(Rerun):
            self.run_script(st, component, resolve)
        self.assertEqual(asked, [{"mode": "semantic", "metrics": ["revenue"]}, "refused"])
        # The rerun hands the answers to the component, and asks nothing again
        self.run_script(st, component, resolve)
        self.assertEqual(st.mounted[-1]["data"]["settled_queries"], {
            "r1": {"rows": [{"revenue": 1}], "meta": {}},
            "r2": {"error": "Access denied: no access to any region"},
        })
        self.assertEqual(len(asked), 2)
        # Once the component no longer waits for them, the answers are forgotten
        self.run_script(st, component, resolve)
        self.assertEqual(st.session_state["bi_components.dashboard.sales"]["answers"], {})

    def test_answers_computed_for_another_viewer_are_never_served(self):
        viewer = {"name": "emea"}
        resolve = lambda spec: {"rows": [{"viewer": viewer["name"]}]}  # noqa: E731
        batch = {"seq": 1, "queries": {"r1": {"mode": "semantic", "metrics": ["revenue"]}}}
        st, component = fake_streamlit([batch, batch, batch])
        with self.assertRaises(Rerun):
            self.run_script(st, component, resolve, state={"variables": {"profile": "emea"}})
        # The viewer changes before the answer was delivered: it is dropped, and computed again
        viewer["name"] = "apac"
        with self.assertRaises(Rerun):
            self.run_script(st, component, resolve, state={"variables": {"profile": "apac"}})
        self.assertEqual(st.mounted[-1]["data"]["settled_queries"], {})
        self.run_script(st, component, resolve, state={"variables": {"profile": "apac"}})
        self.assertEqual(st.mounted[-1]["data"]["settled_queries"], {"r1": {"rows": [{"viewer": "apac"}], "meta": {}}})

    def test_resolve_query_may_change_the_query_it_gets(self):
        def resolve(spec):
            return {"rows": [{"options": spec.pop("options")}]}

        batch = {"seq": 1, "queries": {"r1": {"mode": "semantic", "metrics": ["revenue"], "options": {"with_tax": True}}}}
        st, component = fake_streamlit([batch, json.loads(json.dumps(batch))])
        with self.assertRaises(Rerun):
            self.run_script(st, component, resolve)
        self.run_script(st, component, resolve)  # the answer is the one of that query: delivered, not computed again
        self.assertEqual(st.mounted[-1]["data"]["settled_queries"], {"r1": {"rows": [{"options": {"with_tax": True}}], "meta": {}}})

    def test_what_the_page_sends_is_untrusted(self):
        resolve = mock.Mock(return_value={"rows": []})
        too_many = {"seq": 1, "queries": {f"r{index}": "top" for index in range(module.MAX_QUERIES + 1)}}
        st, component = fake_streamlit(["select 1", {"queries": "select 1"}, {"queries": ["top"]}, too_many])
        for _ in range(4):
            self.run_script(st, component, resolve)  # no rerun: nothing to answer
        resolve.assert_not_called()

    def test_wrong_arguments(self):
        st, component = fake_streamlit([])
        with self.assertRaisesRegex(TypeError, "resolve_query"):
            self.run_script(st, component, None)
        with self.assertRaisesRegex(ValueError, "theme"):
            self.run_script(st, component, lambda spec: {}, theme="blue")
        with self.assertRaisesRegex(ValueError, "state takes filters, date_range, options and variables, not dateRange"):
            self.run_script(st, component, lambda spec: {}, state={"dateRange": []})

    def test_the_real_component_in_streamlit(self):
        try:
            from streamlit.testing.v1 import AppTest
            importlib.metadata.distribution("bi-components")
        except (ImportError, importlib.metadata.PackageNotFoundError):
            self.skipTest('Streamlit or the package is not installed: pip install "./python[streamlit]"')

        def app():
            import streamlit as st
            from bi_components.streamlit import dashboard

            dashboard("<score-card measure='revenue'></score-card>", resolve_query=lambda spec: {"rows": []}, height=300, key="sales")
            st.write("after the dashboard")

        test = AppTest.from_function(app).run()
        self.assertFalse(test.exception, test.exception)
        mounted = [element.proto for element in test.main if getattr(element.proto, "component_name", "") == module.COMPONENT]
        self.assertEqual(len(mounted), 1)
        self.assertEqual(mounted[0].js_source_path, "dashboard_component.js")  # a file Streamlit serves, with the two next to it
        self.assertEqual(json.loads(mounted[0].json), {"html": "<score-card measure='revenue'></score-card>", "height": 300, "state": {}, "settled_queries": {}})
        self.assertEqual([element.value for element in test.markdown], ["after the dashboard"])


class PackagingTest(unittest.TestCase):

    def test_the_component_loads_the_files_next_to_it_and_nothing_else(self):
        js = (PACKAGE / "frontend" / "dashboard_component.js").read_text(encoding="utf-8")
        self.assertIn('import { embedDashboard } from "./bi-components-host.js";', js)
        self.assertEqual(js.count("import "), 1)
        self.assertNotIn("http", js)  # no CDN
        self.assertIn('embedDashboard(parentElement.querySelector(".bic-host-root"), {', js)  # the library creates the sandboxed frame
        for never in ("srcdoc", "innerHTML", 'createElement("iframe")'):
            self.assertNotIn(never, js)  # dashboard HTML never goes in the Streamlit page itself
        self.assertNotIn("clearTimeout(inst.timer);\n      inst.timer = setTimeout", js)  # the window is never restarted

    @unittest.skipIf(sys.version_info < (3, 11), "tomllib comes with Python 3.11")
    def test_streamlit_finds_the_component_in_the_installed_package(self):
        import tomllib

        manifest = tomllib.loads((PACKAGE / "pyproject.toml").read_text(encoding="utf-8"))
        project = tomllib.loads((PYTHON / "pyproject.toml").read_text(encoding="utf-8"))
        self.assertEqual(manifest["project"]["name"], project["project"]["name"])
        [component] = manifest["tool"]["streamlit"]["component"]["components"]
        self.assertEqual(f"{manifest['project']['name']}.{component['name']}", module.COMPONENT)
        self.assertEqual(PACKAGE / component["asset_dir"], module.FRONTEND)
        # Both files travel in the wheel, and Streamlit only looks at packages that say they depend on it
        self.assertEqual(project["tool"]["setuptools"]["package-data"]["bi_components"], ["frontend/*.js", "pyproject.toml"])
        self.assertEqual(project["project"]["dependencies"], [])
        self.assertTrue(any(requirement.startswith("streamlit") for requirement in project["project"]["optional-dependencies"]["streamlit"]))
        self.assertEqual(project["project"]["requires-python"], ">=3.10")

    def test_without_the_built_files_the_error_says_what_to_do(self):
        with tempfile.TemporaryDirectory() as empty, mock.patch.object(module, "FRONTEND", Path(empty)), mock.patch.dict(sys.modules, {"streamlit": types.SimpleNamespace()}):
            module._component.cache_clear()
            with self.assertRaisesRegex(RuntimeError, "npm run build"):
                module._component()
        module._component.cache_clear()

    def build_script(self, root: Path):
        """setup.py of a copy of python/, imported: what every build of the package runs before setuptools.
        Imported, not run: the interpreter of the tests has no setuptools (pip gives it to a build only)."""
        shutil.copytree(PYTHON, root / "python", ignore=shutil.ignore_patterns("build", "dist", "*.egg-info", "__pycache__", "bi-components*.js"))
        spec = importlib.util.spec_from_file_location("bi_components_setup", root / "python" / "setup.py")
        script = importlib.util.module_from_spec(spec)
        with mock.patch.dict(sys.modules, {"setuptools": None}):  # importing it must not need setuptools
            spec.loader.exec_module(script)
        return script

    def test_the_build_copies_dist_and_takes_the_version_of_package_json(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "package.json").write_text(json.dumps({"name": "bi-components", "version": "9.8.7"}), encoding="utf-8")
            (root / "dist").mkdir()
            for name in module.BUILT_FILES:
                (root / "dist" / name).write_text(f"// {name}", encoding="utf-8")
            script = self.build_script(root)
            self.assertEqual(script.version(), "9.8.7")
            script.copy_built_files()
            for name in module.BUILT_FILES:
                self.assertEqual((root / "python" / "src" / "bi_components" / "frontend" / name).read_text(encoding="utf-8"), f"// {name}")

    def test_the_build_fails_when_dist_is_missing(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "package.json").write_text(json.dumps({"name": "bi-components", "version": "9.8.7"}), encoding="utf-8")
            script = self.build_script(root)
            with self.assertRaisesRegex(SystemExit, "npm ci && npm run build"):
                script.copy_built_files()
            # An older copy left in the package is not used in its place
            for name in module.BUILT_FILES:
                (root / "python" / "src" / "bi_components" / "frontend" / name).write_text("// old", encoding="utf-8")
            with self.assertRaisesRegex(SystemExit, "npm ci && npm run build"):
                script.copy_built_files()

    def test_a_source_distribution_builds_without_the_repository(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)  # no package.json next to python/: not the repository
            script = self.build_script(root)
            with self.assertRaisesRegex(SystemExit, "incomplete"):
                script.copy_built_files()
            for name in module.BUILT_FILES:
                (root / "python" / "src" / "bi_components" / "frontend" / name).write_text("// packed", encoding="utf-8")
            (root / "python" / "PKG-INFO").write_text("Metadata-Version: 2.1\nName: bi-components\nVersion: 9.8.7\n", encoding="utf-8")
            script.copy_built_files()
            self.assertEqual(script.version(), "9.8.7")


if __name__ == "__main__":
    unittest.main()
