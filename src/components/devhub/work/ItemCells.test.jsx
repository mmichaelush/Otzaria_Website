// תאי הטבלה / הכרטיס: תוויות עבריות מ-labels.js, מתחזק משוער תמיד עם "לפי פעילות, לא רשמי", דיווח רק כשיש reportLink, בלי צבע-בלבד.
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import { makeItem } from '@/lib/workhub/testing'
import { CELLS } from './ItemCells'

const cell = (id, item) => {
  const Cell = CELLS[id]
  return render(<Cell item={item} />)
}

describe('מצב', () => {
  test('משימה פתוחה / סגורה עם סיבה', () => {
    cell('state', makeItem({ state: 'open' }))
    expect(screen.getByText('פתוח')).toBeInTheDocument()
    cell('state', makeItem({ state: 'closed', stateReason: 'not_planned' }))
    expect(screen.getByText('סגור · לא מתוכנן')).toBeInTheDocument()
  })
  test('PR: טיוטה / מוזג / סגור בלי מיזוג — בטקסט', () => {
    cell('state', makeItem({ kind: 'pr', state: 'open', draft: true }))
    expect(screen.getByText('טיוטה')).toBeInTheDocument()
    cell('state', makeItem({ kind: 'pr', state: 'closed', merged: true }))
    expect(screen.getByText('מוזג')).toBeInTheDocument()
    cell('state', makeItem({ kind: 'pr', state: 'closed', merged: false }))
    expect(screen.getByText('נסגר בלי מיזוג')).toBeInTheDocument()
  })
})

describe('מתחזק אחראי', () => {
  test('משוער — תמיד עם INFERRED_LABEL, לעולם לא כרשמי', () => {
    cell('maintainers', makeItem({ maintainers: [{ login: 'ypl', inferred: true }] }))
    expect(screen.getByText(INFERRED_LABEL)).toBeInTheDocument()
    expect(INFERRED_LABEL).toBe('לפי פעילות, לא רשמי')
  })
  test('אין מתחזק — "—" עם טקסט לקורא מסך', () => {
    cell('maintainers', makeItem({ maintainers: [] }))
    expect(screen.getByText('אין מתחזק משוער')).toHaveClass('sr-only')
  })
})

describe('שדות אחרים', () => {
  test('עדיפות ומאמץ בעברית', () => {
    cell('priority', makeItem({ priority: 'P0' }))
    expect(screen.getByText('דחוף')).toBeInTheDocument()
    cell('effort', makeItem({ effort: 'Medium' }))
    expect(screen.getByText('בינוני')).toBeInTheDocument()
  })
  test('גרסת יעד: מוצגת; בלעדיה — "בלי גרסת יעד"', () => {
    cell('version', makeItem({ milestoneTitle: 'v1.10' }))
    expect(screen.getByText(/1\.10\.0/)).toBeInTheDocument()
    cell('version', makeItem({}))
    expect(screen.getByText('בלי גרסת יעד')).toBeInTheDocument()
  })
  test('PR מקושרים עם מצבם ובדיקות', () => {
    cell('linkedPrs', makeItem({ linkedPrs: [{ key: 'otzaria#7', state: 'open', merged: false, draft: false, ci: 'failing' }, { key: 'otzaria#8', state: 'closed', merged: true, draft: false, ci: 'none' }] }))
    expect(screen.getByText('otzaria#7')).toBeInTheDocument()
    expect(screen.getByText(/פתוח · בדיקות נכשלו/)).toBeInTheDocument()
    expect(screen.getByText('מוזג')).toBeInTheDocument()
  })
  test('ממתין ל: תווית; "אין מי שממתין" נקרא בקורא מסך', () => {
    cell('waitingOn', makeItem({ waitingOn: 'reviewer' }))
    expect(screen.getByText('ממתין לסוקר')).toBeInTheDocument()
    cell('waitingOn', makeItem({ waitingOn: 'none' }))
    expect(screen.getByText('אין מי שממתין')).toHaveClass('sr-only')
  })
  test('תוויות: מוצגות 2 עם "+N", ורשימה מלאה בקורא מסך', () => {
    cell('labels', makeItem({ labels: ['bug', 'ui', 'search'] }))
    expect(screen.getByText('תוויות: bug, ui, search')).toHaveClass('sr-only')
    expect(screen.getByText('+1')).toBeInTheDocument()
  })
  test('אחראים: עם "ועוד N", בלי — "ללא אחראי"', () => {
    cell('assignees', makeItem({ assignees: ['a', 'b', 'c'] }))
    expect(screen.getByText(/ועוד 1/)).toBeInTheDocument()
    cell('assignees', makeItem({ assignees: [] }))
    expect(screen.getAllByText('ללא אחראי').length).toBeGreaterThan(0)
  })
})

describe('קישור לדיווח', () => {
  test('רק כשיש reportLink', () => {
    const { container } = cell('report', makeItem({ reportLink: null }))
    expect(container.querySelector('a')).toBeNull()
    cell('report', makeItem({ key: 'otzaria#5', reportLink: { reportId: 'abc123' } }))
    expect(screen.getByRole('link', { name: /פתיחת הדיווח/ })).toHaveAttribute('href', '/library/admin/app-reports/abc123')
  })
})
