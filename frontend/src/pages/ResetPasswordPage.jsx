import { ArrowRight, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { authApi } from '../api/auth-api'
import AuthLayout from '../components/AuthLayout'
import FormMessage from '../components/FormMessage'
import { PasswordField } from '../components/FormFields'

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const token = searchParams.get('token') || ''
  const [password, setPassword] = useState('')
  const [error, setError] = useState(token ? '' : 'This reset link is missing or incomplete. Request another link to continue.')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await authApi.resetPassword(token, password)
      navigate('/signin', { replace: true, state: { notice: 'Your password has been updated. Sign in with your new password.' } })
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout compact>
      <div className="status-icon"><KeyRound size={25} /></div>
      <div className="auth-heading">
        <span className="eyebrow eyebrow--green">MAKE IT A STRONG ONE</span>
        <h2>Choose a new password</h2>
        <p>Use at least 12 characters. You’ll need it the next time you sign in.</p>
      </div>
      {token ? (
        <form className="auth-form" onSubmit={handleSubmit}>
          <FormMessage>{error}</FormMessage>
          <PasswordField label="New password" name="new-password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minimumLength={12} placeholder="At least 12 characters" />
          <button className="primary-button" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Updating password…' : 'Update password'} <ArrowRight size={17} />
          </button>
        </form>
      ) : (
        <div className="auth-form">
          <FormMessage>{error}</FormMessage>
          <Link className="secondary-button button-link" to="/forgot-password">Request a new reset link</Link>
        </div>
      )}
      <p className="auth-switch">Remembered it? <Link to="/signin">Sign in</Link></p>
    </AuthLayout>
  )
}
