import { discoverCdpTargets, CdpSession, type CdpTarget } from "./cdp-client.ts";

export type ProbeStatus =
  | "available"
  | "endpoint_unavailable"
  | "codex_target_missing"
  | "evaluation_failed";

export interface ProbeResult {
  status: ProbeStatus;
  port: number;
  target?: Pick<CdpTarget, "id" | "title" | "url">;
  landmarks?: { sidebarMenuButtonCount: number; mainSurfaceCount: number };
  reason?: string;
}

export async function probeCodex(port: number): Promise<ProbeResult> {
  let targets: CdpTarget[];
  try {
    targets = await discoverCdpTargets(port);
  } catch (error) {
    return {
      status: "endpoint_unavailable",
      port,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  const target = targets.find(
    (candidate) =>
      candidate.type === "page" &&
      Boolean(candidate.webSocketDebuggerUrl) &&
      (/codex|chatgpt/i.test(candidate.title) || /^(app|https):/i.test(candidate.url)),
  );
  if (!target?.webSocketDebuggerUrl) {
    return { status: "codex_target_missing", port, reason: "No compatible page target" };
  }

  const session = await CdpSession.connect(target.webSocketDebuggerUrl);
  try {
    const response = (await session.send("Runtime.evaluate", {
      expression: `JSON.stringify({
        sidebarMenuButtonCount: [...document.querySelectorAll('button.sidebar-item')]
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return rect.x < 32 && rect.width > 200 && rect.y < innerHeight * 0.35;
          }).length,
        mainSurfaceCount: [...document.querySelectorAll('main, [role="main"]')]
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return rect.x > 100 && rect.width > innerWidth * 0.45 && rect.height > innerHeight * 0.6;
          }).length
      })`,
      returnByValue: true,
    })) as { result?: { value?: string } };
    const raw = response.result?.value;
    if (!raw) throw new Error("Probe returned no landmark data");
    return {
      status: "available",
      port,
      target: { id: target.id, title: target.title, url: target.url },
      landmarks: JSON.parse(raw) as ProbeResult["landmarks"],
    };
  } catch (error) {
    return {
      status: "evaluation_failed",
      port,
      target: { id: target.id, title: target.title, url: target.url },
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    session.close();
  }
}
