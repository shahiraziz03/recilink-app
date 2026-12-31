import { createContext, useContext, useState, useEffect } from 'react'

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

  return (
    <AuthContext.Provider value={{ user, token, loginUser, logoutUser, updateUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
