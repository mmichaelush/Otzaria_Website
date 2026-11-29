// GET /api/developers/work/mine: שערים (מתג, session, טוקן), אימות פרמטרים, מצב "קשרו חשבון" (בלי פנייה ל-GitHub), תוצאות אישיות ופנויות,
// הפרדה בין צופים, כותרות ושגיאות בעברית.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const state = vi.hoisted(() => ({ session: { user: { id: 'u1' } }, ctx: null, ctxCalls: 0, claimDocs: [] }))
vi.mock('@/lib/devhub/serverContext', () => ({
  devhubSession: vi.fn(async () => state.session),
  devhubGithubContext: vi.fn(async () => { state.ctxCalls += 1; return state.ctx }),
}))
vi.mock('@/lib/db', () => ({ default: async () => ({ connection: { collection: () => ({}) } }) }))
vi.mock('@/lib/devhubActions/claims', async (orig) => ({
  ...(await orig()),
  createClaimStore: () => ({
    listByUser: async (by) => state.claimDocs.filter((d) => d.by === by).map((d) => ({ ...d, source: 'claim' })),
    getMany: async (ids) => new Map(state.claimDocs.filter((d) => ids.includes(d.workId)).map((d) => [d.workId, { by: d.by, at: d.at, source: 'claim' }])),
  }),
}))

import { createRepoAccess } from '@/lib/devhub/visibility'
import { getWorkCache } from '@/lib/workhub/cache'
import { createFakeOrg, issueSpecNode, prSpecNode } from '@/lib/workhub/mineTestKit.mjs'
import { GET } from './route'

const cfg = () => ({
  repos: {
    otzaria: {
      issues: [
        issueSpecNode(1, { assignees: ['dev-a'] }),
        issueSpecNode(2, { nodeId: 'I_claimed', status: 'מוכן לטיפול' }),
        issueSpecNode(3, { status: 'מוכן לטיפול' }),
        issueSpecNode(4, { author: 'dev-a', status: 'ממתין למידע' }),
      ],
      prs: [prSpecNode(10, { author: 'dev-a', reviewDecision: 'CHANGES_REQUESTED' })],
    },
    Secret: { private: true, issues: [issueSpecNode(9, { assignees: ['dev-a'] })] },
  },
  users: { 7: 'dev-a', 8: 'dev-b' },
})

function setCtx(github, login = 'dev-a', id = 7) {
  state.ctx = { configured: true, config: { org: 'Otzaria' }, github, identity: login ? { id, login } : null, access: createRepoAccess({ github, org: 'Otzaria', login }) }
}
const call = (qs = '') => GET(new Request(`https://otzaria.org/api/developers/work/mine${qs ? `?${qs}` : ''}`))

describe('GET /api/developers/work/mine', () => {
  beforeEach(() => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    state.session = { user: { id: 'u1' } }
    state.ctxCalls = 0
    state.claimDocs = []
    getWorkCache().clear()
    setCtx(createFakeOrg(cfg()))
  })
  afterEach(() => { delete process.env.DEVELOPER_HUB_ENABLED; vi.restoreAllMocks() })

  test('מתג כבוי — 404 עם no-store, בלי קריאה לשרת GitHub', async () => {
    delete process.env.DEVELOPER_HUB_ENABLED
    const res = await call('view=tasks')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(state.ctxCalls).toBe(0)
  })

  test('בלי session — 401 בעברית; בלי טוקן — 503', async () => {
    state.session = null
    const res = await call('view=tasks')
    expect(res.status).toBe(401)
    expect((await res.json()).message).toMatch(/[א-ת]/)
    state.session = { user: { id: 'u1' } }
    state.ctx = { configured: false }
    const res2 = await call('view=tasks')
    expect(res2.status).toBe(503)
    expect((await res2.json()).error).toBe('not_configured')
  })

  test('פרמטרים לא תקינים — 400 בעברית, לפני כל פנייה ל-GitHub', async () => {
    for (const qs of ['', 'view=x', 'view=free&repos=a%20b', 'view=tasks&repos=otzaria']) {
      const res = await call(qs)
      expect(res.status, qs).toBe(400)
      expect((await res.json()).message).toMatch(/[א-ת]/)
    }
    expect(state.ctxCalls).toBe(0)
  })

  test('בלי חשבון GitHub מקושר — 200 עם needsIdentity והודעת קישור, בלי שום בקשה ל-GitHub', async () => {
    const github = createFakeOrg(cfg())
    setCtx(github, null)
    for (const view of ['tasks', 'prs', 'repos']) {
      const res = await call(`view=${view}`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({ needsIdentity: true, items: [], partial: false })
      expect(body.message).toMatch(/קשרו חשבון GitHub/)
    }
    expect(github.log.graphql.length + github.log.rest.length + github.log.status.length).toBe(0)
  })

  test('המשימות שלי: משויך, תפסתי (claim), וממתין למידע ממני; כותרות פרטיות', async () => {
    state.claimDocs = [{ workId: 'I_claimed', by: 'dev-a', at: '2026-11-20T00:00:00Z' }]
    const res = await call('view=tasks')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('vary')).toBe('Cookie')
    const body = await res.json()
    expect(body.items.map((i) => i.key).sort()).toEqual(['otzaria#1', 'otzaria#2', 'otzaria#4'])
    expect(body.items.find((i) => i.key === 'otzaria#2').claim.source).toBe('claim')
    expect(body.items.find((i) => i.key === 'otzaria#4').mine.waitingOnMe.code).toBe('issue-info')
    expect(body.views.find((v) => v.id === 'all').count).toBe(3)
    // מאגר פרטי בלי הרשאה — לא מופיע
    expect(JSON.stringify(body)).not.toMatch(/Secret/)
  })

  test('ה-PR שלי — עם ממתין לתיקונים ממני; משימות פנויות — בלי חשבון מקושר, בלי תפוסות', async () => {
    const prs = await (await call('view=prs')).json()
    expect(prs.items.map((i) => i.key)).toEqual(['otzaria#10'])
    expect(prs.items[0].mine.waitingOnMe.code).toBe('pr-fixes')
    state.claimDocs = [{ workId: 'I_claimed', by: 'dev-b', at: '2026-11-20T00:00:00Z' }]
    setCtx(createFakeOrg(cfg()), null)
    const free = await (await call('view=free')).json()
    expect(free.needsIdentity).toBe(false)
    expect(free.items.map((i) => i.key).sort()).toEqual(['otzaria#3', 'otzaria#4'])
    expect(free.counts.find((c) => c.id === 'ready').count).toBe(1)
    expect(free.counts.find((c) => c.id === 'clarification').count).toBe(1)
    expect(free.excluded.byReason[0].reason).toBe('claimed')
    const limited = await (await call('view=free&repos=nothing')).json()
    expect(limited.items).toEqual([])
  })

  test('שני צופים באותו מטמון: אף צופה לא מקבל את התוצאות האישיות של האחר', async () => {
    const github = createFakeOrg(cfg())
    setCtx(github, 'dev-a', 7)
    const a = await (await call('view=tasks')).json()
    setCtx(github, 'dev-b', 8)
    const b = await (await call('view=tasks')).json()
    expect(a.items.length).toBeGreaterThan(0)
    expect(b.items).toEqual([])
    expect(b.me).toEqual({ login: 'dev-b', id: 8 })
  })

  test('GitHub לא זמין — 502, מגבלת קצב — 429 עם Retry-After; שניהם בעברית', async () => {
    const github = createFakeOrg(cfg())
    const real = github.graphql
    github.graphql = async (q, v) => { if (v?.q) throw Object.assign(new Error('down'), { kind: 'unavailable' }); return real(q, v) }
    setCtx(github)
    const down = await call('view=tasks')
    expect(down.status).toBe(502)
    expect((await down.json()).message).toMatch(/[א-ת]/)
    getWorkCache().clear()
    const limited = createFakeOrg(cfg())
    const realLimited = limited.graphql
    limited.graphql = async (q, v) => { if (v?.q) throw Object.assign(new Error('rate'), { kind: 'rate-limit', resetAt: Date.now() + 120_000 }); return realLimited(q, v) }
    setCtx(limited)
    const res = await call('view=tasks')
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})
