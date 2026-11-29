/**
 * ניתוח ואימות פרמטרי GET /api/developers/work — טהור.
 *   kind=issues|prs   (ברירת מחדל issues)
 *   repos=a,b,c       (גם חוזר: repos=a&repos=b) — שמות מאגר, או * לכל הנגישים; ריק = המאגרים הפעילים
 *   state=open|closed|all  (ברירת מחדל open)
 *   cursor=...        סמן המשך מתשובה קודמת
 *   refresh=1         רענון ידני (מוגבל קצב בשרת)
 * שגיאה: {ok:false, status:400, error, message} — message בעברית.
 */
import { KINDS } from './filters.js'
import { MAX_FETCH_REPOS } from './repoPicker.js'

export const REPO_PARAM_RE = /^[A-Za-z0-9._-]{1,100}$/
const MAX_CURSOR_PARAM = 16 * 1024
const STATES = ['open', 'closed', 'all']

const bad = (error, message) => ({ ok: false, status: 400, error, message })

/** @param {URLSearchParams} sp */
export function parseWorkQuery(sp) {
  const kind = sp.get('kind') ?? 'issues'
  if (!KINDS.includes(kind)) return bad('bad_kind', 'סוג הרשימה חייב להיות issues או prs.')
  const state = sp.get('state') ?? 'open'
  if (!STATES.includes(state)) return bad('bad_state', 'המצב חייב להיות open, closed או all.')
  const repos = []
  for (const raw of sp.getAll('repos')) {
    for (const r of raw.split(',')) {
      const name = r.trim()
      if (!name) continue
      if (name !== '*' && !REPO_PARAM_RE.test(name)) return bad('bad_repos', 'שם מאגר אינו תקין.')
      if (!repos.includes(name)) repos.push(name)
    }
  }
  if (repos.length > MAX_FETCH_REPOS + 50) return bad('too_many_repos', `אפשר לבקש עד ${MAX_FETCH_REPOS} מאגרים בבת אחת.`)
  const cursor = sp.get('cursor')
  if (cursor != null && (cursor.length === 0 || cursor.length > MAX_CURSOR_PARAM)) return bad('bad_cursor', 'סמן ההמשך אינו תקין. טענו את הרשימה מחדש.')
  return { ok: true, value: { kind, state, repos, cursor: cursor || null, refresh: sp.get('refresh') === '1' } }
}
