import { ArrowRight, Bell, BriefcaseBusiness, CalendarDays, Check, FileText, LoaderCircle, Mail, Search, Settings, Sparkles, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import WorkspaceHeader from '../components/WorkspaceHeader'
import { resumeApi } from '../api/resume-api'

const SHORTCUTS = [
  { to: '/jobs', label: 'Matched jobs', detail: 'Email and career portal roles', icon: Search },
  { to: '/walk-in-drives', label: 'Walk-in drives', detail: 'Interviews and off-campus', icon: CalendarDays },
  { to: '/applications', label: 'Applications', detail: 'Recorded application history', icon: Mail },
  { to: '/notifications', label: 'Notifications', detail: 'Recent opportunity alerts', icon: Bell },
  { to: '/profile', label: 'Candidate profile', detail: 'Skills and preferences', icon: UserRound },
  { to: '/settings', label: 'Settings', detail: 'Alerts and discovery', icon: Settings },
]

function relativeTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Recently'
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return 'Just now'
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}m ago`
  if (elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / (60 * 60_000))}h ago`
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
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
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [snapshot, setSnapshot] = useState({ resumes: null, profile: null, notifications: null })
  const [loadErrors, setLoadErrors] = useState([])
  const firstName = user?.name?.trim().split(/\s+/)[0] || 'there'

  useEffect(() => {
    let mounted = true
    async function loadDashboard() {
      const [resumeResult, profileResult, notificationResult] = await Promise.allSettled([
        resumeApi.list(),
        resumeApi.getProfile(),
        discoveryApi.notifications(),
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
      if (resumeResult.status === 'rejected' || (resumeResult.status === 'fulfilled' && resumes === null)) errors.push('Resume status could not be loaded.')
      if (profileResult.status === 'rejected' || (profileResult.status === 'fulfilled' && profile === null)) errors.push('Candidate profile status could not be loaded.')
      if (notificationResult.status === 'rejected' || (notificationResult.status === 'fulfilled' && notifications === null)) errors.push('Recent notifications could not be loaded.')
      setSnapshot({ resumes, profile, notifications })
      setLoadErrors(errors)
      setLoading(false)
    }

    void loadDashboard()
    return () => { mounted = false }
  }, [reloadKey])

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError('')
    try { await signOut() } catch (error) { setSignOutError(error.message) } finally { setSigningOut(false) }
  }

  function retryDashboard() {
    if (loading) return
    setLoading(true)
    setReloadKey((current) => current + 1)
  }

  const action = nextAction(snapshot)
  const ActionIcon = action.icon
  const hasUploadedResume = snapshot.resumes?.length > 0
  const resumeReviewed = snapshot.resumes?.some((resume) => resume.status === 'completed') || false
  const checklist = [
    { label: 'Resume uploaded', complete: hasUploadedResume, unavailable: snapshot.resumes === null && !loading, loading: snapshot.resumes === null && loading },
    { label: 'Resume reviewed', complete: resumeReviewed, unavailable: snapshot.resumes === null && !loading, loading: snapshot.resumes === null && loading },
    { label: 'Candidate profile saved', complete: Boolean(snapshot.profile?.exists), unavailable: snapshot.profile === null && !loading, loading: snapshot.profile === null && loading },
    { label: 'Email verified', complete: Boolean(user?.emailVerified), unavailable: false },
  ]
  const recentNotifications = snapshot.notifications?.slice(0, 4) || []

  return (
    <main className="dashboard-page">
      <WorkspaceHeader active="/dashboard" user={user} signOut={handleSignOut} signOutError={signOutError} signingOut={signingOut} />
      <div id="workspace-content" className="dashboard-shell" tabIndex="-1">
        {hasUploadedResume && (
          <Link className={`resume-ready-bar resume-ready-bar--${snapshot.resumes.find((resume) => resume.isPrimary)?.status || snapshot.resumes[0]?.status || 'pending'}`} to="/resume">
            <span className="resume-ready-icon"><FileText size={16} /></span>
            <span><strong>{snapshot.resumes.find((resume) => resume.isPrimary)?.originalFilename || snapshot.resumes[0]?.originalFilename || 'Resume on file'}</strong><small>{snapshot.resumes.find((resume) => resume.isPrimary)?.status === 'completed' ? 'Resume ready · Review or update' : 'Resume status · Open to review'}</small></span>
            <ArrowRight size={16} />
          </Link>
        )}

        {loadErrors.length > 0 && <div className="dashboard-load-alert" role="status"><span>{loadErrors.join(' ')}</span><button type="button" onClick={retryDashboard} disabled={loading}>{loading ? 'Checking…' : 'Retry'}</button></div>}

        <section className="dashboard-hero" aria-busy={loading} aria-labelledby={loading ? undefined : 'dashboard-title'} aria-label={loading ? 'Loading dashboard' : undefined}>
          <div className="dashboard-hero-copy">
            {loading ? (
              <><span className="dashboard-hero-eyebrow">YOUR JOB SEARCH</span><span className="dashboard-skeleton dashboard-skeleton--title" /><span className="dashboard-skeleton dashboard-skeleton--copy" /><span className="dashboard-skeleton dashboard-skeleton--copy" /></>
            ) : (
              <><span className="dashboard-hero-eyebrow"><Sparkles size={14} /> YOUR JOB SEARCH</span><h1 id="dashboard-title">Welcome back, {firstName}.</h1><p>Review matched roles, check the source details, and keep your applications in view.</p></>
            )}
          </div>
          <aside className={`dashboard-focus-card${loading ? ' dashboard-focus-card--loading' : ''}`} aria-label={loading ? 'Loading your next step' : 'Your next step'}>
            {loading ? (
              <><span className="dashboard-skeleton dashboard-skeleton--copy" /><span className="dashboard-skeleton dashboard-skeleton--title" /><span className="dashboard-skeleton dashboard-skeleton--copy" /><span className="dashboard-skeleton dashboard-skeleton--button" /></>
            ) : (
              <><div className="dashboard-focus-top"><span>{action.eyebrow}</span><span className="dashboard-focus-icon"><ActionIcon size={18} /></span></div><h2>{action.title}</h2><p>{action.description}</p><Link to={action.to}>{action.label} <ArrowRight size={15} /></Link></>
            )}
            <span className="dashboard-focus-orbit" aria-hidden="true" />
          </aside>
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

          <aside className="dashboard-checklist" aria-labelledby="dashboard-checklist-heading">
            <div className="dashboard-panel-heading"><div><span className="eyebrow eyebrow--green">GETTING STARTED</span><h2 id="dashboard-checklist-heading">Your setup</h2></div><span className="checklist-count">{checklist.filter((item) => item.complete).length}/{checklist.length}</span></div>
            <ul>
              {checklist.map((item) => <li className={`${item.complete ? 'is-complete' : ''} ${item.unavailable ? 'is-unavailable' : ''} ${item.loading ? 'is-loading' : ''}`} key={item.label}><span className="checklist-mark">{item.complete ? <Check size={13} /> : item.loading ? <LoaderCircle size={13} className="spin" /> : null}</span><span>{item.label}</span><strong>{item.complete ? 'Done' : item.unavailable ? 'Unavailable' : item.loading ? 'Loading' : 'To do'}</strong></li>)}
            </ul>
            <p>Your confirmed details are used for matching. Review them before applying.</p>
          </aside>
        </div>

        <section className="dashboard-shortcuts" aria-labelledby="dashboard-shortcuts-heading">
          <div className="dashboard-panel-heading"><div><span className="eyebrow eyebrow--green">WORKSPACE</span><h2 id="dashboard-shortcuts-heading">Go to a section</h2></div></div>
          <div className="dashboard-shortcut-grid">
            {SHORTCUTS.map(({ to, label, detail, icon: Icon }) => <Link key={to} to={to} className="dashboard-shortcut"><span className="dashboard-shortcut-icon"><Icon size={17} /></span><span><strong>{label}</strong><small>{detail}</small></span><ArrowRight className="dashboard-shortcut-arrow" size={15} /></Link>)}
          </div>
        </section>
      </div>
    </main>
  )
}
