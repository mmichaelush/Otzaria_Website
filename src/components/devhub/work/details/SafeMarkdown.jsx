'use client'

import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/**
 * רינדור Markdown של תוכן ש-GitHub מחזיר (גוף משימה, תגובות) — תוכן של אחרים, ולכן בטוח מעיקרו:
 *  - HTML גולמי מוסתר (skipHtml) — אין הזרקת תגיות, סקריפטים או מאפיינים;
 *  - קישורים רק http / https / mailto, תמיד בלשונית חדשה עם noopener noreferrer nofollow; קישור יחסי (#12, /path) אינו קישור כאן
 *    (הוא מתייחס ל-GitHub, לא לאתר) ולכן מוצג כטקסט;
 *  - תמונות לא נטענות אוטומטית (אין פיקסל מעקב): טקסט החלופה, ואם הכתובת https — קישור לפתיחה בלשונית חדשה.
 * עיצוב בטוקנים בלבד; כיוון הטקסט auto (תוכן עברי ואנגלי מעורב).
 */
const SAFE = /^(?:https?:|mailto:)/i

/** urlTransform: מחזיר ריק לכל כתובת שאינה http(s)/mailto — react-markdown כבר מנקה javascript: וכו', וכאן מצמצמים עוד */
export const safeUrl = (url) => (SAFE.test(String(url).replace(/[\u0000- ]/g, '')) ? url : '')

function Anchor({ href, children }) {
  if (!href) return <span>{children}</span>
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="break-words text-primary underline underline-offset-2">{children}<span className="sr-only"> (נפתח בלשונית חדשה)</span></a>
}

function Img({ src, alt }) {
  const label = alt ? `[תמונה: ${alt}]` : '[תמונה]'
  if (!src || !/^https:/i.test(src)) return <span className="text-on-surface-variant">{label}</span>
  return <a href={src} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2">{label}<span className="sr-only"> (נפתח בלשונית חדשה)</span></a>
}

const COMPONENTS = {
  a: Anchor,
  img: Img,
  h1: ({ children }) => <h4 className="mt-3 mb-1 text-title-md text-on-surface">{children}</h4>,
  h2: ({ children }) => <h4 className="mt-3 mb-1 text-title-md text-on-surface">{children}</h4>,
  h3: ({ children }) => <h5 className="mt-3 mb-1 text-title-sm text-on-surface">{children}</h5>,
  h4: ({ children }) => <h5 className="mt-3 mb-1 text-title-sm text-on-surface">{children}</h5>,
  h5: ({ children }) => <h6 className="mt-2 mb-1 text-label-lg text-on-surface">{children}</h6>,
  h6: ({ children }) => <h6 className="mt-2 mb-1 text-label-lg text-on-surface">{children}</h6>,
  p: ({ children }) => <p className="my-2 break-words">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc ps-6">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal ps-6">{children}</ol>,
  blockquote: ({ children }) => <blockquote className="my-2 border-s-4 border-outline-variant ps-3 text-on-surface-variant">{children}</blockquote>,
  code: ({ children }) => <code dir="ltr" className="rounded bg-surface-container-highest px-1 text-body-sm">{children}</code>,
  pre: ({ children }) => <pre dir="ltr" tabIndex={0} aria-label="קוד" className="my-2 max-w-full overflow-x-auto rounded-(--radius-control) bg-surface-container-highest p-3 text-body-sm">{children}</pre>,
  table: ({ children }) => <div tabIndex={0} role="region" aria-label="טבלה" className="my-2 max-w-full overflow-x-auto"><table className="w-full border-collapse text-body-sm">{children}</table></div>,
  th: ({ children }) => <th className="border border-outline-variant px-2 py-1 text-start">{children}</th>,
  td: ({ children }) => <td className="border border-outline-variant px-2 py-1">{children}</td>,
  hr: () => <hr className="my-3 border-outline-variant" />,
}

/** @param {{ text: string, className?: string }} props */
export default function SafeMarkdown({ text, className }) {
  return (
    <div dir="auto" className={className || 'text-body-md text-on-surface'}>
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} urlTransform={safeUrl} components={COMPONENTS}>{text}</ReactMarkdown>
    </div>
  )
}
