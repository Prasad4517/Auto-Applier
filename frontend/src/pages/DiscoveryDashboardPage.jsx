import { Activity, AlertTriangle, BarChart3, CheckCircle2, Clock3, Database, Gauge, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import WorkspaceHeader from '../components/WorkspaceHeader'
import '../discovery-dashboard.css'
import {
  DISCOVERY_DASHBOARD_QUERY_PAGE_SIZE,
  DISCOVERY_DASHBOARD_REFRESH_INTERVAL_MS,
  DISCOVERY_DASHBOARD_RUN_PAGE_SIZE,
  DISCOVERY_DASHBOARD_PERIODS,
  DISCOVERY_HEALTH_LABELS,
  DISCOVERY_PROVIDER_LABELS,
  DISCOVERY_RUN_STATUS_OPTIONS,
  DISCOVERY_SOURCE_TYPES,
} from '../constants/discovery-constants'
import {
  buildActivitySeries,
  buildDiscoveryDashboardQuery,
  formatDashboardCount,
  formatDashboardRate,
  formatDashboardTime,
  getDiscoveryDashboardViewState,
} from '../utils/discovery-dashboard'

function todayUtc() {
  return new Date().toISOString().slice(0, 10)
}

function daysAgoUtc(days) {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

function statusClass(value) {
  return `discovery-status discovery-status--${String(value || 'unknown').replace(/[^a-z0-9_-]/gi, '')}`
}

function ActivityChart({ rows }) {
  const series = buildActivitySeries(rows)
  if (series.length === 0) {
    return <div className="discovery-chart-empty"><Activity size={18} aria-hidden="true" /><span>No activity was recorded in this date range.</span></div>
  }
  const maximum = Math.max(1, ...series.map((row) => row.newJobs))
  const coordinates = series.map((row, index) => {
    const x = series.length === 1 ? 50 : 4 + (index / (series.length - 1)) * 92
    const y = 82 - (row.newJobs / maximum) * 66
    return { ...row, x, y }
  })
  const points = coordinates.map((row) => `${row.x},${row.y}`).join(' ')
  return (
    <div className="discovery-chart-wrap">
      <svg className="discovery-activity-chart" viewBox="0 0 100 90" role="img" aria-label={`New jobs discovered per day, ${series.map((row) => `${row.date}: ${row.newJobs}`).join(', ')}`}>
        <line x1="4" x2="96" y1="82" y2="82" className="discovery-chart-axis" />
        <line x1="4" x2="96" y1="49" y2="49" className="discovery-chart-gridline" />
        <line x1="4" x2="96" y1="16" y2="16" className="discovery-chart-gridline" />
        {coordinates.length > 1 && <polyline points={points} className="discovery-chart-line" />}
        {coordinates.map((row) => <circle key={row.date} cx={row.x} cy={row.y} r="1.8" className="discovery-chart-dot"><title>{`${row.date}: ${row.newJobs} new jobs`}</title></circle>)}
      </svg>
      <div className="discovery-chart-labels"><span>{series[0].date}</span><span>{series.at(-1).date}</span></div>
    </div>
  )
}

function MetricCard({ icon: Icon, label, value, detail }) {
  return (
    <article className="discovery-metric-card">
      <span className="discovery-metric-icon"><Icon size={17} aria-hidden="true" /></span>
      <span className="discovery-metric-label">{label}</span>
      <strong>{formatDashboardCount(value)}</strong>
      <small>{detail}</small>
    </article>
  )
}

function QualityMetric({ label, rate }) {
  return <div className="discovery-quality-item"><span>{label}</span><strong>{formatDashboardRate(rate)}</strong>{rate?.state === 'measured' && <small>{formatDashboardCount(rate.numerator)} / {formatDashboardCount(rate.denominator)}</small>}</div>
}

function EmptyPanel({ title, detail }) {
  return <div className="discovery-panel-empty"><Database size={18} aria-hidden="true" /><strong>{title}</strong><span>{detail}</span></div>
}

export default function DiscoveryDashboardPage() {
  const { user, signOut } = useAuth()
  const [filters, setFilters] = useState({ period: '7d', provider: 'all', sourceType: 'all', status: 'all', from: daysAgoUtc(7), to: todayUtc() })
  const [dashboard, setDashboard] = useState(null)
  const [runs, setRuns] = useState(null)
  const [runPage, setRunPage] = useState(1)
  const [queryPage, setQueryPage] = useState(1)
  const [queryMetrics, setQueryMetrics] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [selectedRun, setSelectedRun] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const refreshRef = useRef(null)
  const inFlightRef = useRef(false)
  const versionRef = useRef(0)
  const hasDataRef = useRef(false)
  const detailVersionRef = useRef(0)

  const handleSignOut = useCallback(async () => {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }, [signOut])

  useEffect(() => () => { detailVersionRef.current += 1 }, [])

  useEffect(() => {
    let active = true
    let interval
    const query = buildDiscoveryDashboardQuery(filters)
    const refresh = async () => {
      if (inFlightRef.current) return
      inFlightRef.current = true
      const version = ++versionRef.current
      const hasPreviousData = hasDataRef.current
      setLoading(!hasPreviousData)
      setRefreshing(hasPreviousData)
      setError(null)
      try {
        const [dashboardResult, runsResult, queryResult] = await Promise.all([
          discoveryApi.discoveryDashboard(query),
          discoveryApi.discoveryRuns({ ...query, page: runPage, pageSize: DISCOVERY_DASHBOARD_RUN_PAGE_SIZE }),
          discoveryApi.discoveryQueryMetrics({ ...query, page: queryPage, pageSize: DISCOVERY_DASHBOARD_QUERY_PAGE_SIZE }),
        ])
        if (!active || version !== versionRef.current) return
        const validRunPage = Math.max(1, Math.min(runPage, runsResult.pageCount || 1))
        if (validRunPage !== runPage) {
          setRunPage(validRunPage)
          return
        }
        if (queryPage > 1 && queryResult.items.length === 0) {
          setQueryPage((page) => Math.max(1, page - 1))
          return
        }
        setDashboard(dashboardResult)
        setRuns(runsResult)
        setQueryMetrics(queryResult)
        hasDataRef.current = true
        setUpdatedAt(new Date())
      } catch (requestError) {
        if (active && version === versionRef.current) setError(requestError)
      } finally {
        inFlightRef.current = false
        if (active && version === versionRef.current) {
          setLoading(false)
          setRefreshing(false)
        } else {
          queueMicrotask(() => refreshRef.current?.())
        }
      }
    }
    refreshRef.current = refresh
    void refresh()
    interval = window.setInterval(() => { void refresh() }, DISCOVERY_DASHBOARD_REFRESH_INTERVAL_MS)
    return () => {
      active = false
      versionRef.current += 1
      window.clearInterval(interval)
      if (refreshRef.current === refresh) refreshRef.current = null
    }
  }, [filters, queryPage, runPage])

  async function openRun(runId) {
    if (selectedRun?.run?.id === runId) {
      detailVersionRef.current += 1
      setSelectedRun(null)
      setDetailError('')
      return
    }
    const version = ++detailVersionRef.current
    setDetailLoading(true)
    setDetailError('')
    setSelectedRun(null)
    try {
      const detail = await discoveryApi.discoveryRun(runId)
      if (version === detailVersionRef.current) setSelectedRun(detail)
    } catch (requestError) {
      if (version === detailVersionRef.current) setDetailError(requestError.message || 'Run details could not be loaded.')
    } finally {
      if (version === detailVersionRef.current) setDetailLoading(false)
    }
  }

  function updateFilter(name, value) {
    setQueryPage(1)
    setRunPage(1)
    detailVersionRef.current += 1
    setSelectedRun(null)
    setDetailError('')
    setDetailLoading(false)
    hasDataRef.current = false
    setLoading(true)
    setRefreshing(false)
    setError(null)
    setDashboard(null)
    setRuns(null)
    setQueryMetrics(null)
    setFilters((current) => ({ ...current, [name]: value }))
  }

  const viewState = getDiscoveryDashboardViewState({ loading, error, data: dashboard })
  const sourceHealth = dashboard?.sourceHealth
  const activity = dashboard?.activity || []
  const providers = dashboard?.providers || []
  const budgetUsage = dashboard?.budgetUsage || []
  const alerts = dashboard?.alerts || []
  const metrics = dashboard?.summary?.metrics || {}
  const quality = dashboard?.summary?.quality || {}

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/admin/discovery" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content discovery-dashboard" tabIndex="-1">
        <div className="workspace-title-row discovery-title-row">
          <div>
            <span className="eyebrow eyebrow--green"><Gauge size={14} aria-hidden="true" /> DISCOVERY OPERATIONS</span>
            <h1>Job discovery health</h1>
            <p>Review discovery runs, source coverage, result quality, and provider budgets from persisted metrics.</p>
          </div>
          <div className="discovery-title-actions">
            {updatedAt && <span className="discovery-updated">Updated {formatDashboardTime(updatedAt)}</span>}
            <button className="secondary-button" type="button" onClick={() => refreshRef.current?.()} disabled={refreshing || loading}>
              <RefreshCw size={14} className={refreshing ? 'discovery-refresh-spin' : ''} aria-hidden="true" />
              {refreshing ? 'Refreshing' : 'Refresh'}
            </button>
          </div>
        </div>

        <section className="discovery-filter-bar" aria-label="Filter discovery analytics">
          <label>Period<select value={filters.period} onChange={(event) => updateFilter('period', event.target.value)}>{DISCOVERY_DASHBOARD_PERIODS.map((period) => <option key={period.value} value={period.value}>{period.label}</option>)}</select></label>
          {filters.period === 'custom' && <>
            <label>From (UTC)<input type="date" value={filters.from} min={daysAgoUtc(90)} max={filters.to || todayUtc()} onChange={(event) => updateFilter('from', event.target.value)} /></label>
            <label>To (UTC)<input type="date" value={filters.to} min={filters.from > daysAgoUtc(90) ? filters.from : daysAgoUtc(90)} max={todayUtc()} onChange={(event) => updateFilter('to', event.target.value)} /></label>
          </>}
          <label>Provider<select value={filters.provider} onChange={(event) => updateFilter('provider', event.target.value)}><option value="all">All providers</option>{Object.entries(DISCOVERY_PROVIDER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Source type<select value={filters.sourceType} onChange={(event) => updateFilter('sourceType', event.target.value)}><option value="all">All source types</option>{DISCOVERY_SOURCE_TYPES.map((type) => <option key={type} value={type}>{DISCOVERY_PROVIDER_LABELS[type] || type}</option>)}</select></label>
          <label>Run status<select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>{DISCOVERY_RUN_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        </section>

        {viewState === 'loading' && <section className="discovery-loading-state" aria-busy="true" aria-label="Loading discovery analytics"><span /><span /><span /><span /></section>}
        {viewState === 'unauthorized' && <section className="discovery-message discovery-message--warning" role="alert"><ShieldCheck size={20} aria-hidden="true" /><div><h2>Administrator access required</h2><p>This page is available to the configured discovery administrator.</p></div></section>}
        {viewState === 'error' && <section className="discovery-message discovery-message--error" role="alert"><AlertTriangle size={20} aria-hidden="true" /><div><h2>Discovery data could not be loaded</h2><p>{error?.message || 'Check the connection and retry.'}</p><button className="secondary-button" type="button" onClick={() => refreshRef.current?.()}>Retry</button></div></section>}
        {viewState === 'empty' && dashboard && <section className="discovery-message discovery-message--empty"><Search size={20} aria-hidden="true" /><div><h2>No discovery runs in this range</h2><p>Choose a wider date range or review source readiness below. This dashboard does not start provider searches.</p></div></section>}

        {dashboard && viewState !== 'unauthorized' && viewState !== 'error' && (
          <>
            {alerts.length > 0 && <section className="discovery-alerts" aria-label="Discovery alerts">{alerts.map((alert) => (
              <article className={`discovery-alert discovery-alert--${alert.severity}`} key={alert.code}>
                <AlertTriangle size={16} aria-hidden="true" /><div><strong>{alert.message}</strong>{alert.action?.to && <Link to={alert.action.to}>{alert.action.label || 'Review'}</Link>}</div>
              </article>
            ))}</section>}

            <section className="discovery-metric-grid" aria-label="Discovery run totals">
              <MetricCard icon={Search} label="Unique jobs observed" value={metrics.unique_jobs_discovered} detail={`${formatDashboardCount(metrics.results_returned)} results returned`} />
              <MetricCard icon={Database} label="New jobs saved" value={metrics.jobs_saved} detail="New canonical job records" />
              <MetricCard icon={ShieldCheck} label="Source verified" value={metrics.verified_jobs} detail={`${formatDashboardCount(metrics.fresh_jobs)} currently fresh`} />
              <MetricCard icon={CheckCircle2} label="Relevant matches" value={metrics.relevant_matches} detail={`${formatDashboardCount(metrics.evaluated_matches)} profile-job checks`} />
              <MetricCard icon={Activity} label="Email application jobs" value={metrics.email_application_jobs} detail="Verified jobs with a source-listed HR email" />
              <MetricCard icon={Clock3} label="Walk-in drives" value={metrics.walkin_drives} detail={`${formatDashboardCount(dashboard.summary?.runCount)} discovery runs`} />
            </section>

            <section className="discovery-panel discovery-quality-panel">
              <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green">QUALITY RATES</span><h2>Result quality</h2></div><span>Rates keep their measured numerator and denominator; older unmeasured runs remain unknown.</span></div>
              <div className="discovery-quality-grid">
                <QualityMetric label="Extraction success" rate={quality.extractionSuccessRate} />
                <QualityMetric label="Source verification" rate={quality.sourceVerificationRate} />
                <QualityMetric label="Email application route" rate={quality.emailDiscoveryRate} />
                <QualityMetric label="Relevant match" rate={quality.relevanceRate} />
                <QualityMetric label="Fresh among verified" rate={quality.freshnessRate} />
                <QualityMetric label="Request failure" rate={quality.failureRate} />
              </div>
            </section>

            <div className="discovery-dashboard-grid">
              <section className="discovery-panel">
                <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green"><Activity size={13} aria-hidden="true" /> RUN ACTIVITY</span><h2>New jobs by day</h2></div><small>UTC</small></div>
                <ActivityChart rows={activity} />
              </section>
              <section className="discovery-panel">
                <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green"><BarChart3 size={13} aria-hidden="true" /> PROVIDERS</span><h2>Provider performance</h2></div></div>
                {providers.length === 0 ? <EmptyPanel title="No provider runs" detail="Provider metrics appear after a persisted discovery run." /> : <div className="discovery-provider-list">{providers.map((provider) => <article key={provider.provider}><div><strong>{DISCOVERY_PROVIDER_LABELS[provider.provider] || provider.provider}</strong><small>{formatDashboardCount(provider.runCount)} runs · {formatDashboardCount(provider.resultsReturned)} results</small></div><span>{formatDashboardCount(provider.newJobs)} new jobs</span><small>{formatDashboardRate(provider.quality?.relevanceRate)} relevance</small></article>)}</div>}
              </section>
            </div>

            <div className="discovery-dashboard-grid">
              <section className="discovery-panel">
                <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green"><Database size={13} aria-hidden="true" /> SOURCE COVERAGE</span><h2>Registered sources</h2></div><span className="discovery-total-chip">{formatDashboardCount(sourceHealth?.total)} total</span></div>
                {sourceHealth?.truncated && <p className="discovery-truncated-note">Showing {formatDashboardCount(sourceHealth.returned)} recent sources. Counts include all registered sources.</p>}
                <div className="discovery-health-counts">{Object.entries(sourceHealth?.counts || {}).map(([state, count]) => <span key={state}><i className={statusClass(state)} />{DISCOVERY_HEALTH_LABELS[state] || state}<strong>{formatDashboardCount(count)}</strong></span>)}</div>
                {!sourceHealth?.items?.length ? <EmptyPanel title="No registered sources" detail="Add a reviewed source in discovery settings to track its health here." /> : <div className="discovery-table-scroll"><table className="discovery-table"><thead><tr><th>Source</th><th>Health</th><th>Permission / access</th><th>Last scan</th><th>Last success</th><th>Next scan</th><th>Failures / last error</th><th>Jobs observed / new</th></tr></thead><tbody>{sourceHealth.items.map((source) => <tr key={source.id}><td><strong>{source.name || source.type}</strong><small>{DISCOVERY_PROVIDER_LABELS[source.type] || source.type}{source.country ? ` · ${source.country}` : ''}</small></td><td><span className={statusClass(source.health)}>{DISCOVERY_HEALTH_LABELS[source.health] || source.health}</span></td><td>{source.permissionStatus} · {source.enabled ? 'enabled' : 'disabled'}<small>{source.permissionReferenceAvailable ? 'reference recorded' : 'reference missing'}</small></td><td>{formatDashboardTime(source.lastScanAt)}</td><td>{formatDashboardTime(source.lastSuccessfulScanAt)}</td><td>{formatDashboardTime(source.nextScheduledScanAt)}</td><td>{formatDashboardCount(source.consecutiveFailures)} consecutive<small>{source.lastFailureReason || 'No current failure code'}</small></td><td>{formatDashboardCount(source.jobsObserved)} observed<small>{formatDashboardCount(source.newJobsDiscovered)} new</small></td></tr>)}</tbody></table></div>}
                <div className="discovery-coverage-summary"><span>Approved <strong>{formatDashboardCount(dashboard.coverage?.approved)}</strong></span><span>Enabled <strong>{formatDashboardCount(dashboard.coverage?.enabled)}</strong></span><span>Successfully scanned <strong>{formatDashboardCount(dashboard.coverage?.successfullyScanned)}</strong></span><span>Permission review <strong>{formatDashboardCount(dashboard.coverage?.pendingReview)}</strong></span></div>
                {dashboard.coverage?.locations?.length > 0 && <details className="discovery-location-details"><summary>Observed job locations ({dashboard.coverage.locations.length})</summary><div>{dashboard.coverage.locations.map((location, index) => <span key={`${location.country}-${location.city}-${index}`}>{[location.city, location.country].filter(Boolean).join(', ') || 'Location not listed'} <strong>{formatDashboardCount(location.observedJobs)}</strong></span>)}</div></details>}
                <p className="discovery-coverage-footnote">Coverage reflects configured sources and observed jobs. It does not represent the full job market or the complete internet.</p>
              </section>

              <section className="discovery-panel">
                <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green"><Gauge size={13} aria-hidden="true" /> MONTHLY USAGE</span><h2>Provider budgets</h2></div></div>
                <div className="discovery-budget-list">{budgetUsage.map((budget) => {
                  const limit = budget.requestLimit || 0
                  const percentage = limit > 0 ? Math.min(100, (budget.requestsUsed / limit) * 100) : 0
                  return <article key={budget.provider}><div className="discovery-budget-heading"><strong>{DISCOVERY_PROVIDER_LABELS[budget.provider] || budget.provider}</strong><span>{budget.status === 'ready' ? `${formatDashboardCount(budget.requestsUsed)} / ${formatDashboardCount(limit)} requests` : budget.status.replaceAll('_', ' ')}</span></div><div className="discovery-budget-track" role="progressbar" aria-label={`${budget.provider} monthly requests used`} aria-valuemin="0" aria-valuemax={limit || 1} aria-valuenow={limit ? Math.min(budget.requestsUsed, limit) : 0}><span style={{ width: `${percentage}%` }} /></div>{budget.creditLimit !== null && <small>{formatDashboardCount(budget.creditsUsed)} / {formatDashboardCount(budget.creditLimit)} credits</small>}{budget.provider === 'tavily' && <small>Extraction {budget.extractionStatus?.replaceAll('_', ' ') || 'unavailable'}: {formatDashboardCount(budget.extractionRequestsUsed)} / {formatDashboardCount(budget.extractionRequestLimit)} requests · {formatDashboardCount(budget.extractionCreditsUsed)} / {formatDashboardCount(budget.extractionCreditLimit)} credits</small>}</article>
                })}</div>
              </section>
            </div>

            <section className="discovery-panel">
              <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green"><BarChart3 size={13} aria-hidden="true" /> QUERY PERFORMANCE</span><h2>Search groups</h2></div><span>Query text and candidate identity are not shown.</span></div>
              {!queryMetrics?.items?.length ? <EmptyPanel title="No query quality samples" detail="Hashed query group metrics will appear as provider runs complete." /> : <div className="discovery-table-scroll"><table className="discovery-table"><thead><tr><th>Provider / query kind</th><th>Cohort</th><th>Runs</th><th>Results</th><th>Verified jobs</th><th>Relevant matches</th></tr></thead><tbody>{queryMetrics.items.map((item, index) => <tr key={`${item.provider}-${item.queryKind}-${item.cohortKey}-${index}`}><td><strong>{DISCOVERY_PROVIDER_LABELS[item.provider] || item.provider}</strong><small>{item.queryKind}</small></td><td><code>{item.cohortKey || 'Unknown cohort'}</code></td><td>{formatDashboardCount(item.queryRuns)}</td><td>{formatDashboardCount(item.results_returned)}</td><td>{formatDashboardCount(item.verified_jobs)} <small>{formatDashboardRate(item.quality?.sourceVerificationRate)}</small></td><td>{formatDashboardCount(item.relevant_matches)} <small>{formatDashboardRate(item.quality?.relevanceRate)}</small></td></tr>)}</tbody></table></div>}
              {(queryMetrics?.hasMore || queryPage > 1) && <div className="discovery-pagination"><button className="secondary-button discovery-load-more" type="button" onClick={() => setQueryPage((page) => Math.max(1, page - 1))} disabled={queryPage <= 1}>Previous query page</button><span>Page {queryMetrics?.page || queryPage}</span><button className="secondary-button discovery-load-more" type="button" onClick={() => setQueryPage((page) => page + 1)} disabled={!queryMetrics?.hasMore}>Next query page</button></div>}
            </section>

            <section className="discovery-panel">
              <div className="discovery-panel-heading"><div><span className="eyebrow eyebrow--green"><Clock3 size={13} aria-hidden="true" /> RUN HISTORY</span><h2>Recent discovery runs</h2></div><span>{formatDashboardCount(runs?.total)} matching runs</span></div>
              {!runs?.items?.length ? <EmptyPanel title="No runs in this range" detail="Completed and failed runs will be listed here." /> : <div className="discovery-run-list">{runs.items.map((run) => <article key={run.id} className="discovery-run-item"><div className="discovery-run-primary"><div><strong>{DISCOVERY_PROVIDER_LABELS[run.provider] || run.provider || 'Discovery run'}</strong><small>{formatDashboardTime(run.started_at)} · {run.run_type}</small></div><span className={statusClass(run.status)}>{run.status}</span></div><div className="discovery-run-stats"><span>{formatDashboardCount(run.metrics?.results_returned)} results</span><span>{formatDashboardCount(run.metrics?.jobs_saved)} new jobs</span><span>{formatDashboardCount(run.metrics?.credits_consumed)} credits</span>{run.error_code && <span className="discovery-error-code">{run.error_code}</span>}</div><button className="discovery-run-detail-button" type="button" onClick={() => openRun(run.id)} disabled={detailLoading}>{detailLoading ? 'Loading details' : selectedRun?.run?.id === run.id ? 'Hide query detail' : 'View query detail'}</button>{selectedRun?.run?.id === run.id && <div className="discovery-run-detail">{selectedRun.queryGroups?.length ? selectedRun.queryGroups.map((group, index) => <div key={`${group.query_kind}-${group.cohortKey}-${index}`}><strong>{group.query_kind}</strong><span>cohort {group.cohortKey} · {formatDashboardCount(group.queries_attempted)} requests · {formatDashboardCount(group.results_returned)} results · {group.priority_adjustment > 0 ? '+' : ''}{group.priority_adjustment} priority ({group.priority_reason})</span></div>) : <span>No per-query metrics were recorded for this run.</span>}{selectedRun.queryGroupsTruncated && <small>Only the first 100 query groups are shown.</small>}</div>}</article>)}</div>}
              {detailError && <p className="discovery-detail-error" role="alert">{detailError}</p>}
              {runs?.pageCount > 1 && <div className="discovery-pagination"><button className="secondary-button discovery-load-more" type="button" onClick={() => setRunPage((page) => Math.max(1, page - 1))} disabled={runPage <= 1}>Previous runs</button><span>Page {runs.page} of {runs.pageCount}</span><button className="secondary-button discovery-load-more" type="button" onClick={() => setRunPage((page) => page + 1)} disabled={runPage >= runs.pageCount}>Next runs</button></div>}
            </section>
          </>
        )}
      </div>
    </main>
  )
}
