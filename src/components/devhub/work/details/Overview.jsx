'use client'

import Badge from '@/components/ui/Badge'
import { issueTypeLabel } from '@/lib/devhubActions/extFields'
import {
  CI_LABELS, EFFORT_LABELS, KIND_LABELS, MERGEABLE_LABELS, PRIORITY_LABELS, REVIEW_DECISION_LABELS, SOURCE_LABELS, STATE_LABELS, STATE_REASON_LABELS, WAITING_ON_LABELS,
} from '@/lib/workhub/labels'
import { day } from './format'
import SafeMarkdown from './SafeMarkdown'

/** שורת מאפיין: שם + ערך, תמיד בטקסט (הצבע של ה-Badge רק מחזק) */
function Row({ label, children }) {
  if (children == null || children === false || children === '') return null
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <dt className="text-label-md text-on-surface-variant">{label}</dt>
      <dd className="min-w-0 break-words text-body-md text-on-surface">{children}</dd>
    </div>
  )
}

const ltr = (s) => <bdi dir="ltr">{s}</bdi>

/** המאפיינים של המשימה: מצב, סוג, עדיפות, מאמץ, Status, תחום, גרסת יעד, משויכים, תוויות, מקור, ועוד */
export function Overview({ item }) {
  const closed = item.state === 'closed'
  const version = item.version?.raw || item.milestone?.title
  return (
    <section aria-labelledby="work-overview-h" className="flex flex-col gap-3">
      <h3 id="work-overview-h" className="sr-only">סיכום</h3>
      <div className="flex flex-wrap gap-2">
        <Badge tone={closed ? 'neutral' : 'success'}>{KIND_LABELS[item.kind]} · {item.kind === 'pr' && item.merged ? 'ממוזג' : STATE_LABELS[item.state]}</Badge>
        {item.stateReason && STATE_REASON_LABELS[item.stateReason] && <Badge tone="neutral">{STATE_REASON_LABELS[item.stateReason]}</Badge>}
        {item.draft && <Badge tone="warning">טיוטה</Badge>}
        {item.blocked && <Badge tone="error">חסומה</Badge>}
        {item.repoArchived && <Badge tone="warning">מאגר בארכיון</Badge>}
        {item.waitingOn && item.waitingOn !== 'none' && <Badge tone="info">{WAITING_ON_LABELS[item.waitingOn]}</Badge>}
      </div>
      <dl className="flex flex-col gap-1.5">
        <Row label="מאגר">{item.repoHe && item.repoHe !== item.repo ? <>{item.repoHe} ({ltr(item.repo)})</> : ltr(item.repo)}</Row>
        <Row label="פותח/ת">{item.author ? <>{ltr(`@${item.author}`)} · {SOURCE_LABELS[item.source] || item.source}</> : null}</Row>
        <Row label="סוג">{item.issueType ? issueTypeLabel(item.issueType) : null}</Row>
        <Row label="עדיפות">{item.priority ? PRIORITY_LABELS[item.priority] || item.priority : null}</Row>
        <Row label="מאמץ">{item.effort ? EFFORT_LABELS[item.effort] || item.effort : null}</Row>
        <Row label="Status בלוח">{item.status}</Row>
        <Row label="תחום">{item.area ? `${item.area}${item.areaSource === 'repo' ? ' (לפי המאגר)' : ''}` : null}</Row>
        <Row label="גרסת יעד">{version ? <>{ltr(version)}{item.milestone?.dueOn ? ` · יעד ${day(item.milestone.dueOn)}` : ''}</> : 'ללא גרסת יעד'}</Row>
        <Row label="משויכים">{item.assignees?.length ? item.assignees.map((a) => <span key={a} className="me-2">{ltr(`@${a}`)}</span>) : 'אין'}</Row>
        <Row label="אחראים לפי פעילות">{item.maintainers?.length ? <>{item.maintainers.map((m) => <span key={m.login} className="me-2">{ltr(`@${m.login}`)}</span>)}<span className="text-on-surface-variant">(לפי פעילות, לא רשמי)</span></> : null}</Row>
        <Row label="תוויות">{item.labels?.length ? item.labels.map((l) => <Badge key={l} tone="neutral" className="me-1.5">{l}</Badge>) : 'אין'}</Row>
        {item.kind === 'pr' && <>
          <Row label="בדיקות (CI)">{CI_LABELS[item.ci]}</Row>
          <Row label="סקירה">{item.reviewDecision ? REVIEW_DECISION_LABELS[item.reviewDecision] : 'לא נקבעה החלטה'}</Row>
          <Row label="ניתן למיזוג">{MERGEABLE_LABELS[item.mergeable]}</Row>
          <Row label="ענפים">{item.headRef ? <>{ltr(item.headRef)} ← {ltr(item.baseRef || '')}</> : null}</Row>
          <Row label="סוקרים שהתבקשו">{item.requestedReviewers?.length ? item.requestedReviewers.map((r) => <span key={r} className="me-2">{ltr(r)}</span>) : null}</Row>
        </>}
        <Row label="נפתחה">{day(item.createdAt)}</Row>
        <Row label="עודכנה">{day(item.updatedAt)}</Row>
        <Row label="נסגרה">{closed ? day(item.closedAt) : null}</Row>
      </dl>
    </section>
  )
}

/** גוף המשימה (Markdown בטוח). גוף ארוך נקטע בשרת ומסומן */
export function BodySection({ body, url }) {
  return (
    <section aria-labelledby="work-body-h" className="flex flex-col gap-2">
      <h3 id="work-body-h" className="text-title-md text-on-surface">תיאור</h3>
      {body?.text ? <SafeMarkdown text={body.text} /> : <p className="text-body-md text-on-surface-variant">אין תיאור.</p>}
      {body?.truncated && <p className="text-body-sm text-on-surface-variant">התיאור ארוך ונקטע. {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">לתיאור המלא ב-GitHub<span className="sr-only"> (נפתח בלשונית חדשה)</span></a>}</p>}
    </section>
  )
}
