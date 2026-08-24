# Final acceptance checklist

## Automated

- All Node tests pass.
- The PowerShell launcher parses successfully.
- Static assets load with strict security headers.
- API access without the per-process bearer token is rejected.
- The dashboard has no horizontal overflow at 340 px.
- Prediction snapshots and evidence cannot be updated or deleted.

## Controlled Codex restart

1. Run `Start-CodexReset.cmd` from the distribution folder.
2. If Codex is already running without integration support, choose whether to restart it. The launcher first requests a normal window close and asks separately before any forced close.
3. Confirm Codex starts and a `重置预测` entry appears in its navigation.
4. Open the entry, navigate away, and reopen it; confirm the view refreshes, the X API
   collector remains limited to one automatic call per minute, and no duplicate entry appears.
5. Confirm the four tabs work, the source state is visible, and the settings dialog can run diagnostics.
6. Remove or reload the injected content host; confirm the sidebar entry recovers without duplication.
7. Confirm a personal reset requires two clicks and appears separately in personal history.
8. Close the launcher terminal; confirm the loopback dashboard stops responding.

Run `node scripts/verify-settings-hitbox.mjs` while the embedded view is active to
verify the 44 px settings target, the non-drag regions, five physical click points,
and the reopen refresh message.

The installed Codex 26.818.3698.0 build passed live structural injection, content
isolation, iframe loading, and duplicate-entry checks on 2026-08-24.

If the installed Codex version is not in `config/compatibility.json`, standalone mode
is the expected safe result. Validate the new version before adding it to the list.
