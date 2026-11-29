// GET /api/developers/work/rules: כבוי כברירת מחדל — 404, private/no-store, בלי session; ובמצב דלוק — שערי session ותפקיד.
import { afterEach, describe, expect, test, vi } from 'vitest'

const { getServerSession, role } = vi.hoisted(() => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })), role: { value: 'developer' } }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: async () => ({ role: role.value }) }) }) } }))

import { GET } from './route'

const get = () => GET(new Request('https://otzaria.org/api/developers/work/rules'))

describe('GET /api/developers/work/rules', () => {
  afterEach(() => { vi.restoreAllMocks(); getServerSession.mockClear(); role.value = 'developer'; delete process.env.DEVELOPER_HUB_ENABLED; delete process.env.DEVELOPER_HUB_WORKRULES_ENABLED })

  test('כל המתגים כבויים — 404 עם no-store, בלי session ובלי רשת', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await get()
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(getServerSession).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('מתג הכללים דלוק בלי מתג האזור — עדיין 404', async () => {
    process.env.DEVELOPER_HUB_WORKRULES_ENABLED = '1'
    expect((await get()).status).toBe(404)
  })

  test('דלוק, בלי session — 401; תפקיד שאינו מפתח — 403', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_WORKRULES_ENABLED = '1'
    getServerSession.mockResolvedValueOnce(null)
    expect((await get()).status).toBe(401)
    role.value = 'user'
    const res = await get()
    expect(res.status).toBe(403)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  test('מפתח: רשימת הכללים מהקובץ הגרסתי, כולם כבויים, dry-run דלוק, ו-no-store', async () => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_WORKRULES_ENABLED = '1'
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.valid).toBe(true)
    expect(body.rules.length).toBeGreaterThan(4)
    expect(body.rules.every((r) => r.enabled === false)).toBe(true)
    expect(body.flags.dryRun).toBe(true)
    expect(body.flags.killSwitch).toBe(false)
  })
})
