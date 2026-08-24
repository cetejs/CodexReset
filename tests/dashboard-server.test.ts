import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { SourcePost } from "../src/domain/reset.ts";
import { startDashboardServer } from "../src/server/app.ts";
import { ResetDatabase } from "../src/storage/database.ts";
import type { BrowserPostSource, BrowserSourceStatus } from "../src/sources/x-browser.ts";

async function seedDatabase(path: string): Promise<void> {
  const fixture = fileURLToPath(new URL("../data/fixtures/tibo-posts.seed.json", import.meta.url));
  const posts = JSON.parse(await readFile(fixture, "utf8")) as SourcePost[];
  const database = new ResetDatabase(path);
  database.importPosts(posts);
  database.close();
}

async function cleanupDatabase(path: string, extraPaths: string[] = []): Promise<void> {
  await Promise.all(
    [path, `${path}-wal`, `${path}-shm`, ...extraPaths].map((candidate) => rm(candidate, { force: true })),
  );
}

test("dashboard serves static UI but protects API with a bearer token", async () => {
  const path = fileURLToPath(new URL(`../.data/test-dashboard-${process.pid}.db`, import.meta.url));
  await seedDatabase(path);
  const server = await startDashboardServer({ databasePath: path, token: "test-token" });
  try {
    const page = await fetch(server.url);
    assert.equal(page.status, 200);
    const pageText = await page.text();
    assert.match(pageText, /重置预测/);
    assert.match(pageText, /id="refresh-dashboard"/);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'none'/);

    const denied = await fetch(`${server.url}/api/dashboard`);
    assert.equal(denied.status, 401);

    const allowed = await fetch(`${server.url}/api/dashboard`, {
      headers: { Authorization: "Bearer test-token" },
    });
    assert.equal(allowed.status, 200);
    const payload = await allowed.json() as { source: { postCount: number }; history: unknown[] };
    assert.equal(payload.source.postCount, 11);
    assert.equal(payload.history.length, 5);

    const observed = await fetch(`${server.url}/api/observations`, {
      method: "POST",
      headers: { Authorization: "Bearer test-token", "Content-Type": "application/json" },
      body: JSON.stringify({ observedAt: "2026-08-24T09:05:00.000Z" }),
    });
    assert.equal(observed.status, 201);
    const withPersonal = await fetch(`${server.url}/api/dashboard`, {
      headers: { Authorization: "Bearer test-token" },
    });
    const personalPayload = await withPersonal.json() as {
      personal: { observationCount: number; observations: Array<{ observedAt: string }> };
    };
    assert.equal(personalPayload.personal.observationCount, 1);
    assert.equal(personalPayload.personal.observations[0].observedAt, "2026-08-24T09:05:00.000Z");

    const preflight = await fetch(`${server.url}/api/dashboard`, {
      method: "OPTIONS",
      headers: {
        Origin: "app://-",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "app://-");

    const embedded = await fetch(`${server.url}/api/dashboard`, {
      headers: { Origin: "app://-", Authorization: "Bearer test-token" },
    });
    assert.equal(embedded.status, 200);
    assert.equal(embedded.headers.get("access-control-allow-origin"), "app://-");
  } finally {
    await server.close();
    await cleanupDatabase(path);
  }
});

test("dashboard rejects non-loopback host headers", async () => {
  const path = fileURLToPath(new URL(`../.data/test-host-${process.pid}.db`, import.meta.url));
  await seedDatabase(path);
  const server = await startDashboardServer({ databasePath: path, token: "test-token" });
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const clientRequest = request(`${server.url}/api/dashboard`, {
        headers: { Host: "example.com", Authorization: "Bearer test-token" },
      }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode ?? 0));
      });
      clientRequest.on("error", reject);
      clientRequest.end();
    });
    assert.equal(status, 403);
  } finally {
    await server.close();
    await cleanupDatabase(path);
  }
});

test("dashboard validates, encrypts, reports, and clears an X API token", async () => {
  const path = fileURLToPath(new URL(`../.data/test-settings-${process.pid}.db`, import.meta.url));
  const credentialPath = `${path}.token`;
  await seedDatabase(path);
  const authorizations: Array<string | null> = [];
  const requestUrls: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    requestUrls.push(String(input));
    authorizations.push(new Headers(init?.headers).get("Authorization"));
    if (String(input).includes("/by/username/")) {
      return Response.json({ data: { id: "123", username: "thsottiaux" } });
    }
    return Response.json({
      data: [{
        id: "settings-post",
        created_at: "2026-08-24T10:00:00.000Z",
        text: "The reset will land tomorrow.",
      }],
      meta: {},
    });
  };
  const server = await startDashboardServer({
    databasePath: path,
    credentialPath,
    token: "test-token",
    xApiFetchImpl: fakeFetch,
    xApiBaseUrl: "https://x.test",
  });
  const authorization = { Authorization: "Bearer test-token" };
  try {
    const saved = await fetch(`${server.url}/api/settings/x-token`, {
      method: "PUT",
      headers: { ...authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ token: "valid-test-bearer-token" }),
    });
    assert.equal(saved.status, 200, `${await saved.clone().text()} ${JSON.stringify(requestUrls)}`);
    assert.ok(authorizations.every((value) => value === "Bearer valid-test-bearer-token"));

    const refreshed = await fetch(`${server.url}/api/refresh`, {
      method: "POST",
      headers: authorization,
    });
    assert.equal(refreshed.status, 200);
    const refreshedPayload = await refreshed.json() as { inserted: number };
    assert.equal(refreshedPayload.inserted, 0);

    const settings = await fetch(`${server.url}/api/settings`, { headers: authorization });
    const payload = await settings.json() as { xApi: { configured: boolean; managedBy: string } };
    assert.deepEqual(payload.xApi, { configured: true, managedBy: "windows_dpapi" });

    const reviews = await fetch(`${server.url}/api/reviews`, { headers: authorization });
    const reviewPayload = await reviews.json() as { items: Array<{ postId: string; suggestedLabel: string }> };
    assert.deepEqual(reviewPayload.items, [{
      postId: "settings-post",
      authorHandle: "thsottiaux",
      publishedAt: "2026-08-24T10:00:00.000Z",
      url: "https://x.com/thsottiaux/status/settings-post",
      text: "The reset will land tomorrow.",
      suggestedLabel: "announced",
      suggestedEventId: "global-review-2026-08-24",
      confidence: 0.8,
      reason: "包含未来重置承诺但时间范围较宽",
    }]);
    const approved = await fetch(`${server.url}/api/reviews/settings-post`, {
      method: "POST",
      headers: { ...authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved" }),
    });
    assert.equal(approved.status, 200);

    const predicted = await fetch(`${server.url}/api/dashboard`, { headers: authorization });
    const predictedPayload = await predicted.json() as {
      current: { state: string; earliestAt: string | null; latestAt: string | null };
    };
    assert.equal(predictedPayload.current.state, "active_window");
    assert.ok(predictedPayload.current.earliestAt);
    assert.ok(predictedPayload.current.latestAt);

    const encrypted = await readFile(credentialPath, "utf8");
    assert.doesNotMatch(encrypted, /valid-test-bearer-token/);

    const cleared = await fetch(`${server.url}/api/settings/x-token`, {
      method: "DELETE",
      headers: authorization,
    });
    assert.equal(cleared.status, 200);
  } finally {
    await server.close();
    await cleanupDatabase(path, [credentialPath]);
  }
});

test("browser session can connect and add visible Tibo posts to the review queue", async () => {
  const path = fileURLToPath(new URL(`../.data/test-browser-${process.pid}.db`, import.meta.url));
  await seedDatabase(path);
  let browserStatus: BrowserSourceStatus = {
    connected: false,
    authenticated: false,
    profileUrl: "https://x.com/thsottiaux",
  };
  const browserSource: BrowserPostSource = {
    status: async () => browserStatus,
    launch: async () => {
      browserStatus = { ...browserStatus, connected: true };
      return browserStatus;
    },
    collect: async () => [{
      source: "manual",
      sourcePostId: "browser-post-1",
      authorHandle: "thsottiaux",
      publishedAt: "2026-08-24T12:00:00.000Z",
      url: "https://x.com/thsottiaux/status/browser-post-1",
      text: "The reset will land tomorrow.",
      suggestedLabel: "announced",
    }],
  };
  const server = await startDashboardServer({
    databasePath: path,
    token: "test-token",
    browserSource,
  });
  const authorization = { Authorization: "Bearer test-token" };
  try {
    const connected = await fetch(`${server.url}/api/browser/connect`, {
      method: "POST",
      headers: authorization,
    });
    assert.equal(connected.status, 200);
    browserStatus = { ...browserStatus, authenticated: true };

    const refreshed = await fetch(`${server.url}/api/browser/refresh`, {
      method: "POST",
      headers: authorization,
    });
    assert.equal(refreshed.status, 200);
    const refreshPayload = await refreshed.json() as { inserted: number; source: { mode: string } };
    assert.equal(refreshPayload.inserted, 1);
    assert.equal(refreshPayload.source.mode, "browser");

    const reviews = await fetch(`${server.url}/api/reviews`, { headers: authorization });
    const reviewPayload = await reviews.json() as { items: Array<{ postId: string }> };
    assert.ok(reviewPayload.items.some((item) => item.postId === "browser-post-1"));
  } finally {
    await server.close();
    await cleanupDatabase(path);
  }
});
