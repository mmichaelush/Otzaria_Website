'use client'

import Ltr from '@/components/ui/Ltr'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import { fmt } from './messages'

/**
 * "המאגרים שבאחריותי": רשימה שנקבעה מהקטלוג ומפעילות — תמיד מסומנת "לפי פעילות, לא רשמי", עם הבסיס (basisHe) לכל מאגר.
 * מוצגת בלשונית "המאגרים שבאחריותי" ובלשונית "ה-PR שלי" (שם — הסבר מדוע מופיעים PR של מאגרים אלה).
 *
 * @param {{ repos: { repo: string, repoHe?: string, basisHe?: string, openIssues?: number|null, openPrs?: number|null }[], title?: string }} props
 */
export default function MyReposPanel({ repos, title = 'המאגרים שבאחריותך' }) {
  if (!repos?.length) return null
  return (
    <section aria-label={title} className="rounded-(--radius-card) border border-outline-variant bg-surface p-3">
      <h3 className="text-title-sm text-on-surface">{title} <span className="text-label-md font-normal text-on-surface-variant">({INFERRED_LABEL})</span></h3>
      <ul className="m-0 mt-2 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {repos.map((r) => (
          <li key={r.repo} className="min-w-0 rounded-(--radius-control) bg-surface-container px-3 py-2">
            <span className="block truncate text-body-md text-on-surface">{r.repoHe && r.repoHe !== r.repo ? r.repoHe : <Ltr>{r.repo}</Ltr>}{r.repoHe && r.repoHe !== r.repo && <span className="text-on-surface-variant"> (<Ltr>{r.repo}</Ltr>)</span>}</span>
            {r.basisHe && <span className="block text-label-sm text-on-surface-variant">{r.basisHe}</span>}
            {(typeof r.openIssues === 'number' || typeof r.openPrs === 'number') && (
              <span className="block text-label-sm text-on-surface">
                {typeof r.openIssues === 'number' && `${fmt(r.openIssues)} משימות פתוחות`}
                {typeof r.openIssues === 'number' && typeof r.openPrs === 'number' && ' · '}
                {typeof r.openPrs === 'number' && `${fmt(r.openPrs)} PR פתוחים`}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
