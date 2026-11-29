// POST /api/developers/work/rules/preview: כבוי כברירת מחדל — 404; CSRF; גוף לא תקין; שערי session ותפקיד; אין חיבור GitHub — 503.
// אין רשת ואין כתיבה.
import { afterEach, describe, expect, test, vi } from 'vitest'

const { getServerSession, role } = vi.hoisted(() => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })), role: { value: 'developer' } }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => ({ role: role.value }) }) }) } }))

import { POST } from './route'

const URL_ = 'https://otzaria.org/api/developers/work/rules/preview'
const post = (body, headers = { origin: 'https://otzaria.org' }) => POST(new Request(URL_, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }))
const ENABLE = () => { process.env.DEVELOPER_HUB_ENABLED = '1'; process.env.DEVELOPER_HUB_WORKRULES_ENABLED = '1' }

describe('POST /api/developers/work/rules/preview', () => {
  afterEach(() => {
    vi.restoreAllMocks(); getServerSession.mockClear(); role.value = 'developer'
    for (const k of ['DEVELOPER_HUB_ENABLED', 'DEVELOPER_HUB_WORKRULES_ENABLED', 'GITHUB_DEVHUB_TOKEN']) delete process.env[k]
  })

  test('כל המתגים כבויים — 404 עם no-store, בלי session ובלי רשת', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await post({ targets: [{ repo: 'otzaria', number: 1 }] })
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(getServerSession).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('JSON פגום / לא אובייקט / גדול מדי — תשובה מובנית ופרטית לפני כל תלות', async () => {
    ENABLE()
    for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], [JSON.stringify({ data: 'x'.repeat(17000) }), 413]]) {
      const res = await post(body)
      expect(res.status).toBe(status)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect((await res.json()).error).toBe('invalid_input')
    }
    expect(getServerSession).not.toHaveBeenCalled()
  })

  test('בקשה מאתר אחר — 403 csrf_rejected', async () => {
    ENABLE()
    const res = await post({}, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('csrf_rejected')
  })

  test('בלי session — 401; תפקיד שאינו מפתח — 403', async () => {
    ENABLE()
    getServerSession.mockResolvedValueOnce(null)
    expect((await post({ targets: [{ repo: 'otzaria', number: 1 }] })).status).toBe(401)
    role.value = 'user'
    expect((await post({ targets: [{ repo: 'otzaria', number: 1 }] })).status).toBe(403)
  })

  test('מפתח, קלט שגוי — 400; קלט תקין בלי טוקן GitHub — 503 not_configured, בלי רשת', async () => {
    ENABLE()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const bad = await post({ targets: [] })
    expect(bad.status).toBe(400)
    const res = await post({ targets: [{ repo: 'otzaria', number: 1 }] })
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect((await res.json()).error).toBe('not_configured')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
