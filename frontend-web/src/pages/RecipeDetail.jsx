import { useState, useEffect } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getRecipeById,
  toggleSaveRecipe,
  isRecipeSaved,
  getComments,
  createComment,
  getSimilarRecipes,
} from '../api/recipes'
import RecipeTile from '../components/RecipeTile'
import { timeAgo, getInitials, avatarColor } from '../components/PostCard'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const COMMENT_MAX = 500

// Ingredient quantities
const cleanName = (text) => String(text || '').toLowerCase().trim().replace(/\s+/g, ' ')
const INTERNAL_NOTE = /not stated|vague|flexible|transcript|needs_review|not filmed|not shown/i
const PLURAL_UNITS = ['cup', 'clove', 'can', 'slice']

function formatNote(note) {
  return String(note || '')
    .replace(/\s*\([^)]*(transcript|not shown|not filmed)[^)]*\)/gi, '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !INTERNAL_NOTE.test(part))
    .join(', ')
}

function formatAmount({ quantity, unit, note }) {
  if (quantity === null || quantity === undefined) return ''
  // With no unit, a note like "1 small box" already says the amount
  if (!unit && /^\d/.test(note || '')) return ''
  const whole = Math.floor(quantity)
  const number = quantity - whole === 0.5 ? `${whole || ''}½` : String(quantity)
  if (!unit) return number
  return `${number} ${unit}${quantity > 1 && PLURAL_UNITS.includes(unit) ? 's' : ''}`
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// Display only: "chicken thigh" -> "Chicken thigh"
const capitalise = (text) => {
  const s = String(text || '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// Longer ingredient lists scroll with the page instead of sticking
const STICKY_MAX_INGREDIENTS = 12

// The main element is the app's scroll container, not the window
function scrollPageToTop() {
  const main = document.querySelector('main')
  if (main) main.scrollTo({ top: 0 })
  window.scrollTo(0, 0)
}

// ── Small pieces ──────────────────────────────────────────────────────────────
function PlateIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 48 48" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <circle cx="24" cy="26" r="14" />
      <circle cx="24" cy="26" r="8" />
      <path strokeLinecap="round" d="M6 8v10M10 8v10M8 18v22M42 8c-3 2-4 6-4 10h4v22" />
    </svg>
  )
}

function Avatar({ username, size = 'w-7 h-7 text-[10px]' }) {
  return (
    <span className={`${size} rounded-full bg-gradient-to-br ${avatarColor(username)} flex items-center justify-center text-white font-bold flex-shrink-0`}>
      {getInitials(username)}
    </span>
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

export default function RecipeDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user, token } = useAuth()

  const [recipe, setRecipe] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [imgError, setImgError] = useState(false)

  // Social states
  const [isSaved, setIsSaved] = useState(false)
  const [savesCount, setSavesCount] = useState(0)

  // Cooking helpers (local only, not saved)
  const [haveItems, setHaveItems] = useState(() => new Set())
  const [doneSteps, setDoneSteps] = useState(() => new Set())

  // Comments
  const [comments, setComments] = useState([])
  const [commentsLoaded, setCommentsLoaded] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [sending, setSending] = useState(false)
  const [commentError, setCommentError] = useState('')

  // More like this: null while loading, [] hides the section
  const [similar, setSimilar] = useState(null)

  // error: null, 'not_found' (404) or 'failed' (network or server problem)
  // attempt goes up on "Try Again", which runs the fetch below again (FR25)
  const [attempt, setAttempt] = useState(0)

  // New recipe in the URL (e.g. a "More like this" tile): reset per-recipe
  // state during render, as React recommends for "reset state on prop change"
  const [shownId, setShownId] = useState(id)
  if (id !== shownId) {
    setShownId(id)
    setHaveItems(new Set())
    setDoneSteps(new Set())
    setNewComment('')
    setCommentError('')
    setImgError(false)
    setComments([])
    setCommentsLoaded(false)
    setSimilar(null)
  }

  // Jump to the top when the recipe changes
  useEffect(() => {
    scrollPageToTop()
  }, [id])

  useEffect(() => {
    const fetchRecipe = async () => {
      setLoading(true)
      setError(null)
      try {
        const [recipeRes, savedRes] = await Promise.all([
          getRecipeById(id),
          isRecipeSaved(id).catch(() => ({ data: { saved: false } }))
        ])
        setRecipe(recipeRes.data)
        setSavesCount(recipeRes.data.saves_count || 0)
        setIsSaved(savedRes.data.saved)
      } catch (err) {
        setRecipe(null)
        setError(err?.response?.status === 404 ? 'not_found' : 'failed')
      } finally {
        setLoading(false)
      }
    }
    fetchRecipe()
  }, [id, attempt])

  // Comments and similar recipes load on their own; failures stay quiet
  useEffect(() => {
    let cancelled = false

    getComments(id)
      .then((res) => { if (!cancelled) setComments(res.data || []) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setCommentsLoaded(true) })

    getSimilarRecipes(id, 8)
      .then((res) => {
        if (cancelled) return
        const list = Array.isArray(res.data) ? res.data : []
        setSimilar(list.filter((r) => String(r.id) !== String(id)))
      })
      .catch(() => { if (!cancelled) setSimilar([]) })

    return () => { cancelled = true }
  }, [id, attempt])

  const isOwnUser = (userId, username) =>
    (user?.id && Number(user.id) === Number(userId)) ||
    (user?.username && username && user.username === username)

  const profileLink = (userId, username) =>
    isOwnUser(userId, username) ? '/profile' : `/users/${userId}`

  const handleBack = () => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1)
    else navigate('/')
  }

  const handleToggleSave = async () => {
    if (!token) {
      navigate('/login')
      return
    }
    try {
      const res = await toggleSaveRecipe(id)
      setIsSaved(res.data.saved)
      setSavesCount(res.data.saves_count)
    } catch (err) {
      if (err?.response?.status === 401) navigate('/login')
    }
  }

  const handleGrocerySuggestions = () => {
    // Pass ingredients to grocery page via state
    navigate('/grocery', { state: { ingredients: recipe.ingredients } })
  }

  const toggleInSet = (setter, key) =>
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const handlePostComment = async (e) => {
    e.preventDefault()
    const content = newComment.trim()
    if (!content || sending) return
    setSending(true)
    setCommentError('')
    try {
      const res = await createComment(id, content)
      setComments((prev) => [...prev, res.data])
      setNewComment('')
    } catch (err) {
      const detail = err?.response?.data?.detail
      setCommentError(typeof detail === 'string' && detail ? detail : 'Could not post your comment. Please try again.')
    } finally {
      setSending(false)
    }
  }

  // ── Loading skeleton ────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 sm:py-6 animate-pulse">
        <div className="h-72 bg-[#fde3db] rounded-3xl mb-6" />
        <div className="h-8 bg-[#fde3db] rounded w-1/2 mb-3" />
        <div className="h-4 bg-[#fde3db] rounded w-1/3 mb-6" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="h-64 bg-[#fde3db] rounded-2xl" />
          <div className="h-64 bg-[#fde3db] rounded-2xl" />
        </div>
      </div>
    )
  }

  // ── Error state ─────────────────────────────────────────────────────────────
  if (error === 'failed') {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 text-center">
        <h2 className="text-xl font-bold text-[#261814] mb-2">Couldn't load this recipe</h2>
        <p className="text-[#8d7168] mb-6">Please check your connection and try again.</p>
        <div className="flex gap-3 justify-center">
          <button onClick={() => setAttempt((a) => a + 1)} className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>
            Try Again
          </button>
          <button onClick={() => navigate('/')} className={`btn-outline w-auto px-6 ${FOCUS_RING}`}>
            Back to Home
          </button>
        </div>
      </div>
    )
  }

  if (error || !recipe) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 text-center">
        <h2 className="text-xl font-bold text-[#261814] mb-2">Recipe Not Found</h2>
        <p className="text-[#8d7168] mb-6">This recipe may have been removed or doesn't exist.</p>
        <div className="flex justify-center">
          <button onClick={() => navigate('/')} className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>
            Back to Home
          </button>
        </div>
      </div>
    )
  }

  const totalTime = (recipe.prep_time || 0) + (recipe.cook_time || 0)
  const kicker = [recipe.cuisine, recipe.difficulty].filter(Boolean).join(' · ')
  const facts = [
    recipe.prep_time > 0 && { label: 'Prep', value: `${recipe.prep_time} min` },
    recipe.cook_time > 0 && { label: 'Cook', value: `${recipe.cook_time} min` },
    totalTime > 0 && { label: 'Total', value: `${totalTime} min` },
    recipe.servings > 0 && { label: 'Serves', value: recipe.servings },
  ].filter(Boolean)
  const ingredients = recipe.ingredients || []
  const steps = recipe.steps || []
  const hasImage = Boolean(recipe.image_url) && !imgError
  const commentCount = commentsLoaded ? comments.length : (recipe.comments_count || 0)

  return (
    <div className="bg-white min-h-screen">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">

        {/* ── Top bar ────────────────────────────────────────────────── */}
        <button
          type="button"
          onClick={handleBack}
          className={`inline-flex items-center gap-1.5 text-sm font-medium text-[#8d7168] hover:text-[#FF6B35] transition-colors rounded mb-6 ${FOCUS_RING}`}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
          </svg>
          Back
        </button>

        {/* ── Hero ───────────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          <div className="lg:col-span-7">
            {hasImage ? (
              <img
                src={recipe.image_url}
                alt={recipe.title}
                className="w-full aspect-[4/3] object-cover rounded-2xl"
                onError={() => setImgError(true)}
              />
            ) : (
              <div
                role="img"
                aria-label={`${recipe.title} (no photo)`}
                className="w-full aspect-[4/3] rounded-2xl bg-[#fff1ed] flex items-center justify-center text-[#e1bfb5]"
              >
                <PlateIcon className="w-20 h-20" />
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-5">
            {kicker && (
              <p className="text-xs uppercase tracking-wide text-[#8d7168] font-medium">{kicker}</p>
            )}

            <h1
              className="text-3xl lg:text-4xl font-extrabold text-[#261814] leading-tight"
              style={{ fontFamily: 'Plus Jakarta Sans' }}
            >
              {recipe.title}
            </h1>

            {/* Byline */}
            {recipe.contributor_id ? (
              <Link
                to={profileLink(recipe.contributor_id, recipe.contributor_username)}
                className={`inline-flex items-center gap-2 text-sm text-[#594139] hover:text-[#FF6B35] transition-colors rounded ${FOCUS_RING}`}
              >
                <Avatar username={recipe.contributor_username} />
                <span>
                  by <span className="font-semibold">@{recipe.contributor_username || `user${recipe.contributor_id}`}</span>
                </span>
              </Link>
            ) : recipe.source === 'dataset' ? (
              <p className="text-sm text-[#8d7168]">From the ReciLink collection</p>
            ) : null}

            {recipe.description && (
              <p className="text-[15px] leading-relaxed text-[#594139]">{recipe.description}</p>
            )}

            {facts.length > 0 && (
              <div className="flex flex-wrap divide-x divide-[#f7ddd5] py-1">
                {facts.map((f) => <Fact key={f.label} label={f.label} value={f.value} />)}
              </div>
            )}

            {recipe.tags?.length > 0 && (
              <p className="text-xs text-[#8d7168] leading-relaxed">
                {recipe.tags.map((t) => `#${t}`).join(' ')}
              </p>
            )}

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleToggleSave}
                aria-pressed={isSaved}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold transition-colors ${FOCUS_RING} ${
                  isSaved
                    ? 'bg-[#261814] text-white hover:bg-black'
                    : 'bg-white text-[#261814] ring-1 ring-inset ring-[#f7ddd5] hover:bg-gray-50'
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

              <button
                type="button"
                onClick={handleGrocerySuggestions}
                className={`inline-flex items-center px-5 py-2.5 rounded-full text-sm font-semibold bg-white text-[#261814] ring-1 ring-inset ring-[#f7ddd5] hover:bg-gray-50 transition-colors ${FOCUS_RING}`}
              >
                Add to grocery list
              </button>

              {recipe.source_url && (
                <a
                  href={recipe.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1 text-sm font-medium text-[#594139] underline underline-offset-4 decoration-[#f7ddd5] hover:text-[#FF6B35] hover:decoration-[#FF6B35] transition-colors rounded ${FOCUS_RING}`}
                >
                  Original video
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H18v4.5M18 6l-7.5 7.5M16.5 13.5V18a1.5 1.5 0 01-1.5 1.5H6A1.5 1.5 0 014.5 18V9A1.5 1.5 0 016 7.5h4.5" />
                  </svg>
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* ── Recipe body ────────────────────────────────────────────── */}
        <div className="mt-12 pt-10 border-t border-[#f7ddd5] grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">

          {/* Ingredients */}
          <section
            className={`lg:col-span-4 self-start ${ingredients.length <= STICKY_MAX_INGREDIENTS ? 'lg:sticky lg:top-6' : ''}`}
            aria-labelledby="ingredients-heading"
          >
            <div className="flex items-baseline gap-2">
              <h2 id="ingredients-heading" className="text-lg font-bold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
                Ingredients
              </h2>
              <span className="text-sm text-[#8d7168]">{plural(ingredients.length, 'item')}</span>
            </div>
            {recipe.servings > 0 && (
              <p className="text-sm text-[#8d7168] mt-1">For {recipe.servings} servings</p>
            )}
            <p className="text-xs text-[#8d7168] mt-1">Tick what you already have.</p>

            <ul className="mt-5 divide-y divide-[#f7ddd5]">
              {ingredients.map((ingredient, i) => {
                // Only use the quantity if it still belongs to this ingredient
                const detail = recipe.ingredient_details?.find((d) => cleanName(d.name) === cleanName(ingredient))
                const amount = detail ? formatAmount(detail) : ''
                const note = detail ? formatNote(detail.note) : ''
                const checked = haveItems.has(i)
                const inputId = `ingredient-${i}`
                return (
                  <li key={i}>
                    <label htmlFor={inputId} className="flex items-start gap-3 py-3 cursor-pointer select-none">
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleInSet(setHaveItems, i)}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#FF6B35] peer-focus-visible:ring-offset-2 ${
                          checked ? 'bg-[#261814] text-white' : 'ring-1 ring-inset ring-[#e1bfb5] bg-white'
                        }`}
                      >
                        {checked && (
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className={`text-[15px] ${checked ? 'text-[#8d7168] line-through' : 'text-[#261814]'}`}>
                          {capitalise(ingredient)}
                        </span>
                        {note && <span className="block text-xs text-[#8d7168] mt-0.5">{note}</span>}
                      </span>
                      {amount && (
                        <span className={`text-sm tabular-nums whitespace-nowrap text-right ${checked ? 'text-[#8d7168]' : 'text-[#594139] font-medium'}`}>
                          {amount}
                        </span>
                      )}
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>

          {/* Steps */}
          <section className="lg:col-span-8" aria-labelledby="steps-heading">
            <div className="flex items-baseline gap-2">
              <h2 id="steps-heading" className="text-lg font-bold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
                Steps
              </h2>
              <span className="text-sm text-[#8d7168]">{plural(steps.length, 'step')}</span>
            </div>
            <p className="text-xs text-[#8d7168] mt-1">Tap a step to mark it done.</p>

            <ol className="mt-6 space-y-6">
              {steps.map((step, i) => {
                const done = doneSteps.has(i)
                return (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => toggleInSet(setDoneSteps, i)}
                      aria-pressed={done}
                      className={`w-full flex gap-4 text-left rounded-lg ${FOCUS_RING}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-10 flex-shrink-0 text-2xl font-extrabold leading-none tabular-nums ${done ? 'text-[#e1bfb5]' : 'text-[#E0531F]'}`}
                        style={{ fontFamily: 'Plus Jakarta Sans' }}
                      >
                        {i + 1}
                      </span>
                      <span className={`text-[15px] leading-relaxed transition-colors ${done ? 'text-[#8d7168]' : 'text-[#261814]'}`}>
                        <span className="sr-only">Step {i + 1}: </span>
                        {step}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </section>
        </div>

        {/* ── Comments ───────────────────────────────────────────────── */}
        <section className="mt-12 pt-10 border-t border-[#f7ddd5]" aria-labelledby="comments-heading">
          <div className="max-w-3xl">
            <div className="flex items-baseline gap-2">
              <h2 id="comments-heading" className="text-lg font-bold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
                Comments
              </h2>
              <span className="text-sm text-[#8d7168]">{commentCount}</span>
            </div>

            {commentsLoaded && comments.length === 0 ? (
              <p className="text-sm text-[#8d7168] mt-4">No comments yet. Share a tip or a variation you tried.</p>
            ) : (
              <ul className="mt-5 space-y-5">
                {comments.map((c) => (
                  <li key={c.id} className="flex gap-3">
                    <Avatar username={c.username} size="w-8 h-8 text-[11px]" />
                    <div className="min-w-0">
                      <p className="text-sm">
                        <Link
                          to={profileLink(c.user_id, c.username)}
                          className={`font-semibold text-[#261814] hover:text-[#FF6B35] transition-colors rounded ${FOCUS_RING}`}
                        >
                          {c.username || 'User'}
                        </Link>
                        <span className="text-xs text-[#8d7168] ml-2">{timeAgo(c.created_at)}</span>
                      </p>
                      <p className="text-[15px] text-[#594139] leading-relaxed mt-0.5 whitespace-pre-line break-words">
                        {c.content}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {token ? (
              <form onSubmit={handlePostComment} className="mt-6">
                <label htmlFor="new-comment" className="sr-only">Add a comment</label>
                <textarea
                  id="new-comment"
                  rows={2}
                  maxLength={COMMENT_MAX}
                  value={newComment}
                  onChange={(e) => setNewComment(e.target.value)}
                  placeholder="Add a comment"
                  className="input-field resize-y"
                />
                <div className="flex items-center gap-3 mt-3">
                  <button
                    type="submit"
                    disabled={!newComment.trim() || sending}
                    className={`btn-primary w-auto px-5 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${FOCUS_RING}`}
                  >
                    {sending ? 'Posting...' : 'Post'}
                  </button>
                  {commentError && <p role="alert" className="text-sm text-red-600">{commentError}</p>}
                </div>
              </form>
            ) : (
              <p className="text-sm text-[#8d7168] mt-6">
                <Link to="/login" className={`font-semibold text-[#261814] underline underline-offset-4 decoration-[#f7ddd5] hover:text-[#FF6B35] rounded ${FOCUS_RING}`}>
                  Log in to comment
                </Link>
              </p>
            )}
          </div>
        </section>

        {/* ── More like this ─────────────────────────────────────────── */}
        {similar !== null && similar.length === 0 ? null : (
          <section className="mt-12 pt-10 border-t border-[#f7ddd5]" aria-labelledby="similar-heading">
            <h2 id="similar-heading" className="text-lg font-bold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>
              More like this
            </h2>
            <p className="text-sm text-[#8d7168] mt-1">Recipes that share the most ingredients with this one.</p>

            <div className="mt-6 columns-2 md:columns-3 xl:columns-4 gap-4">
              {similar === null
                ? [1, 2, 3, 4].map((n) => (
                  <div key={n} className="break-inside-avoid mb-5 animate-pulse" aria-hidden="true">
                    <div className={`w-full rounded-2xl bg-[#fff1ed] ${n % 2 === 0 ? 'h-56' : 'h-40'}`} />
                    <div className="h-3.5 bg-[#fff1ed] rounded-full w-3/4 mt-2" />
                  </div>
                ))
                : similar.map((r) => (
                  <div key={r.id} className="break-inside-avoid mb-5">
                    <RecipeTile recipe={r} onClick={() => navigate(`/recipes/${r.id}`)} />
                  </div>
                ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
