import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileSQL, validateExpression, checkExpression, checkTableSpec, validateTableSpec, applicableFilters } from '../src/connectors/sql_compiler.js';

// The cases are data, in tests/fixtures/: the Python package (python/src/bi_components/sql.py) is a port of
// this compiler, and python/tests/test_fixtures.py reads the same files. A case added here fails there
// until it is ported. `error` is the whole message; without it, the call must succeed.
const fixtures = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

function check(fixture, run, expected) {
  if ('error' in fixture) {
    assert.throws(run, { message: fixture.error });
  }
  else {
    assert.deepEqual(run(), expected);
  }
}

for (const fixture of fixtures('compile_sql')) {
  test(`compileSQL: ${fixture.name}`, () => {
    const { tables, date_columns: dateColumns } = fixture.options || {};
    check(fixture, () => compileSQL(fixture.spec, { tables, dateColumns }), fixture.sql);
  });
}

// An accepted expression, or spec, is returned as it is
for (const fixture of fixtures('expressions')) {
  test(`expression, ${fixture.name}`, () => {
    const run = fixture.check === 'validate_expression' ? () => validateExpression(fixture.expression, fixture.columns) : () => checkExpression(fixture.expression);
    check(fixture, run, fixture.expression);
  });
}

for (const fixture of fixtures('table_spec')) {
  test(`table spec, ${fixture.name}`, () => {
    const run = fixture.check === 'validate_table_spec' ? () => validateTableSpec(fixture.spec, fixture.tables) : () => checkTableSpec(fixture.spec);
    check(fixture, run, fixture.spec);
  });
}

for (const fixture of fixtures('applicable_filters')) {
  test(`applicableFilters: ${fixture.name}`, () => {
    check(fixture, () => applicableFilters(fixture.filters, fixture.columns), fixture.result);
  });
}
