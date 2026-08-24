import { CdpSession, discoverCdpTargets } from "../src/integration/cdp-client.ts";

const target = (await discoverCdpTargets(9222, 2_000)).find((item) =>
  item.type === "page" && item.url === "app://-/index.html" && item.webSocketDebuggerUrl
);
if (!target?.webSocketDebuggerUrl) throw new Error("Codex target not found");
const session = await CdpSession.connect(target.webSocketDebuggerUrl);
const evaluate = async (expression) => {
  const response = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  return response.result?.value;
};

const point = await evaluate(`(() => {
  const root = document.querySelector('#codex-reset-root');
  const frame = root?.querySelector('iframe');
  const button = frame?.contentDocument?.querySelector('#refresh-dashboard');
  if (!root || !frame || !button) return null;
  root.hidden = false;
  const outer = frame.getBoundingClientRect();
  const inner = button.getBoundingClientRect();
  return { x: outer.x + inner.x + inner.width / 2, y: outer.y + inner.y + inner.height / 2 };
})()`);
if (!point) throw new Error("Refresh button not found");
await session.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
let state = null;
for (let attempt = 0; attempt < 20; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 500));
  state = await evaluate(`(() => {
    const frame = document.querySelector('#codex-reset-root iframe');
    return frame?.contentDocument?.querySelector('#source-state')?.textContent?.trim() ?? null;
  })()`);
  if (state && state !== '正在增量抓取…') break;
}
const browserTargets = await discoverCdpTargets(9333, 2_000).catch(() => []);
session.close();
console.log(JSON.stringify({ state, browserTargets: browserTargets.map(({ type, url }) => ({ type, url })) }, null, 2));
process.exitCode = browserTargets.some((item) => item.type === "page" && item.url.startsWith("https://x.com/"))
  && state !== '增量抓取失败'
  && state !== '正在增量抓取…' ? 0 : 1;
await new Promise((resolve) => setTimeout(resolve, 100));
