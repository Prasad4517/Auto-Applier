import { BellRing, LoaderCircle, Mail, Pause, Play, RefreshCw, Save, Search, ShieldCheck, Unplug, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { mailboxApi } from '../api/mailbox-api'
import { useAuth } from '../auth/useAuth'
import WorkspaceHeader from '../components/WorkspaceHeader'
import { GMAIL_OUTCOMES, GOOGLE_AUTHORIZATION_ORIGIN, SETTINGS_SECTION_EMAIL } from '../constants/mailbox-constants'

const DEFAULT_PREFERENCES = {
  in_app_enabled: true,
  email_enabled: true,
  new_job_alerts: true,
  walkin_alerts: true,
}

function formatTimestamp(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString()
}

function consentStateLabel(state) {
  return ({ active: 'Enabled', paused: 'Paused', withdrawn: 'Withdrawn', stale: 'Policy review required', blocked: 'Gmail connection required' })[state] || 'Not enabled'
}

export default function SettingsPage() {
  const { user, signOut } = useAuth()
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES)
  const [status, setStatus] = useState(null)
  const [mailboxStatus, setMailboxStatus] = useState(null)
  const [mailboxLoadError, setMailboxLoadError] = useState('')
  const [mailboxBusy, setMailboxBusy] = useState('')
  const [consentChecked, setConsentChecked] = useState(false)
  const [automaticResumeId, setAutomaticResumeId] = useState('')
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [settingsSection, setSettingsSection] = useState(() => {
    const searchParams = new URLSearchParams(window.location.search)
    return searchParams.has('gmail') || searchParams.get('section') === SETTINGS_SECTION_EMAIL
      ? SETTINGS_SECTION_EMAIL
      : 'notifications'
  })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const pollTimer = useRef(null)
  const mounted = useRef(false)
  const runVersion = useRef(0)
  const runInProgress = useRef(false)
  const selectedResumeAvailable = mailboxStatus?.availableResumes?.some((resume) => resume.id === mailboxStatus.consent?.selectedResumeId) ?? false
  const canStartDiscovery = Boolean(status && (
    status.targetProfileReady === true
    && (status.canRunBrave || status.canRunRegisteredSources || status.canRunTavily || status.canRunTavilyExtract)
  ))
  const discoveryRunInProgress = running || status?.manualRunInProgress === true

  const load = useCallback(async () => {
    setLoading(true)
    setReady(false)
    setError('')
    try {
      const [preferencesResult, statusResult, mailboxResult] = await Promise.allSettled([
        discoveryApi.notificationPreferences(),
        discoveryApi.discoveryStatus(),
        mailboxApi.status(),
      ])
      if (preferencesResult.status === 'rejected') throw preferencesResult.reason
      if (statusResult.status === 'rejected') throw statusResult.reason
      if (!mounted.current) return
      const nextPreferences = preferencesResult.value
      const nextStatus = statusResult.value
      setPreferences({ ...DEFAULT_PREFERENCES, ...nextPreferences })
      setStatus(nextStatus)
      if (mailboxResult.status === 'fulfilled') {
        setMailboxStatus(mailboxResult.value)
        setAutomaticResumeId(mailboxResult.value.consent?.selectedResumeId
          || mailboxResult.value.availableResumes?.find((resume) => resume.isPrimary)?.id
          || mailboxResult.value.availableResumes?.[0]?.id
          || '')
        setMailboxLoadError('')
      } else {
        setMailboxStatus(null)
        setMailboxLoadError(mailboxResult.reason?.message || 'Could not load Gmail access status.')
      }
      const outcome = new URLSearchParams(window.location.search).get('gmail')
      if (outcome) {
        setMessage(GMAIL_OUTCOMES[outcome] || GMAIL_OUTCOMES.error)
        const callbackUrl = new URL(window.location.href)
        callbackUrl.searchParams.delete('gmail')
        window.history.replaceState(window.history.state, '', `${callbackUrl.pathname}${callbackUrl.search}${callbackUrl.hash}`)
      }
      setReady(true)
    } catch (requestError) {
      if (mounted.current) setError(requestError.message || 'Could not load settings.')
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  async function refreshMailboxStatus() {
    const nextStatus = await mailboxApi.status()
    setMailboxStatus(nextStatus)
    setMailboxLoadError('')
    return nextStatus
  }

  async function connectGoogle() {
    setMailboxBusy('connect')
    setError('')
    setMessage('')
    try {
      const result = await mailboxApi.startGoogleConnection()
      const authorizationUrl = new URL(result.authorizationUrl)
      if (authorizationUrl.origin !== GOOGLE_AUTHORIZATION_ORIGIN) throw new Error('Google authorization URL was not valid.')
      window.location.assign(authorizationUrl.href)
    } catch (requestError) {
      setError(requestError.message || 'Could not start Gmail connection.')
      setMailboxBusy('')
    }
  }

  async function enableAutomaticSend(event) {
    event.preventDefault()
    if (!consentChecked || !automaticResumeId || !mailboxStatus?.configured || mailboxBusy) return
    setMailboxBusy('consent')
    setError('')
    setMessage('')
    try {
      await mailboxApi.enableAutomaticSendConsent(mailboxStatus.policyVersion, automaticResumeId)
      await refreshMailboxStatus()
      setConsentChecked(false)
      setMessage(mailboxStatus.automaticApplicationsEnabled
        ? 'Automatic-send permission was recorded. Eligible applications can now be sent under the current policy.'
        : 'Automatic-send permission was recorded. Automatic applications are disabled by the backend, so no application messages will be generated or sent yet.')
    } catch (requestError) {
      setError(requestError.message || 'Could not save automatic-send permission.')
    } finally {
      setMailboxBusy('')
    }
  }

  async function updateAutomaticSend(action) {
    setMailboxBusy(action)
    setError('')
    setMessage('')
    try {
      await mailboxApi.updateAutomaticSendConsent(action)
      await refreshMailboxStatus()
      setMessage(action === 'pause' ? 'Automatic-send permission is paused.' : action === 'resume' ? 'Automatic-send permission is enabled.' : 'Automatic-send permission was withdrawn.')
    } catch (requestError) {
      setError(requestError.message || 'Could not update automatic-send permission.')
    } finally {
      setMailboxBusy('')
    }
  }

  async function disconnectGoogle() {
    if (!window.confirm('Disconnect Gmail? Auto-send permission will also be withdrawn, and Auto-Applier will remove its stored Gmail tokens.')) return
    setMailboxBusy('disconnect')
    setError('')
    setMessage('')
    try {
      const result = await mailboxApi.disconnectGoogle()
      await refreshMailboxStatus()
      setMessage(result.providerRevocationConfirmed
        ? 'Gmail disconnected and its stored authorization was revoked.'
        : 'Gmail was disconnected locally. Google could not confirm remote token revocation; review access in your Google Account.')
    } catch (requestError) {
      setError(requestError.message || 'Could not disconnect Gmail.')
    } finally {
      setMailboxBusy('')
    }
  }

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
      const payload = Object.fromEntries(Object.keys(DEFAULT_PREFERENCES).map((key) => [key, Boolean(preferences[key])]))
      const saved = await discoveryApi.updateNotificationPreferences(payload)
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
    const previousProviderQuery = JSON.stringify(status?.providerSearch?.latestQuery ?? null)
    try {
      await discoveryApi.startDiscovery()
      const poll = async (attempt = 0) => {
        if (!mounted.current || currentRunVersion !== runVersion.current) return
        try {
          const nextStatus = await discoveryApi.discoveryStatus()
          if (!mounted.current || currentRunVersion !== runVersion.current) return
          setStatus(nextStatus)
          const run = nextStatus.latestRun
          if (nextStatus.manualRunInProgress === true) {
            if (attempt < 120) {
              pollTimer.current = window.setTimeout(() => poll(attempt + 1), 5000)
              return
            }
            setMessage('Discovery is still running in the background. Refresh Settings to check its status; another run is blocked until this one finishes.')
          } else {
            const providerQueryChanged = JSON.stringify(nextStatus.providerSearch?.latestQuery ?? null) !== previousProviderQuery
            if (run && run.id !== previousRunId) {
              setMessage(run.status === 'partial'
                ? `Discovery run ${run.status}. Review the latest run error code.`
                : `Discovery run ${run.status}.`)
            } else if (providerQueryChanged && nextStatus.providerSearch?.latestQuery) {
              const query = nextStatus.providerSearch.latestQuery
              setMessage(`Discovery run finished. Latest ${query.provider || 'provider'} query status: ${query.status || 'unavailable'}.`)
            } else {
              setMessage('Discovery run finished.')
            }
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
        <div className="workspace-title-row"><div><span className="eyebrow eyebrow--green"><BellRing size={14} /> SETTINGS</span><h1>Account settings</h1><p>Manage notifications, job discovery, and Gmail access for applications.</p></div></div>
        {error && ready && <div className="inline-message inline-message--error" role="alert">{error}</div>}
        {message && <div className="inline-message inline-message--success" role="status">{message}</div>}
        {loading ? <div className="opportunity-loading"><span className="loading-mark" /><span>Loading settings</span></div> : !ready ? (
          <div className="opportunity-empty"><BellRing size={24} /><h2>Settings could not be loaded</h2><p>{error || 'Notification choices were not changed. Retry to load your saved preferences and discovery status.'}</p><button className="secondary-button" type="button" onClick={load}>Retry</button></div>
        ) : (
          <div className="settings-layout">
            <nav className="settings-section-nav" aria-label="Settings sections">
              <button type="button" className={settingsSection === 'notifications' ? 'is-active' : ''} aria-pressed={settingsSection === 'notifications'} onClick={() => setSettingsSection('notifications')}><BellRing size={16} /><span>Notifications</span></button>
              <button type="button" className={settingsSection === 'discovery' ? 'is-active' : ''} aria-pressed={settingsSection === 'discovery'} onClick={() => setSettingsSection('discovery')}><Search size={16} /><span>Discovery service</span></button>
              <button type="button" className={settingsSection === 'email' ? 'is-active' : ''} aria-pressed={settingsSection === 'email'} onClick={() => setSettingsSection('email')}><Mail size={16} /><span>Email access</span></button>
            </nav>
            <div className="settings-panel">
            {settingsSection === 'notifications' && (
            <form className="settings-card" onSubmit={savePreferences}>
              <div className="settings-card-heading"><span className="opportunity-icon"><BellRing size={18} /></span><div><h2>Notification preferences</h2><p>In-app alerts remain available in your account.</p></div></div>
              {[
                ['in_app_enabled', 'In-app notifications', 'Show new matched jobs and walk-in drives in Auto-Applier.'],
                ['email_enabled', 'Email notifications', 'Email alerts use the server’s configured SMTP sender.'],
                ['new_job_alerts', 'Jobs with an HR email', 'Alert me when a job has a source-stated HR application email.'],
                ['walkin_alerts', 'Walk-in drives', 'Alert me about matching walk-in and off-campus drives.'],
              ].map(([key, label, description]) => (
                <label className="settings-toggle" key={key}>
                  <input type="checkbox" checked={Boolean(preferences[key])} disabled={saving} onChange={(event) => setPreferences((current) => ({ ...current, [key]: event.target.checked }))} />
                  <span><strong>{label}</strong><small>{description}</small></span>
                </label>
              ))}
              {!status?.emailNotificationsEnabled && <p className="opportunity-note">Email notification delivery is currently disabled by the backend setting. In-app alerts can still be used.</p>}
              {status?.emailNotificationsEnabled && !status?.emailProviderConfigured && <p className="opportunity-note">Email delivery is enabled but SMTP is not configured on the backend.</p>}
              <button className="primary-button" type="submit" disabled={saving}>{saving ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />} Save preferences</button>
            </form>
            )}
            {settingsSection === 'discovery' && (
              <section className="settings-card">
                <div className="settings-card-heading"><span className="opportunity-icon"><Search size={18} /></span><div><h2>Run job discovery</h2></div></div>
                {status?.isAdmin && <button className="secondary-button" type="button" onClick={runDiscovery} disabled={discoveryRunInProgress} aria-label="Run discovery across all enabled and approved source types" title={!canStartDiscovery ? 'An active verified target profile and an enabled approved discovery path are required.' : undefined}>
                  {running || status.manualRunInProgress ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                  {running || status.manualRunInProgress ? 'Discovery run in progress' : 'Run discovery now'}
                </button>}
              </section>
            )}
            {settingsSection === 'email' && (
              <section className="settings-card">
                <div className="settings-card-heading"><span className="opportunity-icon"><Mail size={18} /></span><div><h2>Gmail access and automatic-send permission</h2><p>Connect the mailbox that would send applications, then manage a separate permission.</p></div></div>
                {mailboxLoadError ? <div className="inline-message inline-message--error" role="alert">{mailboxLoadError} <button className="text-button" type="button" onClick={() => refreshMailboxStatus().catch((requestError) => setMailboxLoadError(requestError.message || 'Could not load Gmail access status.'))}>Retry</button></div> : mailboxStatus && <>
                  <div className="discovery-status-rows">
                    <div><span>Gmail connection</span><strong>{mailboxStatus.connection?.state === 'connected' ? 'Connected' : mailboxStatus.connection?.state === 'reauth_required' ? 'Reconnect required' : 'Not connected'}</strong></div>
                    {mailboxStatus.connection?.state === 'connected' && <div><span>Sending account</span><strong>{mailboxStatus.connection.email}</strong></div>}
                    <div><span>Automatic-send permission</span><strong>{consentStateLabel(mailboxStatus.consent?.state)}</strong></div>
                    <div><span>Automatic application worker</span><strong>{mailboxStatus.automaticApplicationsEnabled ? 'Enabled' : 'Disabled'}</strong></div>
                    {mailboxStatus.consent?.policyVersion && <div><span>Permission policy version</span><strong>{mailboxStatus.consent.policyVersion}</strong></div>}
                    {mailboxStatus.consent?.selectedResumeId && <div><span>Application resume</span><strong>{mailboxStatus.availableResumes?.find((resume) => resume.id === mailboxStatus.consent.selectedResumeId)?.filename || 'Selected resume needs review'}</strong></div>}
                    {mailboxStatus.connection?.connectedAt && <div><span>Connected since</span><strong>{formatTimestamp(mailboxStatus.connection.connectedAt) || 'Date unavailable'}</strong></div>}
                  </div>
                  {!mailboxStatus.configured && <p className="opportunity-note">Gmail authorization is currently disabled or incomplete on the backend. An administrator must configure the Google OAuth client and token encryption key before a mailbox can be connected.</p>}
                  {mailboxStatus.connection?.state !== 'connected' ? (
                    <button className="primary-button" type="button" onClick={connectGoogle} disabled={!mailboxStatus.configured || Boolean(mailboxBusy)}>{mailboxBusy === 'connect' ? <LoaderCircle size={15} className="spin" /> : <Mail size={15} />} Connect Gmail</button>
                  ) : <button className="secondary-button" type="button" onClick={disconnectGoogle} disabled={Boolean(mailboxBusy)}>{mailboxBusy === 'disconnect' ? <LoaderCircle size={15} className="spin" /> : <Unplug size={15} />} Disconnect Gmail</button>}

                  <div className="mail-consent-policy">
                    <h3>What the permission covers</h3>
                    <p>If you enable it, Auto-Applier will automatically send eligible applications from this connected Gmail account to HR, without asking you to approve each message. Messages use confirmed profile facts and the resume selected below. Only fresh, source-verified email applications that pass strict matching and risk checks are eligible, within the displayed limits.</p>
                    <p>The requested Gmail permission is limited to sending messages. Auto-Applier does not request mailbox reading access. You can pause or withdraw the permission and disconnect Gmail here.</p>
                    <p className="opportunity-note">The service sends only when Gmail access and this active permission are both valid. Pausing or withdrawing cancels queued messages; a Gmail request already in progress may still complete. Gmail acceptance is recorded, but inbox delivery is not guaranteed.</p>
                  </div>
                  {mailboxStatus.consent?.state === 'active' ? (
                    <div className="mail-consent-actions">
                      <span className="mail-consent-active"><ShieldCheck size={16} /> Permission is enabled</span>
                      <button className="secondary-button" type="button" onClick={() => updateAutomaticSend('pause')} disabled={Boolean(mailboxBusy)}>{mailboxBusy === 'pause' ? <LoaderCircle size={15} className="spin" /> : <Pause size={15} />} Pause</button>
                      <button className="text-button" type="button" onClick={() => updateAutomaticSend('withdraw')} disabled={Boolean(mailboxBusy)}>{mailboxBusy === 'withdraw' ? <LoaderCircle size={15} className="spin" /> : <X size={15} />} Withdraw permission</button>
                    </div>
                  ) : mailboxStatus.consent?.state === 'paused' ? (
                    <div className="mail-consent-actions">
                      <span className="mail-consent-paused">Permission is paused. Queued messages are cancelled. A Gmail request already in progress may still complete.</span>
                      <button className="primary-button" type="button" onClick={() => updateAutomaticSend('resume')} disabled={!mailboxStatus.configured || mailboxStatus.connection?.state !== 'connected' || !selectedResumeAvailable || Boolean(mailboxBusy)}>{mailboxBusy === 'resume' ? <LoaderCircle size={15} className="spin" /> : <Play size={15} />} Resume permission</button>
                      <button className="text-button" type="button" onClick={() => updateAutomaticSend('withdraw')} disabled={Boolean(mailboxBusy)}>{mailboxBusy === 'withdraw' ? <LoaderCircle size={15} className="spin" /> : <X size={15} />} Withdraw permission</button>
                      {!selectedResumeAvailable && <p className="opportunity-note">The previously selected resume is no longer ready. Review your resumes, withdraw this permission, then enable it again with a completed, security-scanned resume. <Link to="/resume">Review resumes</Link></p>}
                    </div>
                  ) : mailboxStatus.connection?.state === 'connected' && (!mailboxStatus.availableResumes || mailboxStatus.availableResumes.length === 0) ? (
                    <p className="opportunity-note">Automatic applications require a completed resume that passed its security scan. <Link to="/resume">Review or upload a resume</Link> to continue.</p>
                  ) : mailboxStatus.connection?.state === 'connected' && (
                    <form className="mail-consent-form" onSubmit={enableAutomaticSend}>
                      <div className="mail-consent-limits"><strong>Current policy limits</strong><span>Up to {mailboxStatus.dailySendCap} applications per day and {mailboxStatus.weeklySendCap} per week. Policy {mailboxStatus.policyVersion}.</span></div>
                      <label className="mail-consent-resume"><span>Resume attached to applications</span><select value={automaticResumeId} required disabled={!mailboxStatus.configured || Boolean(mailboxBusy)} onChange={(event) => setAutomaticResumeId(event.target.value)}>{mailboxStatus.availableResumes?.map((resume) => <option key={resume.id} value={resume.id}>{resume.filename}{resume.isPrimary ? ' · Primary' : ''}</option>)}</select><small>Changing this selection after permission is active requires withdrawing and enabling consent again.</small></label>
                      <label className="settings-toggle mail-consent-checkbox">
                        <input type="checkbox" checked={consentChecked} disabled={!mailboxStatus.configured || Boolean(mailboxBusy)} onChange={(event) => setConsentChecked(event.target.checked)} />
                        <span><strong>I authorize Auto-Applier to generate and send strictly eligible job applications from this connected Gmail account without asking me to approve each message.</strong><small>I understand that messages may be sent to source-verified HR/application addresses using confirmed profile facts and the resume I select, under the limits and safeguards described above. I can pause, withdraw, or disconnect this permission at any time. A message already being sent may complete after I pause or withdraw.</small></span>
                      </label>
                      <button className="primary-button" type="submit" disabled={!consentChecked || !automaticResumeId || !mailboxStatus.configured || mailboxBusy === 'consent'}>{mailboxBusy === 'consent' ? <LoaderCircle size={15} className="spin" /> : <ShieldCheck size={15} />} Enable automatic-send permission</button>
                    </form>
                  )}
                </>}
              </section>
            )}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
