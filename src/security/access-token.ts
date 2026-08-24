import { randomBytes, timingSafeEqual } from "node:crypto";

export function createAccessToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isValidBearerToken(
  authorizationHeader: string | undefined,
  expectedToken: string,
): boolean {
  if (!authorizationHeader?.startsWith("Bearer ")) return false;
  const supplied = authorizationHeader.slice("Bearer ".length);
  const actualBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expectedToken);
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

export function redactDiagnostic(value: string): string {
  return value
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, "$1[REDACTED]")
    .replace(/([?&#](?:access_token|token)=)[^&#\s]+/gi, "$1[REDACTED]");
}

