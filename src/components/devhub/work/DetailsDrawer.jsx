'use client'

import Drawer from '@/components/ui/Drawer'
import Ltr from '@/components/ui/Ltr'
import IssueDetailsPanel from './details/IssueDetailsPanel'

/**
 * חלונית הפרטים: מגירה נגישה (ui/Drawer — role="dialog" + aria-modal, לכידת פוקוס, Esc / רקע / ✕ סוגרים, גלילת הדף ננעלת)
 * שעוטפת את IssueDetailsPanel (חוזה: item, viewer {login, canWrite}, onClose, onChanged). הפוקוס חוזר לפריט שפתח (גם אם
 * השורה צוירה מחדש בחלון הגלילה — מחפשים לפי data-item-key). onChanged = טעינה מחדש של הרשימה (בלי להמתין לרענון ידני).
 *
 * @param {{ item: object, viewer: { login: string|null, canWrite: boolean }, onClose: () => void, onChanged: () => void }} props
 */
export default function DetailsDrawer({ item, viewer, onClose, onChanged }) {
  const returnFocus = () => {
    const key = globalThis.CSS?.escape ? CSS.escape(item.key) : item.key.replace(/["\\#]/g, '\\$&')
    return document.querySelector(`[data-item-key="${key}"]`)
  }
  return (
    <Drawer
      title={<><Ltr>{item.key}</Ltr> · {item.repoHe && item.repoHe !== item.repo ? item.repoHe : item.repo}</>}
      subtitle={item.title}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <IssueDetailsPanel item={item} viewer={viewer} onClose={onClose} onChanged={onChanged} />
    </Drawer>
  )
}
