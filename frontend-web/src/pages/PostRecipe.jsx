import { useState, useRef, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { createRecipePost, updateRecipePost, uploadMedia } from '../api/posts'
import { checkIngredients } from '../api/recipes'
import PostCard from '../components/PostCard'
import ConfirmDialog from '../components/ConfirmDialog'
import IngredientInput from '../components/IngredientInput'
import { suggestTags } from '../utils/foodTags'
import { fromRows, toForm } from '../utils/editRecipe'

const CUISINES = [
  'Malaysian', 'Chinese', 'Indian', 'Indonesian', 'Thai', 'Japanese', 'Korean', 'Vietnamese',
  'Western', 'Italian', 'American', 'Middle Eastern', 'Fusion', 'Other'
]

const DIFFICULTY_OPTIONS = ['Easy', 'Medium', 'Hard']

const UNITS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'clove', 'piece', 'slice', 'can', 'pinch']

const STEPS = [
  { id: 'media', label: 'Photo or video', title: 'Photo or video', helper: 'Start with how your dish looks, then give it a name.' },
  { id: 'details', label: 'Details', title: 'Details', helper: 'Cuisine, difficulty and timing help people find your recipe.' },
  { id: 'ingredients', label: 'Ingredients', title: 'Ingredients', helper: 'One ingredient per row. Put amounts in the Amount and Unit boxes.' },
  { id: 'steps', label: 'Steps', title: 'Steps', helper: 'Walk people through it, one step at a time.' },
]

const CAPTION_MAX = 280

// ── Shared styles (quiet form, like Settings) ────────────────────────────────
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const INPUT = 'w-full h-11 px-4 rounded-xl border border-[#e1bfb5] bg-white text-[15px] text-[#261814] placeholder:text-[#8d7168] focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30'
const TEXTAREA = 'w-full px-4 py-3 rounded-xl border border-[#e1bfb5] bg-white text-[15px] text-[#261814] placeholder:text-[#8d7168] leading-relaxed focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30'
const ICON_BTN = `w-9 h-9 rounded-full flex items-center justify-center text-[#8d7168] hover:text-[#261814] hover:bg-[#fff1ed] transition-colors flex-shrink-0 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent ${FOCUS_RING}`
const TEXT_BTN = `inline-flex items-center gap-1.5 h-9 text-sm font-semibold text-[#261814] hover:text-[#FF6B35] rounded transition-colors ${FOCUS_RING}`
const NAME_BTN = `font-semibold text-[#C2410C] underline underline-offset-4 decoration-[#e1bfb5] hover:decoration-[#C2410C] rounded ${FOCUS_RING}`
// Ingredient rows: one grid for the header and every row (Name | Amount | Unit | remove).
// Below sm the Name spans the first line, then Amount | Unit | remove.
const ING_GRID = 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] sm:grid-cols-[minmax(0,1fr)_6.5rem_7.5rem_2.5rem] gap-3 items-center'
const ING_INPUT = 'w-full min-w-0 h-11 rounded-xl border border-[#e1bfb5] bg-white px-3 text-[15px] text-[#261814] placeholder:text-[#8d7168] focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30'

// Stable keys for ingredient and step rows
let rowSeq = 0
const newIngredientRow = () => ({ id: ++rowSeq, name: '', amount: '', unit: '' })
const newStepRow = () => ({ id: ++rowSeq, text: '' })

const startsWithNumber = (text) => /^\s*\d/.test(text)

// Validation: a value needs real letters, not only numbers or symbols.
// \p{L} matches letters in any script (Malay, Chinese, Tamil...).
const hasLetters = (text) => /\p{L}/u.test(text)
// An ingredient name like "200g" or "2 cups" is only an amount: drop a
// leading number and a known unit word, then the rest needs letters.
const LEADING_AMOUNT = /^\s*[\d.,/\s-]+(?:(?:g|gm|grams?|kg|ml|l|litres?|liters?|tsp|tbsp|cups?|cloves?|pieces?|pcs|slices?|cans?|pinch(?:es)?|oz|lbs?)\b)?/i
const LINK = /https?:|www\.|@/i
const isIngredientNameOk = (name) => hasLetters(name.replace(LEADING_AMOUNT, '')) && !LINK.test(name)
const INGREDIENT_MAX = 60
// The spelling check of a row, if it is for the name that is in it now
const spellingOf = (row) => (row.check?.name === row.name.trim() ? row.check : null)
const needsALook = (check) => Boolean(check) && !check.known
const isStepTextOk = (text) => hasLetters(text) && text.trim().length >= 3
const MAIN_BTN = 'h-11 px-7 rounded-full bg-[#261814] text-white text-sm font-semibold hover:bg-black transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#261814] w-full sm:w-auto'
const QUIET_BTN = 'h-11 px-4 rounded-full text-sm font-semibold text-[#594139] hover:text-[#261814] hover:bg-[#fff1ed] transition-colors flex-1 sm:flex-none'
const ERROR_TEXT = 'text-[13px] text-[#b42318]'
const INVALID = '!border-[#b42318] focus:!ring-[#b42318]/20'
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// ── Small pieces ──────────────────────────────────────────────────────────────
function Field({ label, htmlFor, required, helper, children }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-sm font-semibold text-[#261814]">{label}</label>
        {required && <span className="text-[13px] text-[#8d7168]">Required</span>}
      </div>
      {children}
      {helper && <p className="text-[13px] text-[#8d7168]">{helper}</p>}
    </div>
  )
}

function XIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
    </svg>
  )
}

// Grows with its content
function autoGrow(el) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

const EMPTY_FORM = {
  title: '', description: '', cuisine: '', customCuisine: '', difficulty: 'Medium', prepTime: '', cookTime: '',
  servings: 4, ingredients: [], steps: [], tags: [], caption: '', videoUrl: null, coverUrl: null,
}

/**
 * New recipe, or with existing ({ post, recipe }) the same form to edit one.
 * onClose(extra) and onSaved(post, extra) leave the edit page. extra: the leave
 * guard has one more history entry in place.
 */
export default function PostRecipe({ existing = null, onClose, onSaved }) {
  const navigate = useNavigate()
  const { token, user } = useAuth()
  const isEdit = Boolean(existing)
  const [start] = useState(() => (existing ? toForm(existing.post, existing.recipe, CUISINES) : EMPTY_FORM))

  const [currentStep, setCurrentStep] = useState(0)
  const [maxReached, setMaxReached] = useState(isEdit ? STEPS.length - 1 : 0) // highest step opened so far
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState(null)

  // Recipe fields
  const [title, setTitle] = useState(start.title)
  const [description, setDescription] = useState(start.description)
  const [cuisine, setCuisine] = useState(start.cuisine)
  const [customCuisine, setCustomCuisine] = useState(start.customCuisine) // custom "Other" input
  const [difficulty, setDifficulty] = useState(start.difficulty)
  const [prepTime, setPrepTime] = useState(start.prepTime)
  const [cookTime, setCookTime] = useState(start.cookTime)
  const [servings, setServings] = useState(start.servings)
  const [ingredientRows, setIngredientRows] = useState(() => (start.ingredients.length
    ? start.ingredients.map((row) => ({ ...newIngredientRow(), ...row }))
    : [newIngredientRow(), newIngredientRow(), newIngredientRow()]))
  const [stepRows, setStepRows] = useState(() => (start.steps.length
    ? start.steps.map((text) => ({ ...newStepRow(), text, saved: text }))
    : [newStepRow()]))
  const [tags, setTags] = useState(start.tags)
  const [tagInput, setTagInput] = useState('')

  // Post & media fields
  const [caption, setCaption] = useState(start.caption)
  const [mediaFile, setMediaFile] = useState(null)
  const [mediaPreview, setMediaPreview] = useState(start.videoUrl || start.coverUrl)
  const [mediaType, setMediaType] = useState(start.videoUrl ? 'video' : start.coverUrl ? 'image' : null)
  const [coverUrl, setCoverUrl] = useState(start.coverUrl)
  const [videoUrl, setVideoUrl] = useState(start.videoUrl)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadError, setUploadError] = useState(null)
  const [isDragging, setIsDragging] = useState(false)
  const [showUrlFallback, setShowUrlFallback] = useState(false)
  const [fallbackUrlInput, setFallbackUrlInput] = useState('')
  const fileInputRef = useRef(null)
  const abortControllerRef = useRef(null)

  const [askedAbout, setAskedAbout] = useState([]) // names Next already stopped for
  // Ingredient name inputs, so Enter can move to the next row
  const ingredientInputsRef = useRef({})
  const focusRowRef = useRef(null)

  // ── Cleanup on unmount only ───────────────────────────
  const activePreviewRef = useRef(null)
  // A new step starts at the top, not where the last one was scrolled to
  useEffect(() => {
    document.querySelector('main')?.scrollTo(0, 0)
  }, [currentStep])

  useEffect(() => {
    activePreviewRef.current = mediaPreview
  }, [mediaPreview])

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
      if (activePreviewRef.current && activePreviewRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(activePreviewRef.current)
      }
    }
  }, [])

  const clearMediaPreview = () => {
    if (mediaPreview && mediaPreview.startsWith('blob:')) {
      URL.revokeObjectURL(mediaPreview)
    }
  }

  // ── Remove / Cancel media ──────────────────────────────
  const handleRemoveMedia = (e) => {
    e?.stopPropagation()
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    clearMediaPreview()
    setMediaFile(null)
    setMediaPreview(null)
    setMediaType(null)
    setCoverUrl(null)
    setVideoUrl(null)
    setUploading(false)
    setUploadProgress(0)
    setUploadError(null)
    setFallbackUrlInput('')
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  // ── Process file selection / drop ──────────────────────
  const processFile = async (file) => {
    if (!file) return

    setUploadError(null)

    // 1. Client-side validation BEFORE uploading
    const isImage = file.type?.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(file.name)
    const isVideo = file.type?.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)

    if (!isImage && !isVideo) {
      const msg = 'Invalid file type. Please upload a JPG, PNG image or MP4 video.'
      setUploadError(msg)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    const maxImageSize = 10 * 1024 * 1024 // 10MB
    const maxVideoSize = 50 * 1024 * 1024 // 50MB

    if (isImage && file.size > maxImageSize) {
      const msg = 'Image size exceeds 10MB limit.'
      setUploadError(msg)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    if (isVideo && file.size > maxVideoSize) {
      const msg = 'Video size exceeds 50MB limit.'
      setUploadError(msg)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    // Abort any ongoing upload
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }

    clearMediaPreview()

    // 2. Show local preview instantly
    const objectUrl = URL.createObjectURL(file)
    const detectedType = isVideo ? 'video' : 'image'

    setMediaFile(file)
    setMediaPreview(objectUrl)
    setMediaType(detectedType)
    setCoverUrl(null)
    setVideoUrl(null)
    setUploadProgress(0)

    // 3. Start upload immediately
    const controller = new AbortController()
    abortControllerRef.current = controller
    setUploading(true)

    try {
      const result = await uploadMedia(
        file,
        token,
        (percent) => setUploadProgress(percent),
        controller.signal
      )

      const isVideoResult = result.media_type === 'video' || (!result.media_type && detectedType === 'video')
      if (isVideoResult) {
        setVideoUrl(result.url)
        setCoverUrl(null)
        setMediaType('video')
      } else {
        setCoverUrl(result.url)
        setVideoUrl(null)
        setMediaType('image')
      }
      setUploadProgress(100)
    } catch (err) {
      if (err.name === 'AbortError') {
        return
      }

      // On upload error: show message from backend, keep box in empty state, allow retry
      if (objectUrl.startsWith('blob:')) {
        URL.revokeObjectURL(objectUrl)
      }
      setMediaFile(null)
      setMediaPreview(null)
      setMediaType(null)
      setCoverUrl(null)
      setVideoUrl(null)
      setUploadProgress(0)
      setUploadError(err.message || 'Upload failed. Please try again.')
      if (fileInputRef.current) fileInputRef.current.value = ''
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
        setUploading(false)
      }
    }
  }

  // ── URL fallback handler ───────────────────────────────
  const handleApplyUrl = () => {
    const url = fallbackUrlInput.trim()
    if (!url) return
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    clearMediaPreview()
    setMediaFile(null)
    setMediaPreview(url)
    setCoverUrl(url)
    setVideoUrl(null)
    setMediaType('image')
    setUploadError(null)
    setUploading(false)
    setUploadProgress(100)
  }

  const getVideoThumbnailUrl = (url) => {
    if (!url) return null
    return url.replace(/\.[A-Za-z0-9]+$/, '.jpg')
  }

  // ── Ingredient helpers ─────────────────────────────────
  const updateIngredientRow = (id, patch) =>
    setIngredientRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const removeIngredientRow = (id) =>
    setIngredientRows((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== id) : [newIngredientRow()]))
  const addIngredientRow = () => {
    const row = newIngredientRow()
    focusRowRef.current = row.id
    setIngredientRows((rows) => [...rows, row])
  }

  // A name from the list needs no check. A new one the user chose to add does not either.
  const pickIngredient = (id, name) => {
    const text = name.charAt(0).toUpperCase() + name.slice(1)
    updateIngredientRow(id, { name: text, check: { name: text, known: true, did_you_mean: [] } })
  }

  // Ask about names that were typed and not chosen: a typo, or a new ingredient?
  // Gives back the names that need a look. No connection: nothing to ask.
  const checkSpelling = async (rows) => {
    const checks = new Map(rows.map(spellingOf).filter(Boolean).map((c) => [c.name, c]))
    const names = [...new Set(rows.filter((r) => isIngredientNameOk(r.name)).map((r) => r.name.trim()))]
    const missing = names.filter((n) => !checks.has(n))
    if (missing.length) {
      try {
        const { data } = await checkIngredients(missing)
        data.checks.forEach((c) => checks.set(c.name, c))
        setIngredientRows((all) => all.map((r) => {
          const check = checks.get(r.name.trim())
          return check && !spellingOf(r) ? { ...r, check } : r
        }))
      } catch {
        return []
      }
    }
    return names.filter((n) => needsALook(checks.get(n)))
  }

  // Enter in a name box: go to the next row, adding one at the end
  const handleIngredientEnter = (index) => {
    const next = ingredientRows[index + 1]
    if (next) ingredientInputsRef.current[next.id]?.focus()
    else addIngredientRow()
  }

  // Focus a newly added ingredient row
  useEffect(() => {
    const id = focusRowRef.current
    if (id == null) return
    focusRowRef.current = null
    ingredientInputsRef.current[id]?.focus()
  }, [ingredientRows])

  // ── Step helpers ───────────────────────────────────────
  const updateStepRow = (id, text) =>
    setStepRows((rows) => rows.map((r) => (r.id === id ? { ...r, text } : r)))
  const removeStepRow = (id) =>
    setStepRows((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== id) : [newStepRow()]))
  const addStepRow = () => setStepRows((rows) => [...rows, newStepRow()])
  const moveStepRow = (index, direction) =>
    setStepRows((rows) => {
      const target = index + direction
      if (target < 0 || target >= rows.length) return rows
      const next = [...rows]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })

  // ── Tag helpers ────────────────────────────────────────
  const addTag = (tag) => {
    const clean = tag.trim().toLowerCase()
    if (clean && !tags.includes(clean)) setTags([...tags, clean])
    setTagInput('')
  }
  const removeTag = (tag) => setTags(tags.filter((t) => t !== tag))

  const handleTagKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addTag(tagInput)
    }
  }

  // Get final calculated cuisine value
  const getSelectedCuisine = () => {
    if (cuisine === 'Other') {
      return customCuisine.trim() || 'Other'
    }
    return cuisine
  }

  const namedIngredients = ingredientRows.filter((r) => r.name.trim())
  const filledSteps = stepRows.filter((s) => s.text.trim())
  const hasMedia = Boolean(coverUrl || videoUrl)
  const mediaChanged = coverUrl !== start.coverUrl || videoUrl !== start.videoUrl
  // An old post can be without a photo. Then it is not needed to save it.
  const mediaOk = hasMedia || (isEdit && !mediaChanged)

  // ── Step validation ────────────────────────────────────
  // Errors only show for filled-in values, so a fresh empty form has none.
  // In an edit, a row that did not change is never an error.
  // Empty rows are fine and are dropped on submit.
  const titleInvalid = title.trim() !== '' && !hasLetters(title)
  const badIngredientIds = new Set(
    ingredientRows.filter((r) => r.name.trim() && r.name !== r.saved?.name && !isIngredientNameOk(r.name)).map((r) => r.id)
  )
  const badStepIds = new Set(
    stepRows.filter((r) => r.text.trim() && r.text !== r.saved && !isStepTextOk(r.text)).map((r) => r.id)
  )

  const isStepValid = (idx) => {
    if (idx === 0) return mediaOk && !uploading && title.trim().length > 0 && !titleInvalid
    if (idx === 1) return cuisine === 'Other' ? customCuisine.trim().length > 0 : cuisine !== ''
    if (idx === 2) return namedIngredients.length > 0 && badIngredientIds.size === 0
    if (idx === 3) return filledSteps.length > 0 && badStepIds.size === 0
    return true
  }
  const canProceed = () => isStepValid(currentStep)

  // A stepper item can be clicked if it was reached and every step before it is still valid
  const canJumpTo = (idx) => {
    if (idx === currentStep || idx > maxReached) return false
    for (let i = 0; i < idx; i++) if (!isStepValid(i)) return false
    return true
  }

  const goal = isEdit ? 'save' : 'continue'
  const blockedMessage = (() => {
    if (currentStep === 0) {
      return titleInvalid ? `Use a dish name for the title to ${goal}.` : `Add a photo or video and a title to ${goal}.`
    }
    if (currentStep === 1) return `Choose a cuisine to ${goal}.`
    if (currentStep === 2) {
      return badIngredientIds.size ? `Fix the highlighted ingredient to ${goal}.` : `Add at least one ingredient to ${goal}.`
    }
    return badStepIds.size ? `Fix the highlighted step to ${isEdit ? 'save' : 'post your recipe'}.` : `Add at least one step to ${goal}.`
  })()
  const firstBadStep = STEPS.findIndex((_, idx) => !isStepValid(idx)) // -1: all fine

  // ── Leave guard ────────────────────────────────────────
  // BrowserRouter has no useBlocker, so: links are caught on click, browser
  // Back is caught with one extra history entry, refresh/close with
  // beforeunload.
  const values = JSON.stringify([
    title.trim(), caption.trim(), description.trim(), cuisine, customCuisine.trim(), difficulty,
    String(prepTime), String(cookTime), String(servings), coverUrl, videoUrl, tags,
    namedIngredients.map((r) => [r.name.trim(), r.amount, r.unit]),
    filledSteps.map((s) => s.text.trim()),
  ])
  const [savedValues] = useState(values) // as the page opened
  const isDirty = isEdit ? values !== savedValues || uploading : Boolean(
    title.trim() || caption.trim() || description.trim() || mediaPreview || coverUrl || videoUrl ||
    cuisine || prepTime || cookTime || tags.length ||
    ingredientRows.some((r) => r.name.trim() || r.amount !== '') ||
    stepRows.some((s) => s.text.trim())
  )
  const leavingRef = useRef(false)   // true once leaving is allowed (discard or posted)
  const armedRef = useRef(false)     // the extra history entry is in place
  const [pendingLeave, setPendingLeave] = useState(null) // { type: 'link', to } | { type: 'back' }

  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (e) => {
      if (leavingRef.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  useEffect(() => {
    if (!isDirty) return
    // Capture phase on document: runs before the router's Link handler
    const onClick = (e) => {
      if (leavingRef.current || e.defaultPrevented || e.button !== 0) return
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const anchor = e.target.closest?.('a[href]')
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      e.preventDefault()
      e.stopPropagation()
      setPendingLeave({ type: 'link', to: `${url.pathname}${url.search}${url.hash}` })
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [isDirty])

  useEffect(() => {
    if (!isDirty) return
    if (!armedRef.current) {
      window.history.pushState(window.history.state, '')
      armedRef.current = true
    }
    const onPop = () => {
      if (leavingRef.current) return
      // Back took us to the real /post entry: ask before going further
      armedRef.current = false
      setPendingLeave({ type: 'back' })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [isDirty])

  const keepEditing = () => {
    if (pendingLeave?.type === 'back' && !armedRef.current) {
      window.history.pushState(window.history.state, '')
      armedRef.current = true
    }
    setPendingLeave(null)
  }

  const discardAndLeave = () => {
    const leave = pendingLeave
    leavingRef.current = true
    setPendingLeave(null)
    if (leave?.type === 'link') {
      // Replace the extra history entry so Back stays tidy
      navigate(leave.to, { replace: armedRef.current })
    } else {
      window.history.back()
    }
  }

  // With changes, Back goes to the guard above, which asks first
  const cancelEdit = () => {
    if (isDirty) window.history.back()
    else onClose(armedRef.current)
  }

  // ── Submit ─────────────────────────────────────────────
  const handleSubmit = async () => {
    if (!videoUrl && !coverUrl) {
      setError('Please add a photo or video to share your recipe.')
      return
    }

    if (!token) {
      setError('You must be logged in to post a recipe.')
      return
    }

    if (uploading) {
      setError('Please wait for the media upload to complete.')
      return
    }

    if (mediaFile && !videoUrl && !coverUrl) {
      setError(uploadError || 'Media upload has not completed or failed. Please re-select your file before posting.')
      return
    }

    setIsSubmitting(true)
    setError(null)

    try {
      let recipeImageUrl = null
      const postData = {
        caption: caption.trim() || null,
      }

      if (videoUrl) {
        postData.video_url = videoUrl
        recipeImageUrl = getVideoThumbnailUrl(videoUrl)
      } else if (coverUrl) {
        postData.cover_photo_url = coverUrl
        recipeImageUrl = coverUrl
      }

      // Names only in `ingredients` (the graph uses them); amounts go in
      // ingredient_details, sent only when at least one row has an amount
      const details = namedIngredients.map((r) => {
        const quantity = r.amount === '' ? null : Number(r.amount)
        return {
          name: r.name.trim(),
          quantity: Number.isFinite(quantity) ? quantity : null,
          unit: r.unit || null,
          note: null,
        }
      })

      const recipeData = {
        title: title.trim(),
        description: description.trim() || null,
        cuisine: getSelectedCuisine(),
        difficulty,
        prep_time: prepTime ? parseInt(prepTime) : null,
        cook_time: cookTime ? parseInt(cookTime) : null,
        servings: parseInt(servings),
        ingredients: namedIngredients.map((r) => r.name.trim()),
        steps: filledSteps.map((s) => s.text.trim()),
        tags: tags.length ? tags : null,
        image_url: recipeImageUrl,
        source: 'user',
      }
      if (details.some((d) => d.quantity !== null)) {
        recipeData.ingredient_details = details
      }

      const newPost = await createRecipePost(recipeData, postData)
      // Open the new post in the feed popup
      leavingRef.current = true
      navigate(`/community?post=${newPost.id}`, { replace: armedRef.current, state: { fromForm: true } })
    } catch (err) {
      setError(err.message || 'Failed to submit recipe')
      setIsSubmitting(false)
    }
  }

  // True once for a name that looks wrong. The next press keeps it.
  const shouldAskAboutNames = async () => {
    const names = (await checkSpelling(namedIngredients)).filter((n) => !askedAbout.includes(n))
    if (names.length) setAskedAbout((all) => [...all, ...names])
    return names.length > 0
  }

  // ── Save an edit ───────────────────────────────────────
  const handleSave = async () => {
    if (!isDirty || isSubmitting) return
    if (firstBadStep >= 0) {
      setCurrentStep(firstBadStep) // the reason is shown there
      return
    }
    setIsSubmitting(true)
    setError(null)
    if (await shouldAskAboutNames()) {
      setCurrentStep(2)
      setIsSubmitting(false)
      return
    }
    const { lines, details } = fromRows(namedIngredients)
    try {
      const updated = await updateRecipePost(existing.post.id, {
        caption: caption.trim(),
        title: title.trim(),
        description: description.trim() || null,
        cuisine: getSelectedCuisine(),
        // Not every old recipe has these two: the form shows a default for them
        difficulty: difficulty === start.difficulty ? existing.recipe.difficulty : difficulty,
        servings: servings === start.servings ? existing.recipe.servings : parseInt(servings) || null,
        prep_time: prepTime === '' ? null : parseInt(prepTime),
        cook_time: cookTime === '' ? null : parseInt(cookTime),
        ingredients: lines,
        ingredient_details: details,
        steps: filledSteps.map((s) => s.text.trim()),
        tags: tags.length ? tags : null,
        // Only a new photo or video is sent, so the old one stays as it is
        ...(mediaChanged && (videoUrl ? { video_url: videoUrl } : { cover_photo_url: coverUrl })),
      })
      leavingRef.current = true
      onSaved(updated, armedRef.current)
    } catch (err) {
      setError(err.message || 'Could not save. Please try again.')
      setIsSubmitting(false)
    }
  }

  const goNext = async () => {
    if (!canProceed()) return
    if (currentStep === 2 && await shouldAskAboutNames()) return
    if (currentStep < STEPS.length - 1) {
      const next = currentStep + 1
      setCurrentStep(next)
      setMaxReached((m) => Math.max(m, next))
    } else handleSubmit()
  }

  const mockPost = {
    id: 0,
    caption: caption.trim() || undefined,
    cover_photo_url: videoUrl ? (mediaChanged ? undefined : existing?.post.cover_photo_url) : (coverUrl || (mediaType !== 'video' ? mediaPreview : undefined)),
    video_url: videoUrl || (mediaType === 'video' ? mediaPreview : undefined),
    likes_count: existing?.post.likes_count || 0,
    is_liked: false,
    recipe: {
      title: title.trim() || 'Your recipe title',
      comments_count: existing?.post.recipe?.comments_count || 0,
      cuisine: getSelectedCuisine() || undefined,
      difficulty,
      prep_time: prepTime ? parseInt(prepTime) : 0,
      cook_time: cookTime ? parseInt(cookTime) : 0,
      tags: tags.length ? tags : [],
      ingredients: namedIngredients.map((r) => r.name.trim()),
      steps: filledSteps.map((s) => s.text.trim()),
    },
    posted_by: {
      id: user?.id || 0,
      username: user?.username || 'You',
      avatar_url: user?.avatar_url,
    },
  }

  const preview = (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-[#261814]">Preview</p>
      <div className="w-full max-w-[20rem]">
        <PostCard post={mockPost} onClick={() => {}} />
        <p className="text-[13px] text-[#8d7168] mt-3">
          {plural(namedIngredients.length, 'ingredient')} · {plural(filledSteps.length, 'step')}
        </p>
      </div>
    </div>
  )

  const step = STEPS[currentStep]
  const isLastStep = currentStep === STEPS.length - 1
  const nextDisabled = !canProceed() || isSubmitting || (isLastStep && !token)

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 min-w-0">
      {/* ── Header ─────────────────────────────────────────────── */}
      <h1 className="text-[28px] font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>
        {isEdit ? 'Edit recipe' : 'New recipe'}
      </h1>
      <p className="text-[15px] text-[#8d7168] mt-1">
        {isEdit ? 'Change what you need, then save.' : 'Share a dish you love with the community.'}
      </p>

      {/* ── Stepper ────────────────────────────────────────────── */}
      <p className="md:hidden mt-6 text-sm font-semibold text-[#261814]">
        Step {currentStep + 1} of {STEPS.length} <span className="text-[#8d7168] font-normal">· {step.label}</span>
      </p>
      <ol className="hidden md:flex items-center mt-6 max-w-2xl" aria-label="Progress">
        {STEPS.map((s, idx) => {
          const active = idx === currentStep
          const clickable = canJumpTo(idx)
          // Tick: reached, still valid and reachable. Plain number otherwise.
          const done = clickable && isStepValid(idx)
          return (
            <li key={s.id} className={`flex items-center ${idx < STEPS.length - 1 ? 'flex-1' : ''}`}>
              <button
                type="button"
                onClick={() => clickable && setCurrentStep(idx)}
                aria-disabled={!clickable}
                aria-current={active ? 'step' : undefined}
                className={`group flex items-center gap-2 rounded-full pr-1 ${clickable ? 'cursor-pointer' : 'cursor-default'} ${FOCUS_RING}`}
              >
                <span className={`w-7 h-7 rounded-full flex items-center justify-center text-[13px] font-semibold flex-shrink-0 ${
                  active ? 'bg-[#261814] text-white'
                    : clickable ? 'ring-1 ring-inset ring-[#261814] text-[#261814]'
                    : 'ring-1 ring-inset ring-[#e1bfb5] text-[#8d7168]'
                }`}>
                  {done ? (
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  ) : idx + 1}
                </span>
                <span className={`text-[13px] whitespace-nowrap ${active || clickable ? 'text-[#261814] font-semibold' : 'text-[#8d7168]'} ${clickable ? 'group-hover:underline underline-offset-4' : ''}`}>
                  {s.label}
                </span>
              </button>
              {idx < STEPS.length - 1 && <span className="flex-1 h-px bg-[#e1bfb5] mx-3" aria-hidden="true" />}
            </li>
          )
        })}
      </ol>

      <div className="mt-6 lg:flex lg:items-start lg:gap-8">
        {/* ── Form card ────────────────────────────────────────── */}
        <div className="flex-1 min-w-0 bg-white border border-[#f7ddd5] rounded-2xl p-6 lg:p-8">
          <h2 className="text-xl font-bold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>{step.title}</h2>
          <p className="text-sm text-[#8d7168] mt-1">{step.helper}</p>

          <div className="mt-6 space-y-6">
            {/* ── STEP 1: Photo or video ──────────────────────── */}
            {currentStep === 0 && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-semibold text-[#261814]">Photo or video</span>
                    <span className="text-[13px] text-[#8d7168]">Required</span>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) processFile(file)
                    }}
                  />

                  {!mediaPreview ? (
                    /* Empty State */
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label="Upload photo or video"
                      onClick={() => fileInputRef.current?.click()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          fileInputRef.current?.click()
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        setIsDragging(true)
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault()
                        setIsDragging(false)
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        setIsDragging(false)
                        const file = e.dataTransfer.files?.[0]
                        if (file) processFile(file)
                      }}
                      className={`relative w-full max-w-sm aspect-[4/5] max-h-[420px] rounded-2xl border-2 border-dashed flex flex-col items-center justify-center p-6 text-center cursor-pointer transition-colors ${FOCUS_RING} ${
                        isDragging
                          ? 'border-[#FF6B35] bg-[#fff1ed]'
                          : 'border-[#e1bfb5] hover:border-[#FF6B35] bg-white'
                      }`}
                    >
                      <svg className="w-8 h-8 text-[#8d7168] mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z" />
                      </svg>
                      <p className="text-[15px] font-semibold text-[#261814]">Add a photo or video</p>
                      <p className="text-[13px] text-[#8d7168] mt-1.5 max-w-[240px]">
                        Drag it here or click to choose. JPG, PNG or MP4. Photo max 10MB, video max 50MB.
                      </p>
                    </div>
                  ) : (
                    /* Filled State */
                    <div className="relative w-full max-w-sm aspect-[4/5] max-h-[420px] rounded-2xl bg-[#14100e] overflow-hidden flex items-center justify-center">
                      {mediaType === 'video' ? (
                        <video
                          src={mediaPreview}
                          controls
                          muted
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <img
                          src={mediaPreview}
                          alt="Your recipe photo"
                          className="w-full h-full object-cover"
                        />
                      )}

                      {/* Remove / cancel */}
                      <button
                        type="button"
                        onClick={handleRemoveMedia}
                        aria-label={uploading ? 'Cancel upload' : 'Remove media'}
                        className={`absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-colors z-30 ${FOCUS_RING}`}
                      >
                        <XIcon />
                      </button>

                      {/* Replace */}
                      {!uploading && (
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className={`absolute top-3 left-3 h-9 px-4 rounded-full bg-black/60 hover:bg-black/80 text-white text-[13px] font-semibold transition-colors z-10 ${FOCUS_RING}`}
                        >
                          Replace
                        </button>
                      )}

                      {/* Upload progress inside the box */}
                      {uploading && (
                        <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center p-6 text-white z-20">
                          <p className="text-sm font-semibold">Uploading {uploadProgress}%</p>
                          <div className="w-full max-w-[200px] h-1.5 bg-white/30 rounded-full overflow-hidden mt-3">
                            <div
                              className="h-full bg-white rounded-full transition-all duration-200"
                              style={{ width: `${uploadProgress}%` }}
                            />
                          </div>
                          <p className="text-[13px] text-white/80 mt-2">Tap the X to cancel</p>
                        </div>
                      )}
                    </div>
                  )}

                  {uploadError && (
                    <p className="text-[13px] text-red-600 font-medium" role="alert">{uploadError}</p>
                  )}

                  {hasMedia && mediaChanged && !uploading && !uploadError && (
                    <p className="text-[13px] text-[#594139] flex items-center gap-1.5">
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                      Uploaded{mediaFile?.name ? `: ${mediaFile.name}` : ''}
                    </p>
                  )}

                  {/* URL fallback */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowUrlFallback(!showUrlFallback)}
                      className={`h-9 text-[13px] text-[#8d7168] hover:text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] rounded ${FOCUS_RING}`}
                    >
                      {showUrlFallback ? 'Hide URL input' : 'Or paste an image URL'}
                    </button>
                    {showUrlFallback && (
                      <div className="flex gap-2 mt-1 max-w-sm">
                        <label htmlFor="fallback-url" className="sr-only">Image URL</label>
                        <input
                          id="fallback-url"
                          type="url"
                          value={fallbackUrlInput}
                          onChange={(e) => setFallbackUrlInput(e.target.value)}
                          placeholder="https://example.com/photo.jpg"
                          className={INPUT}
                        />
                        <button
                          type="button"
                          onClick={handleApplyUrl}
                          className={`h-11 px-4 rounded-xl bg-[#261814] hover:bg-black text-white text-sm font-semibold flex-shrink-0 transition-colors ${FOCUS_RING}`}
                        >
                          Apply
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <Field label="Title" htmlFor="recipe-title" required>
                  <input
                    id="recipe-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Mum's nasi lemak"
                    aria-invalid={titleInvalid || undefined}
                    aria-describedby={titleInvalid ? 'recipe-title-error' : undefined}
                    className={`${INPUT} ${titleInvalid ? INVALID : ''}`}
                  />
                  {titleInvalid && (
                    <p id="recipe-title-error" className={ERROR_TEXT}>Use a dish name, e.g. Nasi lemak.</p>
                  )}
                </Field>

                <Field label="Caption" htmlFor="post-caption">
                  <textarea
                    id="post-caption"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    maxLength={CAPTION_MAX}
                    placeholder="Share the story behind this dish"
                    rows={3}
                    className={`${TEXTAREA} resize-none`}
                  />
                  <p className={`text-[13px] text-right ${caption.length > 250 ? 'text-[#594139] font-semibold' : 'text-[#8d7168]'}`}>
                    {caption.length} / {CAPTION_MAX}
                  </p>
                </Field>
              </>
            )}

            {/* ── STEP 2: Details ─────────────────────────────── */}
            {currentStep === 1 && (
              <>
                <Field label="Cuisine" htmlFor="recipe-cuisine" required>
                  <select
                    id="recipe-cuisine"
                    value={cuisine}
                    onChange={(e) => setCuisine(e.target.value)}
                    className={INPUT}
                  >
                    <option value="">Choose a cuisine</option>
                    {CUISINES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {cuisine === 'Other' && (
                    <input
                      id="recipe-custom-cuisine"
                      type="text"
                      value={customCuisine}
                      onChange={(e) => setCustomCuisine(e.target.value)}
                      placeholder="Type the cuisine (e.g. Nyonya, Peranakan)"
                      aria-label="Custom cuisine"
                      className={`${INPUT} mt-2`}
                    />
                  )}
                </Field>

                <div className="space-y-1.5">
                  <span className="block text-sm font-semibold text-[#261814]" id="difficulty-label">Difficulty</span>
                  <div className="flex w-fit p-1 rounded-full ring-1 ring-inset ring-[#e1bfb5]" role="group" aria-labelledby="difficulty-label">
                    {DIFFICULTY_OPTIONS.map((d) => (
                      <button
                        key={d}
                        id={`difficulty-${d.toLowerCase()}`}
                        type="button"
                        onClick={() => setDifficulty(d)}
                        aria-pressed={difficulty === d}
                        className={`h-9 px-5 rounded-full text-sm font-semibold transition-colors ${FOCUS_RING} ${
                          difficulty === d ? 'bg-[#261814] text-white' : 'text-[#594139] hover:bg-[#fff1ed]'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Field label="Prep time" htmlFor="recipe-prep-time" helper="Minutes">
                    <input id="recipe-prep-time" type="number" min="0" inputMode="numeric" value={prepTime}
                      onChange={(e) => setPrepTime(e.target.value)} placeholder="15" className={INPUT} />
                  </Field>
                  <Field label="Cook time" htmlFor="recipe-cook-time" helper="Minutes">
                    <input id="recipe-cook-time" type="number" min="0" inputMode="numeric" value={cookTime}
                      onChange={(e) => setCookTime(e.target.value)} placeholder="30" className={INPUT} />
                  </Field>
                  <Field label="Servings" htmlFor="recipe-servings">
                    <input id="recipe-servings" type="number" min="1" inputMode="numeric" value={servings}
                      onChange={(e) => setServings(e.target.value)} className={INPUT} />
                  </Field>
                </div>

                <Field label="Description" htmlFor="recipe-description">
                  <textarea
                    id="recipe-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="What makes this recipe special?"
                    rows={3}
                    className={`${TEXTAREA} resize-none`}
                  />
                </Field>

                <Field label="Tags" htmlFor="tag-input" helper="Say what kind of dish it is, so the right people see it. Tap one or type your own.">
                  <div className="w-full min-h-11 px-3 py-1.5 rounded-xl border border-[#e1bfb5] bg-white flex flex-wrap items-center gap-2 focus-within:border-[#FF6B35] focus-within:ring-2 focus-within:ring-[#FF6B35]/30">
                    {tags.map((tag) => (
                      <span key={tag} className="inline-flex items-center gap-1 h-8 pl-3 pr-1 rounded-full bg-[#fff1ed] text-[13px] font-medium text-[#261814]">
                        #{tag}
                        <button
                          id={`remove-tag-${tag}`}
                          type="button"
                          onClick={() => removeTag(tag)}
                          aria-label={`Remove tag ${tag}`}
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[#8d7168] hover:text-[#261814] ${FOCUS_RING}`}
                        >
                          <XIcon className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <input
                      id="tag-input"
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={handleTagKeyDown}
                      onBlur={() => tagInput.trim() && addTag(tagInput)}
                      placeholder={tags.length === 0 ? 'e.g. spicy' : ''}
                      className="flex-1 min-w-[100px] h-8 bg-transparent outline-none text-[15px] text-[#261814] placeholder:text-[#8d7168]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {suggestTags(title, tags).map((tag) => (
                      <button
                        key={tag}
                        id={`suggested-tag-${tag}`}
                        type="button"
                        onClick={() => addTag(tag)}
                        className={`h-8 px-3 rounded-full ring-1 ring-inset ring-[#e1bfb5] text-[13px] text-[#594139] hover:bg-[#fff1ed] transition-colors ${FOCUS_RING}`}
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                </Field>
              </>
            )}

            {/* ── STEP 3: Ingredients ─────────────────────────── */}
            {currentStep === 2 && (
              <>
                <div className={`hidden sm:grid ${ING_GRID} text-[13px] text-[#8d7168]`} aria-hidden="true">
                  <span>Name</span>
                  <span className="text-right pr-3">Amount</span>
                  <span>Unit</span>
                  <span />
                </div>
                <ul className="space-y-3 !mt-2">
                  {ingredientRows.map((row, idx) => (
                    <li key={row.id} className="relative">
                      <div className={`grid ${ING_GRID}`}>
                        <label htmlFor={`ingredient-name-${row.id}`} className="sr-only">Ingredient {idx + 1} name</label>
                        <div className="col-span-3 sm:col-span-1 min-w-0">
                          <IngredientInput
                            id={`ingredient-name-${row.id}`}
                            inputRef={(el) => {
                              if (el) ingredientInputsRef.current[row.id] = el
                              else delete ingredientInputsRef.current[row.id]
                            }}
                            maxLength={INGREDIENT_MAX}
                            value={row.name}
                            onChange={(name) => updateIngredientRow(row.id, { name })}
                            onPick={(name) => pickIngredient(row.id, name)}
                            onEnter={() => handleIngredientEnter(idx)}
                            onBlur={() => checkSpelling([row])}
                            allowNew={isIngredientNameOk}
                            placeholder="e.g. Coconut milk"
                            aria-invalid={badIngredientIds.has(row.id) || undefined}
                            aria-describedby={badIngredientIds.has(row.id) || needsALook(spellingOf(row)) ? `ingredient-note-${row.id}` : undefined}
                            className={`${ING_INPUT} ${badIngredientIds.has(row.id) ? INVALID : ''}`}
                          />
                        </div>
                        <label htmlFor={`ingredient-amount-${row.id}`} className="sr-only">Ingredient {idx + 1} amount</label>
                        <input
                          id={`ingredient-amount-${row.id}`}
                          type="number"
                          min="0"
                          step="0.25"
                          inputMode="decimal"
                          value={row.amount}
                          onChange={(e) => updateIngredientRow(row.id, { amount: e.target.value })}
                          placeholder="Amount"
                          className={`${ING_INPUT} text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                        />
                        <label htmlFor={`ingredient-unit-${row.id}`} className="sr-only">Ingredient {idx + 1} unit</label>
                        <select
                          id={`ingredient-unit-${row.id}`}
                          value={row.unit}
                          onChange={(e) => updateIngredientRow(row.id, { unit: e.target.value })}
                          className={ING_INPUT}
                        >
                          <option value="">No unit</option>
                          {(row.unit && !UNITS.includes(row.unit) ? [row.unit, ...UNITS] : UNITS).map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeIngredientRow(row.id)}
                          aria-label={`Remove ingredient ${idx + 1}`}
                          className={`w-10 h-10 rounded-full flex items-center justify-center text-[#8d7168] hover:text-[#261814] hover:bg-[#fff1ed] transition-colors ${FOCUS_RING}`}
                        >
                          <XIcon />
                        </button>
                      </div>
                      {badIngredientIds.has(row.id) ? (
                        <p id={`ingredient-note-${row.id}`} className={`${ERROR_TEXT} mt-1.5`}>Add the ingredient name, e.g. Egg.</p>
                      ) : startsWithNumber(row.name) && row.name !== row.saved?.name ? (
                        <p className="text-[13px] text-[#8d7168] mt-1.5">Put the amount in the Amount box</p>
                      ) : needsALook(spellingOf(row)) && (
                        <p id={`ingredient-note-${row.id}`} className="text-[13px] text-[#594139] mt-1.5">
                          {row.check.did_you_mean.length > 0 ? (
                            <>
                              Did you mean{' '}
                              {row.check.did_you_mean.map(({ name }, i) => (
                                <span key={name}>
                                  {i > 0 && ' or '}
                                  <button type="button" onClick={() => pickIngredient(row.id, name)} className={NAME_BTN}>
                                    {name.charAt(0).toUpperCase() + name.slice(1)}
                                  </button>
                                </span>
                              ))}
                              ?
                            </>
                          ) : 'We don\'t know this one yet. Check the spelling, or keep it as new.'}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
                <button id="add-ingredient-btn" type="button" onClick={addIngredientRow} className={TEXT_BTN}>
                  <PlusIcon />
                  Add ingredient
                </button>
              </>
            )}

            {/* ── STEP 4: Steps ───────────────────────────────── */}
            {currentStep === 3 && (
              <>
                <ol className="space-y-4">
                  {stepRows.map((row, idx) => (
                    <li key={row.id} className="flex gap-3">
                      <span className="w-7 pt-2.5 text-lg font-extrabold text-[#E0531F] tabular-nums flex-shrink-0" style={{ fontFamily: 'Plus Jakarta Sans' }} aria-hidden="true">
                        {idx + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <label htmlFor={`cooking-step-${row.id}`} className="sr-only">Step {idx + 1}</label>
                        <textarea
                          id={`cooking-step-${row.id}`}
                          ref={autoGrow}
                          value={row.text}
                          onChange={(e) => {
                            updateStepRow(row.id, e.target.value)
                            autoGrow(e.target)
                          }}
                          placeholder={idx === 0 ? 'e.g. Wash the rice and soak it for 30 minutes.' : `Step ${idx + 1}`}
                          rows={2}
                          aria-invalid={badStepIds.has(row.id) || undefined}
                          aria-describedby={badStepIds.has(row.id) ? `cooking-step-error-${row.id}` : undefined}
                          className={`${TEXTAREA} resize-none overflow-hidden ${badStepIds.has(row.id) ? INVALID : ''}`}
                        />
                        {badStepIds.has(row.id) && (
                          <p id={`cooking-step-error-${row.id}`} className={`${ERROR_TEXT} mt-1.5`}>Describe this step in a few words.</p>
                        )}
                      </div>
                      <div className="flex flex-col sm:flex-row items-center gap-0.5 pt-1">
                        <button type="button" onClick={() => moveStepRow(idx, -1)} disabled={idx === 0}
                          aria-label={`Move step ${idx + 1} up`} className={ICON_BTN}>
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
                          </svg>
                        </button>
                        <button type="button" onClick={() => moveStepRow(idx, 1)} disabled={idx === stepRows.length - 1}
                          aria-label={`Move step ${idx + 1} down`} className={ICON_BTN}>
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                          </svg>
                        </button>
                        <button type="button" onClick={() => removeStepRow(row.id)}
                          aria-label={`Remove step ${idx + 1}`} className={ICON_BTN}>
                          <XIcon />
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
                <button id="add-step-btn" type="button" onClick={addStepRow} className={TEXT_BTN}>
                  <PlusIcon />
                  Add step
                </button>
              </>
            )}
          </div>

          {/* ── Error ─────────────────────────────────────────── */}
          {error && (
            <div className="mt-6 bg-red-50 border border-red-200 rounded-xl px-4 py-3" role="alert">
              <p className="text-sm text-red-700">{error}</p>
            </div>
          )}

          {!token && (
            <p className="mt-6 text-sm text-[#594139]">
              You need to{' '}
              <Link to="/login" className={`font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] rounded ${FOCUS_RING}`}>
                log in
              </Link>
              {' '}to post a recipe.
            </p>
          )}

          {/* ── Footer ────────────────────────────────────────── */}
          <div className="mt-8 pt-6 border-t border-[#f7ddd5] flex flex-col-reverse sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="flex gap-1 max-sm:empty:hidden">
              {isEdit && (
                <button
                  id="cancel-edit-btn"
                  type="button"
                  onClick={cancelEdit}
                  disabled={isSubmitting}
                  className={`${QUIET_BTN} ${FOCUS_RING}`}
                >
                  Cancel
                </button>
              )}
              {currentStep > 0 && (
                <button
                  id="step-back-btn"
                  type="button"
                  onClick={() => setCurrentStep((s) => Math.max(0, s - 1))}
                  disabled={isSubmitting}
                  className={`${QUIET_BTN} ${FOCUS_RING}`}
                >
                  Back
                </button>
              )}
            </div>

            <div className="flex flex-col items-stretch sm:items-end gap-2 w-full sm:w-auto">
              {isEdit ? (
                <div className="flex flex-col-reverse sm:flex-row gap-3">
                  {!isLastStep && (
                    <button
                      id="step-next-btn"
                      type="button"
                      onClick={goNext}
                      disabled={!canProceed() || isSubmitting}
                      className={`h-11 px-7 rounded-full bg-white text-[#261814] text-sm font-semibold ring-1 ring-inset ring-[#e1bfb5] hover:bg-[#fff1ed] transition-colors disabled:opacity-40 disabled:cursor-not-allowed w-full sm:w-auto ${FOCUS_RING}`}
                    >
                      Next
                    </button>
                  )}
                  <button
                    id="save-edit-btn"
                    type="button"
                    onClick={handleSave}
                    disabled={!isDirty || uploading || isSubmitting}
                    className={`${MAIN_BTN} ${FOCUS_RING}`}
                  >
                    {isSubmitting ? 'Saving...' : 'Save changes'}
                  </button>
                </div>
              ) : (
                <button
                  id={isLastStep ? 'submit-post-btn' : 'step-next-btn'}
                  type="button"
                  onClick={goNext}
                  disabled={nextDisabled}
                  className={`${MAIN_BTN} ${FOCUS_RING}`}
                >
                  {isSubmitting ? 'Posting...' : isLastStep ? 'Post recipe' : 'Next'}
                </button>
              )}
              {canProceed() && currentStep === 2 && namedIngredients.some((r) => needsALook(spellingOf(r)) && askedAbout.includes(r.name.trim())) && (
                <p className="text-[13px] text-[#594139] text-center sm:text-right" role="status">
                  Check the spelling, or press {isEdit ? 'Save' : 'Next'} again to keep it.
                </p>
              )}
              {!isStepValid(currentStep) && !isSubmitting && (
                <p className="text-[13px] text-[#8d7168] text-center sm:text-right">
                  {blockedMessage}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* ── Live preview ─────────────────────────────────────── */}
        <aside className="hidden lg:block w-80 flex-shrink-0 lg:sticky lg:top-6">
          {preview}
        </aside>
        {currentStep === 0 && <div className="lg:hidden mt-8">{preview}</div>}
      </div>

      <ConfirmDialog
        open={Boolean(pendingLeave)}
        title={isEdit ? 'Discard your changes?' : 'Discard this recipe?'}
        message={isEdit ? 'Your recipe stays as it was.' : 'Your changes will be lost.'}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        danger
        onConfirm={discardAndLeave}
        onCancel={keepEditing}
      />
    </div>
  )
}
