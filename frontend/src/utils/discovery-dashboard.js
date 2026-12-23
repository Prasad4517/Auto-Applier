export function getDiscoveryDashboardViewState({ loading, error, data } = {}) {
  if (loading) return 'loading'
  if (error?.status === 403 || error?.code === 'DISCOVERY_ADMIN_REQUIRED') return 'unauthorized'
  if (error) return 'error'
  if (!data) return 'empty'
  return Number(data.summary?.runCount || 0) === 0 ? 'empty' : 'ready'
}

export function buildDiscoveryDashboardQuery(filters = {}, page = 1, pageSize = 10) {
  const query = {
    period: filters.period || '7d',
    provider: filters.provider || 'all',
    sourceType: filters.sourceType || 'all',
    status: filters.status || 'all',
    page,
    pageSize,
  }
  if (query.period === 'custom') {
    query.from = filters.from || ''
    query.to = filters.to || ''
  }
  return query
}

export function formatDashboardCount(value) {
  return Number.isSafeInteger(value) && value >= 0
    ? new Intl.NumberFormat().format(value)
    : '—'
}

export function formatDashboardRate(rate) {
  if (rate?.state !== 'measured' || !Number.isFinite(rate.value)) return 'Insufficient data'
  return `${rate.value.toFixed(rate.value % 1 === 0 ? 0 : 1)}%`
}

export function formatDashboardTime(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Not recorded'
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date) + ' UTC'
}

export function buildActivitySeries(activity = []) {
  const byDate = new Map()
  for (const row of Array.isArray(activity) ? activity : []) {
    if (typeof row?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue
    byDate.set(row.date, (byDate.get(row.date) || 0) + (Number.isSafeInteger(row.newJobs) ? row.newJobs : 0))
  }
  return [...byDate.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, newJobs]) => ({ date, newJobs }))
}
