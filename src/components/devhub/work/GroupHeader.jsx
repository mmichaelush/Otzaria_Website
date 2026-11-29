'use client'

import AppIcon from '@/components/ui/AppIcon'
import Ltr from '@/components/ui/Ltr'
import { FOCUS_RING_INSET } from '@/components/ui/focusRing'
import { cx } from '@/components/ui/cx'
import { fmt } from './messages'

/**
 * כותרת קבוצה (קיבוץ לפי גרסה / מאגר / מי ממתין / שלב): כפתור שמכווץ ומרחיב את הקבוצה (aria-expanded), עם מספר הפריטים.
 * קבוצת "בלי גרסת יעד" מגיעה מוכנה מ-groupByVersion (label) — ממוקמת אחרונה.
 *
 * @param {{ row: { key: string, label: string, count: number, collapsed: boolean, series: string|null }, onToggle: (key: string) => void,
 *   variant?: 'table'|'card', colSpan?: number, ariaRowIndex?: number }} props
 */
export default function GroupHeader({ row, onToggle, variant = 'table', colSpan = 1, ariaRowIndex }) {
  const button = (
    <button
      type="button"
      aria-expanded={!row.collapsed}
      onClick={() => onToggle(row.key)}
      className={cx('flex min-h-(--touch-target) w-full items-center gap-2 px-3 text-start text-title-sm text-on-surface hover:bg-surface-selected', FOCUS_RING_INSET)}
    >
      <AppIcon name={row.collapsed ? 'chevron_left' : 'expand_more'} className="shrink-0 text-icon-lg text-on-surface-variant" />
      <span className="min-w-0 truncate">{row.label}</span>
      {row.series && <span className="text-label-md text-on-surface-variant"><Ltr>{row.series}</Ltr></span>}
      <span className="ms-auto shrink-0 rounded-(--badge-radius) bg-surface-container-high px-2 text-label-md text-on-surface">
        {fmt(row.count)}<span className="sr-only"> פריטים בקבוצה</span>
      </span>
    </button>
  )
  if (variant === 'card') {
    return <li className="rounded-(--radius-control) bg-surface-container"><h3 className="m-0">{button}</h3></li>
  }
  return (
    <tr aria-rowindex={ariaRowIndex} className="h-14 border-b border-outline-variant bg-surface-container">
      <th scope="rowgroup" colSpan={colSpan} className="p-0 text-start font-normal">{button}</th>
    </tr>
  )
}
