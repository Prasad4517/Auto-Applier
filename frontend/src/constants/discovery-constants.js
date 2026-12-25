export const DISCOVERY_INGESTION_STATUS_LABELS = Object.freeze({
  pending: 'Pending',
  running: 'Running',
  succeeded: 'Succeeded',
  ignored: 'Ignored',
  failed: 'Failed',
})

export const DISCOVERY_INGESTION_STATUSES = Object.freeze(Object.keys(DISCOVERY_INGESTION_STATUS_LABELS))

export const DISCOVERY_PROVIDER_LABELS = Object.freeze({
  tavily: 'Tavily',
  brave: 'Brave',
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  rss: 'RSS feed',
  jooble: 'Jooble',
  hacker_news: 'Hacker News',
})

export const DISCOVERY_SOURCE_TYPES = Object.freeze([
  'greenhouse',
  'lever',
  'ashby',
  'rss',
  'jooble',
  'hacker_news',
])

export const DISCOVERY_DASHBOARD_PERIODS = Object.freeze([
  { value: 'today', label: 'Today (UTC)' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom range' },
])

export const DISCOVERY_RUN_STATUS_OPTIONS = Object.freeze([
  { value: 'all', label: 'All statuses' },
  { value: 'running', label: 'Running' },
  { value: 'succeeded', label: 'Succeeded' },
  { value: 'partial', label: 'Partial' },
  { value: 'failed', label: 'Failed' },
])

export const DISCOVERY_DASHBOARD_REFRESH_INTERVAL_MS = 60_000
export const DISCOVERY_DASHBOARD_RUN_PAGE_SIZE = 8
export const DISCOVERY_DASHBOARD_QUERY_PAGE_SIZE = 10

export const DISCOVERY_HEALTH_LABELS = Object.freeze({
  healthy: 'Healthy',
  degraded: 'Degraded',
  failed: 'Failed',
  backoff: 'Backoff',
  disabled: 'Disabled',
  pending_review: 'Pending review',
  blocked: 'Blocked',
  not_configured: 'Not configured',
  never_scanned: 'Never scanned',
})

export const OPPORTUNITY_SUMMARY_CARDS = Object.freeze([
  { key: 'totalJobs', label: 'Matched jobs', detail: 'Verified, current roles that meet the match threshold', to: '/jobs' },
  { key: 'emailJobs', label: 'Email applications', detail: 'Matched roles with a source-listed HR address', to: '/jobs?application=email' },
  { key: 'websiteJobs', label: 'Career portal roles', detail: 'Matched roles that apply through a website', to: '/jobs?application=website' },
  { key: 'walkinDrives', label: 'Walk-in drives', detail: 'Upcoming or date-unconfirmed matching drives', to: '/walk-in-drives' },
])
