import {
  connectHostBridge,
  installHostBridge,
  type BridgeConnection,
  type Transport,
} from '@tiny-devkit/bridge'
import { createWebBuiltinComponentProvider } from '@tiny-devkit/components-web'
import {
  createGlassRenderEntry,
  createGlassRenderTree,
  installNavigationBarBridge,
  installPageLifecycleBridge,
  installPageMetaBridge,
  type GlassRenderEntry,
  type GlassRenderEntryOptions,
  type GlassRenderTree,
  type GlassRenderTreeOptions,
  type PageBehaviorSource,
  type RenderHostEventSource,
} from '@tiny-devkit/renderer-webview'
import {
  bootTreeThread,
  type TreeRenderer,
  type TreeThreadRuntime,
} from '@tiny-devkit/runtime'

function defaultWebViewNowUs(): number {
  if (
    typeof performance !== 'undefined'
    && typeof performance.timeOrigin === 'number'
    && performance.timeOrigin > 1e12
  ) {
    const elapsed = performance.now()
    if (elapsed >= 0 && elapsed < 1e11) {
      return (performance.timeOrigin + elapsed) * 1000
    }
  }
  return Date.now() * 1000
}

/**
 * Standard composed WebView render entry: binds `@tiny-devkit/renderer-webview`
 * with `@tiny-devkit/components-web` by default.
 */
export function createWebViewRenderEntry(options: GlassRenderEntryOptions = {}): GlassRenderEntry {
  return createGlassRenderEntry({
    builtinComponents: options.builtinComponents ?? createWebBuiltinComponentProvider(),
    ...options,
  })
}

/**
 * Standard composed WebView render tree: binds `@tiny-devkit/renderer-webview`
 * with `@tiny-devkit/components-web` by default.
 */
export function createWebViewRenderTree(options: GlassRenderTreeOptions = {}): GlassRenderTree {
  return createGlassRenderTree({
    builtinComponents: options.builtinComponents ?? createWebBuiltinComponentProvider(),
    ...options,
  })
}

export type HostWebViewSessionOptions = {
  /** Bidirectional transport connecting this WebView document to `HostCore`. */
  transport: Transport
  /** Pre-constructed renderer (typically from `createWebViewRenderEntry().createRenderer()`). */
  renderer: TreeRenderer
  /** Initial page id bound to this WebView document. */
  pageId?: string
  /** Page scroll / pull-down refresh behavior source. */
  pageBehavior?: PageBehaviorSource
  /** Host-owned event stream for pageScrollTo, pageBackground, pageBehavior, etc. */
  hostEvents?: RenderHostEventSource
  /** Hook invoked after `connectHostBridge` and before `bootTreeThread` (e.g. canvas responder). */
  onConnectionReady?: (connection: BridgeConnection) => void
  /** Optional custom microsecond clock. */
  nowUs?: () => number
}

export type HostWebViewSession = {
  connection: BridgeConnection
  runtime: TreeThreadRuntime
  /** Tear down page lifecycle & navigation bar window listeners installed by this session. */
  dispose: () => void
}

/**
 * Standard platform-neutral WebView render thread bootstrap.
 *
 * Wires the render bridge transport, `bootTreeThread`, page lifecycle gestures
 * (`onPageScroll`, `onReachBottom`, pull-down refresh), and navigation bar
 * events so Web and native WebView hosts share one authoritative mount path.
 */
export function bootHostWebView(options: HostWebViewSessionOptions): HostWebViewSession {
  installHostBridge(options.transport)
  const connection = connectHostBridge({
    localRole: 'render',
    peerRole: 'host',
    capabilities: { role: 'render', mode: 'tree' },
  })
  options.onConnectionReady?.(connection)

  const runtime = bootTreeThread({
    connection,
    renderer: options.renderer,
    ...(options.pageId ? { initialPageId: options.pageId } : {}),
    nowUs: options.nowUs ?? defaultWebViewNowUs,
  })

  const disposePageLifecycle = installPageLifecycleBridge(
    runtime.connection,
    options.pageBehavior,
    options.hostEvents,
  )
  const disposeNavigationBar = installNavigationBarBridge(runtime.connection)
  const disposePageMeta = installPageMetaBridge(runtime.connection)

  return {
    connection,
    runtime,
    dispose: () => {
      disposePageLifecycle()
      disposeNavigationBar()
      disposePageMeta()
    },
  }
}
