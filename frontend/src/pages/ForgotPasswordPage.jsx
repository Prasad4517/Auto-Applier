import { ArrowLeft, ArrowRight, Mail } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { authApi } from '../api/auth-api'
import AuthLayout from '../components/AuthLayout'
import FormMessage from '../components/FormMessage'
import { TextField } from '../components/FormFields'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await authApi.forgotPassword(email)
      setSubmitted(true)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout compact>
      <div className="auth-heading">
        <span className="eyebrow eyebrow--green">ACCOUNT RECOVERY</span>
        <h2>Reset your password</h2>
        <p>Enter your account email and we’ll send a link to set a new password.</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit}>
        <FormMessage>{error}</FormMessage>
        {submitted ? (
          <FormMessage type="success">If an eligible account uses this email, a reset link is on its way.</FormMessage>
        ) : (
          <>
            <TextField label="Email address" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" icon={Mail} />
            <button className="primary-button" type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Sending link…' : 'Send reset link'} <ArrowRight size={17} />
            </button>
          </>
        )}
      </form>
      <p className="auth-switch"><Link className="back-link" to="/signin"><ArrowLeft size={15} /> Back to sign in</Link></p>
    </AuthLayout>
  )
}
