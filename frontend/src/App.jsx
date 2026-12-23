import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './auth/useAuth'
import DashboardPage from './pages/DashboardPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import SignInPage from './pages/SignInPage'
import SignUpPage from './pages/SignUpPage'
import VerifyEmailPage from './pages/VerifyEmailPage'
import CheckEmailPage from './pages/CheckEmailPage'
import ResumePage from './pages/ResumePage'
import ProfilePage from './pages/ProfilePage'
import JobsPage from './pages/JobsPage'
import WalkinDrivesPage from './pages/WalkinDrivesPage'
import ApplicationsPage from './pages/ApplicationsPage'
import NotificationsPage from './pages/NotificationsPage'
import SettingsPage from './pages/SettingsPage'
import DiscoveryDashboardPage from './pages/DiscoveryDashboardPage'

function LoadingScreen() {
  return <main className="loading-screen"><span className="loading-mark" aria-hidden="true" /><p>Opening your workspace…</p></main>
}

function ProtectedRoute({ children }) {
  const { user, isLoading } = useAuth()
  const location = useLocation()
  if (isLoading) return <LoadingScreen />
  if (!user) return <Navigate to="/signin" replace state={{ from: location }} />
  return children
}

function HomeRedirect() {
  const { user, isLoading } = useAuth()
  if (isLoading) return <LoadingScreen />
  return <Navigate to={user ? '/dashboard' : '/signin'} replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/signin" element={<SignInPage />} />
      <Route path="/signup" element={<SignUpPage />} />
      <Route path="/check-email" element={<CheckEmailPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
      <Route path="/resume" element={<ProtectedRoute><ResumePage /></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
      <Route path="/jobs" element={<ProtectedRoute><JobsPage /></ProtectedRoute>} />
      <Route path="/walk-in-drives" element={<ProtectedRoute><WalkinDrivesPage /></ProtectedRoute>} />
      <Route path="/applications" element={<ProtectedRoute><ApplicationsPage /></ProtectedRoute>} />
      <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
      <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
      <Route path="/admin/discovery" element={<ProtectedRoute><DiscoveryDashboardPage /></ProtectedRoute>} />
      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  )
}
