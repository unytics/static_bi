"""The cases shared with the JavaScript: tests/fixtures/*.json, at the root of the repository.

    python3 -m unittest discover python/tests

The same files are read by tests/sql_compiler.test.mjs, tests/host_bridge.test.mjs and tests/query_spec.test.mjs.
A case is a call and what it gives: a value, or `error`, the whole message it is refused with. A case added
for one language fails in the other until it is ported.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "src"))

from bi_components import QueryError, spec as spec_module, sql  # noqa: E402

FIXTURES = HERE.parents[1] / "tests" / "fixtures"


def fixtures(name: str) -> list[dict]:
    return json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))


class FixturesTest(unittest.TestCase):

    def check(self, fixture: dict, run, expected):
        with self.subTest(fixture["name"]):
            if "error" in fixture:
                with self.assertRaises(QueryError) as refused:
                    run()
                self.assertEqual(str(refused.exception), fixture["error"])
            else:
                self.assertEqual(run(), expected)

    def test_compile_sql(self):
        for fixture in fixtures("compile_sql"):
            self.check(fixture, lambda: sql.compile_sql(fixture["spec"], **fixture.get("options", {})), fixture.get("sql"))

    def test_expressions(self):
        for fixture in fixtures("expressions"):
            if fixture["check"] == "validate_expression":
                run = lambda: sql.validate_expression(fixture["expression"], fixture.get("columns", []))  # noqa: E731
            else:
                run = lambda: sql.check_expression(fixture["expression"])  # noqa: E731
            self.check(fixture, run, fixture["expression"])  # an accepted expression is returned as it is

    def test_table_specs(self):
        for fixture in fixtures("table_spec"):
            if fixture["check"] == "validate_table_spec":
                run = lambda: sql.validate_table_spec(fixture["spec"], fixture["tables"])  # noqa: E731
            else:
                run = lambda: sql.check_table_spec(fixture["spec"])  # noqa: E731
            self.check(fixture, run, fixture["spec"])

    def test_applicable_filters(self):
        for fixture in fixtures("applicable_filters"):
            self.check(fixture, lambda: sql.applicable_filters(fixture["filters"], fixture["columns"]), fixture["result"])

    def test_validate_spec(self):
        for fixture in fixtures("validate_spec"):
            # In JavaScript a named query gets the selection the Host holds, and none when the Host holds none.
            # `state={}` says the same here (without `state`, Python keeps the selection sent with the name).
            config = {"state": {}, **fixture.get("config", {})}
            self.check(fixture, lambda: spec_module.validate_spec(fixture["raw"], **config), fixture.get("spec"))

    def test_filters(self):
        for fixture in fixtures("filters"):
            run = {
                "sanitize_filters": lambda: spec_module.sanitize_filters(fixture["filters"]),
                "sanitize_date_range": lambda: spec_module.sanitize_date_range(fixture["date_range"]),
                "restrict_filters": lambda: spec_module.restrict_filters(fixture["filters"], fixture["row_level_filters"]),
            }[fixture["function"]]
            self.check(fixture, run, fixture.get("result"))

    def test_query_spec(self):
        for fixture in fixtures("query_spec"):
            run = sql.split_alias if fixture["function"] == "split_alias" else sql.is_aggregate
            self.check(fixture, lambda: run(fixture["text"]), fixture["result"])

    def test_every_file_is_read(self):
        read = {"compile_sql", "expressions", "table_spec", "applicable_filters", "validate_spec", "filters", "query_spec"}
        self.assertEqual({path.stem for path in FIXTURES.glob("*.json")}, read)


if __name__ == "__main__":
    unittest.main()
