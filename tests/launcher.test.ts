import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("Windows launcher distinguishes Codex main and child processes", async () => {
  const path = fileURLToPath(new URL("../Start-CodexReset.ps1", import.meta.url));
  const script = await readFile(path, "utf8");
  assert.match(script, /CommandLine -notmatch '--type='/);
  assert.match(script, /Close and restart Codex now\? \[y\/N\]/);
  assert.match(script, /Force close the main process\? \[y\/N\]/);
  assert.match(script, /CloseMainWindow\(\)/);
  assert.match(script, /forceStandalone/);
  assert.doesNotMatch(script, /Start-Process -FilePath \$codexExecutable/);
  assert.match(script, /Get-AppxPackageManifest/);
  assert.match(script, /MsixActivator\]::Activate/);
  assert.match(script, /LocalApplicationData/);
  assert.match(script, /src\\cli\\embed\.ts' \$databasePath/);
  assert.match(script, /CODEX_RESET_DISABLE_EMBED/);
});
