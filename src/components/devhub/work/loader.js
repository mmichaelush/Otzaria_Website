/**
 * טעינה הדרגתית של GET /api/developers/work — טהור (בלי React), נבדק ב-loader.test.js.
 *
 * - כל "שרשרת" טוענת רצף עמודים לפי סמן (next) עד שאין עוד (hasMore). רשימת מאגרים מפורשת וארוכה מפוצלת לנתחים
 *   (CHUNK_SIZE) שנטענים במקביל, כשסך הבקשות הפעילות מוגבל (MAX_CONCURRENT_REQUESTS) — כך המסך מתמלא מהר בלי להציף את השרת.
 * - איחוד לפי nodeId (ואם חסר — key): המשכים עלולים להכיל כפילויות; הפריט המאוחר מחליף.
 * - start() חדש מבטל את הקודם (AbortController) — תשובה של בקשה שבוטלה לא מגיעה לממשק.
 * - אין "שלמות מדומה": כל סיבת partial מהשרת נשמרת; שרשרת שנכשלה / נעצרה בתקרה מוסיפה סיבה משלה.
 *   more_available (יש עוד לטעון) נשארת רק כל עוד הטעינה נמשכת.
 */
import { INFO_REASON_CODES, CLIENT_REASON_TEXT } from './messages.js'

export const WORK_API = '/api/developers/work'
export const MINE_API = '/api/developers/work/mine'
export const CHUNK_SIZE = 10
export const MAX_CONCURRENT_REQUESTS = 2
export const MAX_PAGES_PER_CHAIN = 80

/** @returns {string} כתובת הבקשה; repos נשלח תמיד (גם עם cursor — השרת מאמת את הסמן מול רשימת המאגרים) */
export function buildWorkUrl({ kind, state, repos = [], cursor = null, refresh = false }) {
  const sp = new URLSearchParams()
  sp.set('kind', kind)
  sp.set('state', state)
  if (repos.length) sp.set('repos', repos.join(','))
  if (cursor) sp.set('cursor', cursor)
  else if (refresh) sp.set('refresh', '1')
  return `${WORK_API}?${sp.toString()}`
}

/** "שלי" / "משימות פנויות": בקשה אחת (בלי סמן המשך), view=tasks|prs|repos|free */
export function buildMineUrl({ view, refresh = false }) {
  const sp = new URLSearchParams()
  sp.set('view', view)
  if (refresh) sp.set('refresh', '1')
  return `${MINE_API}?${sp.toString()}`
}

/** רשימה ריקה ("הפעילים") או '*' — בקשה אחת; רשימה מפורשת — נתחים */
export function splitRepos(repos, size = CHUNK_SIZE) {
  const list = Array.isArray(repos) ? repos : []
  if (!list.length || list.includes('*') || list.length <= size) return [list]
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export function createLimiter(max) {
  let active = 0
  const queue = []
  const pump = () => {
    while (active < max && queue.length) {
      const { fn, resolve, reject } = queue.shift()
      active += 1
      fn().then(resolve, reject).finally(() => { active -= 1; pump() })
    }
  }
  return { run: (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); pump() }) }
}

const isAbort = (e) => e?.name === 'AbortError'
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

async function fetchPage(fetchImpl, url, signal) {
  let res
  try {
    res = await fetchImpl(url, { signal, headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
  } catch (e) {
    if (isAbort(e) || signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    return { ok: false, error: { status: 0, offline: isOffline(), code: 'network', message: '' }, body: null }
  }
  let body = null
  try { body = await res.json() } catch { body = null }
  if (!res.ok) {
    const retryAfter = Number(res.headers?.get?.('retry-after'))
    return {
      ok: false,
      error: { status: res.status, code: body?.error || '', message: typeof body?.message === 'string' ? body.message : '', retryAfterSec: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null },
      body,
    }
  }
  if (!body || !Array.isArray(body.items)) return { ok: false, error: { status: 500, code: 'bad_response', message: '' }, body: null }
  return { ok: true, body }
}

/** איחוד רשימות סיבות: לפי code, עם איחוד רשימות repos */
export function mergeReasons(lists) {
  const byCode = new Map()
  for (const list of lists) {
    for (const r of list || []) {
      if (!r?.code) continue
      const prev = byCode.get(r.code)
      if (!prev) { byCode.set(r.code, { ...r, ...(r.repos ? { repos: [...r.repos] } : {}) }); continue }
      if (r.repos) prev.repos = [...new Set([...(prev.repos || []), ...r.repos])]
    }
  }
  return [...byCode.values()]
}

const emptyChain = () => ({ extra: null, total: 0, done: false, failed: null, reasons: [], repos: [], fetchedAt: null, stale: false, capped: false })

/** @returns {object} snapshot לממשק (ראו כותרת הקובץ) */
export function buildSnapshot({ kind, state, items, chains, pending, aborted = false }) {
  const list = Array.from(items.values())
  const failed = chains.filter((c) => c.failed)
  let reasons = mergeReasons(chains.map((c) => c.reasons))
  if (!pending) reasons = reasons.filter((r) => r.code !== 'more_available')
  if (failed.length) {
    const failedRepos = failed.flatMap((c) => c.repos.filter((r) => !r.ok).map((r) => r.repo))
    reasons.push({ code: 'chain_failed', he: CLIENT_REASON_TEXT.chain_failed, ...(failedRepos.length ? { repos: failedRepos } : {}) })
  }
  if (chains.some((c) => c.capped)) reasons.push({ code: 'client_page_cap', he: CLIENT_REASON_TEXT.client_page_cap })
  const allFailed = !pending && failed.length === chains.length
  const fetchedAt = chains.map((c) => c.fetchedAt).filter(Boolean).sort()[0] || null
  return {
    kind,
    state,
    phase: aborted ? 'aborted' : pending ? 'loading' : allFailed && !list.length ? 'error' : 'done',
    items: list,
    count: list.length,
    total: chains.reduce((n, c) => n + (c.total || 0), 0),
    reasons,
    partial: reasons.some((r) => !INFO_REASON_CODES.includes(r.code)),
    stale: chains.some((c) => c.stale),
    fetchedAt,
    repos: chains.flatMap((c) => c.repos),
    pending,
    error: allFailed && !list.length ? failed[0].failed : null,
    extra: chains[0]?.extra || null,
    needsIdentity: Boolean(chains[0]?.extra?.needsIdentity),
    message: chains[0]?.extra?.message || null,
    firstError: failed[0]?.failed || null,
    failedChains: failed.length,
  }
}

/**
 * @param {{ fetchImpl?: typeof fetch, onUpdate: (snapshot: object) => void, chunkSize?: number, concurrency?: number, maxPages?: number }} opts
 */
export function createWorkLoader({ fetchImpl = (...a) => fetch(...a), onUpdate, chunkSize = CHUNK_SIZE, concurrency = MAX_CONCURRENT_REQUESTS, maxPages = MAX_PAGES_PER_CHAIN }) {
  let controller = null
  let runId = 0

  function abort() {
    controller?.abort()
    controller = null
    runId += 1
  }

  /** @returns {Promise<object|null>} הסנאפשוט הסופי (או null אם הריצה בוטלה) */
  function start({ kind, state, repos = [], refresh = false, source = 'work', view = null }) {
    controller?.abort()
    const ctl = new AbortController()
    controller = ctl
    runId += 1
    const id = runId
    const live = () => !ctl.signal.aborted && id === runId
    const personal = source !== 'work'
    const chunks = personal ? [[]] : splitRepos(repos, chunkSize)
    const chains = chunks.map(() => emptyChain())
    const items = new Map()
    const limiter = createLimiter(concurrency)
    let pendingChains = chunks.length
    const emit = () => { if (live()) onUpdate(buildSnapshot({ kind, state, items, chains, pending: pendingChains > 0 })) }

    const absorb = (chain, body) => {
      if (!body) return
      for (const it of body.items || []) items.set(it.nodeId || it.key, it)
      if (Number.isFinite(body.total)) chain.total = body.total
      if (Array.isArray(body.reasons)) chain.reasons = body.reasons
      if (Array.isArray(body.repos)) chain.repos = body.repos
      if (typeof body.fetchedAt === 'string' && (!chain.fetchedAt || body.fetchedAt < chain.fetchedAt)) chain.fetchedAt = body.fetchedAt
      if (body.stale) chain.stale = true
      if (personal) {
        // שדות ה-envelope של "שלי" / פנויות (views, myRepos, groups, me, needsIdentity ...) — לממשק, בלי הפריטים
        const { items: _items, ...rest } = body
        chain.extra = rest
      }
    }

    async function runChain(index) {
      const chain = chains[index]
      let cursor = null
      try {
        for (let page = 0; page < maxPages; page += 1) {
          const url = personal ? buildMineUrl({ view, refresh }) : buildWorkUrl({ kind, state, repos: chunks[index], cursor, refresh: refresh && page === 0 })
          const r = await limiter.run(() => fetchPage(fetchImpl, url, ctl.signal))
          if (!live()) return
          if (!r.ok) { chain.failed = r.error; absorb(chain, r.body); break }
          absorb(chain, r.body)
          if (!r.body.hasMore || !r.body.next) { chain.done = true; break }
          cursor = r.body.next
          if (page === maxPages - 1) chain.capped = true
          else emit()
        }
      } catch (e) {
        if (isAbort(e)) return
        chain.failed = { status: 0, code: 'client_error', message: '' }
      }
      pendingChains -= 1
      emit()
    }

    return Promise.all(chunks.map((_, i) => runChain(i))).then(() => (live() ? buildSnapshot({ kind, state, items, chains, pending: false }) : null))
  }

  return { start, abort }
}
