import { useCallback, useEffect, useMemo, useState } from 'react'
import { authApi } from '../api/auth-api'
import { AuthContext } from './auth-context'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    authApi.refreshSession()
      .then((session) => {
        if (mounted) setUser(session.user)
      })
      .catch(() => {
        if (mounted) setUser(null)
      })
      .finally(() => {
        if (mounted) setIsLoading(false)
      })
    return () => { mounted = false }
  }, [])

  const signIn = useCallback(async (credentials) => {
    const session = await authApi.signin(credentials)
    setUser(session.user)
    return session.user
  }, [])

  const signOut = useCallback(async () => {
    await authApi.signout()
    setUser(null)
  }, [])

  const value = useMemo(() => ({ user, isLoading, signIn, signOut }), [user, isLoading, signIn, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
