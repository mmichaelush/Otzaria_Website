// בורר המאגרים: כל מצבי הבחירה, חיפוש עברית/אנגלית, מקטעים, מועדפים, קבוצות, החלה, ושמות רק של מאגרים נראים.
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NONE_VALUE } from '@/lib/workhub/filters'
import { emptyPrefs } from '@/lib/workhub/prefs'
import { selectAll, clearSelection } from '@/lib/workhub/repoPicker'
import RepoPicker, { selectionToFilterRepos } from './RepoPicker'

const repo = (name, o = {}) => ({ repo: name, repoHe: name, active: true, fork: false, archived: false, private: false, area: null, maintainers: [], description: null, ...o })
const VISIBLE = [
  repo('otzaria', { repoHe: 'אוצריא', area: 'אפליקציה', maintainers: ['ypl'] }),
  repo('otzaria-library', { repoHe: 'ספריית אוצריא', area: 'תוכן' }),
  repo('old-tool', { repoHe: 'כלי ישן', active: false }),
  repo('otzaria-fork', { repoHe: 'פורק', fork: true, active: false }),
  repo('secret-ish', { repoHe: 'פרטי שלי', private: true, maintainers: ['dana'] }),
]

const setup = (over = {}) => {
  const props = {
    visible: VISIBLE, repos: [], counts: { otzaria: 41, 'not-visible': 99 }, prefs: emptyPrefs(), viewerLogin: 'dana', open: true,
    onOpen: vi.fn(), onClose: vi.fn(), onApply: vi.fn(), onToggleFavorite: vi.fn(() => null), onSaveGroup: vi.fn(() => null), onDeleteGroup: vi.fn(), ...over,
  }
  render(<RepoPicker {...props} />)
  return props
}
const dialog = () => screen.getByRole('dialog', { name: 'בחירת מאגרים' })

describe('selectionToFilterRepos', () => {
  test('"נקה" מקבל ייצוג משלו (NONE_VALUE) ולא מתבלבל עם "הפעילים"', () => {
    expect(selectionToFilterRepos(clearSelection())).toEqual([NONE_VALUE])
    expect(selectionToFilterRepos({ mode: 'active', repos: [] })).toEqual([])
    expect(selectionToFilterRepos(selectAll())).toEqual(['*'])
    expect(selectionToFilterRepos({ mode: 'custom', repos: ['a'] })).toEqual(['a'])
  })
})

describe('RepoPicker', () => {
  test('כפתור עם תיאור הבחירה; סגור — אין מגירה', () => {
    setup({ open: false })
    expect(screen.getByRole('button', { name: /המאגרים הפעילים \(3\)/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('מקטעים: פעילים / לא פעילים / פורקים, עם שמות עבריים ושם GitHub, ומונה רק למאגר נראה', () => {
    setup()
    const d = within(dialog())
    expect(d.getByRole('group', { name: /^פעילים \(3\)/ })).toBeInTheDocument()
    expect(d.getByRole('group', { name: /לא פעילים \(1\)/ })).toBeInTheDocument()
    expect(d.getByRole('group', { name: /פורקים \(1\)/ })).toBeInTheDocument()
    expect(d.getByRole('checkbox', { name: /אוצריא \(otzaria\)/ })).toBeChecked()
    expect(d.getByRole('checkbox', { name: /כלי ישן/ })).not.toBeChecked()
    expect(dialog().textContent).toContain('41')
    expect(dialog().textContent).not.toContain('99')
    expect(dialog().textContent).not.toContain('not-visible')
  })

  test('חיפוש בעברית ובאנגלית', async () => {
    const user = userEvent.setup()
    setup()
    const d = within(dialog())
    await user.type(d.getByLabelText(/חיפוש מאגר/), 'ספריית')
    expect(d.queryByRole('checkbox', { name: /כלי ישן/ })).toBeNull()
    expect(d.getByRole('checkbox', { name: /ספריית אוצריא/ })).toBeInTheDocument()
    await user.clear(d.getByLabelText(/חיפוש מאגר/))
    await user.type(d.getByLabelText(/חיפוש מאגר/), 'old-tool')
    expect(d.getByRole('checkbox', { name: /כלי ישן/ })).toBeInTheDocument()
    expect(d.queryByRole('checkbox', { name: /אוצריא/ })).toBeNull()
  })

  test('בחירת מאגרים אחדים והחלה — מועברת כרשימה', async () => {
    const user = userEvent.setup()
    const props = setup()
    const d = within(dialog())
    await user.click(d.getByRole('checkbox', { name: /כלי ישן/ }))
    await user.click(d.getByRole('button', { name: /החלת הבחירה \(4 מאגרים\)/ }))
    expect(props.onApply).toHaveBeenCalledWith(expect.arrayContaining(['otzaria', 'otzaria-library', 'secret-ish', 'old-tool']))
    expect(props.onApply.mock.calls[0][0]).toHaveLength(4)
    expect(props.onClose).toHaveBeenCalled()
  })

  test('הכול / ניקוי / הפעילים / שלי / לפי תחום / לפי מתחזק', async () => {
    const user = userEvent.setup()
    const props = setup()
    const d = within(dialog())
    await user.click(d.getByRole('button', { name: 'כל המאגרים הנגישים' }))
    expect(d.getByRole('button', { name: /החלת הבחירה \(5 מאגרים\)/ })).toBeInTheDocument()
    await user.click(d.getByRole('button', { name: 'ניקוי הבחירה' }))
    await user.click(d.getByRole('button', { name: /החלת הבחירה \(0 מאגרים\)/ }))
    expect(props.onApply).toHaveBeenLastCalledWith([NONE_VALUE])
  })

  test('לפי תחום ולפי מתחזק (עם הסימון "לפי פעילות, לא רשמי") ו"המאגרים שלי"', async () => {
    const user = userEvent.setup()
    setup()
    const d = within(dialog())
    fireEvent.change(d.getByLabelText('בחירה לפי תחום'), { target: { value: 'תוכן' } })
    expect(d.getByRole('button', { name: /החלת הבחירה \(1 מאגרים\)/ })).toBeInTheDocument()
    expect(d.getByLabelText(/בחירה לפי מתחזק \(לפי פעילות, לא רשמי\)/)).toBeInTheDocument()
    fireEvent.change(d.getByLabelText(/בחירה לפי מתחזק/), { target: { value: 'ypl' } })
    expect(d.getByRole('checkbox', { name: /אוצריא \(otzaria\)/ })).toBeChecked()
    await user.click(d.getByRole('button', { name: /המאגרים שלי \(1\)/ }))
    expect(d.getByRole('checkbox', { name: /פרטי שלי/ })).toBeChecked()
    expect(d.getByRole('checkbox', { name: /אוצריא \(otzaria\)/ })).not.toBeChecked()
  })

  test('"המאגרים שלי" לא מוצג בלי חשבון מקושר', () => {
    setup({ viewerLogin: null })
    expect(screen.queryByRole('button', { name: /המאגרים שלי/ })).toBeNull()
  })

  test('מאגר פרטי מסומן בטקסט', () => {
    setup()
    expect(within(dialog()).getByText('פרטי')).toBeInTheDocument()
  })

  test('מועדף: כפתור לחיצה עם aria-pressed, שולח לשמירה', async () => {
    const user = userEvent.setup()
    const props = setup({ prefs: { ...emptyPrefs(), favorites: ['otzaria'] } })
    const d = within(dialog())
    expect(d.getByRole('button', { name: /הסרת אוצריא מהמועדפים/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(d.getByRole('button', { name: /סימון ספריית אוצריא כמועדף/ }))
    expect(props.onToggleFavorite).toHaveBeenCalledWith('otzaria-library')
    await user.click(d.getByRole('button', { name: /המועדפים \(1\)/ }))
    expect(d.getByRole('button', { name: /החלת הבחירה \(1 מאגרים\)/ })).toBeInTheDocument()
  })

  test('קבוצות אישיות: שמירה, החלה ומחיקה; שגיאה בעברית מוצגת', async () => {
    const user = userEvent.setup()
    const prefs = { ...emptyPrefs(), repoGroups: [{ id: 'grp-abcdef', name: 'ליבה', repos: ['otzaria', 'otzaria-library', 'gone-repo'] }] }
    const onSaveGroup = vi.fn().mockReturnValueOnce('כבר יש קבוצה בשם הזה.').mockReturnValue(null)
    const props = setup({ prefs, onSaveGroup })
    const d = within(dialog())
    // מאגר שכבר לא נראה נשמט מהספירה
    expect(d.getByRole('button', { name: /ליבה \(2\)/ })).toBeInTheDocument()
    await user.type(d.getByLabelText('שם לקבוצה חדשה'), 'ליבה')
    await user.click(d.getByRole('button', { name: 'שמירת הבחירה כקבוצה' }))
    expect(onSaveGroup).toHaveBeenCalledWith('ליבה', expect.arrayContaining(['otzaria']))
    expect(d.getByRole('alert')).toHaveTextContent('כבר יש קבוצה בשם הזה.')
    await user.click(d.getByRole('button', { name: 'שמירת הבחירה כקבוצה' }))
    expect(d.queryByRole('alert')).toBeNull()
    await user.click(d.getByRole('button', { name: 'מחיקת הקבוצה ליבה' }))
    expect(props.onDeleteGroup).toHaveBeenCalledWith('grp-abcdef')
  })

  test('ביטול סוגר בלי להחיל', async () => {
    const props = setup()
    await userEvent.setup().click(within(dialog()).getByRole('button', { name: 'ביטול' }))
    expect(props.onClose).toHaveBeenCalled()
    expect(props.onApply).not.toHaveBeenCalled()
  })

  test('Esc סוגר את המגירה', async () => {
    const props = setup()
    await userEvent.setup().keyboard('{Escape}')
    expect(props.onClose).toHaveBeenCalled()
  })
})
