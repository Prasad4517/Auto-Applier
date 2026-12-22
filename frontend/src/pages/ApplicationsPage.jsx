import { ArrowRight, ExternalLink, FileText, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import GmailConnectionPrompt from '../components/GmailConnectionPrompt'
import OpportunitySourceFooter from '../components/OpportunitySourceFooter'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { safeHttpUrl } from '../utils/opportunity-display'

const STATUS_LABELS = {
  draft: 'Draft',
  pending_approval: 'Pending',
  applied: 'Applied',
  assessment: 'Assessment',
  interview: 'Interview',
  rejected: 'Rejected',
  offer: 'Offer',
  withdrawn: 'Withdrawn',
}
const DELIVERY_LABELS = {
  queued: 'Queued',
  sending: 'Sending',
  retry_wait: 'Waiting to retry',
  sent: 'Accepted by Gmail',
  failed: 'Not sent',
  delivery_unknown: 'Delivery unknown',
  cancelled: 'Cancelled',
}
const IN_FLIGHT_DELIVERY_STATES = new Set(['queued', 'sending', 'retry_wait'])
const ACTIVE_STATUSES = new Set(['pending_approval', 'applied', 'assessment', 'interview', 'offer'])

function formatActionDate(value) {
  if (!value) return 'Date not recorded'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

export default function ApplicationsPage() {
  const { user, signOut } = useAuth()
  const requestId = useRef(0)
  const hasLoaded = useRef(false)
  const [applications, setApplications] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const load = useCallback(async ({ silent = false } = {}) => {
    const currentRequest = ++requestId.current
    if (!silent && !hasLoaded.current) setLoading(true)
    setError('')
    try {
      const result = await discoveryApi.applications()
      if (currentRequest === requestId.current) setApplications(Array.isArray(result) ? result : [])
    } catch (requestError) {
      if (currentRequest === requestId.current) setError(requestError.message || 'Could not load applications.')
    } finally {
      if (currentRequest === requestId.current && !silent) {
        hasLoaded.current = true
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    const refreshTimer = window.setInterval(() => { void load({ silent: true }) }, 15000)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(refreshTimer)
      requestId.current += 1
    }
  }, [load])

  const visibleApplications = useMemo(() => applications.filter((application) => {
    const deliveryState = application.delivery?.state
    if (statusFilter === 'draft') return application.status === 'draft' && !IN_FLIGHT_DELIVERY_STATES.has(deliveryState)
    if (statusFilter === 'active') return ACTIVE_STATUSES.has(application.status) || IN_FLIGHT_DELIVERY_STATES.has(deliveryState)
    if (statusFilter === 'closed') return ['rejected', 'withdrawn'].includes(application.status)
    return true
  }), [applications, statusFilter])

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  const filters = [['all', 'All'], ['draft', 'Drafts'], ['active', 'Active'], ['closed', 'Closed']]

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/applications" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row"><div><span className="eyebrow eyebrow--green"><FileText size={14} /> APPLICATION TRACKER</span><h1>Your applications</h1><p>Track queued applications and Gmail send results.</p></div><div className="application-header-actions"><button className="secondary-button" type="button" onClick={() => load()} disabled={loading}><RefreshCw size={14} /> Refresh</button><Link className="secondary-button" to="/jobs">Find jobs <ArrowRight size={15} /></Link></div></div>
        <WorkspaceSectionTabs label="Application area" active="/applications" items={[{ to: '/applications', label: 'Applications' }, { to: '/notifications', label: 'Notifications' }]} />
        <GmailConnectionPrompt />
        {error && applications.length > 0 && <div className="inline-message inline-message--error" role="alert"><span>{error}</span><button className="inline-retry" type="button" onClick={load}>Retry</button></div>}
        {!loading && applications.length > 0 && <div className="application-status-filters" role="group" aria-label="Filter applications by status">{filters.map(([value, label]) => <button key={value} type="button" className={statusFilter === value ? 'is-active' : ''} aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>{label}</button>)}</div>}

        {loading ? <div className="opportunity-skeleton-list" aria-label="Loading applications" aria-busy="true"><span /><span /><span /></div> : error && applications.length === 0 ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>Applications could not be loaded</h2><p>Retry to check your latest application statuses.</p><button className="secondary-button" type="button" onClick={load}>Retry</button></div>
        ) : applications.length === 0 ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>No applications yet</h2><p>Eligible email applications appear here after Gmail is connected and automatic-send permission is enabled in Settings.</p><Link className="primary-button" to="/jobs">Browse matched jobs <ArrowRight size={15} /></Link></div>
        ) : visibleApplications.length === 0 ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>No applications in this group</h2><p>Choose another status filter to review your applications.</p><button className="secondary-button" type="button" onClick={() => setStatusFilter('all')}>Show all applications</button></div>
        ) : (
          <div className="opportunity-list">
            {visibleApplications.map((application) => {
              const job = application.job
              const delivery = application.delivery
              const deliveryState = delivery?.state
              const isDraft = application.status === 'draft' && !delivery
              const isQueued = IN_FLIGHT_DELIVERY_STATES.has(deliveryState)
              const sourceUrl = safeHttpUrl(job?.source_url)
              const status = isQueued ? DELIVERY_LABELS[deliveryState] : delivery ? DELIVERY_LABELS[deliveryState] : STATUS_LABELS[application.status] || 'Status unavailable'
              const statusTone = isQueued || deliveryState === 'sent' || ACTIVE_STATUSES.has(application.status) ? 'confirmed' : deliveryState === 'failed' || deliveryState === 'delivery_unknown' || application.status === 'rejected' ? 'failed' : isDraft || application.status === 'pending_approval' ? 'review' : 'neutral'
              const lastActionAt = delivery?.sentAt || delivery?.queuedAt || application.applied_at || application.updated_at || application.created_at
              const deliveryDate = delivery?.sentAt || delivery?.nextAttemptAt || delivery?.queuedAt
              return (
                <article className="opportunity-card application-card" key={application.id}>
                  <div className="opportunity-card-top"><div><span className="opportunity-company">{job?.company_name || 'Company not listed'}</span><h2>{job?.title || 'Job application'}</h2><p>{job?.city || 'Location not listed'}</p><time className="application-last-action" dateTime={lastActionAt || undefined}>Last activity: {formatActionDate(lastActionAt)}</time></div><span className={`verification-badge verification-badge--${statusTone}`}>{status}</span></div>
                  <div className="opportunity-actions">
                    {sourceUrl && <a className="text-link" href={sourceUrl} target="_blank" rel="noopener noreferrer">Original job post <ExternalLink size={14} /></a>}
                  </div>
                  {delivery?.message && <div className="application-delivery-details"><strong>{delivery.message.subject}</strong><span>To: {delivery.message.to}</span><span>Resume: {delivery.message.attachmentFilename}</span></div>}
                  {delivery && <p className={`opportunity-note${deliveryState === 'delivery_unknown' || deliveryState === 'failed' ? ' opportunity-note--warning' : ''}`}>
                    {deliveryState === 'sent' && `Gmail accepted this message${deliveryDate ? ` on ${formatActionDate(deliveryDate)}` : ''}. This does not confirm inbox delivery.`}
                    {deliveryState === 'queued' && 'The application is queued and will be checked again before sending.'}
                    {deliveryState === 'sending' && 'The application email is being sent. Check back shortly for the result.'}
                    {deliveryState === 'retry_wait' && `Gmail asked the service to wait before retrying${delivery.nextAttemptAt ? `; next attempt is scheduled for ${formatActionDate(delivery.nextAttemptAt)}` : ''}.`}
                    {deliveryState === 'failed' && `Gmail did not accept this application message${delivery.errorCode ? ` (${delivery.errorCode})` : ''}. It will not be retried automatically.`}
                    {deliveryState === 'delivery_unknown' && 'The service could not confirm whether Gmail accepted this message. Check Sent mail before taking any action; the message will not be retried automatically.'}
                    {deliveryState === 'cancelled' && `This queued application was cancelled${delivery.errorCode ? ` (${delivery.errorCode})` : ''}.`}
                  </p>}
                  {isDraft && <p className="opportunity-note">This saved draft has not been sent. Enable automatic applications in Settings to queue eligible jobs.</p>}
                  {job && <OpportunitySourceFooter sourceUrl={job.source_url} sourceName={job.source_name} verified={job.verification_status === 'verified_from_source'} lastVerifiedAt={job.last_verified_at} evidence={job.email_application_evidence} label="HR application email instruction found in source text" />}
                </article>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
