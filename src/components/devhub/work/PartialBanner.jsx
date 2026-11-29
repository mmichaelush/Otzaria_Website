'use client'

import Button from '@/components/ui/Button'
import Notice from '@/components/ui/Notice'
import { INFO_REASON_CODES, MSG } from './messages'
import { reasonRepoText } from './format'

/**
 * הבאנרים של "הרשימה חלקית": כל סיבת partial מהשרת (truncated / rate-limited / repo failed / ...) וכל סיבה מצד הלקוח,
 * בעברית, עם שמות המאגרים הנוגעים. לעולם לא נרמז שהרשימה שלמה כשהיא חלקית — ובזמן טעינה מוצג במפורש ש"הרשימה עדיין נטענת".
 * סיבות מידע (רענון הוגבל / מידע שמור) מוצגות בנפרד, בלי הכותרת "חלקית".
 *
 * @param {{ reasons: { code: string, he: string, repos?: string[] }[], loading?: boolean, loaded?: number, total?: number,
 *   hebrewNames?: Record<string,string>, onRetry?: () => void }} props
 */
export default function PartialBanner({ reasons = [], loading = false, loaded = 0, total = 0, hebrewNames = {}, onRetry }) {
  const gaps = reasons.filter((r) => !INFO_REASON_CODES.includes(r.code))
  const infos = reasons.filter((r) => INFO_REASON_CODES.includes(r.code) && r.code !== 'more_available')
  if (!loading && !gaps.length && !infos.length) return null
  return (
    <div className="flex flex-col gap-2" data-testid="partial-banners">
      {loading && (
        <Notice tone="info" role={null} title={MSG.partialLoading}>
          {MSG.loadingMore(loaded, total)}
        </Notice>
      )}
      {gaps.length > 0 && (
        <Notice
          tone="warning"
          role="status"
          title={MSG.partialTitle}
          action={onRetry && !loading ? <Button variant="outlined" size="sm" icon="refresh" onClick={onRetry}>{MSG.retry}</Button> : null}
        >
          <p>{MSG.partialLead}</p>
          <ul className="mt-1 list-disc ps-5">
            {gaps.map((r) => {
              const where = reasonRepoText(r, hebrewNames)
              return <li key={r.code}>{r.he}{where ? <> <span className="text-on-warning-container">({where})</span></> : null}</li>
            })}
          </ul>
        </Notice>
      )}
      {infos.map((r) => (
        <Notice key={r.code} tone="info" role="status">
          {r.code === 'refresh_throttled' ? MSG.refreshThrottled : r.he}
        </Notice>
      ))}
    </div>
  )
}

