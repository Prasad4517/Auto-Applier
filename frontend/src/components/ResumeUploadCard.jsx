import { useRef, useState } from 'react'
import { LoaderCircle, UploadCloud } from 'lucide-react'
import { resumeApi } from '../api/resume-api'
import { ALLOWED_RESUME_EXTENSIONS, MAX_RESUME_UPLOAD_BYTES, RESUME_MAX_UPLOAD_LABEL, RESUME_PROCESSING_CONSENT_COPY, RESUME_PROCESSING_CONSENT_MESSAGE, RESUME_TOO_LARGE_MESSAGE, RESUME_UPLOAD_ACCEPT } from '../constants/resume-constants'

function extensionOf(name) {
  return name.split('.').pop()?.toLowerCase() || ''
}

export default function ResumeUploadCard({ onUploaded, onUploadStart, onUploadingChange, onError, disabled = false, compact = false, variant = 'default', title = 'Upload a resume to fill your profile' }) {
  const inputRef = useRef(null)
  const uploadLockRef = useRef(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [processingConsent, setProcessingConsent] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploading, setUploading] = useState(false)

  async function handleUpload(event) {
    event.preventDefault()
    if (uploadLockRef.current || uploading || disabled) return
    if (!selectedFile) {
      onError?.('Choose a resume file first.')
      return
    }
    if (!processingConsent) {
      onError?.(RESUME_PROCESSING_CONSENT_MESSAGE)
      return
    }
    if (!ALLOWED_RESUME_EXTENSIONS.has(extensionOf(selectedFile.name))) {
      onError?.('Choose a PDF, DOCX, or RTF file.')
      return
    }
    if (selectedFile.size > MAX_RESUME_UPLOAD_BYTES) {
      onError?.(RESUME_TOO_LARGE_MESSAGE)
      return
    }
    if (onUploadStart?.() === false) return

    uploadLockRef.current = true
    setUploading(true)
    onUploadingChange?.(true)
    onError?.('')
    setUploadProgress(0)
    try {
      const resume = await resumeApi.upload(selectedFile, setUploadProgress)
      setSelectedFile(null)
      setProcessingConsent(false)
      if (inputRef.current) inputRef.current.value = ''
      await onUploaded?.(resume)
    } catch (error) {
      onError?.(error.message || 'Could not upload this resume.')
    } finally {
      uploadLockRef.current = false
      setUploading(false)
      onUploadingChange?.(false)
    }
  }

  return (
    <section className={`resume-upload-card${compact ? ' resume-upload-card--compact' : ''}${variant === 'hero' ? ' resume-upload-card--hero' : ''}`} aria-labelledby="resume-upload-title">
      <div className="resume-upload-heading">
        <div className="resume-upload-icon"><UploadCloud size={20} /></div>
        <div><h2 id="resume-upload-title">{title}</h2><p>PDF, DOCX or RTF · Maximum {RESUME_MAX_UPLOAD_LABEL}</p></div>
      </div>
      <label className="resume-processing-consent">
        <input type="checkbox" checked={processingConsent} disabled={uploading || disabled} onChange={(event) => { setProcessingConsent(event.target.checked); onError?.('') }} />
        <span>{RESUME_PROCESSING_CONSENT_COPY}</span>
      </label>
      <form className="resume-upload-form" onSubmit={handleUpload}>
        <label className="file-picker">
          <input ref={inputRef} type="file" disabled={uploading || disabled} accept={RESUME_UPLOAD_ACCEPT} onChange={(event) => { setSelectedFile(event.target.files?.[0] || null); setProcessingConsent(false); onError?.('') }} />
          <span>{selectedFile ? selectedFile.name : 'Choose a file'}</span>
          <small>{selectedFile ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB` : 'Your original file stays private'}</small>
        </label>
        <button className="primary-button" type="submit" disabled={uploading || disabled || !selectedFile || !processingConsent}>
          {uploading ? <><LoaderCircle size={15} className="spin" /> Uploading {uploadProgress}%</> : 'Upload resume'}
        </button>
      </form>
      {uploading && <div className="upload-progress" role="progressbar" aria-label="Resume upload progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={uploadProgress}><span style={{ width: `${uploadProgress}%` }} /></div>}
      <p className="resume-upload-next-step">After extraction, review and edit the details before saving them to your profile.</p>
    </section>
  )
}
