'use client'

import { useState } from 'react'
import Button from '@/components/ui/Button'
import Ltr from '@/components/ui/Ltr'
import { cx } from '@/components/ui/cx'
import GroupHeader from './GroupHeader'
import { CELLS, PriorityCell, StateCell } from './ItemCells'
import { TitleButton } from './ItemTable'
import { fmt } from './messages'
import { CARD_PAGE_SIZE } from './windowing'

const HEAD_IDS = new Set(['title', 'number', 'repo', 'state', 'priority'])

function ItemCard({ item, columns, onOpen, selected }) {
  const showPriority = columns.some((c) => c.id === 'priority') && item.priority
  const meta = columns.filter((c) => !HEAD_IDS.has(c.id) && CELLS[c.id])
  return (
    <li>
      <article
        aria-label={item.key}
        data-selected={selected ? '' : undefined}
        className={cx('rounded-(--radius-control) border border-outline-variant bg-surface p-3', selected && 'bg-surface-selected')}
      >
        <TitleButton item={item} onOpen={onOpen} className="text-title-sm" />
        <p className="mt-1 text-label-md text-on-surface-variant">
          {item.repoHe && item.repoHe !== item.repo ? <>{item.repoHe} · </> : null}
          <Ltr>{item.repo}</Ltr> <Ltr>#{item.number}</Ltr>
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StateCell item={item} />
          {showPriority && <PriorityCell item={item} />}
        </div>
        {meta.length > 0 && (
          <dl className="mt-3 grid grid-cols-1 gap-x-3 gap-y-2 min-[420px]:grid-cols-2">
            {meta.map((c) => {
              const Cell = CELLS[c.id]
              return (
                <div key={c.id} className="min-w-0">
                  <dt className="text-label-sm text-on-surface-variant">{c.label}</dt>
                  <dd className="m-0 min-w-0 break-words"><Cell item={item} /></dd>
                </div>
              )
            })}
          </dl>
        )}
      </article>
    </li>
  )
}

/**
 * תצוגת הטלפון: כרטיסים במקום טבלה (בלי גלילה אופקית). מוצגים CARD_PAGE_SIZE ראשונים ו"הצג עוד" — גובה כרטיס משתנה,
 * ולכן במקום חלון גלילה מוסיפים בהדרגה (עדיין לא מציירים אלפי כרטיסים). ההורה מעביר key שמשתנה עם המסננים, כדי לאפס את המונה.
 */
export default function ItemCards({ rows, columns, onOpen, onToggleGroup, selectedId = null, label = 'רשימת הפריטים' }) {
  const [limit, setLimit] = useState(CARD_PAGE_SIZE)
  const shown = rows.slice(0, limit)
  const remaining = rows.length - shown.length
  return (
    <div>
      <ul aria-label={label} className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((row) => (row.type === 'group'
          ? <GroupHeader key={`g:${row.key}`} row={row} onToggle={onToggleGroup} variant="card" />
          : <ItemCard key={row.id} item={row.item} columns={columns} onOpen={onOpen} selected={selectedId === row.id} />))}
      </ul>
      {remaining > 0 && (
        <div className="mt-3 flex justify-center">
          <Button variant="outlined" onClick={() => setLimit((n) => n + CARD_PAGE_SIZE)}>
            {`הצגת עוד (${fmt(Math.min(CARD_PAGE_SIZE, remaining))} מתוך ${fmt(remaining)} שנותרו)`}
          </Button>
        </div>
      )}
    </div>
  )
}
