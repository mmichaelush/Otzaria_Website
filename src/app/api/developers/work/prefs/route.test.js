// GET/PUT /api/developers/work/prefs: שערים, אימות, וש-userId נלקח מה-session בלבד.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const state = vi.hoisted(() => ({ session: { user: { id: 'u1' } }, store: null }))
vi.mock('@/lib/devhub/serverContext', () => ({ devhubSession: vi.fn(async () => state.session) }))
vi.mock('@/lib/db', () => ({ default: vi.fn(async () => {}) }))
vi.mock('@/models/WorkHubPrefs', () => ({ default: {} }))
vi.mock('@/lib/workhub/prefsStore', () => ({ createPrefsStore: () => state.store }))

import { GET, PUT } from './route'

const put = (body, headers = {}) => PUT(new Request('https://otzaria.org/api/developers/work/prefs', {
  method: 'PUT', headers: { origin: 'https://otzaria.org', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
}))

describe('/api/developers/work/prefs', () => {
  beforeEach(() => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    state.session = { user: { id: 'u1' } }
    state.store = { get: vi.fn(async () => ({ prefs: { favorites: ['otzaria'], repoGroups: [], savedViews: [], lastFilter: null }, rev: 3 })), put: vi.fn(async () => ({ ok: true, rev: 4 })) }
  })
  afterEach(() => { delete process.env.DEVELOPER_HUB_ENABLED })

  test('מתג כבוי — 404 בשני הפעלים, בלי נגיעה במסד', async () => {
    delete process.env.DEVELOPER_HUB_ENABLED
    expect((await GET()).status).toBe(404)
    expect((await put({ prefs: {} })).status).toBe(404)
    expect(state.store.get).not.toHaveBeenCalled()
  })

  test('בלי session — 401', async () => {
    state.session = null
    expect((await GET()).status).toBe(401)
    expect((await put({ prefs: {} })).status).toBe(401)
    expect(state.store.put).not.toHaveBeenCalled()
  })

  test('GET: ההעדפות של המשתמש מה-session, private/no-store', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toMatchObject({ rev: 3, prefs: { favorites: ['otzaria'] } })
    expect(state.store.get).toHaveBeenCalledWith('u1')
  })

  test('PUT: נשמר לפי ה-session בלבד — userId בגוף מתעלמים; baseRev מועבר', async () => {
    const res = await put({ userId: 'victim', prefs: { favorites: ['bidi'], userId: 'victim' }, baseRev: 3 })
    expect(res.status).toBe(200)
    expect(state.store.put).toHaveBeenCalledTimes(1)
    const [userId, prefs, opts] = state.store.put.mock.calls[0]
    expect(userId).toBe('u1')
    expect(prefs).toEqual({ favorites: ['bidi'], repoGroups: [], savedViews: [], lastFilter: null })
    expect(opts).toEqual({ baseRev: 3 })
    expect(await res.json()).toMatchObject({ ok: true, rev: 4 })
  })

  test('PUT: בקשה מאתר אחר — 403', async () => {
    const res = await put({ prefs: {} }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })
    expect(res.status).toBe(403)
    expect(state.store.put).not.toHaveBeenCalled()
  })

  test('PUT: קלט שגוי — 400 בעברית ובלי כתיבה; גוף ענק — 413', async () => {
    for (const body of ['{', 'null', '[]', { prefs: { favorites: ['bad name!'] } }, { prefs: 'x' }]) {
      const res = await put(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect((await res.json()).message).toMatch(/[א-ת]/)
    }
    const big = await put(JSON.stringify({ prefs: { favorites: [], pad: 'x'.repeat(70_000) } }))
    expect(big.status).toBe(413)
    expect(state.store.put).not.toHaveBeenCalled()
  })

  test('PUT: כתיבה מקבילה מלשונית אחרת — 409 עם ההעדפות הנוכחיות', async () => {
    state.store.put.mockResolvedValueOnce({ ok: false, conflict: true, current: { prefs: { favorites: ['x'] }, rev: 9 } })
    const res = await put({ prefs: {}, baseRev: 1 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toBe('conflict')
    expect(body.current.rev).toBe(9)
  })

  test('כשל במסד — 500 בעברית, בלי פרטים פנימיים', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.store.put.mockRejectedValueOnce(new Error('mongodb://secret-host failure'))
    const res = await put({ prefs: {} })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret-host')
  })
})
