import { getGoogleClient } from '../api/auth'

const SCRIPT = 'https://accounts.google.com/gsi/client'

let ready = null
let onCredential = () => {}

// Google wants to be set up once per page load, and calls one function for
// every button. So the button on the screen says where the answer goes.
export const setGoogleHandler = (handler) => { onCredential = handler }

function loadScript() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT
    script.async = true
    script.onload = resolve
    script.onerror = () => { script.remove(); reject(new Error('Google did not load')) }
    document.head.appendChild(script)
  })
}

/** Resolves to true when the button can be shown, false when Google is not set up. */
export function prepareGoogle() {
  ready ??= (async () => {
    // The address of a shared link is new each time, so Google does not know it
    if (import.meta.env.MODE === 'share') return false
    const clientId = (await getGoogleClient()).data.client_id
    if (!clientId) return false
    await loadScript()
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (answer) => onCredential(answer.credential),
    })
    return true
  })().catch((error) => {
    ready = null // try again on the next page
    throw error
  })
  return ready
}
