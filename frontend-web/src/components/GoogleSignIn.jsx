import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { googleLogin } from '../api/auth'
import { errorMessage } from '../api/errors'
import { useAuth } from '../context/AuthContext'
import GoogleButton from './GoogleButton'

/**
 * "Or continue with" and the Google button, for Login and Register.
 * An email that already has an account asks for its password once, and after
 * that both ways to log in work.
 */
export default function GoogleSignIn({ text, className = '' }) {
  const navigate = useNavigate()
  const { loginUser } = useAuth()
  const [state, setState] = useState('loading')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(null) // the Google token that waits for the password
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  const close = () => { setPending(null); setPassword(''); setError('') }

  useEffect(() => {
    if (!pending) return
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending])

  const signIn = async (credential, typed) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      const res = await googleLogin(credential, typed)
      loginUser(res.data.user, res.data.access_token)
      navigate('/')
    } catch (err) {
      if (err?.response?.status === 409 && !typed) setPending(credential)
      else setError(errorMessage(err, 'Google sign-in did not work. Please try again.'))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  if (state === 'off') return null

  return (
    <div className={className}>
      <div className="flex items-center">
        <div className="flex-1 border-t border-gray-200"></div>
        <span className="px-4 text-[10px] sm:text-xs font-semibold text-gray-400 uppercase tracking-widest">Or continue with</span>
        <div className="flex-1 border-t border-gray-200"></div>
      </div>
      <div className="mt-6">
        <GoogleButton text={text} onState={setState} onCredential={(credential) => signIn(credential)} />
      </div>
      {error && !pending && <p role="alert" className="mt-3 text-sm text-red-600 text-center">{error}</p>}
      {busy && !pending && <p role="status" className="mt-3 text-sm text-gray-500 text-center">Signing you in...</p>}

      {pending && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 animate-fade-in"
          onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="google-connect-title"
            onSubmit={(e) => { e.preventDefault(); if (password) signIn(pending, password) }}
            className="bg-white rounded-3xl w-full max-w-sm shadow-2xl p-6 animate-slide-up"
          >
            <h3 id="google-connect-title" className="text-lg font-bold text-[#261814] mb-2">You already have an account</h3>
            <p className="text-sm text-[#8d7168] mb-5">
              This email is already used on ReciLink. Enter your ReciLink password once to connect Google. After that you can log in both ways.
            </p>
            <label htmlFor="google-connect-password" className="block text-sm font-semibold text-[#261814] mb-2">ReciLink password</label>
            <input
              id="google-connect-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError('') }}
              className="input-field"
            />
            {error && <p role="alert" className="text-sm text-red-600 mt-3">{error}</p>}
            <div className="flex gap-3 justify-end mt-6">
              <button
                type="button"
                onClick={close}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold text-[#261814] bg-gray-100 hover:bg-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!password || busy}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#FF6B35] hover:bg-[#e85a28] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy ? 'Connecting...' : 'Connect and sign in'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
