// Time limits and friendly texts for every request

import { IS_ONLINE } from './config'

// The backend waits up to 10 seconds for Neo4j, so this must be longer
export const REQUEST_LIMIT_MS = IS_ONLINE ? 90000 : 20000

export const NO_ANSWER = "Can't reach ReciLink right now. Check your connection and try again."

/**
 * Text to show for an axios error.
 * No answer at all (offline, backend off, time limit): NO_ANSWER.
 * The backend explained it (e.g. "Username already taken"): its text.
 * Anything else: the fallback.
 */
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (!err?.response) return err?.isAxiosError ? NO_ANSWER : fallback
  const detail = err.response.data?.detail
  if (typeof detail === 'string' && detail) return detail
  // Validation errors come as a list: [{ msg, loc, ... }]
  if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') return detail[0].msg
  return fallback
}

/** The address itself is wrong: no such item (404) or not a valid id (422) */
export const isNotFound = (err) => [404, 422].includes(err?.response?.status)
