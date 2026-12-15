/** "2026.1215.0001 (04/12/2026 10:55 · 7f12790)": version, build time (VN) and commit, shown in Cá nhân to tell which deploy is running */
export function appVersionLabel(number = __APP_NUMBER__, buildId = __APP_VERSION__, commit = __APP_COMMIT__): string {
  const d = new Date(buildId)
  if (Number.isNaN(d.getTime())) return `${number} (${commit})`
  const vn = new Date(d.getTime() + 7 * 3600_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${number} (${p(vn.getUTCDate())}/${p(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()} ${p(vn.getUTCHours())}:${p(vn.getUTCMinutes())} · ${commit})`
}
