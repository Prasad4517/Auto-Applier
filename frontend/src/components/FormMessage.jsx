import { AlertCircle, CheckCircle2 } from 'lucide-react'

export default function FormMessage({ children, type = 'error' }) {
  if (!children) return null
  const Icon = type === 'success' ? CheckCircle2 : AlertCircle
  return (
    <div className={`form-message form-message--${type}`} role={type === 'error' ? 'alert' : 'status'}>
      <Icon size={17} aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}
