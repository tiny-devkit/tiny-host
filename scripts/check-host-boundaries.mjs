#!/usr/bin/env node
/**
 * Enforce realm isolation and composition boundaries inside `tiny-host`:
 * 1. `service/` in both `host-kit` and `host-native` must never import WebView/DOM
 *    renderers or `@tiny-devkit/components-web`.
 * 2. `webview/` in both `host-kit` and `host-native` must never import service-only
 *    `@tiny-devkit/api` or `@tiny-devkit/components-skyline`.
 * 3. `host-native` composes WebView built-in components through `@tiny-devkit/host-kit/webview`,
 *    not by directly importing `@tiny-devkit/components-web`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const toPosix = (p) => p.split(path.sep).join('/')

function collectSourceFiles(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full))
    } else if (entry.isFile() && /\.(?:[cm]?[jt]s|tsx|jsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full)
    }
  }
  return out
}

function readSpecifiers(source) {
  const specs = []
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specs.push(match[1])
  }
  return specs
}

const violations = []

for (const pkg of ['packages/host-kit', 'packages/host-native']) {
  for (const file of collectSourceFiles(path.join(rootDir, pkg, 'src/service'))) {
    const relFile = toPosix(path.relative(rootDir, file))
    const source = fs.readFileSync(file, 'utf8')
    for (const specifier of readSpecifiers(source)) {
      if (
        specifier === '@tiny-devkit/renderer-webview'
        || specifier.startsWith('@tiny-devkit/renderer-webview/')
        || specifier === '@tiny-devkit/components-web'
        || specifier.startsWith('@tiny-devkit/components-web/')
        || specifier === '@tiny-devkit/host-kit/webview'
        || specifier.includes('/webview')
        || specifier.endsWith('webview')
      ) {
        violations.push(`${relFile}: service realm must not import WebView/DOM module "${specifier}"`)
      }
    }
  }

  for (const file of collectSourceFiles(path.join(rootDir, pkg, 'src/webview'))) {
    const relFile = toPosix(path.relative(rootDir, file))
    const source = fs.readFileSync(file, 'utf8')
    for (const specifier of readSpecifiers(source)) {
      if (
        specifier === '@tiny-devkit/api'
        || specifier.startsWith('@tiny-devkit/api/')
        || specifier === '@tiny-devkit/components-skyline'
        || specifier.startsWith('@tiny-devkit/components-skyline/')
        || specifier === '@tiny-devkit/host-kit/service'
        || specifier.includes('/service')
        || specifier.endsWith('service')
      ) {
        violations.push(`${relFile}: webview realm must not import service-only module "${specifier}"`)
      }
    }
  }
}

for (const file of collectSourceFiles(path.join(rootDir, 'packages/host-native/src'))) {
  const relFile = toPosix(path.relative(rootDir, file))
  const source = fs.readFileSync(file, 'utf8')
  for (const specifier of readSpecifiers(source)) {
    if (
      specifier === '@tiny-devkit/components-web'
      || specifier.startsWith('@tiny-devkit/components-web/')
    ) {
      violations.push(
        `${relFile}: host-native should compose Web built-ins via @tiny-devkit/host-kit/webview, not import "${specifier}" directly`,
      )
    }
  }
}

if (violations.length > 0) {
  console.error('Host boundary check failed:')
  for (const violation of violations) console.error(`  ${violation}`)
  process.exit(1)
}

console.log('Host boundaries OK (host-kit & host-native service/webview realm isolation verified).')
