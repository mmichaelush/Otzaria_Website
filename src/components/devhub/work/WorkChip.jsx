import AppIcon from '@/components/ui/AppIcon'
import { cx } from '@/components/ui/cx'

/**
 * תגית קטנה בלוח העבודה. בכוונה לא ui/Chip (שבב לחיץ עם טוקני --chip-* שבהם נמצאה בעיית ניגודיות):
 * זוגות רקע+טקסט מתפקידי הצבע בלבד (container + on-container), שמבטיחים ניגודיות גבוהה. המשמעות תמיד בטקסט (ואייקון) — לא בצבע בלבד.
 * ראו WorkChip.test.jsx שבודק שכל הזוגות מוגדרים בפלטה הנתמכת.
 *
 * @param {{ tone?: 'neutral'|'primary'|'success'|'warning'|'error'|'info', icon?: string, title?: string, className?: string, children: import('react').ReactNode }} props
 */
export const CHIP_TONES = Object.freeze({
  neutral: 'bg-surface-container-high text-on-surface',
  primary: 'bg-secondary-container text-on-secondary-container',
  success: 'bg-success-container text-on-success-container',
  warning: 'bg-warning-container text-on-warning-container',
  error: 'bg-error-container text-on-error-container',
  info: 'bg-info-container text-on-info-container',
})

export default function WorkChip({ tone = 'neutral', icon, title, className, children }) {
  return (
    <span
      title={title}
      className={cx('inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-(--badge-radius) px-2 py-0.5 text-label-sm', CHIP_TONES[tone] || CHIP_TONES.neutral, className)}
    >
      {icon && <AppIcon name={icon} className="shrink-0 text-[1.1em]" />}
      <span className="truncate">{children}</span>
    </span>
  )
}
