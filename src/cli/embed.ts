import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { buildInjectionScript } from "../integration/injection-script.ts";
import { injectIntoCodex, runInCodexFrame } from "../integration/inject.ts";
import { installApiBridge, type ApiBridge } from "../integration/api-bridge.ts";
import { probeCodex } from "../integration/probe.ts";
import { startDashboardServer } from "../server/app.ts";

const execFileAsync = promisify(execFile);
const databasePath = resolve(process.argv[2] ?? ".data/codex-reset.db");
const port = Number(process.env.CODEX_DEBUG_PORT ?? 9222);
const allowEmbed = process.env.CODEX_RESET_ALLOW_EMBED === "1";
const server = await startDashboardServer({ databasePath });
const entryUrl = `${server.url}/#access_token=${encodeURIComponent(server.token)}`;
const publicDirectory = resolve("public");
const [dashboardHtml, dashboardCss, dashboardScript] = await Promise.all([
  readFile(resolve(publicDirectory, "index.html"), "utf8"),
  readFile(resolve(publicDirectory, "styles.css"), "utf8"),
  readFile(resolve(publicDirectory, "app.js"), "utf8"),
]);
const embeddedHtml = dashboardHtml
  .replace('<link rel="stylesheet" href="/styles.css">', `<style>${dashboardCss}</style>`)
  .replace('<script src="/app.js" defer></script>', "");
const integrationScript = buildInjectionScript({
  dashboardUrl: server.url,
  accessToken: server.token,
  embeddedHtml,
});
const dashboardFunctionBody = `
  if (this.__codexResetDashboardStarted) return { ok: true, reused: true };
  this.__CODEX_RESET_API_BASE__ = ${JSON.stringify(server.url)};
  this.__codexResetApiPending = new Map();
  this.__codexResetResolveApi = (result) => {
    const pending = this.__codexResetApiPending.get(result.id);
    if (!pending) return;
    this.__codexResetApiPending.delete(result.id);
    pending.resolve(result);
  };
  this.__CODEX_RESET_API_BRIDGE__ = (path, options = {}) => new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    this.__codexResetApiPending.set(id, { resolve, reject });
    this.codexResetApiBridge(JSON.stringify({ id, path, options }));
  });
  ${dashboardScript}
  this.__codexResetDashboardStarted = true;
  return { ok: true, reused: false };
`;
const integrationHealthScript = `(() => ({
  ok: Boolean(document.getElementById('codex-reset-root') &&
    document.querySelector('[data-codex-reset-nav]') &&
    document.querySelector('#codex-reset-root iframe')?.contentWindow?.__codexResetDashboardStarted),
  reason: 'Codex Reset integration nodes are missing'
}))()`;

let apiBridge: ApiBridge | undefined;
async function installIntegration() {
  apiBridge?.close();
  apiBridge = await installApiBridge({ port, serverUrl: server.url, accessToken: server.token });
  const injected = await injectIntoCodex(port, integrationScript);
  if (!injected.ok) return injected;
  return runInCodexFrame(port, "#codex-reset-root iframe", dashboardFunctionBody);
}

let mode: "embedded" | "standalone" = "standalone";
let reason = allowEmbed ? "Codex debugging endpoint unavailable" : "Codex version is not allow-listed";
if (allowEmbed) {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const probe = await probeCodex(port);
    if (
      probe.status === "available" &&
      (probe.landmarks?.sidebarMenuButtonCount ?? 0) >= 4 &&
      (probe.landmarks?.mainSurfaceCount ?? 0) >= 1
    ) {
      const result = await installIntegration();
      if (result.ok) {
        mode = "embedded";
        reason = "Codex sidebar entry installed";
      } else {
        reason = result.reason ?? "Injection compatibility gate failed";
      }
      break;
    }
    reason = probe.status === "available"
      ? "Codex UI is still loading compatible hosts"
      : probe.reason ?? probe.status;
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
}

if (mode === "standalone" && process.platform === "win32") {
  await execFileAsync("rundll32.exe", ["url.dll,FileProtocolHandler", entryUrl]);
}
console.log(JSON.stringify({ mode, reason, dashboardUrl: server.url }));

let monitorBusy = false;
const monitor = allowEmbed ? setInterval(async () => {
  if (monitorBusy) return;
  monitorBusy = true;
  try {
    const health = await injectIntoCodex(port, integrationHealthScript);
    if (!health.ok) {
      const result = await installIntegration();
      if (result.ok) {
        mode = "embedded";
        reason = "Codex sidebar entry installed by recovery monitor";
      }
    }
  } catch {
    // Codex may be reloading or closing. The next interval retries without
    // touching private renderer state.
  } finally {
    monitorBusy = false;
  }
}, 3_000) : undefined;

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    if (monitor) clearInterval(monitor);
    apiBridge?.close();
    await server.close();
    process.exit(0);
  });
}
