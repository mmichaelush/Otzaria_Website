// שלוש הפעולות בין מאגרים (העברה, שכפול, פיצול): הסבר, תצוגה מקדימה, אישור, תוצאה; סירוב ברור ליעד בלי Issues (בלי להציע להפעיל),
// מצב תצוגה בלבד, התנגשות, וכשל חלקי עם "נסו שוב רק את החסרים". fetch מדומה — אין כתיבה אמיתית.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import IssueDetailsPanel from '@/components/devhub/work/details/IssueDetailsPanel'
import { makeItem } from '@/lib/workhub/testing'
import { createFetch, makeDetails } from '../testKit'

vi.setConfig({ testTimeout: 60_000 })
const item = makeItem({ repo: 'otzaria', repoHe: 'אוצריא', number: 7, title: 'באג בחיפוש', labels: ['bug'] })
const GH = 'https://github.com/Otzaria/otzaria-library/issues'

function setup({ details = makeDetails(), actions, onChanged = vi.fn() } = {}) {
  const f = createFetch({ details, actions })
  vi.stubGlobal('fetch', f)
  const user = userEvent.setup()
  render(<IssueDetailsPanel item={item} viewer={{ login: 'ypl' }} onClose={() => {}} onChanged={onChanged} />)
  return { f, user, onChanged }
}
const open = async (user, label) => { await user.click(await screen.findByText(label, { selector: 'button' })) }
const dialogTitle = (text) => screen.findByText(text, { selector: 'h2' })
const btn = (name) => screen.findByText(name, { selector: 'button' })

const TRANSFER_PREVIEW = {
  labels: { kept: ['bug'], lost: ['wontfix'] }, milestone: { title: '1.10.0', dueOn: '2026-12-01T00:00:00Z', survives: false }, assignees: ['dana'], issueType: 'Bug', inProject: true,
  notes: ['ההעברה היא פעולה של GitHub ואי אפשר לבטל אותה מהאתר.'], source: 'https://docs.github.com/en/issues/x',
}
const dry = (preview, extra = {}) => ({ status: 200, body: { ok: true, result: 'dry-run', message: 'תוכנית בלבד', plan: [], preview, ...extra } })

describe('העברה (transfer-issue)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  test('הסבר, תצוגה מקדימה (מה שרד ומה לא), אישור מפורש, ותוצאה עם קישור — ו-onChanged פעם אחת, בלי טעינה מחדש של המשימה שהועברה', async () => {
    const out = {
      transfer: { from: 'Otzaria/otzaria#7', to: 'Otzaria/otzaria-library#12', url: `${GH}/12` }, verified: { labels: ['bug'], milestone: null, inProject: true },
      warnings: [{ code: 'issue_type_lost', he: 'סוג ה-issue (Bug) לא נשמר בהעברה.' }], reportsMoved: 1,
    }
    const { f, user, onChanged } = setup({
      actions: (body) => (body.dryRun ? dry(TRANSFER_PREVIEW) : { status: 200, body: { ok: true, result: 'done', message: 'בוצע.', done: ['העברה'], ...out } }),
    })
    await open(user, 'העברה')
    await dialogTitle('העברה למאגר אחר')
    expect(screen.getByText(/אי אפשר לבטל אותה|פעולה ילידית של GitHub/)).toBeInTheDocument()
    // מאגר בארכיון מושבת, ו"תצוגה מקדימה" לא פעילה בלי יעד
    expect(screen.getByRole('option', { name: /ישן.*בארכיון/ })).toBeDisabled()
    expect(await btn('תצוגה מקדימה')).toBeDisabled()
    await user.selectOptions(screen.getByLabelText('מאגר יעד'), 'otzaria-library')
    await user.click(await btn('תצוגה מקדימה'))
    expect(await screen.findByText(/wontfix/)).toBeInTheDocument()
    expect(screen.getByText(/לא תישמר: ביעד אין milestone באותו שם ובאותו תאריך יעד/)).toBeInTheDocument()
    expect(f.posts()[0]).toMatchObject({ action: 'transfer-issue', dryRun: true, targetRepo: 'otzaria-library', expected: 'otzaria' })
    // אישור דורש סימון מפורש
    const confirm = await btn('אישור והעברה')
    expect(confirm).toBeDisabled()
    await user.click(screen.getByLabelText(/הבנתי שאי אפשר לבטל את ההעברה/))
    expect(confirm).toBeEnabled()
    await user.click(confirm)
    expect(await screen.findByText('המשימה הועברה')).toBeInTheDocument()
    expect(screen.getByText(/סוג ה-issue \(Bug\) לא נשמר/)).toBeInTheDocument()
    const confirmPost = f.posts()[1]
    expect(confirmPost).toMatchObject({ action: 'transfer-issue', dryRun: false, targetRepo: 'otzaria-library' })
    expect(confirmPost.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
    expect(confirmPost.idempotencyKey).not.toBe(f.posts()[0].idempotencyKey)
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(f.detailsCalls()).toHaveLength(1) // המשימה כבר לא במקומה — אין טעינה מחדש
    // עם סגירת הדיאלוג החלונית שמאחור מציגה "הועברה" (ולא פעולות על משימה שכבר לא במקומה)
    await user.click(screen.getByText('סגירה', { selector: 'button' }))
    expect(await screen.findByText('המשימה הועברה למאגר אחר')).toBeInTheDocument()
    expect(screen.queryByText('פעולות', { selector: 'h3' })).toBeNull()
  })

  test('יעד בלי Issues: סירוב עם הסיבה בעברית, בלי כפתור אישור, ובלי הצעה להפעיל', async () => {
    const msg = 'במאגר היעד כבויה האפשרות Issues, ולכן אי אפשר להעביר או ליצור בו issue. האתר לא מפעיל אותה אוטומטית — רק מנהל המאגר יכול להפעיל אותה בהגדרות המאגר ב-GitHub.'
    const { user, onChanged, f } = setup({ actions: () => ({ status: 409, body: { ok: false, error: 'target_issues_disabled', message: msg } }) })
    await open(user, 'העברה')
    await user.selectOptions(await screen.findByLabelText('מאגר יעד'), 'otzaria-library')
    await user.click(await btn('תצוגה מקדימה'))
    expect(await screen.findByText(/במאגר היעד כבויה האפשרות Issues/)).toBeInTheDocument()
    expect(screen.getByText('הפעולה לא בוצעה')).toBeInTheDocument()
    expect(screen.queryByText('אישור והעברה', { selector: 'button' })).toBeNull()
    expect(screen.queryByText(/^הפעל/, { selector: 'button' })).toBeNull()
    expect(f.posts().every((p) => p.dryRun === true)).toBe(true)
    expect(onChanged).not.toHaveBeenCalled()
  })

  test('השרת במצב תצוגה בלבד: נאמר בראש הדיאלוג, והאישור מושבת (לא כותבים ולא מצהירים על הצלחה)', async () => {
    const { user, f } = setup({ details: makeDetails({ writeMode: { actionsEnabled: true, dryRun: true } }), actions: () => dry(TRANSFER_PREVIEW) })
    await open(user, 'העברה')
    await dialogTitle('העברה למאגר אחר')
    expect(screen.getAllByText('תצוגה מקדימה בלבד — לא נכתב ל-GitHub').length).toBeGreaterThanOrEqual(2) // גם בפעולות וגם בדיאלוג
    await user.selectOptions(screen.getByLabelText('מאגר יעד'), 'otzaria-library')
    await user.click(await btn('תצוגה מקדימה'))
    await screen.findByText(/wontfix/)
    await user.click(screen.getByLabelText(/הבנתי שאי אפשר לבטל את ההעברה/))
    expect(await btn('אישור והעברה')).toBeDisabled()
    expect(screen.getByText('האישור מושבת כי השרת במצב תצוגה בלבד.')).toBeInTheDocument()
    expect(f.posts().every((p) => p.dryRun === true)).toBe(true)
  })

  test('התנגשות באישור (409): הודעה, התצוגה המקדימה נשארת, ו-onChanged לא נקרא', async () => {
    const { user, onChanged } = setup({ actions: (b) => (b.dryRun ? dry(TRANSFER_PREVIEW) : { status: 409, body: { ok: false, error: 'conflict', message: 'שונה', current: 'otzaria-library' } }) })
    await open(user, 'העברה')
    await user.selectOptions(await screen.findByLabelText('מאגר יעד'), 'otzaria-library')
    await user.click(await btn('תצוגה מקדימה'))
    await screen.findByText(/wontfix/)
    await user.click(screen.getByLabelText(/הבנתי/))
    await user.click(await btn('אישור והעברה'))
    expect(await screen.findByText('מישהו שינה את זה בינתיים')).toBeInTheDocument()
    expect(screen.getByText(/wontfix/)).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('נגישות הדיאלוג', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  test('Esc סוגר רק את הדיאלוג (לא את החלונית), והפוקוס חוזר לכפתור שפתח אותו', async () => {
    const { user } = setup({ actions: () => dry({}) })
    const opener = await btn('העברה')
    await user.click(opener)
    await dialogTitle('העברה למאגר אחר')
    // הפוקוס עבר לתוך הדיאלוג
    expect(screen.getByLabelText('מאגר יעד')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('העברה למאגר אחר', { selector: 'h2' })).toBeNull(), { timeout: 3000 })
    expect(screen.getByRole('dialog', { name: 'באג בחיפוש' })).toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })
})

describe('שכפול (clone-issue)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  test('תצוגה מקדימה עם טיוטה לעריכה; האישור שולח את מה שנערך; המקור נשאר פתוח', async () => {
    const preview = { draft: { title: 'באג בחיפוש', body: 'תיאור נקי', editable: true }, labels: ['bug'], protectedSource: false, notes: ['נוצר issue חדש ביעד עם קישור מפורש למקור.'] }
    const { f, user, onChanged } = setup({
      actions: (b) => (b.dryRun ? dry(preview) : { status: 200, body: { ok: true, result: 'done', message: 'בוצע.', created: [{ repo: 'otzaria-library', number: 20, url: `${GH}/20`, reused: false }], originalStaysOpen: true } }),
    })
    await open(user, 'שכפול')
    await dialogTitle('שכפול למאגר אחר')
    await user.selectOptions(screen.getByLabelText('מאגר יעד'), 'otzaria-library')
    await user.click(await btn('תצוגה מקדימה'))
    const title = await screen.findByLabelText('כותרת העותק')
    expect(title).toHaveValue('באג בחיפוש')
    expect(screen.getByLabelText('גוף העותק')).toHaveValue('תיאור נקי')
    expect(screen.getByText(/תוויות שיועתקו \(קיימות ביעד\): bug/)).toBeInTheDocument()
    await user.clear(title)
    await user.type(title, 'כותרת ערוכה')
    await user.click(await btn('אישור ויצירת עותק'))
    expect(await screen.findByText('נוצר עותק')).toBeInTheDocument()
    expect(screen.getByText(/נשארה פתוחה במקומה/)).toBeInTheDocument()
    expect(f.posts()[1]).toMatchObject({ action: 'clone-issue', dryRun: false, targetRepo: 'otzaria-library', title: 'כותרת ערוכה', body: 'תיאור נקי' })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  test('דיווח מהתוכנה: ההסבר שהגוף לא הועתק, והכותרת חובה', async () => {
    const preview = { draft: { title: 'דיווח', body: 'פרטי הדיווח המקורי מוגנים ולא הועתקו.', editable: true }, labels: [], protectedSource: true, notes: [] }
    const { user } = setup({ actions: () => dry(preview) })
    await open(user, 'שכפול')
    await user.selectOptions(await screen.findByLabelText('מאגר יעד'), 'otzaria-library')
    await user.click(await btn('תצוגה מקדימה'))
    expect(await screen.findByText(/המשימה היא דיווח מהתוכנה: הגוף לא הועתק/)).toBeInTheDocument()
    await user.clear(screen.getByLabelText('כותרת העותק'))
    expect(await btn('אישור ויצירת עותק')).toBeDisabled()
  })
})

describe('פיצול (split-issue) ותת-משימה', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const fillRow = async (user, index, repo, title) => {
    await user.selectOptions(screen.getAllByLabelText('מאגר')[index], repo)
    await user.type(screen.getAllByLabelText('כותרת')[index], title)
  }

  test('כשל חלקי: מוצג מה נוצר ומה חסר, "נסו שוב רק את החסרים" שולח רק אותן עם מפתח חדש, והתוצאה מצטברת עם התקדמות', async () => {
    const created1 = { repo: 'otzaria-library', number: 20, url: `${GH}/20`, linked: 'sub-issue' }
    const sent = []
    const { f, user, onChanged } = setup({
      actions: (b) => {
        sent.push(b)
        if (b.dryRun) return dry({ progressBefore: { total: 0, completed: 0, open: 0, percent: 0 }, targets: b.targets.map((t) => ({ repo: t.repo, title: t.title })), notes: ['ההורה נשאר פתוח ולא נסגר מהאתר.'] })
        const confirmPosts = sent.filter((s) => !s.dryRun).length
        if (confirmPosts === 1) {
          return { status: 502, body: { ok: false, error: 'partial_failure', message: 'הפעולה הושלמה חלקית', partial: { done: ['יצירה'], created: [created1], failed: [{ repo: 'otzaria', title: 'תת ב', error: 'github_500', message: 'הכתיבה ל-GitHub נכשלה' }], progress: { total: 1, completed: 0 } } } }
        }
        return { status: 200, body: { ok: true, result: 'done', message: 'בוצע.', created: [{ repo: 'otzaria', number: 21, url: 'https://github.com/Otzaria/otzaria/issues/21', linked: 'sub-issue' }], progress: { total: 2, completed: 0 }, parentStaysOpen: true } }
      },
    })
    await open(user, 'פיצול')
    await dialogTitle('פיצול לתתי-משימות')
    await fillRow(user, 0, 'otzaria-library', 'תת א')
    await user.click(await btn('הוספת תת-משימה'))
    await fillRow(user, 1, 'otzaria', 'תת ב')
    await user.click(await btn('תצוגה מקדימה'))
    expect(await screen.findByText('מה ייווצר')).toBeInTheDocument()
    await user.click(await btn('אישור ויצירת תתי-המשימות'))
    expect(await screen.findByText('הושלם חלקית: נוצרו 1, נכשלו 1')).toBeInTheDocument()
    expect(screen.getByText(/otzaria-library#20/)).toBeInTheDocument()
    expect(screen.getByText(/הכתיבה ל-GitHub נכשלה/)).toBeInTheDocument()
    expect(screen.getByText(/התקדמות תתי-המשימות של המשימה: הושלמו 0 מתוך 1/)).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledTimes(1) // כתיבה חלקית עדיין משנה את הרשימה

    await user.click(await btn('נסו שוב רק את החסרים'))
    expect(await screen.findByText('נוצרו 2 תתי-משימות')).toBeInTheDocument()
    const posts = f.posts().filter((p) => !p.dryRun)
    expect(posts).toHaveLength(2)
    expect(posts[0].targets.map((t) => t.title)).toEqual(['תת א', 'תת ב'])
    expect(posts[1].targets.map((t) => t.title)).toEqual(['תת ב']) // רק החסרה
    expect(posts[1].idempotencyKey).not.toBe(posts[0].idempotencyKey)
    expect(screen.getByText(/otzaria-library#20/)).toBeInTheDocument()
    expect(screen.getByText(/otzaria#21/)).toBeInTheDocument()
    expect(screen.queryByText('נסו שוב רק את החסרים', { selector: 'button' })).toBeNull()
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  test('תת-משימה אחת (create-subtask): טופס יחיד, תצוגה מקדימה ואישור, וההורה נשאר פתוח', async () => {
    const { f, user } = setup({
      actions: (b) => (b.dryRun
        ? dry({ progressBefore: { total: 1, completed: 1, open: 0, percent: 100 }, targets: [{ repo: b.targetRepo, title: b.title }], notes: [] })
        : { status: 200, body: { ok: true, result: 'done', message: 'בוצע.', created: [{ repo: b.targetRepo, number: 30, url: `${GH}/30`, linked: 'sub-issue' }], progress: { total: 2, completed: 1 } } }),
    })
    await open(user, 'פתיחת תת-משימה')
    await dialogTitle('פתיחת תת-משימה')
    expect(screen.queryByText('הוספת תת-משימה', { selector: 'button' })).toBeNull()
    await user.selectOptions(screen.getByLabelText('מאגר'), 'otzaria-library')
    await user.type(screen.getByLabelText('כותרת'), 'לבדוק חיפוש')
    await user.click(await btn('תצוגה מקדימה'))
    await user.click(await btn('אישור ופתיחת התת-משימה'))
    expect(await screen.findByText('נפתחה תת-משימה')).toBeInTheDocument()
    expect(screen.getByText('ההורה נשאר פתוח.')).toBeInTheDocument()
    expect(f.posts().at(-1)).toMatchObject({ action: 'create-subtask', targetRepo: 'otzaria-library', title: 'לבדוק חיפוש', expected: null, dryRun: false })
    await waitFor(() => expect(screen.getByText(/הושלמו 1 מתוך 2 \(50%\)/)).toBeInTheDocument())
  })

  test('אותה תת-משימה פעמיים — נחסם בממשק לפני כל בקשה', async () => {
    const { f, user } = setup({ actions: () => dry({}) })
    await open(user, 'פיצול')
    await fillRow(user, 0, 'otzaria', 'כפולה')
    await user.click(await btn('הוספת תת-משימה'))
    await fillRow(user, 1, 'otzaria', 'כפולה')
    expect(screen.getByRole('alert')).toHaveTextContent('אותה תת-משימה (מאגר וכותרת) מופיעה פעמיים.')
    expect(await btn('תצוגה מקדימה')).toBeDisabled()
    expect(f.posts()).toHaveLength(0)
  })
})
