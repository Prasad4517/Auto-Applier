import { Bell, ExternalLink, Mail } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'

function dateKey(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function groupLabel(key) {
  if (!key) return 'Date unavailable'
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (key === dateKey(today)) return 'Today'
  if (key === dateKey(yesterday)) return 'Yesterday'
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(date)
}

function formatNotificationTime(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

export default function NotificationsPage() {
  const { user, signOut } = useAuth()
  const requestId = useRef(0)
  const [notifications, setNotifications] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [filter, setFilter] = useState('all')
  const [markingId, setMarkingId] = useState('')

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError('')
    setNotifications([])
    try {
      const result = await discoveryApi.notifications()
      if (currentRequest === requestId.current) setNotifications(Array.isArray(result) ? result : [])
    } catch (requestError) {
      if (currentRequest === requestId.current) setError(requestError.message || 'Could not load notifications.')
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => {
      window.clearTimeout(timer)
      requestId.current += 1
    }
  }, [load])

  const visibleNotifications = useMemo(() => notifications.filter((item) => filter !== 'unread' || !item.is_read), [filter, notifications])
  const groups = useMemo(() => {
    const grouped = new Map()
    for (const item of visibleNotifications) {
      const key = dateKey(item.created_at)
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key).push(item)
    }
    return [...grouped].map(([key, items]) => ({ key: key || 'unknown', label: groupLabel(key), items }))
  }, [visibleNotifications])

  async function markRead(item) {
    if (markingId) return
    setMarkingId(item.id)
    setError('')
    try {
      const updated = await discoveryApi.markNotificationRead(item.id)
      setNotifications((current) => current.map((notification) => notification.id === item.id ? updated : notification))
      window.dispatchEvent(new Event('auto-applier:notifications-changed'))
    } catch (requestError) {
      setError(requestError.message || 'Could not update this notification.')
    } finally {
      setMarkingId('')
    }
  }

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/notifications" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row"><div><span className="eyebrow eyebrow--green"><Bell size={14} /> OPPORTUNITY ALERTS</span><h1>Notifications</h1><p>Job and walk-in alerts link to their original pages so you can check details.</p></div><Link className="secondary-button" to="/settings">Notification settings <ExternalLink size={14} /></Link></div>
        <WorkspaceSectionTabs label="Application area" active="/notifications" items={[{ to: '/applications', label: 'Applications' }, { to: '/notifications', label: 'Notifications' }]} />
        {error && notifications.length > 0 && <div className="inline-message inline-message--error" role="alert"><span>{error}</span><button className="inline-retry" type="button" onClick={load}>Retry</button></div>}
        {!loading && notifications.length > 0 && <div className="application-status-filters" role="group" aria-label="Filter notifications"><button type="button" className={filter === 'all' ? 'is-active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <span>{notifications.length}</span></button><button type="button" className={filter === 'unread' ? 'is-active' : ''} aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>Unread <span>{notifications.filter((item) => !item.is_read).length}</span></button></div>}
        {loading ? <div className="opportunity-skeleton-list" aria-label="Loading notifications" aria-busy="true"><span /><span /><span /></div> : error && notifications.length === 0 ? (
          <div className="opportunity-empty"><Bell size={24} /><h2>Notifications could not be loaded</h2><p>Retry to check your latest opportunity alerts.</p><button className="secondary-button" type="button" onClick={load}>Retry</button></div>
        ) : notifications.length === 0 ? (
          <div className="opportunity-empty"><Bell size={24} /><h2>You are all caught up</h2><p>New matching jobs and walk-in drives will appear here.</p></div>
        ) : visibleNotifications.length === 0 ? (
          <div className="opportunity-empty"><Bell size={24} /><h2>No unread notifications</h2><p>You have read all current alerts.</p><button className="secondary-button" type="button" onClick={() => setFilter('all')}>Show all notifications</button></div>
        ) : (
          <div className="notification-groups">
            {groups.map((group) => <section className="notification-group" key={group.key} aria-label={group.label}><h2>{group.label}</h2><div className="notification-list">{group.items.map((item) => {
              const isWalkin = item.type === 'walkin_drive'
              const to = isWalkin ? '/walk-in-drives' : item.type === 'application' ? '/applications' : '/jobs'
              return (
                <article className={`notification-card ${item.is_read ? '' : 'notification-card--unread'}`} key={item.id}>
                  <div className="notification-card-icon">{isWalkin ? <Bell size={17} /> : <Mail size={17} />}</div>
                  <div className="notification-card-copy"><h3>{item.title}</h3><p>{item.message}</p><time dateTime={item.created_at || undefined}>{formatNotificationTime(item.created_at)}</time>{item.email_status === 'sent' && <small>Email alert sent</small>}{item.email_status === 'failed' && <small className="notification-delivery-error">Email delivery failed; this alert remains available here</small>}</div>
                  <div className="notification-card-actions"><Link className="text-link" to={to}>View <ExternalLink size={14} /></Link>{!item.is_read && <button className="text-button" type="button" onClick={() => markRead(item)} disabled={Boolean(markingId)}>{markingId === item.id ? 'Saving...' : 'Mark read'}</button>}</div>
                </article>
              )
            })}</div></section>)}
          </div>
        )}
      </div>
    </main>
  )
}
