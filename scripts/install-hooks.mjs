// Points git at the repo's own hooks (.githooks) so every clone bumps the app version on push.
// Runs on npm install ("prepare"); silently does nothing where there is no git (e.g. a build server).
import { execSync } from 'node:child_process'

try { execSync('git config core.hooksPath .githooks', { stdio: 'ignore' }) } catch { /* no git here */ }
