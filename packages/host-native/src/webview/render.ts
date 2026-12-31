import type { Transport, TransportFrame } from '@tiny-devkit/bridge'
import { resolveAssetReference, type TreeRenderer } from '@tiny-devkit/runtime'
import {
  bootHostWebView,
  createRenderHostEventBus,
  createWebViewRenderEntry,
  type PageBehaviorSource,
  type RenderHostEventSource,
  type WebViewBuiltinComponentProvider,
  type WebViewPageBehavior,
} from '@tiny-devkit/host-kit/webview'
import { installRemoteCanvas } from './canvas'

type NativeRenderWindow = Window & {
  __tinyRenderReceive?: (raw: string) => void
  __tinyRenderHostEvent?: (event: string | { name?: string; payload?: unknown }) => void
  __tinyRenderBindPage?: (appId: string, pageId: string) => void
}

export type NativeWebViewRenderOptions = {
  pageId?: string
  renderer: TreeRenderer
  platformLabel?: string
  pageBehavior?: PageBehaviorSource
  hostEvents?: RenderHostEventSource
  resolveImageSrc?: (src: string) => string
  postNative: (payload: Record<string, unknown>) => void
}

export type NativeWebViewPageOptions = {
  platformLabel?: string
  /** Optional custom WebView built-in component provider (defaults to `@tiny-devkit/components-web`). */
  builtinComponents?: WebViewBuiltinComponentProvider
  textInputHost?: 'dom' | 'native'
  /** Host events emitted before the render tree mounts (e.g. `{ keyboardMode: { native: true } }`). */
  initialHostEvents?: Record<string, unknown>
  /** Optional image URL transform before loading into `HTMLImageElement`. */
  resolveImageSrc?: (src: string) => string
  /** Post a JSON-serializable payload to the native WebView bridge. */
  postNative: (payload: Record<string, unknown>) => void
  /** Optional guard run immediately before booting the render bridge. */
  assertBridge?: () => void
  /** Enable prewarmed WebView pool (`?prewarm=1` + `window.__tinyRenderBindPage(appId, pageId)`). */
  supportPrewarm?: boolean
  /** Mount container override (defaults to `#app` ?? `document.body`). */
  container?: HTMLElement
}

export function decodeNativeFrame(raw: string): TransportFrame {
  const parsed = JSON.parse(raw) as TransportFrame
  const attachments: Uint8Array[] = []
  const messages = parsed.messages.map((message) => {
    const payload = message.payload as Record<string, unknown> | undefined
    const b64List = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload._tsnoB64
      : undefined
    if (!Array.isArray(b64List) || b64List.length === 0) return message
    const baseIndex = attachments.length
    for (const b64 of b64List) {
      const bin = atob(String(b64))
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      attachments.push(out)
    }
    const cleaned = { ...payload }
    delete cleaned._tsnoB64
    if (typeof cleaned.nodeOpsAttachment === 'number') {
      cleaned.nodeOpsAttachment = baseIndex + cleaned.nodeOpsAttachment
    }
    return { ...message, payload: cleaned }
  })
  return attachments.length > 0 ? { ...parsed, messages, attachments } : parsed
}

/**
 * Boot the shared native WebView render thread over a pre-constructed renderer.
 */
export function bootNativeWebViewRender(options: NativeWebViewRenderOptions): void {
  const nativeWindow = window as NativeRenderWindow
  const label = options.platformLabel ?? 'native'
  const { postNative } = options

  window.addEventListener('error', (event) => {
    postNative({ type: 'error', message: String(event.message) })
  })
  window.addEventListener('unhandledrejection', (event) => {
    postNative({ type: 'error', message: String(event.reason) })
  })

  let listener: ((frame: TransportFrame) => void) | undefined
  const pending: string[] = []
  let disposed = false

  nativeWindow.__tinyRenderReceive = (raw: string) => {
    if (disposed) return
    if (!listener) {
      pending.push(raw)
      return
    }
    try {
      listener(decodeNativeFrame(raw))
    } catch (error) {
      console.error(`[tiny ${label} render] invalid frame`, error)
    }
  }

  const transport: Transport = {
    send(frame) {
      if (disposed) return
      postNative({ type: 'frame', frame: JSON.stringify(frame) })
    },
    close() {
      disposed = true
      listener = undefined
      pending.length = 0
    },
    onFrame(next) {
      listener = next
      while (pending.length > 0) {
        const raw = pending.shift()!
        try {
          next(decodeNativeFrame(raw))
        } catch (error) {
          console.error(`[tiny ${label} render] invalid queued frame`, error)
        }
      }
      return () => {
        if (listener === next) listener = undefined
      }
    },
    sendSync() {
      throw new Error('The native render transport has no synchronous path')
    },
  }

  try {
    bootHostWebView({
      transport,
      renderer: options.renderer,
      ...(options.pageId ? { pageId: options.pageId } : {}),
      ...(options.pageBehavior ? { pageBehavior: options.pageBehavior } : {}),
      ...(options.hostEvents ? { hostEvents: options.hostEvents } : {}),
      onConnectionReady: (connection) => {
        installRemoteCanvas({
          platformLabel: label,
          resolveImageSrc: options.resolveImageSrc,
          onImageResult: (command, width, height, loaded) => {
            connection.sendEvent('canvas', 'imageResult', {
              canvasId: command.canvasId,
              imageId: command.imageId,
              width,
              height,
              loaded,
            }, { pageId: options.pageId })
          },
          onWebGLError: (canvasId, code) => {
            connection.sendEvent('canvas', 'webglError', { canvasId, code }, { pageId: options.pageId })
          },
        })
      },
    })
    postNative({ type: 'ready', pageId: options.pageId ?? null })
  } catch (error) {
    postNative({ type: 'error', message: String(error) })
  }
}

/**
 * Full single-call mount helper for native WebView render documents (`render.html`).
 *
 * Owns host-event fan-out, asset URL resolution, glass-easel render-tree entry,
 * optional prewarm/bindPage pooling, and the native bridge boot so iOS/Android
 * host packages only depend on `@tiny-devkit/host-native`.
 */
export function mountNativeWebViewPage(options: NativeWebViewPageOptions): void {
  const nativeWindow = window as NativeRenderWindow
  const params = new URLSearchParams(window.location.search)
  let currentAppId = params.get('app') ?? ''
  let currentAssetsBase = currentAppId
    ? new URL(`../apps/${encodeURIComponent(currentAppId)}/assets/`, window.location.href).href
    : ''

  const pageBehavior: WebViewPageBehavior = {
    enablePullDownRefresh: false,
    onReachBottomDistance: 50,
    disableScroll: false,
    nativePullDownRefresh: true,
  }
  const applyPageBehaviorUpdate = (payload: unknown) => {
    if (!payload || typeof payload !== 'object') return
    const data = payload as Record<string, unknown>
    if (typeof data.enablePullDownRefresh === 'boolean') {
      pageBehavior.enablePullDownRefresh = data.enablePullDownRefresh
    }
    if (typeof data.onReachBottomDistance === 'number' && Number.isFinite(data.onReachBottomDistance)) {
      pageBehavior.onReachBottomDistance = Math.max(0, data.onReachBottomDistance)
    }
    if (typeof data.disableScroll === 'boolean') {
      pageBehavior.disableScroll = data.disableScroll
    }
    if (typeof data.backgroundColor === 'string' && data.backgroundColor.trim()) {
      pageBehavior.backgroundColor = data.backgroundColor.trim()
    }
    if (typeof data.nativePullDownRefresh === 'boolean') {
      pageBehavior.nativePullDownRefresh = data.nativePullDownRefresh
    }
  }

  const hostEvents = createRenderHostEventBus()
  hostEvents.source.subscribe('pageBehavior', applyPageBehaviorUpdate)
  if (options.initialHostEvents) {
    for (const [name, payload] of Object.entries(options.initialHostEvents)) {
      hostEvents.emit(name, payload)
    }
  }
  nativeWindow.__tinyRenderHostEvent = (rawEvent) => {
    const event = typeof rawEvent === 'string'
      ? (JSON.parse(rawEvent) as { name?: string; payload?: unknown })
      : rawEvent
    if (typeof event?.name !== 'string' || event.name.length === 0) return
    hostEvents.emit(event.name, event.payload)
  }

  const entry = createWebViewRenderEntry({
    ...(options.builtinComponents ? { builtinComponents: options.builtinComponents } : {}),
    hostEvents: hostEvents.source,
    textInputHost: options.textInputHost ?? 'dom',
    container: options.container ?? document.getElementById('app') ?? document.body,
    resolveAssetUrl: (src, sourcePath) => {
      const reference = resolveAssetReference(sourcePath || '', src)
      if (!reference) return undefined
      return currentAssetsBase
        + reference.path.split('/').map(encodeURIComponent).join('/')
        + reference.suffix
    },
  })

  entry.prepare()
  const renderer = entry.createRenderer()

  let booted = false
  const bindAndBoot = (appId: string, pageId?: string) => {
    if (booted) return
    booted = true
    currentAppId = appId
    currentAssetsBase = new URL(
      `../apps/${encodeURIComponent(appId)}/assets/`,
      window.location.href,
    ).href
    options.assertBridge?.()
    bootNativeWebViewRender({
      pageId: pageId || undefined,
      renderer,
      platformLabel: options.platformLabel,
      pageBehavior: () => pageBehavior,
      hostEvents: hostEvents.source,
      resolveImageSrc: options.resolveImageSrc,
      postNative: options.postNative,
    })
  }

  if (options.supportPrewarm) {
    nativeWindow.__tinyRenderBindPage = (appId: string, pageId: string) => {
      bindAndBoot(appId, pageId)
    }
    if (params.get('prewarm') === '1' && !currentAppId) {
      options.postNative({ type: 'prewarmed' })
      return
    }
  }

  bindAndBoot(currentAppId, params.get('pageId') ?? undefined)
}
