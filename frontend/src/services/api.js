import axios from 'axios'

const baseURL = import.meta.env.VITE_API_URL || ''

const api = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('access')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export async function refreshAccessToken() {
  const refresh = localStorage.getItem('refresh')
  if (!refresh) {
    throw new Error('Session expired')
  }
  try {
    const { data } = await axios.post(baseURL + '/api/auth/token/refresh/', { refresh })
    localStorage.setItem('access', data.access)
    if (data.refresh) {
      localStorage.setItem('refresh', data.refresh)
    }
    return data.access
  } catch (e) {
    localStorage.removeItem('access')
    localStorage.removeItem('refresh')
    window.location.href = '/login'
    throw e
  }
}

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err.config
    if (err.response?.status === 401 && !original._retry) {
      original._retry = true
      if (localStorage.getItem('refresh')) {
        try {
          const access = await refreshAccessToken()
          original.headers.Authorization = `Bearer ${access}`
          return api(original)
        } catch (e) {
          return Promise.reject(e)
        }
      }
    }
    return Promise.reject(err)
  }
)

export default api
