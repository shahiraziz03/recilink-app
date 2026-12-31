import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import ConfirmDialog from './ConfirmDialog'
import { photoUrl, PHOTO } from '../utils/photo'

const navItems = [
  {
    to: '/',
    label: 'Discover',
    icon: (
      <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 9.75L12 3l9 6.75V21a.75.75 0 01-.75.75H15.75a.75.75 0 01-.75-.75v-4.5a.75.75 0 00-.75-.75h-4.5a.75.75 0 00-.75.75V21a.75.75 0 01-.75.75H3.75A.75.75 0 013 21V9.75z" />
      </svg>
    ),
  },
  {
    to: '/community',
    label: 'Feed',
    icon: (
      <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z" />
      </svg>
    ),
  },
  {
    to: '/post',
    label: 'Post',
    icon: (
      <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v6m3-3H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    to: '/recommendations',
    label: 'Recommendations',
    icon: (
      <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
      </svg>
    ),
  },
  {
    to: '/grocery',
    label: 'Grocery',
    icon: (
      <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 00-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 00-16.536-1.84M7.5 14.25L5.106 5.272M6 20.25a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm12.75 0a.75.75 0 11-1.5 0 .75.75 0 011.5 0z" />
      </svg>
    ),
  },
]

export default function Sidebar() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, logoutUser } = useAuth()
  const [confirmLogout, setConfirmLogout] = useState(false)

  // Hide sidebar on auth pages
  if (['/login', '/register'].includes(location.pathname)) return null

  const handleLogout = () => {
    setConfirmLogout(false)
    logoutUser()
    navigate('/login')
  }

  return (
    <>
    <aside className="fixed left-0 top-0 h-screen w-[72px] lg:w-56 bg-white border-r border-[#f7ddd5] flex flex-col z-40 shadow-sm transition-all duration-200">
      {/* Logo */}
      <div className="px-3 lg:px-5 py-4 lg:py-6 border-b border-[#f7ddd5] flex items-center justify-center lg:justify-start">
        <Link to="/" className="flex items-center gap-2 justify-center lg:justify-start">
          <div className="w-8 h-8 rounded-lg bg-[#FF6B35] flex items-center justify-center text-white font-bold text-sm shadow-sm flex-shrink-0">
            R
          </div>
          <div className="hidden lg:block min-w-0">
            <div className="font-bold text-base text-[#261814] truncate" style={{ fontFamily: 'Plus Jakarta Sans' }}>
              ReciLink
            </div>
            <div className="text-[9px] text-[#8d7168] tracking-widest font-medium uppercase truncate">
              Discover. Cook. Share.
            </div>
          </div>
        </Link>
      </div>

      {/* Nav links */}
      <nav className="flex-1 px-2 lg:px-3 py-3 lg:py-4 space-y-1 overflow-y-auto overflow-x-hidden">
        {navItems.map((item) => {
          const isActive = location.pathname === item.to
          return (
            <Link
              key={item.to}
              to={item.to}
              title={item.label}
              className={`sidebar-link justify-center lg:justify-start px-2 lg:px-4 ${isActive ? 'active' : ''}`}
            >
              <span className="flex-shrink-0">{item.icon}</span>
              <span className="hidden lg:inline truncate">{item.label}</span>
            </Link>
          )
        })}
      </nav>

      {/* User section at bottom */}
      <div className="px-2 lg:px-3 py-3 lg:py-4 border-t border-[#f7ddd5]">
        {user ? (
          <div className="space-y-2">
            <Link
              to="/profile"
              title={user.username}
              className="flex items-center gap-3 px-2 lg:px-4 py-2 hover:bg-[#fff1ed] rounded-xl cursor-pointer transition-colors w-full justify-center lg:justify-start"
            >
              {user.avatar_url ? (
                <img
                  src={photoUrl(user.avatar_url, PHOTO.small)}
                  alt=""
                  className="w-8 h-8 rounded-full object-cover flex-shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#FF6B35]/20 flex items-center justify-center text-[#FF6B35] font-bold text-sm flex-shrink-0">
                  {user.username?.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 hidden lg:block">
                <p className="text-sm font-semibold text-[#261814] truncate">{user.username}</p>
                <p className="text-xs text-[#8d7168] truncate">{user.email}</p>
              </div>
            </Link>
            <Link
              to="/settings"
              title="Settings"
              className={`sidebar-link w-full justify-center lg:justify-start px-2 lg:px-4 ${location.pathname.startsWith('/settings') ? 'active' : ''}`}
            >
              <span className="flex-shrink-0">
                <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </span>
              <span className="hidden lg:inline truncate">Settings</span>
            </Link>
            <button
              onClick={() => setConfirmLogout(true)}
              title="Log Out"
              className="sidebar-link w-full text-left justify-center lg:justify-start px-2 lg:px-4"
            >
              <span className="flex-shrink-0">
                <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
                </svg>
              </span>
              <span className="hidden lg:inline truncate">Log Out</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2 px-1">
            <Link to="/login" title="Log In" aria-label="Log In" className="btn-outline w-full py-2 px-1 text-xs flex justify-center items-center">
              <span className="hidden lg:inline">Log In</span>
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} className="lg:hidden flex-shrink-0">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l3 3m0 0l-3 3m3-3H2.25" />
              </svg>
            </Link>
            <Link to="/register" title="Sign Up" aria-label="Sign Up" className="btn-primary w-full py-2 px-1 text-xs flex justify-center items-center">
              <span className="hidden lg:inline">Sign Up</span>
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} className="lg:hidden flex-shrink-0">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7.5v6m3-3h-6m-1.5-3.75a3 3 0 11-6 0 3 3 0 016 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.375 21c-2.331 0-4.512-.645-6.374-1.766z" />
              </svg>
            </Link>
          </div>
        )}
      </div>
    </aside>
    <ConfirmDialog
      open={confirmLogout}
      title="Log out?"
      message="You will need to log in again to see your feed and saved recipes."
      confirmLabel="Log Out"
      onConfirm={handleLogout}
      onCancel={() => setConfirmLogout(false)}
    />
    </>
  )
}
