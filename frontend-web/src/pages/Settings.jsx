import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getMyProfile, updateMyProfile, updateAccount, changePassword,
  getGoogleStatus, connectGoogle, disconnectGoogle,
} from '../api/recipes'
import { uploadMedia } from '../api/posts'
import { errorMessage } from '../api/errors'
import ConfirmDialog from '../components/ConfirmDialog'
import Avatar from '../components/Avatar'
import GoogleButton from '../components/GoogleButton'
import IngredientInput from '../components/IngredientInput'

const MAX_AVATAR_MB = 10 // same limit as the /uploads endpoint for images
const BIO_MAX = 500 // bio column is 500 characters
const INGREDIENT_MAX = 40

const SECTIONS = [
  { id: 'profile', label: 'Edit profile' },
  { id: 'food', label: 'Food preferences' },
  { id: 'account', label: 'Account' },
]

// The only dietary options shown. Other saved values (e.g. "Keto" from the
// old popup) are kept untouched when saving.
const DIET_OPTIONS = ['Halal', 'Vegetarian', 'Vegan']

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

const apiError = (err) => errorMessage(err, 'Could not save. Please try again.')

// Case-insensitive, de-duplicated list. The 3 shown options get their
// standard spelling; anything else keeps its saved spelling.
function normaliseDiet(list) {
  const out = []
  const seen = new Set()
  for (const raw of list || []) {
    const value = String(raw).trim()
    const key = value.toLowerCase()
    if (!value || seen.has(key)) continue
    seen.add(key)
    out.push(DIET_OPTIONS.find((o) => o.toLowerCase() === key) || value)
  }
  return out
}

function dietKey(list) {
  return normaliseDiet(list).map((v) => v.toLowerCase()).sort().join('|')
}

function SectionHeading({ title, helper }) {
  return (
    <div className="mb-4">
      <h2 className="text-base font-bold text-[#261814]">{title}</h2>
      {helper && <p className="text-sm text-[#8d7168] mt-1">{helper}</p>}
    </div>
  )
}

// submit: the button submits its <form> (Enter works) instead of calling onSave
function SaveRow({ onSave, disabled, saving, saved, error, submit = false, buttonText = 'Save', savingText = 'Saving...', successText = 'Saved' }) {
  return (
    <div className="pt-2">
      <div className="flex items-center gap-4">
        <button
          type={submit ? 'submit' : 'button'}
          onClick={submit ? undefined : onSave}
          disabled={disabled || saving}
          className={`btn-primary w-auto px-6 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${FOCUS_RING}`}
        >
          {saving ? savingText : buttonText}
        </button>
        {/* Always in the DOM so screen readers announce "Saved" when it appears */}
        <span role="status" aria-live="polite" className="inline-flex items-center gap-1 text-sm font-semibold text-green-600">
          {saved && (
            <>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              {successText}
            </>
          )}
        </span>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 mt-3">{error}</p>}
    </div>
  )
}

export default function Settings() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user, token, updateUser, logoutUser } = useAuth()

  const tabParam = searchParams.get('tab')
  const activeTab = SECTIONS.some((s) => s.id === tabParam) ? tabParam : 'profile'

  // Loaded profile (last saved values)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)

  // Drafts (kept when switching sections)
  const [bio, setBio] = useState('')
  const [dietary, setDietary] = useState([])
  const [ingredients, setIngredients] = useState([])
  const [newIngredient, setNewIngredient] = useState('')

  // Account drafts. Passwords live only in this state and are cleared after use.
  const [usernameDraft, setUsernameDraft] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)

  // Save status per section: { saving, saved, error }
  const [status, setStatus] = useState({ profile: {}, food: {}, username: {}, password: {} })
  const savedTimers = useRef({})
  const busy = useRef({}) // blocks a second submit while one is running

  // Avatar
  const avatarInputRef = useRef(null)
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)

  const [confirmLogout, setConfirmLogout] = useState(false)

  // Google: { connected, email, has_password }. null until loaded, or if that fails
  const [google, setGoogle] = useState(null)
  const [googleButton, setGoogleButton] = useState('loading')
  const [googleError, setGoogleError] = useState('')
  const [googleBusy, setGoogleBusy] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  useEffect(() => {
    if (!token) {
      navigate('/login')
      return
    }
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const res = await getMyProfile()
        if (cancelled) return
        const p = res.data
        setProfile(p)
        setUsernameDraft(p.username || '')
        setBio(p.bio || '')
        setDietary(p.dietary_preferences || [])
        setIngredients(p.frequently_used_ingredients || [])
      } catch {
        if (!cancelled) setLoadError('Could not load your settings.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [token, navigate, attempt])

  useEffect(() => {
    if (!token) return
    let current = true
    getGoogleStatus()
      .then((res) => { if (current) setGoogle(res.data) })
      .catch(() => {}) // the rest of Settings works without it
    return () => { current = false }
  }, [token])

  useEffect(() => {
    const timers = savedTimers.current
    return () => Object.values(timers).forEach(clearTimeout)
  }, [])

  const setSection = (section, value) =>
    setStatus((prev) => ({ ...prev, [section]: value }))

  // Typing again in a section clears its error
  const clearError = (section) =>
    setStatus((prev) => (prev[section]?.error ? { ...prev, [section]: {} } : prev))

  const flashSaved = (section) => {
    setSection(section, { saved: true })
    clearTimeout(savedTimers.current[section])
    savedTimers.current[section] = setTimeout(() => setSection(section, {}), 2000)
  }

  // ── Dirty checks ──────────────────────────────────────────────────────────
  const bioDirty = profile !== null && bio !== (profile.bio || '')
  const usernameDirty = profile !== null && usernameDraft.trim() !== '' && usernameDraft.trim() !== (profile.username || '')
  const foodDirty = profile !== null && (
    dietKey(dietary) !== dietKey(profile.dietary_preferences) ||
    JSON.stringify(ingredients) !== JSON.stringify(profile.frequently_used_ingredients || [])
  )

  // ── Edit profile ──────────────────────────────────────────────────────────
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
      setProfile((prev) => ({ ...prev, avatar_url: res.data.avatar_url }))
      updateUser?.({ avatar_url: res.data.avatar_url || null })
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

  const handleRemoveAvatar = async () => {
    setConfirmRemove(false)
    setAvatarError('')
    setAvatarUploading(true)
    try {
      const res = await updateMyProfile({ avatar_url: '' })
      setProfile((prev) => ({ ...prev, avatar_url: res.data.avatar_url }))
      updateUser?.({ avatar_url: res.data.avatar_url || null })
    } catch (err) {
      setAvatarError(apiError(err))
    } finally {
      setAvatarUploading(false)
    }
  }

  const handleSaveBio = async () => {
    setSection('profile', { saving: true })
    try {
      const res = await updateMyProfile({ bio })
      setProfile((prev) => ({ ...prev, bio: res.data.bio }))
      setBio(res.data.bio || '')
      flashSaved('profile')
    } catch (err) {
      setSection('profile', { error: apiError(err) })
    }
  }

  const handleSaveUsername = async (e) => {
    e.preventDefault()
    if (!usernameDirty || busy.current.username) return
    busy.current.username = true
    setSection('username', { saving: true })
    try {
      const res = await updateAccount({ username: usernameDraft.trim() })
      setProfile((prev) => ({ ...prev, username: res.data.username }))
      setUsernameDraft(res.data.username || '')
      updateUser?.({ username: res.data.username })
      flashSaved('username')
    } catch (err) {
      setSection('username', { error: apiError(err) })
    } finally {
      busy.current.username = false
    }
  }

  // ── Food preferences ──────────────────────────────────────────────────────
  const isDietSelected = (option) =>
    dietary.some((v) => String(v).trim().toLowerCase() === option.toLowerCase())

  const toggleDiet = (option) => {
    const key = option.toLowerCase()
    setDietary((prev) =>
      isDietSelected(option)
        ? prev.filter((v) => String(v).trim().toLowerCase() !== key)
        : [...prev, option]
    )
  }

  const addIngredient = (name) => {
    const exists = ingredients.some((i) => i.toLowerCase() === name.toLowerCase())
    if (!exists) setIngredients((prev) => [...prev, name.charAt(0).toUpperCase() + name.slice(1)])
    setNewIngredient('')
  }

  const removeIngredient = (name) =>
    setIngredients((prev) => prev.filter((i) => i !== name))

  const handleSaveFood = async () => {
    setSection('food', { saving: true })
    try {
      const res = await updateMyProfile({
        dietary_preferences: normaliseDiet(dietary),
        frequently_used_ingredients: ingredients,
      })
      setProfile((prev) => ({
        ...prev,
        dietary_preferences: res.data.dietary_preferences,
        frequently_used_ingredients: res.data.frequently_used_ingredients,
      }))
      setDietary(res.data.dietary_preferences || [])
      setIngredients(res.data.frequently_used_ingredients || [])
      flashSaved('food')
    } catch (err) {
      setSection('food', { error: apiError(err) })
    }
  }

  // ── Account ───────────────────────────────────────────────────────────────
  // An account made with Google has no password until the user sets one
  const noPassword = google?.has_password === false

  const changeGoogle = async (request) => {
    if (busy.current.google) return
    busy.current.google = true
    setGoogleBusy(true)
    setGoogleError('')
    try {
      const res = await request()
      setGoogle(res.data)
    } catch (err) {
      setGoogleError(errorMessage(err, 'That did not work. Please try again.'))
    } finally {
      busy.current.google = false
      setGoogleBusy(false)
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    if ((!currentPassword && !noPassword) || !newPassword || !confirmPassword || busy.current.password) return
    if (newPassword !== confirmPassword) {
      setSection('password', { error: 'Passwords do not match.' })
      return
    }
    busy.current.password = true
    setSection('password', { saving: true })
    try {
      await changePassword({ current_password: currentPassword, new_password: newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      if (noPassword) setGoogle((prev) => ({ ...prev, has_password: true }))
      flashSaved('password')
    } catch (err) {
      setSection('password', { error: apiError(err) })
    } finally {
      busy.current.password = false
    }
  }

  const handleLogout = () => {
    setConfirmLogout(false)
    logoutUser()
    navigate('/login')
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const username = profile?.username || user?.username || ''
  const email = profile?.email || user?.email || ''

  const renderProfile = () => (
    <div className="space-y-10">
      {/* Photo */}
      <section>
        <SectionHeading title="Profile photo" />
        <div className="flex flex-wrap items-center gap-5">
          <div className="relative">
            <Avatar
              username={username}
              src={profile?.avatar_url}
              alt={`${username || 'User'} profile photo`}
              size="w-20 h-20 text-2xl"
            />
            {avatarUploading && (
              <div className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center">
                <svg className="animate-spin w-6 h-6 text-white" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                </svg>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              disabled={avatarUploading}
              className={`btn-primary w-auto px-5 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`}
            >
              Change photo
            </button>
            {profile?.avatar_url && (
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                disabled={avatarUploading}
                className={`btn-outline w-auto px-5 text-[#261814] border-[#f7ddd5] disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`}
              >
                Remove photo
              </button>
            )}
          </div>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleAvatarChange}
            className="hidden"
            aria-label="Choose a profile photo"
          />
        </div>
        {avatarError && <p role="alert" className="text-sm text-red-600 mt-3">{avatarError}</p>}
      </section>

      {/* Username */}
      <form onSubmit={handleSaveUsername} noValidate>
        <label htmlFor="settings-username" className="block text-base font-bold text-[#261814] mb-2">
          Username
        </label>
        <input
          id="settings-username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          value={usernameDraft}
          onChange={(e) => { setUsernameDraft(e.target.value); clearError('username') }}
          aria-describedby="settings-username-help"
          className="input-field"
        />
        <p id="settings-username-help" className="text-xs text-[#8d7168] mt-2">
          3 to 30 characters. Letters, numbers, dots and underscores.
        </p>
        <SaveRow
          submit
          disabled={!usernameDirty}
          saving={status.username.saving}
          saved={status.username.saved}
          error={status.username.error}
        />
      </form>

      {/* Bio */}
      <section>
        <label htmlFor="settings-bio" className="block text-base font-bold text-[#261814] mb-2">
          Bio
        </label>
        <textarea
          id="settings-bio"
          rows={4}
          maxLength={BIO_MAX}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          placeholder="Tell the community about your cooking style"
          className="input-field resize-y"
        />
        <p className="text-xs text-[#8d7168] mt-2 text-right">{bio.length} / {BIO_MAX}</p>
        <SaveRow
          onSave={handleSaveBio}
          disabled={!bioDirty}
          saving={status.profile.saving}
          saved={status.profile.saved}
          error={status.profile.error}
        />
      </section>
    </div>
  )

  const renderFood = () => (
    <div className="space-y-10">
      <section>
        <SectionHeading
          title="Dietary needs"
          helper="Recipes that don't fit are left out of your For You feed and recommendations."
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Dietary needs">
          {DIET_OPTIONS.map((option) => {
            const selected = isDietSelected(option)
            return (
              <button
                key={option}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleDiet(option)}
                className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${FOCUS_RING} ${
                  selected
                    ? 'bg-[#261814] text-white border border-[#261814]'
                    : 'bg-white text-[#594139] border border-[#e1bfb5] hover:border-[#261814]'
                }`}
              >
                {option}
              </button>
            )
          })}
        </div>
      </section>

      <section>
        <SectionHeading
          title="Ingredients I usually have"
          helper="In Recommendations you can add these with one tap."
        />
        <label htmlFor="settings-ingredient" className="block text-sm font-semibold text-[#261814] mb-2">
          Add an ingredient
        </label>
        <IngredientInput
          id="settings-ingredient"
          maxLength={INGREDIENT_MAX}
          value={newIngredient}
          onChange={setNewIngredient}
          onPick={addIngredient}
          added={ingredients.map((i) => i.trim().toLowerCase())}
          placeholder="Type a name, like egg or rice, and pick it"
          className="input-field"
        />
        <div className="mt-4">
          {ingredients.length === 0 ? (
            <p className="text-sm text-[#8d7168]">No ingredients added yet</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {ingredients.map((name) => (
                <li
                  key={name}
                  className="inline-flex items-center gap-1.5 bg-[#fff1ed] text-[#261814] text-sm font-medium pl-3 pr-1.5 py-1 rounded-full"
                >
                  {name}
                  <button
                    type="button"
                    onClick={() => removeIngredient(name)}
                    aria-label={`Remove ${name}`}
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[#8d7168] hover:text-[#261814] hover:bg-white transition-colors ${FOCUS_RING}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <SaveRow
        onSave={handleSaveFood}
        disabled={!foodDirty}
        saving={status.food.saving}
        saved={status.food.saved}
        error={status.food.error}
      />
    </div>
  )

  const renderAccount = () => (
    <div className="space-y-10">
      {/* Email (read-only for now) */}
      <section>
        <label htmlFor="settings-email" className="block text-base font-bold text-[#261814] mb-2">
          Email
        </label>
        <input
          id="settings-email"
          type="email"
          value={email}
          readOnly
          aria-describedby="settings-email-help"
          className="input-field bg-gray-50 text-[#8d7168] cursor-default"
        />
        <p id="settings-email-help" className="text-xs text-[#8d7168] mt-2">
          You use this email to log in. It can't be changed yet.
        </p>
      </section>

      {/* Google. Hidden when it is not set up and nothing is connected */}
      {google && (google.connected || googleButton !== 'off') && (
        <section>
          <SectionHeading
            title="Google"
            helper={google.connected
              ? `Connected as ${google.email}. You can log in with Google${noPassword ? '.' : ' or with your password.'}`
              : 'Connect your Google account to log in with one click. Your username and password still work.'}
          />
          {google.connected ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                disabled={noPassword || googleBusy}
                aria-describedby={noPassword ? 'settings-google-help' : undefined}
                className={`btn-outline w-auto px-6 text-[#261814] border-[#f7ddd5] disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS_RING}`}
              >
                {googleBusy ? 'Disconnecting...' : 'Disconnect'}
              </button>
              {noPassword && (
                <p id="settings-google-help" className="text-xs text-[#8d7168] mt-2">
                  Set a password first. Without it you can't log in after you disconnect Google.
                </p>
              )}
            </>
          ) : (
            <div className="max-w-xs">
              <GoogleButton
                text="continue_with"
                onState={setGoogleButton}
                onCredential={(credential) => changeGoogle(() => connectGoogle(credential))}
              />
            </div>
          )}
          {googleError && <p role="alert" className="text-sm text-red-600 mt-3">{googleError}</p>}
        </section>
      )}

      {/* Password */}
      <form onSubmit={handleChangePassword} noValidate className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#261814]">{noPassword ? 'Set a password' : 'Password'}</h2>
          {noPassword && (
            <p className="text-sm text-[#8d7168] mt-1">Then you can also log in with your username or email.</p>
          )}
        </div>
        {[
          ...(noPassword ? [] : [{ id: 'settings-current-password', label: 'Current password', value: currentPassword, set: setCurrentPassword, auto: 'current-password' }]),
          { id: 'settings-new-password', label: 'New password', value: newPassword, set: setNewPassword, auto: 'new-password' },
          { id: 'settings-confirm-password', label: 'Confirm new password', value: confirmPassword, set: setConfirmPassword, auto: 'new-password' },
        ].map((f) => (
          <div key={f.id}>
            <label htmlFor={f.id} className="block text-sm font-semibold text-[#261814] mb-2">
              {f.label}
            </label>
            <input
              id={f.id}
              type={showPasswords ? 'text' : 'password'}
              autoComplete={f.auto}
              value={f.value}
              onChange={(e) => { f.set(e.target.value); clearError('password') }}
              className="input-field"
            />
          </div>
        ))}
        <label className="inline-flex items-center gap-2 text-sm text-[#594139] cursor-pointer">
          <input
            type="checkbox"
            checked={showPasswords}
            onChange={(e) => setShowPasswords(e.target.checked)}
            className="w-4 h-4 accent-[#FF6B35]"
          />
          Show passwords
        </label>
        <SaveRow
          submit
          disabled={(!currentPassword && !noPassword) || !newPassword || !confirmPassword}
          saving={status.password.saving}
          saved={status.password.saved}
          error={status.password.error}
          buttonText={noPassword ? 'Set password' : 'Change password'}
          savingText="Saving..."
          successText="Password saved"
        />
      </form>

      <section className="pt-6 border-t border-[#f7ddd5]">
        <button
          type="button"
          onClick={() => setConfirmLogout(true)}
          className={`btn-outline w-auto px-6 text-red-600 border-[#f7ddd5] hover:bg-red-50 ${FOCUS_RING}`}
        >
          Log out
        </button>
      </section>
    </div>
  )

  return (
    <div className="min-h-page bg-white">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <h1
          className="text-2xl font-extrabold text-[#261814] mb-6 md:mb-8"
          style={{ fontFamily: 'Plus Jakarta Sans' }}
        >
          Settings
        </h1>

        {loading ? (
          <div className="flex justify-center py-20" role="status" aria-label="Loading settings">
            <svg className="animate-spin w-6 h-6 text-[#FF6B35]" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
            </svg>
          </div>
        ) : loadError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 bg-red-50 text-red-600 p-4 rounded-xl text-sm border border-red-200">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className={`btn-primary w-auto px-5 ${FOCUS_RING}`}
            >
              Try Again
            </button>
          </div>
        ) : (
          <div className="md:flex md:gap-10">
            {/* Section menu: pill tabs below md, vertical list from md */}
            <nav
              aria-label="Settings sections"
              className="flex flex-wrap md:flex-nowrap md:flex-col gap-2 md:gap-1 md:overflow-x-auto scrollbar-none md:w-56 md:flex-shrink-0 mb-6 md:mb-0"
            >
              {SECTIONS.map((s) => {
                const active = s.id === activeTab
                return (
                  <Link
                    key={s.id}
                    to={`/settings?tab=${s.id}`}
                    aria-current={active ? 'page' : undefined}
                    className={`whitespace-nowrap px-3 sm:px-4 py-2 rounded-full md:rounded-xl text-sm border transition-colors ${FOCUS_RING} ${
                      active
                        ? 'bg-[#fff1ed] text-[#261814] font-semibold border-[#fff1ed]'
                        : 'text-[#8d7168] font-medium border-[#f7ddd5] md:border-transparent hover:bg-gray-50 hover:text-[#261814]'
                    }`}
                  >
                    {s.label}
                  </Link>
                )
              })}
            </nav>

            <div className="flex-1 min-w-0 md:border md:border-[#f7ddd5] md:rounded-2xl md:p-8">
              {activeTab === 'profile' && renderProfile()}
              {activeTab === 'food' && renderFood()}
              {activeTab === 'account' && renderAccount()}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmRemove}
        title="Remove profile photo?"
        message="Your initials will be shown instead."
        confirmLabel="Remove"
        danger
        onConfirm={handleRemoveAvatar}
        onCancel={() => setConfirmRemove(false)}
      />
      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect Google?"
        message="You can still log in with your username or email and your password."
        confirmLabel="Disconnect"
        danger
        onConfirm={() => { setConfirmDisconnect(false); changeGoogle(disconnectGoogle) }}
        onCancel={() => setConfirmDisconnect(false)}
      />
      <ConfirmDialog
        open={confirmLogout}
        title="Log out?"
        message="You will need to log in again to see your feed and saved recipes."
        confirmLabel="Log Out"
        onConfirm={handleLogout}
        onCancel={() => setConfirmLogout(false)}
      />
    </div>
  )
}
