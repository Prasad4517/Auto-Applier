export function listText(values) {
  return Array.isArray(values)
    ? values.map((value) => typeof value === 'string' ? value : value?.name || value?.value).filter(Boolean).join(', ')
    : ''
}

export function locationLabel(item) {
  return [item?.city, item?.state, item?.country].filter((part) => typeof part === 'string' && part.trim()).join(', ') || 'Location not listed'
}

export function sourceLabel(sourceUrl, sourceName) {
  const url = safeHttpUrl(sourceUrl)
  return url ? new URL(url).hostname.replace(/^www\./i, '') : sourceName || 'Source not listed'
}

export function safeHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : ''
  } catch {
    return ''
  }
}

export function formatCheckedAt(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not recorded'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

export function formatShortDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
}

export function matchLabel(value) {
  if (!Number.isFinite(value)) return 'Match unavailable'
  if (value >= 75) return 'Strong match'
  if (value >= 50) return 'Good match'
  return 'Possible match'
}

export function walkinDateInfo(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) return { day: '--', month: 'Date', fullDate: 'Date not confirmed', daysLeft: null }
  const [year, month, day] = match.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { day: '--', month: 'Date', fullDate: 'Date not confirmed', daysLeft: null }
  }
  const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]))
  const today = Date.UTC(Number(todayParts.year), Number(todayParts.month) - 1, Number(todayParts.day))
  return {
    day: String(day).padStart(2, '0'),
    month: new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }).format(date),
    fullDate: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(date),
    daysLeft: Math.round((date.getTime() - today) / 86400000),
  }
}
