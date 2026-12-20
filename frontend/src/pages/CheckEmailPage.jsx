import { ArrowLeft, Mail, Send } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { authApi } from '../api/auth-api'
import AuthLayout from '../components/AuthLayout'
import FormMessage from '../components/FormMessage'
import { TextField } from '../components/FormFields'

export default function CheckEmailPage() {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const [email, setEmail] = useState(searchParams.get('email') || '')
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleResend(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await authApi.resendVerification(email)
      setSent(true)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout compact>
      <div className="status-icon"><Mail size={27} /></div>
      <div className="auth-heading">
        <span className="eyebrow eyebrow--green">ONE QUICK CHECK</span>
        <h2>Check your inbox</h2>
        <p>{location.state?.justCreated ? 'Your account is ready. We sent a verification link to your email.' : 'Use the link in your email to verify your account and sign in.'}</p>
      </div>
      {email && <div className="email-chip"><Mail size={16} /> {email}</div>}
      <FormMessage type="success">{sent ? 'If this account needs verification, a fresh link is on its way.' : ''}</FormMessage>
      <form className="auth-form resend-form" onSubmit={handleResend}>
        <FormMessage>{error}</FormMessage>
        <TextField label="Didn't get an email?" name="resend-email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); setSent(false) }} placeholder="you@example.com" autoComplete="email" icon={Mail} />
        <button className="secondary-button" type="submit" disabled={isSubmitting || !email}>
          <Send size={16} /> {isSubmitting ? 'Sending…' : 'Send another link'}
        </button>
      </form>
      <p className="auth-switch"><Link className="back-link" to="/signin"><ArrowLeft size={15} /> Back to sign in</Link></p>
    </AuthLayout>
  )
}
