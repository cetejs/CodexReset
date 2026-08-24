import type { ResetLabel } from "../domain/reset.ts";

export interface CollectedPost {
  source: "x" | "manual";
  sourcePostId: string;
  authorHandle: string;
  publishedAt: string;
  url: string;
  text: string;
  suggestedLabel: ResetLabel;
}

export interface CollectOptions {
  sinceId?: string;
  maxPages?: number;
}

export interface PostSource {
  collect(options?: CollectOptions): Promise<CollectedPost[]>;
}

