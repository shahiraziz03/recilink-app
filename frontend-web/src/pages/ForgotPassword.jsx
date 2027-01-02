import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { forgotPassword, resetPassword } from '../api/auth'
import { errorMessage } from '../api/errors'
import loginImage from '../assets/login_images/screen.webp'

const CODE_LENGTH = 6
const MIN_PASSWORD = 8 // same rule as the backend (account_rules.py)
const RESEND_WAIT_S = 30

const INPUT = 'input-field shadow-sm bg-white border-gray-200 focus:ring-4 focus:ring-[#FE6B36]/10 focus:border-[#FE6B36]'
const LABEL = 'block text-xs sm:text-sm font-semibold text-gray-700 mb-1.5'
const TEXT_LINK = 'text-[#FE6B36] hover:text-[#e55928] font-semibold transition-colors'

function Spinner() {
  return (
    <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
    </svg>
  )
}

/**
 * Forgot password in two steps: the email gets a 6-digit code, then the code
 * and a new password. The page never says if an email has an account.
 * The code and the passwords stay in this component only.
 */
export default function ForgotPassword() {
  const navigate = useNavigate()
  const location = useLocation()
  const [step, setStep] = useState('email') // 'email' | 'code'
  const [email, setEmail] = useState(() => location.state?.email || '') // from Login
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const [saving, setSaving] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(0) // until "Send a new code" works again
  const busy = useRef(false) // no double submit, also before the state updates

  useEffect(() => {
    if (secondsLeft <= 0) return
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [secondsLeft])

  const sentTo = email.trim()

  const sendCode = async () => {
    if (busy.current || !sentTo) return
    busy.current = true
    setSending(true)
    setError('')
    setNotice('')
    try {
      await forgotPassword(sentTo)
      if (step === 'code') setNotice('We sent a new code if this email has an account.')
      setStep('code')
      setSecondsLeft(RESEND_WAIT_S)
    } catch (err) {
      setError(errorMessage(err, 'Could not send the code. Please try again.'))
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  const handleSend = (e) => {
    e.preventDefault()
    sendCode()
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (busy.current || code.length !== CODE_LENGTH || !newPassword || !confirmPassword) return
    setNotice('')
    if (newPassword.length < MIN_PASSWORD) {
      setError('Use at least 8 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }
    busy.current = true
    setSaving(true)
    setError('')
    try {
      await resetPassword({ email: sentTo, code, new_password: newPassword })
      navigate('/login', { replace: true, state: { message: 'Password changed. You can log in now.' } })
    } catch (err) {
      setError(errorMessage(err, 'Could not save your new password. Please try again.'))
      busy.current = false
      setSaving(false)
    }
  }

  const backToEmail = () => {
    setStep('email')
    setCode('')
    setNewPassword('')
    setConfirmPassword('')
    setError('')
    setNotice('')
  }

  // Typing clears the message
  const typed = (set) => (e) => {
    set(e.target.value)
    setError('')
  }

  const canSave = code.length === CODE_LENGTH && newPassword !== '' && confirmPassword !== '' && !saving

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#fff8f6]">
      {/* Left side: Image and Text overlay */}
      <div className="hidden md:flex md:w-[55%] relative bg-gray-900 overflow-hidden group">
        <img
          src={loginImage}
          alt="Delicious food collection"
          className="absolute inset-0 w-full h-full object-cover transition-transform duration-[15000ms] ease-linear group-hover:scale-110"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-black/40" />

        {/* Logo at top left */}
        <div className="absolute top-8 left-8 flex items-center gap-2 group/logo cursor-pointer z-10" onClick={() => navigate('/')}>
          <div className="w-8 h-8 rounded-lg bg-[#FE6B36] flex items-center justify-center text-white font-bold shadow-sm transition-transform group-hover/logo:scale-105">
            R
          </div>
          <span className="font-bold text-xl tracking-tight text-white transition-opacity group-hover/logo:opacity-90">ReciLink</span>
        </div>

        <div className="absolute bottom-12 left-12 right-12 text-white z-10">
          <h1 className="text-4xl xl:text-5xl font-bold mb-4 leading-tight drop-shadow-md">
            Find your next <span className="italic font-serif text-[#FE6B36]">favourite</span> dish.
          </h1>
          <p className="text-base xl:text-lg text-gray-200 max-w-md leading-relaxed drop-shadow-sm">
            Find recipes that fit your taste and the food you have at home.
          </p>
        </div>
      </div>

      {/* Right side: the form */}
      <div className="w-full md:w-[45%] flex flex-col items-center justify-center bg-[#fff8f6] px-6 sm:px-12 lg:px-16 overflow-y-auto">
        <div className="w-full max-w-md py-8">
          {/* Logo icon for mobile only */}
          <div className="flex md:hidden justify-center mb-8">
            <div className="w-12 h-12 bg-[#FE6B36] rounded-xl flex items-center justify-center transform rotate-3 shadow-lg hover:rotate-6 transition-transform">
              <svg className="w-6 h-6 text-white transform -rotate-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
              </svg>
            </div>
          </div>

          {step === 'email' ? (
            <>
              <div className="text-left mb-8">
                <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-2">Forgot your password?</h2>
                <p className="text-sm sm:text-base text-gray-500">Enter your email and we will send you a 6-digit code.</p>
              </div>

              {error && (
                <div role="alert" className="bg-red-50 text-red-600 p-3 rounded-lg mb-5 text-sm border border-red-200 shadow-sm">
                  {error}
                </div>
              )}

              <form onSubmit={handleSend} className="space-y-5">
                <div>
                  <label htmlFor="forgot-email" className={LABEL}>Email</label>
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    autoComplete="email"
                    autoFocus
                    className={INPUT}
                    placeholder="chef.wan@example.com"
                    value={email}
                    onChange={typed(setEmail)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={sending || !sentTo}
                  className="btn-primary gap-2 mt-2 shadow-md hover:shadow-lg shadow-[#FE6B36]/20 bg-gradient-to-r from-[#FE6B36] to-[#ff8454] disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {sending ? <><Spinner /> Sending...</> : 'Send code'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="text-left mb-8">
                <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-2">Check your email</h2>
                <p className="text-sm sm:text-base text-gray-500">
                  If <span className="font-semibold text-gray-700 break-all">{sentTo}</span> has an account, we sent a code. It works for 15 minutes.
                </p>
              </div>

              {notice && !error && (
                <div role="status" className="bg-green-50 text-green-700 p-3 rounded-lg mb-5 text-sm border border-green-200 shadow-sm">
                  {notice}
                </div>
              )}

              {error && (
                <div role="alert" className="bg-red-50 text-red-600 p-3 rounded-lg mb-5 text-sm border border-red-200 shadow-sm">
                  {error}
                </div>
              )}

              <form onSubmit={handleSave} className="space-y-5">
                <div>
                  <label htmlFor="forgot-code" className={LABEL}>Code</label>
                  <input
                    id="forgot-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={CODE_LENGTH}
                    className={`${INPUT} tracking-[0.3em]`}
                    placeholder="123456"
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))
                      setError('')
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="forgot-new-password" className={LABEL}>New password</label>
                  <input
                    id="forgot-new-password"
                    type={showPasswords ? 'text' : 'password'}
                    autoComplete="new-password"
                    className={INPUT}
                    placeholder="••••••••"
                    value={newPassword}
                    onChange={typed(setNewPassword)}
                  />
                </div>

                <div>
                  <label htmlFor="forgot-confirm-password" className={LABEL}>Confirm new password</label>
                  <input
                    id="forgot-confirm-password"
                    type={showPasswords ? 'text' : 'password'}
                    autoComplete="new-password"
                    className={INPUT}
                    placeholder="••••••••"
                    value={confirmPassword}
                    onChange={typed(setConfirmPassword)}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <input
                    id="forgot-show-passwords"
                    type="checkbox"
                    className="w-4 h-4 rounded border-gray-300 text-[#FE6B36] focus:ring-[#FE6B36] transition-colors"
                    checked={showPasswords}
                    onChange={(e) => setShowPasswords(e.target.checked)}
                  />
                  <label htmlFor="forgot-show-passwords" className="text-xs sm:text-sm font-medium text-gray-600">Show passwords</label>
                </div>

                <button
                  type="submit"
                  disabled={!canSave}
                  className="btn-primary gap-2 mt-2 shadow-md hover:shadow-lg shadow-[#FE6B36]/20 bg-gradient-to-r from-[#FE6B36] to-[#ff8454] disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {saving ? <><Spinner /> Saving...</> : 'Save new password'}
                </button>
              </form>

              <div className="mt-6 flex flex-wrap justify-between gap-3 text-xs sm:text-sm">
                <button
                  type="button"
                  onClick={sendCode}
                  disabled={secondsLeft > 0 || sending}
                  className={`${TEXT_LINK} disabled:text-gray-400 disabled:cursor-not-allowed`}
                >
                  {sending ? 'Sending...' : secondsLeft > 0 ? `Send a new code (${secondsLeft}s)` : 'Send a new code'}
                </button>
                <button type="button" onClick={backToEmail} disabled={sending || saving} className={TEXT_LINK}>
                  Use another email
                </button>
              </div>
            </>
          )}

          <p className="mt-8 text-center text-gray-600 text-xs sm:text-sm">
            <Link to="/login" className="text-[#FE6B36] hover:text-[#e55928] font-bold transition-colors">
              Back to log in
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}
