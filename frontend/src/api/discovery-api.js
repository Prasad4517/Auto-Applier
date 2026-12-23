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
  async importJob(input) {
    const response = await authApi.authenticatedRequest('/api/jobs/import', { method: 'POST', body: input })
    return response.data
  },
  async jobs(query) {
    const response = await authApi.authenticatedRequest(`/api/jobs/matches${queryString(query)}`)
    return response.data
  },
  async opportunitySummary() {
    const response = await authApi.authenticatedRequest('/api/jobs/summary')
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
  async discoveryDashboard(query = {}) {
    const response = await authApi.authenticatedRequest(`/api/discovery/dashboard${queryString(query)}`)
    return response.data
  },
  async discoveryRuns(query = {}) {
    const response = await authApi.authenticatedRequest(`/api/discovery/runs${queryString(query)}`)
    return response.data
  },
  async discoveryRun(runId) {
    const response = await authApi.authenticatedRequest(`/api/discovery/runs/${encodeURIComponent(runId)}`)
    return response.data
  },
  async discoveryProviderMetrics(query = {}) {
    const response = await authApi.authenticatedRequest(`/api/discovery/metrics/providers${queryString(query)}`)
    return response.data
  },
  async discoveryQueryMetrics(query = {}) {
    const response = await authApi.authenticatedRequest(`/api/discovery/metrics/queries${queryString(query)}`)
    return response.data
  },
  async discoveryCoverage(query = {}) {
    const response = await authApi.authenticatedRequest(`/api/discovery/metrics/coverage${queryString(query)}`)
    return response.data
  },
  async discoveryHealth() {
    const response = await authApi.authenticatedRequest('/api/discovery/metrics/health')
    return response.data
  },
  async discoverySources() {
    const response = await authApi.authenticatedRequest('/api/discovery/sources')
    return response.data
  },
  async createDiscoverySource(source) {
    const response = await authApi.authenticatedRequest('/api/discovery/sources', { method: 'POST', body: source })
    return response.data
  },
  async updateDiscoverySource(sourceId, source) {
    const response = await authApi.authenticatedRequest(`/api/discovery/sources/${encodeURIComponent(sourceId)}`, { method: 'PUT', body: source })
    return response.data
  },
  async validateDiscoverySource(sourceId) {
    const response = await authApi.authenticatedRequest(`/api/discovery/sources/${encodeURIComponent(sourceId)}/validate`, { method: 'POST' })
    return response.data
  },
  async duplicateCandidates() {
    const response = await authApi.authenticatedRequest('/api/discovery/duplicate-candidates')
    return response.data
  },
  async reviewDuplicateCandidate(candidateId, decision) {
    const response = await authApi.authenticatedRequest(`/api/discovery/duplicate-candidates/${encodeURIComponent(candidateId)}`, { method: 'PATCH', body: { decision } })
    return response.data
  },
  async startDiscovery() {
    const response = await authApi.authenticatedRequest('/api/discovery/run', { method: 'POST' })
    return response.data
  },
  async applications() {
    const response = await authApi.authenticatedRequest('/api/applications')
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
