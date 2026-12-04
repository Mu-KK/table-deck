import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

const RECENT_COLORS_KEY = 'deck.report.cellColors'
const THEME_COLORS = [
  ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#70ad47', '#5b9bd5', '#ffc000'],
  ['#f2f2f2', '#7f7f7f', '#d0cece', '#d9e1f2', '#deebf7', '#fce4d6', '#ededed', '#e2efda', '#ddebf7', '#fff2cc'],
  ['#d9d9d9', '#595959', '#aea9a9', '#b4c6e7', '#bdd7ee', '#f8cbad', '#dbdbdb', '#c6e0b4', '#bdd7ee', '#ffe699'],
  ['#bfbfbf', '#404040', '#898989', '#8497b0', '#9dc3e6', '#f4b183', '#c9c9c9', '#a9d08e', '#9dc3e6', '#ffd966'],
  ['#a6a6a6', '#262626', '#6b6767', '#344a68', '#2f75b5', '#c65911', '#767171', '#548235', '#2e75b6', '#bf9000'],
]
const STANDARD_COLORS = [
  '#c00000',
  '#ff0000',
  '#ffc000',
  '#ffff00',
  '#92d050',
  '#00b050',
  '#00b0f0',
  '#0070c0',
  '#002060',
  '#7030a0',
]

function readRecentColors(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_COLORS_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => /^#[0-9a-f]{6}$/i.test(value)).slice(0, 10)
      : []
  } catch {
    return []
  }
}

export function ReportColorPalette({
  label,
  currentColor,
  children,
  onSelect,
}: {
  label: string
  currentColor?: string
  children: ReactNode
  onSelect: (color: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [recent, setRecent] = useState<string[]>(readRecentColors)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const apply = (value: string) => {
    onSelect(value)
    if (/^#[0-9a-f]{6}$/i.test(value)) {
      const next = [value, ...recent.filter((item) => item !== value)].slice(0, 10)
      setRecent(next)
      try {
        window.localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next))
      } catch {
        // The selected color still applies when storage is unavailable.
      }
    }
    setOpen(false)
  }

  return (
    <div className="sheet-color-picker" ref={rootRef}>
      <button
        type="button"
        className={`sheet-color-trigger ${open ? 'is-open' : ''}`}
        title={label}
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
      >
        {children}
        <span
          className="sheet-color-current"
          style={{ backgroundColor: currentColor || 'transparent' }}
        />
        <ChevronDown size={9} />
      </button>
      {open && (
        <div
          className="sheet-color-menu"
          role="dialog"
          aria-label={`${label}色板`}
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="sheet-color-heading">
            <strong>主题颜色</strong>
            <button type="button" onClick={() => apply('')}>
              自动
            </button>
          </div>
          <div className="sheet-theme-colors">
            {THEME_COLORS.map((row, rowIndex) => (
              <div key={rowIndex}>
                {row.map((value) => (
                  <button
                    type="button"
                    key={`${rowIndex}-${value}`}
                    className="sheet-color-swatch"
                    title={value.toUpperCase()}
                    aria-label={value.toUpperCase()}
                    style={{ backgroundColor: value }}
                    onClick={() => apply(value)}
                  />
                ))}
              </div>
            ))}
          </div>
          <strong className="sheet-color-section-title">标准色</strong>
          <div className="sheet-standard-colors">
            {STANDARD_COLORS.map((value) => (
              <button
                type="button"
                key={value}
                className="sheet-color-swatch"
                title={value.toUpperCase()}
                aria-label={value.toUpperCase()}
                style={{ backgroundColor: value }}
                onClick={() => apply(value)}
              />
            ))}
          </div>
          <strong className="sheet-color-section-title">最近使用颜色</strong>
          <div className="sheet-recent-colors">
            {recent.length ? (
              recent.map((value) => (
                <button
                  type="button"
                  key={value}
                  className="sheet-color-swatch"
                  title={value.toUpperCase()}
                  aria-label={value.toUpperCase()}
                  style={{ backgroundColor: value }}
                  onClick={() => apply(value)}
                />
              ))
            ) : (
              <span>尚无最近使用颜色</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
