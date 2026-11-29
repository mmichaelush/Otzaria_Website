'use client'

import { useMemo, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { Callout } from '../actions/ActionUi'
import { when } from './format'
import SafeMarkdown from './SafeMarkdown'
import { useComments } from './useWorkDetails'

const ASSOCIATION = { OWNER: 'בעלים', MEMBER: 'חבר בארגון', COLLABORATOR: 'משתתף', CONTRIBUTOR: 'תורם', FIRST_TIME_CONTRIBUTOR: 'תורם חדש', FIRST_TIMER: 'ראשון' }
const MINIMIZED = { spam: 'ספאם', abuse: 'פוגעני', off_topic: 'לא קשור', outdated: 'לא רלוונטי', resolved: 'נפתר', duplicate: 'כפילות' }

/**
 * תגובות: טעינה עצלה בלחיצה (לא נטענות עם הפרטים), עמוד אחד בכל פעם, ו"טען עוד" מהסמן של GitHub. התגובות מגיעות מאותו שער
 * נראות כמו הפרטים; תגובה שהוסתרה ב-GitHub מוצגת בלי תוכן.
 */
export function CommentsSection({ item, total }) {
  const [open, setOpen] = useState(false)
  const c = useComments(item)
  return (
    <section aria-labelledby="work-comments-h" className="flex flex-col gap-2">
      <h3 id="work-comments-h" className="text-title-md text-on-surface">תגובות ({total})</h3>
      {!open && <div><Button variant="outlined" icon="expand_more" onClick={() => { setOpen(true); c.load() }} disabled={total === 0}>{total === 0 ? 'אין תגובות' : 'הצגת התגובות'}</Button></div>}
      {open && c.status === 'loading' && c.items.length === 0 && <p role="status" className="text-body-sm text-on-surface-variant">טוען תגובות…</p>}
      {open && c.status === 'error' && (
        <Callout tone="error" title="טעינת התגובות נכשלה" actions={<Button variant="outlined" size="sm" icon="refresh" onClick={c.items.length ? c.more : c.load}>ניסיון חוזר</Button>}><p>{c.error?.message}</p></Callout>
      )}
      {open && c.items.length > 0 && (
        <ol className="flex flex-col gap-3">
          {c.items.map((m) => (
            <li key={m.id} className="rounded-(--radius-control) border border-outline-variant p-3">
              <p className="flex flex-wrap items-center gap-2 text-label-md text-on-surface-variant">
                <bdi dir="ltr" className="font-semibold text-on-surface">{m.author ? `@${m.author}` : 'משתמש שנמחק'}</bdi>
                {m.bot && <Badge tone="info">בוט</Badge>}
                {m.association && ASSOCIATION[m.association] && <Badge tone="neutral">{ASSOCIATION[m.association]}</Badge>}
                <span>{when(m.at)}</span>
                {m.edited && <span>(נערכה)</span>}
              </p>
              {m.minimized
                ? <p className="mt-1 text-body-sm text-on-surface-variant">התגובה הוסתרה ב-GitHub{m.reason && MINIMIZED[m.reason] ? ` (${MINIMIZED[m.reason]})` : ''}.</p>
                : <SafeMarkdown text={m.body.text} className="mt-1 text-body-md text-on-surface" />}
              {!m.minimized && m.body.truncated && <p className="text-body-sm text-on-surface-variant">התגובה ארוכה ונקטעה.</p>}
            </li>
          ))}
        </ol>
      )}
      {open && c.next && <div><Button variant="outlined" icon="expand_more" loading={c.status === 'loading'} onClick={c.more}>טען עוד תגובות</Button></div>}
      {open && c.status === 'ready' && !c.next && c.items.length > 0 && <p className="text-body-sm text-on-surface-variant">הוצגו כל התגובות ({c.total}).</p>}
    </section>
  )
}

/**
 * היסטוריית שינויים: אירועי ציר הזמן של GitHub (תוויות, שיוך, גרסה, העברה, סגירה...) ויומן הפעולות של האתר (תפיסות, שכפול,
 * פיצול), בסדר כרונולוגי. כל שורה מסומנת במקור (GitHub / האתר) בטקסט.
 */
export function HistorySection({ history, ownLog }) {
  const rows = useMemo(() => [
    ...history.items.map((e) => ({ ...e, source: 'github' })),
    ...ownLog,
  ].sort((a, b) => String(a.at).localeCompare(String(b.at))), [history.items, ownLog])
  if (!rows.length) return null
  return (
    <section aria-labelledby="work-history-h" className="flex flex-col gap-2">
      <h3 id="work-history-h" className="text-title-md text-on-surface">היסטוריית שינויים</h3>
      {history.truncated && <p className="text-body-sm text-on-surface-variant">מוצגים האירועים האחרונים בלבד; ההיסטוריה המלאה ב-GitHub.</p>}
      <ol className="flex flex-col gap-1.5">
        {rows.map((e) => (
          <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 text-body-sm">
            <time dateTime={e.at || undefined} className="text-on-surface-variant">{when(e.at)}</time>
            {e.actor && <bdi dir="ltr" className="font-semibold">@{e.actor}</bdi>}
            <span className="min-w-0 break-words">{e.text}</span>
            <span className="text-on-surface-variant">({e.source === 'site' ? 'רישום באתר' : 'GitHub'})</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
