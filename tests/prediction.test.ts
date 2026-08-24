import assert from "node:assert/strict";
import test from "node:test";
import type { SourcePost } from "../src/domain/reset.ts";
import { evaluatePrediction, summarizeAccuracy } from "../src/metrics/accuracy.ts";
import { predictFromPost } from "../src/prediction/rule-engine.ts";

function post(text: string, publishedAt = "2026-08-21T23:40:34.000Z"): SourcePost {
  return {
    source: "x",
    sourcePostId: "p1",
    authorHandle: "thsottiaux",
    publishedAt,
    url: "https://x.com/thsottiaux/status/p1",
    text,
    eventId: "event-1",
    humanLabel: "scheduled",
  };
}

test("explicit 'by' deadlines produce a bounded interval from publication to deadline", () => {
  const result = predictFromPost(
    post("The banked reset will be there by 8pm PST."),
    "event-1",
  );
  assert.ok(result);
  assert.equal(result.earliestAt, "2026-08-21T23:40:34.000Z");
  assert.equal(result.latestAt, "2026-08-22T04:00:00.000Z");
  assert.equal(result.confidence, 0.9);
  assert.equal(result.requiresHumanReview, false);
});

test("relative next-hour language produces a deliberately wider interval", () => {
  const result = predictFromPost(
    post("Enjoy a reset. Landing in the next hour or so.", "2026-08-13T01:01:37.000Z"),
    "event-2",
  );
  assert.ok(result);
  assert.equal(result.earliestAt, "2026-08-13T01:31:37.000Z");
  assert.equal(result.latestAt, "2026-08-13T02:31:37.000Z");
});

test("malformed 14pm expressions require human review", () => {
  const result = predictFromPost(post("Reset will land around 14pm PST tomorrow."), "event-3");
  assert.ok(result);
  assert.equal(result.requiresHumanReview, true);
  assert.equal(result.confidence, 0.25);
});

test("accuracy includes coverage and interval sharpness but gates small samples", () => {
  const evaluation = evaluatePrediction({
    predictionId: "pred-1",
    earliestAt: "2026-08-21T23:40:34.000Z",
    latestAt: "2026-08-22T04:00:00.000Z",
    observedAt: "2026-08-22T00:50:36.000Z",
  });
  assert.equal(evaluation.covered, true);
  assert.ok(evaluation.intervalWidthMinutes > 259 && evaluation.intervalWidthMinutes < 261);
  const summary = summarizeAccuracy([evaluation]);
  assert.equal(summary.sampleCount, 1);
  assert.equal(summary.intervalCoverage, 1);
  assert.equal(summary.evidenceStatus, "insufficient_evidence");
  assert.equal(summary.meanConfidenceError, null);
});
