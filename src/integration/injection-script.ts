export interface InjectionOptions {
  dashboardUrl: string;
  accessToken: string;
  embeddedHtml?: string;
  embeddedScript?: string;
  label?: string;
}

function scriptString(value: string): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export function buildInjectionScript(options: InjectionOptions): string {
  const label = options.label ?? "重置预测";
  const dashboardUrl = new URL(options.dashboardUrl);
  dashboardUrl.hash = `access_token=${encodeURIComponent(options.accessToken)}`;
  const embeddedHash = `#access_token=${encodeURIComponent(options.accessToken)}`;

  return `(() => {
    const ROOT_ID = "codex-reset-root";
    const NAV_ATTR = "data-codex-reset-nav";
    const DISMISS_HANDLER_KEY = "__codexResetDismissHandler";
    const HTTP_DASHBOARD_URL = ${scriptString(dashboardUrl.toString())};
    const EMBEDDED_HTML = ${scriptString(options.embeddedHtml ?? "")};
    const EMBEDDED_SCRIPT = ${scriptString(options.embeddedScript ?? "")};
    const EMBEDDED_HASH = ${scriptString(embeddedHash)};
    const createDashboardUrl = () => EMBEDDED_HTML
      ? URL.createObjectURL(new Blob([EMBEDDED_HTML], { type: "text/html" })) + EMBEDDED_HASH
      : HTTP_DASHBOARD_URL;
    const applyGaugeIcon = (button) => {
      const navIcon = button.querySelector("svg");
      if (!navIcon) return;
      const svgNamespace = "http://www.w3.org/2000/svg";
      const needle = document.createElementNS(svgNamespace, "path");
      needle.setAttribute("d", "M10.8343 12.0693C10.0371 12.5295 9.01783 12.2564 8.55759 11.4592C8.09735 10.6621 8.37048 9.64276 9.16763 9.18253C10.1299 8.62697 14.0533 7.64478 14.3311 8.1259C14.6089 8.60703 11.7966 11.5137 10.8343 12.0693Z");
      needle.setAttribute("fill", "currentColor");
      const dial = document.createElementNS(svgNamespace, "path");
      dial.setAttribute("d", "M16.585 10.25C16.585 6.6132 13.6368 3.66504 10 3.66504C6.3632 3.66504 3.41504 6.6132 3.41504 10.25C3.41504 12.4001 4.44494 14.31 6.04102 15.5127L6.36719 15.7432L6.47168 15.8291C6.68974 16.0482 6.73203 16.3973 6.55469 16.665C6.3772 16.9328 6.03875 17.0306 5.75195 16.915L5.63281 16.8516L5.24023 16.5752C3.32482 15.1316 2.08496 12.8355 2.08496 10.25C2.08496 5.87867 5.62867 2.33496 10 2.33496C14.3713 2.33496 17.915 5.87867 17.915 10.25C17.915 13.0079 16.5037 15.4356 14.3672 16.8516L14.248 16.915C13.9612 17.0306 13.6228 16.9328 13.4453 16.665C13.2425 16.3589 13.3267 15.946 13.6328 15.7432L13.959 15.5127C15.5551 14.31 16.585 12.4001 16.585 10.25Z");
      dial.setAttribute("fill", "currentColor");
      navIcon.setAttribute("viewBox", "0 0 20 20");
      navIcon.setAttribute("fill", "none");
      navIcon.replaceChildren(needle, dial);
    };
    const installDismissHandler = (root, navButton) => {
      const previous = document[DISMISS_HANDLER_KEY];
      if (previous) document.removeEventListener("click", previous, true);
      const handler = (event) => {
        const target = event.target;
        if (!(target instanceof Node) || target.ownerDocument !== document ||
          navButton.contains(target) || root.contains(target)) return;
        root.hidden = true;
      };
      document.addEventListener("click", handler, true);
      document[DISMISS_HANDLER_KEY] = handler;
    };
    const existing = document.getElementById(ROOT_ID);
    const existingNav = document.querySelector("[" + NAV_ATTR + "]");
    if (existing && existingNav) {
      existing.style.setProperty("-webkit-app-region", "no-drag");
      const existingFrame = existing.querySelector("iframe");
      if (existingFrame) {
        existingFrame.style.setProperty("-webkit-app-region", "no-drag");
        if (existingFrame.dataset.blobUrl) URL.revokeObjectURL(existingFrame.dataset.blobUrl);
        const nextDashboardUrl = createDashboardUrl();
        existingFrame.dataset.dashboardUrl = nextDashboardUrl;
        if (nextDashboardUrl.startsWith("blob:")) existingFrame.dataset.blobUrl = nextDashboardUrl.split("#")[0];
        if (EMBEDDED_SCRIPT) existingFrame.addEventListener("load", () => {
          existingFrame.contentWindow?.eval(EMBEDDED_SCRIPT);
        }, { once: true });
        existingFrame.src = nextDashboardUrl;
      }
      existing.hidden = false;
      applyGaugeIcon(existingNav);
      installDismissHandler(existing, existingNav);
      return { ok: true, reused: true, updated: Boolean(existingFrame) };
    }
    existing?.remove();
    existingNav?.parentElement?.remove();

    const menuButtons = [...document.querySelectorAll('button.sidebar-item')]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.x < 32 && rect.width > 200 && rect.y < innerHeight * 0.35;
      })
      .sort((left, right) => left.getBoundingClientRect().y - right.getBoundingClientRect().y);
    const navigationTemplate = menuButtons.at(-1);
    const mainCandidates = [...document.querySelectorAll('main, [role="main"]')]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.x > 100 && rect.width > innerWidth * 0.45 && rect.height > innerHeight * 0.6;
      })
      .sort((left, right) => right.getBoundingClientRect().x - left.getBoundingClientRect().x);
    const main = mainCandidates[0];
    if (!navigationTemplate?.parentElement || !main) {
      return { ok: false, reason: "compatible hosts not found" };
    }

    const navWrapper = navigationTemplate.parentElement.cloneNode(false);
    const navButton = navigationTemplate.cloneNode(true);
    navButton.type = "button";
    navButton.setAttribute(NAV_ATTR, "true");
    navButton.removeAttribute("aria-label");
    const labelHost = navButton.querySelector('.text-fade-truncate');
    if (labelHost) labelHost.textContent = ${scriptString(label)};
    else navButton.textContent = ${scriptString(label)};
    applyGaugeIcon(navButton);
    navWrapper.appendChild(navButton);

    const root = document.createElement("section");
    root.id = ROOT_ID;
    root.hidden = false;
    root.style.cssText = "position:absolute;inset:0;z-index:50;background:#0b0d10;-webkit-app-region:no-drag";

    const frame = document.createElement("iframe");
    frame.title = ${scriptString(label)};
    const initialDashboardUrl = createDashboardUrl();
    frame.dataset.dashboardUrl = initialDashboardUrl;
    if (initialDashboardUrl.startsWith("blob:")) frame.dataset.blobUrl = initialDashboardUrl.split("#")[0];
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups");
    frame.style.cssText = "width:100%;height:100%;border:0;background:#0b0d10;-webkit-app-region:no-drag";
    if (EMBEDDED_SCRIPT) frame.addEventListener("load", () => {
      frame.contentWindow?.eval(EMBEDDED_SCRIPT);
    }, { once: true });
    frame.src = initialDashboardUrl;
    root.appendChild(frame);

    navButton.addEventListener("click", () => {
      root.hidden = !root.hidden;
      if (!root.hidden) {
        frame.contentWindow?.focus();
        frame.contentWindow?.postMessage({ type: "codex-reset:opened" }, "*");
      }
    });

    navigationTemplate.parentElement.after(navWrapper);
    main.style.position ||= "relative";
    main.appendChild(root);
    installDismissHandler(root, navButton);
    return { ok: true, reused: false };
  })()`;
}

export const REMOVE_INJECTION_SCRIPT = `(() => {
  const dismissHandler = document.__codexResetDismissHandler;
  if (dismissHandler) document.removeEventListener('click', dismissHandler, true);
  delete document.__codexResetDismissHandler;
  const button = document.querySelector('[data-codex-reset-nav]');
  const wrapper = button?.parentElement;
  button?.remove();
  if (wrapper && wrapper.children.length === 0) wrapper.remove();
  const root = document.getElementById('codex-reset-root');
  const blobUrl = root?.querySelector('iframe')?.dataset.blobUrl;
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  root?.remove();
  return { ok: true };
})()`;
