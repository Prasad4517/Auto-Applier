import { ArrowRight, Bell, BriefcaseBusiness, Check, FileText, LoaderCircle, Mail, Search, Sparkles, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { mailboxApi } from '../api/mailbox-api'
import { useAuth } from '../auth/useAuth'
import DashboardFeatureGuide from '../components/DashboardFeatureGuide'
import ResumeUploadCard from '../components/ResumeUploadCard'
import WorkspaceHeader from '../components/WorkspaceHeader'
import { resumeApi } from '../api/resume-api'
import { OPPORTUNITY_SUMMARY_CARDS } from '../constants/discovery-constants'
import { GMAIL_CONNECTION_STATES, GMAIL_SETTINGS_URL, GMAIL_STATUS_POLL_INTERVAL_MS } from '../constants/mailbox-constants'

function relativeTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Recently'
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return 'Just now'
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}m ago`
  if (elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / (60 * 60_000))}h ago`
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
}

function isNonNegativeCount(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function nextAction(snapshot) {
  if (snapshot.profile === null) {
    return {
      eyebrow: 'PROFILE STATUS UNAVAILABLE',
      title: 'Check your candidate profile before continuing.',
      description: 'We could not load your saved profile status. Open the profile page or retry this dashboard.',
      label: 'Open candidate profile',
      to: '/profile',
      icon: UserRound,
    }
  }
  if (snapshot.resumes === null && !snapshot.profile.exists) {
    return {
      eyebrow: 'RESUME STATUS UNAVAILABLE',
      title: 'Check your resume setup before continuing.',
      description: 'We could not load your resume status. Open resume setup or retry this dashboard.',
      label: 'Open resume setup',
      to: '/resume',
      icon: FileText,
    }
  }
  if (snapshot.profile?.exists) {
    return {
      eyebrow: 'YOUR NEXT MOVE',
      title: 'Explore opportunities that fit your profile.',
      description: 'Review source-checked jobs and upcoming walk-in drives before deciding what to pursue.',
      label: 'Explore matched jobs',
      to: '/jobs',
      icon: Search,
    }
  }

  const resume = snapshot.resumes?.find((item) => item.isPrimary) || snapshot.resumes?.[0]
  if (resume?.status === 'review_required') {
    return {
      eyebrow: 'REVIEW NEEDED',
      title: 'Check the details extracted from your resume.',
      description: 'Correct anything that needs a change, then confirm your profile for matching.',
      label: 'Review resume',
      to: '/resume',
      icon: FileText,
    }
  }
  if (resume?.status === 'processing' || resume?.status === 'pending') {
    return {
      eyebrow: 'RESUME PROCESSING',
      title: 'Your resume is being prepared.',
      description: 'You can check its progress while text extraction and profile analysis finish.',
      label: 'View resume status',
      to: '/resume',
      icon: LoaderCircle,
    }
  }
  if (resume?.status === 'failed') {
    return {
      eyebrow: 'RESUME NEEDS ATTENTION',
      title: 'Resolve the resume processing issue.',
      description: resume.processingError || 'Open your resume to review the issue or retry processing.',
      label: 'Open resume',
      to: '/resume',
      icon: FileText,
    }
  }
  if (snapshot.resumes?.length) {
    return {
      eyebrow: 'PROFILE SETUP',
      title: 'Finish the candidate details used for matching.',
      description: 'Your resume is on file. Review your profile and add any missing skills or preferences.',
      label: 'Review candidate profile',
      to: '/profile',
      icon: UserRound,
    }
  }
  return {
    eyebrow: 'START HERE',
    title: 'Build a profile that helps surface relevant roles.',
    description: 'Upload a resume, review what was found, and confirm the details used for job matching.',
    label: 'Set up your profile',
    to: '/resume',
    icon: BriefcaseBusiness,
  }
}

export default function DashboardPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [resumeUploading, setResumeUploading] = useState(false)
  const [resumeUploadError, setResumeUploadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [snapshot, setSnapshot] = useState({ resumes: null, profile: null, notifications: null, opportunitySummary: null })
  const [gmailConnection, setGmailConnection] = useState({ loading: true, state: null, email: null })
  const [loadErrors, setLoadErrors] = useState([])
  const firstName = user?.name?.trim().split(/\s+/)[0] || 'there'

  useEffect(() => {
    let mounted = true
    async function loadDashboard() {
      const [resumeResult, profileResult, notificationResult, summaryResult] = await Promise.allSettled([
        resumeApi.list(),
        resumeApi.getProfile(),
        discoveryApi.notifications(),
        discoveryApi.opportunitySummary(),
      ])
      if (!mounted) return

      const errors = []
      const resumes = resumeResult.status === 'fulfilled' && Array.isArray(resumeResult.value)
        ? resumeResult.value
        : null
      const profile = profileResult.status === 'fulfilled' && profileResult.value
        ? profileResult.value
        : null
      const notifications = notificationResult.status === 'fulfilled' && Array.isArray(notificationResult.value)
        ? notificationResult.value
        : null
      const opportunitySummary = summaryResult.status === 'fulfilled'
        && summaryResult.value
        && isNonNegativeCount(summaryResult.value.jobs?.total)
        && isNonNegativeCount(summaryResult.value.jobs?.email)
        && isNonNegativeCount(summaryResult.value.jobs?.website)
        && isNonNegativeCount(summaryResult.value.walkinDrives?.total)
        ? summaryResult.value
        : null
      if (resumeResult.status === 'rejected' || (resumeResult.status === 'fulfilled' && resumes === null)) errors.push('Resume status could not be loaded.')
      if (profileResult.status === 'rejected' || (profileResult.status === 'fulfilled' && profile === null)) errors.push('Candidate profile status could not be loaded.')
      if (notificationResult.status === 'rejected' || (notificationResult.status === 'fulfilled' && notifications === null)) errors.push('Recent notifications could not be loaded.')
      if (summaryResult.status === 'rejected' || opportunitySummary === null) errors.push('Matched opportunity counts could not be loaded.')
      setSnapshot({ resumes, profile, notifications, opportunitySummary })
      setLoadErrors(errors)
      setLoading(false)
    }

    void loadDashboard()
    return () => { mounted = false }
  }, [reloadKey])

  useEffect(() => {
    let mounted = true
    let requestVersion = 0
    async function refreshGmailConnection() {
      const currentRequest = ++requestVersion
      try {
        const result = await mailboxApi.status()
        if (!mounted || currentRequest !== requestVersion) return
        setGmailConnection({
          loading: false,
          state: result?.connection?.state || 'disconnected',
          email: result?.connection?.email || null,
        })
      } catch {
        if (mounted && currentRequest === requestVersion) setGmailConnection({ loading: false, state: 'unknown', email: null })
      }
    }

    void refreshGmailConnection()
    const timer = window.setInterval(() => { void refreshGmailConnection() }, GMAIL_STATUS_POLL_INTERVAL_MS)
    window.addEventListener('focus', refreshGmailConnection)
    return () => {
      mounted = false
      requestVersion += 1
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshGmailConnection)
    }
  }, [])

  async function handleSignOut() {
    if (resumeUploading) {
      setSignOutError('Wait for the resume upload to finish before signing out.')
      return
    }
    setSigningOut(true)
    setSignOutError('')
    try { await signOut() } catch (error) { setSignOutError(error.message) } finally { setSigningOut(false) }
  }

  function handleResumeUploaded(resume) {
    setResumeUploadError('')
    navigate('/resume', { state: resume?.id ? { resumeId: resume.id } : undefined })
  }

  function retryDashboard() {
    if (loading) return
    setLoading(true)
    setReloadKey((current) => current + 1)
  }

  const action = nextAction(snapshot)
  const ActionIcon = action.icon
  const hasUploadedResume = Array.isArray(snapshot.resumes) && snapshot.resumes.length > 0
  const showDashboardResumeUpload = !loading && Array.isArray(snapshot.resumes) && snapshot.resumes.length === 0
  const activeResume = snapshot.resumes?.find((resume) => resume.isPrimary) || snapshot.resumes?.[0] || null
  const resumeReviewed = activeResume?.status === 'completed'
  const profileExists = snapshot.profile?.exists === true
  const gmailConnected = gmailConnection.state === GMAIL_CONNECTION_STATES.CONNECTED
  const gmailStatusText = gmailConnection.loading ? 'Checking connection'
    : gmailConnection.state === 'unknown' ? 'Status unavailable'
      : gmailConnected ? 'Connected' : gmailConnection.state === GMAIL_CONNECTION_STATES.REAUTH_REQUIRED ? 'Reconnect required' : 'Not connected'
  const gmailDetailText = gmailConnection.loading ? 'Checking your Gmail connection…'
    : gmailConnection.state === 'unknown' ? 'Could not check Gmail right now. Open settings to retry.'
      : gmailConnected ? gmailConnection.email || 'Your Gmail account is ready.' : 'Connect Gmail in settings when you are ready.'
  const checklist = [
    {
      label: 'Resume uploaded',
      detail: hasUploadedResume ? 'Your resume is on file.' : 'Upload a resume to start profile extraction.',
      complete: hasUploadedResume,
      unavailable: snapshot.resumes === null && !loading,
      loading: snapshot.resumes === null && loading,
      to: '/resume',
    },
    {
      label: 'Resume reviewed',
      detail: activeResume?.status === 'review_required' ? 'Review and confirm the extracted details.'
        : activeResume?.status === 'processing' || activeResume?.status === 'pending' ? 'Your resume is being parsed.'
          : activeResume?.status === 'failed' ? 'Open the resume page to retry processing.'
            : resumeReviewed ? 'Your resume details have been confirmed.' : 'Check extracted details before matching.',
      complete: resumeReviewed,
      unavailable: snapshot.resumes === null && !loading,
      loading: snapshot.resumes === null && loading,
      to: '/resume',
    },
    {
      label: 'Candidate profile saved',
      detail: profileExists ? 'Confirmed profile details power your matches.' : 'Review or add your profile details.',
      complete: profileExists,
      unavailable: snapshot.profile === null && !loading,
      loading: snapshot.profile === null && loading,
      to: '/profile',
    },
    {
      label: 'Email verified',
      detail: user?.emailVerified ? 'Your account email is verified.' : 'Verify your account email to finish setup.',
      complete: Boolean(user?.emailVerified),
      unavailable: false,
    },
  ]
  const setupCompleteCount = checklist.filter((item) => item.complete).length
  const setupProgress = Math.round((setupCompleteCount / checklist.length) * 100)
  const recentNotifications = snapshot.notifications?.slice(0, 4) || []

  return (
    <main className="dashboard-page">
      <WorkspaceHeader active="/dashboard" user={user} signOut={handleSignOut} signOutError={signOutError} signingOut={signingOut} />
      <div id="workspace-content" className="dashboard-shell" tabIndex="-1">
        {loadErrors.length > 0 && <div className="dashboard-load-alert" role="status"><span>{loadErrors.join(' ')}</span><button type="button" onClick={retryDashboard} disabled={loading}>{loading ? 'Checking…' : 'Retry'}</button></div>}

        <Link className={`dashboard-gmail-status${gmailConnected ? ' dashboard-gmail-status--connected' : gmailConnection.state === 'unknown' || gmailConnection.loading ? ' dashboard-gmail-status--unknown' : ' dashboard-gmail-status--disconnected'}`} to={GMAIL_SETTINGS_URL} aria-label={`Gmail connection status: ${gmailStatusText}. Open Gmail settings.`}>
          <span className="dashboard-gmail-icon"><Mail size={18} aria-hidden="true" /></span>
          <span className="dashboard-gmail-copy"><strong>Gmail connection</strong><small>{gmailDetailText}</small></span>
          <span className="dashboard-gmail-state"><span className="dashboard-gmail-dot" aria-hidden="true" /><strong>{gmailStatusText}</strong></span>
          <ArrowRight size={15} className="dashboard-gmail-arrow" aria-hidden="true" />
        </Link>

        <section className="dashboard-hero" aria-busy={loading} aria-labelledby={loading ? undefined : 'dashboard-title'} aria-label={loading ? 'Loading dashboard' : undefined}>
          <div className="dashboard-hero-copy">
            {loading ? (
              <><span className="dashboard-hero-eyebrow">YOUR JOB SEARCH</span><span className="dashboard-skeleton dashboard-skeleton--title" /><span className="dashboard-skeleton dashboard-skeleton--copy" /><span className="dashboard-skeleton dashboard-skeleton--copy" /></>
            ) : (
              <><span className="dashboard-hero-eyebrow"><Sparkles size={14} /> YOUR JOB SEARCH</span><h1 id="dashboard-title">Welcome back, {firstName}.</h1><p>Review matched roles, check the source details, and keep your applications in view.</p></>
            )}
          </div>
          {loading ? (
            <aside className="dashboard-focus-card dashboard-focus-card--loading" aria-label="Loading your next step">
              <span className="dashboard-skeleton dashboard-skeleton--copy" /><span className="dashboard-skeleton dashboard-skeleton--title" /><span className="dashboard-skeleton dashboard-skeleton--copy" /><span className="dashboard-skeleton dashboard-skeleton--button" />
            </aside>
          ) : showDashboardResumeUpload ? (
            <aside className="dashboard-hero-upload" aria-label="Upload a resume to start your profile">
              <ResumeUploadCard
                compact
                variant="hero"
                title="Start with your resume"
                disabled={resumeUploading}
                onUploadingChange={setResumeUploading}
                onError={setResumeUploadError}
                onUploaded={handleResumeUploaded}
              />
              {resumeUploadError && <p className="dashboard-resume-upload-error" role="alert">{resumeUploadError}</p>}
            </aside>
          ) : (
            <aside className="dashboard-focus-card" aria-label="Your next step">
              <div className="dashboard-focus-top"><span>{action.eyebrow}</span><span className="dashboard-focus-icon"><ActionIcon size={18} /></span></div>
              <h2>{action.title}</h2><p>{action.description}</p><Link to={action.to}>{action.label} <ArrowRight size={15} /></Link>
              <span className="dashboard-focus-orbit" aria-hidden="true" />
            </aside>
          )}
        </section>

        <section className="dashboard-setup" aria-labelledby="dashboard-setup-heading">
          <div className="dashboard-setup-heading">
            <div><span className="eyebrow eyebrow--green">YOUR WORKSPACE</span><h2 id="dashboard-setup-heading">Your setup</h2><p>Complete these steps to keep your profile and opportunity matches ready.</p></div>
            <div className="dashboard-setup-progress-copy"><strong>{setupCompleteCount} of {checklist.length}</strong><span>steps complete</span></div>
          </div>
          <div className="dashboard-setup-progress" role="progressbar" aria-label="Setup progress" aria-valuemin="0" aria-valuemax={checklist.length} aria-valuenow={setupCompleteCount}>
            <span style={{ width: `${setupProgress}%` }} />
          </div>
          <ol className="dashboard-setup-grid">
            {checklist.map((item, index) => {
              const statusLabel = item.complete ? 'Complete' : item.unavailable ? 'Unavailable' : item.loading ? 'Loading' : 'To do'
              const Mark = item.complete ? Check : item.loading ? LoaderCircle : null
              const step = (
                <>
                  <span className={`dashboard-setup-mark${item.complete ? ' is-complete' : ''}${item.loading ? ' is-loading' : ''}`}>
                    {Mark ? <Mark size={15} className={item.loading ? 'spin' : undefined} aria-hidden="true" /> : <span>{String(index + 1).padStart(2, '0')}</span>}
                  </span>
                  <span className="dashboard-setup-copy"><strong>{item.label}</strong><small>{item.unavailable ? 'This status could not be loaded.' : item.loading ? 'Checking your account…' : item.detail}</small></span>
                  <span className={`dashboard-setup-state${item.complete ? ' is-complete' : ''}${item.unavailable ? ' is-unavailable' : ''}`}>{statusLabel}</span>
                  {item.to && <ArrowRight className="dashboard-setup-arrow" size={15} aria-hidden="true" />}
                </>
              )
              return <li className="dashboard-setup-item" key={item.label}>{item.to ? <Link className="dashboard-setup-step" to={item.to}>{step}</Link> : <div className="dashboard-setup-step">{step}</div>}</li>
            })}
          </ol>
        </section>

        <section className="dashboard-discovery-summary" aria-labelledby="dashboard-discovery-heading" aria-busy={loading}>
          <div className="dashboard-panel-heading"><div><span className="eyebrow eyebrow--green">DISCOVERY SNAPSHOT</span><h2 id="dashboard-discovery-heading">Opportunities for your profile</h2></div>{!loading && snapshot.opportunitySummary && !snapshot.opportunitySummary.profileRequired && <Link className="text-link" to="/jobs">Browse jobs <ArrowRight size={14} /></Link>}</div>
          {loading ? (
            <div className="dashboard-opportunity-summary-grid" aria-hidden="true">{OPPORTUNITY_SUMMARY_CARDS.map((card) => <div className="dashboard-opportunity-summary-card dashboard-opportunity-summary-card--loading" key={card.key}><span /><strong /><small /></div>)}</div>
          ) : snapshot.opportunitySummary === null ? (
            <div className="dashboard-discovery-summary-state" role="status"><span>Opportunity counts are temporarily unavailable.</span><button type="button" onClick={retryDashboard} disabled={loading}>Retry dashboard</button></div>
          ) : snapshot.opportunitySummary.profileRequired ? (
            <div className="dashboard-discovery-summary-state"><div><strong>Save a confirmed candidate profile to see matched counts.</strong><span>Discovery listings are matched against confirmed profile details.</span></div><Link to="/profile">Review profile <ArrowRight size={14} /></Link></div>
          ) : (
            <div className="dashboard-opportunity-summary-grid">
              {OPPORTUNITY_SUMMARY_CARDS.map((card) => {
                const count = card.key === 'totalJobs' ? snapshot.opportunitySummary.jobs.total
                  : card.key === 'emailJobs' ? snapshot.opportunitySummary.jobs.email
                    : card.key === 'websiteJobs' ? snapshot.opportunitySummary.jobs.website
                      : snapshot.opportunitySummary.walkinDrives.total
                return <Link className="dashboard-opportunity-summary-card" to={card.to} key={card.key}><span>{card.label}</span><strong>{count.toLocaleString()}</strong><small>{card.detail}</small><ArrowRight size={14} aria-hidden="true" /></Link>
              })}
            </div>
          )}
        </section>

        <div className="dashboard-overview">
          <section className="dashboard-activity" aria-labelledby="dashboard-activity-heading">
              <div className="dashboard-panel-heading"><div><span className="eyebrow eyebrow--green">LATEST UPDATES</span><h2 id="dashboard-activity-heading">Recent activity</h2></div><Link className="text-link" to="/notifications">All notifications <ArrowRight size={14} /></Link></div>
              {loading ? (
                <div className="activity-skeleton-list" aria-hidden="true"><span /><span /><span /></div>
              ) : snapshot.notifications === null ? (
                <div className="dashboard-activity-empty"><Bell size={18} /><span>Recent activity is temporarily unavailable.</span><button type="button" onClick={retryDashboard}>Retry</button></div>
              ) : recentNotifications.length === 0 ? (
                <div className="dashboard-activity-empty"><Bell size={18} /><div><strong>You’re all caught up.</strong><span>New matching jobs and drive alerts will appear here.</span></div><Link to="/jobs">Explore jobs <ArrowRight size={14} /></Link></div>
              ) : (
                <ul className="dashboard-activity-list">
                  {recentNotifications.map((item) => {
                    const to = item.type === 'walkin_drive' ? '/walk-in-drives' : item.type === 'application' ? '/applications' : '/jobs'
                    return <li key={item.id} className={!item.is_read ? 'is-unread' : ''}><span className="activity-dot" aria-hidden="true" /><Link to={to}><strong>{item.title}</strong><span>{item.message}</span></Link><time dateTime={item.created_at}>{relativeTime(item.created_at)}</time></li>
                  })}
                </ul>
              )}
          </section>

        </div>
        <DashboardFeatureGuide />
      </div>
    </main>
  )
}
