import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getMyProfile,
  updateMyProfile,
  getUserPosts,
  getSavedRecipes
} from '../api/recipes'
import { uploadMedia } from '../api/posts'
import RecipeTile from '../components/RecipeTile'
import PageMessage from '../components/PageMessage'
import { PHOTO } from '../utils/photo'
import { postAsRecipe } from '../utils/post'
import UserListModal from '../components/UserListModal'
import Avatar from '../components/Avatar'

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
  const [listType, setListType] = useState(null) // popup: 'followers' or 'following'
  const closeList = useCallback(() => setListType(null), [])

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
          <Avatar
            username={user?.username}
            src={profile?.avatar_url}
            alt={`${user?.username || 'User'} profile photo`}
            width={PHOTO.card}
            size="w-28 h-28 text-3xl shadow-md"
          />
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
            onClick={() => setListType('followers')}
            className="hover:text-[#FF6B35] transition-colors cursor-pointer"
            title="View your followers"
          >
            <span className="font-bold text-[#261814]">{profile?.followers_count || 0}</span> {profile?.followers_count === 1 ? 'follower' : 'followers'}
          </button>
          <span>•</span>
          <button
            onClick={() => setListType('following')}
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

      {listType && (
        <UserListModal
          userId={profile?.user_id || user?.id}
          type={listType}
          title={listType === 'followers' ? 'Your Followers' : 'Chefs You Follow'}
          onPick={(u) => navigate(`/users/${u.id}`)}
          onClose={closeList}
        />
      )}
    </div>
  )
}
