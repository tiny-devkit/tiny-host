import type { NativeWorkletHost } from '@tiny-devkit/manifest'
import type { SkylineNativeBackend } from '@tiny-devkit/runtime'
import { bytesToBase64, type HostGlobal } from './transport'

export type NativeWorkletBridgeOptions = {
  /**
   * Stringify `deps` and `workletHash` for string-only native callbacks (Android JNI).
   * iOS JSCore receives structured values directly when false.
   */
  stringifyBridgeArgs?: boolean
}

export function createNativeWorkletHost(
  host: HostGlobal,
  options: NativeWorkletBridgeOptions = {},
): NativeWorkletHost | undefined {
  if (typeof host.__tinyWorkletCreateShared !== 'function') return undefined
  const stringify = Boolean(options.stringifyBridgeArgs)
  return {
    createShared(initialValue) {
      return Number(host.__tinyWorkletCreateShared?.(JSON.stringify(initialValue ?? 0)) ?? 0)
    },
    getShared(sharedId) {
      const raw = host.__tinyWorkletGetShared?.(sharedId)
      if (!raw) return 0
      try {
        return JSON.parse(raw)
      } catch {
        return 0
      }
    },
    setShared(sharedId, value) {
      host.__tinyWorkletSetShared?.(sharedId, JSON.stringify(value ?? null))
    },
    startAnimation(sharedId, spec) {
      host.__tinyWorkletStartAnim?.(sharedId, JSON.stringify(spec))
    },
    cancelAnimation(sharedId) {
      host.__tinyWorkletCancelAnim?.(sharedId)
    },
    registerStyleMapper(params) {
      return Number(host.__tinyWorkletRegisterMapper?.(
        params.pageId,
        params.nodeId,
        stringify ? JSON.stringify(params.deps ?? []) : params.deps,
        stringify ? String(params.workletHash) : params.workletHash,
        params.asString,
        params.closureJson,
      ) ?? 0)
    },
    unregisterStyleMapper(mapperId) {
      host.__tinyWorkletUnregisterMapper?.(mapperId)
    },
    registerEventBinding(params) {
      host.__tinyWorkletRegisterEventBinding?.(
        params.pageId,
        params.nodeId,
        params.eventName,
        stringify ? String(params.workletHash) : params.workletHash,
        params.asString,
        params.closureJson,
      )
    },
    unregisterEventBinding(params) {
      host.__tinyWorkletUnregisterEventBinding?.(
        params.pageId,
        params.nodeId,
        params.eventName,
      )
    },
  }
}

export function createNativeSkylineBackend(host: HostGlobal): SkylineNativeBackend | undefined {
  if (
    typeof host.__tinySkylineApplyOpsBinary !== 'function'
    && typeof host.__tinySkylineApplyOpsBinaryB64 !== 'function'
  ) {
    return undefined
  }
  return {
    ensurePage() {},
    destroyPage() {},
    clearStyleSheets(pageId) {
      host.__tinySkylineClearStyles?.(pageId)
    },
    appendSourceStylesheet(pageId, stylePath, content, scopeId = 0) {
      host.__tinySkylineAppendStyle?.(pageId, stylePath, content, scopeId)
    },
    applyOperationsBinary(pageId, tsnoBytes) {
      if (typeof host.__tinySkylineApplyOpsBinaryB64 === 'function') {
        host.__tinySkylineApplyOpsBinaryB64(pageId, bytesToBase64(tsnoBytes))
      } else {
        host.__tinySkylineApplyOpsBinary?.(pageId, tsnoBytes)
      }
    },
    flush(pageId) {
      host.__tinySkylineFlush?.(pageId)
    },
  }
}
