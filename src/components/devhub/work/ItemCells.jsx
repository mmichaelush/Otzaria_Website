import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import { prStateOf } from '@/lib/workhub/filters'
import {
  CI_LABELS, EFFORT_LABELS, MERGEABLE_LABELS, MINE_RELATION_LABELS, NO_VERSION_LABEL, PRIORITY_LABELS, PR_STATE_LABELS,
  REVIEW_DECISION_LABELS, STATE_LABELS, STATE_REASON_LABELS, WAITING_ON_LABELS,
} from '@/lib/workhub/labels'
import WorkChip from './WorkChip'

/**
 * תוכן התאים של טבלת הפריטים ושל הכרטיסים — מקור אחד לשניהם. כל תווית מגיעה מ-labels.js; כל משמעות — בטקסט (לא בצבע בלבד).
 * מתחזקים משוערים תמיד עם INFERRED_LABEL ("לפי פעילות, לא רשמי") — לעולם לא כרשמיים.
 */

const Muted = ({ children, srOnly }) => (
  <span className="text-on-surface-variant">
    <span aria-hidden="true">—</span>
    <span className="sr-only">{srOnly || children}</span>
  </span>
)

export function prStateKey(item) {
  return item.kind === 'pr' ? prStateOf(item) : item.state
}

const linkedPrStateKey = (p) => (p.merged ? 'merged' : p.state !== 'open' ? 'closed' : p.draft ? 'draft' : 'open')

export function StateCell({ item }) {
  if (item.kind === 'pr') {
    const key = prStateOf(item)
    const tone = { open: 'success', draft: 'neutral', merged: 'primary', closed: 'neutral' }[key]
    const icon = { open: 'call_split', draft: 'edit_note', merged: 'call_merge', closed: 'cancel' }[key]
    return <WorkChip tone={tone} icon={icon}>{PR_STATE_LABELS[key]}</WorkChip>
  }
  if (item.state === 'open') return <WorkChip tone="success" icon="circle">{STATE_LABELS.open}</WorkChip>
  const reason = item.stateReason && STATE_REASON_LABELS[item.stateReason]
  const done = item.stateReason === 'completed' || !item.stateReason
  return <WorkChip tone={done ? 'primary' : 'neutral'} icon={done ? 'check_circle' : 'cancel'}>{reason ? `${STATE_LABELS.closed} · ${reason}` : STATE_LABELS.closed}</WorkChip>
}

export function RepoCell({ item }) {
  const hasHe = item.repoHe && item.repoHe !== item.repo
  return (
    <span className="block leading-tight">
      <span className="block truncate text-body-sm text-on-surface">{hasHe ? item.repoHe : <Ltr>{item.repo}</Ltr>}</span>
      {hasHe && <span className="block truncate text-label-sm text-on-surface-variant"><Ltr>{item.repo}</Ltr></span>}
    </span>
  )
}

export function NumberCell({ item }) {
  return <Ltr className="text-body-sm text-on-surface-variant">#{item.number}</Ltr>
}

export function AssigneesCell({ item }) {
  const list = item.assignees || []
  if (!list.length) return <Muted srOnly="ללא אחראי">ללא אחראי</Muted>
  const shown = list.slice(0, 2)
  return (
    <span className="block text-body-sm" title={list.join(', ')}>
      {shown.map((a, i) => <span key={`${a}-${i}`}>{i > 0 && ', '}<Ltr>{a}</Ltr></span>)}
      {list.length > 2 && <span className="text-on-surface-variant"> ועוד {list.length - 2}</span>}
    </span>
  )
}

export function MaintainersCell({ item }) {
  const list = item.maintainers || []
  if (!list.length) return <Muted srOnly="אין מתחזק משוער">אין מתחזק משוער</Muted>
  const first = list[0]
  const inferred = list.some((m) => m.inferred)
  return (
    <span className="block leading-tight" title={`${list.map((m) => m.login).join(', ')}${inferred ? ` — ${INFERRED_LABEL}` : ''}`}>
      <span className="block truncate text-body-sm">
        <Ltr>{first.login}</Ltr>
        {list.length > 1 && <span className="text-on-surface-variant"> ועוד {list.length - 1}</span>}
      </span>
      {inferred && <span className="block truncate text-label-sm text-on-surface-variant">{INFERRED_LABEL}</span>}
    </span>
  )
}

export function LabelsCell({ item }) {
  const labels = item.labels || []
  if (!labels.length) return <Muted srOnly="ללא תוויות">ללא תוויות</Muted>
  const shown = labels.slice(0, 2)
  return (
    <span className="flex flex-wrap gap-1" title={labels.join(', ')}>
      <span className="sr-only">{`תוויות: ${labels.join(', ')}`}</span>
      {shown.map((l, i) => <span key={`${l}-${i}`} aria-hidden="true" className="max-w-full"><WorkChip><Ltr>{l}</Ltr></WorkChip></span>)}
      {labels.length > 2 && <span aria-hidden="true"><WorkChip>+{labels.length - 2}</WorkChip></span>}
    </span>
  )
}

export function IssueTypeCell({ item }) {
  return item.issueType ? <span className="text-body-sm">{item.issueType}</span> : <Muted srOnly="ללא סוג">ללא סוג</Muted>
}

const PRIORITY_TONE = { P0: 'error', P1: 'warning', P2: 'info', P3: 'neutral' }
const PRIORITY_ICON = { P0: 'error', P1: 'warning', P2: 'info', P3: 'info' }

export function PriorityCell({ item }) {
  if (!item.priority) return <Muted srOnly="ללא עדיפות">ללא עדיפות</Muted>
  return <WorkChip tone={PRIORITY_TONE[item.priority] || 'neutral'} icon={PRIORITY_ICON[item.priority]}>{PRIORITY_LABELS[item.priority] || item.priority}</WorkChip>
}

export function EffortCell({ item }) {
  if (!item.effort) return <Muted srOnly="ללא הערכת מאמץ">ללא הערכת מאמץ</Muted>
  return <span className="text-body-sm">{EFFORT_LABELS[item.effort] || item.effort}</span>
}

export function AreaCell({ item }) {
  return item.area ? <span className="text-body-sm">{item.area}</span> : <Muted srOnly="ללא תחום">ללא תחום</Muted>
}

export function StatusCell({ item }) {
  return item.status ? <span className="text-body-sm">{item.status}</span> : <Muted srOnly="ללא שלב">ללא שלב</Muted>
}

export function VersionCell({ item }) {
  const v = item.version
  const milestone = item.milestone?.title
  if (!v && !milestone) return <span className="text-label-sm text-on-surface-variant">{NO_VERSION_LABEL}</span>
  const label = v ? v.orgVersion || v.canonical || v.raw : milestone
  const showMilestone = milestone && milestone !== label
  return (
    <span className="block leading-tight" title={milestone || label}>
      <span className="block truncate text-body-sm"><Ltr>{label}</Ltr></span>
      {showMilestone && <span className="block truncate text-label-sm text-on-surface-variant">{milestone}</span>}
    </span>
  )
}

export function LinkedPrsCell({ item }) {
  const prs = item.linkedPrs || []
  if (!prs.length) return <Muted srOnly="אין PR מקושר">אין PR מקושר</Muted>
  return (
    <ul className="m-0 list-none p-0 leading-tight">
      {prs.slice(0, 2).map((p) => {
        const key = linkedPrStateKey(p)
        const ci = key === 'open' && p.ci && !['none', 'unknown'].includes(p.ci) ? ` · בדיקות ${CI_LABELS[p.ci]}` : ''
        return (
          <li key={`${p.key}-${key}`} className="truncate text-label-sm" title={`${p.key}: ${PR_STATE_LABELS[key]}${ci}`}>
            <Ltr>{p.key}</Ltr> <span className="text-on-surface-variant">{PR_STATE_LABELS[key]}{ci}</span>
          </li>
        )
      })}
      {prs.length > 2 && <li className="text-label-sm text-on-surface-variant">ועוד {prs.length - 2}</li>}
    </ul>
  )
}

export function ClosesCell({ item }) {
  const list = item.closingIssues || []
  if (!list.length) return <Muted srOnly="לא סוגר משימות">לא סוגר משימות</Muted>
  return (
    <span className="block text-body-sm" title={list.join(', ')}>
      {list.slice(0, 2).map((k, i) => <span key={`${k}-${i}`}>{i > 0 && ', '}<Ltr>{k}</Ltr></span>)}
      {list.length > 2 && <span className="text-on-surface-variant"> ועוד {list.length - 2}</span>}
    </span>
  )
}

export function ReviewCell({ item }) {
  const decision = item.reviewDecision && REVIEW_DECISION_LABELS[item.reviewDecision]
  const ci = item.ci && item.ci !== 'none' && item.ci !== 'unknown' ? `בדיקות ${CI_LABELS[item.ci]}` : null
  const merge = item.mergeable === 'CONFLICTING' ? MERGEABLE_LABELS.CONFLICTING : null
  const parts = [decision, ci, merge].filter(Boolean)
  if (!parts.length) return <Muted srOnly="אין מידע על סקירה">אין מידע על סקירה</Muted>
  return <span className="block text-label-sm leading-tight" title={parts.join(' · ')}>{parts.map((p, i) => <span key={`${p}-${i}`} className="block truncate">{p}</span>)}</span>
}

export function DateCell({ date }) {
  return date ? <span className="text-body-sm text-on-surface-variant"><RelativeTime date={date} /></span> : <Muted srOnly="ללא תאריך">ללא תאריך</Muted>
}

export function WaitingCell({ item }) {
  const key = item.waitingOn || 'none'
  if (key === 'none') return <Muted srOnly={WAITING_ON_LABELS.none}>{WAITING_ON_LABELS.none}</Muted>
  return <span className="text-body-sm">{WAITING_ON_LABELS[key] || key}</span>
}

export function ReportCell({ item }) {
  const id = item.reportLink?.reportId
  if (!id) return <Muted srOnly="אין דיווח מקושר">אין דיווח מקושר</Muted>
  return (
    <a href={`/library/admin/app-reports/${encodeURIComponent(id)}`} className="text-body-sm text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
      פתיחת הדיווח<span className="sr-only"> של {item.key}</span>
    </a>
  )
}

/** "הקשר אליי": למה הפריט מופיע בתצוגה האישית, ומה ממתין לפעולה שלי. משוער (מקטלוג / פעילות) מסומן תמיד "לפי פעילות, לא רשמי" */
export function MineCell({ item }) {
  const rel = item.mine?.relations || []
  const wom = item.mine?.waitingOnMe
  if (!rel.length && !wom) return <Muted srOnly="אין הקשר אישי">אין הקשר אישי</Muted>
  const text = rel.map((r) => MINE_RELATION_LABELS[r] || r).join(', ')
  return (
    <span className="block leading-tight" title={[text, wom?.he, item.mine?.inferred ? INFERRED_LABEL : null].filter(Boolean).join(' — ')}>
      {text && <span className="block truncate text-body-sm">{text}</span>}
      {wom && <span className="block truncate text-label-sm font-medium text-on-surface">ממתין לי: {wom.he}</span>}
      {item.mine?.inferred && <span className="block truncate text-label-sm text-on-surface-variant">{INFERRED_LABEL}</span>}
    </span>
  )
}

/** קבוצת משימה פנויה (freeTasks): תווית, והסבר ב-title */
export function FreeCell({ item }) {
  if (!item.free) return <Muted srOnly="לא סווגה">לא סווגה</Muted>
  return <span className="block truncate text-body-sm" title={item.free.hint}>{item.free.label}</span>
}

/** id של עמודה → רכיב תא (חוץ מכותרת, שמטופלת בטבלה / בכרטיס כי היא פותחת את הפרטים) */
export const CELLS = {
  number: ({ item }) => <NumberCell item={item} />,
  repo: ({ item }) => <RepoCell item={item} />,
  state: ({ item }) => <StateCell item={item} />,
  status: ({ item }) => <StatusCell item={item} />,
  assignees: ({ item }) => <AssigneesCell item={item} />,
  maintainers: ({ item }) => <MaintainersCell item={item} />,
  labels: ({ item }) => <LabelsCell item={item} />,
  issueType: ({ item }) => <IssueTypeCell item={item} />,
  priority: ({ item }) => <PriorityCell item={item} />,
  effort: ({ item }) => <EffortCell item={item} />,
  area: ({ item }) => <AreaCell item={item} />,
  version: ({ item }) => <VersionCell item={item} />,
  linkedPrs: ({ item }) => <LinkedPrsCell item={item} />,
  closes: ({ item }) => <ClosesCell item={item} />,
  review: ({ item }) => <ReviewCell item={item} />,
  created: ({ item }) => <DateCell date={item.createdAt} />,
  updated: ({ item }) => <DateCell date={item.updatedAt} />,
  waitingOn: ({ item }) => <WaitingCell item={item} />,
  report: ({ item }) => <ReportCell item={item} />,
  mine: ({ item }) => <MineCell item={item} />,
  free: ({ item }) => <FreeCell item={item} />,
}
