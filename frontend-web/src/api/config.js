// 127.0.0.1 and not localhost: Windows tries IPv6 first for localhost and loses time
export const BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000/api/v1'
