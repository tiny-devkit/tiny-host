import type { ApiHost } from '@tiny-devkit/api'
import type { HostGlobal } from './transport'

export type NativeMenuButtonDefaults = {
  screenWidth?: number
  statusBarHeight?: number
  topOffset?: number
}

function performanceExtension(): Record<string, unknown> {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  return {
    createObserver: () => ({
      observe() {},
      disconnect() {},
      connect() {},
    }),
    now,
    mark() {},
    measure() {},
    clearMarks() {},
    clearMeasures() {},
    getEntries: () => [],
    getEntriesByName: () => [],
    getEntriesByType: () => [],
  }
}

/**
 * Device facts a headless JS engine (JSCore / V8) cannot observe directly:
 * system/window metrics come from native sync calls, menu-button geometry from
 * native chrome, and performance from the engine clock.
 */
export function createNativeApiExtensions(
  nativeHost: HostGlobal,
  readSystemInfo: () => HostGlobal,
  menuButtonDefaults: NativeMenuButtonDefaults = {},
): ApiHost {
  const defaultWidth = menuButtonDefaults.screenWidth ?? 375
  const defaultStatusBar = menuButtonDefaults.statusBarHeight ?? 20
  const topOffset = menuButtonDefaults.topOffset ?? 4

  const currentWindowInfo = () => {
    const info = readSystemInfo()
    return info && typeof info === 'object' ? info : {}
  }

  return {
    getDeviceInfo: () => {
      const info = currentWindowInfo()
      return {
        brand: info.brand,
        model: info.model,
        system: info.system,
        platform: info.platform,
        pixelRatio: info.pixelRatio,
      }
    },
    getWindowInfo: () => {
      const info = currentWindowInfo()
      return {
        pixelRatio: info.pixelRatio,
        screenWidth: info.screenWidth,
        screenHeight: info.screenHeight,
        windowWidth: info.windowWidth,
        windowHeight: info.windowHeight,
        statusBarHeight: info.statusBarHeight,
        safeArea: info.safeArea,
        screenTop: 0,
      }
    },
    getAppBaseInfo: () => {
      const info = currentWindowInfo()
      return {
        SDKVersion: info.SDKVersion,
        language: info.language,
        version: info.version,
        theme: info.theme,
        host: info.host,
        enableDebug: info.enableDebug,
      }
    },
    getMenuButtonBoundingClientRect: () => {
      if (nativeHost.menuButton) return nativeHost.menuButton
      const info = currentWindowInfo()
      const width = Number(info.windowWidth ?? info.screenWidth ?? defaultWidth)
      const statusBarHeight = Number(info.statusBarHeight ?? defaultStatusBar)
      const top = statusBarHeight + topOffset
      const right = width - 8
      return {
        width: 87,
        height: 32,
        top,
        right,
        bottom: top + 32,
        left: right - 87,
      }
    },
    getPerformance: performanceExtension,
  }
}
