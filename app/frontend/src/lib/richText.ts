import type { FlexibleTable } from '../types'

const ALLOWED_TAGS = new Set([
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'SPAN',
  'FONT',
  'BR',
  'DIV',
  'P',
])
const BLOCKED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'IMG',
  'VIDEO',
  'AUDIO',
  'LINK',
  'META',
])
const ALLOWED_STYLE_PROPERTIES = new Set([
  'color',
  'background-color',
  'font-weight',
  'font-style',
  'text-decoration',
  'font-family',
  'font-size',
])
const sanitizeCache = new Map<string, string>()

function sanitizeElement(element: HTMLElement) {
  if (BLOCKED_TAGS.has(element.tagName)) {
    element.remove()
    return
  }
  for (const child of Array.from(element.children)) {
    if (child instanceof HTMLElement) sanitizeElement(child)
    else child.remove()
  }
  if (!ALLOWED_TAGS.has(element.tagName)) {
    element.replaceWith(...Array.from(element.childNodes))
    return
  }

  const inlineColor =
    element.tagName === 'FONT' ? element.getAttribute('color') : null
  const style = element.style
  if (inlineColor) style.setProperty('color', inlineColor)
  for (const attribute of Array.from(element.attributes)) {
    if (attribute.name !== 'style') element.removeAttribute(attribute.name)
  }
  for (const property of Array.from(style)) {
    const value = style.getPropertyValue(property).trim()
    if (
      !ALLOWED_STYLE_PROPERTIES.has(property) ||
      !value ||
      /url\s*\(|expression\s*\(|javascript:/i.test(value)
    ) {
      style.removeProperty(property)
    }
  }
  if (!style.length) element.removeAttribute('style')
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function plainTextToHtml(value: string): string {
  return escapeHtml(value.replace(/\r\n?/g, '\n')).replace(/\n/g, '<br>')
}

export function sanitizeRichHtml(value: string): string {
  if (!value) return ''
  const cached = sanitizeCache.get(value)
  if (cached !== undefined) return cached

  // Parse without executing scripts, sanitize the allowlisted nodes, and
  // serialize back to a string.
  const parsed = new DOMParser().parseFromString(
    `<!doctype html><html><body>${value}</body></html>`,
    'text/html',
  )
  for (const child of Array.from(parsed.body.children)) {
    if (child instanceof HTMLElement) sanitizeElement(child)
    else child.remove()
  }
  const serializer = new XMLSerializer()
  const sanitized = Array.from(parsed.body.childNodes)
    .map((node) => serializer.serializeToString(node))
    .join('')
  if (sanitizeCache.size >= 512) {
    sanitizeCache.delete(sanitizeCache.keys().next().value as string)
  }
  sanitizeCache.set(value, sanitized)
  return sanitized
}

export function hasRichFormattingHtml(value: string): boolean {
  if (!value) return false
  const parsed = new DOMParser().parseFromString(
    `<!doctype html><html><body>${sanitizeRichHtml(value)}</body></html>`,
    'text/html',
  )
  return Array.from(parsed.body.querySelectorAll('*')).some(
    (element) =>
      element.hasAttribute('style') ||
      /^(B|STRONG|I|EM|U|FONT)$/.test(element.tagName),
  )
}

/** Replaces an element's children with already-sanitized rich HTML. */
export function setRichHtml(element: HTMLElement, value: string) {
  const parsed = new DOMParser().parseFromString(
    `<!doctype html><html><body>${value}</body></html>`,
    'text/html',
  )
  element.replaceChildren(
    ...Array.from(parsed.body.childNodes).map((node) =>
      document.importNode(node, true),
    ),
  )
}

export function richHtmlForCell(
  table: FlexibleTable,
  row: number,
  column: number,
): string {
  const stored = table.cell_html?.[`${row}:${column}`]
  return stored
    ? sanitizeRichHtml(stored)
    : plainTextToHtml((table.rows[row]?.[column] ?? '').replace(/\*\*/g, ''))
}

export function cssColorToHex(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (/^transparent$/i.test(trimmed) || /rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*0\s*\)/i.test(trimmed)) {
    return undefined
  }
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase()
  const match = trimmed.match(
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/i,
  )
  if (!match) return undefined
  return `#${[match[1], match[2], match[3]]
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('')}`
}
