import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { buildInjectionScript } from "../integration/injection-script.ts";
import { injectIntoCodex } from "../integration/inject.ts";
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
  .replace(
    '<script src="/app.js" defer></script>',
    `<script>globalThis.__CODEX_RESET_API_BASE__=${JSON.stringify(server.url)};<\/script>`,
  );
const integrationScript = buildInjectionScript({
  dashboardUrl: server.url,
  accessToken: server.token,
  embeddedHtml,
  embeddedScript: dashboardScript,
});
const integrationHealthScript = `(() => ({
  ok: Boolean(document.getElementById('codex-reset-root') &&
    document.querySelector('[data-codex-reset-nav]')),
  reason: 'Codex Reset integration nodes are missing'
}))()`;

let mode: "embedded" | "standalone" = "standalone";
let reason = allowEmbed ? "Codex debugging endpoint unavailable" : "Codex version is not allow-listed";
if (allowEmbed) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const probe = await probeCodex(port);
    if (
      probe.status === "available" &&
      (probe.landmarks?.sidebarMenuButtonCount ?? 0) >= 4 &&
      (probe.landmarks?.mainSurfaceCount ?? 0) >= 1
    ) {
      const result = await injectIntoCodex(port, integrationScript);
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
const monitor = mode === "embedded" ? setInterval(async () => {
  if (monitorBusy) return;
  monitorBusy = true;
  try {
    const health = await injectIntoCodex(port, integrationHealthScript);
    if (!health.ok) await injectIntoCodex(port, integrationScript);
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
    await server.close();
    process.exit(0);
  });
}
