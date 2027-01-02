import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getPostById, updateRecipePost } from '../api/posts'
import { getRecipeById } from '../api/recipes'
import PageMessage from '../components/PageMessage'
import { updateVisitedPost } from '../utils/feedVisits'
import PostRecipe from './PostRecipe'

const CAPTION_MAX = 280
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

const BackToFeed = () => <Link to="/community" className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>Back to the feed</Link>

// A post about a recipe of someone else, or of the collection: the recipe is
// not yours to change, only what you wrote about it.
function EditCaption({ post, onClose, onSaved }) {
  const before = post.caption || ''
  const [caption, setCaption] = useState(before)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const photo = post.cover_photo_url || post.recipe?.image_url
  const changed = caption.trim() !== before.trim()

  const save = async (e) => {
    e.preventDefault()
    if (!changed || saving) return
    setSaving(true)
    setError(null)
    try {
      onSaved(await updateRecipePost(post.id, { caption: caption.trim() }))
    } catch (err) {
      setError(err.message || 'Could not save. Please try again.')
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="max-w-2xl mx-auto px-4 sm:px-6 py-6">
      <h1 className="text-[28px] font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>Edit caption</h1>
      <p className="text-[15px] text-[#8d7168] mt-1">This recipe isn't yours, so you can only change your caption.</p>

      <div className="flex items-center gap-4 mt-6">
        {photo && <img src={photo} alt="" className="w-20 h-20 rounded-2xl object-cover flex-shrink-0" />}
        <p className="text-base font-semibold text-[#261814] capitalize">{post.recipe?.title}</p>
      </div>

      <label htmlFor="edit-caption" className="block text-sm font-semibold text-[#261814] mt-6 mb-1.5">Caption</label>
      <textarea
        id="edit-caption"
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
        maxLength={CAPTION_MAX}
        rows={4}
        placeholder="Share the story behind this dish"
        className="w-full px-4 py-3 rounded-xl border border-[#e1bfb5] bg-white text-[15px] text-[#261814] placeholder:text-[#8d7168] leading-relaxed resize-none focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30"
      />
      <p className="text-[13px] text-right text-[#8d7168] mt-1.5">{caption.length} / {CAPTION_MAX}</p>
      {error && <p className="text-sm text-[#b42318] mt-3" role="alert">{error}</p>}

      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 mt-6">
        <button type="button" onClick={() => onClose()} className={`h-11 px-5 rounded-full text-sm font-semibold text-[#594139] hover:text-[#261814] hover:bg-[#fff1ed] transition-colors ${FOCUS_RING}`}>
          Cancel
        </button>
        <button type="submit" disabled={!changed || saving} className={`h-11 px-7 rounded-full bg-[#261814] text-white text-sm font-semibold hover:bg-black transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS_RING}`}>
          {saving ? 'Saving...' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}

/** Edit a post: the same form as a new recipe, with everything filled in. */
export default function EditRecipe() {
  const { postId } = useParams()
  const { token, user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [loaded, setLoaded] = useState(null) // { id, post, recipe } or { id, problem }
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!token) return
    let old = false
    const load = async () => {
      try {
        const post = await getPostById(postId)
        // The feed does not send the amounts and the servings
        const { data: recipe } = await getRecipeById(post.recipe.id)
        if (!old) setLoaded({ id: postId, post, recipe })
      } catch (err) {
        const missing = /not found/i.test(err.message || '') || err.response?.status === 404
        if (!old) setLoaded({ id: postId, problem: missing ? 'missing' : 'failed' })
      }
    }
    load()
    return () => { old = true }
  }, [postId, token, attempt])

  // Back to the post it was opened from, in the same place of the feed
  const close = (extra = false) => {
    if (location.state?.fromPost) navigate(extra ? -2 : -1)
    else navigate(`/community?post=${postId}`, { replace: true, state: { fromForm: true } })
  }
  const saved = (post, extra = false) => {
    updateVisitedPost(post)
    close(extra)
  }

  if (!token) {
    return (
      <PageMessage title="Log in to edit your post" text="You can only edit posts from your own account.">
        <Link to="/login" className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>Log in</Link>
      </PageMessage>
    )
  }
  const current = loaded?.id === postId ? loaded : null
  if (!current) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 animate-pulse" aria-label="Loading your recipe">
        <div className="h-8 w-48 rounded-full bg-[#fff1ed]" />
        <div className="h-4 w-72 rounded-full bg-[#fff1ed] mt-3" />
        <div className="h-[420px] rounded-2xl bg-[#fff1ed] mt-8 lg:mr-[22rem]" />
      </div>
    )
  }
  if (current.problem === 'missing') {
    return <PageMessage title="Post not found" text="It may have been deleted."><BackToFeed /></PageMessage>
  }
  if (current.problem) {
    return (
      <PageMessage title="Couldn't open your post" text="Check your connection and try again.">
        <button type="button" onClick={() => { setLoaded(null); setAttempt((n) => n + 1) }} className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>Try again</button>
      </PageMessage>
    )
  }
  const { post, recipe } = current
  if (Number(post.posted_by?.id) !== Number(user?.id)) {
    return <PageMessage title="This isn't your post" text="You can only edit posts from your own account."><BackToFeed /></PageMessage>
  }
  const mine = recipe.source === 'user' && Number(recipe.contributor_id) === Number(user.id)
  return mine
    ? <PostRecipe key={post.id} existing={{ post, recipe }} onClose={close} onSaved={saved} />
    : <EditCaption key={post.id} post={post} onClose={close} onSaved={saved} />
}
