import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getMyProfile,
  updateMyProfile,
  getUserPosts,
  getSavedRecipes,
  getUserFollowers,
  getUserFollowing
} from '../api/recipes'
import { uploadMedia } from '../api/posts'
import RecipeTile from '../components/RecipeTile'
import PageMessage from '../components/PageMessage'
import { photoUrl, PHOTO } from '../utils/photo'
import UserListSkeleton from '../components/UserListSkeleton'

const MAX_AVATAR_MB = 10 // same limit as the /uploads endpoint for images

// Shared look for the header action buttons (Edit profile, Share profile)
const ACTION_BTN = 'bg-white ring-1 ring-inset ring-[#f7ddd5] hover:bg-[#fff1ed] text-[#261814] text-xs px-5 py-2 rounded-full font-bold transition-colors flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

// Display only: "halal" -> "Halal", and one tag per spelling (saved data unchanged)
function displayDietTags(list) {
  const seen = new Set()
  const out = []
  for (const raw of list || []) {
    const value = String(raw).trim()
    const key = value.toLowerCase()
    if (!value || seen.has(key)) continue
    seen.add(key)
    out.push(value.charAt(0).toUpperCase() + value.slice(1))
  }
  return out
}

// A post as a RecipeTile recipe (posts have no prep/cook time)
function postAsRecipe(post) {
  return {
    id: post.id,
    title: post.recipe_title,
    image_url: post.cover_photo_url || post.recipe_image_url,
    cuisine: post.recipe_cuisine,
    difficulty: post.recipe_difficulty,
    comments_count: post.comments_count,
  }
}

function getInitials(username) {
  return username ? username.slice(0, 2).toUpperCase() : '?'
}

function avatarColor(username) {
  const colors = [
    'from-[#FF6B35] to-[#ff9a72]',
    'from-violet-400 to-purple-500',
    'from-emerald-400 to-teal-500',
    'from-sky-400 to-blue-500',
    'from-pink-400 to-rose-500',
    'from-[#FF6B35] to-[#ffb698]',
  ]
  const idx = (username?.charCodeAt(0) || 0) % colors.length
  return colors[idx]
}

export default function Profile() {
  const navigate = useNavigate()
  const { user, token, updateUser } = useAuth()

  // Profile data states
  const [profile, setProfile] = useState(null)
  const [myPosts, setMyPosts] = useState([])
  const [savedRecipes, setSavedRecipes] = useState([])
  const [activeSubTab, setActiveSubTab] = useState('created')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0) // goes up on "Try again"

  // Followers/Following Modal
  const [modalType, setModalType] = useState(null) // 'followers' | 'following'
  const [modalUsers, setModalUsers] = useState(null) // null: still loading

  // Avatar upload (FR12)
  const avatarInputRef = useRef(null)
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarError, setAvatarError] = useState('')

  // Share profile
  const [linkCopied, setLinkCopied] = useState(false)
  const [shareFallback, setShareFallback] = useState(false)
  const copiedTimer = useRef(null)

  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  useEffect(() => {
    if (!token) {
      navigate('/login')
      return
    }

    const loadData = async () => {
      setLoading(true)
      setError(false)
      try {
        const profRes = await getMyProfile()

        const profileData = profRes.data
        setProfile(profileData)

        const currentUserId = profileData.user_id || user?.id

        if (profileData.user_id && updateUser) {
          updateUser({
            id: profileData.user_id,
            username: profileData.username,
            email: profileData.email,
            avatar_url: profileData.avatar_url || null
          })
        }

        const [savedRes, postsRes] = await Promise.all([
          getSavedRecipes().catch(err => {
            console.error('Failed to load saved recipes:', err)
            return { data: [] }
          }),
          currentUserId ? getUserPosts(currentUserId).catch(err => {
            console.error('Failed to load your posts:', err)
            return { data: [] }
          }) : Promise.resolve({ data: [] })
        ])

        const saved = savedRes.data || []
        const posts = postsRes.data || []
        setSavedRecipes(saved)
        setMyPosts(posts)
        // Smart default tab, decided once on load
        setActiveSubTab(posts.length > 0 ? 'created' : saved.length > 0 ? 'saved' : 'created')
      } catch (err) {
        setError(true)
        console.error(err)
      } finally {
        setLoading(false)
      }
    }

    loadData()
  }, [token, navigate, attempt])

  const profileLink = `${window.location.origin}/users/${profile?.user_id || user?.id || ''}`

  const handleShareProfile = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard not available')
      await navigator.clipboard.writeText(profileLink)
      setShareFallback(false)
      setLinkCopied(true)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setLinkCopied(false), 2000)
    } catch {
      // No clipboard (e.g. plain http on another device): show the link to copy by hand
      setShareFallback(true)
    }
  }

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow picking the same file again later
    if (!file) return
    setAvatarError('')
    if (!file.type.startsWith('image/')) {
      setAvatarError('Please choose an image file (JPG, PNG or WebP).')
      return
    }
    if (file.size > MAX_AVATAR_MB * 1024 * 1024) {
      setAvatarError(`Image is too large (max ${MAX_AVATAR_MB}MB).`)
      return
    }
    setAvatarUploading(true)
    try {
      const uploaded = await uploadMedia(file, token)
      const res = await updateMyProfile({ avatar_url: uploaded.url })
      setProfile(res.data)
      updateUser?.({ avatar_url: res.data.avatar_url })
    } catch (err) {
      // Upload errors already have a friendly message; profile save errors come from axios
      const detail = err?.response?.data?.detail
      setAvatarError(
        (typeof detail === 'string' && detail) ||
        (err?.response ? 'Could not save your new photo. Please try again.' : err?.message) ||
        'Could not upload the photo. Please try again.'
      )
    } finally {
      setAvatarUploading(false)
    }
  }

  const openFollowersModal = async () => {
    const targetId = profile?.user_id || user?.id
    if (!targetId) return
    setModalUsers(null)
    setModalType('followers')
    try {
      const res = await getUserFollowers(targetId)
      setModalUsers(res.data || [])
    } catch (err) {
      console.error(err)
      setModalUsers([])
    }
  }

  const openFollowingModal = async () => {
    const targetId = profile?.user_id || user?.id
    if (!targetId) return
    setModalUsers(null)
    setModalType('following')
    try {
      const res = await getUserFollowing(targetId)
      setModalUsers(res.data || [])
    } catch (err) {
      console.error(err)
      setModalUsers([])
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <svg className="animate-spin w-6 h-6 text-[#FF6B35]" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <PageMessage title="Couldn't load your profile" text="Please check your connection and try again.">
        <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>
          Try again
        </button>
      </PageMessage>
    )
  }

  return (
    <div className="min-h-screen bg-white py-6 sm:py-8 max-w-[1600px] mx-auto w-full px-4 sm:px-6 lg:px-8 space-y-8 sm:space-y-10">
      
      {/* ── Center Pinterest Header ───────────────────────────────── */}
      <div className="flex flex-col items-center text-center space-y-4 max-w-lg mx-auto">
        {/* Large Avatar */}
        <div className="relative group">
          {profile?.avatar_url ? (
            <img
              src={photoUrl(profile.avatar_url, PHOTO.card)}
              alt={`${user?.username || 'User'} profile photo`}
              className="w-28 h-28 rounded-full object-cover shadow-md transition-transform duration-300 hover:scale-105"
            />
          ) : (
            <div className="w-28 h-28 rounded-full bg-gradient-to-br from-[#FF6B35] to-[#ff9a72] flex items-center justify-center text-white text-3xl font-extrabold shadow-md transition-transform duration-300 hover:scale-105">
              {getInitials(user?.username)}
            </div>
          )}
          {avatarUploading && (
            <div className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center">
              <svg className="animate-spin w-7 h-7 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
              </svg>
            </div>
          )}
          {/* Change photo (FR12) */}
          <button
            type="button"
            onClick={() => avatarInputRef.current?.click()}
            disabled={avatarUploading}
            title="Change profile photo"
            aria-label="Change profile photo"
            className="absolute -bottom-1 -left-1 w-9 h-9 rounded-full bg-white border border-[#ffe9e3] shadow-sm flex items-center justify-center text-[#594139] hover:text-[#FF6B35] hover:bg-[#fff1ed] transition-colors disabled:opacity-60"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleAvatarChange}
            className="hidden"
          />
        </div>

        {avatarError && (
          <p role="alert" className="text-xs text-red-600">{avatarError}</p>
        )}

        {/* Username */}
        <div className="flex items-center gap-2 mt-2">
          <h1 className="text-2xl font-extrabold text-[#261814] tracking-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>
            {user?.username}
          </h1>
        </div>

        {/* Account email (FR10), only on your own profile */}
        {(profile?.email || user?.email) && (
          <p className="text-sm text-gray-500 -mt-2">{profile?.email || user?.email}</p>
        )}

        {/* Inline Social Stats */}
        <div className="flex items-center gap-4 text-sm text-gray-500 font-medium">
          <button
            onClick={openFollowersModal}
            className="hover:text-[#FF6B35] transition-colors cursor-pointer"
            title="View your followers"
          >
            <span className="font-bold text-[#261814]">{profile?.followers_count || 0}</span> followers
          </button>
          <span>•</span>
          <button
            onClick={openFollowingModal}
            className="hover:text-[#FF6B35] transition-colors cursor-pointer"
            title="View chefs you follow"
          >
            <span className="font-bold text-[#261814]">{profile?.following_count || 0}</span> following
          </button>
        </div>

        {/* Bio */}
        {profile?.bio ? (
          <p className="text-sm text-gray-600 leading-relaxed max-w-sm">
            {profile.bio}
          </p>
        ) : (
          <button 
            onClick={() => navigate('/settings?tab=profile')}
            className="text-xs text-gray-400 hover:text-[#FF6B35] transition-colors"
          >
            Add a bio to express your cooking style
          </button>
        )}

        {/* Dietary preference inline tags */}
        {profile?.dietary_preferences?.length > 0 && (
          <div className="flex flex-wrap justify-center gap-1 mt-2">
            {displayDietTags(profile.dietary_preferences).map(pref => (
              <span key={pref} className="text-[10px] font-bold bg-gray-100 text-[#594139] px-2.5 py-1 rounded-full">
                {pref}
              </span>
            ))}
          </div>
        )}

        {/* Edit profile + Share profile */}
        <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={() => navigate('/settings?tab=profile')}
            className={ACTION_BTN}
          >
            Edit profile
          </button>
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className={ACTION_BTN}
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={handleShareProfile}
            className={ACTION_BTN}
          >
            {linkCopied ? (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
              </svg>
            )}
            <span aria-live="polite">{linkCopied ? 'Link copied' : 'Share profile'}</span>
          </button>
        </div>

        {shareFallback && (
          <div className="w-full max-w-sm">
            <label htmlFor="profile-share-link" className="block text-xs text-[#8d7168] mb-1">
              Copy your profile link
            </label>
            <input
              id="profile-share-link"
              type="text"
              readOnly
              value={profileLink}
              onFocus={(e) => e.target.select()}
              className="input-field text-xs text-center"
            />
          </div>
        )}
      </div>

      {/* ── Created vs Saved tabs ─────────────────────────────────── */}
      <div className="space-y-6">
        <div className="flex border-b border-gray-100 text-sm font-semibold gap-6 justify-center">
          <button
            onClick={() => setActiveSubTab('created')}
            className={`pb-3 text-center transition-all rounded-sm ${FOCUS_RING} ${
              activeSubTab === 'created'
                ? 'border-b-2 border-[#261814] text-[#261814] font-bold'
                : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            Created ({myPosts.length})
          </button>
          <button
            onClick={() => setActiveSubTab('saved')}
            className={`pb-3 text-center transition-all rounded-sm ${FOCUS_RING} ${
              activeSubTab === 'saved'
                ? 'border-b-2 border-[#261814] text-[#261814] font-bold'
                : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            Saved ({savedRecipes.length})
          </button>
        </div>

        {/* Masonry (same columns as the Community feed).
            Created = your posts, open the post popup.
            Saved = recipes, open the recipe page. */}
        {activeSubTab === 'created' ? (
          myPosts.length === 0 ? (
            <div className="text-center py-16 text-gray-400 space-y-3">
              <p className="text-sm">You haven't shared any recipes yet.</p>
              <button
                onClick={() => navigate('/post')}
                className="bg-gray-100 hover:bg-[#ffe9e3] text-[#FF6B35] text-xs font-bold px-4 py-2 rounded-full active:scale-95 transition-all"
              >
                Share A Recipe
              </button>
            </div>
          ) : (
            <div className="columns-2 md:columns-3 xl:columns-4 2xl:columns-5 gap-4">
              {myPosts.map(post => (
                <div key={post.id} className="break-inside-avoid mb-5">
                  <RecipeTile
                    recipe={postAsRecipe(post)}
                    likesCount={post.likes_count || 0}
                    onClick={() => navigate(`/community?post=${post.id}`)}
                  />
                </div>
              ))}
            </div>
          )
        ) : (
          savedRecipes.length === 0 ? (
            <div className="text-center py-16 text-gray-400 space-y-3">
              <p className="text-sm">You haven't saved any recipes yet.</p>
              <button
                onClick={() => navigate('/')}
                className="bg-gray-100 hover:bg-[#ffe9e3] text-[#FF6B35] text-xs font-bold px-4 py-2 rounded-full active:scale-95 transition-all"
              >
                Browse Recipes
              </button>
            </div>
          ) : (
            <div className="columns-2 md:columns-3 xl:columns-4 2xl:columns-5 gap-4">
              {savedRecipes.map(recipe => (
                <div key={recipe.id} className="break-inside-avoid mb-5">
                  <RecipeTile recipe={recipe} onClick={() => navigate(`/recipes/${recipe.id}`)} />
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {/* ── Followers / Following User List Modal ─────────────────── */}
      {modalType && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalType(null)
          }}
        >
          <div className="bg-white rounded-3xl w-full max-w-[min(95vw,28rem)] max-h-[90vh] shadow-2xl p-4 sm:p-6 animate-slide-up relative flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-4">
              <h3 className="font-bold text-base text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
                {modalType === 'followers' ? 'Your Followers' : 'Chefs You Follow'}
              </h3>
              <button
                onClick={() => setModalType(null)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="overflow-y-auto space-y-3 flex-1 pr-1">
              {modalUsers === null ? (
                <UserListSkeleton />
              ) : modalUsers.length === 0 ? (
                <p className="text-center text-xs text-gray-400 py-8">
                  {modalType === 'followers' ? 'No followers yet.' : 'Not following any chefs yet.'}
                </p>
              ) : (
                modalUsers.map((u) => (
                  <div
                    key={u.id}
                    onClick={() => {
                      setModalType(null)
                      navigate(`/users/${u.id}`)
                    }}
                    className="flex items-center justify-between p-2 rounded-2xl hover:bg-[#fff8f6] cursor-pointer transition-colors group"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-full bg-gradient-to-br ${avatarColor(u.username)} flex items-center justify-center text-white font-bold text-xs shadow-sm`}
                      >
                        {getInitials(u.username)}
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-[#261814] group-hover:text-[#FF6B35] transition-colors">
                          {u.username}
                        </h4>
                        {u.bio && <p className="text-[11px] text-gray-400 line-clamp-1 max-w-[200px]">{u.bio}</p>}
                      </div>
                    </div>
                    <span className="text-[10px] text-gray-400 group-hover:text-[#FF6B35] transition-colors font-semibold">
                      View Profile →
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
