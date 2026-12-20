import { Link } from 'react-router-dom'

export default function WorkspaceSectionTabs({ label, items, active }) {
  return (
    <nav className="workspace-section-tabs" aria-label={label}>
      {items.map((item) => {
        const selected = active === item.to
        return <Link key={item.to} to={item.to} className={selected ? 'is-active' : ''} aria-current={selected ? 'page' : undefined}>{item.label}</Link>
      })}
    </nav>
  )
}
