import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { resumeApi } from '../api/resume-api'
import { useAuth } from '../auth/useAuth'
import ResumeProfileForm from '../components/ResumeProfileForm'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { cleanProfileForSave, emptyProfile, withProfileItemKeys } from '../utils/resume-profile'
import useUnsavedChangesWarning from '../hooks/useUnsavedChangesWarning'

export default function ProfilePage() {
  const { user, signOut } = useAuth()
  const [profile, setProfile] = useState(emptyProfile())
  const [profileExists, setProfileExists] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loadVersion, setLoadVersion] = useState(0)
  const [savedSnapshot, setSavedSnapshot] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [signOutError, setSignOutError] = useState('')

  useEffect(() => {
    let active = true
    resumeApi.getProfile()
      .then((result) => {
        if (!active) return
        const nextProfile = withProfileItemKeys({ ...emptyProfile(), ...result.profile })
        setProfile(nextProfile)
        setSavedSnapshot(JSON.stringify(cleanProfileForSave(nextProfile)))
        setProfileExists(result.exists)
        setLoaded(true)
      })
      .catch((requestError) => { if (active) { setError(requestError.message); setLoaded(false) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [loadVersion])

  const currentSnapshot = JSON.stringify(cleanProfileForSave(profile))
  const hasUnsavedChanges = loaded && currentSnapshot !== savedSnapshot

  useUnsavedChangesWarning(hasUnsavedChanges, 'You have unsaved profile changes. Leave this page and discard them?')

  async function handleSubmit(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const submitted = cleanProfileForSave(profile)
      const result = await resumeApi.updateProfile(submitted)
      const nextProfile = withProfileItemKeys({ ...emptyProfile(), ...(result.profile || submitted) })
      setProfile(nextProfile)
      setSavedSnapshot(JSON.stringify(cleanProfileForSave(nextProfile)))
      setProfileExists(true)
      setSuccess('Your profile is saved.')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  function handleProfileChange(nextProfile) {
    setProfile(nextProfile)
    setError('')
    setSuccess('')
  }

  async function handleSignOut() {
    if (hasUnsavedChanges && !window.confirm('You have unsaved profile changes. Sign out and discard them?')) return
    try {
      await signOut()
    } catch (requestError) {
      setSignOutError(requestError.message)
    }
  }

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/profile" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content" tabIndex="-1">
        <div className="workspace-title-row"><div><span className="eyebrow eyebrow--green">CANDIDATE PROFILE</span><h1>Your profile</h1><p>Update the confirmed details that job matching can use.</p></div><Link className="secondary-button" to="/resume">Manage resumes</Link></div>
        <WorkspaceSectionTabs label="Profile area" active="/profile" items={[{ to: '/resume', label: 'Resume review' }, { to: '/profile', label: 'Candidate profile' }]} />
        {loading ? <div className="processing-card"><span className="loading-mark" /><div><strong>Loading your profile</strong></div></div> : !loaded ? (
          <div className="profile-page-card"><div className="inline-message inline-message--error" role="alert">{error || 'The profile could not be loaded.'}</div><button className="secondary-button" type="button" onClick={() => { setLoading(true); setError(''); setLoadVersion((current) => current + 1) }}>Try again</button></div>
        ) : (
          <section className="profile-page-card">
            <div className="profile-state-note">{profileExists ? 'This is the profile currently used for job matching.' : 'No confirmed profile yet. Add details here or start with a resume.'}</div>
            <ResumeProfileForm profile={profile} onChange={handleProfileChange} onSubmit={handleSubmit} submitting={saving} submitLabel="Save changes" error={error} success={success} readOnlyExperience stickyActions hasUnsavedChanges={hasUnsavedChanges} />
          </section>
        )}
      </div>
    </main>
  )
}
