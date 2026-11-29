// דף לוח העבודה (שרת): שערים, רשימת מאגרים נראים בלבד, העדפות שנטענות עם הדף, ומסך שנטען ב-fetch אמיתי (מדומה) לצד הלקוח.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { makeItem } from '@/lib/workhub/testing'

const state = vi.hoisted(() => ({
  ctx: null, repos: [], reposError: null, prefs: null, prefsError: null, actions: false, developer: null,
}))

vi.mock('@/lib/devhub/serverContext', () => ({
  devhubGithubContext: async () => state.ctx,
  devhubDeveloperUser: async () => state.developer,
}))
vi.mock('@/lib/workhub/repos', () => ({
  listVisibleRepos: async () => { if (state.reposError) throw state.reposError; return { repos: state.repos, truncated: false } },
}))
vi.mock('@/lib/db', () => ({ default: async () => {} }))
vi.mock('@/models/WorkHubPrefs', () => ({ default: {} }))
vi.mock('@/lib/workhub/prefsStore', () => ({
  createPrefsStore: () => ({ get: async () => { if (state.prefsError) throw state.prefsError; return state.prefs } }),
}))
vi.mock('@/lib/devhubActions/flags', () => ({ isActionsEnabled: () => state.actions }))
vi.mock('@/components/devhub/work/details/IssueDetailsPanel', () => ({ default: () => <div /> }))

import DevelopersWorkPage from './page'

const repo = (name, o = {}) => ({ repo: name, repoHe: name, active: true, fork: false, archived: false, private: false, area: null, maintainers: [], description: null, ...o })
const ok = (body) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body })

beforeEach(() => {
  state.ctx = { configured: true, session: { user: { id: 'u1' } }, identity: { id: 5, login: 'dana' }, github: {}, access: {}, config: { org: 'Otzaria' } }
  state.repos = [repo('otzaria', { repoHe: 'אוצריא' })]
  state.reposError = null
  state.prefs = { prefs: { favorites: ['otzaria'], repoGroups: [], savedViews: [], lastFilter: null }, rev: 6 }
  state.prefsError = null
  state.actions = false
  state.developer = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); delete global.fetch })

describe('DevelopersWorkPage', () => {
  test('בלי GITHUB_DEVHUB_TOKEN: "לא מוגדר" ובלי פנייה לרשת', async () => {
    state.ctx = { configured: false, session: null, config: {} }
    global.fetch = vi.fn()
    render(await DevelopersWorkPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByText('לוח העבודה: לא מוגדר')).toBeInTheDocument()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test('כשל בטעינת רשימת המאגרים: הודעת שגיאה בעברית', async () => {
    state.reposError = Object.assign(new Error('boom'), { kind: 'unavailable' })
    render(await DevelopersWorkPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  test('מצייר את ה-shell מיד, ואז טוען את הפריטים מ-/api/developers/work (fetch מדומה); הכתובת מועברת למסננים', async () => {
    global.fetch = vi.fn(async (url) => {
      if (String(url).startsWith('/api/developers/work?')) {
        return ok({ items: [makeItem({ number: 1, title: 'באג בחיפוש' }), makeItem({ number: 2, title: 'שיפור הדפסה' })], total: 2, count: 2, partial: false, reasons: [], fetchedAt: '2026-11-29T10:00:00Z', stale: false, hasMore: false, next: null, repos: [] })
      }
      throw new Error(`unexpected ${url}`)
    })
    render(await DevelopersWorkPage({ searchParams: Promise.resolve({ q: 'הדפסה' }) }))
    expect(screen.getByRole('tablist', { name: 'תצוגות לוח העבודה' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox')).toHaveValue('הדפסה')
    await waitFor(() => expect(screen.getByRole('button', { name: /שיפור הדפסה/ })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /באג בחיפוש/ })).toBeNull() // סינון מקומי לפי q מהכתובת
    expect(screen.getByTestId('counts')).toHaveTextContent('מוצגים 1 מתוך 2 שנטענו')
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('repos=otzaria'), expect.anything())
  })

  test('העדפות נטענות עם הדף (בלי GET נוסף); כשל בטעינה — הלקוח ינסה דרך ה-API', async () => {
    const calls = []
    global.fetch = vi.fn(async (url) => {
      calls.push(String(url))
      if (String(url).includes('/prefs')) return ok({ prefs: { favorites: [], repoGroups: [], savedViews: [], lastFilter: null }, rev: 1 })
      return ok({ items: [], total: 0, count: 0, partial: false, reasons: [], fetchedAt: '2026-11-29T10:00:00Z', stale: false, hasMore: false, next: null, repos: [] })
    })
    const { unmount } = render(await DevelopersWorkPage({ searchParams: Promise.resolve({}) }))
    await waitFor(() => expect(screen.getByText('אין פריטים להצגה')).toBeInTheDocument())
    expect(calls.some((c) => c.includes('/prefs'))).toBe(false)
    unmount()
    state.prefsError = new Error('db down')
    render(await DevelopersWorkPage({ searchParams: Promise.resolve({}) }))
    await waitFor(() => expect(calls.some((c) => c.includes('/prefs'))).toBe(true), { timeout: 2000 })
  })

  test('לשונית שדורשת חשבון: בלי login — הנחיה לקשר; עם login — נטענת (view=tasks)', async () => {
    state.ctx.identity = null
    global.fetch = vi.fn(async () => ok({ items: [], total: 0, count: 0, partial: false, reasons: [], fetchedAt: '2026-11-29T10:00:00Z', stale: false, hasMore: false, next: null, repos: [] }))
    const { unmount } = render(await DevelopersWorkPage({ searchParams: Promise.resolve({ tab: 'my-tasks' }) }))
    expect(screen.getByText('צריך לקשר חשבון GitHub')).toBeInTheDocument()
    unmount()
    state.ctx.identity = { id: 5, login: 'dana' }
    render(await DevelopersWorkPage({ searchParams: Promise.resolve({ tab: 'my-tasks' }) }))
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/developers/work/mine?view=tasks', expect.anything()))
  })
})
