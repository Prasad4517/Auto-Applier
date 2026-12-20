const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '')

let accessToken = null
let refreshPromise = null

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

async function request(path, { method = 'GET', body, authenticated = false } = {}) {
  const headers = { Accept: 'application/json' }
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !isFormData) headers['Content-Type'] = 'application/json'
  if (authenticated && accessToken) headers.Authorization = `Bearer ${accessToken}`

  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      credentials: 'include',
      referrerPolicy: 'no-referrer',
      body: body === undefined ? undefined : (isFormData ? body : JSON.stringify(body)),
    })
  } catch {
    throw new ApiError('Could not connect to Auto-Applier. Check that the API is running.', 0, 'NETWORK_ERROR')
  }

  if (response.status === 204) return null
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new ApiError(
      payload.error?.message || 'Something went wrong. Please try again.',
      response.status,
      payload.error?.code || 'REQUEST_FAILED',
      payload.error?.details,
    )
  }
  return payload
}

function decodeResponse(responseText, status) {
  const payload = (() => {
    try { return responseText ? JSON.parse(responseText) : {} } catch { return {} }
  })()
  if (status < 200 || status >= 300) {
    throw new ApiError(
      payload.error?.message || 'Something went wrong. Please try again.',
      status,
      payload.error?.code || 'REQUEST_FAILED',
      payload.error?.details,
    )
  }
  return payload
}

function uploadRequest(path, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_BASE_URL}${path}`)
    xhr.withCredentials = true
    xhr.setRequestHeader('Accept', 'application/json')
    if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`)
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100))
    })
    xhr.addEventListener('load', () => {
      try { resolve(decodeResponse(xhr.responseText, xhr.status)) } catch (error) { reject(error) }
    })
    xhr.addEventListener('error', () => reject(new ApiError('Could not connect to Auto-Applier. Check that the API is running.', 0, 'NETWORK_ERROR')))
    xhr.addEventListener('abort', () => reject(new ApiError('The resume upload was cancelled.', 0, 'UPLOAD_CANCELLED')))
    xhr.send(formData)
  })
}

function saveSession(data) {
  accessToken = data.accessToken
  return data
}

function clearSession() {
  accessToken = null
}

function refreshSession() {
  if (!refreshPromise) {
    const performRefresh = () => request('/api/auth/refresh', { method: 'POST' })
      .then(saveSession)
      .catch((error) => {
        clearSession()
        throw error
      })
    const coordinatedRefresh = typeof navigator !== 'undefined' && navigator.locks?.request
      ? navigator.locks.request('auto-applier-auth-refresh', { mode: 'exclusive' }, performRefresh)
      : performRefresh()
    refreshPromise = coordinatedRefresh
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

async function authenticatedRequest(path, options = {}) {
  try {
    return await request(path, { ...options, authenticated: true })
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error
    await refreshSession()
    return request(path, { ...options, authenticated: true })
  }
}

async function downloadRequest(path) {
  const headers = { Accept: '*/*' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers,
    credentials: 'include',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new ApiError(
      payload.error?.message || 'The file could not be downloaded.',
      response.status,
      payload.error?.code || 'DOWNLOAD_FAILED',
      payload.error?.details,
    )
  }
  return response.blob()
}

export const authApi = {
  signup: (data) => request('/api/auth/signup', { method: 'POST', body: data }),
  signin: (data) => request('/api/auth/signin', { method: 'POST', body: data }).then(saveSession),
  checkVerification: (token) => request(`/api/auth/verify-email?token=${encodeURIComponent(token)}`),
  verifyEmail: (token) => request('/api/auth/verify-email', { method: 'POST', body: { token } }),
  resendVerification: (email) => request('/api/auth/resend-verification', { method: 'POST', body: { email } }),
  forgotPassword: (email) => request('/api/auth/forgot-password', { method: 'POST', body: { email } }),
  resetPassword: (token, password) => request('/api/auth/reset-password', { method: 'POST', body: { token, password } }),
  refreshSession,
  authenticatedRequest,
  async authenticatedUpload(path, formData, onProgress) {
    try {
      return await uploadRequest(path, formData, onProgress)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error
      await refreshSession()
      return uploadRequest(path, formData, onProgress)
    }
  },
  async authenticatedDownload(path) {
    try {
      return await downloadRequest(path)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error
      await refreshSession()
      return downloadRequest(path)
    }
  },
  async signout() {
    await request('/api/auth/logout', { method: 'POST' })
    clearSession()
  },
}
