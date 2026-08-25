import { discoverCdpTargets, CdpSession } from "./cdp-client.ts";

export interface InjectionResult {
  ok: boolean;
  reason?: string;
  value?: unknown;
}

async function codexTarget(port: number) {
  const targets = await discoverCdpTargets(port);
  return targets.find(
    (candidate) => candidate.type === "page" && candidate.webSocketDebuggerUrl &&
      (/codex|chatgpt/i.test(candidate.title) || /^app:/i.test(candidate.url)),
  );
}

export async function injectIntoCodex(port: number, script: string): Promise<InjectionResult> {
  const target = await codexTarget(port);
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

export async function runInCodexFrame(
  port: number,
  frameSelector: string,
  functionBody: string,
): Promise<InjectionResult> {
  const target = await codexTarget(port);
  if (!target?.webSocketDebuggerUrl) return { ok: false, reason: "Codex page target not found" };
  const session = await CdpSession.connect(target.webSocketDebuggerUrl);
  try {
    let objectId: string | undefined;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const response = await session.send("Runtime.evaluate", {
        expression: `(() => {
          const frame = document.querySelector(${JSON.stringify(frameSelector)});
          const expectedUrl = frame?.dataset?.dashboardUrl;
          const actualUrl = frame?.contentWindow?.location?.href;
          return frame?.contentDocument?.readyState === "complete" &&
            Boolean(frame.contentDocument.querySelector("#refresh-dashboard")) &&
            Boolean(expectedUrl) && actualUrl === expectedUrl ? frame.contentWindow : null;
        })()`,
      }) as { result?: { objectId?: string; subtype?: string } };
      objectId = response.result?.objectId;
      if (objectId && response.result?.subtype !== "null") break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!objectId) return { ok: false, reason: "Embedded dashboard frame did not become ready" };
    const response = await session.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: `function () { with (this) {${functionBody}\n} }`,
      returnByValue: true,
      awaitPromise: true,
    }) as { result?: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } } };
    if (response.exceptionDetails) {
      return {
        ok: false,
        reason: response.exceptionDetails.exception?.description ?? "Dashboard initialization failed",
      };
    }
    return { ok: true, value: response.result?.value };
  } finally {
    session.close();
  }
}
