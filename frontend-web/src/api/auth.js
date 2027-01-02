import axios from 'axios'
import { BASE_URL } from './config'
import { REQUEST_LIMIT_MS } from './errors'

const API = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_LIMIT_MS,
})

export const register = (data) => API.post('/auth/register', data)
export const login = (data) => API.post('/auth/login', data)

// Forgot password: a 6-digit code by email, then a new password with that code
export const forgotPassword = (email) => API.post('/auth/forgot-password', { email })
export const resetPassword = (data) => API.post('/auth/reset-password', data)

// Sign in with Google. password: only to connect an account that is already there
export const getGoogleClient = () => API.get('/auth/google')
export const googleLogin = (credential, password) => API.post('/auth/google', { credential, password })

export default API
