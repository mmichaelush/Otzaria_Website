// GET /api/developers/work/issue: שערים (מתג, session, טוקן, קצב), אימות פרמטרים, נראות זהה לרשימה (אין דליפה ממאגר פרטי),
// הקישור לדיווח המקורי לתפקיד בלבד, תגובות בעמודים, כותרות private/no-store ושגיאות בעברית.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const state = vi.hoisted(() => ({ session: { user: { id: 'u1' } }, ctx: null, ctxCalls: 0, hasRole: true, reportQueries: 0, reportDocs: [], claim: null }))
vi.mock('@/lib/devhub/serverContext', () => ({
  devhubSession: vi.fn(async () => state.session),
  devhubGithubContext: vi.fn(async () => { state.ctxCalls += 1; return state.ctx }),
  devhubDeveloperUser: vi.fn(async () => (state.hasRole ? { role: 'developer' } : null)),
}))
vi.mock('@/lib/db', () => ({
  default: async () => ({
    connection: { collection: () => ({ findOne: async () => state.claim, find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }) }) },
  }),
}))
vi.mock('@/models/AppReport', () => ({
  default: { find: () => { state.reportQueries += 1; return { select: () => ({ sort: () => ({ limit: () => ({ lean: async () => state.reportDocs }) }) }) } } },
}))

import { createRepoAccess } from '@/lib/devhub/visibility'
import { DevhubGithubError } from '@/lib/devhub/github'
import { fakeGithub, issueNode } from '@/lib/workhub/detailsFixtures'
import { GET } from './route'

let seq = 0
function setCtx(github, login = 'ypl') {
  state.ctx = { configured: true, config: { org: 'Otzaria' }, github, identity: login ? { id: 5, login } : null, access: createRepoAccess({ github, org: 'Otzaria', login }) }
}
const call = (qs = '', init = {}) => GET(new Request(`https://otzaria.org/api/developers/work/issue${qs ? `?${qs}` : ''}`, init))
const Q = 'repo=otzaria&number=7'

describe('GET /api/developers/work/issue', () => {
  beforeEach(() => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    seq += 1
    state.session = { user: { id: `u-details-${seq}` } }
    state.ctxCalls = 0
    state.hasRole = true
    state.reportQueries = 0
    state.reportDocs = []
    state.claim = null
    setCtx(fakeGithub({ issues: { 'otzaria#7': issueNode(), 'Secret#7': issueNode({ repo: 'Secret' }) }, perms: { otzaria: 'triage' } }))
  })
  afterEach(() => { delete process.env.DEVELOPER_HUB_ENABLED; delete process.env.DEVELOPER_HUB_ACTIONS_ENABLED; vi.restoreAllMocks() })

  test('מתג כבוי — 404 עם no-store, בלי session ובלי קריאה ל-GitHub', async () => {
    delete process.env.DEVELOPER_HUB_ENABLED
    const res = await call(Q)
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(state.ctxCalls).toBe(0)
  })

  test('בלי session — 401 בעברית; בלי טוקן קריאה — 503', async () => {
    state.session = null
    const res = await call(Q)
    expect(res.status).toBe(401)
    expect((await res.json()).message).toMatch(/[א-ת]/)
    state.session = { user: { id: `u-nt-${seq}` } }
    state.ctx = { configured: false }
    expect((await call(Q)).status).toBe(503)
  })

  test('פרמטרים לא תקינים — 400 בעברית, לפני כל פנייה ל-GitHub', async () => {
    for (const qs of ['number=7', 'repo=a%20b&number=7', 'repo=otzaria&number=x', 'repo=otzaria&number=7&kind=zzz', 'repo=otzaria&number=7&part=body', 'repo=otzaria&number=7&part=comments&cursor=%22']) {
      const res = await call(qs)
      expect(res.status, qs).toBe(400)
      expect((await res.json()).message).toMatch(/[א-ת]/)
    }
    expect(state.ctxCalls).toBe(0)
  })

  test('מאגר פרטי שהצופה לא רואה — 404 זהה למשימה שלא קיימת, בלי שאילתה למאגר ובלי רמז', async () => {
    const gh = fakeGithub({ issues: { 'Secret#7': issueNode({ repo: 'Secret' }), 'otzaria#7': issueNode() }, perms: {} })
    setCtx(gh, 'ypl')
    const hidden = await call('repo=Secret&number=7')
    const missing = await call('repo=otzaria&number=404')
    expect(hidden.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(await hidden.json()).toEqual(await missing.json())
    expect(gh.calls.some((c) => c[0] === 'graphql' && c[1].name === 'Secret')).toBe(false)
    // גם התגובות
    const comments = await call('repo=Secret&number=7&part=comments')
    expect(comments.status).toBe(404)
  })

  test('צופה עם הרשאה במאגר הפרטי — רואה', async () => {
    setCtx(fakeGithub({ issues: { 'Secret#7': issueNode({ repo: 'Secret' }) }, perms: { Secret: 'read' } }), 'ypl')
    const res = await call('repo=Secret&number=7')
    expect(res.status).toBe(200)
    expect((await res.json()).item.key).toBe('Secret#7')
  })

  test('תשובה מוצלחת: private/no-store, פריט ופעולות לפי ההרשאה (מתג הפעולות כבוי = אין פעולות)', async () => {
    const res = await call(Q)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('vary')).toBe('Cookie')
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.item.key).toBe('otzaria#7')
    expect(body.viewer).toEqual({ login: 'ypl', hasRole: true, permission: 'triage' })
    expect(body.actions.available).toEqual([])
    expect(body.actions.unavailable.some((u) => /כבויה/.test(u.reason))).toBe(true)
  })

  test('מתגי הפעולות דולקים — הפעולות המותרות לפי triage מוצגות, ו-expected נשלח', async () => {
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTION_SET_LABELS = '1'
    try {
      const body = await (await call(Q)).json()
      expect(body.actions.available.map((a) => a.id)).toEqual(['set-labels'])
      expect(body.expected['set-labels']).toEqual(['bug'])
      expect(body.repoMeta.protectedLabels).toContain('from-app')
    } finally { delete process.env.DEVELOPER_HUB_ACTION_SET_LABELS }
  })

  test('קישור לדיווח המקורי: רק לתפקיד מפתח/מנהל; בלי תפקיד — אין שאילתה לדיווחים ואין שום רמז', async () => {
    state.reportDocs = [{ reportId: 'r-77', product: 'otzaria', createdAt: '2026-11-01T00:00:00Z', fileIds: { diagnostics: { size: 3 } }, reporterEmail: 'x@y.z' }]
    state.ctx.identity = { id: 5, login: 'ypl' }
    const dev = await (await call(Q)).json()
    expect(dev.item.reportLink.reportId).toBe('r-77')
    expect(state.reportQueries).toBe(1)
    expect(JSON.stringify(dev)).not.toContain('x@y.z')

    state.hasRole = false
    state.reportQueries = 0
    const plain = await (await call(Q)).json()
    expect(state.reportQueries).toBe(0)
    expect(plain.item.reportLink).toBeNull()
    expect(plain.report).toBeNull()
    expect(JSON.stringify(plain)).not.toContain('r-77')
    expect(plain.actions.available).toEqual([])
  })

  test('תגובות: עמוד אחד עם סמן המשך, ואותה נראות', async () => {
    const c = { totalCount: 40, pageInfo: { hasNextPage: true, endCursor: 'abc123' }, nodes: [{ id: 'c1', author: { login: 'dana', __typename: 'User' }, createdAt: '2026-11-01T00:00:00Z', body: 'שלום', isMinimized: false }] }
    setCtx(fakeGithub({ issues: { 'otzaria#7': issueNode() }, comments: { 'otzaria#7': c } }))
    const res = await call(`${Q}&part=comments`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.comments.items[0].body.text).toBe('שלום')
    expect(body.comments.next).toBe('abc123')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  test('הקצב: מעל 120 בקשות בדקה — 429 בעברית עם Retry-After, לפני GitHub', async () => {
    state.session = { user: { id: 'u-rate-details' } }
    let last
    for (let i = 0; i < 121; i += 1) last = await call(Q)
    expect(last.status).toBe(429)
    expect(last.headers.get('retry-after')).toBe('60')
    expect((await last.json()).message).toMatch(/[א-ת]/)
  })

  test('מגבלת הקצב של GitHub — 429 עם Retry-After; כשל GitHub אחר — 502', async () => {
    setCtx(fakeGithub({ failWith: new DevhubGithubError('rl', 429, { kind: 'rate-limit', resetAt: Date.now() + 90_000 }) }))
    const rl = await call(Q)
    expect(rl.status).toBe(429)
    expect(Number(rl.headers.get('retry-after'))).toBeGreaterThan(0)
    setCtx(fakeGithub({ failWith: new DevhubGithubError('down', 502, { kind: 'unavailable' }) }))
    expect((await call(Q)).status).toBe(502)
  })

  test('בקשה שבוטלה (הלקוח עזב) — לא פונים ל-GitHub', async () => {
    const ac = new AbortController()
    ac.abort()
    const res = await call(Q, { signal: ac.signal })
    expect(res.status).toBe(499)
    expect(state.ctxCalls).toBe(0)
  })
})
