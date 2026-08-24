import { injectIntoCodex } from "../integration/inject.ts";
import { REMOVE_INJECTION_SCRIPT } from "../integration/injection-script.ts";

const port = Number(process.env.CODEX_DEBUG_PORT ?? 9222);
try {
  const result = await injectIntoCodex(port, REMOVE_INJECTION_SCRIPT);
  process.exitCode = result.ok ? 0 : 1;
} catch {
  // Codex may already be closed; there is no integration left to remove.
  process.exitCode = 0;
}
