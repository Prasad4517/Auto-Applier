import { ArrowRight, Mail, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { mailboxApi } from '../api/mailbox-api'
import {
  GMAIL_CONNECTION_STATES,
  GMAIL_CONSENT_STATES,
  GMAIL_SETTINGS_URL,
} from '../constants/mailbox-constants'

function getPrompt(status) {
  if (!status?.configured) {
    return {
      title: status?.connection?.state === GMAIL_CONNECTION_STATES.CONNECTED
        ? 'Gmail authorization is currently unavailable'
        : 'Gmail connection is unavailable',
      message: 'Gmail authorization is disabled or incomplete on this server. An administrator must configure it before Gmail applications can be enabled.',
      action: 'View Gmail settings',
    }
  }

  if (status.connection?.state !== GMAIL_CONNECTION_STATES.CONNECTED) {
    return {
      title: status.connection?.state === GMAIL_CONNECTION_STATES.REAUTH_REQUIRED
        ? 'Reconnect Gmail to continue'
        : 'Connect Gmail for email applications',
      message: 'Connect your Gmail account with send-only access. Connecting Gmail does not authorize automatic applications; that is a separate choice in Settings.',
      action: status.connection?.state === GMAIL_CONNECTION_STATES.REAUTH_REQUIRED ? 'Reconnect Gmail' : 'Connect Gmail',
    }
  }

  if (status.consent?.state === GMAIL_CONSENT_STATES.ACTIVE && !status.automaticApplicationsEnabled) {
    return {
      title: 'Gmail is connected; automatic-send permission is recorded',
      message: 'Automatic applications are disabled by server settings. No application messages will be generated or sent until the feature is enabled.',
      action: 'Review Gmail settings',
    }
  }

  if (status.consent?.state === GMAIL_CONSENT_STATES.ACTIVE) {
    return {
      title: 'Gmail and automatic-send permission are active',
      message: 'Manage your connected account, pause or withdraw permission, and review the current policy in Settings.',
      action: 'Manage Gmail settings',
    }
  }

  if (status.consent?.state === GMAIL_CONSENT_STATES.PAUSED) {
    return {
      title: 'Gmail is connected; automatic applications are paused',
      message: 'Queued messages were cancelled when permission was paused. Review the status and resume controls in Settings.',
      action: 'Review Gmail settings',
    }
  }

  if (status.consent?.state === GMAIL_CONSENT_STATES.STALE) {
    return {
      title: 'Review the current automatic-send policy',
      message: 'The policy version changed. Review and accept the current policy in Settings before automatic applications can continue.',
      action: 'Review Gmail settings',
    }
  }

  if (status.consent?.state === GMAIL_CONSENT_STATES.BLOCKED) {
    return {
      title: 'Review your Gmail connection and resume',
      message: 'Automatic-send permission needs a valid Gmail connection and a completed, security-scanned resume. Review the details in Settings.',
      action: 'Review Gmail settings',
    }
  }

  return {
    title: 'Gmail is connected',
    message: 'Automatic applications need a separate, explicit permission. Review the policy and controls in Settings when you are ready.',
    action: 'Review automatic-send permission',
  }
}

export default function GmailConnectionPrompt() {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [requestVersion, setRequestVersion] = useState(0)

  useEffect(() => {
    let active = true
    mailboxApi.status()
      .then((nextStatus) => {
        if (!active) return
        setStatus(nextStatus)
        setError('')
      })
      .catch((requestError) => {
        if (!active) return
        setError(requestError.message || 'Gmail connection status is unavailable.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => { active = false }
  }, [requestVersion])

  if (loading) return null

  const prompt = getPrompt(status)

  return (
    <section className="gmail-connection-prompt" aria-labelledby="gmail-connection-prompt-title">
      <span className="gmail-connection-prompt-icon" aria-hidden="true"><Mail size={18} /></span>
      <div className="gmail-connection-prompt-copy">
        <h2 id="gmail-connection-prompt-title">{error ? 'Gmail connection status unavailable' : prompt.title}</h2>
        <p>{error || prompt.message}</p>
      </div>
      <div className="gmail-connection-prompt-actions">
        {error && <button className="text-button" type="button" onClick={() => { setLoading(true); setRequestVersion((version) => version + 1) }}><RefreshCw size={14} /> Retry</button>}
        <Link className="secondary-button" to={GMAIL_SETTINGS_URL}>{prompt.action} <ArrowRight size={14} /></Link>
      </div>
    </section>
  )
}
