# Codex integration spike

## Decision

The product supports three presentation modes behind one interface:

1. `embedded`: an enhanced, version-gated sidebar entry and Blob-hosted content frame.
2. `plugin`: a future official plugin custom UI when that surface fits the workflow.
3. `standalone`: the guaranteed local fallback opened outside the Codex shell.

The enhanced mode is optional. An unknown Codex version, missing debugging endpoint, failed DOM probe, or failed health check must select `standalone` without modifying the Codex page.

## Verified local observation

- Installed Windows package: `OpenAI.Codex_26.818.3698.0_x64`.
- Browser engine file version: `151.0.7922.170`.
- MSIX activation successfully starts Codex with a loopback debugging endpoint.
- The current Codex build renders five `button.sidebar-item` entries rather than a
  semantic `<nav>` host.
- The compatible content host is the inner `<main>` beginning after the 275 px
  sidebar, not the outer full-window `<main>`.
- Live injection created exactly one entry after Plugins and a Blob document covering
  only the right content surface. The Blob scheme satisfies Codex's host `frame-src`
  policy; authenticated API calls use narrowly scoped `app://-` CORS. A repeated
  injection returned `reused: true`.
- The probe reports only structural counts and never samples page or conversation text.

## Packaged-app activation

Codex is installed as an MSIX full-trust application. Its executable under
`C:\Program Files\WindowsApps` must not be started directly because standard
`Start-Process` activation can return access denied. The launcher resolves the
application ID from the installed manifest and calls
`IApplicationActivationManager.ActivateApplication`, passing the loopback debugging
arguments through the supported packaged-app activation path.

## Compatibility gate

Before injection, the adapter must verify:

- a loopback CDP endpoint responds;
- a page target belongs to the Codex application;
- at least four stable top-level sidebar menu buttons are identified;
- exactly one main content host is identified;
- the local dashboard health endpoint is ready;
- the installed package version is allow-listed.

If any check fails, no injection is attempted.

## Prototype behavior

The generated script:

- uses a namespaced `data-codex-reset-*` marker;
- never removes or rewrites native nodes;
- adds one button and one iframe container;
- uses text content rather than `innerHTML` for its label;
- can be removed idempotently;
- carries a short-lived local token only in the Blob URL fragment;
- re-runs safely after page reload without duplicating elements.
- monitors the namespaced nodes and restores them after a Codex renderer reload.
