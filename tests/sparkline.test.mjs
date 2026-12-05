import test from 'node:test';
import assert from 'node:assert/strict';
import { sparklinePoints } from '../src/components/sparkline.js';

test('one point per value, from left to right, the biggest value at the top', () => {
  assert.deepEqual(sparklinePoints([0, 5, 10], 120, 28, 0), ['0,28 60,14 120,0']);
});

test('the line stays away from the edges, so that its stroke is not cut', () => {
  assert.deepEqual(sparklinePoints([0, 10], 120, 28), ['2,26 118,2']);
});

test('fewer than two numbers: nothing to draw', () => {
  assert.deepEqual(sparklinePoints([], 120, 28), []);
  assert.deepEqual(sparklinePoints([3], 120, 28), []);
  assert.deepEqual(sparklinePoints([null, 3, null], 120, 28), []);
  assert.deepEqual(sparklinePoints(undefined, 120, 28), []);
});

test('a flat series is drawn in the middle', () => {
  assert.deepEqual(sparklinePoints([4, 4, 4], 100, 20, 0), ['0,10 50,10 100,10']);
});

test('nulls break the line, and each value keeps its place in time', () => {
  assert.deepEqual(sparklinePoints([0, 10, null, 10, 0], 80, 10, 0), ['0,10 20,0', '60,0 80,10']);
});

test('a number alone between two breaks is not drawn', () => {
  assert.deepEqual(sparklinePoints([0, 10, null, 5, null], 80, 10, 0), ['0,10 20,0']);
});

test('what is not a finite number is a break: text, NaN, Infinity', () => {
  assert.deepEqual(sparklinePoints([1, 2, 'x', 2, 1], 80, 10, 0).length, 2);
  assert.deepEqual(sparklinePoints([1, 2, NaN, Infinity, 2, 1], 100, 10, 0).length, 2);
});

test('negative values', () => {
  assert.deepEqual(sparklinePoints([-10, 0, 10], 100, 20, 0), ['0,20 50,10 100,0']);
});
