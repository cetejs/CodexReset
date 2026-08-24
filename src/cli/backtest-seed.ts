import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { SourcePost } from "../domain/reset.ts";
import { evaluatePrediction, summarizeAccuracy } from "../metrics/accuracy.ts";
import { predictFromPost } from "../prediction/rule-engine.ts";

const fixturePath = fileURLToPath(
  new URL("../../data/fixtures/tibo-posts.seed.json", import.meta.url),
);
const posts = JSON.parse(await readFile(fixturePath, "utf8")) as SourcePost[];
const events = Map.groupBy(
  posts.filter((post) => post.eventId),
  (post) => post.eventId as string,
);
const evaluations = [];

for (const [eventId, eventPosts] of events) {
  const ordered = [...eventPosts].sort(
    (a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt),
  );
  const observation = ordered.find((post) => post.humanLabel === "confirmed");
  if (!observation) continue;
  const predictions = ordered
    .filter((post) => Date.parse(post.publishedAt) < Date.parse(observation.publishedAt))
    .map((post) => predictFromPost(post, eventId))
    .filter((value) => value !== null);
  const latestPrediction = predictions.at(-1);
  if (!latestPrediction) continue;
  evaluations.push(
    evaluatePrediction({
      predictionId: latestPrediction.predictionId,
      earliestAt: latestPrediction.earliestAt,
      latestAt: latestPrediction.latestAt,
      observedAt: observation.publishedAt,
    }),
  );
}

console.log(JSON.stringify({ evaluations, summary: summarizeAccuracy(evaluations) }, null, 2));

