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
  const [resendFeedback, setResendFeedback] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const verificationEmailSent = location.state?.verificationEmailStatus === 'accepted'
  const [deliveryUnavailable, setDeliveryUnavailable] = useState(location.state?.verificationEmailStatus === 'unavailable')

  async function handleResend(event) {
    event.preventDefault()
    setResendFeedback(null)
    setDeliveryUnavailable(false)
    setIsSubmitting(true)
    try {
      const result = await authApi.resendVerification(email)
      if (result.verificationEmailStatus === 'accepted') {
        setResendFeedback({ type: 'success', message: `Gmail accepted the verification email for delivery to ${email}. Check your inbox, spam, and Promotions folders.` })
      } else if (result.verificationEmailStatus === 'unavailable') {
        setResendFeedback({ type: 'error', message: 'Email delivery failed. Check the backend email provider configuration; this account remains unverified.' })
      } else {
        setResendFeedback({ type: 'info', message: 'Request received. If this account needs verification, a new link can be sent when email delivery is available.' })
      }
    } catch (requestError) {
      setResendFeedback({ type: 'error', message: requestError.message })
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
        <p>{deliveryUnavailable
          ? 'Your account was created, but the verification email could not be sent. You can try sending another link below.'
          : location.state?.justCreated
            ? 'Your account is ready. Gmail accepted the verification email for delivery to your address.'
            : 'Use the link in your email to verify your account and sign in.'}</p>
      </div>
      {verificationEmailSent && <FormMessage type="success">Gmail accepted the verification email for delivery to {email}. Check your inbox, spam, and Promotions folders.</FormMessage>}
      {deliveryUnavailable && <FormMessage>Email delivery is currently unavailable. Your account is saved and remains unverified until you confirm the link.</FormMessage>}
      {email && <div className="email-chip"><Mail size={16} /> {email}</div>}
      {resendFeedback && <FormMessage type={resendFeedback.type}>{resendFeedback.message}</FormMessage>}
      <form className="auth-form resend-form" onSubmit={handleResend}>
        <TextField label="Didn't get an email?" name="resend-email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); setResendFeedback(null); setDeliveryUnavailable(false) }} placeholder="you@example.com" autoComplete="email" icon={Mail} />
        <button className="secondary-button" type="submit" disabled={isSubmitting || !email}>
          <Send size={16} /> {isSubmitting ? 'Sending…' : 'Send another link'}
        </button>
      </form>
      <p className="auth-switch"><Link className="back-link" to="/signin"><ArrowLeft size={15} /> Back to sign in</Link></p>
    </AuthLayout>
  )
}
