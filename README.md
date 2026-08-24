# Codex Reset

Codex Reset is a local-first dashboard for tracking Tibo's public Codex usage-reset announcements, preserving immutable prediction snapshots, recording global and personal reset observations separately, and measuring forecast accuracy without hindsight edits.

The project is being delivered in risk-first order:

1. Product definitions and measurable acceptance criteria.
2. Historical-data feasibility and human-reviewed seed records.
3. Codex embedded-view compatibility prototype with a safe fallback.
4. Local security boundary.
5. Collection adapters and SQLite persistence.
6. Versioned prediction snapshots and accuracy metrics.
7. Embedded dashboard UI.
8. Backtesting and compatibility tests.
9. Windows x64 packaging.

## Current status

The embedded dashboard, X API collection and backfill, human review queue, active
prediction lifecycle, immutable accuracy snapshots, personal reset observations,
diagnostics, and persistent Windows user-data storage are implemented. The reviewed
event count is still deliberately reported as insufficient for a statistically
strong accuracy claim until at least ten independent predictions resolve.

## Commands

Use Node.js 24 or newer:

```powershell
node --test tests/**/*.test.ts
node src/cli/audit-history.ts
node src/cli/import-seed.ts
node src/cli/serve.ts
```

Open the settings button in the dashboard to configure an X API Bearer Token. The
token is validated before saving and encrypted with Windows DPAPI for the current
Windows user. It is never returned by the local API. `X_BEARER_TOKEN` remains
available for environment-managed deployments; when present, UI replacement and
removal are disabled. If no token is available or a refresh fails, the dashboard
continues with local human-reviewed history and marks the source as local/degraded.
Every time the Codex sidebar entry is reopened, the dashboard requests a fresh
incremental view. The server limits automatic X API collection to once per minute,
so repeated navigation remains responsive without wasting API quota.
The refresh icon beside the source status bypasses that automatic interval and
immediately attempts one incremental Tibo collection, then reports whether new posts
were found. It never performs a historical backfill; that remains an explicit
settings action.

Without an X API token, the refresh action can use an optional dedicated Chrome
session. The first click opens a visible Chrome window at `x.com/thsottiaux`; the user
signs in directly on X. Later refreshes read only visible Tibo post text, timestamps,
and status links and place reset-relevant additions in the same human review queue.
The application never receives the X password, exports raw cookies, bypasses a
challenge, or hides the browser window. This browser mode is less stable than the
official API and may be restricted by X; use it only with an account whose risk the
operator accepts.

## Windows launcher

Close Codex once, then run `Start-CodexReset.cmd`. The launcher starts Codex with a
loopback-only debugging endpoint when needed, checks the installed Codex package
against `config/compatibility.json`, and installs the sidebar entry only for an
allow-listed version. An unknown version or incompatible layout opens the same
dashboard as a standalone local window without changing Codex.

If Codex is already running without the debugging endpoint, the launcher identifies
only the main process (not renderer or crash-handler children) and asks before a
restart. Declining the restart immediately selects standalone mode.

The user-facing Windows artifact has one stable name. Run
`scripts\package-windows.ps1` to replace `dist\CodexReset-win-x64` and
`dist\CodexReset-win-x64.zip`; do not create version-suffixed packages.

Run `scripts\build-windows-installer.ps1` to additionally build the stable
`dist\CodexReset-Setup.exe`. The per-user installer creates desktop and Start Menu
shortcuts named `Codex + 重置预测`. That shortcut starts Codex with the required
loopback debugging argument and runs the prediction service without a PowerShell
window. The launcher remains available from the Windows notification area with
commands to show Codex, restart the service, or exit and remove the sidebar entry.
If Codex is already running without the argument, the launcher asks before restarting
Codex; declining safely falls back to the standalone dashboard without terminating
active tasks.

User state is stored outside the replaceable program directory at
`%LOCALAPPDATA%\CodexReset\data`. The launcher migrates an older package-local
`.data` database and DPAPI credential on first use, so replacing the stable package
does not erase history, reviews, personal observations, or the X API credential.

## Review workflow

New reset-relevant X posts are classified into a pending review queue with a
suggested label, confidence, explanation, and Pacific-date event ID. They do not
affect history or forecasts until approved in the dashboard's Review tab. Approval
creates reviewed event evidence and an audit record; rejection records the decision
without adding evidence. Posts already attached to reviewed seed events are not
queued again.
