// טעינה הדרגתית: איחוד לפי nodeId, מעקב partial, ביטול בקשות ישנות, תקרת מקביליות ושגיאות (429 / 502 / רשת).
import { describe, expect, test, vi } from 'vitest'
import { CHUNK_SIZE, MAX_CONCURRENT_REQUESTS, buildMineUrl, buildSnapshot, buildWorkUrl, createLimiter, createWorkLoader, mergeReasons, splitRepos } from './loader'

const item = (n, repo = 'otzaria', extra = {}) => ({ nodeId: `I_${repo}_${n}`, key: `${repo}#${n}`, repo, number: n, ...extra })
const ok = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body })
const env = (o = {}) => ({ items: [], total: 0, count: 0, partial: false, reasons: [], fetchedAt: '2026-11-29T10:00:00.000Z', stale: false, hasMore: false, next: null, repos: [], ...o })

/** fetch מזויף: מגיב לפי רשימת תגובות בסדר הקריאות (או פונקציה) */
const fakeFetch = (responder) => vi.fn(async (url, init) => {
  if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  return responder(new URL(url, 'http://x'), init)
})

const run = async (loaderOpts, params) => {
  const updates = []
  const loader = createWorkLoader({ ...loaderOpts, onUpdate: (s) => updates.push(s) })
  const final = await loader.start(params)
  return { final, updates, loader }
}

describe('buildWorkUrl / splitRepos', () => {
  test('בונה כתובת עם repos תמיד, cursor בהמשך, refresh רק בבקשה ראשונה', () => {
    expect(buildWorkUrl({ kind: 'issues', state: 'open', repos: ['a', 'b'], refresh: true })).toBe('/api/developers/work?kind=issues&state=open&repos=a%2Cb&refresh=1')
    expect(buildWorkUrl({ kind: 'prs', state: 'all', repos: ['a'], cursor: 'c1', refresh: true })).toBe('/api/developers/work?kind=prs&state=all&repos=a&cursor=c1')
    expect(buildWorkUrl({ kind: 'issues', state: 'open', repos: [] })).toBe('/api/developers/work?kind=issues&state=open')
  })
  test('רשימה קצרה / ריקה / כוכבית — נתח אחד; ארוכה — נתחים', () => {
    expect(splitRepos([])).toEqual([[]])
    expect(splitRepos(['*'])).toEqual([['*']])
    const many = Array.from({ length: 25 }, (_, i) => `r${i}`)
    const chunks = splitRepos(many)
    expect(chunks.map((c) => c.length)).toEqual([CHUNK_SIZE, CHUNK_SIZE, 5])
    expect(chunks.flat()).toEqual(many)
  })
})

describe('createLimiter', () => {
  test('לא מריץ יותר מ-max במקביל', async () => {
    const limiter = createLimiter(2)
    let active = 0
    let peak = 0
    const task = () => limiter.run(async () => { active += 1; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active -= 1 })
    await Promise.all(Array.from({ length: 7 }, task))
    expect(peak).toBe(2)
  })
})

describe('טעינה הדרגתית', () => {
  test('עמודים לפי סמן, איחוד כפילויות לפי nodeId, more_available נעלם בסוף', async () => {
    const calls = []
    const f = fakeFetch((url) => {
      calls.push(url.search)
      if (!url.searchParams.get('cursor')) {
        return ok(env({ items: [item(1), item(2)], total: 3, hasMore: true, next: 'cur1', reasons: [{ code: 'more_available', he: 'עוד' }], repos: [{ repo: 'otzaria', ok: true, count: 2, total: 3, truncated: false }] }))
      }
      // המשך: פריט 2 חוזר עם כותרת מעודכנת + פריט 3
      return ok(env({ items: [item(2, 'otzaria', { title: 'חדש' }), item(3)], total: 3 }))
    })
    const { final, updates } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: ['otzaria'] })
    expect(calls).toEqual(['?kind=issues&state=open&repos=otzaria', '?kind=issues&state=open&repos=otzaria&cursor=cur1'])
    expect(updates[0].phase).toBe('loading')
    expect(updates[0].count).toBe(2)
    expect(updates[0].reasons.map((r) => r.code)).toEqual(['more_available'])
    expect(updates[0].partial).toBe(false) // רק "יש עוד" — עדיין טוען, לא חוסר
    expect(final.phase).toBe('done')
    expect(final.count).toBe(3)
    expect(final.items.find((i) => i.number === 2).title).toBe('חדש')
    expect(final.reasons).toEqual([])
    expect(final.total).toBe(3)
    expect(final.fetchedAt).toBe('2026-11-29T10:00:00.000Z')
  })

  test('refresh=1 רק בבקשה הראשונה של כל שרשרת', async () => {
    const calls = []
    const f = fakeFetch((url) => {
      calls.push(url.search)
      return url.searchParams.get('cursor') ? ok(env({ items: [item(2)] })) : ok(env({ items: [item(1)], hasMore: true, next: 'c' }))
    })
    await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: ['otzaria'], refresh: true })
    expect(calls[0]).toContain('refresh=1')
    expect(calls[1]).not.toContain('refresh')
  })

  test('סיבת partial מהשרת נשמרת ומסמנת partial; סיבות מידע — לא', async () => {
    const f = fakeFetch(() => ok(env({ items: [item(1)], partial: true, reasons: [{ code: 'repo_cap', he: 'תקרה', repos: ['otzaria'] }, { code: 'refresh_throttled', he: 'הוגבל' }] })))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: ['otzaria'] })
    expect(final.partial).toBe(true)
    expect(final.reasons.map((r) => r.code)).toEqual(['repo_cap', 'refresh_throttled'])
    const onlyInfo = buildSnapshot({ kind: 'issues', state: 'open', items: new Map(), pending: false, chains: [{ total: 0, done: true, failed: null, reasons: [{ code: 'refresh_throttled', he: 'x' }], repos: [], fetchedAt: null, stale: false, capped: false }] })
    expect(onlyInfo.partial).toBe(false)
  })

  test('נתחים: רשימה ארוכה נטענת בשרשראות מקבילות, בתקרת מקביליות', async () => {
    let active = 0
    let peak = 0
    const f = fakeFetch(async (url) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 5))
      active -= 1
      const repos = url.searchParams.get('repos').split(',')
      return ok(env({ items: repos.map((r) => item(1, r)), total: repos.length, repos: repos.map((r) => ({ repo: r, ok: true, count: 1, total: 1, truncated: false })) }))
    })
    const many = Array.from({ length: 35 }, (_, i) => `repo${i}`)
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: many })
    expect(f).toHaveBeenCalledTimes(4)
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT_REQUESTS)
    expect(final.count).toBe(35)
    expect(final.total).toBe(35)
    expect(final.repos).toHaveLength(35)
  })

  test('אותו loader: start שני מבטל את הראשון והאות AbortSignal נשלח', async () => {
    const signals = []
    const f = fakeFetch(async (url, init) => { signals.push(init.signal); await new Promise((r) => setTimeout(r, 10)); return ok(env({ items: [item(1)] })) })
    const updates = []
    const loader = createWorkLoader({ fetchImpl: f, onUpdate: (s) => updates.push(s) })
    const p1 = loader.start({ kind: 'issues', state: 'open', repos: ['a'] })
    const p2 = loader.start({ kind: 'prs', state: 'open', repos: ['a'] })
    expect(signals[0].aborted).toBe(true)
    expect(await p1).toBeNull()
    expect((await p2).kind).toBe('prs')
    expect(updates.every((u) => u.kind === 'prs')).toBe(true)
  })

  test('כל המאגרים נכשלו ב-429: phase=error עם הסטטוס, הודעת השרת ו-Retry-After', async () => {
    const f = fakeFetch(() => ok(env({ error: 'rate_limited', message: 'מגבלת קצב', reasons: [{ code: 'rate_limit', he: 'מגבלה' }], repos: [{ repo: 'otzaria', ok: false, count: 0, total: 0, truncated: false, error: { kind: 'rate-limit' } }] }), 429, { 'retry-after': '120' }))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: ['otzaria'] })
    expect(final.phase).toBe('error')
    expect(final.error).toMatchObject({ status: 429, code: 'rate_limited', message: 'מגבלת קצב', retryAfterSec: 120 })
    expect(final.items).toEqual([])
  })

  test.each([[401, 'unauthorized'], [403, 'forbidden'], [404, 'not_found'], [502, 'github_unavailable'], [503, 'not_configured']])('סטטוס %i נשמר בשגיאה', async (status, code) => {
    const f = fakeFetch(() => ok({ error: code, message: 'הודעה' }, status))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: [] })
    expect(final.phase).toBe('error')
    expect(final.error.status).toBe(status)
    expect(final.error.code).toBe(code)
  })

  test('רשת נפלה: status 0; אופליין מסומן', async () => {
    const f = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    const spy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: [] })
    spy.mockRestore()
    expect(final.phase).toBe('error')
    expect(final.error).toMatchObject({ status: 0, offline: true })
  })

  test('שרשרת אחת נכשלה אחרי נתונים: הפריטים נשארים, partial עם chain_failed וקודי השגיאה', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `repo${i}`)
    const f = fakeFetch((url) => {
      const repos = url.searchParams.get('repos').split(',')
      if (repos.includes('repo11')) return ok({ error: 'github_unavailable', message: 'GitHub לא זמין' }, 502)
      return ok(env({ items: [item(1, repos[0])], total: 1 }))
    })
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: many })
    expect(final.phase).toBe('done')
    expect(final.count).toBe(1)
    expect(final.partial).toBe(true)
    expect(final.reasons.map((r) => r.code)).toContain('chain_failed')
    expect(final.firstError.status).toBe(502)
    expect(final.failedChains).toBe(1)
  })

  test('תקרת עמודים: נעצר עם client_page_cap ולא נראה כשלם', async () => {
    const f = fakeFetch(() => ok(env({ items: [item(Math.random() * 1e6 | 0)], hasMore: true, next: 'c', reasons: [{ code: 'more_available', he: 'עוד' }] })))
    const { final } = await run({ fetchImpl: f, maxPages: 3 }, { kind: 'issues', state: 'open', repos: ['a'] })
    expect(f).toHaveBeenCalledTimes(3)
    expect(final.reasons.map((r) => r.code)).toContain('client_page_cap')
    expect(final.partial).toBe(true)
  })

  test('גוף לא תקין (200 בלי items) הוא שגיאה, לא רשימה ריקה "שלמה"', async () => {
    const f = fakeFetch(() => ok({ hello: 'world' }))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: [] })
    expect(final.phase).toBe('error')
    expect(final.error.code).toBe('bad_response')
  })
})

describe('mergeReasons', () => {
  test('איחוד לפי code ואיחוד רשימות מאגרים', () => {
    expect(mergeReasons([[{ code: 'repo_failed', he: 'x', repos: ['a'] }], [{ code: 'repo_failed', he: 'x', repos: ['b', 'a'] }, { code: 'rate_limit', he: 'y' }]]))
      .toEqual([{ code: 'repo_failed', he: 'x', repos: ['a', 'b'] }, { code: 'rate_limit', he: 'y' }])
  })
})

describe('"שלי" ומשימות פנויות (/api/developers/work/mine)', () => {
  test('buildMineUrl', () => {
    expect(buildMineUrl({ view: 'tasks' })).toBe('/api/developers/work/mine?view=tasks')
    expect(buildMineUrl({ view: 'free', refresh: true })).toBe('/api/developers/work/mine?view=free&refresh=1')
  })

  test('בקשה אחת בלי repos / state / cursor; שדות ה-envelope האישיים נשמרים ב-extra', async () => {
    const views = [{ id: 'all', label: 'כל המשימות שלי', count: 1, filters: {} }]
    const f = fakeFetch(() => ok(env({ me: { login: 'dana', id: 5 }, items: [item(1, 'otzaria', { mine: { relations: ['assigned'], waitingOnMe: null } })], views, sources: [{ id: 'assigned-issues', ok: true }], total: 1 })))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', repos: ['ignored'], source: 'mine', view: 'tasks', refresh: true })
    expect(f).toHaveBeenCalledTimes(1)
    expect(f.mock.calls[0][0]).toBe('/api/developers/work/mine?view=tasks&refresh=1')
    expect(final.phase).toBe('done')
    expect(final.extra.views).toEqual(views)
    expect(final.extra.me.login).toBe('dana')
    expect(final.items[0].mine.relations).toEqual(['assigned'])
    expect(final.needsIdentity).toBe(false)
  })

  test('needsIdentity מהשרת: מסומן ועם ההודעה (לא שגיאה ולא רשימה ריקה "תקינה")', async () => {
    const f = fakeFetch(() => ok(env({ view: 'tasks', needsIdentity: true, message: 'קשרו חשבון GitHub' })))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', source: 'mine', view: 'tasks' })
    expect(final.needsIdentity).toBe(true)
    expect(final.message).toBe('קשרו חשבון GitHub')
    expect(final.phase).toBe('done')
  })

  test('משימות פנויות: groups / itemsByGroup / excluded עוברים ב-extra; סיבות partial מהשרת נשמרות', async () => {
    const f = fakeFetch(() => ok(env({ view: 'free', items: [item(1)], groups: [{ id: 'ready', label: 'מוכנות לפיתוח', hint: 'h', count: 1 }], itemsByGroup: { ready: ['otzaria#1'] }, excluded: { count: 2, byReason: [] }, partial: true, reasons: [{ code: 'search_cap', he: 'תקרת חיפוש' }] })))
    const { final } = await run({ fetchImpl: f }, { kind: 'issues', state: 'open', source: 'free', view: 'free' })
    expect(final.extra.groups[0].id).toBe('ready')
    expect(final.extra.excluded.count).toBe(2)
    expect(final.partial).toBe(true)
  })

  test.each([[401], [429], [502], [503]])('שגיאת %i של נתיב "שלי" מדווחת עם הסטטוס', async (status) => {
    const f = fakeFetch(() => ok({ error: 'x', message: 'הודעה' }, status))
    const { final } = await run({ fetchImpl: f }, { kind: 'prs', state: 'open', source: 'mine', view: 'prs' })
    expect(final.phase).toBe('error')
    expect(final.error.status).toBe(status)
  })
})
