// GET /api/developers/work: שערים (מתג, session, טוקן), אימות פרמטרים, סינון לפי הרשאה, כותרות ושגיאות בעברית.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const ctxState = vi.hoisted(() => ({ session: { user: { id: 'u1' } }, ctx: null, ctxCalls: 0 }))
vi.mock('@/lib/devhub/serverContext', () => ({
  devhubSession: vi.fn(async () => ctxState.session),
  devhubGithubContext: vi.fn(async () => { ctxState.ctxCalls += 1; return ctxState.ctx }),
}))

import { createRepoAccess } from '@/lib/devhub/visibility'
import { DevhubGithubError } from '@/lib/devhub/github'
import { getWorkCache } from '@/lib/workhub/cache'
import { GET } from './route'

const node = (number, o = {}) => ({
  id: `I_${number}`, number, title: `issue ${number}`, url: `https://github.com/Otzaria/x/issues/${number}`, state: 'OPEN', stateReason: null,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', closedAt: null, author: { login: 'dana', __typename: 'User' },
  labels: { pageInfo: { hasNextPage: false }, nodes: [] }, assignees: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { totalCount: 0 },
  milestone: null, issueType: null, parent: null, subIssuesSummary: { total: 0, completed: 0 }, blockedBy: { totalCount: 0, nodes: [] },
  closedByPullRequestsReferences: { pageInfo: { hasNextPage: false }, nodes: [] }, timelineItems: { nodes: [] }, projectItems: { nodes: [] }, issueFieldValues: { nodes: [] }, ...o,
})

function fakeGithub({ failWith = null, repos = { pub: [node(1), node(2)], Secret: [node(9)] } } = {}) {
  const graphqlCalls = []
  return {
    graphqlCalls,
    async rest(path) {
      if (failWith === 'list') throw new DevhubGithubError('rate', 429, { kind: 'rate-limit', resetAt: Date.now() + 120_000 })
      return new URL(path, 'https://x').searchParams.get('page') === '1' ? Object.keys(repos).map((name) => ({ name, private: name === 'Secret', pushed_at: new Date().toISOString() })) : []
    },
    async restStatus() { return { status: 404, data: null } },
    async graphql(query, vars) {
      graphqlCalls.push(vars)
      if (failWith === 'repos') throw new DevhubGithubError('down', 502, { kind: 'unavailable' })
      const list = repos[vars.name]
      return { repository: { issues: { totalCount: list.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: list } } }
    },
  }
}
function setCtx(github, login = null) {
  ctxState.ctx = { configured: true, config: { org: 'Otzaria' }, github, access: createRepoAccess({ github, org: 'Otzaria', login }) }
}
const call = (qs = '') => GET(new Request(`https://otzaria.org/api/developers/work${qs ? `?${qs}` : ''}`))

describe('GET /api/developers/work', () => {
  beforeEach(() => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    ctxState.session = { user: { id: 'u1' } }
    ctxState.ctxCalls = 0
    getWorkCache().clear()
    setCtx(fakeGithub())
  })
  afterEach(() => { delete process.env.DEVELOPER_HUB_ENABLED; vi.restoreAllMocks() })

  test('מתג כבוי — 404 עם no-store, בלי session ובלי קריאה ל-GitHub', async () => {
    delete process.env.DEVELOPER_HUB_ENABLED
    const res = await call()
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(ctxState.ctxCalls).toBe(0)
  })

  test('בלי session — 401 בעברית, בלי קריאה ל-GitHub', async () => {
    ctxState.session = null
    const res = await call()
    expect(res.status).toBe(401)
    expect((await res.json()).message).toMatch(/[א-ת]/)
    expect(ctxState.ctxCalls).toBe(0)
  })

  test('בלי טוקן קריאה — 503 "לא מוגדר" (לא נתוני דמה)', async () => {
    ctxState.ctx = { configured: false }
    const res = await call()
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('not_configured')
  })

  test('פרמטרים לא תקינים — 400 בעברית, לפני כל פנייה ל-GitHub', async () => {
    for (const qs of ['kind=x', 'state=zzz', 'repos=a%20b', 'cursor=']) {
      const res = await call(qs)
      expect(res.status, qs).toBe(400)
      expect((await res.json()).message).toMatch(/[א-ת]/)
    }
    expect(ctxState.ctxCalls).toBe(0)
  })

  test('סמן המשך מזויף — 400 bad_cursor', async () => {
    const res = await call('repos=pub&cursor=AAAA')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('bad_cursor')
  })

  test('הצלחה: המעטפת, כותרות private/no-store, ובלי מאגר פרטי לצופה בלי הרשאה', async () => {
    const res = await call('repos=*')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('vary')).toBe('Cookie')
    const body = await res.json()
    expect(body.items.map((i) => i.key)).toEqual(['pub#1', 'pub#2'])
    expect(Object.keys(body).sort()).toEqual(['count', 'fetchedAt', 'hasMore', 'items', 'kind', 'next', 'partial', 'reasons', 'repos', 'stale', 'state', 'total'].sort())
    expect(body.partial).toBe(false)
    expect(typeof body.fetchedAt).toBe('string')
    expect(JSON.stringify(body)).not.toContain('Secret')
    expect(body.items[0]).toMatchObject({ kind: 'issue', state: 'open', source: 'human', repo: 'pub' })
  })

  test('בקשה למאגר פרטי בלי הרשאה — לא נפנה אליו ב-GitHub, וה-partial מציין "לא זמין"', async () => {
    const github = fakeGithub()
    setCtx(github)
    const body = await (await call('repos=pub,Secret')).json()
    expect(github.graphqlCalls.every((v) => v.name === 'pub')).toBe(true)
    expect(body.partial).toBe(true)
    expect(body.reasons.find((r) => r.code === 'repo_unavailable').repos).toEqual(['Secret'])
    expect(body.items.every((i) => i.repo === 'pub')).toBe(true)
  })

  test('רענון, מצב closed ומאגר אחד עוברים לשכבת הטעינה', async () => {
    const github = fakeGithub()
    setCtx(github)
    await call('repos=pub&state=closed&refresh=1')
    expect(github.graphqlCalls[0].states).toEqual(['CLOSED'])
  })

  test('מגבלת קצב בזמן רשימת המאגרים — 429 עם Retry-After ועברית', async () => {
    setCtx(fakeGithub({ failWith: 'list' }))
    const res = await call()
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    const body = await res.json()
    expect(body.error).toBe('rate_limited')
    expect(body.message).toMatch(/[א-ת]/)
  })

  test('כל המאגרים נכשלו — 502 עם המעטפת (partial וסיבות) כדי שהממשק יציג אותן', async () => {
    setCtx(fakeGithub({ failWith: 'repos' }))
    const res = await call('repos=pub')
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.error).toBe('github_unavailable')
    expect(body.partial).toBe(true)
    expect(body.reasons.some((r) => r.code === 'github_unavailable')).toBe(true)
    expect(body.items).toEqual([])
  })
})
