# AGENTS.md

Guidance for AI agents working in `tiny-devkit/tiny-host`.

## Scope

`tiny-host` is the standard host composition layer sitting between the host-independent core engine (`tiny-devkit/tiny`) and platform-specific host repositories (`tiny-web`, `tiny-ios`, `tiny-android`, and future platforms).

| Package | Path | Responsibility |
| --- | --- | --- |
| `@tiny-devkit/host-kit` | `packages/host-kit` | Platform-neutral service (`bootHostService`) and WebView (`createWebViewRenderEntry`, `createWebViewRenderTree`, `bootHostWebView`) composition layer. Sole composition point combining `@tiny-devkit/renderer-webview` + `@tiny-devkit/components-web`. |
| `@tiny-devkit/host-native` | `packages/host-native` | Built on `@tiny-devkit/host-kit` + `@tiny-devkit/components-skyline` for headless native JS engines (JSCore / V8) + native WebViews + Skyline: `./service`, `./webview`, and `./vite` (`createNativeHostViteConfig`). |

## Hard Boundaries

- **Strict realm isolation**:
  - `packages/*/src/service` compiles with `tsconfig.service.json` (`lib: ["ESNext"]`, `types: []`, zero DOM types) and must never import `@tiny-devkit/renderer-webview`, `@tiny-devkit/components-web`, or `webview/` modules.
  - `packages/*/src/webview` must never import `@tiny-devkit/api`, `@tiny-devkit/components-skyline`, or `service/` modules.
- **Single WebView composition point**: `packages/host-native` must compose WebView built-ins via `@tiny-devkit/host-kit/webview` rather than importing `@tiny-devkit/components-web` directly.
- **No platform-specific host code**: Browser platform APIs (`WasmBrowserHost`, `OffscreenCanvas`, `media-files`, etc.) stay in `tiny-web`; iOS/Android platform capabilities and polyfills stay in `tiny-ios` / `tiny-android`.
- **No fallbacks**: Replace superseded paths cleanly without legacy switches.

## Commands

```bash
pnpm build            # build host-kit and host-native (per-realm tsconfigs)
pnpm check:boundaries # static realm & composition boundary guard
pnpm check:all        # boundaries + typecheck
pnpm test             # Vitest unit tests
```
