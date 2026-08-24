import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { auditHistory, type SourcePost } from "../domain/reset.ts";

const fixturePath = fileURLToPath(
  new URL("../../data/fixtures/tibo-posts.seed.json", import.meta.url),
);
const posts = JSON.parse(await readFile(fixturePath, "utf8")) as SourcePost[];
const audit = auditHistory(posts);

console.log(JSON.stringify(audit, null, 2));

if (audit.duplicatePostIds.length > 0 || audit.invalidRows.length > 0) {
  process.exitCode = 1;
}

