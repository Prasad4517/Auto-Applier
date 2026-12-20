import { authApi } from './auth-api'

function queryString(query = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

export const discoveryApi = {
  async jobs(query) {
    const response = await authApi.authenticatedRequest(`/api/jobs/matches${queryString(query)}`)
    return response.data
  },
  async job(jobId) {
    const response = await authApi.authenticatedRequest(`/api/jobs/${encodeURIComponent(jobId)}`)
    return response.data
  },
  async walkinDrives(query) {
    const response = await authApi.authenticatedRequest(`/api/walkin-drives/matches${queryString(query)}`)
    return response.data
  },
  async walkinDrive(driveId) {
    const response = await authApi.authenticatedRequest(`/api/walkin-drives/${encodeURIComponent(driveId)}`)
    return response.data
  },
  async discoveryStatus() {
    const response = await authApi.authenticatedRequest('/api/discovery/status')
    return response.data
  },
  async startDiscovery() {
    const response = await authApi.authenticatedRequest('/api/discovery/run', { method: 'POST' })
    return response.data
  },
  async createApplicationDraft(jobId) {
    const response = await authApi.authenticatedRequest(`/api/applications/jobs/${encodeURIComponent(jobId)}/draft`, { method: 'POST' })
    return response.data
  },
  async applications() {
    const response = await authApi.authenticatedRequest('/api/applications')
    return response.data
  },
  async markApplicationSent(applicationId) {
    const response = await authApi.authenticatedRequest(`/api/applications/${encodeURIComponent(applicationId)}/mark-sent`, { method: 'POST' })
    return response.data
  },
  async notifications() {
    const response = await authApi.authenticatedRequest('/api/notifications')
    return response.data
  },
  async markNotificationRead(notificationId) {
    const response = await authApi.authenticatedRequest(`/api/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'PATCH' })
    return response.data
  },
  async notificationPreferences() {
    const response = await authApi.authenticatedRequest('/api/notification-preferences')
    return response.data
  },
  async updateNotificationPreferences(preferences) {
    const response = await authApi.authenticatedRequest('/api/notification-preferences', { method: 'PUT', body: preferences })
    return response.data
  },
}
