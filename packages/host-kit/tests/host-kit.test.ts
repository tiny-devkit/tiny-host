import { describe, expect, test, vi } from 'vitest'
import * as glassEasel from '@tiny-devkit/runtime/glass-easel'
import type { Transport, TransportFrame } from '@tiny-devkit/bridge'
import { bootHostService, defaultHostNowUs } from '../src/service'
import { bootHostWebView, createWebViewRenderEntry, createWebViewRenderTree } from '../src/webview'

function createMemoryTransportPair(): {
  left: Transport
  right: Transport
  sentByLeft: TransportFrame[]
  sentByRight: TransportFrame[]
} {
  let leftListener: ((frame: TransportFrame) => void) | undefined
  let rightListener: ((frame: TransportFrame) => void) | undefined
  const sentByLeft: TransportFrame[] = []
  const sentByRight: TransportFrame[] = []

  const left: Transport = {
    send(frame) {
      sentByLeft.push(frame)
      rightListener?.(frame)
    },
    close() {
      leftListener = undefined
    },
    onFrame(listener) {
      leftListener = listener
      return () => {
        if (leftListener === listener) leftListener = undefined
      }
    },
    sendSync() {
      throw new Error('no sync channel')
    },
  }

  const right: Transport = {
    send(frame) {
      sentByRight.push(frame)
      leftListener?.(frame)
    },
    close() {
      rightListener = undefined
    },
    onFrame(listener) {
      rightListener = listener
      return () => {
        if (rightListener === listener) rightListener = undefined
      }
    },
    sendSync() {
      throw new Error('no sync channel')
    },
  }

  return { left, right, sentByLeft, sentByRight }
}

describe('@tiny-devkit/host-kit', () => {
  test('defaultHostNowUs returns a positive microsecond timestamp', () => {
    const now = defaultHostNowUs()
    expect(Number.isFinite(now)).toBe(true)
    expect(now).toBeGreaterThan(0)
  })

  test('createWebViewRenderTree composes @tiny-devkit/components-web built-ins by default', () => {
    const tree = createWebViewRenderTree({ backend: new glassEasel.EmptyBackendContext() })
    tree.mount({
      type: 'element',
      id: 'root',
      tag: 'view',
      children: [
        {
          type: 'element',
          id: 'group',
          tag: 'checkbox-group',
          children: [
            { type: 'element', id: 'item', tag: 'checkbox', props: { value: 'a', checked: true } },
          ],
        },
      ],
    })
    const group = tree.getNode('group') as unknown as { data: { value: string[] } }
    expect(group.data.value).toEqual(['a'])
  })

  test('createWebViewRenderEntry installs built-in UA styles on prepare()', () => {
    const appended: Array<{ textContent: string }> = []
    const fakeDoc = {
      createElement: () => ({ textContent: '' }),
      head: { appendChild: (el: { textContent: string }) => appended.push(el) },
      getElementById: () => null,
      body: null,
    } as unknown as Document
    const entry = createWebViewRenderEntry({ document: fakeDoc })
    entry.prepare()
    expect(appended).toHaveLength(1)
    expect(appended[0]?.textContent.length).toBeGreaterThan(100)
  })

  test('bootHostWebView connects render transport and runs lifecycle hooks', () => {
    const prevWindow = (globalThis as { window?: unknown }).window
    const prevDocument = (globalThis as { document?: unknown }).document
    const listeners = new Map<string, Set<unknown>>()
    const fakeTarget = {
      addEventListener: (name: string, fn: unknown) => {
        let set = listeners.get(name)
        if (!set) { set = new Set(); listeners.set(name, set) }
        set.add(fn)
      },
      removeEventListener: (name: string, fn: unknown) => {
        listeners.get(name)?.delete(fn)
      },
      scrollY: 0,
      innerHeight: 800,
    }
    ;(globalThis as { window?: unknown }).window = fakeTarget
    ;(globalThis as { document?: unknown }).document = {
      ...fakeTarget,
      documentElement: { scrollHeight: 1600, scrollTop: 0, clientHeight: 800 },
      body: { scrollHeight: 1600, scrollTop: 0 },
    }
    try {
      const { left } = createMemoryTransportPair()
      const onConnectionReady = vi.fn()
      const renderer = createWebViewRenderTree({ backend: new glassEasel.EmptyBackendContext() })
      const session = bootHostWebView({
        transport: left,
        renderer,
        pageId: 'page-1',
        onConnectionReady,
      })
      expect(onConnectionReady).toHaveBeenCalledTimes(1)
      expect(session.connection).toBeDefined()
      expect(session.runtime).toBeDefined()
      session.dispose()
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = prevWindow
      if (prevDocument === undefined) delete (globalThis as { document?: unknown }).document
      else (globalThis as { document?: unknown }).document = prevDocument
    }
  })

  test('bootHostService connects service transport, builds ApiContext, and invokes hooks', () => {
    const { left } = createMemoryTransportPair()
    const onConnectionReady = vi.fn()
    const onBeforeBoot = vi.fn()
    const session = bootHostService({
      transport: left,
      manifest: {
        schemaVersion: 1,
        appId: 'test-app',
        pages: [{ path: 'pages/index/index', style: {} }],
        components: [],
        styles: [],
        entries: { service: 'service.js', templates: 'templates.js' },
        runtimeCompatibility: {
          api: { global: 'wx', aliases: [] },
          template: { directivePrefix: 'wx', extension: '.wxml', scriptExtension: '.wxs' },
        },
      } as never,
      initialPath: 'pages/index/index',
      resolveAssetUrl: (asset) => `https://assets.local/${asset}`,
      loadTemplates: () => ({}),
      loadArtifacts: async () => {},
      onConnectionReady,
      onBeforeBoot,
    })
    expect(onConnectionReady).toHaveBeenCalledTimes(1)
    expect(onBeforeBoot).toHaveBeenCalledWith(expect.objectContaining({
      initialPath: 'pages/index/index',
    }))
    expect(session.apiContext.apiName).toBe('wx')
    expect(session.events).toBeDefined()
  })
})
