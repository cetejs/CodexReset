import { discoverCdpTargets, CdpSession } from "./cdp-client.ts";

export interface InjectionResult {
  ok: boolean;
  reason?: string;
  value?: unknown;
}

export async function injectIntoCodex(port: number, script: string): Promise<InjectionResult> {
  const targets = await discoverCdpTargets(port);
  const target = targets.find(
    (candidate) => candidate.type === "page" && candidate.webSocketDebuggerUrl &&
      (/codex|chatgpt/i.test(candidate.title) || /^app:/i.test(candidate.url)),
  );
  if (!target?.webSocketDebuggerUrl) return { ok: false, reason: "Codex page target not found" };
  const session = await CdpSession.connect(target.webSocketDebuggerUrl);
  try {
    const response = await session.send("Runtime.evaluate", {
      expression: script,
      returnByValue: true,
      awaitPromise: true,
    }) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    if (response.exceptionDetails) return { ok: false, reason: "Codex rejected the integration script" };
    const value = response.result?.value as { ok?: boolean; reason?: string } | undefined;
    return value?.ok ? { ok: true, value } : { ok: false, reason: value?.reason ?? "Unknown host layout" };
  } finally {
    session.close();
  }
}
