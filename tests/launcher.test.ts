import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("Windows launcher keeps Codex startup user initiated", async () => {
  const path = fileURLToPath(new URL("../Start-CodexReset.ps1", import.meta.url));
  const script = await readFile(path, "utf8");
  assert.match(script, /CommandLine -notmatch '--type='/);
  assert.match(script, /\[switch\]\$ShowCodex/);
  assert.match(script, /if \(\$ShowCodex\)/);
  assert.doesNotMatch(script, /CloseMainWindow\(\)/);
  assert.doesNotMatch(script, /Stop-Process/);
  assert.doesNotMatch(script, /Read-Host/);
  assert.doesNotMatch(script, /Start-Process -FilePath \$codexExecutable/);
  assert.match(script, /Get-AppxPackageManifest/);
  assert.match(script, /MsixActivator\]::Activate/);
  assert.match(script, /LocalApplicationData/);
  assert.match(script, /src\\cli\\embed\.ts' \$databasePath/);
  assert.match(script, /CODEX_RESET_DISABLE_EMBED/);
});
