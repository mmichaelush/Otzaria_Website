/**
 * פעולות טהורות על העדפות לוח העבודה (מועדפים, קבוצות מאגרים, תצוגות שמורות, הסינון האחרון) — מחזירות עותק חדש
 * או { error } בעברית. האימות המלא נעשה בשרת (sanitizePrefs); כאן רק מה שצריך כדי לא לשלוח בקשה שנדחית. נבדק ב-prefsOps.test.js.
 */
import { serializeFilters, validateSavedView, MAX_VIEW_NAME } from '@/lib/workhub/filters'
import { PREFS_LIMITS, emptyPrefs } from '@/lib/workhub/prefs'

/** מזהה בתבנית ^[A-Za-z0-9_-]{6,64}$ שהשרת דורש */
export function newId(prefix = 'v') {
  let rand = ''
  try {
    rand = globalThis.crypto?.randomUUID?.().replace(/-/g, '') || ''
  } catch { rand = '' }
  if (!rand) rand = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}${rand}`.slice(0, 40)
}

export const normalizePrefs = (p) => ({ ...emptyPrefs(), ...(p && typeof p === 'object' ? p : {}) })

const lc = (s) => String(s || '').toLowerCase()

/** @returns {{ prefs: object } | { error: string }} */
export function addSavedView(prefs, { name, kind, filters, viewerLogin = null, id = newId('v') }) {
  const clean = String(name || '').trim()
  if (!clean) return { error: 'צריך לתת שם לתצוגה.' }
  if (clean.length > MAX_VIEW_NAME) return { error: `השם ארוך מדי (עד ${MAX_VIEW_NAME} תווים).` }
  const p = normalizePrefs(prefs)
  if (p.savedViews.length >= PREFS_LIMITS.savedViews) return { error: `אפשר לשמור עד ${PREFS_LIMITS.savedViews} תצוגות.` }
  if (p.savedViews.some((v) => lc(v.name) === lc(clean))) return { error: 'כבר יש תצוגה שמורה בשם הזה.' }
  const checked = validateSavedView({ id, name: clean, kind, query: serializeFilters(filters, { viewerLogin }) })
  if (!checked.ok) return { error: checked.errors[0] }
  return { prefs: { ...p, savedViews: [...p.savedViews, checked.view] } }
}

export const removeSavedView = (prefs, id) => {
  const p = normalizePrefs(prefs)
  return { ...p, savedViews: p.savedViews.filter((v) => v.id !== id) }
}

export function toggleFavorite(prefs, repo) {
  const p = normalizePrefs(prefs)
  const has = p.favorites.some((r) => lc(r) === lc(repo))
  if (!has && p.favorites.length >= PREFS_LIMITS.favorites) return { error: `אפשר לסמן עד ${PREFS_LIMITS.favorites} מועדפים.` }
  return { prefs: { ...p, favorites: has ? p.favorites.filter((r) => lc(r) !== lc(repo)) : [...p.favorites, repo] } }
}

export function addRepoGroup(prefs, { name, repos, id = newId('g') }) {
  const clean = String(name || '').trim()
  const p = normalizePrefs(prefs)
  if (!clean) return { error: 'צריך לתת שם לקבוצה.' }
  if (clean.length > PREFS_LIMITS.groupName) return { error: `השם ארוך מדי (עד ${PREFS_LIMITS.groupName} תווים).` }
  if (!repos.length) return { error: 'הקבוצה ריקה: בחרו מאגרים לפני השמירה.' }
  if (repos.length > PREFS_LIMITS.repoGroupRepos) return { error: `בקבוצה אפשר עד ${PREFS_LIMITS.repoGroupRepos} מאגרים.` }
  if (p.repoGroups.length >= PREFS_LIMITS.repoGroups) return { error: `אפשר לשמור עד ${PREFS_LIMITS.repoGroups} קבוצות.` }
  if (p.repoGroups.some((g) => lc(g.name) === lc(clean))) return { error: 'כבר יש קבוצה בשם הזה.' }
  return { prefs: { ...p, repoGroups: [...p.repoGroups, { id, name: clean, repos: [...repos] }] } }
}

export const removeRepoGroup = (prefs, id) => {
  const p = normalizePrefs(prefs)
  return { ...p, repoGroups: p.repoGroups.filter((g) => g.id !== id) }
}

/** הסינון האחרון — לפתיחה הבאה בלי פרמטרים בכתובת */
export function withLastFilter(prefs, { kind, query }) {
  return { ...normalizePrefs(prefs), lastFilter: { kind, query } }
}

/** האם שתי העדפות שוות (בלי lastFilter) — כדי לדעת אם שינוי הוא רק "הסינון האחרון" */
export function sameExceptLastFilter(a, b) {
  const strip = (p) => JSON.stringify({ ...normalizePrefs(p), lastFilter: null })
  return strip(a) === strip(b)
}
