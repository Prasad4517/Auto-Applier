import { authApi } from './auth-api'

export const mailboxApi = {
  async status() {
    const response = await authApi.authenticatedRequest('/api/email/google/status')
    return response.data
  },
  async startGoogleConnection() {
    const response = await authApi.authenticatedRequest('/api/email/google/connect', { method: 'POST' })
    return response.data
  },
  async disconnectGoogle() {
    const response = await authApi.authenticatedRequest('/api/email/google/connection', { method: 'DELETE' })
    return response.data
  },
  async enableAutomaticSendConsent(policyVersion, resumeId) {
    const response = await authApi.authenticatedRequest('/api/email/automatic-send-consent', {
      method: 'POST',
      body: { policyVersion, resumeId },
    })
    return response.data
  },
  async updateAutomaticSendConsent(action) {
    const response = await authApi.authenticatedRequest('/api/email/automatic-send-consent', {
      method: 'PATCH',
      body: { action },
    })
    return response.data
  },
}
