import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { buildDashboardModel } from "../dashboard/model.ts";
import { assessResetText, RESET_LABELS, type ResetLabel, type SourcePost } from "../domain/reset.ts";
import { createAccessToken, isValidBearerToken } from "../security/access-token.ts";
import { WindowsCredentialStore } from "../security/credential-store.ts";
import { isAllowedLoopbackHost, isAllowedOrigin, SECURITY_HEADERS } from "../security/http-policy.ts";
import { ResetDatabase } from "../storage/database.ts";
import { XApiSource } from "../sources/x-api.ts";
import { ChromeXPostSource, type BrowserPostSource } from "../sources/x-browser.ts";
import type { CollectedPost } from "../sources/types.ts";
import { predictFromPost } from "../prediction/rule-engine.ts";

const PUBLIC_DIRECTORY = fileURLToPath(new URL("../../public/", import.meta.url));
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function headers(response: ServerResponse, status = 200, extra: Record<string, string> = {}): void {
  response.writeHead(status, { ...SECURITY_HEADERS, ...extra });
}

function json(response: ServerResponse, status: number, value: unknown): void {
  headers(response, status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

function suggestedEventId(publishedAt: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(publishedAt)).map((part) => [part.type, part.value]),
  );
  return `global-review-${parts.year}-${parts.month}-${parts.day}`;
}

async function bodyJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) throw new Error("request body too large");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export interface DashboardServer {
  url: string;
  token: string;
  close(): Promise<void>;
}

export async function startDashboardServer(options: {
  databasePath: string;
  port?: number;
  token?: string;
  xBearerToken?: string;
  xApiFetchImpl?: typeof fetch;
  xApiBaseUrl?: string;
  credentialPath?: string;
  browserSource?: BrowserPostSource;
}): Promise<DashboardServer> {
  const database = new ResetDatabase(options.databasePath);
  const token = options.token ?? createAccessToken();
  const environmentBearerToken = options.xBearerToken ?? process.env.X_BEARER_TOKEN;
  const credentialStore = new WindowsCredentialStore(
    options.credentialPath ?? `${options.databasePath}.x-token.dpapi`,
  );
  let credentialLoadError: string | null = null;
  let storedBearerToken: string | null = null;
  if (!environmentBearerToken) {
    try {
      storedBearerToken = await credentialStore.load();
    } catch (error) {
      credentialLoadError = error instanceof Error ? error.message : "Credential could not be read";
    }
  }
  let xBearerToken = environmentBearerToken ?? storedBearerToken ?? undefined;
  const browserSource = options.browserSource ?? new ChromeXPostSource({
    profilePath: resolve(dirname(options.databasePath), "..", "browser-profile"),
  });
  let boundPort = 0;
  let sourceStatus = {
    mode: "reviewed_seed" as "x_api" | "browser" | "reviewed_seed" | "degraded",
    lastAttemptAt: null as string | null,
    lastSuccessAt: null as string | null,
    error: credentialLoadError,
  };
  let lastRefresh = 0;
  let lastBrowserRefresh = 0;

  function ingestCollected(collected: CollectedPost[]): number {
    const posts: SourcePost[] = collected.map((post) => ({
      ...post,
      eventId: null,
      humanLabel: post.suggestedLabel,
    }));
    const inserted = database.importPosts(posts);
    const classifiedAt = new Date().toISOString();
    database.enqueueReviews(collected.map((post) => {
      const assessment = assessResetText(post.text);
      return {
        sourcePostId: post.sourcePostId,
        suggestedLabel: assessment.label,
        suggestedEventId: suggestedEventId(post.publishedAt),
        confidence: assessment.confidence,
        reason: assessment.reason,
        classifiedAt,
      };
    }));
    return inserted;
  }

  async function collectSource(
    bearerToken: string,
    collectOptions: { maxPages?: number; incremental?: boolean } = {},
  ): Promise<number> {
    const collected = await new XApiSource({
      bearerToken,
      fetchImpl: options.xApiFetchImpl,
      apiBaseUrl: options.xApiBaseUrl,
    }).collect({
      maxPages: collectOptions.maxPages ?? 2,
      sinceId: collectOptions.incremental === false ? undefined : database.latestXPostId(),
    });
    return ingestCollected(collected);
  }

  async function refreshBrowser(force = false): Promise<number> {
    if (!force && Date.now() - lastBrowserRefresh < 60_000) return 0;
    lastBrowserRefresh = Date.now();
    sourceStatus.lastAttemptAt = new Date().toISOString();
    try {
      const inserted = ingestCollected(await browserSource.collect());
      sourceStatus = {
        mode: "browser",
        lastAttemptAt: sourceStatus.lastAttemptAt,
        lastSuccessAt: new Date().toISOString(),
        error: null,
      };
      return inserted;
    } catch (error) {
      sourceStatus.mode = "degraded";
      sourceStatus.error = error instanceof Error ? error.message : "浏览器增量抓取失败";
      return 0;
    }
  }

  async function refreshSource(force = false): Promise<number> {
    if (!xBearerToken) return 0;
    if (!force && Date.now() - lastRefresh < 60_000) return 0;
    lastRefresh = Date.now();
    sourceStatus.lastAttemptAt = new Date().toISOString();
    try {
      const inserted = await collectSource(xBearerToken);
      sourceStatus = {
        mode: "x_api",
        lastAttemptAt: sourceStatus.lastAttemptAt,
        lastSuccessAt: new Date().toISOString(),
        error: null,
      };
      return inserted;
    } catch (error) {
      sourceStatus.mode = "degraded";
      sourceStatus.error = error instanceof Error ? error.message : "X API refresh failed";
      return 0;
    }
  }

  const server = createServer(async (request, response) => {
    try {
      if (!isAllowedLoopbackHost(request.headers.host) || !isAllowedOrigin(request.headers.origin, boundPort)) {
        return json(response, 403, { error: "loopback access required" });
      }
      if (request.headers.origin === "app://-") {
        response.setHeader("Access-Control-Allow-Origin", "app://-");
        response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        response.setHeader("Vary", "Origin");
      }
      if (request.method === "OPTIONS") {
        headers(response, 204);
        return response.end();
      }
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host}`);
      if (request.method === "GET" && requestUrl.pathname === "/health") {
        return json(response, 200, { status: "ok", sourceMode: sourceStatus.mode });
      }
      if (requestUrl.pathname.startsWith("/api/")) {
        if (!isValidBearerToken(request.headers.authorization, token)) {
          return json(response, 401, { error: "invalid access token" });
        }
        if (request.method === "GET" && requestUrl.pathname === "/api/dashboard") {
          if (xBearerToken) {
            await refreshSource();
          } else {
            const browserStatus = await browserSource.status();
            if (browserStatus.authenticated) await refreshBrowser();
          }
          return json(response, 200, buildDashboardModel(database, new Date(), sourceStatus));
        }
        if (request.method === "GET" && requestUrl.pathname === "/api/settings") {
          const browser = await browserSource.status();
          return json(response, 200, {
            xApi: {
              configured: Boolean(xBearerToken),
              managedBy: environmentBearerToken ? "environment" : xBearerToken ? "windows_dpapi" : "none",
            },
            browser,
            source: sourceStatus,
          });
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/browser/connect") {
          const browser = await browserSource.launch();
          return json(response, 200, { browser });
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/browser/refresh") {
          const browser = await browserSource.status();
          if (!browser.authenticated) {
            return json(response, 409, { error: "请先在专用 Chrome 窗口中登录 X", browser });
          }
          const inserted = await refreshBrowser(true);
          return json(response, sourceStatus.mode === "browser" ? 200 : 502, {
            inserted,
            source: sourceStatus,
          });
        }
        if (request.method === "PUT" && requestUrl.pathname === "/api/settings/x-token") {
          if (environmentBearerToken) {
            return json(response, 409, { error: "X API token is managed by the environment" });
          }
          const body = await bodyJson(request);
          const candidate = typeof body.token === "string" ? body.token.trim() : "";
          if (candidate.length < 10 || candidate.length > 4096 || /\s/.test(candidate)) {
            return json(response, 400, { error: "X API token format is invalid" });
          }
          try {
            await collectSource(candidate);
          } catch (error) {
            return json(response, 400, {
              error: error instanceof Error ? error.message : "X API validation failed",
            });
          }
          await credentialStore.save(candidate);
          xBearerToken = candidate;
          lastRefresh = Date.now();
          sourceStatus = {
            mode: "x_api",
            lastAttemptAt: new Date().toISOString(),
            lastSuccessAt: new Date().toISOString(),
            error: null,
          };
          return json(response, 200, { configured: true, source: sourceStatus });
        }
        if (request.method === "DELETE" && requestUrl.pathname === "/api/settings/x-token") {
          if (environmentBearerToken) {
            return json(response, 409, { error: "X API token is managed by the environment" });
          }
          await credentialStore.clear();
          xBearerToken = undefined;
          lastRefresh = 0;
          sourceStatus = {
            mode: "reviewed_seed",
            lastAttemptAt: null,
            lastSuccessAt: null,
            error: null,
          };
          return json(response, 200, { configured: false, source: sourceStatus });
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/refresh") {
          if (!xBearerToken) return json(response, 409, { error: "X API token is not configured" });
          const inserted = await refreshSource(true);
          return json(response, sourceStatus.mode === "x_api" ? 200 : 502, { inserted, source: sourceStatus });
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/backfill") {
          if (!xBearerToken) return json(response, 409, { error: "X API token is not configured" });
          sourceStatus.lastAttemptAt = new Date().toISOString();
          try {
            const inserted = await collectSource(xBearerToken, { maxPages: 20, incremental: false });
            sourceStatus = {
              mode: "x_api",
              lastAttemptAt: sourceStatus.lastAttemptAt,
              lastSuccessAt: new Date().toISOString(),
              error: null,
            };
            return json(response, 200, { inserted, source: sourceStatus });
          } catch (error) {
            sourceStatus.mode = "degraded";
            sourceStatus.error = error instanceof Error ? error.message : "X API backfill failed";
            return json(response, 502, { error: sourceStatus.error });
          }
        }
        if (request.method === "GET" && requestUrl.pathname === "/api/diagnostics") {
          return json(response, 200, {
            server: { loopback: true, port: boundPort },
            database: {
              postCount: database.listPosts().length,
              eventCount: database.countEvents(),
              pendingReviewCount: database.pendingReviewCount(),
              personalObservationCount: database.listPersonalObservations().length,
              activePrediction: Boolean(database.activePrediction()),
            },
            source: sourceStatus,
            credential: {
              configured: Boolean(xBearerToken),
              managedBy: environmentBearerToken ? "environment" : xBearerToken ? "windows_dpapi" : "none",
            },
          });
        }
        if (request.method === "GET" && requestUrl.pathname === "/api/reviews") {
          return json(response, 200, {
            items: database.listPendingReviews().map((item) => ({
              postId: item.source_post_id,
              authorHandle: item.author_handle,
              publishedAt: item.published_at,
              url: item.url,
              text: item.raw_text,
              suggestedLabel: item.suggested_label,
              suggestedEventId: item.suggested_event_id,
              confidence: item.confidence,
              reason: item.reason,
            })),
          });
        }
        const reviewMatch = requestUrl.pathname.match(/^\/api\/reviews\/([^/]+)$/);
        if (request.method === "POST" && reviewMatch) {
          const body = await bodyJson(request);
          const decision = body.decision;
          if (decision !== "approved" && decision !== "rejected") {
            return json(response, 400, { error: "decision must be approved or rejected" });
          }
          const label = typeof body.label === "string" && RESET_LABELS.includes(body.label as ResetLabel)
            ? body.label as ResetLabel
            : undefined;
          const reviewed = database.reviewPost({
            sourcePostId: decodeURIComponent(reviewMatch[1]),
            decision,
            label,
            eventId: typeof body.eventId === "string" ? body.eventId.slice(0, 160) : undefined,
          });
          if (decision === "approved") {
            const sourcePostId = decodeURIComponent(reviewMatch[1]);
            const storedPost = database.postById(sourcePostId);
            if (!storedPost) throw new Error("reviewed source post was not found");
            if (reviewed.label === "confirmed") {
              database.addConfirmedObservation({
                observationId: `confirmation-${sourcePostId}`,
                eventId: reviewed.eventId,
                observedAt: storedPost.published_at,
              });
              database.transitionActivePredictions({
                eventId: reviewed.eventId,
                status: "resolved",
                occurredAt: storedPost.published_at,
                reason: `Confirmed by source post ${sourcePostId}`,
              });
            } else if (reviewed.label === "cancelled") {
              database.transitionActivePredictions({
                eventId: reviewed.eventId,
                status: "superseded",
                occurredAt: storedPost.published_at,
                reason: `Cancelled by source post ${sourcePostId}`,
              });
            } else {
              const candidate = predictFromPost({
                source: storedPost.source as "x" | "manual",
                sourcePostId: storedPost.source_post_id,
                authorHandle: storedPost.author_handle,
                publishedAt: storedPost.published_at,
                url: storedPost.url,
                text: storedPost.raw_text,
                eventId: reviewed.eventId,
                humanLabel: reviewed.label,
              }, reviewed.eventId);
              if (candidate && !candidate.requiresHumanReview) {
                database.transitionActivePredictions({
                  status: "superseded",
                  occurredAt: candidate.createdAt,
                  reason: `Superseded by prediction ${candidate.predictionId}`,
                });
                database.createPrediction({
                  ...candidate,
                  status: "active",
                  baselineName: "rules-v1",
                });
              }
            }
          }
          return json(response, 200, { reviewed: true });
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/observations") {
          const body = await bodyJson(request);
          const observedAt = typeof body.observedAt === "string" ? body.observedAt : "";
          if (Number.isNaN(Date.parse(observedAt))) {
            return json(response, 400, { error: "observedAt must be an ISO timestamp" });
          }
          const observationId = randomUUID();
          database.addObservation({
            observationId,
            eventId: typeof body.eventId === "string" ? body.eventId : `personal-${observedAt.slice(0, 10)}`,
            observedAt,
            note: typeof body.note === "string" ? body.note.slice(0, 500) : undefined,
          });
          return json(response, 201, { observationId });
        }
        return json(response, 404, { error: "not found" });
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        return json(response, 405, { error: "method not allowed" });
      }
      const relative = requestUrl.pathname === "/" ? "index.html" : requestUrl.pathname.slice(1);
      const safeRelative = normalize(relative).replace(/^(\.\.[/\\])+/, "");
      const filePath = join(PUBLIC_DIRECTORY, safeRelative);
      if (!filePath.startsWith(PUBLIC_DIRECTORY)) return json(response, 404, { error: "not found" });
      try {
        const content = await readFile(filePath);
        headers(response, 200, { "Content-Type": CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream" });
        response.end(request.method === "HEAD" ? undefined : content);
      } catch {
        json(response, 404, { error: "not found" });
      }
    } catch (error) {
      json(response, 400, { error: error instanceof Error ? error.message : "bad request" });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  boundPort = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${boundPort}`,
    token,
    async close() {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      database.close();
    },
  };
}
