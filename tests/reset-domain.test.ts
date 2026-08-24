import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  auditHistory,
  assessResetText,
  classifyResetText,
  type SourcePost,
} from "../src/domain/reset.ts";

test("classifies direct completion separately from schedules and issues", () => {
  assert.equal(classifyResetText("The banked reset has landed."), "confirmed");
  assert.equal(classifyResetText("The reset will be there by 8pm PST."), "scheduled");
  assert.equal(classifyResetText("Reset is landing in the next hour."), "propagating");
  assert.equal(classifyResetText("Update on rate limits in Codex."), "issue");
  assert.equal(classifyResetText("Don't say reset."), "irrelevant");
});

test("classification assessments expose confidence and a review reason", () => {
  const scheduled = assessResetText("The reset will be there by 8pm PST.");
  assert.equal(scheduled.label, "scheduled");
  assert.ok(scheduled.confidence >= 0.9);
  assert.match(scheduled.reason, /时间/);

  const rumor = assessResetText("Maybe another reset?");
  assert.equal(rumor.label, "rumored");
  assert.ok(rumor.confidence <= 0.5);
});

test("seed history is unique and honestly reports insufficient evidence", async () => {
  const fixturePath = fileURLToPath(
    new URL("../data/fixtures/tibo-posts.seed.json", import.meta.url),
  );
  const posts = JSON.parse(await readFile(fixturePath, "utf8")) as SourcePost[];
  const audit = auditHistory(posts);

  assert.equal(audit.postCount, 11);
  assert.equal(audit.eventCount, 5);
  assert.equal(audit.resolvedEventCount, 4);
  assert.equal(audit.irrelevantCount, 1);
  assert.deepEqual(audit.duplicatePostIds, []);
  assert.deepEqual(audit.invalidRows, []);
  assert.equal(audit.accuracyStatus, "insufficient_evidence");
});
