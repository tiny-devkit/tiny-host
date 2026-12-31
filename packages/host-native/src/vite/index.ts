import path from 'node:path'

export type NativeHostViteOptions = {
  /** Absolute path to the client host package root (e.g. `tiny-ios/host`). */
  packageRoot: string
  /** Global IIFE variable name for the service bundle (e.g. 'TinyIOSService'). */
  serviceLibName: string
  /** Build target for the WebView bundle (e.g. 'safari16', 'chrome62'). */
  webTarget: string
  /** Build target for the service bundle (defaults to 'es2019'). */
  serviceTarget?: string
  /** Minification mode for Vite builds (defaults to false). */
  minify?: boolean | 'esbuild' | 'terser'
}

const WORKSPACE_CJS_INCLUDE = [
  /node_modules/,
  /packages[\\/]runtime/,
  /packages[\\/]api/,
  /packages[\\/]host-kit/,
  /packages[\\/]host-native/,
  /host-kit/,
  /host-native/,
  /renderers[\\/]webview/,
  /components[\\/]skyline/,
]

/**
 * Shared Vite configuration factory for native mobile host packages
 * (`@tiny-devkit/host-ios`, `@tiny-devkit/host-android`, etc.).
 *
 * Centralizing the workspace CJS include rules and dual-mode (`service` / `web`)
 * bundle layout here prevents client repositories from hardcoding `tiny`'s
 * internal directory structure.
 */
export function createNativeHostViteConfig(options: NativeHostViteOptions) {
  const {
    packageRoot,
    serviceLibName,
    webTarget,
    serviceTarget = 'es2019',
    minify = false,
  } = options

  return ({ mode }: { mode: string }) => {
    if (mode === 'service') {
      return {
        publicDir: false as const,
        resolve: { dedupe: ['@tiny-devkit/runtime'] },
        build: {
          lib: {
            entry: path.join(packageRoot, 'src/service/entry.ts'),
            formats: ['iife'] as ['iife'],
            name: serviceLibName,
            fileName: () => 'service-engine.js',
          },
          outDir: path.join(packageRoot, 'dist/service'),
          emptyOutDir: true,
          target: serviceTarget,
          commonjsOptions: {
            include: WORKSPACE_CJS_INCLUDE,
          },
          minify,
          sourcemap: false,
          rollupOptions: {
            output: {
              inlineDynamicImports: true,
            },
          },
        },
      }
    }

    return {
      root: path.join(packageRoot, 'src/web'),
      base: './',
      publicDir: false as const,
      resolve: { dedupe: ['@tiny-devkit/runtime'] },
      build: {
        outDir: path.join(packageRoot, 'dist/web'),
        emptyOutDir: true,
        target: webTarget,
        commonjsOptions: {
          include: WORKSPACE_CJS_INCLUDE,
        },
        minify,
        sourcemap: false,
        rollupOptions: {
          input: {
            render: path.join(packageRoot, 'src/web/render.html'),
          },
        },
      },
    }
  }
}
