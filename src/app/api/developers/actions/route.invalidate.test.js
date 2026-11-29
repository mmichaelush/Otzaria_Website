// אחרי כתיבה אמיתית (או כתיבה שאולי בוצעה) route הפעולות מבטל את מטמון הרשימה של לוח העבודה לכל מאגר שנגע בו; dry-run / noop / שגיאה — לא.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const handler = vi.hoisted(() => ({ result: { status: 200, body: { ok: true, result: 'done' } } }))
vi.mock('@/lib/devhubActions/handler', () => ({ handleDevhubAction: vi.fn(async () => handler.result) }))
vi.mock('@/lib/db', () => ({ default: async () => ({ connection: { collection: () => ({}) } }) }))
vi.mock('@/models/User', () => ({ default: {} }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
const cache = vi.hoisted(() => ({ invalidateWorkCache: vi.fn() }))
vi.mock('@/lib/workhub/cache', () => cache)

import { POST } from './route'

const post = (body) => POST(new Request('https://otzaria.org/api/developers/actions', {
  method: 'POST', headers: { origin: 'https://otzaria.org', 'content-type': 'application/json' }, body: JSON.stringify(body),
}))

describe('POST /api/developers/actions: ביטול מטמון הרשימה אחרי כתיבה', () => {
  beforeEach(() => {
    process.env.DEVELOPER_HUB_ENABLED = '1'
    process.env.DEVELOPER_HUB_ACTIONS_ENABLED = '1'
    cache.invalidateWorkCache.mockClear()
  })
  afterEach(() => { delete process.env.DEVELOPER_HUB_ENABLED; delete process.env.DEVELOPER_HUB_ACTIONS_ENABLED })

  test('done: מבטל את המאגר של הפריט ואת מאגר היעד של ההעברה', async () => {
    handler.result = { status: 200, body: { ok: true, result: 'done' } }
    await post({ action: 'transfer-issue', repo: 'otzaria', number: 5, targetRepo: 'otzaria-library' })
    expect(cache.invalidateWorkCache.mock.calls.map((c) => c[0]).sort()).toEqual(['otzaria', 'otzaria-library'])
  })

  test('פיצול: מבטל את כל מאגרי היעד', async () => {
    handler.result = { status: 200, body: { ok: true, result: 'done' } }
    await post({ action: 'split-issue', repo: 'otzaria', number: 5, targets: [{ repo: 'a', title: 't' }, { repo: 'b', title: 'u' }] })
    expect(cache.invalidateWorkCache.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'b', 'otzaria'])
  })

  test('כשל חלקי או תוצאה לא ודאית — מבטל גם כן (אולי נכתב משהו)', async () => {
    handler.result = { status: 502, body: { ok: false, error: 'partial_failure' } }
    await post({ action: 'split-issue', repo: 'otzaria', number: 5, targets: [{ repo: 'a', title: 't' }] })
    expect(cache.invalidateWorkCache).toHaveBeenCalledWith('a')
    cache.invalidateWorkCache.mockClear()
    handler.result = { status: 502, body: { ok: false, error: 'github_unavailable', uncertain: true } }
    await post({ action: 'set-labels', repo: 'otzaria', number: 5 })
    expect(cache.invalidateWorkCache).toHaveBeenCalledWith('otzaria')
  })

  test('בלי מאגר בבקשה (קישור דיווח) — מבטל הכול', async () => {
    handler.result = { status: 200, body: { ok: true, result: 'done' } }
    await post({ action: 'link-report', reportId: 'r', number: 3 })
    expect(cache.invalidateWorkCache).toHaveBeenCalledWith()
  })

  test('dry-run, noop, replay וסירוב — לא מבטלים', async () => {
    for (const body of [{ ok: true, result: 'dry-run' }, { ok: true, result: 'noop' }, { ok: true, result: 'done', replay: true }, { ok: false, error: 'conflict' }]) {
      handler.result = { status: body.ok ? 200 : 409, body }
      await post({ action: 'set-labels', repo: 'otzaria', number: 5 })
    }
    expect(cache.invalidateWorkCache).not.toHaveBeenCalled()
  })
})
