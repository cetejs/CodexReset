import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SourcePost } from "../domain/reset.ts";
import { predictFromPost } from "../prediction/rule-engine.ts";
import { ResetDatabase } from "../storage/database.ts";

const fixturePath = fileURLToPath(
  new URL("../../data/fixtures/tibo-posts.seed.json", import.meta.url),
);
const databasePath = resolve(process.argv[2] ?? ".data/codex-reset.db");
const posts = JSON.parse(await readFile(fixturePath, "utf8")) as SourcePost[];
const database = new ResetDatabase(databasePath);

try {
  const inserted = database.importPosts(posts);
  let snapshotsAdded = 0;
  const events = Map.groupBy(
    posts.filter((post) => post.eventId),
    (post) => post.eventId as string,
  );
  for (const [eventId, eventPosts] of events) {
    const ordered = [...eventPosts].sort(
      (a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt),
    );
    const confirmation = ordered.find((post) => post.humanLabel === "confirmed");
    if (!confirmation) continue;
    const candidate = ordered
      .filter((post) => Date.parse(post.publishedAt) < Date.parse(confirmation.publishedAt))
      .map((post) => predictFromPost(post, eventId))
      .filter((value) => value !== null)
      .at(-1);
    if (!candidate) continue;
    const predictionId = `seed-prediction-${eventId}`;
    if (!database.hasPrediction(predictionId)) {
      database.createPrediction({
        ...candidate,
        predictionId,
        status: "resolved",
        baselineName: "reviewed-seed-v1",
      });
      snapshotsAdded += 1;
    }
    database.addConfirmedObservation({
      observationId: `seed-confirmation-${eventId}`,
      eventId,
      observedAt: confirmation.publishedAt,
    });
  }
  console.log(JSON.stringify({
    databasePath,
    inserted,
    snapshotsAdded,
    total: database.listPosts().length,
  }, null, 2));
} finally {
  database.close();
}
