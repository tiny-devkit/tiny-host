# tiny-host

Standard host composition layer and shared native-client host glue for [Tiny](https://github.com/tiny-devkit/tiny).

This repository sits cleanly between the host-independent core engine (`tiny-devkit/tiny`) and platform-specific host implementations (`tiny-web`, `tiny-ios`, `tiny-android`, and future platforms such as HarmonyOS or desktop embedders).

## Packages

| Package | Path | Scope |
| --- | --- | --- |
| `@tiny-devkit/host-kit` | `packages/host-kit` | Unified, platform-neutral composition entrypoints for **all** hosts: `./service` (`bootHostService` wiring `bridge` + `api` + `runtime` + `GlobalEventHub`) and `./webview` (`createWebViewRenderEntry`, `createWebViewRenderTree`, `bootHostWebView` wiring `renderer-webview` + `components-web` + `bridge` + page lifecycle). |
| `@tiny-devkit/host-native` | `packages/host-native` | Built on `@tiny-devkit/host-kit` for headless mobile JS engines (JSCore / V8) + native WebViews (WKWebView / Android WebView / ArkWeb) + Skyline: `./service` (`startNativeService`, shims, transport, Remote Canvas 2D / WebGL 1.0, Skyline bridge + `components-skyline`), `./webview` (`mountNativeWebViewPage`, Remote Canvas/WebGL replay, prewarm pooling), and `./vite` (`createNativeHostViteConfig`). |

## Realm Isolation

Both packages enforce strict compile-time (`tsconfig.service.json` with `lib: ["ESNext"]`, `types: []`, zero DOM types) and static (`pnpm check:boundaries`) separation between:
- **`service/`** (headless logic engine): must never import WebView/DOM renderers or `@tiny-devkit/components-web`.
- **`webview/`** (WebView DOM page): must never import `@tiny-devkit/api`, `@tiny-devkit/components-skyline`, or service modules.

## Native Host Bridge Contract

A native platform host (iOS, Android, HarmonyOS) only needs to depend on `@tiny-devkit/host-native` and provide:

### Service JS Engine Globals
- `__tinySend(frameJson: string)` — deliver a bridge frame from service to native `HostCore`
- `__tinyReceive(frameJson: string)` — called by native `HostCore` to deliver frames into service (installed by `startNativeService`)
- `__tinySchedule(id: number, delayMs: number)` / `__tinyCancelSchedule(id: number)` — timer scheduling backed by the native runloop
- `__tinySyncHostCall(domain: string, method: string, payloadJson: string): string` — synchronous native host API call returning JSON
- `__tinyCanvasSend(payloadJson: string)` — forward Canvas 2D / WebGL 1.0 command batches to WebView or Skyline native canvas
- Optional Skyline bridges (`__tinySkyline*`, `__tinyWorklet*`) when Skyline pages are enabled

### WebView Page Bridge
- Pass `postNative(payload)` into `mountNativeWebViewPage(...)` to send `{ type: 'ready' | 'prewarmed' | 'frame' | 'error', ... }` to native
- Call `window.__tinyRenderReceive(frameJson)` from native to deliver frames to the render thread
- Call `window.__tinyRenderHostEvent(event)` from native to deliver platform events (keyboard, status bar, visibility)
- Optional: enable `supportPrewarm: true` and call `window.__tinyRenderBindPage(appId, pageId)` for WebView pool reuse

## Commands

```bash
pnpm build
pnpm check:all
pnpm test
```
