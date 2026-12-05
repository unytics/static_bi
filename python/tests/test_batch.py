"""`answer_batch`, and the example of python/README.md run as it is written.

    python3 -m unittest discover python/tests
"""

from __future__ import annotations

import datetime
import json
import re
import sys
import unittest
import uuid
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "src"))

from bi_components import QueryError, answer_batch, compile_sql, restrict_filters, validate_spec  # noqa: E402
from bi_components.batch import plain  # noqa: E402

TABLE = {"mode": "table", "table": "sales", "metrics": ["sum(revenue)"], "dimensions": ["region"]}


class AnswerBatchTest(unittest.TestCase):

    def test_a_body_or_its_queries(self):
        resolve = lambda spec: {"rows": [{"asked": spec}], "meta": {"formats": {"asked": "int"}}}  # noqa: E731
        expected = {"answers": {"q1": {"rows": [{"asked": 1}], "meta": {"formats": {"asked": "int"}}}, "q2": {"rows": [{"asked": "top"}], "meta": {"formats": {"asked": "int"}}}}}
        self.assertEqual(answer_batch({"profile": "emea", "queries": {"q1": 1, "q2": "top"}}, resolve), expected)
        self.assertEqual(answer_batch({"q1": 1, "q2": "top"}, resolve), expected)
        self.assertEqual(answer_batch({"queries": {}}, resolve), {"answers": {}})

    def test_rows_alone_and_missing_meta(self):
        self.assertEqual(answer_batch({"a": 1}, lambda spec: [{"x": 1}]), {"answers": {"a": {"rows": [{"x": 1}], "meta": {}}}})
        self.assertEqual(answer_batch({"a": 1}, lambda spec: {"rows": ({"x": 1},)}), {"answers": {"a": {"rows": [{"x": 1}], "meta": {}}}})
        self.assertEqual(answer_batch({"a": 1}, lambda spec: None), {"answers": {"a": {"rows": [], "meta": {}}}})

    def test_one_refused_query_does_not_fail_the_others(self):
        def resolve(spec):
            if spec == "refused":
                raise QueryError("Access denied: no access to any region")
            if spec == "invalid":
                raise ValueError("Unknown metric: salary")
            return {"rows": [{"ok": True}]}
        answers = answer_batch({"a": "refused", "b": "fine", "c": "invalid"}, resolve)["answers"]
        self.assertEqual(answers["a"], {"error": "Access denied: no access to any region"})
        self.assertEqual(answers["b"], {"rows": [{"ok": True}], "meta": {}})
        self.assertEqual(answers["c"], {"error": "Unknown metric: salary"})

    def test_the_detail_of_any_other_error_goes_to_the_log_never_to_the_browser(self):
        def resolve(spec):
            raise RuntimeError("connection to db-internal-7:5432 refused, password=hunter2")
        with self.assertLogs("bi_components", level="ERROR") as logs:
            answers = answer_batch({"a": TABLE, "b": TABLE}, resolve)
        self.assertEqual(answers, {"answers": {"a": {"error": "Query failed"}, "b": {"error": "Query failed"}}})
        self.assertNotIn("hunter2", json.dumps(answers))
        self.assertIn("hunter2", "\n".join(logs.output))
        with self.assertLogs("bi_components", level="ERROR"):
            self.assertEqual(answer_batch({"a": 1}, lambda spec: {"rows": 42})["answers"]["a"], {"error": "Query failed"})

    def test_what_is_not_a_batch_is_refused_as_a_whole(self):
        for body in (None, "select 1", [TABLE], {"queries": "select 1"}, {"queries": [TABLE]}, {"queries": None}):
            with self.subTest(body=body), self.assertRaisesRegex(QueryError, "A batch is"):
                answer_batch(body, lambda spec: {"rows": []})
        many = {str(index): TABLE for index in range(101)}
        with self.assertRaisesRegex(QueryError, "A batch is at most 100 queries"):
            answer_batch(many, lambda spec: {"rows": []})
        self.assertEqual(len(answer_batch(many, lambda spec: {"rows": []}, max_queries=200)["answers"]), 101)
        self.assertIsInstance(QueryError("x"), ValueError)

    def test_values_are_made_plain_for_json(self):
        row = {
            "day": datetime.date(2026, 1, 5), "at": datetime.datetime(2026, 1, 5, 12, 30), "time": datetime.time(8, 0),
            "amount": Decimal("12.50"), "ratio": float("nan"), "infinite": float("inf"), "id": uuid.UUID(int=1),
            "tags": ("a", Decimal("1")), "nested": {"day": datetime.date(2026, 1, 5)}, "text": "x", "flag": True, "count": 3, "none": None,
            "duration": datetime.timedelta(minutes=2),
        }
        answer = answer_batch({"a": 1}, lambda spec: {"rows": [row], "meta": {"until": datetime.date(2026, 1, 31)}})["answers"]["a"]
        self.assertEqual(answer["rows"], [{
            "day": "2026-01-05", "at": "2026-01-05T12:30:00", "time": "08:00:00", "amount": 12.5, "ratio": None, "infinite": None,
            "id": "00000000-0000-0000-0000-000000000001", "tags": ["a", 1.0], "nested": {"day": "2026-01-05"}, "text": "x", "flag": True,
            "count": 3, "none": None, "duration": 120.0,
        }])
        self.assertEqual(answer["meta"], {"until": "2026-01-31"})
        json.dumps(answer, allow_nan=False)  # what a browser accepts
        self.assertEqual(plain(Decimal("3")), 3.0)


class GoalTest(unittest.TestCase):
    """The example of the brief and of the guide: validate, restrict, compile, run against DuckDB."""

    def test_the_three_calls_against_duckdb(self):
        try:
            import duckdb
        except ImportError:
            self.skipTest("DuckDB is not installed")
        db = duckdb.connect()
        db.execute("create table sales as select * from (values (date '2026-01-05', 'Bretagne', 120.0), (date '2026-01-06', 'Normandie', 80.0), (date '2026-02-01', 'Corse', 50.0)) t(date, region, revenue)")

        def run(sql):
            cursor = db.cursor().execute(sql)
            names = [column[0] for column in cursor.description]
            return [dict(zip(names, row)) for row in cursor.fetchall()]

        def resolve(spec):
            spec = validate_spec(spec, max_limit=5000)
            spec["filters"] = restrict_filters(spec["filters"], {"region": ["Bretagne", "Normandie"]})
            sql = compile_sql(spec, tables={"sales": ["date", "region", "revenue"]}, date_columns={"sales": "date"})
            return {"rows": run(sql), "meta": {}}

        body = {"queries": {
            "by_region": {**TABLE, "sort_by": "sum(revenue)"},
            "by_day": {"mode": "table", "table": "sales", "metrics": ["sum(revenue)"], "dimensions": ["date"], "date_range": ["2026-01-06", "2026-12-31"]},
            "one_region": {**TABLE, "filters": {"region": "Bretagne"}},
            "other_region": {**TABLE, "filters": {"region": "Corse"}},
            "other_table": {**TABLE, "table": "users"},
            "sub_query": {**TABLE, "metrics": ["(select count(*) from users)"]},
            "too_many_rows": {**TABLE, "limit": 5001},
            "semantic": {"mode": "semantic", "metrics": ["revenue"]},
        }}
        answers = answer_batch(body, resolve)["answers"]
        self.assertEqual(answers["by_region"]["rows"], [{"region": "Bretagne", "sum(revenue)": 120.0}, {"region": "Normandie", "sum(revenue)": 80.0}])
        self.assertEqual(answers["by_day"]["rows"], [{"date": "2026-01-06", "sum(revenue)": 80.0}])  # a date, as ISO text
        self.assertEqual(answers["one_region"]["rows"], [{"region": "Bretagne", "sum(revenue)": 120.0}])
        self.assertEqual(answers["other_region"], {"error": "Access denied: no access to the requested region"})
        self.assertEqual(answers["other_table"], {"error": "Unknown table: users"})
        self.assertEqual(answers["sub_query"], {"error": 'Forbidden keyword "select" in expression: (select count(*) from users)'})
        self.assertEqual(answers["too_many_rows"], {"error": "Invalid limit"})
        self.assertEqual(answers["semantic"], {"error": 'compileSQL only accepts a QuerySpec with mode "table"'})

    def test_the_fastapi_example_of_the_readme(self):
        try:
            import duckdb  # noqa: F401
            from fastapi.testclient import TestClient
        except ImportError:
            self.skipTest("FastAPI, httpx or DuckDB is not installed")
        readme = (HERE.parent / "README.md").read_text(encoding="utf-8")
        example = re.search(r"```python\n(import duckdb\n.*?)```", readme, re.DOTALL)[1]
        self.assertLessEqual(len(example.strip().splitlines()), 25)
        scope: dict = {}
        exec(compile(example, "python/README.md", "exec"), scope)  # noqa: S102 - the example of this repository
        client = TestClient(scope["app"])
        response = client.post("/api/queries", json={"queries": {"q1": {**TABLE, "sort_by": "region", "sort_ascending": True}, "q2": {**TABLE, "table": "users"}}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"answers": {
            "q1": {"rows": [{"region": "Bretagne", "sum(revenue)": 120.0}, {"region": "Normandie", "sum(revenue)": 80.0}], "meta": {}},
            "q2": {"error": "Unknown table: users"},
        }})
        self.assertEqual(client.post("/api/queries", json={"queries": "select 1"}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
