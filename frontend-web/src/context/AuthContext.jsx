import { createContext, useContext, useState, useEffect } from 'react'
import { getMyProfile } from '../api/recipes'

const AuthContext = createContext(null)

// Damaged data in the browser: log out instead of crashing on every visit
function readSavedUser() {
  try {
    const user = JSON.parse(localStorage.getItem('recilink_user'))
    if (user && typeof user.username !== 'string') throw new Error('Not a user')
    return user
  } catch {
    localStorage.removeItem('recilink_user')
    localStorage.removeItem('recilink_token')
    return null
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readSavedUser)

  const [token, setToken] = useState(() => localStorage.getItem('recilink_token') || null)

  const loginUser = (userData, accessToken) => {
    setUser(userData)
    setToken(accessToken)
    localStorage.setItem('recilink_user', JSON.stringify(userData))
    localStorage.setItem('recilink_token', accessToken)
  }

  const updateUser = (userData) => {
    setUser((prev) => {
      const updated = typeof userData === 'function' ? userData(prev) : { ...(prev || {}), ...userData }
      localStorage.setItem('recilink_user', JSON.stringify(updated))
      return updated
    })
  }

  const logoutUser = () => {
    setUser(null)
    setToken(null)
    localStorage.removeItem('recilink_user')
    localStorage.removeItem('recilink_token')
  }

  useEffect(() => {
    const handleLogout = () => {
      logoutUser()
    }
    window.addEventListener('recilink-logout', handleLogout)
    return () => window.removeEventListener('recilink-logout', handleLogout)
  }, [])

  // Log in does not send the photo, and it can change on the phone: get it once
  // per login or page load, so the sidebar shows it on every page
  useEffect(() => {
    if (!token) return
    let current = true
    getMyProfile()
      .then((res) => {
        if (!current) return
        setUser((prev) => {
          if (!prev) return prev
          const updated = { ...prev, avatar_url: res.data.avatar_url || null }
          localStorage.setItem('recilink_user', JSON.stringify(updated))
          return updated
        })
      })
      .catch(() => {}) // the letters show instead
    return () => { current = false }
  }, [token])

  return (
    <AuthContext.Provider value={{ user, token, loginUser, logoutUser, updateUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
