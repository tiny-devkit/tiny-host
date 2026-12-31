/**
 * Minimal ambient timer/clock globals for headless JS engines (JSCore / V8).
 * Keeping `tsconfig.service.json` free of the `DOM` lib guarantees `src/service/*`
 * can never accidentally depend on browser globals.
 */
declare const performance: {
  now(): number
  timeOrigin?: number
} | undefined
