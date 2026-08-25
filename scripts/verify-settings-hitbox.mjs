import { CdpSession, discoverCdpTargets } from "../src/integration/cdp-client.ts";

const targets = await discoverCdpTargets(9222, 2_000);
const target = targets.find((item) => item.type === "page" && item.url === "app://-/index.html");
if (!target?.webSocketDebuggerUrl) throw new Error("Codex app CDP target not found");

const session = await CdpSession.connect(target.webSocketDebuggerUrl);
const evaluate = async (expression) => {
  const response = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  return response.result?.value;
};

if (process.argv.includes("--refresh")) {
  await evaluate(`(() => {
    document.querySelector('#codex-reset-root')?.remove();
    document.querySelector('[data-codex-reset-nav]')?.remove();
    return true;
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 4_000));
}

const metrics = await evaluate(`(() => {
  const frame = document.querySelector('#codex-reset-root iframe');
  const button = frame?.contentDocument?.querySelector('#settings-button');
  const refreshButton = frame?.contentDocument?.querySelector('#refresh-dashboard');
  const root = document.querySelector('#codex-reset-root');
  if (root) root.hidden = false;
  if (!frame || !button || !refreshButton) return null;
  frame.style.width = '100%';
  frame.contentDocument.querySelector('#settings-dialog')?.close();
  const frameRect = frame.getBoundingClientRect();
  const rect = button.getBoundingClientRect();
  const refreshRect = refreshButton.getBoundingClientRect();
  const style = frame.contentWindow.getComputedStyle(button);
  const samples = [
    [rect.left + 3, rect.top + 3],
    [rect.right - 3, rect.top + 3],
    [rect.left + 3, rect.bottom - 3],
    [rect.right - 3, rect.bottom - 3],
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
  ];
  return {
    frame: { x: frameRect.x, y: frameRect.y },
    button: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    refreshButton: { x: refreshRect.x, y: refreshRect.y, width: refreshRect.width, height: refreshRect.height },
    zIndex: style.zIndex,
    appRegion: {
      root: getComputedStyle(root).getPropertyValue('-webkit-app-region'),
      frame: getComputedStyle(frame).getPropertyValue('-webkit-app-region'),
      body: frame.contentWindow.getComputedStyle(frame.contentDocument.body).getPropertyValue('-webkit-app-region'),
      button: style.getPropertyValue('-webkit-app-region'),
      refreshButton: frame.contentWindow.getComputedStyle(refreshButton).getPropertyValue('-webkit-app-region'),
    },
    sampleTargets: samples.map(([x, y]) => {
      const hit = frame.contentDocument.elementFromPoint(x, y);
      return hit?.id || hit?.closest?.('#settings-button')?.id || hit?.tagName || null;
    }),
    samples,
  };
})()`);

if (!metrics) {
  const diagnostic = await evaluate(`(() => {
    const root = document.querySelector('#codex-reset-root');
    const frame = root?.querySelector('iframe');
    return { root: Boolean(root), frame: Boolean(frame), contentDocument: Boolean(frame?.contentDocument), body: Boolean(frame?.contentDocument?.body), ids: [...document.querySelectorAll('[id]')].map((node) => node.id).filter((id) => id.includes('codex-reset')) };
  })()`);
  throw new Error(`Embedded settings button not found: ${JSON.stringify(diagnostic)}`);
}
const results = [];
for (const [localX, localY] of metrics.samples) {
  await evaluate(`document.querySelector('#codex-reset-root iframe').contentDocument.querySelector('#settings-dialog').close()`);
  const x = metrics.frame.x + localX;
  const y = metrics.frame.y + localY;
  await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await new Promise((resolve) => setTimeout(resolve, 80));
  results.push(await evaluate(`document.querySelector('#codex-reset-root iframe').contentDocument.querySelector('#settings-dialog').open`));
}

const nav = await evaluate(`(() => {
  const frame = document.querySelector('#codex-reset-root iframe');
  const button = document.querySelector('[data-codex-reset-nav]');
  if (!frame || !button) return null;
  frame.contentWindow.__codexResetOpenMessages = 0;
  if (!frame.contentWindow.__codexResetOpenMessageProbe) {
    frame.contentWindow.addEventListener('message', (event) => {
      if (event.data?.type === 'codex-reset:opened') frame.contentWindow.__codexResetOpenMessages += 1;
    });
    frame.contentWindow.__codexResetOpenMessageProbe = true;
  }
  const rect = button.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
})()`);
if (!nav) throw new Error("Codex Reset navigation entry not found");
for (let index = 0; index < 2; index += 1) {
  await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x: nav.x, y: nav.y, button: "left", clickCount: 1 });
  await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: nav.x, y: nav.y, button: "left", clickCount: 1 });
  await new Promise((resolve) => setTimeout(resolve, 120));
}
const openMessages = await evaluate(`document.querySelector('#codex-reset-root iframe').contentWindow.__codexResetOpenMessages`);
await evaluate(`document.querySelector('#codex-reset-root iframe').contentDocument.querySelector('#settings-dialog')?.close()`);

const narrowViewport = await evaluate(`(() => {
  const frame = document.querySelector('#codex-reset-root iframe');
  const previousWidth = frame.style.width;
  frame.style.width = '340px';
  const documentElement = frame.contentDocument.documentElement;
  const body = frame.contentDocument.body;
  const result = {
    clientWidth: documentElement.clientWidth,
    scrollWidth: Math.max(documentElement.scrollWidth, body.scrollWidth),
  };
  frame.style.width = previousWidth;
  return result;
})()`);

let recovery = null;
if (process.argv.includes("--recovery")) {
  await evaluate(`(() => {
    document.querySelector('#codex-reset-root')?.remove();
    document.querySelector('[data-codex-reset-nav]')?.remove();
    return true;
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  recovery = await evaluate(`({
    roots: document.querySelectorAll('#codex-reset-root').length,
    entries: document.querySelectorAll('[data-codex-reset-nav]').length,
    frameReady: Boolean(document.querySelector('#codex-reset-root iframe')?.contentDocument?.querySelector('#settings-button')),
  })`);
}

await evaluate(`document.querySelector('#codex-reset-root iframe')?.contentDocument?.querySelector('#settings-dialog')?.close()`);
session.close();
console.log(JSON.stringify({ ...metrics, clickOpened: results, openMessages, narrowViewport, recovery }, null, 2));
const failed = (
  metrics.button.width < 44 || metrics.button.height < 44 ||
  metrics.refreshButton.width < 44 || metrics.refreshButton.height < 44 ||
  results.some((value) => !value) || openMessages !== 2 ||
  narrowViewport.scrollWidth > narrowViewport.clientWidth ||
  (recovery && (recovery.roots !== 1 || recovery.entries !== 1 || !recovery.frameReady))
);
process.exit(failed ? 1 : 0);
