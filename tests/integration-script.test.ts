import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  buildInjectionScript,
  REMOVE_INJECTION_SCRIPT,
} from "../src/integration/injection-script.ts";

test("injection is namespaced, idempotent, and keeps the token in the fragment", () => {
  const script = buildInjectionScript({
    dashboardUrl: "http://127.0.0.1:43127/",
    accessToken: "short-lived-token",
    embeddedHtml: "<!doctype html><title>Embedded dashboard</title>",
  });

  assert.match(script, /codex-reset-root/);
  assert.match(script, /data-codex-reset-nav/);
  assert.match(script, /#access_token=short-lived-token/);
  assert.match(script, /createObjectURL\(new Blob/);
  assert.doesNotMatch(script, /innerHTML/);
  assert.match(script, /if \(existing && existingNav\)/);
  assert.match(script, /existingFrame\.dataset\.dashboardUrl = nextDashboardUrl/);
  assert.match(script, /existingFrame\.src = nextDashboardUrl/);
  assert.match(script, /allow-popups/);
  assert.match(script, /frame\.src = initialDashboardUrl/);
  assert.doesNotMatch(script, /contentWindow\?\.eval/);
  assert.match(script, /installDismissHandler\(root, navButton\)/);
  assert.match(script, /document\.addEventListener\("click", handler, true\)/);
  assert.match(script, /target\.ownerDocument !== document/);
  assert.match(script, /-webkit-app-region/);
  assert.match(script, /codex-reset:opened/);
  assert.match(script, /contentWindow\?\.postMessage/);
  assert.match(script, /root\.hidden = false/);
  assert.doesNotMatch(script, /root\.hidden = !root\.hidden/);
  assert.match(script, /removeEventListener\("click", previous\)/);
  assert.match(script, /installNavHandler\(existing, existingNav, existingFrame\)/);
  assert.match(script, /navIcon\.replaceChildren\(needle, dial\)/);
  assert.match(script, /M10\.8343 12\.0693/);
  assert.match(script, /button\.sidebar-item/);
  assert.match(script, /mainCandidates/);
  assert.doesNotMatch(script, /document\.body.*(?:innerText|textContent)/);
});

test("repeated sidebar clicks keep the embedded dashboard visible", () => {
  const script = buildInjectionScript({
    dashboardUrl: "http://127.0.0.1:43127/",
    accessToken: "test-token",
  });
  assert.match(script, /installNavHandler\(root, navButton, frame\)/);
  assert.match(script, /root\.hidden = false/);
  assert.doesNotMatch(script, /root\.hidden = !root\.hidden/);
});

test("embedded dashboard refreshes when its Codex entry is reopened", async () => {
  const dashboardScript = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(dashboardScript, /event\.data\?\.type !== "codex-reset:opened"/);
  assert.match(dashboardScript, /openRefreshPromise = load\(\)/);
  assert.doesNotMatch(dashboardScript, /请先设置 X API/);
});

test("removal only targets namespaced integration nodes", () => {
  assert.match(REMOVE_INJECTION_SCRIPT, /data-codex-reset-nav/);
  assert.match(REMOVE_INJECTION_SCRIPT, /codex-reset-root/);
  assert.match(REMOVE_INJECTION_SCRIPT, /removeEventListener\('click', dismissHandler, true\)/);
  assert.doesNotMatch(REMOVE_INJECTION_SCRIPT, /querySelectorAll/);
});
