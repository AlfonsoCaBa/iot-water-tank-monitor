import test from "node:test";
import assert from "node:assert/strict";
import {
  thresholdIsValid, selectHistory, splitHistoryAtGaps, currentAlerts,
} from "../dashboard/monitoring.mjs";

const now = Date.UTC(2026, 10, 30, 12);
const sample = {
  distanceCm: 11.54, liters: 1, fillPercent: 50, levelPercent: 51.3,
  endpointClamped: false, measuredAt: now, receivedAt: now,
};
const codes = (changes = {}) => currentAlerts({
  reading: sample, connected: true, now, hasSnapshot: true, readError: "",
  threshold: 20, ...changes,
}).map((alert) => alert.code);

test("a fresh, connected, healthy reading has no alerts", () => {
  assert.deepEqual(codes(), []);
  assert.deepEqual(codes({ reading: { ...sample, liters: 2, fillPercent: 100 } }), []);
});

test("low-water alert includes the threshold boundary and true empty readings", () => {
  assert.deepEqual(codes({ reading: { ...sample, liters: 0.4, fillPercent: 20 } }), ["low"]);
  assert.deepEqual(codes({ reading: { ...sample, liters: 0, fillPercent: 0 } }), ["low"]);
  assert.deepEqual(codes({ reading: { ...sample, liters: 0.402, fillPercent: 20.1 } }), []);
  assert.deepEqual(codes({ threshold: 50 }), ["low"]);
});

test("stale, disconnected, and invalid readings never produce a current low-water alert", () => {
  const low = { ...sample, liters: 0.2, fillPercent: 10 };
  assert.deepEqual(codes({ reading: low, connected: false }), ["connection"]);
  assert.deepEqual(codes({ reading: { ...low, measuredAt: now - 60_001 } }), ["stale"]);
  assert.deepEqual(codes({ reading: { ...low, receivedAt: now - 60_001 } }), ["stale"]);
  assert.deepEqual(codes({ reading: { ...low, measuredAt: now + 10_001 } }), ["clock"]);
  assert.deepEqual(codes({ reading: { ...low, liters: NaN } }), ["invalid"]);
  assert.deepEqual(codes({ reading: low, readError: "Denied" }), ["access"]);
  assert.deepEqual(codes({ reading: null }), ["missing"]);
  assert.deepEqual(codes({ hasSnapshot: false }), ["missing"]);
});

test("threshold preferences accept only whole percentages from 1 to 99", () => {
  for (const value of [1, 20, 99]) assert.equal(thresholdIsValid(value), true);
  for (const value of [0, 100, -1, 1.5, NaN, Infinity, "20", null]) {
    assert.equal(thresholdIsValid(value), false);
  }
});

test("history is filtered by window and validity, sorted, and does not mutate its input", () => {
  const older = { ...sample, measuredAt: now - 3_600_001 };
  const first = { ...sample, measuredAt: now - 3_600_000 };
  const last = { ...sample, measuredAt: now - 20_000 };
  const invalid = { ...sample, liters: "1" };
  const future = { ...sample, measuredAt: now + 10_001 };
  const receivedInFuture = { ...sample, receivedAt: now + 10_001 };
  const records = [last, older, invalid, first, future, receivedInFuture];
  assert.deepEqual(selectHistory(records, now, 1), [first, last]);
  assert.deepEqual(selectHistory(records, now, 6), [older, first, last]);
  assert.equal(records[0], last);
  assert.deepEqual(selectHistory(null, now, 1), []);
  assert.deepEqual(selectHistory(records, now, 5), []);
  assert.deepEqual(selectHistory(records, NaN, 1), []);
});

test("chart segments split across outages and retain isolated points and zero volume", () => {
  const records = [0, 20_000, 80_000, 140_001].map((offset) => ({
    ...sample, liters: 0, measuredAt: now + offset,
  }));
  const segments = splitHistoryAtGaps(records);
  assert.deepEqual(segments.map((segment) => segment.length), [3, 1]);
  assert.equal(segments[1][0].liters, 0);
  assert.deepEqual(splitHistoryAtGaps([]), []);
});
