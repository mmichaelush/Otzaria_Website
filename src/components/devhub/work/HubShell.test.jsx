// מסך הלוח מקצה לקצה (fetch מדומה): טעינה → נתונים → סינון מקומי מיידי, partial, שגיאות, כתובת, בורר מאגרים והעדפות,
// מקלדת, כרטיסי טלפון, ולשוניות אישיות ("שלי", "פנויות", "המאגרים שבאחריותי").
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { emptyPrefs } from '@/lib/workhub/prefs'
import { makeItem } from '@/lib/workhub/testing'
import HubShell from './HubShell'

vi.setConfig({ testTimeout: 30_000 })

// IssueDetailsPanel האמיתי הוא עצמו מגירה (ui/Drawer); הדמיה נאמנה לחוזה: אותה מגירה, אותו returnFocus
vi.mock('./details/IssueDetailsPanel', async () => {
  const { default: Drawer } = await import('@/components/ui/Drawer')
  return {
    default: ({ item, viewer, onClose, returnFocus }) => (
      <Drawer title={item.title} onClose={onClose} returnFocus={returnFocus}>
        <div data-testid="panel">פרטי {item.key} / {viewer.login ?? 'אורח'}</div>
      </Drawer>
    ),
  }
})

const repo = (name, o = {}) => ({ repo: name, repoHe: name, active: true, fork: false, archived: false, private: false, area: null, maintainers: [], description: null, ...o })
const VISIBLE = [
  repo('otzaria', { repoHe: 'אוצריא' }),
  repo('otzaria-library', { repoHe: 'ספריית אוצריא' }),
  repo('old-tool', { repoHe: 'כלי ישן', active: false }),
  repo('secret-ish', { repoHe: 'פרטי', private: true, active: false }),
]

const ITEMS = [
  makeItem({ number: 1, repo: 'otzaria', repoHe: 'אוצריא', title: 'באג בחיפוש', priority: 'P0', waitingOn: 'maintainer', updatedAt: '2026-11-20T00:00:00Z' }),
  makeItem({ number: 2, repo: 'otzaria', repoHe: 'אוצריא', title: 'שיפור הדפסה', priority: 'P2', blocked: true, updatedAt: '2026-11-21T00:00:00Z' }),
  makeItem({ number: 3, repo: 'otzaria-library', repoHe: 'ספריית אוצריא', title: 'ספר חסר', milestoneTitle: 'v1.10', updatedAt: '2026-11-22T00:00:00Z' }),
]

const res = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body })
const envelope = (items, o = {}) => ({ items, total: items.length, count: items.length, partial: false, reasons: [], fetchedAt: '2026-11-29T10:00:00.000Z', stale: false, hasMore: false, next: null, repos: [], ...o })

/** נתב fetch מדומה: work(url) / mine(url) / prefs(init) */
function makeApi({ work, mine, prefs } = {}) {
  const calls = []
  const fn = vi.fn(async (url, init = {}) => {
    const u = new URL(url, 'http://localhost')
    calls.push({ path: u.pathname, search: u.search, method: init.method || 'GET', body: init.body })
    if (u.pathname === '/api/developers/work/prefs') return prefs ? prefs(init, u) : res({ ok: true, rev: 1 })
    if (u.pathname === '/api/developers/work/mine') return mine ? mine(u) : res({ error: 'not_found' }, 404)
    if (u.pathname === '/api/developers/work') return work ? work(u) : res(envelope([]))
    throw new Error(`unexpected ${url}`)
  })
  fn.calls = calls
  fn.workCalls = () => calls.filter((c) => c.path === '/api/developers/work')
  fn.mineCalls = () => calls.filter((c) => c.path === '/api/developers/work/mine')
  return fn
}

const byRepo = (items) => (u) => {
  const repos = (u.searchParams.get('repos') || '').split(',').filter(Boolean)
  const state = u.searchParams.get('state')
  const list = items.filter((i) => (!repos.length || repos.includes(i.repo)) && (state === 'all' || i.state === state))
  return res(envelope(list))
}

const setup = (over = {}) => {
  const fetchImpl = over.fetchImpl || makeApi({ work: byRepo(ITEMS), prefs: () => res({ ok: true, rev: 4 }) })
  const props = {
    repos: VISIBLE, viewer: { login: null, canWrite: false, identityAvailable: true }, initialQuery: '',
    initialPrefs: { prefs: emptyPrefs(), rev: 3 }, fetchImpl, storage: null, ...over,
  }
  const utils = render(<HubShell {...props} />)
  return { fetchImpl, ...utils, user: userEvent.setup() }
}

const table = () => screen.findByRole('table', { name: /כל האיסויים/ })
const mockDesktop = (matches) => {
  window.matchMedia = vi.fn().mockImplementation((query) => ({ matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
}

beforeEach(() => { window.history.replaceState(null, '', '/library/developers/work') })
afterEach(() => { delete window.matchMedia; vi.restoreAllMocks() })

describe('טעינה ונתונים', () => {
  test('ה-shell מצויר מיד עם שלד; אחר כך הנתונים, המונים ו"עודכן"; הבקשה כוללת את המאגרים הפעילים בלבד', async () => {
    const { fetchImpl } = setup()
    expect(screen.getByRole('tablist', { name: 'תצוגות לוח העבודה' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'טוען את הרשימה מ-GitHub…' })).toBeInTheDocument()
    const t = await table()
    expect(within(t).getAllByRole('row')).toHaveLength(4) // כותרת + 3
    expect(screen.getByTestId('counts')).toHaveTextContent('מוצגים 3 מתוך 3 שנטענו')
    expect(screen.getByTestId('live-region')).toHaveTextContent('מוצגים 3 פריטים מתוך 3 שנטענו.')
    expect(document.querySelector('time[datetime="2026-11-29T10:00:00.000Z"]')).not.toBeNull()
    const call = fetchImpl.workCalls()[0]
    expect(call.search).toContain('kind=issues')
    expect(call.search).toContain('state=open')
    expect(decodeURIComponent(call.search)).toContain('repos=otzaria,otzaria-library')
    expect(decodeURIComponent(call.search)).not.toContain('old-tool')
  })

  test('אחרי הטעינה סינון / מיון / קיבוץ הם מקומיים ומיידיים — בלי בקשת רשת נוספת', async () => {
    const { fetchImpl, user } = setup()
    await table()
    const before = fetchImpl.workCalls().length
    // חיפוש
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'הדפסה' } })
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('מוצגים 1 מתוך 3'))
    expect(screen.getByRole('button', { name: /שיפור הדפסה/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /באג בחיפוש/ })).toBeNull()
    expect(window.location.search).toContain('q=')
    // ניקוי + קיבוץ לפי גרסה
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('מוצגים 3'))
    fireEvent.change(screen.getByLabelText('קיבוץ'), { target: { value: 'version' } })
    const groups = [...document.querySelectorAll('th[scope="rowgroup"]')].map((g) => g.textContent)
    expect(groups[0]).toContain('1.10.0')
    expect(groups.at(-1)).toContain('בלי גרסת יעד')
    // מיון בלחיצה על כותרת
    await user.click(screen.getByRole('button', { name: /^מספר/ }))
    expect(fetchImpl.workCalls()).toHaveLength(before) // (שמירת ההעדפות ברקע אינה בקשת נתונים)
  })

  test('לא נראה "מלא" כשהרשימה חלקית: באנר עם הסיבה בעברית ומאגרים, וכפתור ניסיון חוזר', async () => {
    const work = vi.fn(() => res(envelope(ITEMS, { partial: true, total: 40, reasons: [{ code: 'repo_cap', he: 'מאגר גדול מאוד: נטענו רק הפריטים הראשונים.', repos: ['otzaria'] }] })))
    const { user } = setup({ fetchImpl: makeApi({ work, prefs: () => res({ ok: true, rev: 4 }) }) })
    await table()
    expect(screen.getByText('הרשימה חלקית')).toBeInTheDocument()
    expect(screen.getByText(/מאגר גדול מאוד/)).toBeInTheDocument()
    expect(screen.getByText(/\(אוצריא\)/)).toBeInTheDocument()
    expect(screen.getByTestId('counts')).toHaveTextContent('ב-GitHub: 40')
    expect(screen.getByTestId('live-region')).toHaveTextContent('הרשימה חלקית')
    const n = work.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }))
    await waitFor(() => expect(work.mock.calls.length).toBeGreaterThan(n))
  })

  test('טעינה הדרגתית: פריטים מופיעים לפני שהסתיים, עם באנר "עדיין נטענת"', async () => {
    let release
    const gate = new Promise((r) => { release = r })
    const work = vi.fn(async (u) => {
      if (!u.searchParams.get('cursor')) return res(envelope([ITEMS[0]], { hasMore: true, next: 'c1', total: 3, reasons: [{ code: 'more_available', he: 'עוד' }] }))
      await gate
      return res(envelope([ITEMS[1], ITEMS[2]], { total: 3 }))
    })
    setup({ fetchImpl: makeApi({ work, prefs: () => res({ ok: true, rev: 4 }) }) })
    await table()
    expect(screen.getByText('הרשימה עדיין נטענת; חלק מהפריטים טרם הגיעו.')).toBeInTheDocument()
    expect(screen.getByTestId('counts')).toHaveTextContent('נטענו 1 מתוך 3')
    expect(screen.getByRole('button', { name: 'מרענן…' })).toHaveAttribute('aria-disabled', 'true')
    release()
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('מוצגים 3 מתוך 3'))
    expect(screen.queryByText('הרשימה עדיין נטענת; חלק מהפריטים טרם הגיעו.')).toBeNull()
  })

  test('רענון ידני שולח refresh=1; הודעת הגבלה של השרת מוצגת בעברית', async () => {
    let n = 0
    const work = vi.fn((_u) => {
      n += 1
      return res(envelope(ITEMS, n > 1 ? { partial: true, reasons: [{ code: 'refresh_throttled', he: 'x' }] } : {}))
    })
    const { fetchImpl, user } = setup({ fetchImpl: makeApi({ work, prefs: () => res({ ok: true, rev: 4 }) }) })
    await table()
    await user.click(screen.getByRole('button', { name: 'רענון' }))
    await waitFor(() => expect(fetchImpl.workCalls().some((c) => c.search.includes('refresh=1'))).toBe(true))
    expect(await screen.findByText(/בעוד כ-15 שניות/)).toBeInTheDocument()
    expect(screen.queryByText('הרשימה חלקית')).toBeNull()
  })
})

describe('שגיאות', () => {
  test.each([
    [401, 'צריך להתחבר מחדש'], [403, 'אין הרשאה'], [404, 'לא נמצא'], [429, 'הגענו למגבלת הבקשות של GitHub'], [502, 'GitHub אינו זמין כרגע'], [503, 'החיבור ל-GitHub אינו מוגדר'],
  ])('סטטוס %i', async (status, title) => {
    setup({ fetchImpl: makeApi({ work: () => res({ error: 'x', message: '' }, status, status === 429 ? { 'retry-after': '90' } : {}), prefs: () => res({ ok: true, rev: 4 }) }) })
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  test('שגיאה זמנית: "ניסיון חוזר" טוען מחדש ומציג את הרשימה', async () => {
    let fail = true
    const work = vi.fn((u) => (fail ? res({ error: 'github_unavailable', message: 'GitHub לא זמין' }, 502) : byRepo(ITEMS)(u)))
    const { user } = setup({ fetchImpl: makeApi({ work, prefs: () => res({ ok: true, rev: 4 }) }) })
    expect(await screen.findByRole('heading', { name: 'GitHub אינו זמין כרגע' })).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }))
    expect(await table()).toBeInTheDocument()
  })

  test('אופליין / רשת: הודעה ייעודית', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('/prefs')) return res({ ok: true, rev: 1 })
      throw new TypeError('Failed to fetch')
    })
    setup({ fetchImpl })
    expect(await screen.findByRole('heading', { name: 'אין חיבור לאינטרנט' })).toBeInTheDocument()
  })
})

describe('מצבים ריקים', () => {
  test('אין פריטים בכלל', async () => {
    setup({ fetchImpl: makeApi({ work: () => res(envelope([])), prefs: () => res({ ok: true, rev: 4 }) }) })
    expect(await screen.findByText('אין פריטים להצגה')).toBeInTheDocument()
  })

  test('סינון צר מדי: הודעה וניקוי מסננים מחזיר את הרשימה', async () => {
    const { user } = setup()
    await table()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzzz-לא-קיים' } })
    expect(await screen.findByText('אין פריטים שמתאימים לסינון')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'ניקוי כל המסננים' }))
    expect(await table()).toBeInTheDocument()
  })

  test('לא נבחרו מאגרים (?r=__none__): הודעה ובקשה לבחור, בלי פנייה לשרת', async () => {
    const { fetchImpl } = setup({ initialQuery: 'r=__none__' })
    expect(await screen.findByRole('heading', { name: 'לא נבחרו מאגרים' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'בחירת מאגרים' })).toBeInTheDocument()
    expect(fetchImpl.workCalls()).toHaveLength(0)
  })
})

describe('כתובת', () => {
  test('מסננים נכתבים לכתובת, ו"אחורה" משחזר אותם', async () => {
    const { user } = setup()
    await table()
    await user.click(screen.getByRole('radio', { name: 'הכול' }))
    await waitFor(() => expect(window.location.search).toContain('st=all'))
    await user.click(screen.getByRole('tab', { name: 'ממתינים לסיווג' }))
    await waitFor(() => expect(window.location.search).toContain('tab=triage'))
    expect(screen.getByRole('tab', { name: 'ממתינים לסיווג' })).toHaveAttribute('aria-selected', 'true')
    window.history.back()
    await waitFor(() => expect(screen.getByRole('tab', { name: 'כל האיסויים' })).toHaveAttribute('aria-selected', 'true'))
    expect(window.location.search).toContain('st=all')
    expect(screen.getByRole('radio', { name: 'הכול' })).toHaveAttribute('aria-checked', 'true')
  })

  test('נפתח מכתובת עם מסננים: ?tab, ?q ו-?st מוחלים', async () => {
    setup({ initialQuery: 'tab=done&st=closed&q=%D7%91%D7%90%D7%92' })
    expect(await screen.findByRole('tab', { name: 'הושלמו' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('searchbox')).toHaveValue('באג')
    expect(screen.getByRole('radio', { name: 'סגורים' })).toHaveAttribute('aria-checked', 'true')
  })

  test('קישור לשיתוף: בלי מאגרים פרטיים', async () => {
    const writeText = vi.fn(async () => {})
    const { user } = setup({ initialQuery: 'r=otzaria,secret-ish', viewer: { login: 'dana' } })
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true }) // אחרי userEvent.setup (שמחליף את clipboard)
    await table()
    await user.click(screen.getByRole('button', { name: /העתקת קישור לשיתוף/ }))
    expect(writeText).toHaveBeenCalledTimes(1)
    const url = writeText.mock.calls[0][0]
    expect(url).toContain('r=otzaria')
    expect(url).not.toContain('secret')
    expect(await screen.findByText('הקישור הועתק ללוח.')).toBeInTheDocument()
  })
})

describe('בורר מאגרים והעדפות', () => {
  test('החלת בחירה טוענת מחדש רק את המאגרים שנבחרו, ונשמרת כ"הסינון האחרון" אחרי השהיה (עם baseRev)', async () => {
    const prefs = vi.fn(() => res({ ok: true, rev: 4 }))
    const fetchImpl = makeApi({ work: byRepo(ITEMS), prefs })
    const { user } = setup({ fetchImpl })
    await table()
    await user.click(screen.getByRole('button', { name: /בחירת מאגרים/ }))
    const dialog = screen.getByRole('dialog', { name: 'בחירת מאגרים' })
    await user.click(within(dialog).getByRole('button', { name: 'ניקוי הבחירה' }))
    await user.click(within(dialog).getByRole('checkbox', { name: /ספריית אוצריא/ }))
    await user.click(within(dialog).getByRole('button', { name: /החלת הבחירה \(1 מאגרים\)/ }))
    await waitFor(() => expect(fetchImpl.workCalls().at(-1).search).toContain('repos=otzaria-library'))
    expect(fetchImpl.workCalls().at(-1).search).not.toContain('otzaria%2C')
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('מוצגים 1 מתוך 1'))
    // אחרי ההשהיה — PUT עם baseRev והסינון
    await waitFor(() => expect(fetchImpl.calls.some((c) => c.method === 'PUT')).toBe(true), { timeout: 4000 })
    const put = JSON.parse(fetchImpl.calls.find((c) => c.method === 'PUT').body)
    expect(put.baseRev).toBe(3)
    expect(put.prefs.lastFilter).toMatchObject({ kind: 'issues' })
    expect(put.prefs.lastFilter.query).toContain('r=otzaria-library')
  })

  test('מועדף מהבורר נשמר דרך ה-API', async () => {
    const fetchImpl = makeApi({ work: byRepo(ITEMS), prefs: () => res({ ok: true, rev: 4 }) })
    const { user } = setup({ fetchImpl })
    await table()
    await user.click(screen.getByRole('button', { name: /בחירת מאגרים/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /סימון אוצריא כמועדף/ }))
    await waitFor(() => expect(fetchImpl.calls.some((c) => c.method === 'PUT')).toBe(true), { timeout: 4000 })
    expect(JSON.parse(fetchImpl.calls.find((c) => c.method === 'PUT').body).prefs.favorites).toEqual(['otzaria'])
  })

  test('התנגשות 409: הודעה בעברית עם שתי אפשרויות', async () => {
    const current = { prefs: { ...emptyPrefs(), favorites: ['x-repo'] }, rev: 8 }
    const fetchImpl = makeApi({ work: byRepo(ITEMS), prefs: () => res({ error: 'conflict', current }, 409) })
    const { user } = setup({ fetchImpl })
    await table()
    await user.click(screen.getByRole('button', { name: /בחירת מאגרים/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /סימון אוצריא כמועדף/ }))
    expect(await screen.findByText('ההעדפות עודכנו במכשיר או בלשונית אחרת', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'טעינת הגרסה השמורה' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'שמירת מה שיש כאן' })).toBeInTheDocument()
  })

  test('נפתח מ"הסינון האחרון" כשהכתובת בלי פרמטרים', async () => {
    const initialPrefs = { prefs: { ...emptyPrefs(), lastFilter: { kind: 'prs', query: 'st=all' } }, rev: 2 }
    setup({ initialPrefs })
    expect(await screen.findByRole('tab', { name: 'כל ה-PRs' })).toHaveAttribute('aria-selected', 'true')
    expect(window.location.search).toContain('tab=prs')
    expect(window.location.search).toContain('st=all')
  })

  test('תצוגה שמורה: שמירה ושחזור', async () => {
    const fetchImpl = makeApi({ work: byRepo(ITEMS), prefs: () => res({ ok: true, rev: 4 }) })
    const { user } = setup({ fetchImpl, initialQuery: 'q=%D7%91%D7%90%D7%92' })
    await table()
    await user.click(screen.getByRole('button', { name: /תצוגות שמורות/ }))
    const d = within(screen.getByRole('dialog', { name: 'תצוגות שמורות' }))
    await user.type(d.getByLabelText('שם התצוגה'), 'הבאגים')
    await user.click(d.getByRole('button', { name: 'שמירה' }))
    await waitFor(() => expect(fetchImpl.calls.some((c) => c.method === 'PUT')).toBe(true), { timeout: 4000 })
    const saved = JSON.parse(fetchImpl.calls.find((c) => c.method === 'PUT').body).prefs.savedViews
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ name: 'הבאגים', kind: 'issues' })
    expect(saved[0].query).toContain('q=')
  })
})

describe('פרטים, מקלדת ונגישות', () => {
  test('Enter על כותרת פותח חלונית פרטים; Esc סוגר והפוקוס חוזר', async () => {
    const { user } = setup({ viewer: { login: 'dana', canWrite: true } })
    await table()
    const opener = screen.getByRole('button', { name: /באג בחיפוש/ })
    opener.focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).getByTestId('panel')).toHaveTextContent('פרטי otzaria#1 / dana')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  test('כל הפקדים נגישים בשם: חיפוש, מצב, קיבוץ, לשוניות, טבלה; אזור חי לתוצאות', async () => {
    setup()
    await table()
    expect(screen.getByRole('searchbox')).toHaveAccessibleName(/חיפוש בפריטים/)
    expect(screen.getByRole('radiogroup', { name: 'מצב הפריטים' })).toBeInTheDocument()
    expect(screen.getByLabelText('קיבוץ')).toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby')
    expect(screen.getByTestId('live-region')).toHaveAttribute('aria-live', 'polite')
  })

  test('מקלדת: Tab מגיע לכפתור הכותרת של הפריט הראשון', async () => {
    const { user } = setup()
    await table()
    let reached = false
    for (let i = 0; i < 40 && !reached; i += 1) {
      await user.tab()
      reached = document.activeElement?.hasAttribute?.('data-item-key')
    }
    expect(reached).toBe(true)
  })
})

describe('מסך צר (כרטיסים)', () => {
  test('בטלפון: כרטיסים ולא טבלה, ופתיחת פרטים מהכרטיס', async () => {
    mockDesktop(false)
    const { user } = setup()
    expect(await screen.findAllByRole('article')).toHaveLength(3)
    expect(screen.queryByRole('table')).toBeNull()
    await user.click(screen.getByRole('button', { name: /ספר חסר/ }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('לשוניות אישיות', () => {
  const mineTasks = [
    makeItem({ number: 11, title: 'משימה שלי א', assignees: ['dana'], mine: { relations: ['assigned'], waitingOnMe: null, inferred: false } }),
    makeItem({ number: 12, title: 'משימה שלי ב', assignees: ['dana'], blocked: true, mine: { relations: ['assigned'], waitingOnMe: { code: 'issue-info', he: 'ממתין למידע ממני (פתחתי את הפריט)', inferred: false }, inferred: false } }),
  ]
  const views = [
    { id: 'all', label: 'כל המשימות שלי', count: 2, filters: {} },
    { id: 'waitingOnMe', label: 'ממתינות לפעולה שלי', count: 1, filters: {} },
    { id: 'blocked', label: 'חסומות', count: 1, filters: { blocked: true } },
  ]
  const mineApi = (extra = {}) => makeApi({
    work: byRepo(ITEMS),
    mine: (u) => {
      const view = u.searchParams.get('view')
      if (view === 'tasks') return res(envelope(mineTasks, { view: 'tasks', me: { login: 'dana', id: 5 }, views, ...extra }))
      if (view === 'free') return res(envelope([], { view: 'free', groups: [] }))
      return res(envelope([]))
    },
    prefs: () => res({ ok: true, rev: 4 }),
  })

  test('בלי חשבון מקושר: הנחיה לקשר חשבון (עם קישור), ובלי פנייה ל-/mine', async () => {
    const fetchImpl = mineApi()
    const { user } = setup({ fetchImpl, viewer: { login: null } })
    await table()
    await user.click(screen.getByRole('tab', { name: 'המשימות שלי' }))
    expect(await screen.findByText('צריך לקשר חשבון GitHub')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'קישור חשבון GitHub' })).toHaveAttribute('href', '/library/dashboard')
    expect(fetchImpl.mineCalls()).toHaveLength(0)
    expect(screen.queryByRole('table')).toBeNull()
  })

  test('השרת מחזיר needsIdentity (למשל קישור שנותק): מוצגת הודעת השרת במקום רשימה ריקה', async () => {
    const fetchImpl = makeApi({ work: byRepo(ITEMS), mine: () => res(envelope([], { needsIdentity: true, message: 'קשרו חשבון GitHub באזור האישי (הודעת שרת).' })), prefs: () => res({ ok: true, rev: 4 }) })
    setup({ fetchImpl, viewer: { login: 'dana' }, initialQuery: 'tab=my-tasks' })
    expect(await screen.findByText(/הודעת שרת/)).toBeInTheDocument()
    expect(screen.queryByText('אין פריטים להצגה')).toBeNull()
  })

  test('המשימות שלי: view=tasks, תתי-תצוגות עם מונים, סינון מקומי וכתובת (sv), עמודת "הקשר אליי"', async () => {
    const fetchImpl = mineApi()
    const { user } = setup({ fetchImpl, viewer: { login: 'dana' }, initialQuery: 'tab=my-tasks' })
    const t = await screen.findByRole('table', { name: 'המשימות שלי' })
    expect(fetchImpl.mineCalls()[0].search).toBe('?view=tasks')
    expect(fetchImpl.workCalls()).toHaveLength(0)
    expect(within(t).getAllByRole('row')).toHaveLength(3)
    expect(within(t).getByRole('columnheader', { name: /הקשר אליי/ })).toBeInTheDocument()
    expect(within(t).getAllByText('משויך אליי', { exact: false }).length).toBeGreaterThan(0)
    // אין בורר מצב (פתוחים בלבד) והבורר מנוטרל
    expect(screen.queryByRole('radiogroup', { name: 'מצב הפריטים' })).toBeNull()
    expect(screen.getByRole('button', { name: /כל הארגון, לפי החשבון המקושר/ })).toBeDisabled()
    const calls = fetchImpl.mineCalls().length
    await user.click(screen.getByRole('button', { name: /ממתינות לפעולה שלי \(1\)/ }))
    expect(screen.getByRole('button', { name: /ממתינות לפעולה שלי/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /משימה שלי א/ })).toBeNull()
    expect(screen.getByRole('button', { name: /משימה שלי ב/ })).toBeInTheDocument()
    expect(window.location.search).toContain('sv=waitingOnMe')
    expect(screen.getByText(/ממתין לי: ממתין למידע ממני/)).toBeInTheDocument()
    expect(fetchImpl.mineCalls()).toHaveLength(calls)
    // תת-תצוגה עם מסנן משלה (חסומות)
    await user.click(screen.getByRole('button', { name: /^חסומות/ }))
    expect(window.location.search).toContain('bl=1')
    expect(screen.getByRole('button', { name: /משימה שלי ב/ })).toBeInTheDocument()
    // חזרה ל"כל המשימות שלי" מסירה את מסנן החסומות של התת-תצוגה
    await user.click(screen.getByRole('button', { name: /כל המשימות שלי/ }))
    expect(window.location.search).not.toContain('bl=1')
    expect(screen.getByRole('button', { name: /משימה שלי א/ })).toBeInTheDocument()
  })

  test('ה-PR שלי: view=prs; מאגרים שבאחריותי מוצגים תמיד כ"לפי פעילות, לא רשמי"', async () => {
    const prs = [makeItem({ kind: 'pr', number: 21, title: 'ה-PR שלי', mine: { relations: ['authored'], waitingOnMe: null, inferred: false } })]
    const fetchImpl = makeApi({
      mine: () => res(envelope(prs, { view: 'prs', views: [{ id: 'all', label: 'כל ה-PR שלי', count: 1, filters: {} }], myRepos: [{ repo: 'otzaria', repoHe: 'אוצריא', basis: 'activity', basisHe: 'לפי פעילות אחרונה (לא רשמי)', inferred: true }] })),
      prefs: () => res({ ok: true, rev: 4 }),
    })
    setup({ fetchImpl, viewer: { login: 'dana' }, initialQuery: 'tab=my-prs' })
    await screen.findByRole('table', { name: 'ה-PRs שלי' })
    expect(fetchImpl.mineCalls()[0].search).toBe('?view=prs')
    const panel = screen.getByRole('region', { name: /המאגרים שבאחריותך/ })
    expect(within(panel).getByText('לפי פעילות, לא רשמי', { exact: false })).toBeInTheDocument()
    expect(within(panel).getByText('לפי פעילות אחרונה (לא רשמי)')).toBeInTheDocument()
  })

  test('משימות פנויות: view=free, קבוצות עם מונים ורמז, סינון לפי קבוצה, והערת "לא פנויות"', async () => {
    const free = [
      makeItem({ number: 31, title: 'פנויה א', free: { free: true, group: 'ready', label: 'מוכנות לפיתוח', hint: 'מוגדרות וברורות' } }),
      makeItem({ number: 32, title: 'פנויה ב', free: { free: true, group: 'starter', label: 'משימות למתחילים', hint: 'למי שמתחיל' } }),
    ]
    const fetchImpl = makeApi({
      mine: () => res(envelope(free, {
        view: 'free', groups: [{ id: 'ready', label: 'מוכנות לפיתוח', hint: 'מוגדרות וברורות, בלי אחראי — אפשר לקחת.', count: 1 }, { id: 'starter', label: 'משימות למתחילים', hint: 'מתאימות למי שמתחיל', count: 1 }],
        excluded: { count: 3, byReason: [{ reason: 'assigned', he: 'כבר משויך', count: 3 }] },
      })),
      prefs: () => res({ ok: true, rev: 4 }),
    })
    const { user } = setup({ fetchImpl, initialQuery: 'tab=free' })
    await screen.findByRole('table', { name: 'משימות פנויות' })
    expect(fetchImpl.mineCalls()[0].search).toBe('?view=free')
    expect(screen.getByText(/3 משימות בלי אחראי לא נחשבות פנויות: כבר משויך \(3\)/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /משימות למתחילים \(1\)/ }))
    expect(screen.getByText('מתאימות למי שמתחיל')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /פנויה א/ })).toBeNull()
    expect(screen.getByRole('button', { name: /פנויה ב/ })).toBeInTheDocument()
    expect(window.location.search).toContain('sv=starter')
    expect(fetchImpl.mineCalls()).toHaveLength(1)
  })

  test('המאגרים שבאחריותי: קודם view=repos, ואז הפריטים של אותם מאגרים בלבד', async () => {
    const fetchImpl = makeApi({
      work: byRepo(ITEMS),
      mine: () => res(envelope([], { view: 'repos', myRepos: [{ repo: 'otzaria-library', repoHe: 'ספריית אוצריא', basis: 'catalog', basisHe: 'מתחזק לפי הקטלוג (לא רשמי)', inferred: true, openIssues: 5, openPrs: 1 }] })),
      prefs: () => res({ ok: true, rev: 4 }),
    })
    setup({ fetchImpl, viewer: { login: 'dana' }, initialQuery: 'tab=my-repos' })
    await screen.findByRole('table', { name: 'המאגרים שבאחריותי' })
    expect(fetchImpl.mineCalls()[0].search).toBe('?view=repos')
    expect(fetchImpl.workCalls()[0].search).toContain('repos=otzaria-library')
    expect(screen.getByText(/5 משימות פתוחות · 1 PR פתוחים/)).toBeInTheDocument()
    expect(screen.getByText('מתחזק לפי הקטלוג (לא רשמי)')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })

  test('המאגרים שבאחריותי: אין מאגרים — הסבר ולא רשימה ריקה', async () => {
    const fetchImpl = makeApi({ mine: () => res(envelope([], { view: 'repos', myRepos: [] })), prefs: () => res({ ok: true, rev: 4 }) })
    setup({ fetchImpl, viewer: { login: 'dana' }, initialQuery: 'tab=my-repos' })
    expect(await screen.findByText('אין מאגרים שמשויכים אליך')).toBeInTheDocument()
    expect(fetchImpl.workCalls()).toHaveLength(0)
  })

  test('שגיאה בנתיב "שלי" (429) — הודעה ייעודית', async () => {
    const fetchImpl = makeApi({ mine: () => res({ error: 'rate_limited', message: 'מגבלה' }, 429), prefs: () => res({ ok: true, rev: 4 }) })
    setup({ fetchImpl, viewer: { login: 'dana' }, initialQuery: 'tab=my-tasks' })
    expect(await screen.findByRole('heading', { name: 'הגענו למגבלת הבקשות של GitHub' })).toBeInTheDocument()
  })
})
