import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { navItems } from '../utils/navItems'
import Avatar from './Avatar'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FF6B35]'

/** Phones: logo, settings and profile. It is part of the page, so it scrolls away. */
export function MobileTopBar() {
  const { pathname } = useLocation()
  const { user } = useAuth()

  return (
    <header className="md:hidden h-[var(--phone-top)] pl-4 pr-2 flex items-center justify-between bg-white border-b border-[#f7ddd5]">
      <Link to="/" className={`h-11 pr-2 flex items-center gap-2 rounded-lg ${FOCUS_RING}`}>
        <span className="w-8 h-8 rounded-lg bg-[#FF6B35] flex items-center justify-center text-white font-bold text-sm" aria-hidden="true">R</span>
        <span className="font-bold text-base text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>ReciLink</span>
      </Link>

      {user ? (
        <div className="flex items-center">
          <Link
            to="/settings"
            aria-label="Settings"
            aria-current={pathname === '/settings' ? 'page' : undefined}
            className={`w-11 h-11 rounded-full flex items-center justify-center ${FOCUS_RING} ${pathname === '/settings' ? 'text-[#FF6B35]' : 'text-[#594139]'}`}
          >
            <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </Link>
          <Link
            to="/profile"
            aria-label="Your profile"
            aria-current={pathname === '/profile' ? 'page' : undefined}
            className={`w-11 h-11 rounded-full flex items-center justify-center ${FOCUS_RING}`}
          >
            <span className={`rounded-full ${pathname === '/profile' ? 'ring-2 ring-[#FF6B35] ring-offset-2' : ''}`}>
              <Avatar username={user.username} src={user.avatar_url} size="w-8 h-8 text-xs" />
            </span>
          </Link>
        </div>
      ) : (
        <div className="flex items-center gap-1 pr-2">
          <Link to="/login" className={`h-11 px-3 flex items-center text-sm font-semibold text-[#261814] rounded-full ${FOCUS_RING}`}>Log In</Link>
          <Link to="/register" className={`h-9 px-4 flex items-center text-sm font-semibold text-white bg-[#FF6B35] rounded-full ${FOCUS_RING}`}>Sign Up</Link>
        </div>
      )}
    </header>
  )
}

/** Phones: the main pages at the bottom. onTop: the open page was tapped again. */
export function MobileTabBar({ onTop }) {
  const { pathname } = useLocation()

  return (
    <nav aria-label="Main pages" className="md:hidden flex-none h-[var(--phone-tabs)] flex bg-white border-t border-[#f7ddd5]">
      {navItems.map((item) => {
        const active = pathname === item.to
        return (
          <Link
            key={item.to}
            to={item.to}
            aria-label={item.label}
            aria-current={active ? 'page' : undefined}
            onClick={active ? (e) => { e.preventDefault(); onTop() } : undefined}
            className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 text-[11px] ${FOCUS_RING} ${
              active ? 'text-[#C2410C] font-semibold' : 'text-[#594139] font-medium'
            }`}
          >
            <span className={`h-7 w-12 rounded-full flex items-center justify-center ${active ? 'bg-[#FF6B35] text-white' : ''}`}>{item.icon}</span>
            <span>{item.shortLabel || item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
