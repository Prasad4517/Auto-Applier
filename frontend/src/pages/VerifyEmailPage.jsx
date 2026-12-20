import { ArrowRight, CircleCheck, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { authApi } from '../api/auth-api'
import AuthLayout from '../components/AuthLayout'
import FormMessage from '../components/FormMessage'

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const [status, setStatus] = useState(token ? 'checking' : 'error')
  const [message, setMessage] = useState(token ? '' : 'This verification link is missing or incomplete.')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (!token) return
    let active = true
    authApi.checkVerification(token)
      .then(() => {
        if (active) {
          setStatus('ready')
        }
      })
      .catch((error) => {
        if (active) {
          setMessage(error.message)
          setStatus('error')
        }
      })
    return () => { active = false }
  }, [token])

  async function confirmVerification() {
    setIsSubmitting(true)
    setMessage('')
    try {
      const result = await authApi.verifyEmail(token)
      window.history.replaceState(window.history.state, '', window.location.pathname)
      setMessage(result.message)
      setStatus('success')
    } catch (error) {
      setMessage(error.message)
      setStatus('error')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout compact>
      <div className={`status-icon${status === 'error' ? ' status-icon--error' : ''}`}>
        {status === 'checking' || isSubmitting ? <LoaderCircle className="spin" size={25} /> : <CircleCheck size={27} />}
      </div>
      <div className="auth-heading">
        <span className="eyebrow eyebrow--green">EMAIL CONFIRMATION</span>
        <h2>{status === 'checking' ? 'Checking your link' : status === 'ready' ? 'Confirm your email' : status === 'success' ? 'You’re all set' : 'Link unavailable'}</h2>
        <p>{status === 'checking' ? 'This will only take a moment.' : status === 'ready' ? 'Your verification link is ready. Confirm below to finish setting up your account.' : status === 'success' ? 'Your email is confirmed. Sign in and get back to your search.' : 'This link may have expired or already been used. Request a fresh verification email.'}</p>
      </div>
      {status === 'error' && <FormMessage>{message}</FormMessage>}
      {status === 'success' && <FormMessage type="success">{message}</FormMessage>}
      {status === 'success' ? (
        <Link className="primary-button button-link" to="/signin">Continue to sign in <ArrowRight size={17} /></Link>
      ) : status === 'ready' ? (
        <button className="primary-button button-link" type="button" onClick={confirmVerification} disabled={isSubmitting}>
          {isSubmitting ? 'Confirming…' : 'Confirm email'} <ArrowRight size={17} />
        </button>
      ) : status === 'error' ? (
        <Link className="secondary-button button-link" to="/check-email">Send a fresh link</Link>
      ) : null}
    </AuthLayout>
  )
}
