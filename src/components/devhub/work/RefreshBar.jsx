'use client'

import { useEffect, useState } from 'react'
import Button from '@/components/ui/Button'
import { relativeAge } from './format'
import { MSG } from './messages'

/** השעה הנוכחית, מתעדכנת כל intervalMs (לתצוגת "עודכן לפני ..."); null בשרת וברינדור הראשון, כדי שהשרת והדפדפן יתאימו */
function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const id = setInterval(tick, intervalMs)
    return () => { clearTimeout(first); clearInterval(id) }
  }, [intervalMs])
  return now
}

/**
 * שורת "עודכן לפני ..." + רענון ידני (refresh=1; השרת מגביל לפעם בכל 15 שניות ומחזיר הודעה, שמוצגת בבאנר).
 * fetchedAt — הישן ביותר מבין המאגרים שנטענו; stale — המידע שמור ומתרענן ברקע. הכפתור נשאר בסדר הטאב בזמן טעינה (softDisabled).
 *
 * @param {{ fetchedAt: string|null, stale?: boolean, busy?: boolean, onRefresh: () => void }} props
 */
export default function RefreshBar({ fetchedAt, stale = false, busy = false, onRefresh }) {
  const now = useNow()
  const age = fetchedAt && now ? relativeAge(fetchedAt, now) : ''
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-on-surface-variant">
      <span>
        {fetchedAt
          ? <>{MSG.updatedAgo} <time dateTime={fetchedAt}>{age || '…'}</time>{stale ? ' · מידע שמור, מתרענן ברקע' : ''}</>
          : MSG.never}
      </span>
      <Button variant="text" size="sm" icon="refresh" softDisabled={busy} onClick={onRefresh} aria-describedby="workhub-refresh-hint">
        {busy ? MSG.refreshing : MSG.refresh}
      </Button>
      <span id="workhub-refresh-hint" className="sr-only">{MSG.refreshHint}</span>
    </div>
  )
}
