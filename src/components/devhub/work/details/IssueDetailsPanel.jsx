'use client'

import { useState } from 'react'
import ActionsSection from '@/components/devhub/work/actions/ActionsSection'
import { Callout } from '@/components/devhub/work/actions/ActionUi'
import Button from '@/components/ui/Button'
import Drawer from '@/components/ui/Drawer'
import { KIND_LABELS } from '@/lib/workhub/labels'
import { BodySection, Overview } from './Overview'
import { LinkedSection, RelationsSection, ReportSection } from './Related'
import { CommentsSection, HistorySection } from './Timeline'
import { useWorkDetails } from './useWorkDetails'

const GITHUB = /^https:\/\/github\.com\//

/**
 * חלונית פרטי משימה (issue / PR) — מגירה נגישה: dialog עם שם, פוקוס לכוד, Esc סוגר והפוקוס חוזר למי שפתח (ui/Drawer).
 * מציגה פרטים מלאים ופעולות ישירות (שיוך, תוויות, שדות, קישורים, העברה / שכפול / פיצול, "קח לטיפולי") בלי לעבור למסך אחר.
 *
 * חוזה (מול מסכי הרשימה): <IssueDetailsPanel item={WorkItem} viewer={{ login, canWrite }} onClose={() => void} onChanged={() => void} />
 *  - item — השורה מהרשימה; מוצגת מיד, ומוחלפת בפרטים הטריים מהשרת (GET /api/developers/work/issue).
 *  - viewer — רמז בלבד; ההרשאה האמיתית (מה מותר לצופה) מגיעה מהשרת עם הפרטים, והשרת בודק שוב בכל פעולה.
 *  - onChanged — נקראת אחרי כתיבה אמיתית ל-GitHub (לא אחרי תצוגה מקדימה / noop / שגיאה), כדי שהרשימה תתרענן.
 * returnFocus — אופציונלי: פונקציה שמחזירה את האלמנט שהפוקוס חוזר אליו בסגירה (ברירת מחדל של ui/Drawer: מי שהיה בפוקוס).
 * @param {{ item: any, viewer?: { login?: string|null, canWrite?: boolean }, onClose: () => void, onChanged?: (outcome?: any) => void, returnFocus?: () => Element|null }} props
 */
export default function IssueDetailsPanel(props) {
  if (!props.item) return null
  // מפתח לפי זהות הפריט: מעבר לפריט אחר מאפס את הטפסים והטעינה
  return <Panel key={`${props.item.nodeId || ''}:${props.item.key}`} {...props} />
}

function Panel({ item, viewer, onClose, onChanged, returnFocus }) {
  const d = useWorkDetails(item)
  const [moved, setMoved] = useState(null)
  const data = d.data
  const live = data ? { ...item, ...data.item } : item
  const subtitle = (
    <span>
      {KIND_LABELS[live.kind]} · {live.repoHe || live.repo} · <bdi dir="ltr">#{live.number}</bdi>
    </span>
  )

  return (
    <Drawer title={live.title} subtitle={subtitle} onClose={onClose} returnFocus={returnFocus}>
      <div dir="rtl" aria-busy={d.status === 'loading' || d.refreshing} className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2">
          {GITHUB.test(live.url || '') && <Button variant="outlined" size="sm" href={live.url} external iconEnd="open_in_new">פתיחה ב-GitHub</Button>}
          <Button variant="text" size="sm" icon="refresh" loading={d.refreshing} onClick={() => d.reload({ refresh: true })}>רענון</Button>
          {d.refreshing && <span role="status" className="text-body-sm text-on-surface-variant">מרענן…</span>}
        </div>

        {moved && (
          <Callout tone="success" title="המשימה הועברה למאגר אחר">
            <p>המיקום החדש: <bdi dir="ltr" className="font-semibold">{moved.to}</bdi>. {GITHUB.test(moved.url || '') && <a href={moved.url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">פתיחה ב-GitHub<span className="sr-only"> (נפתח בלשונית חדשה)</span></a>}</p>
            <p>הרשימה תתרענן; סגרו את החלונית ופתחו את המשימה במיקומה החדש.</p>
          </Callout>
        )}

        {d.status === 'error' && (
          <Callout tone="error" title="טעינת הפרטים נכשלה" actions={<Button variant="outlined" size="sm" icon="refresh" onClick={() => d.reload()}>ניסיון חוזר</Button>}>
            <p>{d.error?.message}</p>
          </Callout>
        )}
        {d.status === 'ready' && d.error && (
          <Callout tone="warning" title="הרענון נכשל — מוצג המידע שנטען קודם" actions={<Button variant="outlined" size="sm" icon="refresh" onClick={() => d.reload({ refresh: true })}>ניסיון חוזר</Button>}>
            <p>{d.error.message}</p>
          </Callout>
        )}

        <Overview item={live} />
        {d.status === 'loading' && <p role="status" className="text-body-sm text-on-surface-variant">טוען את שאר הפרטים…</p>}

        {data && (
          <>
            <BodySection body={data.body} url={live.url} />
            {!moved && (
              <ActionsSection item={item} details={data} viewer={viewer} reload={d.reload} patch={d.patch} onChanged={onChanged} onMoved={setMoved} />
            )}
            <RelationsSection relations={data.relations} />
            <LinkedSection item={live} linkedPrs={data.linkedPrs} closingIssues={data.closingIssues} />
            <CommentsSection item={live} total={data.commentsTotal} />
            <HistorySection history={data.history} ownLog={data.ownLog} />
            <ReportSection report={data.report} />
          </>
        )}
      </div>
    </Drawer>
  )
}
