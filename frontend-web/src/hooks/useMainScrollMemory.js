import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/**
 * Scroll memory for the app's scroll container (<main>), like Pinterest or
 * Instagram:
 *   - new navigation (PUSH / REPLACE): <main> starts at the top
 *   - back / forward (POP): <main> returns to where the user was
 *   - only the ?search changed on the same page (tabs, post popup): no scroll
 *
 * Positions are keyed by location.key, so the same URL visited twice keeps
 * two positions. They are mirrored to sessionStorage so refresh + Back works.
 * BrowserRouter has no <ScrollRestoration>, hence this small version.
 */

const STORAGE_KEY = 'recilink_scroll'
const MAX_ENTRIES = 50
const RESTORE_TIMEOUT_MS = 1500

function loadPositions() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (raw) return new Map(JSON.parse(raw))
  } catch {
    // Storage blocked or bad JSON: start empty
  }
  return new Map()
}

// One map for the whole tab session
const positions = loadPositions()

function remember(key, top) {
  if (!key) return
  positions.delete(key) // re-insert so the newest entries are kept
  positions.set(key, Math.round(top))
  while (positions.size > MAX_ENTRIES) {
    positions.delete(positions.keys().next().value)
  }
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...positions]))
  } catch {
    // Storage full or blocked: keep the in-memory copy only
  }
}

export default function useMainScrollMemory(mainRef) {
  const location = useLocation()
  const navigationType = useNavigationType()

  // Key of the history entry that is on screen now (scroll saves go here)
  const currentKeyRef = useRef(location.key)

  // Pathname before this location. Worked out once per location.key, so a
  // StrictMode re-run of the effect makes the same decision.
  const handledKeyRef = useRef(null)
  const lastPathRef = useRef(null)
  const prevPathRef = useRef(null)

  // Save the scroll position, at most once per frame. Listen on document in
  // the capture phase, because <main> is not rendered on the auth pages and
  // may mount later.
  useEffect(() => {
    let frame = 0
    const onScroll = (e) => {
      if (e.target !== mainRef.current || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (mainRef.current) remember(currentKeyRef.current, mainRef.current.scrollTop)
      })
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true })
      cancelAnimationFrame(frame)
    }
  }, [mainRef])

  // Layout effect: runs after the new page renders but before paint, so there
  // is no visible jump to the top before restoring.
  useLayoutEffect(() => {
    if (handledKeyRef.current !== location.key) {
      handledKeyRef.current = location.key
      prevPathRef.current = lastPathRef.current
      lastPathRef.current = location.pathname
    }
    currentKeyRef.current = location.key

    const main = mainRef.current
    if (!main) return

    const samePage = prevPathRef.current === location.pathname

    if (navigationType !== 'POP') {
      // Tabs (?tab=), the post popup (?post=) etc. keep the scroll position
      if (samePage) return
      main.scrollTop = 0
      return
    }

    // Back / forward (also the first load after a refresh)
    const target = positions.get(location.key)
    if (!target) {
      if (!samePage) main.scrollTop = 0
      return
    }

    // Pages load data async and may be too short at first: retry each frame
    // until the saved position is reachable, give up after 1.5 s, and stop if
    // the user starts scrolling.
    let frame = 0
    let stopped = false
    const start = performance.now()

    const stop = () => {
      if (stopped) return
      stopped = true
      cancelAnimationFrame(frame)
      window.removeEventListener('wheel', stop, true)
      window.removeEventListener('touchstart', stop, true)
      window.removeEventListener('keydown', stop, true)
    }

    const tryRestore = () => {
      if (stopped) return
      const reachable = main.scrollHeight - main.clientHeight
      if (reachable >= target || performance.now() - start > RESTORE_TIMEOUT_MS) {
        main.scrollTop = Math.min(target, Math.max(reachable, 0))
        stop()
        return
      }
      frame = requestAnimationFrame(tryRestore)
    }

    window.addEventListener('wheel', stop, { capture: true, passive: true })
    window.addEventListener('touchstart', stop, { capture: true, passive: true })
    window.addEventListener('keydown', stop, true)
    tryRestore()

    return stop
  }, [location.key, location.pathname, navigationType, mainRef])
}
