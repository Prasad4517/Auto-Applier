import { ArrowRight, Download, ExternalLink, FileText, Mail, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { resumeApi } from '../api/resume-api'
import { useAuth } from '../auth/useAuth'
import OpportunitySourceFooter from '../components/OpportunitySourceFooter'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { safeHttpUrl } from '../utils/opportunity-display'

function emailLink(application, job) {
  const params = new URLSearchParams({ subject: application.draft_subject || '', body: application.draft_body || '' })
  return `mailto:${job?.hr_email || ''}?${params.toString()}`
}

const STATUS_LABELS = {
  draft: 'Draft',
  pending_approval: 'Awaiting approval',
  applied: 'Applied',
  assessment: 'Assessment',
  interview: 'Interview',
  rejected: 'Rejected',
  offer: 'Offer',
  withdrawn: 'Withdrawn',
}
const ACTIVE_STATUSES = new Set(['pending_approval', 'applied', 'assessment', 'interview', 'offer'])

function formatActionDate(value) {
  if (!value) return 'Date not recorded'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

export default function ApplicationsPage() {
  const { user, signOut } = useAuth()
  const requestId = useRef(0)
  const [applications, setApplications] = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError('')
    setApplications([])
    try {
      const result = await discoveryApi.applications()
      if (currentRequest === requestId.current) setApplications(Array.isArray(result) ? result : [])
    } catch (requestError) {
      if (currentRequest === requestId.current) setError(requestError.message || 'Could not load applications.')
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    return () => { requestId.current += 1 }
  }, [load])

  const visibleApplications = useMemo(() => applications.filter((application) => {
    if (statusFilter === 'draft') return application.status === 'draft'
    if (statusFilter === 'active') return ACTIVE_STATUSES.has(application.status)
    if (statusFilter === 'closed') return ['rejected', 'withdrawn'].includes(application.status)
    return true
  }), [applications, statusFilter])

  async function downloadResume(application) {
    if (busyId) return
    setBusyId(application.id)
    setError('')
    try {
      const blob = await resumeApi.download(application.resume_id)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'Auto-Applier-resume'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (requestError) {
      setError(requestError.message || 'Could not download the resume.')
    } finally {
      setBusyId('')
    }
  }

  async function markSent(application) {
    if (busyId) return
    setBusyId(application.id)
    setError('')
    try {
      await discoveryApi.markApplicationSent(application.id)
      await load()
    } catch (requestError) {
      setError(requestError.message || 'Could not update the application status.')
    } finally {
      setBusyId('')
    }
  }

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  const filters = [['all', 'All'], ['draft', 'Drafts'], ['active', 'Active'], ['closed', 'Closed']]

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/applications" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row"><div><span className="eyebrow eyebrow--green"><FileText size={14} /> APPLICATION TRACKER</span><h1>Your applications</h1><p>Review each email draft and track the status you have recorded.</p></div><Link className="secondary-button" to="/jobs">Find jobs <ArrowRight size={15} /></Link></div>
        <WorkspaceSectionTabs label="Application area" active="/applications" items={[{ to: '/applications', label: 'Applications' }, { to: '/notifications', label: 'Notifications' }]} />
        {error && applications.length > 0 && <div className="inline-message inline-message--error" role="alert"><span>{error}</span><button className="inline-retry" type="button" onClick={load}>Retry</button></div>}
        {!loading && applications.length > 0 && <div className="application-status-filters" role="group" aria-label="Filter applications by status">{filters.map(([value, label]) => <button key={value} type="button" className={statusFilter === value ? 'is-active' : ''} aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>{label}</button>)}</div>}

        {loading ? <div className="opportunity-skeleton-list" aria-label="Loading applications" aria-busy="true"><span /><span /><span /></div> : error && applications.length === 0 ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>Applications could not be loaded</h2><p>Retry to check your latest application statuses.</p><button className="secondary-button" type="button" onClick={load}>Retry</button></div>
        ) : applications.length === 0 ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>No applications yet</h2><p>When you prepare an email for a verified HR address, the draft will appear here.</p><Link className="primary-button" to="/jobs">Browse matched jobs <ArrowRight size={15} /></Link></div>
        ) : visibleApplications.length === 0 ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>No applications in this group</h2><p>Choose another status filter to review your applications.</p><button className="secondary-button" type="button" onClick={() => setStatusFilter('all')}>Show all applications</button></div>
        ) : (
          <div className="opportunity-list">
            {visibleApplications.map((application) => {
              const job = application.job
              const isDraft = application.status === 'draft'
              const sourceUrl = safeHttpUrl(job?.source_url)
              const status = STATUS_LABELS[application.status] || 'Status unavailable'
              const statusTone = isDraft ? 'review' : ['rejected'].includes(application.status) ? 'failed' : ['withdrawn'].includes(application.status) ? 'neutral' : ACTIVE_STATUSES.has(application.status) ? 'confirmed' : 'neutral'
              const lastActionAt = application.applied_at || application.updated_at || application.created_at
              return (
                <article className="opportunity-card application-card" key={application.id}>
                  <div className="opportunity-card-top"><div><span className="opportunity-company">{job?.company_name || 'Company not listed'}</span><h2>{job?.title || 'Job application'}</h2><p>{job?.city || 'Location not listed'}</p><time className="application-last-action" dateTime={lastActionAt || undefined}>Last activity: {formatActionDate(lastActionAt)}</time></div><span className={`verification-badge verification-badge--${statusTone}`}>{status}</span></div>
                  {isDraft && application.draft_body && <details className="application-draft-preview"><summary>Review email draft</summary><pre className="application-draft-body application-draft-body--compact">To: {job?.hr_email || 'Address unavailable'}{'\n'}Subject: {application.draft_subject || '(no subject)'}{'\n\n'}{application.draft_body}</pre></details>}
                  <div className="opportunity-actions">
                    {isDraft && application.draft_body && job?.hr_email && <a className="primary-button" href={emailLink(application, job)}><Mail size={15} /> Open email app</a>}
                    {isDraft && <button className="secondary-button" type="button" onClick={() => downloadResume(application)} disabled={Boolean(busyId)}>{busyId === application.id ? <RefreshCw size={15} className="spin" /> : <Download size={15} />} Download resume to attach</button>}
                    {isDraft && <button className="text-button" type="button" onClick={() => markSent(application)} disabled={Boolean(busyId)}><RefreshCw size={14} /> I sent this email</button>}
                    {sourceUrl && <a className="text-link" href={sourceUrl} target="_blank" rel="noopener noreferrer">Original job post <ExternalLink size={14} /></a>}
                  </div>
                  {isDraft && <p className="opportunity-note">Auto-Applier does not send or verify delivery. Attach the downloaded resume and mark this application sent only after you send it.</p>}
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
