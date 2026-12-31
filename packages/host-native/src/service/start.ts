import { resolveAssetReference } from '@tiny-devkit/runtime'
import type { RuntimeManifest, TemplateRegistry } from '@tiny-devkit/runtime'
import { createSkylineBuiltinComponentProvider } from '@tiny-devkit/components-skyline'
import { bootHostService } from '@tiny-devkit/host-kit/service'
import { createRemoteCanvasAdapter } from './canvas'
import { createNativeApiExtensions, type NativeMenuButtonDefaults } from './capabilities'
import { installNativeHostShims, type NativeShimOptions } from './shims'
import {
  createNativeSkylineBackend,
  createNativeWorkletHost,
  type NativeWorkletBridgeOptions,
} from './skyline-bridge'
import {
  createNativeTransport,
  errorText,
  evaluateSource,
  installNativeSyncHost,
  reportError,
  type HostGlobal,
} from './transport'

export type TinyNativeApp = {
  appId: string
  label: string
  manifest: RuntimeManifest
  templatesSource: string
  serviceSource: string
  /** Compiler-emitted service chunks keyed by subpackage root. */
  subPackageSources?: Record<string, string>
  styles: Record<string, string>
  assetsBase: string
  launchOptions?: unknown
}

export type NativeServiceOptions = {
  /** Platform label used in diagnostics (e.g. 'iOS', 'Android'). */
  platform: string
  /** Global key carrying native host info (e.g. '__TINY_IOS__', '__TINY_ANDROID__'). */
  hostGlobalKey: string
  /** Native host API capability keys for `canIUse`. */
  hostApiKeys: readonly string[]
  menuButtonDefaults?: NativeMenuButtonDefaults
  shims?: NativeShimOptions
  worklet?: NativeWorkletBridgeOptions
}

/**
 * Boot one mini-program service thread inside a native JS engine (JSCore / V8).
 *
 * The native host installs `__tinySend`, `__tinySchedule`, `__tinySyncHostCall`,
 * `__tinyCanvasSend`, logging, and optional Skyline bridges, then injects the
 * compiled app payload and invokes `startNativeService`.
 */
export function startNativeService(app: TinyNativeApp, options: NativeServiceOptions): void {
  installNativeHostShims({
    platform: options.platform,
    ...options.shims,
  })
  const host = globalThis as unknown as HostGlobal
  const nativeHost = (host[options.hostGlobalKey] ?? {}) as HostGlobal

  const initialPath = app.manifest.pages[0]?.path ?? ''

  let templates: TemplateRegistry | undefined
  let serviceEvaluated = false
  const evaluatedSubPackages = new Set<string>()

  const loadTemplates = (): TemplateRegistry => {
    if (templates) return templates
    const transformed = app.templatesSource.replace(/\bexport\s+default\s+/, 'return ')
    if (transformed === app.templatesSource) {
      throw new Error('templates.js does not contain an export default')
    }
    let value: TemplateRegistry
    try {
      value = new Function(transformed)() as TemplateRegistry
    } catch (error) {
      reportError(`templates.js: ${errorText(error)}`)
      throw error
    }
    if (!value) throw new Error('templates.js did not return a template registry')
    templates = value
    return value
  }

  const transport = createNativeTransport(host)
  const canvas = createRemoteCanvasAdapter(
    (payload) => {
      const send = host.__tinyCanvasSend
      if (typeof send === 'function') send(JSON.stringify(payload))
    },
    {
      platformLabel: options.platform,
      getPixelRatio: () => {
        const value = Number(host[options.hostGlobalKey]?.system?.pixelRatio)
        return Number.isFinite(value) && value > 0 ? value : 2
      },
    },
  )
  const { readSystemInfo } = installNativeSyncHost(host, transport, nativeHost)

  const resolveAssetUrl = (assetPath: string): string => (
    app.assetsBase + assetPath.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')
  )

  let sessionConnection: ReturnType<typeof bootHostService>['connection'] | undefined
  let sessionRuntime: ReturnType<typeof bootHostService>['runtime'] | undefined

  try {
    const session = bootHostService({
      transport,
      manifest: app.manifest,
      initialPath,
      launchOptions: app.launchOptions,
      canvas,
      resolveAssetUrl,
      resolveProtocolRelativeUrl: (url) => `https:${url}`,
      resolveCanvasAssetUrl: (src, sourcePath) => {
        const asset = resolveAssetReference(sourcePath, src)
        if (!asset) return undefined
        return resolveAssetUrl(asset.path) + asset.suffix
      },
      hostCapabilities: options.hostApiKeys,
      apiExtensions: createNativeApiExtensions(nativeHost, readSystemInfo, options.menuButtonDefaults),
      nativeWorklet: createNativeWorkletHost(host, options.worklet),
      builtinComponents: createSkylineBuiltinComponentProvider({
        hostRequest: (method, payload) => {
          if (!sessionConnection) {
            return Promise.reject(new Error(`host request unavailable before connect: ${method}`))
          }
          return sessionConnection.call(
            'tree',
            'hostRequest',
            { method, payload },
            {
              ...(sessionRuntime?.activePage?.pageId ? { pageId: sessionRuntime.activePage.pageId } : {}),
              timeoutMs: 0,
            },
          )
        },
      }),
      skylineBackend: createNativeSkylineBackend(host),
      maxPageStack: 10,
      loadTemplates,
      loadStyle: (stylePath) => app.styles[stylePath] ?? '',
      loadArtifacts: async () => {
        if (serviceEvaluated) return
        serviceEvaluated = true
        evaluateSource(app.serviceSource, 'service.js')
      },
      loadSubPackage: async (root) => {
        if (evaluatedSubPackages.has(root)) return
        const source = app.subPackageSources?.[root]
        if (!source) return
        evaluatedSubPackages.add(root)
        evaluateSource(source, `${root}.js`)
      },
      onConnectionReady: (connection) => {
        sessionConnection = connection
        connection.onEvent('canvas', 'imageResult', (message) => {
          const result = message.payload as {
            canvasId: string
            imageId: string
            loaded: boolean
            width: number
            height: number
          }
          if (message.pageId && result) canvas.receiveImageResult(message.pageId, result.canvasId, result)
        })
        connection.onEvent('canvas', 'webglError', (message) => {
          const payload = message.payload as { canvasId?: string; code?: number } | undefined
          if (message.pageId && payload?.canvasId && typeof payload.code === 'number') {
            canvas.receiveWebGLError(message.pageId, payload.canvasId, payload.code)
          }
        })
      },
      onBeforeBoot: ({ initialPath: pagePath }) => {
        host.__tinyServiceStarted?.(pagePath)
      },
    })
    sessionRuntime = session.runtime
  } catch (error) {
    reportError(`service bootstrap: ${errorText(error)}`)
    throw error
  }
}
