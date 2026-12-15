import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// A fresh id per build: baked into the bundle and published as /version.json,
// so an open app can tell a newer deploy exists without anyone bumping numbers by hand.
const BUILD_ID = new Date().toISOString()
// The app version people see (2026.1215.0001), raised by one on every push to GitHub (scripts/bump-version.mjs)
const APP_NUMBER: string = JSON.parse(readFileSync(new URL('./app-version.json', import.meta.url), 'utf8')).version
// The deployed commit, shown with the build time in Cá nhân so anyone can tell which version they run.
// Cloudflare sets it for Workers / Pages builds; locally it comes from git ('dev' without either).
const COMMIT = (process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || (() => { try { return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString() } catch { return '' } })()).trim().slice(0, 7) || 'dev'
const versionFile = (): Plugin => ({
  name: 'app-version-file',
  apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: BUILD_ID, number: APP_NUMBER }) }) },
})

export default defineConfig({
  plugins: [vue(), versionFile()],
  define: { __APP_VERSION__: JSON.stringify(BUILD_ID), __APP_COMMIT__: JSON.stringify(COMMIT), __APP_NUMBER__: JSON.stringify(APP_NUMBER) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // host: true listens on IPv4 + IPv6; default binds only [::1] on Windows, so "localhost"
  // resolving to 127.0.0.1 gets ERR_CONNECTION_REFUSED and lazy routes fail to load.
  server: { port: 5180, host: true },
  preview: { port: 5180 },
})
