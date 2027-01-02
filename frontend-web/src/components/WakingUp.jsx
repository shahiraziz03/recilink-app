import { useEffect, useState } from 'react'
import { BASE_URL, IS_ONLINE } from '../api/config'

const QUIET_MS = 3000

/** Tells the visitor why the first page takes long, when the free server was asleep. */
export default function WakingUp() {
  const [waiting, setWaiting] = useState(false)

  useEffect(() => {
    if (!IS_ONLINE) return
    let current = true
    const timer = setTimeout(() => setWaiting(true), QUIET_MS)
    const done = () => {
      clearTimeout(timer)
      if (current) setWaiting(false)
    }
    fetch(`${BASE_URL}/health`).then(done, done)
    return () => { current = false; clearTimeout(timer) }
  }, [])

  if (!waiting) return null
  return (
    <div role="status" className="fixed inset-x-4 bottom-20 md:bottom-4 z-50 flex justify-center pointer-events-none">
      <p className="rounded-2xl bg-[#261814] px-5 py-3 text-sm text-white shadow-lg text-center">
        ReciLink was asleep and is starting. This can take about a minute.
      </p>
    </div>
  )
}
