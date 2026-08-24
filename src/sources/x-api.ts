import { classifyResetText } from "../domain/reset.ts";
import type { CollectedPost, CollectOptions, PostSource } from "./types.ts";

interface XUserResponse {
  data?: { id: string; username: string };
  errors?: Array<{ detail?: string; title?: string }>;
}

interface XTimelineResponse {
  data?: Array<{ id: string; text: string; created_at?: string }>;
  meta?: { next_token?: string };
  errors?: Array<{ detail?: string; title?: string }>;
}

export interface XApiSourceOptions {
  bearerToken: string;
  username?: string;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
}

export class XApiSource implements PostSource {
  readonly #bearerToken: string;
  readonly #username: string;
  readonly #fetch: typeof fetch;
  readonly #apiBaseUrl: string;

  constructor(options: XApiSourceOptions) {
    if (!options.bearerToken) throw new Error("X bearer token is required");
    this.#bearerToken = options.bearerToken;
    this.#username = options.username ?? "thsottiaux";
    this.#fetch = options.fetchImpl ?? fetch;
    this.#apiBaseUrl = options.apiBaseUrl ?? "https://api.x.com";
  }

  async #getJson<T>(url: URL): Promise<T> {
    const response = await this.#fetch(url, {
      headers: { Authorization: `Bearer ${this.#bearerToken}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      throw new Error(`X API returned HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  }

  async collect(options: CollectOptions = {}): Promise<CollectedPost[]> {
    const userUrl = new URL(
      `/2/users/by/username/${encodeURIComponent(this.#username)}`,
      this.#apiBaseUrl,
    );
    const user = await this.#getJson<XUserResponse>(userUrl);
    if (!user.data?.id) {
      throw new Error(user.errors?.[0]?.detail ?? "X user lookup returned no user ID");
    }

    const posts: CollectedPost[] = [];
    const maxPages = Math.min(Math.max(options.maxPages ?? 1, 1), 20);
    let nextToken: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      const timelineUrl = new URL(`/2/users/${user.data.id}/tweets`, this.#apiBaseUrl);
      timelineUrl.searchParams.set("max_results", "100");
      timelineUrl.searchParams.set("tweet.fields", "created_at");
      timelineUrl.searchParams.set("exclude", "retweets");
      if (options.sinceId) timelineUrl.searchParams.set("since_id", options.sinceId);
      if (nextToken) timelineUrl.searchParams.set("pagination_token", nextToken);

      const timeline = await this.#getJson<XTimelineResponse>(timelineUrl);
      for (const post of timeline.data ?? []) {
        if (!post.created_at) continue;
        const suggestedLabel = classifyResetText(post.text);
        if (suggestedLabel === "irrelevant") continue;
        posts.push({
          source: "x",
          sourcePostId: post.id,
          authorHandle: user.data.username,
          publishedAt: new Date(post.created_at).toISOString(),
          url: `https://x.com/${user.data.username}/status/${post.id}`,
          text: post.text,
          suggestedLabel,
        });
      }

      nextToken = timeline.meta?.next_token;
      if (!nextToken) break;
    }

    return posts;
  }
}

