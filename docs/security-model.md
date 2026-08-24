# Security model

## Assets to protect

- Codex and ChatGPT authentication state.
- Private conversations and workspace data visible to the Codex renderer.
- X API credentials supplied by the user.
- Personal reset observations.
- Local prediction history and audit records.

## Trust boundaries

- Public social posts are untrusted text.
- The dashboard UI and API are local trusted code.
- The Codex renderer is trusted, but its undocumented DOM is not a stable API.
- A Chromium debugging endpoint is privileged: a local process that reaches it may inspect renderer content.

## Mandatory controls

- Bind dashboard and CDP discovery to `127.0.0.1` only.
- Let the operating system choose ephemeral ports where supported.
- Use a 256-bit random dashboard API token per process lifetime.
- Put the token in the iframe URL fragment, not its query string.
- Require `Authorization: Bearer` for every state-bearing API route.
- Compare tokens in constant time.
- Send a restrictive Content Security Policy. CORS is emitted only for the exact
  Codex renderer origin `app://-`; all state-bearing routes still require the
  per-process bearer token.
- Render source posts as text, never as source-provided HTML.
- Store X credentials through Windows DPAPI or an environment variable, never in SQLite or logs.
- Redact tokens, authorization headers, query strings, and Codex body text from diagnostics.
- Disable enhanced embedding for unknown Codex versions.
- Support `CODEX_RESET_DISABLE_EMBED=1` as a kill switch.
- Never read Codex cookies, local storage, authentication files, private databases, or conversation text.

## Debug-endpoint limitation

The debugging endpoint does not provide application-level authentication. Loopback binding reduces network exposure but does not protect against another malicious process running as the same Windows user. Enhanced embedding therefore remains opt-in and version-gated. The standalone local dashboard is the lower-risk fallback.

## X API credential

- The settings API never returns the bearer token.
- A candidate token is validated against the X API before it is persisted.
- Persisted tokens are encrypted with Windows DPAPI using `CurrentUser` scope.
- Plaintext travels only through an anonymous child-process pipe to Windows
  PowerShell; it is not placed in command-line arguments or diagnostics.
- Writes use a temporary file followed by an atomic rename.
- An environment-managed `X_BEARER_TOKEN` takes precedence and cannot be replaced
  or removed from the dashboard.

## Failure behavior

- Missing token: return `401`.
- Invalid origin or host: return `403`.
- Source fetch failure: serve cached data with a stale marker.
- Unknown Codex version: do not inject.
- Dashboard health failure: do not inject.
- Repeated injection failure: trip a local circuit breaker and use standalone mode.

## Dedicated browser mode

- Browser-assisted collection uses a separate Chrome profile under
  `%LOCALAPPDATA%\CodexReset\browser-profile`.
- Login occurs only on the visible `x.com` page. Codex Reset does not accept the X
  password and does not read or export raw cookie values.
- Chrome exposes its debugging endpoint only on loopback port 9333 while that
  dedicated browser is running.
- Collection is limited to visible `@thsottiaux` post text, `time[datetime]`, and
  `/thsottiaux/status/` links. Challenges are not bypassed.
- Browser-derived records are labeled `manual`, deduplicated by status ID, and must
  pass through the normal review queue before affecting history or predictions.
