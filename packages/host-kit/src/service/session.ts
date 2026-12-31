import { createApiHost, createGlobalEventHub } from '@tiny-devkit/api'
import type { ApiContext, ApiHost, GlobalEventHub, ServiceCanvasAdapter } from '@tiny-devkit/api'
import {
  connectHostBridge,
  installHostBridge,
  type BridgeConnection,
  type Transport,
} from '@tiny-devkit/bridge'
import { DIAGNOSTIC_CODES } from '@tiny-devkit/manifest'
import {
  bootServiceThread,
  type ServiceThreadOptions,
  type ServiceThreadRuntime,
} from '@tiny-devkit/runtime'

/**
 * Standard monotonic microsecond clock safe across browser, JSCore, and V8.
 * Falls back to `Date.now() * 1000` when `performance.timeOrigin` is absent or bogus.
 */
export function defaultHostNowUs(): number {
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

export type HostServiceSessionOptions = {
  /** Bidirectional transport connecting the service thread to `HostCore`. */
  transport: Transport
  manifest: ServiceThreadOptions['manifest']
  initialPath: string
  /** Host-owned launch options; defaults to `{ path: initialPath, query: {}, scene: 1001 }`. */
  launchOptions?: unknown
  /** Initial foreground visibility of the mini-program. */
  appVisible?: boolean
  /** Platform Canvas 2D / WebGL adapter (e.g. browser OffscreenCanvas or native RemoteCanvas). */
  canvas?: ServiceCanvasAdapter
  /** Resolve an app asset path for `wx.*` APIs and runtime loaders. */
  resolveAssetUrl: NonNullable<ApiContext['resolveAssetUrl']>
  /** Optional resolver for protocol-relative URLs (`//example.com/...`). */
  resolveProtocolRelativeUrl?: ServiceThreadOptions['resolveProtocolRelativeUrl']
  /** Optional asset URL override used when resolving Canvas `createImage()` sources. */
  resolveCanvasAssetUrl?: (src: string, sourcePath: string) => string | undefined
  loadTemplates: ServiceThreadOptions['loadTemplates']
  loadArtifacts: NonNullable<ServiceThreadOptions['loadArtifacts']>
  loadSubPackage?: ServiceThreadOptions['loadSubPackage']
  loadStyle?: ServiceThreadOptions['loadStyle']
  /** Host API capability keys answered by `wx.canIUse`. */
  hostCapabilities?: readonly string[]
  /** Full `wx` API table override; defaults to `createApiHost(context, apiExtensions)`. */
  apiHost?: (context: ApiContext) => ApiHost
  /** Host-specific API methods merged into the standard WeChat API table. */
  apiExtensions?: ApiHost
  /** Optional native Worklet host bridge (Skyline). */
  nativeWorklet?: ApiContext['nativeWorklet']
  /** Optional service-side built-in component provider (e.g. Skyline). */
  builtinComponents?: ServiceThreadOptions['builtinComponents']
  /** Optional Skyline composed backend factory. */
  skylineBackend?: ServiceThreadOptions['skylineBackend']
  maxPageStack?: number
  /** Hook invoked immediately after `connectHostBridge` and before `bootServiceThread`. */
  onConnectionReady?: (connection: BridgeConnection) => void
  /** Hook invoked after `apiHost` is assembled and immediately before `bootServiceThread`. */
  onBeforeBoot?: (context: { connection: BridgeConnection; initialPath: string }) => void
  /** Optional custom microsecond clock. */
  nowUs?: () => number
}

export type HostServiceSession = {
  connection: BridgeConnection
  events: GlobalEventHub
  apiContext: ApiContext
  runtime: ServiceThreadRuntime
}

/**
 * Standard platform-neutral service thread composition.
 *
 * Wires the bridge transport, `GlobalEventHub`, `ApiContext`, `wx` API table,
 * Canvas selector/release hooks, and `bootServiceThread` so Web and native
 * hosts share one authoritative service bootstrap contract.
 */
export function bootHostService(options: HostServiceSessionOptions): HostServiceSession {
  const launchOptions = options.launchOptions ?? {
    path: options.initialPath,
    query: {},
    scene: 1001,
  }

  installHostBridge(options.transport)
  const connection = connectHostBridge({
    localRole: 'service',
    peerRole: 'host',
    capabilities: { role: 'service' },
  })
  options.onConnectionReady?.(connection)

  let runtime: ServiceThreadRuntime | undefined
  const events = createGlobalEventHub({
    onListenerError: (event, error) => connection.sendDiagnostic('warn', {
      code: DIAGNOSTIC_CODES.GLOBAL_EVENT_LISTENER_ERROR,
      message: `${event}: ${error instanceof Error ? error.message : String(error)}`,
    }),
  })

  const capabilitySet = options.hostCapabilities && options.hostCapabilities.length > 0
    ? new Set(options.hostCapabilities)
    : undefined

  const compatibility = options.manifest.runtimeCompatibility
  const apiContext: ApiContext = {
    connection,
    apiName: compatibility.api.global,
    apiNamespaces: [compatibility.api.global, ...compatibility.api.aliases],
    ...(options.canvas ? { canvas: options.canvas } : {}),
    resolveAssetUrl: options.resolveAssetUrl,
    events,
    ...(capabilitySet ? { hostCapabilities: capabilitySet } : {}),
    launchOptions,
    getActivePage: () => runtime?.activePage,
    getCurrentPagePath: () => runtime?.activePage?.path,
    get pageId() {
      return runtime?.activePage?.pageId
    },
    get tabBar() {
      return runtime?.tabBar
    },
    setNextPageEventChannel: (channel) => (
      runtime?.setNextPageEventChannel(channel) ?? (() => {})
    ),
    ...(options.nativeWorklet ? { nativeWorklet: options.nativeWorklet } : {}),
  }

  const apiHost = (options.apiHost ?? ((context) => (
    createApiHost(context, options.apiExtensions)
  )))(apiContext)

  options.onBeforeBoot?.({ connection, initialPath: options.initialPath })

  const { canvas } = options
  runtime = bootServiceThread({
    connection,
    apiHost,
    manifest: options.manifest,
    initialPath: options.initialPath,
    launchOptions,
    ...(options.appVisible !== undefined ? { appVisible: options.appVisible } : {}),
    ...(options.builtinComponents ? { builtinComponents: options.builtinComponents } : {}),
    ...(options.skylineBackend ? { skylineBackend: options.skylineBackend } : {}),
    ...(options.maxPageStack !== undefined ? { maxPageStack: options.maxPageStack } : {}),
    loadTemplates: options.loadTemplates,
    loadArtifacts: options.loadArtifacts,
    ...(options.loadSubPackage ? { loadSubPackage: options.loadSubPackage } : {}),
    ...(options.loadStyle ? { loadStyle: options.loadStyle } : {}),
    resolveAssetUrl: options.resolveAssetUrl,
    ...(options.resolveProtocolRelativeUrl
      ? { resolveProtocolRelativeUrl: options.resolveProtocolRelativeUrl }
      : {}),
    nowUs: options.nowUs ?? defaultHostNowUs,
    events,
    ...(capabilitySet ? { hostCapabilities: capabilitySet } : {}),
    ...(canvas ? {
      onPageRelease: (pageId: string) => canvas.releaseCanvasNode?.({ pageId }),
      resolveSelectorNode: async ({ selector, pageId, id, width, height }) => (
        (await canvas.acquireCanvasNode?.({
          selector,
          pageId: pageId ?? runtime?.activePage?.pageId,
          canvasId: id ?? '',
          width,
          height,
          resolveAssetUrl: (src: string) => {
            const sourcePath = runtime?.activePage?.path ?? ''
            if (options.resolveCanvasAssetUrl) {
              return options.resolveCanvasAssetUrl(src, sourcePath)
            }
            return options.resolveAssetUrl(src, { sourcePath }) ?? undefined
          },
        })) ?? null
      ),
    } : {}),
  })

  return { connection, events, apiContext, runtime }
}
