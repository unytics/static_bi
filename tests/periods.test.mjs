import test from 'node:test';
import assert from 'node:assert/strict';
import { previousRange } from '../src/periods.js';

test('yoy: both dates one year earlier', () => {
  assert.deepEqual(previousRange(['2026-06-01', '2026-11-29'], 'yoy'), ['2025-06-01', '2025-11-29']);
  assert.deepEqual(previousRange(['2026-01-01', '2026-12-31'], 'yoy'), ['2025-01-01', '2025-12-31']);
});

test('yoy: 29 February becomes 28, and 28 February stays 28', () => {
  assert.deepEqual(previousRange(['2024-02-01', '2024-02-29'], 'yoy'), ['2023-02-01', '2023-02-28']);
  assert.deepEqual(previousRange(['2024-02-29', '2024-03-31'], 'yoy'), ['2023-02-28', '2023-03-31']);
  assert.deepEqual(previousRange(['2025-02-01', '2025-02-28'], 'yoy'), ['2024-02-01', '2024-02-28']);
});

test('mom: both dates one month earlier, clamped to the end of the month', () => {
  assert.deepEqual(previousRange(['2026-11-01', '2026-11-30'], 'mom'), ['2026-10-01', '2026-10-30']);
  assert.deepEqual(previousRange(['2026-03-01', '2026-03-31'], 'mom'), ['2026-02-01', '2026-02-28']);
  assert.deepEqual(previousRange(['2024-03-30', '2024-03-31'], 'mom'), ['2024-02-29', '2024-02-29']);
  assert.deepEqual(previousRange(['2026-05-31', '2026-07-31'], 'mom'), ['2026-04-30', '2026-06-30']);
});

test('mom: January goes back to December of the year before', () => {
  assert.deepEqual(previousRange(['2026-01-01', '2026-01-31'], 'mom'), ['2025-12-01', '2025-12-31']);
});

test('prev_period: the same number of days, ending the day before the start', () => {
  assert.deepEqual(previousRange(['2026-11-01', '2026-11-30'], 'prev_period'), ['2026-10-02', '2026-10-31']);
  assert.deepEqual(previousRange(['2026-01-01', '2026-01-07'], 'prev_period'), ['2025-12-25', '2025-12-31']);
  // across the end of a leap February
  assert.deepEqual(previousRange(['2024-03-01', '2024-03-10'], 'prev_period'), ['2024-02-20', '2024-02-29']);
});

test('a period of one day', () => {
  assert.deepEqual(previousRange(['2026-03-01', '2026-03-01'], 'prev_period'), ['2026-02-28', '2026-02-28']);
  assert.deepEqual(previousRange(['2024-02-29', '2024-02-29'], 'yoy'), ['2023-02-28', '2023-02-28']);
  assert.deepEqual(previousRange(['2026-03-31', '2026-03-31'], 'mom'), ['2026-02-28', '2026-02-28']);
});

test('a time zone does not move the dates: days around a change of hour', () => {
  assert.deepEqual(previousRange(['2026-03-29', '2026-03-30'], 'prev_period'), ['2026-03-27', '2026-03-28']);
  assert.deepEqual(previousRange(['2026-10-25', '2026-10-26'], 'prev_period'), ['2026-10-23', '2026-10-24']);
});

test('nothing to compare with: no range, an unknown method, dates that are not days', () => {
  assert.equal(previousRange(null, 'yoy'), null);
  assert.equal(previousRange(['2026-01-01'], 'yoy'), null);
  assert.equal(previousRange(['2026-01-01', '2026-01-31'], null), null);
  assert.equal(previousRange(['2026-01-01', '2026-01-31'], 'wow'), null);
  assert.equal(previousRange(['2026-02-30', '2026-03-31'], 'yoy'), null);
  assert.equal(previousRange(['2026-1-1', '2026-01-31'], 'yoy'), null);
  assert.equal(previousRange(['2026-02-01', '2026-01-01'], 'yoy'), null);
});
