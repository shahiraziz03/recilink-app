import axios from 'axios'
import { BASE_URL } from './config'
import { REQUEST_LIMIT_MS } from './errors'

const API = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_LIMIT_MS,
})

export const register = (data) => API.post('/auth/register', data)
export const login = (data) => API.post('/auth/login', data)

export default API
