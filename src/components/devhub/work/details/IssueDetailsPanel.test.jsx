// חלונית פרטי משימה: נגישות (dialog, Esc, חזרת פוקוס), גוף בטוח, הרשאות (מה מוצג ומה מוסבר), תגובות עצלות, דיווח למורשה בלבד,
// זרימת פעולות (expected, idempotency, התנגשות עם שמירת טיוטה, תצוגה מקדימה בלבד, תפיסה שאבדה, תוצאה לא ודאית) — fetch מדומה, בלי כתיבה אמיתית.
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createFetch, makeDetails } from '@/components/devhub/work/actions/testKit'
import { makeItem } from '@/lib/workhub/testing'
import IssueDetailsPanel from './IssueDetailsPanel'

const listItem = makeItem({ repo: 'otzaria', repoHe: 'אוצריא', number: 7, title: 'באג בחיפוש', labels: ['bug'] })
const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/
// העץ גדול (מגירה מלאה): שאילתות role איטיות ב-jsdom, ולכן זמן נדיב
vi.setConfig({ testTimeout: 40_000 })

function setup({ details = makeDetails(), fetchMock, item = listItem, viewer = { login: 'ypl', canWrite: true }, onChanged = vi.fn(), onClose = vi.fn(), ...kit } = {}) {
  const f = fetchMock || createFetch({ details, ...kit })
  vi.stubGlobal('fetch', f)
  const user = userEvent.setup()
  const view = render(<IssueDetailsPanel item={item} viewer={viewer} onClose={onClose} onChanged={onChanged} />)
  return { f, user, onChanged, onClose, ...view }
}
const dialog = () => screen.getByRole('dialog', { name: 'באג בחיפוש' })
const ready = () => screen.findByText('פעולות', { selector: 'h3' })

describe('IssueDetailsPanel', () => {
  beforeEach(() => { vi.useRealTimers() })
  afterEach(() => { vi.unstubAllGlobals() })

  test('דיאלוג מתויג עם כותרת, גוף Markdown, היסטוריה וקישור ל-GitHub', async () => {
    setup()
    expect(dialog()).toHaveAttribute('aria-modal', 'true')
    expect(await screen.findByText('מודגש')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'היסטוריית שינויים' })).toBeInTheDocument()
    expect(screen.getByText('נוספה התווית "bug"')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /פתיחה ב-GitHub/ })).toHaveAttribute('href', listItem.url)
  })

  test('Esc סוגר (onClose), והפוקוס חוזר למי שפתח', async () => {
    const onClose = vi.fn()
    function Host() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>פתיחה</button>
          {open && <IssueDetailsPanel item={listItem} viewer={{ login: 'ypl' }} onClose={() => { onClose(); setOpen(false) }} />}
        </>
      )
    }
    vi.stubGlobal('fetch', createFetch({ details: makeDetails() }))
    const user = userEvent.setup()
    render(<Host />)
    const opener = screen.getByRole('button', { name: 'פתיחה' })
    await user.click(opener)
    await screen.findByText('מודגש')
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(opener).toHaveFocus())
  })

  test('בזמן הטעינה מוצגת השורה מהרשימה, ובסיום — הפרטים הטריים', async () => {
    setup()
    expect(dialog()).toBeInTheDocument()
    expect(screen.getByText('טוען את שאר הפרטים…')).toBeInTheDocument()
    await ready()
    expect(screen.queryByText('טוען את שאר הפרטים…')).toBeNull()
  })

  test('כשל בטעינה (404) — הודעה בעברית וניסיון חוזר', async () => {
    const { user, f } = setup({ detailsStatus: 404 })
    expect(await screen.findByText(/לא נמצאה, או שאין לך גישה אליה/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }))
    await waitFor(() => expect(f.detailsCalls().length).toBe(2))
  })

  test('גוף עוין אינו מוזרק: בלי script, בלי img, קישור javascript: אינו קישור, וקישור רגיל נפתח עם noopener', async () => {
    const text = '<script>window.__xss=1</script>\n\n[לחיצה](javascript:alert(1)) <img src=x onerror="window.__xss=2"> ![פיקסל](https://evil.example/p.png) [תקין](https://example.com/a)'
    setup({ details: makeDetails({ body: { text, truncated: false } }) })
    await screen.findByText(/לחיצה/)
    const d = dialog()
    expect(d.querySelector('script')).toBeNull()
    expect(d.querySelector('img')).toBeNull()
    expect(screen.queryByRole('link', { name: /לחיצה/ })).toBeNull()
    expect(window.__xss).toBeUndefined()
    const ok = screen.getByRole('link', { name: /תקין/ })
    expect(ok).toHaveAttribute('target', '_blank')
    expect(ok.getAttribute('rel')).toMatch(/noopener/)
    // תמונה לא נטענת — רק קישור פתיחה
    expect(screen.getByRole('link', { name: /\[תמונה: פיקסל\]/ })).toHaveAttribute('href', 'https://evil.example/p.png')
  })

  test('צופה בלי הרשאה: אין טפסי פעולה, הסיבות בעברית, ואין קטע דיווח', async () => {
    const details = makeDetails({
      available: [], viewer: { login: null, hasRole: false, permission: null }, report: null,
      unavailable: [{ id: 'set-labels', reason: 'הפעולות פתוחות למפתחים ולמנהל כללי בלבד' }, { id: 'assign', reason: 'כדי לבצע פעולה צריך חשבון GitHub מקושר' }],
    })
    const { user } = setup({ details, viewer: { login: null, canWrite: false } })
    await ready()
    expect(screen.queryByRole('button', { name: 'שמירת תוויות' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'שיוך עצמי' })).toBeNull()
    expect(screen.getByText('אין לך פעולות זמינות על המשימה הזו')).toBeInTheDocument()
    await user.click(screen.getByText(/פעולות שאינן זמינות לך \(2\)/))
    expect(screen.getByText(/הפעולות פתוחות למפתחים ולמנהל כללי בלבד/)).toBeVisible()
    expect(screen.getByText(/צריך חשבון GitHub מקושר/)).toBeVisible()
    expect(screen.queryByText('דיווח מהתוכנה ואבחון')).toBeNull()
  })

  test('הפעולות מוצגות רק לפי availableActions', async () => {
    setup({ details: makeDetails({ available: ['set-labels', 'assign-self'] }) })
    await ready()
    expect(screen.getByRole('button', { name: 'שמירת תוויות' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'שיוך עצמי' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'עדיפות' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'העברה' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'קח לטיפולי' })).toBeNull()
  })

  test('הפעולות הישירות כבויות באתר — הסבר, בלי טפסים', async () => {
    setup({ details: makeDetails({ available: [], writeMode: { actionsEnabled: false, dryRun: true } }) })
    await ready()
    expect(screen.getByText('הפעולות הישירות כבויות באתר')).toBeInTheDocument()
    expect(screen.queryByText('תצוגה מקדימה בלבד — לא נכתב ל-GitHub')).toBeNull()
  })

  test('קטע הדיווח והאבחון מוצג כשהשרת החזיר אותו (מורשה), בלי מייל', async () => {
    const report = { count: 1, items: [{ reportId: 'r-1', product: 'otzaria', appVersion: '0.9.98', platform: 'windows', createdAt: '2026-11-01T10:00:00Z', adminUrl: '/library/admin/app-reports/r-1', files: [{ kind: 'diagnostics', size: 2048, label: 'אבחון (diagnostics.json)' }] }] }
    setup({ details: makeDetails({ report }) })
    const link = await screen.findByRole('link', { name: 'מסך הדיווח המקורי' })
    expect(link).toHaveAttribute('href', '/library/admin/app-reports/r-1')
    expect(screen.getByText(/אבחון \(diagnostics.json\) \(2 KB\)/)).toBeInTheDocument()
  })

  test('תגובות: לא נטענות עד לחיצה; טעינה עצלה בעמודים ו"טען עוד"', async () => {
    const page = (id, body, next) => ({ items: [{ id, author: 'dana', bot: false, association: 'MEMBER', at: '2026-11-02T10:00:00Z', url: null, minimized: false, edited: false, body: { text: body, truncated: false } }], total: 2, next })
    const { user, f } = setup({ comments: [page('c1', 'תגובה ראשונה', 'cur1'), page('c2', 'תגובה שנייה', null)] })
    await ready()
    expect(f.calls.some((c) => c.url.includes('part=comments'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'הצגת התגובות' }))
    expect(await screen.findByText('תגובה ראשונה')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'טען עוד תגובות' }))
    expect(await screen.findByText('תגובה שנייה')).toBeInTheDocument()
    expect(f.calls.filter((c) => c.url.includes('part=comments')).at(-1).url).toContain('cursor=cur1')
    expect(screen.getByText('הוצגו כל התגובות (2).')).toBeInTheDocument()
  })

  test('קשרים: משימת אב, תתי-משימות עם התקדמות וחסימות', async () => {
    const relations = {
      parent: { key: 'otzaria#1', repo: 'otzaria', number: 1, title: 'אב', state: 'open' },
      subIssues: { total: 4, completed: 1, truncated: false, items: [{ key: 'otzaria-library#5', repo: 'otzaria-library', number: 5, title: 'תת', state: 'open', progress: null }] },
      blockedBy: [{ key: 'otzaria#9', repo: 'otzaria', number: 9, title: 'חוסם', state: 'open' }], blocking: [], truncated: false,
    }
    setup({ details: makeDetails({ relations }) })
    expect(await screen.findByText(/הושלמו 1 מתוך 4 \(25%\)/)).toBeInTheDocument()
    expect(screen.getAllByText('otzaria#1').length).toBeGreaterThan(0)
    expect(screen.getByText('חסומה בידי')).toBeInTheDocument()
    expect(screen.getByText('otzaria#9')).toBeInTheDocument()
  })
})

describe('IssueDetailsPanel: זרימת פעולות', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const addEnhancement = async (user) => {
    await user.click(await screen.findByRole('checkbox', { name: /enhancement/ }))
    await user.click(screen.getByRole('button', { name: 'שמירת תוויות' }))
  }

  test('כתיבה אמיתית: expected + מפתח idempotency, "בוצע ב-GitHub", onChanged פעם אחת, רענון מהשרת, ועדכון התצוגה רק אחרי אישור', async () => {
    const after = makeDetails({ item: { labels: ['bug', 'enhancement'] } })
    let served = 0
    const { user, f, onChanged } = setup({ details: () => (served++ === 0 ? makeDetails() : after) , actions: () => ({ status: 200, body: { ok: true, result: 'done', message: 'בוצע.', done: ['הוספת תוויות'] } }) })
    await ready()
    expect(within(screen.getByRole('region', { name: 'סיכום' })).queryByText('enhancement')).toBeNull()
    await addEnhancement(user)
    expect(await screen.findByText('בוצע')).toBeInTheDocument()
    expect(screen.getByText('בוצע ב-GitHub.')).toBeInTheDocument()
    const [post] = f.posts()
    expect(post).toMatchObject({ action: 'set-labels', repo: 'otzaria', number: 7, expected: ['bug'], add: ['enhancement'], remove: [], dryRun: false })
    expect(post.idempotencyKey).toMatch(KEY_RE)
    expect(onChanged).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(f.detailsCalls().at(-1).url).toContain('refresh=1'))
    // התצוגה (תג בסיכום) מתעדכנת רק אחרי הכתיבה המאושרת
    expect(within(screen.getByRole('region', { name: 'סיכום' })).getByText('enhancement')).toBeInTheDocument()
  })

  test('תצוגה מקדימה בלבד (dry-run): נאמר במפורש, אין "בוצע", onChanged לא נקרא, והתצוגה לא משתנה', async () => {
    const { user, onChanged } = setup({
      details: makeDetails({ writeMode: { actionsEnabled: true, dryRun: true } }),
      actions: () => ({ status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד', plan: [{ kind: 'rest', description: 'הוספת תוויות: enhancement' }] } }),
    })
    await ready()
    // מצב הדגמה מוצג תמיד, עוד לפני שלוחצים
    expect(screen.getAllByText('תצוגה מקדימה בלבד — לא נכתב ל-GitHub').length).toBeGreaterThan(0)
    await addEnhancement(user)
    expect(await screen.findByText('הוספת תוויות: enhancement')).toBeInTheDocument()
    expect(screen.queryByText('בוצע ב-GitHub.')).toBeNull()
    expect(screen.queryByText('בוצע')).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
    // ה-badge בסיכום לא קיבל את התווית שלא נכתבה
    expect(within(screen.getByRole('region', { name: 'סיכום' })).queryByText('enhancement')).toBeNull()
  })

  test('התנגשות (409): הודעה בעברית, הטיוטה נשמרת ברענון, וה-expected החדש נשלח בניסיון הבא', async () => {
    const fresh = makeDetails({ item: { labels: ['bug', 'docs'] }, expected: { 'set-labels': ['bug', 'docs'] }, repoMeta: { labels: [{ name: 'bug', color: null }, { name: 'docs', color: null }, { name: 'enhancement', color: null }], labelsTruncated: false, milestones: [], milestonesTruncated: false, protectedLabels: [] } })
    let served = 0
    let posts = 0
    const { user, f, onChanged } = setup({
      details: () => (served++ === 0 ? makeDetails() : fresh),
      actions: () => (posts++ === 0 ? { status: 409, body: { ok: false, error: 'conflict', message: 'הערך שונה', current: ['bug', 'docs'] } } : { status: 200, body: { ok: true, result: 'done', message: 'בוצע.' } }),
    })
    await ready()
    await addEnhancement(user)
    expect(await screen.findByText('מישהו שינה את זה בינתיים')).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
    const refresh = screen.getByRole('button', { name: /רענון הנתונים/ })
    await user.click(refresh)
    await waitFor(() => expect(f.detailsCalls().at(-1).url).toContain('refresh=1'))
    // התווית החדשה (docs) מופיעה מהמצב הטרי, והבחירה של המשתמש (enhancement) נשמרה
    expect(await screen.findByRole('checkbox', { name: /docs/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /enhancement/ })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'שמירת תוויות' }))
    await waitFor(() => expect(f.posts()).toHaveLength(2))
    const [first, second] = f.posts()
    expect(first.expected).toEqual(['bug'])
    expect(second.expected).toEqual(['bug', 'docs'])
    expect(second.add).toEqual(['enhancement'])
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
  })

  test('"קח לטיפולי": תפיסה שאבדה בתחרות — ההודעה והתופס מוצגים, בלי "בוצע" ובלי onChanged', async () => {
    const { user, onChanged, f } = setup({
      details: makeDetails({ available: ['claim-task'] }),
      actions: () => ({ status: 409, body: { ok: false, error: 'claim_lost', message: 'מישהו אחר תפס את המשימה רגע לפניך — היא לא נשמרה על שמך.', holder: 'dana' } }),
    })
    await user.click(await screen.findByRole('button', { name: 'קח לטיפולי' }))
    expect(await screen.findByText(/מישהו אחר תפס את המשימה רגע לפניך/)).toBeInTheDocument()
    expect(screen.getByText('המשימה כבר נתפסה')).toBeInTheDocument()
    expect(screen.getByText(/התופס הנוכחי/)).toHaveTextContent('@dana')
    expect(onChanged).not.toHaveBeenCalled()
    expect(f.posts()[0]).toMatchObject({ action: 'claim-task', expected: null })
  })

  test('תפיסה מוצלחת: מוצגת כרישום באתר ולא כשיוך ב-GitHub', async () => {
    const claimed = makeDetails({ available: ['release-task'], item: { claim: { by: 'ypl', at: '2026-11-29T10:00:00Z', source: 'claim' } }, viewer: { login: 'ypl', hasRole: true, permission: 'read' } })
    let served = 0
    const { user, onChanged } = setup({ details: () => (served++ === 0 ? makeDetails({ available: ['claim-task'], viewer: { login: 'ypl', hasRole: true, permission: 'read' } }) : claimed) })
    await user.click(await screen.findByRole('button', { name: 'קח לטיפולי' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/רישום באתר, לא שיוך ב-GitHub/)).toBeInTheDocument()
  })

  test('תוצאה לא ודאית (אין חיבור): "שליחה חוזרת" שולחת באותו מפתח idempotency, ואינה מצהירה על הצלחה', async () => {
    let n = 0
    // נפילת רשת בבקשה הראשונה: ה-fetch עצמו נכשל (אין תשובה), ובשנייה השרת עונה
    const fetchMock = createFetch({ details: makeDetails({ available: ['assign-self'] }), actions: () => { n += 1; if (n === 1) throw new Error('network'); return { status: 200, body: { ok: true, result: 'done', message: 'בוצע.' } } } })
    const { user } = setup({ fetchMock })
    await user.click(await screen.findByRole('button', { name: 'שיוך עצמי' }))
    expect(await screen.findByText('לא ידוע אם הפעולה הושלמה')).toBeInTheDocument()
    expect(screen.queryByText('בוצע ב-GitHub.')).toBeNull()
    await user.click(screen.getByRole('button', { name: /שליחה חוזרת/ }))
    await waitFor(() => expect(fetchMock.posts()).toHaveLength(2))
    const [a, b] = fetchMock.posts()
    expect(b.idempotencyKey).toBe(a.idempotencyKey)
    expect(b).toEqual(a) // אותו גוף בדיוק: מפתח זהה עם גוף שונה היה נדחה בשרת
  })

  test('מפתח idempotency חדש לכל לחיצה', async () => {
    const { user, f } = setup({ details: makeDetails({ available: ['assign-self'] }), actions: () => ({ status: 200, body: { ok: true, result: 'noop', message: 'כבר כזה' } }) })
    const btn = await screen.findByRole('button', { name: 'שיוך עצמי' })
    await user.click(btn)
    await screen.findByText('אין שינוי')
    await user.click(btn)
    await waitFor(() => expect(f.posts()).toHaveLength(2))
    const keys = f.posts().map((p) => p.idempotencyKey)
    expect(keys[0]).not.toBe(keys[1])
    expect(keys.every((k) => KEY_RE.test(k))).toBe(true)
  })

  test('מחסום הרשאה: סירוב 403 מהשרת מוצג כסירוב, לא כהצלחה', async () => {
    const { user, onChanged } = setup({ details: makeDetails({ available: ['assign-self'] }), actions: () => ({ status: 403, body: { ok: false, error: 'github_permission', message: 'לחשבון ה-GitHub המקושר אין הרשאה מספיקה במאגר הזה.' } }) })
    await user.click(await screen.findByRole('button', { name: 'שיוך עצמי' }))
    expect(await screen.findByText('אין הרשאה')).toBeInTheDocument()
    expect(screen.getByText(/אין הרשאה מספיקה במאגר הזה/)).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  test('PR: רק פעולות PR — טיוטה ובקשת סקירה, והבקשה נושאת את מצב הטיוטה כ-expected', async () => {
    const item = makeItem({ kind: 'pr', repo: 'otzaria', repoHe: 'אוצריא', number: 9, title: 'באג בחיפוש', draft: true, labels: [], requestedReviewers: [] })
    const details = makeDetails({ item, available: ['set-pr-labels', 'request-reviewer', 'toggle-pr-draft'], expected: { 'toggle-pr-draft': 'draft', 'request-reviewer': [] } })
    const { user, f } = setup({ item, details })
    await ready()
    expect(screen.getByRole('heading', { name: 'בקשת סקירה' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'קח לטיפולי' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'העברה' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'סימון כמוכן לסקירה' }))
    await waitFor(() => expect(f.posts()).toHaveLength(1))
    expect(f.posts()[0]).toMatchObject({ action: 'toggle-pr-draft', repo: 'otzaria', number: 9, value: 'ready', expected: 'draft' })
  })
})
