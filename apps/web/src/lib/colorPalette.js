/**
 * Quick card color palette and shared recent custom colors helpers.
 * Pure functions with no browser globals so Node tests can exercise them directly.
 */

export const DEFAULT_QUICK_PALETTE = [
  '#ff9329',
  '#ffffff',
  '#ef4444',
  '#10b981',
  '#00d2ff',
  '#a855f7',
]

export const MAX_RECENT_CUSTOM_COLORS = 5

/**
 * Normalize a 6-digit hex color string into lowercase '#rrggbb'.
 * Accepts optional leading '#'. Returns null if invalid.
 */
export function normalizeHex(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return null
  return `#${raw.toLowerCase()}`
}

/**
 * Sanitize an arbitrary palette candidate into a 6-slot lowercase hex array,
 * falling back slot-by-slot to DEFAULT_QUICK_PALETTE.
 */
export function sanitizeQuickPalette(list) {
  return DEFAULT_QUICK_PALETTE.map((fallback, idx) => {
    const candidate = Array.isArray(list) ? normalizeHex(list[idx]) : null
    return candidate ?? fallback
  })
}

/**
 * Return true when all 6 palette slots match DEFAULT_QUICK_PALETTE.
 */
export function isDefaultQuickPalette(list) {
  const safe = sanitizeQuickPalette(list)
  return DEFAULT_QUICK_PALETTE.every((hex, idx) => safe[idx] === hex.toLowerCase())
}

/**
 * Replace one slot (0..5) in the 6-slot quick palette cleanly.
 * Returns a sanitized copy unchanged if the slot index or hex is invalid.
 */
export function updatePaletteSlotValue(list, slotIndex, hex) {
  const safe = sanitizeQuickPalette(list)
  const norm = normalizeHex(hex)
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= safe.length || !norm) {
    return safe
  }
  const next = [...safe]
  next[slotIndex] = norm
  return next
}

/**
 * Insert a custom color at the head of the recent custom colors MRU list,
 * deduplicating case-insensitively and capping at MAX_RECENT_CUSTOM_COLORS.
 */
export function recordRecentCustomColor(recentList, hex) {
  const norm = normalizeHex(hex)
  const existing = Array.isArray(recentList)
    ? recentList.map(normalizeHex).filter(Boolean)
    : []
  if (!norm) return existing.slice(0, MAX_RECENT_CUSTOM_COLORS)
  return [norm, ...existing.filter((item) => item !== norm)].slice(0, MAX_RECENT_CUSTOM_COLORS)
}

/**
 * Determine whether an active hex falls outside the 6 predefined quick slots.
 */
export function isCustomColorOutsidePalette(hex, palette) {
  const norm = normalizeHex(hex)
  if (!norm) return false
  const safe = sanitizeQuickPalette(palette)
  return !safe.includes(norm)
}
