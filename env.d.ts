/// <reference types="vite/client" />

/** Build id set by vite.config.ts; matches /version.json of the same deploy */
declare const __APP_VERSION__: string
/** Short commit the build was made from (Cloudflare's, or local git); 'dev' when unknown */
declare const __APP_COMMIT__: string
/** App version from app-version.json, e.g. 2026.1215.0001 (year.monthday.push of that day) */
declare const __APP_NUMBER__: string
