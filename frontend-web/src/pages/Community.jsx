import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import PostCard from '../components/PostCard'
import MasonryGrid from '../components/MasonryGrid'
import Avatar from '../components/Avatar'
import ConfirmDialog from '../components/ConfirmDialog'
import { photoUrl, PHOTO } from '../utils/photo'
import { timeAgo } from '../utils/time'
import { getCommunityFeed, getPostCuisines, updateRecipePost, deleteRecipePost, getPostById, getPersonalizedPostFeed } from '../api/posts'
import { 
  getComments, 
  createComment, 
  toggleSaveRecipe, 
  isRecipeSaved, 
  getUserProfile, 
  followUser, 
  unfollowUser,
  toggleLikePost,
  getTrendingPosts,
  getFollowingPosts
} from '../api/recipes'



// ── Post detail modal ─────────────────────────────────────────────────────────

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const PILL_OUTLINE = 'bg-white text-[#261814] ring-1 ring-inset ring-[#e1bfb5] hover:bg-gray-50'
const PREVIEW_INGREDIENTS = 6

// Video sound choice, shared by all posts. Default (nothing saved): sound on.
const VIDEO_MUTED_KEY = 'recilink_video_muted'

function readVideoMuted() {
  try {
    return localStorage.getItem(VIDEO_MUTED_KEY) === 'true'
  } catch {
    return false
  }
}

function saveVideoMuted(muted) {
  try {
    localStorage.setItem(VIDEO_MUTED_KEY, String(muted))
  } catch {
    // Storage blocked: the choice just isn't remembered
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const capitalise = (text) => {
  const s = String(text || '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function PlateIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 48 48" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <circle cx="24" cy="26" r="14" />
      <circle cx="24" cy="26" r="8" />
      <path strokeLinecap="round" d="M6 8v10M10 8v10M8 18v22M42 8c-3 2-4 6-4 10h4v22" />
    </svg>
  )
}

function Fact({ label, value }) {
  return (
    <div className="px-4 first:pl-0 last:pr-0">
      <p className="text-xs text-[#8d7168]">{label}</p>
      <p className="text-base font-semibold text-[#261814] whitespace-nowrap">{value}</p>
    </div>
  )
}

function PostModal({ post, onClose, onPostUpdated, onPrev, onNext }) {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const photo = post.cover_photo_url || post.recipe?.image_url
  const isVideo = Boolean(post.video_url)
  const recipe = post.recipe

  const isOwner = user && Number(post.posted_by?.id) === Number(user.id)

  // Edit states
  const [isEditing, setIsEditing] = useState(false)
  const [caption, setCaption] = useState(post.caption || '')
  const [coverPhotoUrl, setCoverPhotoUrl] = useState(post.cover_photo_url || '')
  const [title, setTitle] = useState(recipe?.title || '')
  const [cuisine, setCuisine] = useState(recipe?.cuisine || 'Malaysian')
  const [difficulty, setDifficulty] = useState(recipe?.difficulty || 'Medium')
  const [prepTime, setPrepTime] = useState(recipe?.prep_time || '')
  const [cookTime, setCookTime] = useState(recipe?.cook_time || '')
  const [servings, setServings] = useState(recipe?.servings || 4)
  // A recipe from the phone app can have a comma inside one ingredient
  const separator = recipe?.ingredients?.some((i) => String(i).includes(',')) ? ';' : ','
  const [ingredients, setIngredients] = useState(recipe?.ingredients?.join(`${separator} `) || '')
  const [steps, setSteps] = useState(recipe?.steps?.join('\n') || '')

  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState(null)

  // Social / Interactive States
  const [isSaved, setIsSaved] = useState(false)
  const [savesCount, setSavesCount] = useState(recipe?.saves_count || 0)
  // Likes come straight from the post prop. The page updates the post after
  // any like (popup or feed card), so there is no copy to keep in sync.
  const isLiked = Boolean(post.is_liked)
  const likesCount = post.likes_count || 0
  const [profile, setProfile] = useState(null)
  const [isFollowing, setIsFollowing] = useState(false)
  const [comments, setComments] = useState([])
  const [newComment, setNewComment] = useState('')

  // Layout states
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [captionExpanded, setCaptionExpanded] = useState(false)
  const [captionClamped, setCaptionClamped] = useState(false)
  const menuRef = useRef(null)

  // Video: autoplay with sound (Instagram / TikTok style)
  const videoRef = useRef(null)
  const autoMutingRef = useRef(false) // true while WE mute it (browser blocked sound)
  const [soundBlocked, setSoundBlocked] = useState(false)

  const handleLikeToggle = async () => {
    if (!token) return navigate('/login')
    try {
      const res = await toggleLikePost(post.id)
      onPostUpdated({ ...post, is_liked: res.data.liked, likes_count: res.data.likes_count })
    } catch (err) {
      console.error("Error toggling like:", err)
    }
  }

  // Load interactive state
  useEffect(() => {
    if (recipe?.id) {
      // Check if recipe is saved
      if (token) {
        isRecipeSaved(recipe.id)
          .then(res => setIsSaved(res.data.saved))
          .catch(err => console.error("Error checking saved state:", err))
      }

      // Fetch comments
      getComments(recipe.id)
        .then(res => setComments(res.data))
        .catch(err => console.error("Error fetching comments:", err))
    }
  }, [recipe?.id, token])

  // Fetch author profile to see follow status
  useEffect(() => {
    if (post.posted_by?.id && token) {
      getUserProfile(post.posted_by.id)
        .then(res => {
          setProfile(res.data)
          setIsFollowing(res.data.is_following)
        })
        .catch(err => console.error("Error fetching user profile:", err))
    }
  }, [post.posted_by?.id, token])

  // Autoplay the video once it mounts. Sound on unless the user muted last
  // time. If the browser blocks sound, play muted and offer "Tap for sound".
  // If even that fails, the poster and controls stay. Reduced motion: no
  // autoplay. Cleanup pauses, so nothing plays on after close or an arrow.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.muted = readVideoMuted()
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let cancelled = false
    video.play().catch(() => {
      if (cancelled || video.muted) return
      autoMutingRef.current = true
      video.muted = true
      video.play()
        .then(() => { if (!cancelled) setSoundBlocked(true) })
        .catch(() => {})
    })

    return () => {
      cancelled = true
      video.pause()
    }
  }, [])

  // Remember the user's own mute / unmute (not our automatic mute)
  const handleVolumeChange = (e) => {
    if (autoMutingRef.current) {
      autoMutingRef.current = false
      return
    }
    saveVideoMuted(e.currentTarget.muted)
    if (!e.currentTarget.muted) setSoundBlocked(false)
  }

  const handleTapForSound = () => {
    const video = videoRef.current
    if (!video) return
    video.muted = false
    saveVideoMuted(false)
    setSoundBlocked(false)
    if (video.paused) video.play().catch(() => {})
  }

  // Close the owner menu on a click outside it
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  // Caption: only offer "more" when the 4-line clamp actually cuts text
  const measureCaption = (el) => {
    if (!el || captionExpanded) return
    const clamped = el.scrollHeight > el.clientHeight + 1
    if (clamped !== captionClamped) setCaptionClamped(clamped)
  }

  // Close on backdrop click
  const handleBackdrop = (e) => {
    if (e.target === e.currentTarget && !isSaving && !isDeleting) onClose()
  }

  // Escape closes (the confirm dialog and the menu handle their own Escape).
  // ArrowLeft / ArrowRight move between posts on desktop, but not while
  // typing, editing, in the menu or dialog, or on the video controls.
  useEffect(() => {
    const handler = (e) => {
      if (confirmDelete) return
      if (e.key === 'Escape') {
        if (menuOpen) { setMenuOpen(false); return }
        onClose()
        return
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (isEditing || menuOpen || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO'].includes(t.tagName))) return
      if (!window.matchMedia('(min-width: 768px)').matches) return
      const go = e.key === 'ArrowLeft' ? onPrev : onNext
      if (go) {
        e.preventDefault()
        go()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose, onPrev, onNext, confirmDelete, menuOpen, isEditing])

  const handleUpdate = async (e) => {
    e.preventDefault()
    setIsSaving(true)
    setError(null)
    try {
      const payload = {
        caption,
        cover_photo_url: coverPhotoUrl || null,
        title,
        cuisine,
        difficulty,
        prep_time: prepTime ? parseInt(prepTime) : null,
        cook_time: cookTime ? parseInt(cookTime) : null,
        servings: parseInt(servings),
        ingredients: ingredients.split(separator).map(i => i.trim()).filter(Boolean),
        steps: steps.split('\n').map(s => s.trim()).filter(Boolean)
      }

      const updatedPost = await updateRecipePost(post.id, payload)
      onPostUpdated(updatedPost)
      setIsEditing(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async () => {
    setConfirmDelete(false)
    setIsDeleting(true)
    setError(null)
    try {
      await deleteRecipePost(post.id)
      onPostUpdated(null, post.id) // Removes it and closes the popup (once)
    } catch (err) {
      setError(err.message)
      setIsDeleting(false)
    }
  }

  const handleSaveToggle = async () => {
    if (!token) return navigate('/login')
    try {
      const res = await toggleSaveRecipe(recipe.id)
      setIsSaved(res.data.saved)
      if (typeof res.data.saves_count === 'number') setSavesCount(res.data.saves_count)
    } catch (err) {
      console.error("Error toggling save:", err)
    }
  }

  const handleFollowToggle = async () => {
    if (!token) return navigate('/login')
    try {
      if (isFollowing) {
        await unfollowUser(post.posted_by.id)
        setIsFollowing(false)
        if (profile) setProfile(prev => ({ ...prev, followers_count: prev.followers_count - 1 }))
      } else {
        await followUser(post.posted_by.id)
        setIsFollowing(true)
        if (profile) setProfile(prev => ({ ...prev, followers_count: prev.followers_count + 1 }))
      }
    } catch (err) {
      console.error("Error toggling follow:", err)
    }
  }

  const handleCommentSubmit = async (e) => {
    e.preventDefault()
    if (!token) return navigate('/login')
    if (!newComment.trim()) return
    try {
      const res = await createComment(recipe.id, newComment.trim())
      setComments(prev => [...prev, res.data])
      setNewComment('')
    } catch (err) {
      console.error("Error submitting comment:", err)
    }
  }

  const profileLink = (userId, username) => {
    const isOwn = (user?.id && Number(user.id) === Number(userId)) ||
                  (user?.username && username && user.username === username)
    return isOwn ? '/profile' : `/users/${userId}`
  }

  // "View full recipe": leaving the feed unmounts the popup. Browser Back
  // returns to /community?post=:id, so the popup shows again.
  const openFullRecipe = () => navigate(`/recipes/${recipe.id}`)

  const totalTime = (recipe?.prep_time || 0) + (recipe?.cook_time || 0)
  const kicker = [recipe?.cuisine, recipe?.difficulty].filter(Boolean).join(' · ')
  const facts = [
    recipe?.prep_time > 0 && { label: 'Prep', value: `${recipe.prep_time} min` },
    recipe?.cook_time > 0 && { label: 'Cook', value: `${recipe.cook_time} min` },
    totalTime > 0 && { label: 'Total', value: `${totalTime} min` },
  ].filter(Boolean)
  const ingredientList = recipe?.ingredients || []
  const stepCount = recipe?.steps?.length || 0
  const preview = ingredientList.slice(0, PREVIEW_INGREDIENTS).map(capitalise).join(' · ')
  const moreCount = ingredientList.length - PREVIEW_INGREDIENTS

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 animate-fade-in md:flex md:items-center md:justify-center md:py-4 md:px-20"
      onClick={handleBackdrop}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={recipe?.title || 'Post'}
        className="fixed inset-0 bg-white overflow-y-auto animate-slide-up md:relative md:inset-auto md:w-full md:max-w-5xl md:h-[min(90vh,760px)] md:rounded-3xl md:overflow-hidden md:flex md:shadow-2xl"
      >
        {/* Close (mobile sheet): top-left over the media, clear of the
            video controls. Desktop has its own X on the backdrop. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className={`md:hidden absolute z-20 top-3 left-3 w-11 h-11 shadow-md rounded-full bg-white flex items-center justify-center text-[#261814] hover:bg-gray-50 transition-colors ${FOCUS_RING}`}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        {/* ── Media ─────────────────────────────────────────────── */}
        <div className="md:w-[55%] md:h-full flex-shrink-0">
          {isVideo ? (
            <div className="relative w-full h-full bg-[#14100e] flex items-center justify-center">
              <video
                ref={videoRef}
                src={post.video_url}
                poster={photoUrl(post.cover_photo_url, PHOTO.card) || undefined}
                controls
                playsInline
                loop
                onVolumeChange={handleVolumeChange}
                className="w-full max-h-[60vh] md:max-h-none md:h-full object-contain"
              />
              {/* Above the native controls bar, never on top of it */}
              {soundBlocked && (
                <button
                  type="button"
                  onClick={handleTapForSound}
                  className={`absolute left-3 bottom-16 h-10 px-4 inline-flex items-center gap-2 rounded-full bg-black/60 hover:bg-black/75 text-white text-[13px] font-semibold transition-colors ${FOCUS_RING}`}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H3v6h3l5 4V5z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M17 9l4 6m0-6l-4 6" />
                  </svg>
                  Tap for sound
                </button>
              )}
            </div>
          ) : photo ? (
            <img
              src={photoUrl(photo, PHOTO.large)}
              alt={recipe?.title || 'Recipe photo'}
              className="block w-full aspect-[4/5] max-h-[60vh] object-cover bg-cover bg-center md:aspect-auto md:max-h-none md:h-full"
              // The copy from the feed shows at once, until the sharp one is here
              style={{ backgroundImage: `url("${photoUrl(photo, PHOTO.card)}")` }}
            />
          ) : (
            <div
              role="img"
              aria-label={`${recipe?.title || 'Recipe'} (no photo)`}
              className="w-full aspect-[4/5] max-h-[60vh] md:aspect-auto md:max-h-none md:h-full bg-[#fff1ed] flex items-center justify-center text-[#e1bfb5]"
            >
              <PlateIcon className="w-20 h-20" />
            </div>
          )}
        </div>

        {/* ── Panel (the only part that scrolls on desktop) ─────── */}
        <div className="md:w-[45%] md:h-full md:overflow-y-auto scroll-quiet p-6 lg:p-8">
          {error && (
            <div className="mb-5 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-red-600 text-sm font-semibold">
              {error}
            </div>
          )}

          {isEditing ? (
            /* Edit Form Layout */
            <form onSubmit={handleUpdate} className="space-y-4 flex flex-col h-full justify-between md:pt-8">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-[#f7ddd5] pb-2">
                  <h3 className="font-bold text-[#261814] text-base">Edit Post & Recipe</h3>
                  <button type="button" onClick={() => setIsEditing(false)} className="text-xs text-[#FF6B35] hover:underline font-semibold">
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Title</label>
                    <input type="text" value={title} onChange={e => setTitle(e.target.value)} required
                      className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Cuisine</label>
                    <select value={cuisine} onChange={e => setCuisine(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]">
                      {['Malaysian', 'Chinese', 'Indian', 'Western', 'Japanese', 'Korean', 'Thai', 'Italian', 'Mexican', 'Other'].map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Prep (m)</label>
                    <input type="number" value={prepTime} onChange={e => setPrepTime(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Cook (m)</label>
                    <input type="number" value={cookTime} onChange={e => setCookTime(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Servings</label>
                    <input type="number" value={servings} onChange={e => setServings(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#594139] mb-1">Difficulty</label>
                  <div className="flex gap-2">
                    {['Easy', 'Medium', 'Hard'].map(d => (
                      <button key={d} type="button" onClick={() => setDifficulty(d)}
                        className={`flex-1 py-1 rounded-xl text-xs font-semibold border transition-all ${
                          difficulty === d ? 'bg-[#FF6B35] text-white border-[#FF6B35]' : 'bg-[#fff8f6] text-[#594139] border-[#e1bfb5] hover:bg-[#ffe9e3]'
                        }`}>
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Image URL</label>
                  <input type="text" value={coverPhotoUrl} onChange={e => setCoverPhotoUrl(e.target.value)}
                    placeholder="https://example.com/food.jpg"
                    className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Caption</label>
                  <textarea value={caption} onChange={e => setCaption(e.target.value)} rows="2"
                    className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Ingredients ({separator === ';' ? 'separated by ;' : 'comma-separated'})</label>
                  <input type="text" value={ingredients} onChange={e => setIngredients(e.target.value)}
                    placeholder="rice, egg, garlic"
                    className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#594139] mb-0.5">Steps (one per line)</label>
                  <textarea value={steps} onChange={e => setSteps(e.target.value)} rows="2"
                    className="w-full px-2.5 py-1.5 bg-[#fff8f6] border border-[#e1bfb5] rounded-xl text-xs focus:outline-none focus:border-[#FF6B35]" />
                </div>
              </div>

              <div className="flex gap-2 pt-2 border-t border-[#f7ddd5]">
                <button type="submit" disabled={isSaving} className="btn-primary flex-1 py-2 text-xs">
                  {isSaving ? 'Saving...' : 'Save Changes'}
                </button>
                <button type="button" onClick={() => setIsEditing(false)} className="btn-secondary w-auto px-4 py-2 text-xs">
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-5">
              {/* 1. Creator row */}
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => post.posted_by?.id && navigate(profileLink(post.posted_by.id, post.posted_by.username))}
                  className={`flex items-center gap-3 min-w-0 min-h-10 rounded-lg text-left group ${FOCUS_RING}`}
                >
                  <Avatar username={post.posted_by?.username} src={post.posted_by?.avatar_url} size="w-9 h-9 text-xs" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#261814] group-hover:text-[#FF6B35] transition-colors truncate">
                      {post.posted_by?.username || 'Anonymous'}
                    </span>
                    {profile && (
                      <span className="block text-xs text-[#8d7168]">{plural(profile.followers_count || 0, 'follower')}</span>
                    )}
                  </span>
                </button>

                {!isOwner && (
                  <button
                    type="button"
                    onClick={handleFollowToggle}
                    aria-pressed={isFollowing}
                    className={`h-10 px-4 rounded-full text-sm font-semibold flex-shrink-0 transition-colors ${FOCUS_RING} ${
                      isFollowing ? 'bg-[#261814] text-white hover:bg-black' : PILL_OUTLINE
                    }`}
                  >
                    {isFollowing ? 'Following' : 'Follow'}
                  </button>
                )}
              </div>

              {/* 2. Kicker and title */}
              <div>
                {kicker && (
                  <p className="text-xs uppercase tracking-wide text-[#8d7168] font-medium mb-1.5">{kicker}</p>
                )}
                <h2 className="text-[26px] font-bold text-[#261814] leading-tight capitalize" style={{ fontFamily: 'Plus Jakarta Sans' }}>
                  {recipe?.title}
                </h2>
              </div>

              {/* 3. Caption and post age */}
              <div>
                {post.caption && (
                  <>
                    <p
                      ref={measureCaption}
                      className={`text-[15px] text-[#594139] leading-relaxed whitespace-pre-line break-words ${captionExpanded ? '' : 'line-clamp-4'}`}
                    >
                      {post.caption}
                    </p>
                    {captionClamped && !captionExpanded && (
                      <button
                        type="button"
                        onClick={() => setCaptionExpanded(true)}
                        className={`text-sm font-semibold text-[#261814] hover:text-[#FF6B35] rounded ${FOCUS_RING}`}
                      >
                        more
                      </button>
                    )}
                  </>
                )}
                <p className="text-xs text-[#8d7168] mt-1.5">{timeAgo(post.created_at)}</p>
              </div>

              {/* 4. Actions */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLikeToggle}
                  aria-pressed={isLiked}
                  aria-label={isLiked ? 'Unlike' : 'Like'}
                  className={`h-10 px-4 inline-flex items-center gap-1.5 rounded-full text-sm font-semibold transition-colors ${PILL_OUTLINE} ${FOCUS_RING}`}
                >
                  <svg className={`w-4 h-4 ${isLiked ? 'text-[#E0531F]' : ''}`} fill={isLiked ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                  </svg>
                  <span className="tabular-nums">{likesCount}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveToggle}
                  aria-pressed={isSaved}
                  className={`h-10 px-4 inline-flex items-center gap-2 rounded-full text-sm font-semibold transition-colors ${FOCUS_RING} ${
                    isSaved ? 'bg-[#261814] text-white hover:bg-black' : PILL_OUTLINE
                  }`}
                >
                  <svg className="w-4 h-4" fill={isSaved ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                  </svg>
                  {isSaved ? 'Saved' : 'Save'}
                </button>
                {savesCount > 0 && (
                  <span className="text-sm text-[#8d7168]">{plural(savesCount, 'save')}</span>
                )}

                {isOwner && (
                  <div ref={menuRef} className="relative ml-auto">
                    <button
                      type="button"
                      onClick={() => setMenuOpen((o) => !o)}
                      aria-label="Post options"
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      disabled={isDeleting}
                      className={`w-10 h-10 rounded-full flex items-center justify-center text-[#594139] hover:bg-gray-50 transition-colors ${FOCUS_RING}`}
                    >
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <circle cx="5" cy="12" r="1.75" />
                        <circle cx="12" cy="12" r="1.75" />
                        <circle cx="19" cy="12" r="1.75" />
                      </svg>
                    </button>
                    {menuOpen && (
                      <div role="menu" className="absolute right-0 top-full mt-1 z-30 w-44 bg-white rounded-xl ring-1 ring-[#f7ddd5] shadow-lg py-1">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { setMenuOpen(false); setIsEditing(true) }}
                          className={`w-full h-10 px-4 text-left text-sm text-[#261814] hover:bg-gray-50 ${FOCUS_RING}`}
                        >
                          Edit post
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { setMenuOpen(false); setConfirmDelete(true) }}
                          className={`w-full h-10 px-4 text-left text-sm text-red-600 hover:bg-red-50 ${FOCUS_RING}`}
                        >
                          Delete post
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 5. Recipe summary */}
              {recipe && (
                <div className="border-t border-[#f7ddd5] pt-5 space-y-3">
                  {facts.length > 0 && (
                    <div className="flex flex-wrap divide-x divide-[#f7ddd5]">
                      {facts.map((f) => <Fact key={f.label} label={f.label} value={f.value} />)}
                    </div>
                  )}
                  <p className="text-sm text-[#594139]">
                    {plural(ingredientList.length, 'ingredient')} · {plural(stepCount, 'step')}
                  </p>
                  {preview && (
                    <p className="text-sm text-[#8d7168] leading-relaxed">
                      {preview}{moreCount > 0 && ` +${moreCount} more`}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={openFullRecipe}
                    className={`w-full h-11 rounded-full bg-[#261814] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-black transition-colors ${FOCUS_RING}`}
                  >
                    View full recipe
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
                    </svg>
                  </button>
                </div>
              )}

              {/* 6. Comments */}
              <div className="border-t border-[#f7ddd5] pt-5">
                <h3 className="text-base font-bold text-[#261814]">
                  Comments <span className="font-normal text-[#8d7168]">{comments.length}</span>
                </h3>

                {comments.length === 0 ? (
                  <p className="text-sm text-[#8d7168] mt-3">No comments yet. Be the first to say something.</p>
                ) : (
                  <ul className="mt-4 space-y-4">
                    {comments.map((comment) => (
                      <li key={comment.id} className="flex items-start gap-2.5">
                        <Avatar username={comment.username} src={comment.avatar_url} />
                        <div className="min-w-0">
                          <p className="leading-tight">
                            <button
                              type="button"
                              onClick={() => comment.user_id && navigate(profileLink(comment.user_id, comment.username))}
                              className={`text-[13px] font-semibold text-[#261814] hover:text-[#FF6B35] rounded ${FOCUS_RING}`}
                            >
                              {comment.username}
                            </button>
                            <span className="text-xs text-[#8d7168] ml-2">{timeAgo(comment.created_at)}</span>
                          </p>
                          <p className="text-sm text-[#261814] leading-relaxed mt-0.5 whitespace-pre-line break-words">{comment.content}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {token ? (
                  <form onSubmit={handleCommentSubmit} className="flex gap-2 mt-5">
                    <label htmlFor="post-comment" className="sr-only">Add a comment</label>
                    <input
                      id="post-comment"
                      type="text"
                      placeholder="Add a comment"
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      className="flex-1 min-w-0 h-10 px-4 bg-white border border-[#e1bfb5] rounded-full text-sm text-[#261814] placeholder:text-[#8d7168] focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30"
                    />
                    <button
                      type="submit"
                      disabled={!newComment.trim()}
                      className={`h-10 px-5 rounded-full bg-[#FF6B35] hover:bg-[#E0531F] disabled:opacity-50 disabled:hover:bg-[#FF6B35] disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors ${FOCUS_RING}`}
                    >
                      Post
                    </button>
                  </form>
                ) : (
                  <p className="mt-5 text-sm">
                    <Link to="/login" className={`font-semibold text-[#261814] underline underline-offset-4 decoration-[#f7ddd5] hover:text-[#FF6B35] rounded ${FOCUS_RING}`}>
                      Log in to comment
                    </Link>
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Desktop controls on the backdrop, outside the modal ── */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className={`hidden md:flex fixed top-4 right-4 z-[60] w-11 h-11 rounded-full bg-black/30 hover:bg-black/50 text-white items-center justify-center transition-colors ${FOCUS_RING}`}
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>

      {onPrev && (
        <button
          type="button"
          onClick={onPrev}
          aria-label="Previous post"
          className={`hidden md:flex fixed left-4 top-1/2 -translate-y-1/2 z-[60] w-11 h-11 rounded-full bg-white/90 hover:bg-white text-[#261814] shadow-sm items-center justify-center transition-colors ${FOCUS_RING}`}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
      )}

      {onNext && (
        <button
          type="button"
          onClick={onNext}
          aria-label="Next post"
          className={`hidden md:flex fixed right-4 top-1/2 -translate-y-1/2 z-[60] w-11 h-11 rounded-full bg-white/90 hover:bg-white text-[#261814] shadow-sm items-center justify-center transition-colors ${FOCUS_RING}`}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this post?"
        message="This removes the recipe from the feed and from recommendations."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  )
}

// ── Main Community page ───────────────────────────────────────────────────────

const FOR_YOU_PAGE_SIZE = 24
const NO_POSTS = []

// Only cuisines that have posts, most used first ("General" is not a cuisine)
function cuisinesIn(posts) {
  const counts = new Map()
  for (const post of posts) {
    const cuisine = post.recipe?.cuisine
    if (cuisine && cuisine !== 'General') counts.set(cuisine, (counts.get(cuisine) || 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([cuisine]) => cuisine)
}

// Back to the feed shows it as you left it: same tab, filters, posts and
// columns. So useMainScrollMemory lands on the same card. One entry per place
// in the browser history (location.key).
const VISITS_MAX = 10
const visits = new Map()

function rememberVisit(key, changes) {
  const visit = { ...visits.get(key), ...changes }
  visits.delete(key) // re-insert so the newest entries are kept
  visits.set(key, visit)
  while (visits.size > VISITS_MAX) visits.delete(visits.keys().next().value)
}

export default function Community() {
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user, token } = useAuth()
  // Set on Back, until another feed is opened
  const [restored, setRestored] = useState(() => {
    const visit = navigationType === 'POP' ? visits.get(location.key) : null
    return visit?.posts && visit.token === token ? visit : null
  })
  const [feedTab, setFeedTab] = useState(restored?.feedTab ?? 'explore') // 'explore' | 'trending' | 'following' | 'foryou'
  const [posts, setPosts] = useState(restored?.posts ?? [])
  const [loading, setLoading] = useState(!restored)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0) // goes up on "Try again"
  const [selectedCuisine, setSelectedCuisine] = useState(restored?.selectedCuisine ?? 'All')
  const [allCuisines, setAllCuisines] = useState(restored?.allCuisines ?? [])
  const [search, setSearch] = useState(restored?.search ?? '')
  // A post opened from a direct link that is not in the loaded feed
  const [linkedPost, setLinkedPost] = useState(null)
  // Just deleted: never re-fetch it while the popup is closing
  const [deletedPostId, setDeletedPostId] = useState(null)

  // For You infinite scroll. offset = how far the server ranking has been
  // read (not posts.length, so skipped duplicates never repeat an offset).
  const [hasMore, setHasMore] = useState(restored?.hasMore ?? false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState(false)
  const [offset, setOffset] = useState(restored?.offset ?? 0)
  const feedGenRef = useRef(0)          // bumps on tab / token change: older pages are dropped
  const loadingMoreRef = useRef(false)  // blocks a second request in the same frame
  const loadMoreRef = useRef(null)
  const sentinelRef = useRef(null)

  const postIdParam = searchParams.get('post')

  // URL is the source of truth for the popup: ?post=<id> picks the post.
  // It comes from the loaded feed (always the latest likes / edits), or is
  // fetched once when it isn't there (direct link).
  const feedPost = postIdParam ? posts.find((p) => String(p.id) === String(postIdParam)) : null
  const linkedMatches = Boolean(postIdParam && linkedPost && String(linkedPost.id) === String(postIdParam))
  const selectedPost = postIdParam ? (feedPost || (linkedMatches ? linkedPost : null)) : null
  const needsFetch = Boolean(
    postIdParam && !feedPost && !linkedMatches && String(postIdParam) !== String(deletedPostId)
  )

  useEffect(() => {
    if (!needsFetch) return
    let isCancelled = false
    getPostById(postIdParam)
      .then((data) => {
        if (!isCancelled) setLinkedPost(data)
      })
      .catch(() => {
        if (isCancelled) return
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev)
          next.delete('post')
          return next
        }, { replace: true })
      })
    return () => {
      isCancelled = true
    }
  }, [needsFetch, postIdParam, token, setSearchParams])

  const handlePostClick = (post) => {
    const newParams = new URLSearchParams(searchParams)
    newParams.set('post', String(post.id))
    setSearchParams(newParams)
  }

  // Next / previous post in the popup. replace: true, so one browser Back
  // still closes the popup instead of stepping through every post viewed.
  const goToPost = (post) => {
    if (!post) return
    const newParams = new URLSearchParams(searchParams)
    newParams.set('post', String(post.id))
    setSearchParams(newParams, { replace: true })
  }

  const handleClosePopup = () => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1)
    } else {
      navigate('/community', { replace: true })
    }
  }

  // Tab or login changed, or "Try again": show the skeleton and reset paging during render
  // (React's "reset state when a value changes" pattern)
  const feedKey = `${feedTab}|${token || ''}|${attempt}`
  const [shownFeedKey, setShownFeedKey] = useState(feedKey)
  if (feedKey !== shownFeedKey) {
    setShownFeedKey(feedKey)
    setRestored(null)
    setLoading(true)
    setError(false)
    setLoadingMore(false)
    setLoadMoreError(false)
    setHasMore(false)
    setOffset(0)
  }

  // Another tab, cuisine or search is a new list, so it starts at the top.
  // Compared with the last list, so Back to this page keeps its place.
  const listKey = `${feedKey}|${selectedCuisine}|${search}`
  const shownListRef = useRef(listKey)
  useLayoutEffect(() => {
    if (shownListRef.current === listKey) return
    shownListRef.current = listKey
    document.querySelector('main')?.scrollTo(0, 0)
  }, [listKey])

  useEffect(() => {
    if (loading || error) return
    rememberVisit(location.key, { token, feedTab, selectedCuisine, search, posts, allCuisines, hasMore, offset })
  }, [location.key, loading, error, token, feedTab, selectedCuisine, search, posts, allCuisines, hasMore, offset])
  const rememberColumns = useCallback(
    (columns) => rememberVisit(location.key, { listKey, columns }),
    [location.key, listKey]
  )

  useEffect(() => {
    feedGenRef.current += 1
    loadingMoreRef.current = false
    if (restored) return // the posts are already there
    let fetcher
    if (feedTab === 'trending') {
      fetcher = getTrendingPosts().then(res => res.data)
    } else if (feedTab === 'following') {
      fetcher = getFollowingPosts().then(res => res.data)
    } else if (feedTab === 'foryou') {
      fetcher = getPersonalizedPostFeed(token, 0, FOR_YOU_PAGE_SIZE).then(res => res.data)
    } else {
      fetcher = getCommunityFeed()
    }

    let cancelled = false
    fetcher
      .then((d) => {
        if (cancelled) return
        setPosts(d)
        if (feedTab === 'foryou') {
          const count = Array.isArray(d) ? d.length : 0
          setOffset(count)
          setHasMore(count >= FOR_YOU_PAGE_SIZE)
        }
      })
      .catch(() => {
        if (cancelled) return
        setPosts([]) // not the posts of the previous tab
        setError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [feedTab, token, attempt, restored])

  // Next For You page: append, skip posts already shown, drop the response
  // if the tab or token changed meanwhile
  const loadMore = async () => {
    if (feedTab !== 'foryou' || loading || !hasMore || loadingMoreRef.current) return
    const gen = feedGenRef.current
    const start = offset
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(false)
    try {
      const res = await getPersonalizedPostFeed(token, start, FOR_YOU_PAGE_SIZE)
      if (gen !== feedGenRef.current) return
      const page = Array.isArray(res.data) ? res.data : []
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id))
        return [...prev, ...page.filter((p) => !seen.has(p.id))]
      })
      setOffset(start + page.length)
      if (page.length < FOR_YOU_PAGE_SIZE) setHasMore(false)
    } catch {
      if (gen === feedGenRef.current) setLoadMoreError(true)
    } finally {
      if (gen === feedGenRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }

  // The observer always calls the latest loadMore
  useEffect(() => {
    loadMoreRef.current = loadMore
  })

  // Load the next page well before the sentinel scrolls into <main>.
  // Re-created after each page, so it fires again if the sentinel is still
  // in range (e.g. a filter hides most of the new posts).
  useEffect(() => {
    if (feedTab !== 'foryou' || loading || loadingMore || !hasMore || loadMoreError) return
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMoreRef.current?.()
      },
      { root: document.querySelector('main'), rootMargin: '1500px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [feedTab, loading, loadingMore, hasMore, loadMoreError, offset])

  const handlePostUpdated = (updatedPost, deletedPostId) => {
    if (deletedPostId) {
      // The only place that closes the popup after a delete: one Back step
      // (or replace to /community when there is no history)
      const wasOpen = selectedPost && selectedPost.id === deletedPostId
      setDeletedPostId(deletedPostId)
      setPosts(prev => prev.filter(p => p.id !== deletedPostId))
      setLinkedPost(prev => (prev && prev.id === deletedPostId ? null : prev))
      if (wasOpen) handleClosePopup()
      return
    }
    setPosts(prev => prev.map(p => p.id === updatedPost.id ? updatedPost : p))
    // A direct-link post is not in posts: update it too
    setLinkedPost(prev => (prev && prev.id === updatedPost.id ? { ...prev, ...updatedPost } : prev))
  }

  const handleLikeToggle = async (postId) => {
    if (!token) {
      navigate('/login')
      return
    }
    try {
      const res = await toggleLikePost(postId)
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, is_liked: res.data.liked, likes_count: res.data.likes_count }
            : p
        )
      )
      // The popup reads from posts; a direct-link post lives in linkedPost
      setLinkedPost((prev) =>
        prev && prev.id === postId
          ? { ...prev, is_liked: res.data.liked, likes_count: res.data.likes_count }
          : prev
      )
    } catch (err) {
      console.error('Error toggling like:', err)
    }
  }

  const handleAuthorClick = (author) => {
    const isOwn = (user?.id && Number(user.id) === Number(author.id)) ||
                  (user?.username && user.username === author.username)
    navigate(isOwn ? '/profile' : `/users/${author.id}`)
  }

  // The cards always get the same functions (which call the latest ones),
  // so opening or closing the popup does not draw every card again
  const cardActionsRef = useRef({})
  useEffect(() => {
    cardActionsRef.current = { open: handlePostClick, like: handleLikeToggle, author: handleAuthorClick }
  })
  const openCard = useCallback((post) => cardActionsRef.current.open(post), [])
  const likeCard = useCallback((postId) => cardActionsRef.current.like(postId), [])
  const openAuthor = useCallback((author) => cardActionsRef.current.author(author), [])

  // For You loads page by page, so its buttons can't come from the loaded posts
  useEffect(() => {
    if (feedTab !== 'foryou') return
    let cancelled = false
    getPostCuisines()
      .then((d) => { if (!cancelled) setAllCuisines(d) })
      .catch(() => {}) // then the buttons come from the loaded posts
    return () => { cancelled = true }
  }, [feedTab])

  // The chosen cuisine stays visible when another tab has no posts for it
  const cuisineFilters = useMemo(() => {
    const cuisines = feedTab === 'foryou' && allCuisines.length ? allCuisines : cuisinesIn(posts)
    const missing = selectedCuisine !== 'All' && !cuisines.includes(selectedCuisine)
    return ['All', ...cuisines, ...(missing ? [selectedCuisine] : [])]
  }, [feedTab, allCuisines, posts, selectedCuisine])

  // Filter posts
  const filtered = useMemo(() => {
    return posts.filter((p) => {
      const matchCuisine = selectedCuisine === 'All' || p.recipe?.cuisine === selectedCuisine
      const matchSearch = !search ||
        p.recipe?.title?.toLowerCase().includes(search.toLowerCase()) ||
        p.caption?.toLowerCase().includes(search.toLowerCase()) ||
        p.posted_by?.username?.toLowerCase().includes(search.toLowerCase())
      return matchCuisine && matchSearch
    })
  }, [posts, selectedCuisine, search])

  const isFiltering = Boolean(search) || selectedCuisine !== 'All'
  // For You keeps loading pages until something fits the filter
  const stillLooking = feedTab === 'foryou' && hasMore && !loadMoreError

  // Where the open post sits in the visible feed (-1: opened from a direct
  // link and not in this list, so no arrows)
  const selectedIndex = selectedPost
    ? filtered.findIndex((p) => String(p.id) === String(selectedPost.id))
    : -1

  return (
    <div className="min-h-screen bg-[#fff8f6]">
      {/* ── Slim 2-row sticky header ───────────────────────────── */}
      <div className="sticky top-0 z-30 bg-[#fff8f6] border-b border-[#f7ddd5] py-2 px-4 sm:px-6 lg:px-8">
        <div className="max-w-[1600px] mx-auto w-full flex flex-col gap-1.5 sm:gap-2">
          {/* Row 1: Left tabs, Center search, Right post */}
          <div className="flex items-center justify-between gap-3 sm:gap-6">
            {/* Social Feed Switcher Tabs */}
            <div className="flex items-center gap-4 sm:gap-6 overflow-x-auto scrollbar-none flex-shrink-0">
              <button
                type="button"
                onClick={() => setFeedTab('explore')}
                className={`pb-1 sm:pb-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  feedTab === 'explore'
                    ? 'text-[#261814] border-b-2 border-[#FF6B35]'
                    : 'text-[#8d7168] hover:text-[#261814] border-b-2 border-transparent'
                }`}
              >
                Explore
              </button>
              <button
                type="button"
                onClick={() => setFeedTab('trending')}
                className={`pb-1 sm:pb-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  feedTab === 'trending'
                    ? 'text-[#261814] border-b-2 border-[#FF6B35]'
                    : 'text-[#8d7168] hover:text-[#261814] border-b-2 border-transparent'
                }`}
              >
                Trending
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!token) {
                    navigate('/login')
                    return
                  }
                  setFeedTab('following')
                }}
                className={`pb-1 sm:pb-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  feedTab === 'following'
                    ? 'text-[#261814] border-b-2 border-[#FF6B35]'
                    : 'text-[#8d7168] hover:text-[#261814] border-b-2 border-transparent'
                }`}
              >
                Following
              </button>
              {user && (
                <button
                  type="button"
                  onClick={() => setFeedTab('foryou')}
                  className={`pb-1 sm:pb-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    feedTab === 'foryou'
                      ? 'text-[#261814] border-b-2 border-[#FF6B35]'
                      : 'text-[#8d7168] hover:text-[#261814] border-b-2 border-transparent'
                  }`}
                >
                  For You
                </button>
              )}
            </div>

            {/* Search bar — flexibly centered */}
            <div className="flex-1 max-w-xl mx-2 sm:mx-4">
              <div className="relative w-full">
                <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8d7168] pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  id="community-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search recipes, tags..."
                  className="w-full pl-10 pr-8 py-2 bg-white border border-[#e1bfb5] text-xs sm:text-sm text-[#261814] placeholder-[#8d7168]/70 rounded-full focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/15 transition-all shadow-2xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8d7168] hover:text-[#FF6B35] transition-colors"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            {/* Post button */}
            <button
              id="community-post-btn"
              type="button"
              onClick={() => navigate('/post')}
              className="flex items-center gap-1.5 bg-[#FF6B35] hover:bg-[#e55928] text-white text-xs sm:text-sm font-semibold px-4 py-2 rounded-full shadow-xs hover:shadow active:scale-95 transition-all duration-150 cursor-pointer whitespace-nowrap flex-shrink-0"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              <span>Post</span>
            </button>
          </div>

          {/* Row 2: Cuisine filter chips — horizontal scroll */}
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto py-0.5 scrollbar-none">
            {cuisineFilters.map((cuisine) => {
              const isSelected = selectedCuisine === cuisine
              return (
                <button
                  key={cuisine}
                  id={`filter-${cuisine.toLowerCase()}`}
                  type="button"
                  onClick={() => setSelectedCuisine(cuisine)}
                  aria-pressed={isSelected}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-all duration-150 cursor-pointer whitespace-nowrap flex-shrink-0 ${
                    isSelected
                      ? 'bg-[#261814] text-white border border-[#261814]'
                      : 'bg-white text-[#594139] border border-[#e1bfb5] hover:border-[#261814]'
                  }`}
                >
                  {cuisine}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* ── Feed content ─────────────────────────────────────────── */}
      <div className="max-w-[1600px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-4">

        {/* Error state: retries the tab that is open */}
        {error && (
          <div role="alert" className="rounded-2xl border border-[#f7ddd5] bg-white px-6 py-8 text-center">
            <p className="text-[15px] font-semibold text-[#261814]">Couldn't load the feed.</p>
            <p className="text-sm text-[#8d7168] mt-1">Please check your connection and try again.</p>
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`btn-primary w-auto mx-auto px-6 mt-4 ${FOCUS_RING}`}>
              Try again
            </button>
          </div>
        )}

        {/* Empty state */}
        {!loading && !error && !stillLooking && filtered.length === 0 && (
          <div className="text-center py-20 space-y-4">
            <div className="w-20 h-20 rounded-full bg-[#ffe9e3] flex items-center justify-center mx-auto text-4xl">
              {isFiltering ? '🔍' : feedTab === 'foryou' ? '✨' : feedTab === 'following' ? '👥' : '🍽️'}
            </div>
            <h3 className="text-lg font-bold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
              {isFiltering
                ? 'No posts match your filter'
                : feedTab === 'foryou'
                ? 'Save or like some recipes to get a personalised feed.'
                : feedTab === 'following'
                ? "No posts from chefs you follow yet"
                : 'No posts yet'}
            </h3>
            <p className="text-sm text-[#8d7168]">
              {isFiltering
                ? 'Try a different cuisine or search term'
                : feedTab === 'foryou'
                ? 'Interact with recipes across ReciLink to train your personal recommendations graph.'
                : feedTab === 'following'
                ? 'Follow more home cooks in the Explore feed to see their delicious creations here!'
                : 'Be the first to share a recipe with the community!'}
            </p>
            {!isFiltering && feedTab !== 'foryou' && (
              <button onClick={() => navigate('/post')} className="btn-primary w-auto px-8 mx-auto">
                Share Your First Recipe
              </button>
            )}
          </div>
        )}

        {/* Cards, and the placeholders while they load */}
        {!error && (loading || stillLooking || filtered.length > 0) && (
          <MasonryGrid
            key={listKey}
            items={loading ? NO_POSTS : filtered}
            hasMore={loading || stillLooking}
            isComplete={!loading && !(feedTab === 'foryou' && hasMore)}
            startColumns={restored?.listKey === listKey ? restored.columns : undefined}
            onColumns={rememberColumns}
            renderItem={(post) => (
              <PostCard
                key={post.id}
                post={post}
                onClick={openCard}
                onLikeToggle={likeCard}
                onAuthorClick={openAuthor}
                paused={Boolean(selectedPost && post.video_url)}
              />
            )}
          />
        )}

        {/* ── For You: infinite scroll ──────────────────────────── */}
        {feedTab === 'foryou' && !loading && !error && (
          <>
            {loadMoreError && (
              <p className="text-center text-[13px] text-[#8d7168] py-6">
                Couldn't load more posts.{' '}
                <button
                  type="button"
                  onClick={() => loadMore()}
                  className="font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35]"
                >
                  Try again
                </button>
              </p>
            )}

            {/* Sentinel stays even when a filter shows 0 posts, so more pages load */}
            {hasMore && !loadMoreError && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
          </>
        )}
      </div>

      {/* ── Post detail modal ─────────────────────────────────────── */}
      {selectedPost && (
        <PostModal
          key={selectedPost.id}
          post={selectedPost}
          onClose={handleClosePopup}
          onPostUpdated={handlePostUpdated}
          onPrev={selectedIndex > 0 ? () => goToPost(filtered[selectedIndex - 1]) : null}
          onNext={selectedIndex >= 0 && selectedIndex < filtered.length - 1 ? () => goToPost(filtered[selectedIndex + 1]) : null}
        />
      )}
    </div>
  )
}
