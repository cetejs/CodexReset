import { probeCodex } from "../integration/probe.ts";

const suppliedPort = Number(process.argv[2] ?? process.env.CODEX_RESET_CDP_PORT ?? 9222);
if (!Number.isInteger(suppliedPort) || suppliedPort < 1 || suppliedPort > 65535) {
  console.error("Usage: node src/cli/probe-codex.ts [port]");
  process.exit(2);
}

const result = await probeCodex(suppliedPort);
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.status === "available" ? 0 : 1;

