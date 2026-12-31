/**
 * Minimal ambient globals installed by `installNativeHostShims` in headless
 * native JS engines (JavaScriptCore / V8). Keeping `tsconfig.service.json`
 * free of the `DOM` lib ensures `src/service/*` can never accidentally
 * reference `window`, `document`, `HTMLElement`, etc.
 */
declare function setTimeout(callback: (...args: any[]) => void, delay?: number, ...args: any[]): number
declare function clearTimeout(id?: number): void
declare function requestAnimationFrame(callback: (timestamp: number) => void): number
declare function cancelAnimationFrame(handle: number): void
declare const performance: {
  now(): number
  timeOrigin?: number
} | undefined
