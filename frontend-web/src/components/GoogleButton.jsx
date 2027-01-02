import { useEffect, useRef, useState } from 'react'
import { prepareGoogle, setGoogleHandler } from '../utils/google'

/**
 * Google's own button (its rules do not allow a copy).
 * text: 'signin_with', 'signup_with' or 'continue_with'.
 * onState: 'loading', 'ready' or 'off' (not set up, or Google can't be reached).
 */
export default function GoogleButton({ text, onCredential, onState }) {
  const box = useRef(null)
  const handlers = useRef({})
  const [ready, setReady] = useState(false)

  useEffect(() => { handlers.current = { onCredential, onState } })

  useEffect(() => {
    let current = true
    const handler = (credential) => handlers.current.onCredential(credential)
    prepareGoogle()
      .then((ok) => {
        if (!current) return
        if (ok) {
          setGoogleHandler(handler)
          window.google.accounts.id.renderButton(box.current, {
            theme: 'outline',
            size: 'large',
            shape: 'pill',
            logo_alignment: 'center',
            text,
            locale: 'en',
            width: Math.min(400, Math.floor(box.current.clientWidth)),
          })
          setReady(true)
        }
        handlers.current.onState?.(ok ? 'ready' : 'off')
      })
      .catch(() => { if (current) handlers.current.onState?.('off') })
    return () => { current = false }
  }, [text])

  return (
    <div className="relative h-11">
      {!ready && <div className="absolute inset-0 max-w-[400px] mx-auto h-10 rounded-full bg-gray-100 animate-pulse" aria-hidden="true" />}
      <div ref={box} className="relative w-full flex justify-center [color-scheme:light]" />
    </div>
  )
}
