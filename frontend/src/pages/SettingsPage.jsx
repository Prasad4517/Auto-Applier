import { BellRing, Database, LoaderCircle, RefreshCw, Save, Search, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import WorkspaceHeader from '../components/WorkspaceHeader'

const DEFAULT_PREFERENCES = {
  in_app_enabled: true,
  email_enabled: true,
  new_job_alerts: true,
  walkin_alerts: true,
  application_alerts: true,
}

function latestStatus(status) {
  if (!status?.latestRun) return 'No discovery run yet'
  const run = status.latestRun
  const date = run.finished_at || run.started_at
  return `${run.status} · ${run.api_requests} Brave requests · ${run.jobs_saved} jobs · ${run.drives_saved} drives${date ? ` · ${new Date(date).toLocaleString()}` : ''}`
}

export default function SettingsPage() {
  const { user, signOut } = useAuth()
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES)
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [settingsSection, setSettingsSection] = useState('notifications')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const pollTimer = useRef(null)
  const mounted = useRef(false)
  const runVersion = useRef(0)
  const runInProgress = useRef(false)

  const load = useCallback(async () => {
    setLoading(true)
    setReady(false)
    setError('')
    try {
      const [nextPreferences, nextStatus] = await Promise.all([
        discoveryApi.notificationPreferences(),
        discoveryApi.discoveryStatus(),
      ])
      if (!mounted.current) return
      setPreferences({ ...DEFAULT_PREFERENCES, ...nextPreferences })
      setStatus(nextStatus)
      setReady(true)
    } catch (requestError) {
      if (mounted.current) setError(requestError.message || 'Could not load settings.')
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => {
      mounted.current = false
      runVersion.current += 1
      runInProgress.current = false
      window.clearTimeout(timer)
      window.clearTimeout(pollTimer.current)
    }
  }, [load])

  async function savePreferences(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const saved = await discoveryApi.updateNotificationPreferences(preferences)
      setPreferences({ ...DEFAULT_PREFERENCES, ...saved })
      setMessage('Notification preferences saved.')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  async function runDiscovery() {
    if (runInProgress.current || running) return
    runInProgress.current = true
    const currentRunVersion = ++runVersion.current
    setRunning(true)
    setError('')
    setMessage('Discovery run started. This may take a few minutes.')
    const previousRunId = status?.latestRun?.id || null
    try {
      await discoveryApi.startDiscovery()
      const poll = async (attempt = 0) => {
        if (!mounted.current || currentRunVersion !== runVersion.current) return
        try {
          const nextStatus = await discoveryApi.discoveryStatus()
          if (!mounted.current || currentRunVersion !== runVersion.current) return
          setStatus(nextStatus)
          const run = nextStatus.latestRun
          if (run && (run.id !== previousRunId || run.status === 'running')) {
            if (run.status === 'running' && attempt < 120) {
              pollTimer.current = window.setTimeout(() => poll(attempt + 1), 5000)
              return
            }
            setMessage(run.status === 'partial' ? 'Discovery stopped early. Review the latest run status.' : `Discovery run ${run.status}.`)
          } else if (attempt < 120) {
            pollTimer.current = window.setTimeout(() => poll(attempt + 1), 2000)
            return
          } else {
            setMessage('The latest run status could not be confirmed. Refresh the settings to check again.')
          }
        } catch (requestError) {
          if (mounted.current && currentRunVersion === runVersion.current) setError(requestError.message || 'Could not refresh discovery status.')
        }
        if (mounted.current && currentRunVersion === runVersion.current) {
          runInProgress.current = false
          setRunning(false)
        }
      }
      pollTimer.current = window.setTimeout(() => poll(), 1000)
    } catch (requestError) {
      if (mounted.current && currentRunVersion === runVersion.current) {
        setError(requestError.message || 'Could not start the discovery run.')
        runInProgress.current = false
        setRunning(false)
      }
    }
  }

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/settings" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row"><div><span className="eyebrow eyebrow--green"><BellRing size={14} /> SETTINGS</span><h1>Notifications and discovery</h1><p>Choose how Auto-Applier alerts you and review the search service state.</p></div></div>
        {error && ready && <div className="inline-message inline-message--error" role="alert">{error}</div>}
        {message && <div className="inline-message inline-message--success" role="status">{message}</div>}
        {loading ? <div className="opportunity-loading"><span className="loading-mark" /><span>Loading settings</span></div> : !ready ? (
          <div className="opportunity-empty"><BellRing size={24} /><h2>Settings could not be loaded</h2><p>{error || 'Notification choices were not changed. Retry to load your saved preferences and discovery status.'}</p><button className="secondary-button" type="button" onClick={load}>Retry</button></div>
        ) : (
          <div className="settings-layout">
            <nav className="settings-section-nav" aria-label="Settings sections">
              <button type="button" className={settingsSection === 'notifications' ? 'is-active' : ''} aria-pressed={settingsSection === 'notifications'} onClick={() => setSettingsSection('notifications')}><BellRing size={16} /><span>Notifications</span></button>
              <button type="button" className={settingsSection === 'discovery' ? 'is-active' : ''} aria-pressed={settingsSection === 'discovery'} onClick={() => setSettingsSection('discovery')}><Search size={16} /><span>Discovery service</span></button>
            </nav>
            <div className="settings-panel">
            {settingsSection === 'notifications' && (
            <form className="settings-card" onSubmit={savePreferences}>
              <div className="settings-card-heading"><span className="opportunity-icon"><BellRing size={18} /></span><div><h2>Notification preferences</h2><p>In-app alerts remain available in your account.</p></div></div>
              {[
                ['in_app_enabled', 'In-app notifications', 'Show new matched jobs and walk-in drives in Auto-Applier.'],
                ['email_enabled', 'Email notifications', 'Email alerts use the server’s configured Resend sender.'],
                ['new_job_alerts', 'Email application jobs', 'Alert me when a job has a source-stated HR application email.'],
                ['walkin_alerts', 'Walk-in drives', 'Alert me about matching walk-in and off-campus drives.'],
                ['application_alerts', 'Application updates', 'Alert me about application state updates.'],
              ].map(([key, label, description]) => (
                <label className="settings-toggle" key={key}>
                  <input type="checkbox" checked={Boolean(preferences[key])} disabled={saving} onChange={(event) => setPreferences((current) => ({ ...current, [key]: event.target.checked }))} />
                  <span><strong>{label}</strong><small>{description}</small></span>
                </label>
              ))}
              {!status?.emailNotificationsEnabled && <p className="opportunity-note">Email notification delivery is currently disabled by the backend setting. In-app alerts can still be used.</p>}
              {status?.emailNotificationsEnabled && !status?.emailProviderConfigured && <p className="opportunity-note">Email delivery is enabled but Resend is not configured on the backend.</p>}
              <button className="primary-button" type="submit" disabled={saving}>{saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />} Save preferences</button>
            </form>
            )}
            {settingsSection === 'discovery' && (
            <section className="settings-card">
              <div className="settings-card-heading"><span className="opportunity-icon"><Search size={18} /></span><div><h2>Discovery service</h2><p>Brave searches and OpenAI extraction run in the backend.</p></div></div>
              <div className="discovery-status-rows">
                <div><span>Brave API key</span><strong>{status?.apiKeyConfigured ? 'Configured' : 'Missing'}</strong></div>
                <div><span>OpenAI key for job extraction</span><strong>{status?.openAiConfigured ? 'Configured' : 'Missing'}</strong></div>
                <div><span>Persistent discovery</span><strong>{status?.canPersistResults ? 'Ready' : 'Disabled'}</strong></div>
                <div><span>Approved source domains</span><strong>{status?.allowedSourceHostCount ?? 0}</strong></div>
                <div><span>Requests today</span><strong>{status?.requestsUsedToday ?? 0} / {status?.dailyRequestLimit ?? '—'}</strong></div>
                <div><span>Latest run</span><strong>{latestStatus(status)}</strong></div>
              </div>
              {!status?.storageRightsConfirmed && <p className="discovery-rights-note"><Database size={16} /> Brave’s current FAQ says API data cannot be retained on standard plans, including free credits. Persistent discovery remains disabled unless Brave grants a bespoke written agreement covering storage and AI processing.</p>}
              {status?.storageRightsConfirmed && status?.allowedSourceHostCount === 0 && <p className="opportunity-note">No source domains are approved. Add only domains you have permission to process to DISCOVERY_ALLOWED_SOURCE_HOSTS in backend/.env.</p>}
              {status?.storageRightsConfirmed && !status?.canPersistResults && <p className="opportunity-note"><ShieldCheck size={15} /> Configure the missing backend key or enable discovery to start scheduled runs.</p>}
              {status?.isAdmin && status?.canPersistResults && <button className="secondary-button" type="button" onClick={runDiscovery} disabled={running || status?.latestRun?.status === 'running'}>{running || status?.latestRun?.status === 'running' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} Run discovery now</button>}
              <p className="settings-help">After the required data and publisher permissions are confirmed, set approved public source domains in backend/.env. The worker checks robots.txt, blocks unsafe network targets, and skips platforms whose terms restrict automated access.</p>
            </section>
            )}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
