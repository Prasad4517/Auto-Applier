import { FileText, LoaderCircle, RefreshCw, Sparkles, Trash2, UploadCloud } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { resumeApi } from '../api/resume-api'
import { useAuth } from '../auth/useAuth'
import ResumeProfileForm from '../components/ResumeProfileForm'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { cleanProfileForSave, profileFromExtraction, withProfileItemKeys } from '../utils/resume-profile'
import useUnsavedChangesWarning from '../hooks/useUnsavedChangesWarning'

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const ALLOWED_EXTENSIONS = new Set(['pdf', 'docx', 'rtf'])
const IN_PROGRESS = new Set(['pending', 'processing'])
const REVIEW_TABS = ['parsed', 'original', 'issues']
const CONSENT_REQUIRED_MESSAGE = 'Agree to have Auto-Applier extract resume details before uploading.'

function extensionOf(name) {
  return name.split('.').pop()?.toLowerCase() || ''
}

function prettyStatus(status) {
  return ({ pending: 'Queued', processing: 'Processing', review_required: 'Ready to review', completed: 'Confirmed', failed: 'Needs attention' })[status] || 'Unknown'
}

function collectEvidence(node, path = '', result = []) {
  if (Array.isArray(node)) {
    node.forEach((item, index) => collectEvidence(item, `${path} ${index + 1}`, result))
  } else if (node && typeof node === 'object') {
    if (node.evidence && (node.value || node.name)) {
      result.push({ label: path || 'Extracted field', value: node.value || node.name, evidence: node.evidence, confidence: node.confidence, source: node.source })
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'evidence' || key === 'confidence' || key === 'source') continue
      const label = path ? `${path} · ${key.replaceAll('_', ' ')}` : key.replaceAll('_', ' ')
      if (value && typeof value === 'object') collectEvidence(value, label, result)
    }
  }
  return result
}

function statusIcon(status) {
  if (IN_PROGRESS.has(status)) return <LoaderCircle size={15} className="spin" />
  if (status === 'review_required') return <Sparkles size={15} />
  return <FileText size={15} />
}

export default function ResumePage() {
  const { user, signOut } = useAuth()
  const [resumes, setResumes] = useState([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [listLoadVersion, setListLoadVersion] = useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [selectedStatus, setSelectedStatus] = useState(null)
  const [extracted, setExtracted] = useState(null)
  const [reviewProfile, setReviewProfile] = useState(null)
  const [profileExists, setProfileExists] = useState(false)
  const [profileCheckComplete, setProfileCheckComplete] = useState(false)
  const [profileChecking, setProfileChecking] = useState(false)
  const [reviewSnapshot, setReviewSnapshot] = useState('')
  const [replaceConfirmed, setReplaceConfirmed] = useState(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [processingConsent, setProcessingConsent] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [reviewTab, setReviewTab] = useState('parsed')
  const [refreshKey, setRefreshKey] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const [pageError, setPageError] = useState('')
  const [formError, setFormError] = useState('')
  const [success, setSuccess] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [statusCheckError, setStatusCheckError] = useState('')
  const [loadedReviewId, setLoadedReviewId] = useState('')

  const selectedResume = useMemo(() => resumes.find((resume) => resume.id === selectedId), [resumes, selectedId])

  useEffect(() => {
    let active = true
    resumeApi.list()
      .then((items) => {
        if (!active) return
        const availableResumes = Array.isArray(items) ? items : []
        setResumes(availableResumes)
        if (availableResumes.length > 0) setSelectedId((current) => current || availableResumes[0].id)
      })
      .catch((error) => { if (active) setListError(error.message || 'Could not load your resumes.') })
      .finally(() => { if (active) setListLoading(false) })
    return () => { active = false }
  }, [listLoadVersion])

  useEffect(() => {
    if (!selectedId) return undefined
    let active = true
    let timer
    let consecutiveFailures = 0
    async function refreshStatus() {
      try {
        const status = await resumeApi.status(selectedId)
        if (!active) return
        consecutiveFailures = 0
        setStatusCheckError('')
        setSelectedStatus(status)
        setResumes((current) => current.map((resume) => resume.id === selectedId
          ? { ...resume, status: status.status, processingError: status.processingError }
          : resume))
        if (status.status === 'review_required' && loadedReviewId !== selectedId) {
          const result = await resumeApi.extractedData(selectedId)
          if (!active) return
          const nextReviewProfile = withProfileItemKeys(profileFromExtraction(result.extractedData))
          setExtracted(result.extractedData)
          setReviewProfile(nextReviewProfile)
          setReviewSnapshot(JSON.stringify(cleanProfileForSave(nextReviewProfile)))
          setLoadedReviewId(selectedId)
          try {
            const currentProfile = await resumeApi.getProfile()
            if (active) {
              setProfileExists(currentProfile.exists)
              setProfileCheckComplete(true)
            }
          } catch (error) {
            if (active) {
              setProfileCheckComplete(false)
              setFormError(`Could not check the existing profile: ${error.message}`)
            }
          }
        }
        if (IN_PROGRESS.has(status.status) && active) timer = setTimeout(refreshStatus, 2200)
      } catch (error) {
        if (active) {
          setStatusCheckError(error.message || 'Could not check resume processing status.')
          if (consecutiveFailures < 3) {
            consecutiveFailures += 1
            timer = setTimeout(refreshStatus, 5000 * consecutiveFailures)
          }
        }
      }
    }
    void refreshStatus()
    return () => { active = false; clearTimeout(timer) }
  }, [selectedId, refreshKey, loadedReviewId])

  async function handleUpload(event) {
    event.preventDefault()
    if (uploading || saving || retrying || deleting || downloadBusy) return
    const formElement = event.currentTarget
    setPageError('')
    setSuccess('')
    if (!selectedFile) {
      setPageError('Choose a resume file first.')
      return
    }
    if (!processingConsent) {
      setPageError(CONSENT_REQUIRED_MESSAGE)
      return
    }
    if (!ALLOWED_EXTENSIONS.has(extensionOf(selectedFile.name))) {
      setPageError('Choose a PDF, DOCX, or RTF file.')
      return
    }
    if (selectedFile.size > MAX_UPLOAD_BYTES) {
      setPageError('Resume files must be 10 MB or smaller.')
      return
    }
    if (reviewDirty && !window.confirm('This resume review has unsaved changes. Continue uploading and discard them?')) return
    setUploading(true)
    setUploadProgress(0)
    try {
      const resume = await resumeApi.upload(selectedFile, setUploadProgress)
      setResumes((current) => [resume, ...current])
      setSelectedStatus(null)
      setExtracted(null)
      setReviewProfile(null)
      setReviewSnapshot('')
      setLoadedReviewId('')
      setProfileCheckComplete(false)
      setReviewTab('parsed')
      setReplaceConfirmed(false)
      setSelectedId(resume.id)
      setSelectedFile(null)
      setProcessingConsent(false)
      setStatusCheckError('')
      formElement.reset()
      setSuccess('Your resume is stored securely and processing has started.')
    } catch (error) {
      setPageError(error.message)
    } finally {
      setUploading(false)
    }
  }

  async function handleRetry() {
    if (!selectedId || retrying || deleting || saving || uploading || downloadBusy) return
    setRetrying(true)
    setPageError('')
    try {
      const resumed = await resumeApi.retry(selectedId)
      setResumes((current) => current.map((item) => item.id === selectedId ? resumed : item))
      setSelectedStatus({ resumeId: selectedId, status: 'pending', processingError: null })
      setRefreshKey((current) => current + 1)
    } catch (error) {
      setPageError(error.message)
    } finally {
      setRetrying(false)
    }
  }

  async function handleDelete() {
    const confirmation = reviewDirty ? 'Delete this resume and discard its unconfirmed review changes?' : 'Delete this resume file and its extracted data?'
    if (!selectedId || deleting || retrying || saving || uploading || downloadBusy || !window.confirm(confirmation)) return
    setDeleting(true)
    setPageError('')
    try {
      await resumeApi.remove(selectedId)
      const remaining = resumes.filter((item) => item.id !== selectedId)
      setResumes(remaining)
      setExtracted(null)
      setReviewProfile(null)
      setReviewSnapshot('')
      setLoadedReviewId('')
      setProfileCheckComplete(false)
      setStatusCheckError('')
      setSelectedId(remaining[0]?.id || '')
      setSuccess('Resume deleted.')
    } catch (error) {
      setPageError(error.message)
    } finally {
      setDeleting(false)
    }
  }

  async function handleDownloadOriginal() {
    if (!selectedId || downloadBusy || uploading || saving || retrying || deleting) return
    setDownloadBusy(true)
    setPageError('')
    try {
      const blob = await resumeApi.download(selectedId)
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = selectedResume?.originalFilename || 'resume'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
    } catch (error) {
      setPageError(error.message || 'Could not download this resume.')
    } finally {
      setDownloadBusy(false)
    }
  }

  async function handleConfirm(event) {
    event.preventDefault()
    if (!reviewProfile || !selectedId || saving || uploading || retrying || deleting || downloadBusy) return
    if (!profileCheckComplete) {
      setFormError('Check your existing profile before confirming this resume review.')
      return
    }
    if (profileExists && !replaceConfirmed) {
      setFormError('Confirm the existing-profile replacement before saving this review.')
      return
    }
    setSaving(true)
    setFormError('')
    setSuccess('')
    try {
      await resumeApi.confirm(selectedId, cleanProfileForSave(reviewProfile), replaceConfirmed)
      setSelectedStatus({ resumeId: selectedId, status: 'completed', processingError: null })
      setResumes((current) => current.map((resume) => resume.id === selectedId ? { ...resume, status: 'completed', isPrimary: true } : { ...resume, isPrimary: false }))
      setProfileExists(true)
      setProfileCheckComplete(true)
      setSuccess('Your reviewed profile is saved and ready for matching.')
      setReviewProfile(null)
    } catch (error) {
      setFormError(error.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleCheckProfile() {
    if (!selectedId || profileChecking) return
    setProfileChecking(true)
    setFormError('')
    try {
      const currentProfile = await resumeApi.getProfile()
      setProfileExists(Boolean(currentProfile.exists))
      setProfileCheckComplete(true)
    } catch (error) {
      setProfileCheckComplete(false)
      setFormError(`Could not check the existing profile: ${error.message}`)
    } finally {
      setProfileChecking(false)
    }
  }

  function handleRetryStatusCheck() {
    if (!selectedId) return
    setStatusCheckError('')
    setRefreshKey((current) => current + 1)
  }

  function handleRetryResumeList() {
    setListError('')
    setListLoading(true)
    setListLoadVersion((current) => current + 1)
  }

  function handleReviewTabKeyDown(event) {
    const currentIndex = REVIEW_TABS.indexOf(reviewTab)
    let nextIndex
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % REVIEW_TABS.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + REVIEW_TABS.length) % REVIEW_TABS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = REVIEW_TABS.length - 1
    else return
    event.preventDefault()
    setReviewTab(REVIEW_TABS[nextIndex])
    event.currentTarget.querySelectorAll('[role="tab"]')[nextIndex]?.focus()
  }

  function handleReviewChange(nextProfile) {
    setReviewProfile(nextProfile)
    setFormError('')
    setSuccess('')
  }

  async function handleSignOut() {
    if (uploading || saving || retrying || deleting || downloadBusy) {
      setSignOutError('Wait for the current resume action to finish before signing out.')
      return
    }
    if (reviewDirty && !window.confirm('This resume review has unsaved changes. Sign out and discard them?')) return
    setSigningOut(true)
    setSignOutError('')
    try {
      await signOut()
    } catch (error) {
      setSignOutError(error.message)
    } finally {
      setSigningOut(false)
    }
  }

  function handleSelectResume(resumeId) {
    if (uploading || saving || retrying || deleting || downloadBusy) return
    if (reviewDirty && !window.confirm('This resume review has unsaved changes. Switch resumes and discard them?')) return
    setExtracted(null)
    setReviewProfile(null)
    setReviewSnapshot('')
    setLoadedReviewId('')
    setProfileCheckComplete(false)
    setReplaceConfirmed(false)
    setFormError('')
    setPageError('')
    setStatusCheckError('')
    setSuccess('')
    setReviewTab('parsed')
    setSelectedId(resumeId)
  }

  const activeStatus = selectedStatus?.resumeId === selectedId ? selectedStatus : null
  const status = activeStatus?.status || selectedResume?.status
  const reviewIsLoaded = loadedReviewId === selectedId && Boolean(extracted && reviewProfile)
  const reviewDirty = reviewIsLoaded && JSON.stringify(cleanProfileForSave(reviewProfile)) !== reviewSnapshot
  useUnsavedChangesWarning(reviewDirty, 'This resume review has unsaved changes. Leave this page and discard them?')
  const evidence = useMemo(() => collectEvidence(extracted), [extracted])
  const replacementActions = profileExists ? (
    <label className="replacement-confirm">
      <input type="checkbox" checked={replaceConfirmed} disabled={saving || uploading || retrying || deleting || downloadBusy} onChange={(event) => setReplaceConfirmed(event.target.checked)} />
      <span>I reviewed this information and understand that saving replaces the profile currently used for matching.</span>
    </label>
  ) : null

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/resume" user={user} signOut={handleSignOut} signOutError={signOutError} signingOut={signingOut} />
      <div id="workspace-content" className="workspace-content" tabIndex="-1">
        <div className="workspace-title-row">
          <div><span className="eyebrow eyebrow--green"><Sparkles size={14} /> RESUME SETUP</span><h1>Build your candidate profile</h1><p>Upload your resume, review what was found, and confirm the information used for job matching.</p></div>
        </div>
        <WorkspaceSectionTabs label="Profile area" active="/resume" items={[{ to: '/resume', label: 'Resume review' }, { to: '/profile', label: 'Candidate profile' }]} />

        {pageError && <div className="inline-message inline-message--error" role="alert">{pageError}</div>}
        {success && <div className="inline-message inline-message--success" role="status">{success}</div>}

        <section className={`resume-upload-card${resumes.length > 0 ? ' resume-upload-card--compact' : ''}`}>
          <div className="resume-upload-heading"><div className="resume-upload-icon"><UploadCloud size={22} /></div><div><h2>{resumes.length > 0 ? 'Add or replace a resume' : 'Upload a resume'}</h2><p>PDF, DOCX or RTF. Maximum 10 MB.</p></div></div>
          <label className="resume-processing-consent"><input type="checkbox" checked={processingConsent} disabled={uploading || saving || retrying || deleting || downloadBusy} onChange={(event) => { const checked = event.target.checked; setProcessingConsent(checked); if (checked) setPageError((current) => current === CONSENT_REQUIRED_MESSAGE ? '' : current) }} /><span>I agree to have Auto-Applier extract details from this resume on its backend. No external AI provider receives the document. Extracted details wait for my review before they are saved to my profile.</span></label>
          <form className="resume-upload-form" onSubmit={handleUpload}>
            <label className="file-picker"><input type="file" disabled={uploading || saving || retrying || deleting || downloadBusy} accept=".pdf,.docx,.rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,text/rtf" onChange={(event) => { setSelectedFile(event.target.files?.[0] || null); setProcessingConsent(false) }} /><span>{selectedFile ? selectedFile.name : 'Choose a file'}</span><small>{selectedFile ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB` : 'Your original file stays private'}</small></label>
            <button className="primary-button" type="submit" disabled={uploading || saving || retrying || deleting || downloadBusy || listLoading || Boolean(listError) || !selectedFile || !processingConsent}>{uploading ? `Uploading ${uploadProgress}%` : 'Upload resume'}</button>
          </form>
          {uploading && <div className="upload-progress" role="progressbar" aria-label="Resume upload progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={uploadProgress}><span style={{ width: `${uploadProgress}%` }} /></div>}
        </section>

        <section className="resume-workspace-grid" aria-label="Resume management">
          <aside className="resume-list-panel">
            <div className="resume-list-heading"><h2>Your resumes</h2><span aria-label={listLoading ? 'Loading resume count' : listError ? 'Resume count unavailable' : `${resumes.length} resumes`}>{listLoading ? '...' : listError ? '!' : resumes.length}</span></div>
            {listLoading ? <div className="resume-list-loading" role="status">Loading resumes...</div> : listError ? <div className="resume-list-error" role="alert"><p>{listError}</p><button className="secondary-button" type="button" onClick={handleRetryResumeList}>Try again</button></div> : resumes.length === 0 ? <p className="empty-collection">No resume uploaded yet.</p> : (
              <div className="resume-list">
                {resumes.map((resume) => (
                  <button className={`resume-list-item ${resume.id === selectedId ? 'is-selected' : ''}`} key={resume.id} type="button" onClick={() => handleSelectResume(resume.id)} disabled={uploading || saving || retrying || deleting || downloadBusy}>
                    <span className="resume-list-icon">{statusIcon(resume.status)}</span>
                    <span className="resume-list-copy"><strong>{resume.originalFilename}</strong><small>{prettyStatus(resume.status)}</small></span>
                    {resume.isPrimary && <span className="primary-tag">Primary</span>}
                  </button>
                ))}
              </div>
            )}
          </aside>

          <div className="resume-detail-panel">
            {listLoading ? (
              <div className="resume-empty-state" role="status"><LoaderCircle size={24} className="spin" /><h2>Loading your resume details</h2><p>Your saved files and processing states are being checked.</p></div>
            ) : listError ? (
              <div className="resume-empty-state resume-empty-state--error"><FileText size={24} /><h2>Resume details are unavailable</h2><p>Retry loading your resume list to continue.</p><button className="secondary-button" type="button" onClick={handleRetryResumeList}>Retry</button></div>
            ) : !selectedResume ? (
              <div className="resume-empty-state"><FileText size={28} /><h2>Your resume details will appear here</h2><p>Upload a file to start extracting your profile.</p></div>
            ) : (
              <>
                <div className="resume-detail-heading"><div><span className="eyebrow">SELECTED RESUME</span><h2>{selectedResume.originalFilename}</h2><span className={`status-pill status-pill--${status || 'pending'}`}>{statusIcon(status)} {prettyStatus(status)}</span></div><div className="resume-detail-actions"><button className="secondary-button" type="button" onClick={handleDownloadOriginal} disabled={downloadBusy || uploading || saving || retrying || deleting}>{downloadBusy ? <LoaderCircle size={15} className="spin" /> : <FileText size={15} />} Original file</button><button className="icon-action-button" type="button" onClick={handleDelete} disabled={deleting || downloadBusy || retrying || saving || uploading} aria-label="Delete resume">{deleting ? <LoaderCircle size={17} className="spin" /> : <Trash2 size={17} />}</button></div></div>
                {statusCheckError && <div className="inline-message inline-message--error" role="alert"><span>Resume status check failed: {statusCheckError}</span><button className="inline-retry" type="button" onClick={handleRetryStatusCheck}>Retry check</button></div>}
                {IN_PROGRESS.has(status) && <div className="processing-card"><LoaderCircle size={22} className="spin" /><div><strong>{status === 'pending' ? 'Waiting for the parser' : 'Reading your resume'}</strong><p>Text extraction, OCR when needed, and profile analysis run in the background. This page checks for updates automatically.</p></div></div>}
                {status === 'failed' && <div className="processing-card processing-card--error"><div><strong>Processing needs attention</strong><p>{activeStatus?.processingError || selectedResume.processingError || 'Resume processing failed.'}</p></div>{activeStatus?.malwareScanStatus !== 'infected' && <button className="secondary-button" type="button" onClick={handleRetry} disabled={retrying || uploading || saving || deleting || downloadBusy}>{retrying ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} Retry processing</button>}</div>}
                {status === 'completed' && <div className="processing-card processing-card--success"><div><strong>Profile confirmed</strong><p>Your confirmed profile is available to the job-matching service. Upload another version to review changes.</p></div><Link className="secondary-button" to="/profile">Edit profile</Link></div>}
                {status === 'review_required' && !reviewIsLoaded && <div className="processing-card"><LoaderCircle size={20} className="spin" /><div><strong>Loading extracted information</strong><p>Your data is ready. The review form is opening.</p></div></div>}
                {status === 'review_required' && reviewIsLoaded && (
                  <div className="resume-review-area">
                    <div className="review-tabs" role="tablist" aria-label="Resume review sections" onKeyDown={handleReviewTabKeyDown}>
                      <button id="resume-parsed-tab" role="tab" tabIndex={reviewTab === 'parsed' ? 0 : -1} aria-selected={reviewTab === 'parsed'} aria-controls="resume-parsed-panel" className={reviewTab === 'parsed' ? 'is-active' : ''} type="button" onClick={() => setReviewTab('parsed')}>Parsed data</button>
                      <button id="resume-original-tab" role="tab" tabIndex={reviewTab === 'original' ? 0 : -1} aria-selected={reviewTab === 'original'} aria-controls="resume-original-panel" className={reviewTab === 'original' ? 'is-active' : ''} type="button" onClick={() => setReviewTab('original')}>Original</button>
                      <button id="resume-issues-tab" role="tab" tabIndex={reviewTab === 'issues' ? 0 : -1} aria-selected={reviewTab === 'issues'} aria-controls="resume-issues-panel" className={reviewTab === 'issues' ? 'is-active' : ''} type="button" onClick={() => setReviewTab('issues')}>Issues</button>
                    </div>
                    <section id="resume-parsed-panel" role="tabpanel" aria-labelledby="resume-parsed-tab" hidden={reviewTab !== 'parsed'}>
                    <div className="review-intro"><h3>Review the extracted information</h3><p>Check every field before saving. Blank fields stay unknown; inferred roles are suggestions you can change.</p></div>
                    {extracted.warnings?.length > 0 && <div className="review-warnings"><strong>Items to check</strong><ul>{extracted.warnings.map((warning, index) => <li key={`warning-${index}`}>{warning}</li>)}</ul></div>}
                    <details className="evidence-details"><summary>View extraction evidence and confidence</summary><p>Confidence reflects the parser's matching rules, not a guarantee. Verify every field before saving.</p><div className="evidence-list">{evidence.map((item, index) => <article key={`evidence-${index}`}><strong>{item.label}: {String(item.value)}</strong><span>{item.evidence}</span><small>{item.source || 'unknown'} · {item.confidence === null || item.confidence === undefined ? 'confidence unavailable' : `${Math.round(item.confidence * 100)}% confidence`}</small></article>)}</div></details>
                    {!profileCheckComplete && <div className="review-profile-check"><p>We could not confirm whether an existing candidate profile will be replaced. Check the account profile before saving this review.</p><button className="secondary-button" type="button" onClick={handleCheckProfile} disabled={profileChecking || uploading || saving || retrying || deleting || downloadBusy}>{profileChecking ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} Check existing profile</button></div>}
                    <ResumeProfileForm profile={reviewProfile} onChange={handleReviewChange} onSubmit={handleConfirm} submitting={saving} disabled={uploading || retrying || deleting || downloadBusy} submitLabel="Confirm and save profile" error={formError} success="" extraActions={replacementActions} />
                    </section>
                    <section id="resume-original-panel" role="tabpanel" aria-labelledby="resume-original-tab" className="resume-original-panel" hidden={reviewTab !== 'original'}>
                      <div className="review-intro"><h3>Original resume file</h3><p>Open the source document to compare it with the parsed profile. Your file is downloaded through your authenticated account session.</p></div>
                      <div className="resume-original-file"><span className="resume-upload-icon"><FileText size={19} /></span><span><strong>{selectedResume.originalFilename}</strong><small>Uploaded original file</small></span><button className="secondary-button" type="button" onClick={handleDownloadOriginal} disabled={downloadBusy || uploading || saving || retrying || deleting}>{downloadBusy ? <LoaderCircle size={15} className="spin" /> : <FileText size={15} />} Download original</button></div>
                    </section>
                    <section id="resume-issues-panel" role="tabpanel" aria-labelledby="resume-issues-tab" className="resume-evidence-panel" hidden={reviewTab !== 'issues'}>
                      <div className="review-intro"><h3>What the parser found</h3><p>Evidence quotes come from your resume text. Confidence is an estimate and does not replace your review.</p></div>
                      {extracted.warnings?.length > 0 ? <div className="review-warnings"><strong>Items to check</strong><ul>{extracted.warnings.map((warning, index) => <li key={`issue-${index}`}>{warning}</li>)}</ul></div> : <p className="resume-no-issues">No extraction warnings were returned. Review every field before confirming.</p>}
                      {evidence.length > 0 ? <div className="evidence-list">{evidence.map((item, index) => <article key={`evidence-tab-${index}`}><strong>{item.label}: {String(item.value)}</strong><span>{item.evidence}</span><small>{item.source || 'unknown'} / {item.confidence === null || item.confidence === undefined ? 'confidence unavailable' : `${Math.round(item.confidence * 100)}% confidence`}</small></article>)}</div> : <p className="empty-collection">No field-level evidence was returned for this extraction.</p>}
                    </section>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
