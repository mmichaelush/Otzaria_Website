'use client'

import AppIcon from '@/components/ui/AppIcon'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import { fmt } from './messages'

/**
 * תתי-תצוגות של לשונית אישית ("המשימות שלי": ממתינות לי / חסומות / עם PR...; "משימות פנויות": קבוצות) — כפתורי מצב (aria-pressed),
 * עם מונה. הנבחר מסומן בכותרת ובסימן V (לא בצבע בלבד). התצוגה מקומית: אין בקשה לשרת בעת החלפה.
 *
 * @param {{ label: string, options: { id: string, label: string, count?: number }[], value: string, onChange: (id: string) => void, hint?: string|null }} props
 */
export default function SubViews({ label, options, value, onChange, hint }) {
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o) => {
          const selected = o.id === value
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(o.id)}
              className={cx(
                'inline-flex min-h-(--touch-target) items-center gap-1.5 rounded-(--radius-pill) border px-3.5 text-label-md',
                selected ? 'border-primary bg-secondary-container text-on-secondary-container' : 'border-outline bg-surface text-on-surface hover:bg-surface-selected',
                FOCUS_RING,
              )}
            >
              {selected && <AppIcon name="check" className="text-icon-md" />}
              <span>{o.label}</span>
              {typeof o.count === 'number' && ' '}
              {typeof o.count === 'number' && <span className="tabular-nums text-on-surface-variant">({fmt(o.count)})</span>}
            </button>
          )
        })}
      </div>
      {hint && <p className="text-body-sm text-on-surface-variant">{hint}</p>}
    </div>
  )
}
