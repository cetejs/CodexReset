import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildDashboardModel } from "../src/dashboard/model.ts";
import type { SourcePost } from "../src/domain/reset.ts";
import { ResetDatabase } from "../src/storage/database.ts";

test("dashboard distinguishes live, reviewed, and accuracy evidence state", async () => {
  const fixture = fileURLToPath(new URL("../data/fixtures/tibo-posts.seed.json", import.meta.url));
  const posts = JSON.parse(await readFile(fixture, "utf8")) as SourcePost[];
  const database = new ResetDatabase(":memory:");
  try {
    database.importPosts(posts);
    const model = buildDashboardModel(database, new Date("2026-08-24T09:00:00.000Z"), {
      mode: "degraded",
      lastAttemptAt: "2026-08-24T09:00:00.000Z",
      lastSuccessAt: null,
      error: "X API returned HTTP 429",
    }) as {
      source: { mode: string; postCount: number };
      current: { state: string };
      accuracy: { evidenceStatus: string };
      history: Array<{ evidence: Array<{ text: string; url: string; label: string }> }>;
    };
    assert.equal(model.source.mode, "degraded");
    assert.equal(model.source.postCount, 11);
    assert.equal(model.current.state, "no_active_window");
    assert.equal(model.accuracy.evidenceStatus, "insufficient_evidence");
    assert.equal(model.history[0].evidence.length, 2);
    assert.match(model.history[0].evidence[0].text, /inefficiencies/i);
    assert.match(model.history[0].evidence[0].url, /^https:\/\/x\.com\//);
  } finally {
    database.close();
  }
});

test("dashboard exposes an immutable active prediction window", async () => {
  const fixture = fileURLToPath(new URL("../data/fixtures/tibo-posts.seed.json", import.meta.url));
  const posts = JSON.parse(await readFile(fixture, "utf8")) as SourcePost[];
  const database = new ResetDatabase(":memory:");
  try {
    database.importPosts(posts);
    database.createPrediction({
      predictionId: "active-dashboard",
      eventId: "global-2026-08-21-banked",
      createdAt: "2026-08-24T09:00:00.000Z",
      earliestAt: "2026-08-24T10:00:00.000Z",
      latestAt: "2026-08-24T12:00:00.000Z",
      confidence: 0.8,
      algorithmVersion: "rules-v1",
      status: "active",
      evidencePostIds: ["2090766694897619318"],
    });
    const model = buildDashboardModel(database, new Date("2026-08-24T09:30:00.000Z")) as {
      current: { state: string; confidence: number; evidenceCount: number };
    };
    assert.equal(model.current.state, "active_window");
    assert.equal(model.current.confidence, 0.8);
    assert.equal(model.current.evidenceCount, 1);
  } finally {
    database.close();
  }
});
