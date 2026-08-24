import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { CdpSession, discoverCdpTargets, type CdpTarget } from "../integration/cdp-client.ts";
import { classifyResetText } from "../domain/reset.ts";
import type { CollectedPost } from "./types.ts";

const PROFILE_URL = "https://x.com/thsottiaux";

export interface BrowserSourceStatus {
  connected: boolean;
  authenticated: boolean;
  profileUrl: string;
}

export interface BrowserPostSource {
  status(): Promise<BrowserSourceStatus>;
  launch(): Promise<BrowserSourceStatus>;
  collect(): Promise<CollectedPost[]>;
}

interface VisiblePost {
  id: string;
  url: string;
  text: string;
  publishedAt: string;
}

function chromeExecutable(): string | null {
  const candidates = [
    join(process.env.PROGRAMFILES ?? "", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env["PROGRAMFILES(X86)"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function evaluate<T>(target: CdpTarget, expression: string): Promise<T> {
  if (!target.webSocketDebuggerUrl) throw new Error("浏览器页面无法连接");
  const session = await CdpSession.connect(target.webSocketDebuggerUrl, 2_000);
  try {
    const response = await session.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }) as { result?: { value?: T }; exceptionDetails?: unknown };
    if (response.exceptionDetails) throw new Error("浏览器页面读取失败");
    return response.result?.value as T;
  } finally {
    session.close();
  }
}

export class ChromeXPostSource implements BrowserPostSource {
  readonly #port: number;
  readonly #profilePath: string;

  constructor(options: { port?: number; profilePath: string }) {
    this.#port = options.port ?? 9333;
    this.#profilePath = options.profilePath;
  }

  async #targets(): Promise<CdpTarget[]> {
    try {
      return await discoverCdpTargets(this.#port, 1_200);
    } catch {
      return [];
    }
  }

  async #xTarget(): Promise<CdpTarget | undefined> {
    return (await this.#targets()).find((target) =>
      target.type === "page" && Boolean(target.webSocketDebuggerUrl) && /^https:\/\/(?:www\.)?x\.com\//i.test(target.url)
    );
  }

  async status(): Promise<BrowserSourceStatus> {
    const target = await this.#xTarget();
    if (!target) return { connected: false, authenticated: false, profileUrl: PROFILE_URL };
    let authenticated = false;
    try {
      authenticated = await evaluate<boolean>(target, `Boolean(document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]'))`);
    } catch {
      // A navigating page is connected but not yet ready to prove login state.
    }
    return { connected: true, authenticated, profileUrl: PROFILE_URL };
  }

  async launch(): Promise<BrowserSourceStatus> {
    let targets = await this.#targets();
    if (targets.length === 0) {
      const executable = chromeExecutable();
      if (!executable) throw new Error("未找到 Google Chrome");
      mkdirSync(this.#profilePath, { recursive: true });
      const child = spawn(executable, [
        `--remote-debugging-port=${this.#port}`,
        "--remote-debugging-address=127.0.0.1",
        `--user-data-dir=${this.#profilePath}`,
        "--no-first-run",
        "--new-window",
        PROFILE_URL,
      ], { detached: true, stdio: "ignore", windowsHide: false });
      child.unref();
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        targets = await this.#targets();
        if (targets.length > 0) break;
      }
    }
    const target = await this.#xTarget();
    if (!target) throw new Error("X 登录窗口尚未就绪");
    if (!target.url.startsWith(PROFILE_URL)) {
      if (!target.webSocketDebuggerUrl) throw new Error("X 登录窗口无法连接");
      const session = await CdpSession.connect(target.webSocketDebuggerUrl);
      try {
        await session.send("Page.navigate", { url: PROFILE_URL });
        await session.send("Page.bringToFront");
      } finally {
        session.close();
      }
    }
    return this.status();
  }

  async collect(): Promise<CollectedPost[]> {
    const target = await this.#xTarget();
    if (!target?.webSocketDebuggerUrl) throw new Error("请先打开专用 X 登录窗口");
    const session = await CdpSession.connect(target.webSocketDebuggerUrl, 2_000);
    try {
      await session.send("Page.navigate", { url: PROFILE_URL });
      let visible: VisiblePost[] = [];
      let authenticated = false;
      let loginPrompt = false;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        const response = await session.send("Runtime.evaluate", {
          expression: `(() => ({
            authenticated: Boolean(document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')),
            loginPrompt: location.pathname.startsWith('/i/flow/login') || Boolean(
              document.querySelector('a[href="/login"], [data-testid="loginButton"]')
            ),
            posts: [...document.querySelectorAll('article[data-testid="tweet"]')].flatMap((article) => {
              const time = article.querySelector('time[datetime]');
              const href = time?.closest('a')?.getAttribute('href') ?? '';
              const match = href.match(/^\\/thsottiaux\\/status\\/(\\d+)/i);
              const text = [...article.querySelectorAll('[data-testid="tweetText"]')]
                .map((node) => node.textContent?.trim() ?? '').filter(Boolean).join('\\n');
              return match && time?.dateTime && text ? [{
                id: match[1], url: new URL(href, location.origin).href,
                text, publishedAt: time.dateTime,
              }] : [];
            }),
          }))()`,
          returnByValue: true,
        }) as { result?: { value?: { authenticated: boolean; loginPrompt: boolean; posts: VisiblePost[] } } };
        authenticated = Boolean(response.result?.value?.authenticated);
        loginPrompt = Boolean(response.result?.value?.loginPrompt);
        visible = response.result?.value?.posts ?? [];
        // Navigation temporarily clears the account switcher. Only stop early when
        // posts are ready or X explicitly renders its login screen.
        if (visible.length > 0 || (loginPrompt && attempt >= 3)) break;
      }
      if (!authenticated && visible.length === 0) {
        throw new Error(loginPrompt
          ? "请在专用 Chrome 窗口中登录 X"
          : "X 页面尚未加载完成，请稍后重试");
      }
      const unique = new Map(visible.map((post) => [post.id, post]));
      return [...unique.values()].flatMap((post) => {
        const suggestedLabel = classifyResetText(post.text);
        return suggestedLabel === "irrelevant" ? [] : [{
          source: "manual" as const,
          sourcePostId: post.id,
          authorHandle: "thsottiaux",
          publishedAt: new Date(post.publishedAt).toISOString(),
          url: post.url,
          text: post.text,
          suggestedLabel,
        }];
      });
    } finally {
      session.close();
    }
  }
}
