import assert from "node:assert/strict";
import test from "node:test";
import { XApiSource } from "../src/sources/x-api.ts";

test("X API source resolves the user and collects only reset-relevant posts", async () => {
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push({
      url,
      authorization: new Headers(init?.headers).get("Authorization"),
    });
    if (url.includes("/by/username/")) {
      return Response.json({ data: { id: "123", username: "thsottiaux" } });
    }
    return Response.json({
      data: [
        {
          id: "p1",
          created_at: "2026-08-24T00:46:51.000Z",
          text: "Reset has been propagated to accounts.",
        },
        {
          id: "p2",
          created_at: "2026-08-24T00:50:00.000Z",
          text: "Model efficiency is important.",
        },
      ],
      meta: {},
    });
  };

  const source = new XApiSource({ bearerToken: "test-token", fetchImpl: fakeFetch });
  const posts = await source.collect({ sinceId: "100" });

  assert.equal(posts.length, 1);
  assert.equal(posts[0].sourcePostId, "p1");
  assert.equal(posts[0].suggestedLabel, "confirmed");
  assert.equal(requests.length, 2);
  assert.ok(requests.every((request) => request.authorization === "Bearer test-token"));
  assert.match(requests[1].url, /\/2\/users\/123\/tweets/);
  assert.match(requests[1].url, /since_id=100/);
  assert.match(requests[1].url, /exclude=retweets/);
});

test("X API source follows a bounded pagination token", async () => {
  let timelinePage = 0;
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/by/username/")) {
      return Response.json({ data: { id: "123", username: "thsottiaux" } });
    }
    timelinePage += 1;
    return Response.json({
      data: [
        {
          id: `p${timelinePage}`,
          created_at: `2026-08-2${timelinePage}T00:00:00.000Z`,
          text: "The reset will land tomorrow.",
        },
      ],
      meta: timelinePage === 1 ? { next_token: "next" } : {},
    });
  };

  const source = new XApiSource({ bearerToken: "test-token", fetchImpl: fakeFetch });
  const posts = await source.collect({ maxPages: 2 });
  assert.equal(posts.length, 2);
  assert.equal(timelinePage, 2);
});
