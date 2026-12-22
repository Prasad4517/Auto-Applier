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
  jooble: 'Jooble',
})

export const OPPORTUNITY_SUMMARY_CARDS = Object.freeze([
  { key: 'totalJobs', label: 'Matched jobs', detail: 'Verified, current roles that meet the match threshold', to: '/jobs' },
  { key: 'emailJobs', label: 'Email applications', detail: 'Matched roles with a source-listed HR address', to: '/jobs?application=email' },
  { key: 'websiteJobs', label: 'Career portal roles', detail: 'Matched roles that apply through a website', to: '/jobs?application=website' },
  { key: 'walkinDrives', label: 'Walk-in drives', detail: 'Upcoming or date-unconfirmed matching drives', to: '/walk-in-drives' },
])
