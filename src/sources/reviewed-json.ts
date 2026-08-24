import { readFile } from "node:fs/promises";
import { auditHistory, RESET_LABELS, type SourcePost } from "../domain/reset.ts";

export async function loadReviewedJson(path: string): Promise<SourcePost[]> {
  const value = JSON.parse(await readFile(path, "utf8")) as unknown;
  if (!Array.isArray(value)) throw new Error("reviewed JSON must contain an array");

  const posts = value as SourcePost[];
  for (const [index, post] of posts.entries()) {
    if (!post || typeof post !== "object") throw new Error(`row ${index} is not an object`);
    if (!RESET_LABELS.includes(post.humanLabel)) {
      throw new Error(`row ${index} has an unsupported humanLabel`);
    }
    for (const field of ["sourcePostId", "authorHandle", "publishedAt", "url", "text"] as const) {
      if (typeof post[field] !== "string" || post[field].length === 0) {
        throw new Error(`row ${index} has an invalid ${field}`);
      }
    }
  }

  const audit = auditHistory(posts);
  if (audit.duplicatePostIds.length > 0) {
    throw new Error(`reviewed JSON contains duplicate post IDs: ${audit.duplicatePostIds.join(", ")}`);
  }
  return posts;
}

