'use client'

import Tabs, { tabPanelProps } from '@/components/ui/Tabs'
import { HUB_TABS } from '@/lib/workhub/presets'
import { MSG } from './messages'

export const TAB_ID_PREFIX = 'workhub'

const ITEMS = HUB_TABS.map((t) => ({ id: t.id, label: t.label }))

/**
 * לשוניות הלוח (HUB_TABS) — ui/Tabs: tablist עם חיצים / Home / End, השורה נגללת בתוך עצמה (לא הדף), והלשונית הפעילה בפס תחתון.
 * לוח הלשונית (tabpanel) מסופק ע"י tabPanelProps(TAB_ID_PREFIX, tab).
 * @param {{ tab: string, onChange: (id: string) => void }} props
 */
export default function TabBar({ tab, onChange }) {
  return <Tabs label={MSG.tabsLabel} idPrefix={TAB_ID_PREFIX} items={ITEMS} value={tab} onChange={onChange} />
}

export const workTabPanelProps = (tab) => tabPanelProps(TAB_ID_PREFIX, tab)
