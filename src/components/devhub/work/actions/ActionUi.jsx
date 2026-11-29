'use client'

import { useId } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { DRY_RUN_TEXT } from './outcome'
import { useActions } from './useActionRunner'

/** טון ← אייקון + מחלקות צבע (טוקנים). המשמעות תמיד גם בטקסט — הצבע והאייקון רק מחזקים (WCAG 1.4.1) */
const TONES = {
  success: { icon: 'check_circle', box: 'bg-success-container text-on-success-container' },
  info: { icon: 'info', box: 'bg-info-container text-on-info-container' },
  warning: { icon: 'warning', box: 'bg-warning-container text-on-warning-container' },
  error: { icon: 'error', box: 'bg-error-container text-on-error-container' },
  neutral: { icon: 'info', box: 'bg-surface-container-highest text-on-surface-variant' },
}

const KIND_TONE = {
  done: 'success', 'dry-run': 'info', noop: 'neutral', conflict: 'warning', 'claim-lost': 'warning', moved: 'warning', uncertain: 'warning',
  partial: 'error', refused: 'error', denied: 'error', 'rate-limited': 'warning', error: 'error',
}
const KIND_TITLE = {
  done: 'בוצע',
  'dry-run': DRY_RUN_TEXT,
  noop: 'אין שינוי',
  conflict: 'מישהו שינה את זה בינתיים',
  'claim-lost': 'המשימה כבר נתפסה',
  moved: 'המשימה הועברה',
  partial: 'הושלם חלקית',
  uncertain: 'לא ידוע אם הפעולה הושלמה',
  refused: 'הפעולה לא בוצעה',
  denied: 'אין הרשאה',
  'rate-limited': 'יותר מדי פעולות',
  error: 'הפעולה נכשלה',
}

/** תיבת הודעה עם אייקון וכותרת (role לפי חומרה — alert לשגיאה, status לשאר, כך שקורא מסך מכריז על התוצאה) */
export function Callout({ tone = 'info', title, children, role, className, actions }) {
  const t = TONES[tone] || TONES.info
  return (
    <div role={role ?? (tone === 'error' ? 'alert' : 'status')} className={cx('flex items-start gap-3 rounded-(--radius-control) px-3 py-2.5 text-body-sm', t.box, className)}>
      <AppIcon name={t.icon} className="mt-0.5 shrink-0 text-icon-lg" />
      <div className="min-w-0 flex-1">
        {title && <p className="text-title-sm">{title}</p>}
        {children && <div className={cx(title && 'mt-0.5', 'flex flex-col gap-1')}>{children}</div>}
        {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  )
}

/**
 * התוצאה של הפעולה האחרונה בתיבה: כותרת לפי סוג התוצאה (בלי לטעון ל"בוצע" כשלא נכתב דבר), ההודעה מהשרת, ופעולה מתאימה
 * (רענון לאחר התנגשות — הטיוטה של המשתמש נשמרת; ניסיון חוזר כשהתוצאה לא ודאית).
 */
export function ActionFeedback({ outcome, onRetry, retryLabel = 'שליחה חוזרת (אותה בקשה)' }) {
  const { refreshDetails, clearOutcome, run } = useActions()
  if (!outcome) return null
  // ניסיון חוזר: אותה בקשה ואותו מפתח idempotency (אם הבקשה הראשונה כן הגיעה — השרת מחזיר את תוצאתה ולא כותב פעמיים)
  const retry = onRetry || (() => run(outcome.actionId, outcome.fields, { box: outcome.box, dryRun: outcome.request?.dryRun, retry: true }))
  const tone = KIND_TONE[outcome.kind] || 'error'
  const refreshable = ['conflict', 'claim-lost', 'moved'].includes(outcome.kind)
  const buttons = []
  if (refreshable) buttons.push(<Button key="r" variant="outlined" size="sm" icon="refresh" onClick={() => { clearOutcome(outcome.box); refreshDetails() }}>רענון הנתונים (הטיוטה שלי נשמרת)</Button>)
  if (outcome.retryable && ['uncertain', 'rate-limited'].includes(outcome.kind)) buttons.push(<Button key="t" variant="outlined" size="sm" icon="sync_problem" onClick={retry}>{retryLabel}</Button>)
  const plan = outcome.kind === 'dry-run' ? (outcome.plan || []).map((s) => s.description).filter(Boolean) : []
  const notes = outcome.kind === 'dry-run' ? outcome.preview?.notes || [] : []
  const warnings = outcome.kind === 'done' ? (outcome.warnings || []).map((w) => w.he || w.message || String(w)) : []
  return (
    <Callout tone={tone} title={KIND_TITLE[outcome.kind] || KIND_TITLE.error} actions={buttons.length ? buttons : null}>
      {outcome.kind !== 'dry-run' && outcome.message && outcome.message !== KIND_TITLE[outcome.kind] && <p>{outcome.message}</p>}
      {outcome.kind === 'claim-lost' && outcome.holder && <p>התופס הנוכחי: <bdi dir="ltr">@{outcome.holder}</bdi></p>}
      {outcome.kind === 'dry-run' && <p>השרת רץ במצב הדגמה: מוצג מה היה נשלח, ושום דבר לא נכתב.</p>}
      {plan.length > 0 && <ul className="list-disc ps-5">{plan.map((d) => <li key={d}>{d}</li>)}</ul>}
      {notes.map((n) => <p key={n}>{n}</p>)}
      {warnings.length > 0 && <ul className="list-disc ps-5">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
    </Callout>
  )
}

/** קבוצה בתוך מקטע הפעולות: כותרת, הסבר, תוכן, והתוצאה האחרונה */
export function ActionBox({ box, title, hint, children, onRetry, className }) {
  const { outcomes } = useActions()
  const headingId = useId()
  // כל התוצאות של התיבה: המפתח עצמו או `${box}:...` (כפתורים שונים באותה תיבה) — מוצגת האחרונה
  const latest = Object.entries(outcomes).filter(([k]) => k === box || k.startsWith(`${box}:`)).map(([, o]) => o).sort((a, b) => (b.at || 0) - (a.at || 0))[0]
  return (
    <section aria-labelledby={headingId} className={cx('flex flex-col gap-2.5 rounded-(--radius-control) border border-outline-variant p-3', className)}>
      <h4 id={headingId} className="text-title-sm text-on-surface">{title}</h4>
      {hint && <p className="text-body-sm text-on-surface-variant">{hint}</p>}
      {children}
      <ActionFeedback outcome={latest} onRetry={onRetry} />
    </section>
  )
}

/** כפתור שליחה של פעולה: מושבת בזמן שליחה, ומציין בטקסט כשהשרת במצב תצוגה בלבד */
export function SubmitButton({ box, children, disabled, icon = 'check', variant = 'filled', onClick, size = 'md' }) {
  const { busyId } = useActions()
  const busy = busyId === box
  return <Button type="button" variant={variant} size={size} icon={icon} loading={busy} disabled={disabled} onClick={onClick}>{children}</Button>
}
