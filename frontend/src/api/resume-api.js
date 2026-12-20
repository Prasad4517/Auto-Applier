import { authApi } from './auth-api'

export const resumeApi = {
  async upload(file, onProgress) {
    const body = new FormData()
    body.append('resumeProcessingConsent', 'true')
    body.append('resume', file)
    const response = await authApi.authenticatedUpload('/api/resumes/upload', body, onProgress)
    return response.data
  },
  async list() {
    const response = await authApi.authenticatedRequest('/api/resumes')
    return response.data
  },
  async status(resumeId) {
    const response = await authApi.authenticatedRequest(`/api/resumes/${encodeURIComponent(resumeId)}/status`)
    return response.data
  },
  async extractedData(resumeId) {
    const response = await authApi.authenticatedRequest(`/api/resumes/${encodeURIComponent(resumeId)}/extracted-data`)
    return response.data
  },
  async retry(resumeId) {
    const response = await authApi.authenticatedRequest(`/api/resumes/${encodeURIComponent(resumeId)}/retry`, { method: 'POST' })
    return response.data
  },
  async confirm(resumeId, profile, replaceExistingProfile = false) {
    const response = await authApi.authenticatedRequest(`/api/resumes/${encodeURIComponent(resumeId)}/confirm`, {
      method: 'PUT',
      body: { profile, replaceExistingProfile },
    })
    return response.data
  },
  async remove(resumeId) {
    return authApi.authenticatedRequest(`/api/resumes/${encodeURIComponent(resumeId)}`, { method: 'DELETE' })
  },
  async download(resumeId) {
    return authApi.authenticatedDownload(`/api/resumes/${encodeURIComponent(resumeId)}/file`)
  },
  async getProfile() {
    const response = await authApi.authenticatedRequest('/api/profile')
    return response.data
  },
  async updateProfile(profile) {
    const response = await authApi.authenticatedRequest('/api/profile', { method: 'PUT', body: profile })
    return response.data
  },
}
