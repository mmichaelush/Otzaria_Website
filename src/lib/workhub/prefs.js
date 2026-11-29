/**
 * העדפות ממשק של לוח העבודה למשתמש (מועדפים, קבוצות מאגרים שמורות, תצוגות שמורות, הסינון האחרון) — ולידציה טהורה.
 * אלה העדפות תצוגה בלבד, לא משימות: GitHub הוא מקור האמת לכל מה שקשור לעבודה.
 *
 * ולידציה קפדנית עם הודעות בעברית ותקרות גודל; שדות לא מוכרים נזרקים (לא נשמרים).
 */
import { MAX_URL_LENGTH, KINDS, parseFilters, serializeFilters, validateSavedView } from './filters.js'

export const PREFS_LIMITS = Object.freeze({
  favorites: 200,
  repoGroups: 30,
  repoGroupRepos: 200,
  groupName: 60,
  savedViews: 50,
  maxBytes: 64 * 1024,
})

const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/

export const emptyPrefs = () => ({ favorites: [], repoGroups: [], savedViews: [], lastFilter: null })

function repoList(input, max, label, errors) {
  if (input == null) return []
  if (!Array.isArray(input)) { errors.push(`${label} חייב להיות רשימה.`); return [] }
  if (input.length > max) { errors.push(`${label}: עד ${max} פריטים.`); return [] }
  const out = []
  const seen = new Set()
  for (const r of input) {
    if (typeof r !== 'string' || !REPO_RE.test(r)) { errors.push(`${label}: שם מאגר לא תקין.`); return [] }
    if (!seen.has(r.toLowerCase())) { seen.add(r.toLowerCase()); out.push(r) }
  }
  return out
}

/**
 * @param {unknown} input  { favorites?, repoGroups?, savedViews?, lastFilter? }
 * @returns {{ ok: true, value: ReturnType<typeof emptyPrefs> } | { ok: false, errors: string[] }}
 */
export function sanitizePrefs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['ההעדפות חייבות להיות אובייקט.'] }
  let bytes = 0
  try { bytes = JSON.stringify(input).length } catch { return { ok: false, errors: ['ההעדפות אינן תקינות.'] } }
  if (bytes > PREFS_LIMITS.maxBytes) return { ok: false, errors: ['ההעדפות גדולות מדי.'] }
  const errors = []
  const value = emptyPrefs()
  value.favorites = repoList(input.favorites, PREFS_LIMITS.favorites, 'מועדפים', errors)

  if (input.repoGroups != null) {
    if (!Array.isArray(input.repoGroups)) errors.push('קבוצות המאגרים חייבות להיות רשימה.')
    else if (input.repoGroups.length > PREFS_LIMITS.repoGroups) errors.push(`קבוצות מאגרים: עד ${PREFS_LIMITS.repoGroups}.`)
    else {
      const ids = new Set()
      input.repoGroups.forEach((g, i) => {
        const at = `קבוצה ${i + 1}`
        const name = typeof g?.name === 'string' ? g.name.trim() : ''
        if (!g || typeof g !== 'object') { errors.push(`${at}: לא תקינה.`); return }
        if (typeof g.id !== 'string' || !ID_RE.test(g.id) || ids.has(g.id)) errors.push(`${at}: מזהה לא תקין או כפול.`)
        if (!name || name.length > PREFS_LIMITS.groupName) errors.push(`${at}: השם חייב להיות בין 1 ל-${PREFS_LIMITS.groupName} תווים.`)
        const repos = repoList(g.repos, PREFS_LIMITS.repoGroupRepos, `${at}`, errors)
        ids.add(g.id)
        value.repoGroups.push({ id: g.id, name, repos })
      })
    }
  }

  if (input.savedViews != null) {
    if (!Array.isArray(input.savedViews)) errors.push('התצוגות השמורות חייבות להיות רשימה.')
    else if (input.savedViews.length > PREFS_LIMITS.savedViews) errors.push(`תצוגות שמורות: עד ${PREFS_LIMITS.savedViews}.`)
    else {
      const ids = new Set()
      input.savedViews.forEach((v, i) => {
        const r = validateSavedView(v)
        if (!r.ok) { errors.push(`תצוגה ${i + 1}: ${r.errors.join(' ')}`); return }
        if (ids.has(r.view.id)) { errors.push(`תצוגה ${i + 1}: מזהה כפול.`); return }
        ids.add(r.view.id)
        value.savedViews.push(r.view)
      })
    }
  }

  if (input.lastFilter != null) {
    const lf = input.lastFilter
    if (typeof lf !== 'object' || !KINDS.includes(lf.kind) || typeof lf.query !== 'string' || lf.query.length > MAX_URL_LENGTH) errors.push('הסינון האחרון אינו תקין.')
    else value.lastFilter = { kind: lf.kind, query: serializeFilters(parseFilters(lf.query)) }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value }
}
