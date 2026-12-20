import { Bell, BriefcaseBusiness, ChevronDown, FileText, LayoutDashboard, Search, Settings, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'

const PRIMARY_LINKS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/jobs', label: 'Opportunities', icon: Search, matches: ['/jobs', '/walk-in-drives'] },
  { to: '/applications', label: 'Applications', icon: FileText, matches: ['/applications'] },
  { to: '/profile', label: 'Profile', icon: UserRound, matches: ['/profile', '/resume'] },
]

const MOBILE_LINKS = [
  ...PRIMARY_LINKS.map((link) => link.to === '/jobs' ? { ...link, label: 'Jobs' } : link),
  { to: '/settings', label: 'Settings', icon: Settings },
]

function isActiveLink(link, active) {
  return link.matches ? link.matches.includes(active) : link.to === active
}

function initials(name) {
  return String(name || 'Auto Applier').trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'AA'
}

export default function WorkspaceHeader({ active, user, signOut, signOutError = '', signingOut = false }) {
  const [unreadCount, setUnreadCount] = useState(0)

  useEffect(() => {
    let mounted = true
    let requestVersion = 0
    async function refreshUnreadCount() {
      const currentRequest = ++requestVersion
      try {
        const notifications = await discoveryApi.notifications()
        if (mounted && currentRequest === requestVersion) setUnreadCount(Array.isArray(notifications) ? notifications.filter((notification) => !notification.is_read).length : 0)
      } catch {
        if (mounted && currentRequest === requestVersion) setUnreadCount(0)
      }
    }

    void refreshUnreadCount()
    window.addEventListener('focus', refreshUnreadCount)
    window.addEventListener('auto-applier:notifications-changed', refreshUnreadCount)
    return () => {
      mounted = false
      requestVersion += 1
      window.removeEventListener('focus', refreshUnreadCount)
      window.removeEventListener('auto-applier:notifications-changed', refreshUnreadCount)
    }
  }, [])

  const notificationLabel = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'

  return (
    <>
      <a className="skip-link" href="#workspace-content">Skip to content</a>
      <header className="workspace-header">
        <Link className="brand" to="/dashboard" aria-label="Auto-Applier dashboard">
          <span className="brand-mark"><BriefcaseBusiness size={18} /></span>
          <span>auto<span className="brand-accent">applier</span></span>
        </Link>
        <nav className="workspace-nav" aria-label="Primary navigation">
          {PRIMARY_LINKS.map((link) => {
            const LinkIcon = link.icon
            const selected = isActiveLink(link, active)
            return <Link key={link.to} to={link.to} className={selected ? 'is-active' : ''} aria-current={selected ? 'page' : undefined}><LinkIcon className="workspace-nav-icon" size={15} /><span>{link.label}</span></Link>
          })}
        </nav>
        <div className="workspace-header-actions">
          <Link className={`header-notifications ${active === '/notifications' ? 'is-active' : ''}`} to="/notifications" aria-label={notificationLabel} aria-current={active === '/notifications' ? 'page' : undefined}>
            <Bell size={18} />
            {unreadCount > 0 && <span className="notification-count" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>}
          </Link>
          <details className="account-menu">
            <summary aria-label={`Account menu for ${user?.name || 'your account'}`}>
              <span className="account-avatar" aria-hidden="true">{initials(user?.name)}</span>
              <span className="account-menu-name">{user?.name?.split(' ')[0] || 'Account'}</span>
              <ChevronDown className="account-chevron" size={14} />
            </summary>
            <div className="account-menu-panel">
              <div className="account-menu-identity"><strong>{user?.name || 'Auto-Applier account'}</strong><span>{user?.email || ''}</span></div>
              <Link to="/settings"><Settings size={15} /> Settings</Link>
              <button type="button" onClick={signOut} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
            </div>
          </details>
        </div>
      </header>
      {signOutError && <p className="workspace-signout-error" role="alert">{signOutError}</p>}
      <nav className="mobile-tabbar" aria-label="Mobile navigation">
        {MOBILE_LINKS.map((link) => {
          const selected = isActiveLink(link, active)
          const TabIcon = link.icon
          return <Link key={link.to} to={link.to} className={selected ? 'is-active' : ''} aria-current={selected ? 'page' : undefined}><TabIcon size={18} /><span>{link.label}</span></Link>
        })}
      </nav>
    </>
  )
}
