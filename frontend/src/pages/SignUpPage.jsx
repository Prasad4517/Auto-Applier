import { ArrowRight, Mail, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, authApi } from '../api/auth-api'
import AuthLayout from '../components/AuthLayout'
import FormMessage from '../components/FormMessage'
import { PasswordField, TextField } from '../components/FormFields'

export default function SignUpPage() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const result = await authApi.signup({ name, email, password })
      navigate(`/check-email?email=${encodeURIComponent(email)}`, {
        state: { justCreated: true, verificationEmailStatus: result.verificationEmailStatus },
      })
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.code === 'EMAIL_UNAVAILABLE') {
        navigate(`/check-email?email=${encodeURIComponent(email)}`, {
          state: { justCreated: true, verificationEmailStatus: 'unavailable' },
        })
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
        <span className="eyebrow eyebrow--green">A FRESH START</span>
        <h2>Create your account</h2>
        <p>Set yourself up for a more focused job search.</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit}>
        <FormMessage>{error}</FormMessage>
        <TextField label="Your name" name="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Alex Morgan" autoComplete="name" icon={UserRound} />
        <TextField label="Email address" name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" icon={Mail} />
        <PasswordField value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minimumLength={12} placeholder="At least 12 characters" hint="Use 12 or more characters." />
        <button className="primary-button" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating account…' : 'Create account'} <ArrowRight size={17} />
        </button>
      </form>
      <p className="auth-switch">Already have an account? <Link to="/signin">Sign in</Link></p>
    </AuthLayout>
  )
}
