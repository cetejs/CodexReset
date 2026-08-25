import { CdpSession, discoverCdpTargets } from "./cdp-client.ts";

const BINDING_NAME = "codexResetApiBridge";

interface BridgeRequest {
  id: string;
  path: string;
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  };
}

interface BindingCalled {
  name: string;
  payload: string;
  executionContextId: number;
}

export interface ApiBridge {
  close(): void;
}

export async function installApiBridge(options: {
  port: number;
  serverUrl: string;
  accessToken: string;
}): Promise<ApiBridge> {
  const targets = await discoverCdpTargets(options.port);
  const target = targets.find((candidate) =>
    candidate.type === "page" && candidate.webSocketDebuggerUrl &&
    (/codex|chatgpt/i.test(candidate.title) || /^app:/i.test(candidate.url))
  );
  if (!target?.webSocketDebuggerUrl) throw new Error("Codex page target not found for API bridge");
  const session = await CdpSession.connect(target.webSocketDebuggerUrl);
  await session.send("Runtime.enable");
  await session.send("Runtime.addBinding", { name: BINDING_NAME });

  const unsubscribe = session.on("Runtime.bindingCalled", (raw) => {
    const event = raw as BindingCalled;
    if (event.name !== BINDING_NAME) return;
    void handleRequest(session, event, options.serverUrl, options.accessToken);
  });
  return {
    close() {
      unsubscribe();
      session.close();
    },
  };
}

async function handleRequest(
  session: CdpSession,
  event: BindingCalled,
  serverUrl: string,
  accessToken: string,
): Promise<void> {
  let request: BridgeRequest | undefined;
  try {
    request = JSON.parse(event.payload) as BridgeRequest;
    if (!request.id || !/^\/api(?:\/|$)/.test(request.path)) throw new Error("Invalid bridge request");
    const method = request.options?.method?.toUpperCase() ?? "GET";
    if (!new Set(["GET", "POST", "PUT", "DELETE"]).has(method)) throw new Error("Unsupported method");
    const response = await fetch(new URL(request.path, serverUrl), {
      method,
      headers: {
        ...request.options?.headers,
        Authorization: `Bearer ${accessToken}`,
      },
      body: request.options?.body,
    });
    await resolveRequest(session, event.executionContextId, {
      id: request.id,
      ok: response.ok,
      status: response.status,
      bodyText: await response.text(),
    });
  } catch (error) {
    const id = request?.id ?? "";
    await resolveRequest(session, event.executionContextId, {
      id,
      ok: false,
      status: 500,
      bodyText: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
    }).catch(() => undefined);
  }
}

async function resolveRequest(
  session: CdpSession,
  executionContextId: number,
  result: { id: string; ok: boolean; status: number; bodyText: string },
): Promise<void> {
  await session.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression: `globalThis.__codexResetResolveApi?.(${JSON.stringify(result)})`,
    returnByValue: true,
  });
}
