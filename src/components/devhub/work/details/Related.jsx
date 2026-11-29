'use client'

import Badge from '@/components/ui/Badge'
import { CI_LABELS, REVIEW_DECISION_LABELS } from '@/lib/workhub/labels'
import { when } from './format'

const STATE_TEXT = { open: 'פתוח', closed: 'סגור' }

function Item({ r }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-body-md">
      <bdi dir="ltr" className="font-semibold">{r.key}</bdi>
      <span className="min-w-0 break-words">{r.title}</span>
      <Badge tone={r.state === 'open' ? 'success' : 'neutral'}>{STATE_TEXT[r.state]}</Badge>
      {r.progress && <span className="text-body-sm text-on-surface-variant">תתי-משימות: {r.progress.completed}/{r.progress.total}</span>}
    </li>
  )
}

/** הורה, תתי-משימות (עם התקדמות), חסומה-בידי ו-חוסמת. רק מאגרים שהצופה רואה (השרת מסנן) */
export function RelationsSection({ relations }) {
  const { parent, subIssues, blockedBy, blocking, truncated } = relations
  if (!parent && !subIssues.total && !blockedBy.length && !blocking.length) return null
  const pct = subIssues.total ? Math.round((subIssues.completed / subIssues.total) * 100) : 0
  return (
    <section aria-labelledby="work-rel-h" className="flex flex-col gap-3">
      <h3 id="work-rel-h" className="text-title-md text-on-surface">קשרים ותלויות</h3>
      {parent && <div><p className="text-label-lg">משימת אב</p><ul><Item r={parent} /></ul></div>}
      {subIssues.total > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-2 text-label-lg">
            תתי-משימות: הושלמו {subIssues.completed} מתוך {subIssues.total} ({pct}%)
            <progress aria-label="התקדמות תתי-משימות" className="h-2 w-32" max={subIssues.total} value={subIssues.completed} />
          </p>
          <ul className="flex flex-col gap-1">{subIssues.items.map((s) => <Item key={s.key} r={s} />)}</ul>
          {subIssues.items.length < subIssues.total && <p className="text-body-sm text-on-surface-variant">{subIssues.truncated ? 'מוצגות 50 הראשונות.' : 'חלק מתתי-המשימות אינן מוצגות (במאגרים שאין לך גישה אליהם).'}</p>}
        </div>
      )}
      {blockedBy.length > 0 && <div><p className="text-label-lg">חסומה בידי</p><ul className="flex flex-col gap-1">{blockedBy.map((b) => <Item key={b.key} r={b} />)}</ul></div>}
      {blocking.length > 0 && <div><p className="text-label-lg">חוסמת את</p><ul className="flex flex-col gap-1">{blocking.map((b) => <Item key={b.key} r={b} />)}</ul></div>}
      {truncated && <p className="text-body-sm text-on-surface-variant">רשימת החסימות ארוכה ונקטעה; הרשימה המלאה ב-GitHub.</p>}
    </section>
  )
}

/** PR מקושרים (issue) או issues שה-PR סוגר (PR), עם מצב בדיקות והחלטת סקירה בטקסט */
export function LinkedSection({ item, linkedPrs, closingIssues }) {
  const isPr = item.kind === 'pr'
  const rows = isPr ? closingIssues : linkedPrs
  if (!rows?.length) return null
  return (
    <section aria-labelledby="work-linked-h" className="flex flex-col gap-2">
      <h3 id="work-linked-h" className="text-title-md text-on-surface">{isPr ? 'משימות שה-PR סוגר' : 'PR מקושרים'}</h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-baseline gap-x-2 text-body-md">
            <bdi dir="ltr" className="font-semibold">{r.key}</bdi>
            {r.title && <span className="min-w-0 break-words">{r.title}</span>}
            {isPr
              ? <Badge tone={r.state === 'open' ? 'success' : 'neutral'}>{STATE_TEXT[r.state]}</Badge>
              : (
                <>
                  <Badge tone={r.merged ? 'primary' : r.state === 'open' ? 'success' : 'neutral'}>{r.merged ? 'מוזג' : r.draft ? 'טיוטה' : STATE_TEXT[r.state]}</Badge>
                  <span className="text-body-sm text-on-surface-variant">בדיקות: {CI_LABELS[r.ci] || CI_LABELS.unknown}</span>
                  {r.reviewDecision && <span className="text-body-sm text-on-surface-variant">סקירה: {REVIEW_DECISION_LABELS[r.reviewDecision]}</span>}
                  {r.closes && <span className="text-body-sm text-on-surface-variant">סוגר את המשימה</span>}
                </>
              )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * הדיווח המקורי והאבחון — מוצג רק כשהשרת החזיר אותו (תפקיד מפתח / מנהל). רק מצביע למסך הדיווח הקיים בניהול, שם ההורדה
 * והפנייה למדווח; כאן אין מייל, אין תוכן הדיווח ואין קבצים.
 */
export function ReportSection({ report }) {
  if (!report) return null
  return (
    <section aria-labelledby="work-report-h" className="flex flex-col gap-2">
      <h3 id="work-report-h" className="text-title-md text-on-surface">דיווח מהתוכנה ואבחון</h3>
      <p className="text-body-sm text-on-surface-variant">הקישור והאבחון מוצגים למפתחים ולמנהלים בלבד. ההורדה והפנייה למדווח — במסך הדיווח.</p>
      <ul className="flex flex-col gap-2">
        {report.items.map((r) => (
          <li key={r.reportId} className="flex flex-col gap-0.5 text-body-md">
            <span>
              <a href={r.adminUrl} className="text-primary underline underline-offset-2">מסך הדיווח המקורי</a>
              {r.createdAt && <span className="text-on-surface-variant"> · {when(r.createdAt)}</span>}
              {r.appVersion && <span className="text-on-surface-variant"> · גרסה <bdi dir="ltr">{r.appVersion}</bdi></span>}
              {r.platform && <span className="text-on-surface-variant"> · {r.platform}</span>}
            </span>
            <span className="text-body-sm text-on-surface-variant">
              קבצים מצורפים: {r.files.length ? r.files.map((f) => `${f.label} (${Math.max(1, Math.round(f.size / 1024))} KB)`).join(', ') : 'אין'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
