import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { SourcePost } from "../src/domain/reset.ts";
import { ResetDatabase } from "../src/storage/database.ts";

async function loadSeed(): Promise<SourcePost[]> {
  const path = fileURLToPath(new URL("../data/fixtures/tibo-posts.seed.json", import.meta.url));
  return JSON.parse(await readFile(path, "utf8")) as SourcePost[];
}

test("seed import is idempotent and preserves raw posts", async () => {
  const database = new ResetDatabase(":memory:");
  try {
    const seed = await loadSeed();
    assert.equal(database.importPosts(seed, "2026-08-24T08:00:00.000Z"), 11);
    assert.equal(database.importPosts(seed, "2026-08-24T08:01:00.000Z"), 0);
    assert.equal(database.listPosts().length, 11);
    assert.equal(database.countEvents(), 5);
    assert.deepEqual(database.labelsForEvent("global-2026-08-21-banked"), [
      "announced",
      "scheduled",
      "confirmed",
    ]);
  } finally {
    database.close();
  }
});

test("prediction snapshots are immutable at the SQLite layer", async () => {
  const database = new ResetDatabase(":memory:");
  try {
    const seed = await loadSeed();
    database.importPosts(seed);
    database.createPrediction({
      predictionId: "pred-001",
      eventId: "global-2026-08-21-banked",
      createdAt: "2026-08-21T11:45:00.000Z",
      earliestAt: "2026-08-21T23:00:00.000Z",
      latestAt: "2026-08-22T04:00:00.000Z",
      confidence: 0.65,
      algorithmVersion: "rules-v1",
      status: "resolved",
      evidencePostIds: ["2090766694897619318"],
    });

    assert.throws(
      () => database.updatePredictionForTest("pred-001", 0.99),
      /prediction snapshots are immutable/,
    );
  } finally {
    database.close();
  }
});

test("active predictions use append-only transitions", async () => {
  const database = new ResetDatabase(":memory:");
  try {
    const seed = await loadSeed();
    database.importPosts(seed);
    database.createPrediction({
      predictionId: "active-001",
      eventId: "global-2026-08-21-banked",
      createdAt: "2026-08-21T11:45:00.000Z",
      earliestAt: "2026-08-21T23:00:00.000Z",
      latestAt: "2026-08-22T04:00:00.000Z",
      confidence: 0.65,
      algorithmVersion: "rules-v1",
      status: "active",
      evidencePostIds: ["2090766694897619318"],
    });
    assert.equal(database.activePrediction()?.prediction_id, "active-001");
    assert.equal(database.transitionActivePredictions({
      status: "resolved",
      eventId: "global-2026-08-21-banked",
      occurredAt: "2026-08-22T00:50:36.000Z",
      reason: "confirmed",
    }), 1);
    assert.equal(database.activePrediction(), null);
    assert.equal(database.transitionActivePredictions({
      status: "resolved",
      eventId: "global-2026-08-21-banked",
      occurredAt: "2026-08-22T00:50:36.000Z",
      reason: "duplicate confirmation",
    }), 0);
  } finally {
    database.close();
  }
});

test("review candidates only become event evidence after approval", async () => {
  const database = new ResetDatabase(":memory:");
  try {
    const seed = await loadSeed();
    database.importPosts(seed);
    assert.equal(database.enqueueReviews([{
      sourcePostId: "2090964822422949999",
      suggestedLabel: "confirmed",
      suggestedEventId: "global-review-2026-08-21",
      confidence: 0.98,
      reason: "已确认",
      classifiedAt: "2026-08-24T09:59:00.000Z",
    }]), 0);
    database.enqueueReviews([{
      sourcePostId: "2091033630147854385",
      suggestedLabel: "issue",
      suggestedEventId: "global-review-2026-08-21",
      confidence: 0.72,
      reason: "限额问题",
      classifiedAt: "2026-08-24T10:00:00.000Z",
    }]);
    assert.equal(database.pendingReviewCount(), 1);
    assert.equal(database.listPendingReviews()[0].suggested_label, "issue");
    database.reviewPost({
      sourcePostId: "2091033630147854385",
      decision: "approved",
      now: "2026-08-24T10:01:00.000Z",
    });
    assert.equal(database.pendingReviewCount(), 0);
    assert.deepEqual(database.labelsForEvent("global-review-2026-08-21"), ["issue"]);
  } finally {
    database.close();
  }
});
