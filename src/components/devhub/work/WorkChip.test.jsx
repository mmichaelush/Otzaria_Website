// ניגודיות: כל זוגות הצבע של התגיות מוגדרים בפלטת האתר וביחס ניגודיות של 4.5:1 לפחות (WCAG AA לטקסט קטן).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import WorkChip, { CHIP_TONES } from './WorkChip'

const STYLES = path.resolve(__dirname, '../../../app/styles')
const css = ['palette.css', 'colors.css'].map((f) => fs.readFileSync(path.join(STYLES, f), 'utf8')).join('\n')
const vars = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))

const toLinear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
function oklchToLinear(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clip = (x) => Math.min(1, Math.max(0, x))
  return [clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)]
}
function resolve(name, depth = 0) {
  const raw = vars.get(name)
  if (!raw || depth > 8) throw new Error(`token לא מוגדר: ${name}`)
  const ref = /^var\((--[\w-]+)\)$/.exec(raw)
  if (ref) return resolve(ref[1], depth + 1)
  const hex = /^#([0-9a-f]{6})$/i.exec(raw)
  if (hex) return [0, 2, 4].map((i) => toLinear(parseInt(hex[1].slice(i, i + 2), 16)))
  const ok = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(raw)
  if (ok) return oklchToLinear(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]))
  throw new Error(`פורמט צבע לא נתמך ב-${name}: ${raw}`)
}
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

describe('WorkChip', () => {
  test.each(Object.entries(CHIP_TONES))('הגוון %s: ניגודיות רקע/טקסט ≥ 4.5', (tone, classes) => {
    const bg = /bg-([\w-]+)/.exec(classes)[1]
    const fg = /text-([\w-]+)/.exec(classes)[1]
    const ratio = contrast(resolve(`--color-${bg}`), resolve(`--color-${fg}`))
    expect(ratio, `${tone}: ${bg} / ${fg}`).toBeGreaterThanOrEqual(4.5)
  })

  test('מציג טקסט (המשמעות לא בצבע בלבד), עם אייקון דקורטיבי ו-title', () => {
    render(<WorkChip tone="error" icon="error" title="עדיפות דחופה">דחוף</WorkChip>)
    const chip = screen.getByText('דחוף').closest('span[title]')
    expect(chip).toHaveAttribute('title', 'עדיפות דחופה')
    expect(chip.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })

  test('גוון לא מוכר נופל ל-neutral', () => {
    render(<WorkChip tone="nope">x</WorkChip>)
    expect(screen.getByText('x').parentElement.className).toContain(CHIP_TONES.neutral)
  })
})
