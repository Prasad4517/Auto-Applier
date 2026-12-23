import { Bell, BriefcaseBusiness, FileText, LayoutDashboard, LogOut, Search, Settings, ShieldCheck, UserRound, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'

const NAVIGATION_GROUPS = [
  {
    label: 'Workspace',
    links: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/jobs', label: 'Opportunities', icon: Search, matches: ['/jobs', '/walk-in-drives'] },
      { to: '/applications', label: 'Applications', icon: FileText },
      { to: '/resume', label: 'Resume parsing', icon: FileText },
      { to: '/profile', label: 'Candidate profile', icon: UserRound },
    ],
  },
  {
    label: 'Account',
    links: [
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
  {
    label: 'Administration',
    adminOnly: true,
    links: [
      { to: '/admin/discovery', label: 'Discovery health', icon: ShieldCheck },
    ],
  },
]

function isActiveLink(link, active) {
  return link.matches ? link.matches.includes(active) : link.to === active
}

function initials(name) {
  return String(name || 'Auto Applier').trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'AA'
}

export default function WorkspaceHeader({ active, user, signOut, signOutError = '', signingOut = false }) {
  const [unreadCount, setUnreadCount] = useState(0)
  const [isAdmin, setIsAdmin] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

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

  useEffect(() => {
    let mounted = true
    discoveryApi.discoveryStatus().then((status) => {
      if (mounted) setIsAdmin(status?.isAdmin === true)
    }).catch(() => {
      if (mounted) setIsAdmin(false)
    })
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (!mobileOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function closeOnEscape(event) {
      if (event.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileOpen])

  const notificationLabel = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'

  return (
    <>
      <a className="skip-link" href="#workspace-content">Skip to content</a>
      <header className="workspace-mobile-header">
        <button className="sidebar-menu-button" type="button" aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={mobileOpen} aria-controls="workspace-sidebar" onClick={() => setMobileOpen((current) => !current)}>
          {mobileOpen ? <X size={20} /> : <span className="sidebar-menu-glyph" aria-hidden="true"><span /><span /><span /></span>}
        </button>
        <Link className="brand" to="/dashboard" aria-label="Auto-Applier dashboard" onClick={() => setMobileOpen(false)}>
          <span className="brand-mark"><BriefcaseBusiness size={17} /></span>
          <span>auto<span className="brand-accent">applier</span></span>
        </Link>
        <span className="mobile-account-avatar" aria-label={user?.name || 'Account'}>{initials(user?.name)}</span>
      </header>
      {mobileOpen && <button className="sidebar-backdrop" type="button" aria-label="Close navigation menu" onClick={() => setMobileOpen(false)} />}
      <aside id="workspace-sidebar" className={`workspace-sidebar${mobileOpen ? ' is-open' : ''}`} aria-label="Main navigation">
        <Link className="brand workspace-sidebar-brand" to="/dashboard" aria-label="Auto-Applier dashboard" onClick={() => setMobileOpen(false)}>
          <span className="brand-mark"><BriefcaseBusiness size={18} /></span>
          <span>auto<span className="brand-accent">applier</span></span>
        </Link>
        <nav className="workspace-side-nav" aria-label="Primary navigation">
          {NAVIGATION_GROUPS.filter((group) => !group.adminOnly || isAdmin).map((group) => (
            <div className="workspace-side-nav-group" key={group.label}>
              <span className="workspace-side-nav-label">{group.label}</span>
              {group.links.map((link) => {
                const LinkIcon = link.icon
                const selected = isActiveLink(link, active)
                return (
                  <Link key={link.to} to={link.to} className={selected ? 'is-active' : ''} aria-current={selected ? 'page' : undefined} aria-label={link.to === '/notifications' ? notificationLabel : undefined} onClick={() => setMobileOpen(false)}>
                    <LinkIcon size={17} aria-hidden="true" />
                    <span>{link.label}</span>
                    {link.to === '/notifications' && unreadCount > 0 && <span className="sidebar-notification-count" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-account">
          <div className="sidebar-account-identity">
            <span className="account-avatar" aria-hidden="true">{initials(user?.name)}</span>
            <span><strong>{user?.name || 'Auto-Applier account'}</strong><small>{user?.email || ''}</small></span>
          </div>
          {signOutError && <p className="workspace-signout-error" role="alert">{signOutError}</p>}
          <button className="sidebar-signout" type="button" onClick={signOut} disabled={signingOut}>
            <LogOut size={16} aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>
    </>
  )
}
