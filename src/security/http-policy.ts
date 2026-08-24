export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "font-src 'self'",
    "frame-ancestors 'self' app:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; "),
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  // Codex hosts the dashboard from app://- while the server remains bound to
  // loopback. CORP must permit that cross-origin document navigation; CSP's
  // frame-ancestors directive still limits which pages may embed it.
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Cache-Control": "no-store",
});

export function isAllowedLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  return /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host);
}

export function isAllowedOrigin(origin: string | undefined, port: number): boolean {
  if (!origin) return true;
  return origin === "app://-" || origin === `http://127.0.0.1:${port}` ||
    origin === `http://localhost:${port}`;
}
