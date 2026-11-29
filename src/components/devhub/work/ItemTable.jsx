'use client'

import { useEffect, useRef, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import { FOCUS_RING, FOCUS_RING_INSET } from '@/components/ui/focusRing'
import { cx } from '@/components/ui/cx'
import { cleanSort } from '@/lib/workhub/filters'
import { ariaSortOf, sortRank } from './columns'
import GroupHeader from './GroupHeader'
import { CELLS } from './ItemCells'
import { fmt } from './messages'
import { TABLE_ROW_HEIGHT, WINDOW_THRESHOLD, computeWindow } from './windowing'

const SORT_ICON = { ascending: 'arrow_upward', descending: 'arrow_downward', none: 'unfold_more' }

function HeaderCell({ column, sort, onSort }) {
  const label = column.label
  if (!column.sort) {
    return <th scope="col" style={{ minWidth: `${column.width}rem` }} className="px-3 py-2 text-start text-label-md text-on-surface-variant">{label}</th>
  }
  const dir = ariaSortOf(sort, column.sort)
  const rank = sortRank(sort, column.sort)
  const entry = cleanSort(sort).find((c) => c.key === column.sort)
  const dirText = entry?.dir === 'desc' ? 'מהגבוה לנמוך' : 'מהנמוך לגבוה'
  let hint = ' — לחיצה ממיינת לפי העמודה'
  if (dir !== 'none') hint = ` — ממוין ${dirText}`
  else if (rank > 1) hint = ` — מיון משני מספר ${rank}, ${dirText}. לחיצה הופכת אותו למיון הראשי`
  return (
    <th scope="col" aria-sort={dir} style={{ minWidth: `${column.width}rem` }} className="p-0 text-start text-label-md text-on-surface-variant">
      <button
        type="button"
        onClick={() => onSort(column.sort)}
        className={cx('flex min-h-(--touch-target) w-full items-center gap-1 px-3 text-start hover:bg-surface-selected', dir !== 'none' && 'text-on-surface', FOCUS_RING_INSET)}
      >
        <span>{label}</span>
        <AppIcon name={SORT_ICON[dir]} className={cx('text-icon-md', dir === 'none' && 'opacity-60')} />
        {rank > 1 && <span aria-hidden="true" className="text-label-sm">{rank}</span>}
        <span className="sr-only">{hint}</span>
      </button>
    </th>
  )
}

/**
 * הטבלה הצפופה (מסך רחב). טבלה סמנטית: כותרות עמודה (scope="col", aria-sort), כותרות קבוצה (scope="rowgroup"),
 * וכותרת הפריט הוא כפתור שפותח את חלונית הפרטים (גם לחיצה על השורה). מעל WINDOW_THRESHOLD שורות מצויר רק הטווח הנראה
 * (windowing.js) עם שתי שורות רווח בגובה קבוע ו-aria-rowindex / aria-rowcount, כך שקורא המסך יודע את גודל הרשימה המלאה.
 * האזור עצמו נגלל אופקית (role="region" + tabIndex) — לא הדף.
 *
 * @param {{ rows: object[], columns: object[], sort: object[], onSort: (key: string) => void, onOpen: (item: object) => void,
 *   onToggleGroup: (key: string) => void, selectedId?: string|null, label?: string }} props
 */
export default function ItemTable({ rows, columns, sort, onSort, onOpen, onToggleGroup, selectedId = null, label = 'רשימת הפריטים' }) {
  const wrapRef = useRef(null)
  const windowed = rows.length > WINDOW_THRESHOLD
  const [metrics, setMetrics] = useState({ scrollOffset: 0, viewportHeight: 900 })

  useEffect(() => {
    if (!windowed) return undefined
    let frame = 0
    const update = () => {
      frame = 0
      const el = wrapRef.current
      if (!el) return
      const top = el.getBoundingClientRect().top
      const offset = Math.floor(Math.max(0, -top) / TABLE_ROW_HEIGHT) * TABLE_ROW_HEIGHT
      const viewportHeight = window.innerHeight || 900
      setMetrics((m) => (m.scrollOffset === offset && m.viewportHeight === viewportHeight ? m : { scrollOffset: offset, viewportHeight }))
    }
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [windowed])

  const { start, end, padTop, padBottom } = computeWindow({ count: rows.length, ...metrics })
  const visible = rows.slice(start, end)

  const onRowClick = (event, item) => {
    if (event.defaultPrevented) return
    // קישורים וכפתורים בשורה (כולל כפתור הכותרת, שפותח בעצמו) מטפלים בעצמם
    if (event.target.closest('a,button,input,select,label')) return
    onOpen(item)
  }

  return (
    <div ref={wrapRef} role="region" aria-label={`${label} — אפשר לגלול הצידה`} tabIndex={0} className={cx('overflow-x-auto rounded-(--radius-control) border border-outline-variant bg-surface', FOCUS_RING)}>
      <table
        aria-label={label}
        aria-rowcount={windowed ? rows.length + 1 : undefined}
        aria-colcount={columns.length}
        className="w-full min-w-max border-separate border-spacing-0 text-start"
      >
        <thead className="bg-surface-container">
          <tr>
            {columns.map((c) => <HeaderCell key={c.id} column={c} sort={sort} onSort={onSort} />)}
          </tr>
        </thead>
        <tbody>
          {padTop > 0 && <tr aria-hidden="true" style={{ height: padTop }}><td colSpan={columns.length} className="p-0" /></tr>}
          {visible.map((row, i) => {
            const index = start + i
            const rowIndex = windowed ? index + 2 : undefined
            if (row.type === 'group') {
              return <GroupHeader key={`g:${row.key}`} row={row} onToggle={onToggleGroup} colSpan={columns.length} ariaRowIndex={rowIndex} />
            }
            const { item } = row
            const selected = selectedId === row.id
            return (
              <tr
                key={row.id}
                aria-rowindex={rowIndex}
                data-selected={selected ? '' : undefined}
                onClick={(event) => onRowClick(event, item)}
                className={cx('h-14 cursor-pointer hover:bg-surface-selected', selected && 'bg-surface-selected')}
              >
                {columns.map((c) => {
                  const Cell = CELLS[c.id]
                  return (
                    <td key={c.id} className="h-14 border-b border-outline-variant px-3 py-1 align-middle">
                      <div className={cx('max-h-12 overflow-hidden', c.id === 'title' ? 'max-w-[30rem]' : 'max-w-[16rem]')}>
                        {c.id === 'title' ? <TitleButton item={item} onOpen={onOpen} /> : Cell ? <Cell item={item} /> : null}
                      </div>
                    </td>
                  )
                })}
              </tr>
            )
          })}
          {padBottom > 0 && <tr aria-hidden="true" style={{ height: padBottom }}><td colSpan={columns.length} className="p-0" /></tr>}
        </tbody>
      </table>
      {windowed && <p className="sr-only">הרשימה ארוכה ({fmt(rows.length)} שורות); מוצגות רק השורות הקרובות למקום הגלילה.</p>}
    </div>
  )
}

export function TitleButton({ item, onOpen, className }) {
  return (
    <button
      type="button"
      data-open-item=""
      data-item-key={item.key}
      onClick={() => onOpen(item)}
      className={cx('line-clamp-2 w-full rounded-(--radius-sm) text-start text-body-md text-on-surface hover:underline', FOCUS_RING, className)}
    >
      {item.title}
      <span className="sr-only">{` — ${item.key}, לחיצה פותחת את הפרטים`}</span>
    </button>
  )
}
