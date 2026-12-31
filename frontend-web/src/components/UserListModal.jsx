import { useEffect, useState } from 'react'
import { getUserFollowers, getUserFollowing } from '../api/recipes'
import Avatar from './Avatar'
import UserListSkeleton from './UserListSkeleton'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35]'

/**
 * Popup with the followers of a user, or who the user follows.
 * type: 'followers' or 'following'. onPick gets the user that was clicked.
 * Closes on X, on Escape, or on a click outside the box.
 */
export default function UserListModal({ userId, type, title, onPick, onClose }) {
  const [users, setUsers] = useState(null) // null: still loading
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let open = true
    const load = type === 'followers' ? getUserFollowers : getUserFollowing
    load(userId)
      .then((res) => { if (open) setUsers(res.data || []) })
      .catch((err) => {
        console.error(err)
        if (open) setFailed(true)
      })
    return () => { open = false }
  }, [userId, type])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const message = failed
    ? "Couldn't load this list. Please try again."
    : users?.length === 0
    ? (type === 'followers' ? 'No followers yet.' : 'Not following any chefs yet.')
    : null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 animate-fade-in"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-list-title"
        className="bg-white rounded-3xl w-full max-w-[min(95vw,28rem)] max-h-[90vh] shadow-2xl p-4 sm:p-6 animate-slide-up flex flex-col"
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#f7ddd5] mb-4">
          <h3 id="user-list-title" className="font-bold text-base text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-[#594139] transition-colors ${FOCUS_RING}`}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="overflow-y-auto space-y-1 flex-1 p-0.5">
          {message ? (
            <p role={failed ? 'alert' : undefined} className="text-center text-sm text-[#8d7168] py-8">{message}</p>
          ) : users === null ? (
            <UserListSkeleton />
          ) : (
            users.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => onPick(u)}
                className={`w-full flex items-center gap-3 p-2 rounded-2xl text-left hover:bg-[#fff8f6] transition-colors group ${FOCUS_RING}`}
              >
                <Avatar username={u.username} src={u.avatar_url} size="w-10 h-10 text-xs" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[#261814] truncate group-hover:text-[#FF6B35] transition-colors">
                    {u.username}
                  </span>
                  {u.bio && <span className="block text-xs text-[#8d7168] truncate">{u.bio}</span>}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
