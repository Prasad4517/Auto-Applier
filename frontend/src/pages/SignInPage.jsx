import { ArrowRight, Mail } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ApiError } from '../api/auth-api'
import { useAuth } from '../auth/useAuth'
import AuthLayout from '../components/AuthLayout'
import FormMessage from '../components/FormMessage'
import { PasswordField, TextField } from '../components/FormFields'

export default function SignInPage() {
  const { signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await signIn({ email, password })
      navigate(location.state?.from?.pathname || '/dashboard', { replace: true })
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.code === 'EMAIL_NOT_VERIFIED') {
        navigate(`/check-email?email=${encodeURIComponent(email)}`)
      } else {
        setError(requestError.message)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout>
      <div className="auth-heading">
        <span className="eyebrow eyebrow--green">WELCOME BACK</span>
        <h2>Sign in to your account</h2>
        <p>Pick up right where your job search left off.</p>
      </div>
      <FormMessage type="success">{location.state?.notice}</FormMessage>
      <form className="auth-form" onSubmit={handleSubmit}>
        <FormMessage>{error}</FormMessage>
        <TextField label="Email address" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" icon={Mail} />
        <div className="field-group">
          <PasswordField value={password} onChange={(event) => setPassword(event.target.value)} />
          <Link className="field-link" to="/forgot-password">Forgot password?</Link>
        </div>
        <button className="primary-button" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'} <ArrowRight size={17} />
        </button>
      </form>
      <p className="auth-switch">New to Auto-Applier? <Link to="/signup">Create an account</Link></p>
    </AuthLayout>
  )
}
