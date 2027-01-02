// 127.0.0.1 and not localhost: Windows tries IPv6 first for localhost and loses time
// npm run share: the API is on the same address as the web app (see vite.config.js)
export const BASE_URL = import.meta.env.MODE === 'share'
  ? '/api/v1'
  : import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000/api/v1'

// A free online server sleeps when nobody uses it, and needs about a minute to start
export const IS_ONLINE = BASE_URL.startsWith('https://')
