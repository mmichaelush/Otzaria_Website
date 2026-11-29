/**
 * ניתוח ואימות פרמטרי GET /api/developers/work/mine — טהור.
 *   view=tasks|prs|repos|free   (חובה)
 *   repos=a,b                   רק ל-view=free: הגבלה למאגרים (שמות מאגר)
 *   refresh=1                   רענון ידני (מוגבל קצב בשרת)
 * שגיאה: {ok:false, status:400, error, message} — message בעברית.
 */
import { MINE_VIEW_IDS } from './mineFetch.js'
import { REPO_PARAM_RE } from './request.js'

export const MAX_MINE_REPOS = 50

const bad = (error, message) => ({ ok: false, status: 400, error, message })

/** @param {URLSearchParams} sp */
export function parseMineQuery(sp) {
  const view = sp.get('view')
  if (!MINE_VIEW_IDS.includes(view)) return bad('bad_view', `התצוגה חייבת להיות אחת מאלה: ${MINE_VIEW_IDS.join(', ')}.`)
  const repos = []
  for (const raw of sp.getAll('repos')) {
    for (const r of raw.split(',')) {
      const name = r.trim()
      if (!name) continue
      if (!REPO_PARAM_RE.test(name)) return bad('bad_repos', 'שם מאגר אינו תקין.')
      if (!repos.includes(name)) repos.push(name)
    }
  }
  if (repos.length > MAX_MINE_REPOS) return bad('too_many_repos', `אפשר לבקש עד ${MAX_MINE_REPOS} מאגרים.`)
  if (repos.length && view !== 'free') return bad('bad_repos', 'הגבלה למאגרים נתמכת רק במשימות פנויות.')
  return { ok: true, value: { view, repos, refresh: sp.get('refresh') === '1' } }
}
