import assert from "node:assert/strict";
import test from "node:test";
import {
  createAccessToken,
  isValidBearerToken,
  redactDiagnostic,
} from "../src/security/access-token.ts";
import {
  isAllowedLoopbackHost,
  isAllowedOrigin,
  SECURITY_HEADERS,
} from "../src/security/http-policy.ts";

test("access tokens are random, URL-safe, and checked as bearer values", () => {
  const first = createAccessToken();
  const second = createAccessToken();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(isValidBearerToken(`Bearer ${first}`, first), true);
  assert.equal(isValidBearerToken(`Bearer ${second}`, first), false);
  assert.equal(isValidBearerToken(undefined, first), false);
});

test("diagnostics redact bearer and URL token values", () => {
  const input = "Authorization: Bearer secret-value http://127.0.0.1/#access_token=abc";
  const output = redactDiagnostic(input);
  assert.doesNotMatch(output, /secret-value|=abc/);
  assert.match(output, /\[REDACTED\]/);
});

test("HTTP policy permits only loopback dashboard origins", () => {
  assert.equal(isAllowedLoopbackHost("127.0.0.1:43127"), true);
  assert.equal(isAllowedLoopbackHost("localhost:43127"), true);
  assert.equal(isAllowedLoopbackHost("0.0.0.0:43127"), false);
  assert.equal(isAllowedLoopbackHost("example.com"), false);
  assert.equal(isAllowedOrigin("http://127.0.0.1:43127", 43127), true);
  assert.equal(isAllowedOrigin("app://-", 43127), true);
  assert.equal(isAllowedOrigin("https://evil.example", 43127), false);
  assert.match(SECURITY_HEADERS["Content-Security-Policy"], /default-src 'none'/);
  assert.match(SECURITY_HEADERS["Content-Security-Policy"], /frame-ancestors 'self' app:/);
  assert.equal(SECURITY_HEADERS["Cross-Origin-Resource-Policy"], "cross-origin");
});
