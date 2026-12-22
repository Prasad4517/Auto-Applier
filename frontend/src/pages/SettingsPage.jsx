import { BellRing, Database, ExternalLink, LoaderCircle, Mail, Pause, Play, Plus, RefreshCw, Save, Search, ShieldCheck, Unplug, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { mailboxApi } from '../api/mailbox-api'
import { useAuth } from '../auth/useAuth'
import WorkspaceHeader from '../components/WorkspaceHeader'
import { safeHttpUrl } from '../utils/opportunity-display'

const DEFAULT_PREFERENCES = {
  in_app_enabled: true,
  email_enabled: true,
  new_job_alerts: true,
  walkin_alerts: true,
}

function latestStatus(status) {
  if (!status?.latestRun) return 'No discovery run yet'
  const run = status.latestRun
  const timestamp = run.finished_at || run.started_at
  const date = timestamp && !Number.isNaN(new Date(timestamp).getTime()) ? new Date(timestamp).toLocaleString() : null
  return `${run.status} · ${run.api_requests} provider requests · ${run.jobs_saved} jobs · ${run.drives_saved} drives${date ? ` · ${date}` : ''}${run.error_code ? ` · ${run.error_code}` : ''}`
}

function formatTimestamp(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString()
}

const EMPTY_SOURCE = { source_type: 'greenhouse', company_name: '', board_identifier: '', country: 'India', scan_interval_minutes: 180 }

const GMAIL_OUTCOMES = {
  connected: 'Gmail was connected successfully.',
  denied: 'Google access was cancelled. Gmail was not connected.',
  expired: 'The Gmail connection attempt expired. Start again when ready.',
  invalid_state: 'The Gmail connection could not be verified. Start a new connection.',
  insufficient_scope: 'Google did not grant the required send permission. Review the requested access and try again.',
  refresh_token_missing: 'Google did not provide durable Gmail access. Disconnect and try connecting again with consent.',
  unavailable: 'Gmail connection is not enabled on this server.',
  invalid_user: 'Your account session could not be verified. Sign in again and reconnect Gmail.',
  error: 'Gmail could not be connected. Please try again.',
}

function consentStateLabel(state) {
  return ({ active: 'Enabled', paused: 'Paused', withdrawn: 'Withdrawn', stale: 'Policy review required', blocked: 'Gmail connection required' })[state] || 'Not enabled'
}

function sourceEdit(source) {
  return {
    permission_status: source.permission_status || 'pending_review',
    permission_reference: source.permission_reference || '',
    enabled: Boolean(source.enabled),
    scan_interval_minutes: source.scan_interval_minutes || 180,
  }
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
  const [sources, setSources] = useState([])
  const [duplicateCandidates, setDuplicateCandidates] = useState([])
  const [sourceEdits, setSourceEdits] = useState({})
  const [sourceDraft, setSourceDraft] = useState(EMPTY_SOURCE)
  const [savingSource, setSavingSource] = useState(false)
  const [sourceBusyId, setSourceBusyId] = useState('')
  const [duplicateBusyId, setDuplicateBusyId] = useState('')
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [settingsSection, setSettingsSection] = useState(() => new URLSearchParams(window.location.search).has('gmail') ? 'email' : 'notifications')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const pollTimer = useRef(null)
  const mounted = useRef(false)
  const runVersion = useRef(0)
  const runInProgress = useRef(false)
  const selectedResumeAvailable = mailboxStatus?.availableResumes?.some((resume) => resume.id === mailboxStatus.consent?.selectedResumeId) ?? false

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
      if (nextStatus?.isAdmin) {
        const [nextSources, nextDuplicates] = await Promise.all([
          discoveryApi.discoverySources(),
          discoveryApi.duplicateCandidates(),
        ])
        if (!mounted.current) return
        setSources(nextSources)
        setDuplicateCandidates(nextDuplicates)
        setSourceEdits(Object.fromEntries(nextSources.map((source) => [source.id, sourceEdit(source)])))
      } else {
        setSources([])
        setDuplicateCandidates([])
        setSourceEdits({})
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
      if (authorizationUrl.origin !== 'https://accounts.google.com') throw new Error('Google authorization URL was not valid.')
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
            if (run.status === 'running') {
              if (attempt < 120) {
                pollTimer.current = window.setTimeout(() => poll(attempt + 1), 5000)
                return
              }
              setMessage('Discovery is still running. Refresh Settings to check its latest status.')
            } else {
              setMessage(run.status === 'partial' ? 'Discovery stopped early. Review the latest run status for its error code.' : `Discovery run ${run.status}.`)
            }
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

  async function createSource(event) {
    event.preventDefault()
    setSavingSource(true)
    setError('')
    setMessage('')
    try {
      const created = await discoveryApi.createDiscoverySource({
        ...sourceDraft,
        company_name: sourceDraft.company_name.trim(),
        board_identifier: sourceDraft.board_identifier.trim(),
        country: sourceDraft.country.trim() || null,
        scan_interval_minutes: Number(sourceDraft.scan_interval_minutes),
        permission_status: 'pending_review',
        permission_reference: null,
        enabled: false,
      })
      setSources((current) => [...current, created].sort((left, right) => left.company_name.localeCompare(right.company_name)))
      setSourceEdits((current) => ({ ...current, [created.id]: sourceEdit(created) }))
      setSourceDraft(EMPTY_SOURCE)
      setMessage('Source registered disabled. Review its reuse terms and save a permission reference before enabling scans.')
      const nextStatus = await discoveryApi.discoveryStatus()
      setStatus(nextStatus)
    } catch (requestError) {
      setError(requestError.message || 'Could not register this source.')
    } finally {
      setSavingSource(false)
    }
  }

  async function saveSource(sourceId) {
    const edit = sourceEdits[sourceId]
    if (!edit || sourceBusyId) return
    setSourceBusyId(sourceId)
    setError('')
    setMessage('')
    try {
      const updated = await discoveryApi.updateDiscoverySource(sourceId, {
        ...edit,
        permission_reference: edit.permission_reference.trim() || null,
        scan_interval_minutes: Number(edit.scan_interval_minutes),
      })
      setSources((current) => current.map((source) => source.id === sourceId ? updated : source))
      setSourceEdits((current) => ({ ...current, [sourceId]: sourceEdit(updated) }))
      setMessage(`Saved ${updated.company_name}.`)
      setStatus(await discoveryApi.discoveryStatus())
    } catch (requestError) {
      setError(requestError.message || 'Could not update this source.')
    } finally {
      setSourceBusyId('')
    }
  }

  async function reviewDuplicate(candidate, decision) {
    if (duplicateBusyId) return
    setDuplicateBusyId(candidate.id)
    setError('')
    setMessage('')
    try {
      await discoveryApi.reviewDuplicateCandidate(candidate.id, decision)
      setDuplicateCandidates((current) => current.filter((item) => item.id !== candidate.id))
      setMessage(decision === 'confirmed_same'
        ? 'Duplicate pair confirmed. Records were retained and not merged.'
        : 'Pair marked as distinct. Both job records were retained.')
    } catch (requestError) {
      setError(requestError.message || 'Could not save the duplicate review.')
    } finally {
      setDuplicateBusyId('')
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
              <div className="settings-card-heading"><span className="opportunity-icon"><Search size={18} /></span><div><h2>Discovery service</h2><p>Permitted ATS boards scan centrally; Brave search is an optional provider.</p></div></div>
              <div className="discovery-status-rows">
                <div><span>Brave API key</span><strong>{status?.apiKeyConfigured ? 'Configured' : 'Missing'}</strong></div>
                <div><span>OpenAI for optional Brave extraction</span><strong>{status?.openAiConfigured ? 'Configured' : 'Missing'}</strong></div>
                <div><span>Brave persistent search</span><strong>{status?.canPersistResults ? 'Ready' : 'Disabled'}</strong></div>
                <div><span>ATS sources enabled</span><strong>{status?.sources?.enabled ?? 0} / {status?.sources?.total ?? 0}</strong></div>
                <div><span>Brave source host allowlist</span><strong>{status?.allowedSourceHostCount ?? 0}</strong></div>
                <div><span>Requests today</span><strong>{status?.requestsUsedToday ?? 0} / {status?.dailyRequestLimit ?? '—'}</strong></div>
                <div><span>Latest run</span><strong>{latestStatus(status)}</strong></div>
              </div>
              {!status?.storageRightsConfirmed && <p className="discovery-rights-note"><Database size={16} /> Brave persistent results remain disabled until its terms allow storage and downstream processing. Approved ATS source scans do not depend on Brave.</p>}
              {status?.isAdmin && !status?.enabled && <p className="opportunity-note"><ShieldCheck size={15} /> The global discovery switch is off. Sources can be registered and reviewed, but scans will not start until DISCOVERY_ENABLED=true is set in backend/.env.</p>}
              {status?.storageRightsConfirmed && status?.allowedSourceHostCount === 0 && <p className="opportunity-note">No Brave source domains are approved. Add only domains you have permission to process to DISCOVERY_ALLOWED_SOURCE_HOSTS in backend/.env.</p>}
              {status?.isAdmin && status?.enabled && !status?.canRunBrave && !status?.canRunRegisteredSources && <p className="opportunity-note"><ShieldCheck size={15} /> Discovery is enabled, but no approved source is enabled and Brave is not ready.</p>}
              {status?.isAdmin && (status?.canRunBrave || status?.canRunRegisteredSources) && <button className="secondary-button" type="button" onClick={runDiscovery} disabled={running || status?.latestRun?.status === 'running'}>{running || status?.latestRun?.status === 'running' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} Run discovery now</button>}
              <p className="settings-help">Register a public ATS board below, review the terms for that source, save the permission basis, then enable it. The scheduler scans approved boards at their configured intervals. Brave remains separately gated.</p>
              {status?.isAdmin && (
                <div className="discovery-source-manager">
                  <div className="settings-card-heading"><span className="opportunity-icon"><Database size={18} /></span><div><h3>Public ATS source registry</h3><p>Only approved, enabled entries are scanned centrally.</p></div></div>
                  <form className="discovery-source-create" onSubmit={createSource}>
                    <label><span>ATS provider</span><select value={sourceDraft.source_type} disabled={savingSource} onChange={(event) => setSourceDraft((current) => ({ ...current, source_type: event.target.value }))}><option value="greenhouse">Greenhouse</option><option value="lever">Lever</option><option value="ashby">Ashby</option></select></label>
                    <label><span>Company name</span><input required maxLength="255" value={sourceDraft.company_name} disabled={savingSource} onChange={(event) => setSourceDraft((current) => ({ ...current, company_name: event.target.value }))} /></label>
                    <label><span>Public board identifier</span><input required maxLength="128" pattern="[A-Za-z0-9][A-Za-z0-9_-]*" value={sourceDraft.board_identifier} disabled={savingSource} onChange={(event) => setSourceDraft((current) => ({ ...current, board_identifier: event.target.value }))} /></label>
                    <label><span>Country or region</span><input maxLength="100" value={sourceDraft.country} disabled={savingSource} onChange={(event) => setSourceDraft((current) => ({ ...current, country: event.target.value }))} /></label>
                    <label><span>Scan interval (minutes)</span><input type="number" min="60" max="1440" step="1" value={sourceDraft.scan_interval_minutes} disabled={savingSource} onChange={(event) => setSourceDraft((current) => ({ ...current, scan_interval_minutes: event.target.value }))} /></label>
                    <button className="secondary-button" type="submit" disabled={savingSource}>{savingSource ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} Register disabled source</button>
                  </form>
                  {sources.length === 0 ? <p className="opportunity-note">No ATS sources registered.</p> : sources.map((source) => {
                    const edit = sourceEdits[source.id] || sourceEdit(source)
                    const boardUrl = safeHttpUrl(source.base_url)
                    const lastScanned = formatTimestamp(source.last_scanned_at)
                    return (
                      <div className="discovery-source-row" key={source.id}>
                        <div className="discovery-source-summary"><strong>{source.company_name}</strong><span>{source.source_type} · {source.board_identifier}</span>{boardUrl && <a href={boardUrl} target="_blank" rel="noopener noreferrer">Open board <ExternalLink size={12} /></a>}<small>{source.last_error_code ? `Last error: ${source.last_error_code}` : lastScanned ? `Last scanned ${lastScanned}` : 'Not scanned'}</small></div>
                        <label><span>Permission status</span><select value={edit.permission_status} disabled={Boolean(sourceBusyId)} onChange={(event) => setSourceEdits((current) => ({ ...current, [source.id]: { ...edit, permission_status: event.target.value, enabled: event.target.value === 'approved' ? edit.enabled : false } }))}><option value="pending_review">Pending review</option><option value="approved">Approved</option><option value="blocked">Blocked</option></select></label>
                        <label className="discovery-source-reference"><span>Permission reference</span><input maxLength="1000" value={edit.permission_reference} disabled={Boolean(sourceBusyId)} onChange={(event) => setSourceEdits((current) => ({ ...current, [source.id]: { ...edit, permission_reference: event.target.value, enabled: event.target.value.trim() ? edit.enabled : false } }))} placeholder="Reviewed terms or authorization reference" /></label>
                        <label><span>Scan interval (minutes)</span><input type="number" min="60" max="1440" step="1" value={edit.scan_interval_minutes} disabled={Boolean(sourceBusyId)} onChange={(event) => setSourceEdits((current) => ({ ...current, [source.id]: { ...edit, scan_interval_minutes: event.target.value } }))} /></label>
                        <label className="settings-toggle discovery-source-enabled"><input type="checkbox" checked={edit.enabled} disabled={Boolean(sourceBusyId) || edit.permission_status !== 'approved' || !edit.permission_reference.trim()} onChange={(event) => setSourceEdits((current) => ({ ...current, [source.id]: { ...edit, enabled: event.target.checked } }))} /><span><strong>Enabled</strong><small>Source scanning</small></span></label>
                        <button className="secondary-button" type="button" onClick={() => saveSource(source.id)} disabled={Boolean(sourceBusyId)}>{sourceBusyId === source.id ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />} Save source</button>
                      </div>
                    )
                  })}
                  <div className="discovery-duplicate-review">
                    <div className="settings-card-heading"><span className="opportunity-icon"><ShieldCheck size={18} /></span><div><h3>Possible duplicate review</h3><p>Similar posts are held for an admin decision. The system never merges them automatically.</p></div></div>
                    {duplicateCandidates.length === 0 ? <p className="opportunity-note">No possible duplicate pairs are waiting for review.</p> : duplicateCandidates.map((candidate) => (
                      <article className="discovery-source-row" key={candidate.id}>
                        <div className="discovery-source-summary">
                          <strong>{candidate.jobA?.company_name || candidate.jobB?.company_name || 'Company unavailable'}</strong>
                          <span>{candidate.jobA?.title || 'Posting A'} · {candidate.jobA?.city || 'Location unknown'} ↔ {candidate.jobB?.title || 'Posting B'} · {candidate.jobB?.city || 'Location unknown'}</span>
                          <small>{candidate.similarity_score !== null && candidate.similarity_score !== undefined && String(candidate.similarity_score).trim() !== '' && Number.isFinite(Number(candidate.similarity_score)) ? `Similarity ${Math.round(Number(candidate.similarity_score) * 100)}%` : 'Similarity unavailable'} · {candidate.reason?.replaceAll('_', ' ') || 'Reason unavailable'}</small>
                          <span className="duplicate-source-links">{[candidate.jobA, candidate.jobB].map((job, index) => {
                            const url = safeHttpUrl(job?.source_url)
                            return url ? <a key={`${candidate.id}-${index}`} href={url} target="_blank" rel="noopener noreferrer">Open posting {index + 1} <ExternalLink size={12} /></a> : null
                          })}</span>
                        </div>
                        <button className="secondary-button" type="button" onClick={() => reviewDuplicate(candidate, 'confirmed_same')} disabled={Boolean(duplicateBusyId)}>{duplicateBusyId === candidate.id ? <LoaderCircle size={15} className="spin" /> : null} Confirm same opening</button>
                        <button className="text-button" type="button" onClick={() => reviewDuplicate(candidate, 'confirmed_distinct')} disabled={Boolean(duplicateBusyId)}>Keep separate</button>
                      </article>
                    ))}
                  </div>
                </div>
              )}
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
