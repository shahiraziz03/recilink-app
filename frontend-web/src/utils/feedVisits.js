// Back to the feed shows it as you left it: same tab, filters, posts and
// columns. So useMainScrollMemory lands on the same card. One entry per place
// in the browser history (location.key).
const VISITS_MAX = 10
const visits = new Map()

export const getVisit = (key) => visits.get(key)

export function rememberVisit(key, changes) {
  const visit = { ...visits.get(key), ...changes }
  visits.delete(key) // re-insert so the newest entries are kept
  visits.set(key, visit)
  while (visits.size > VISITS_MAX) visits.delete(visits.keys().next().value)
}

/** After an edit, so Back shows the new version. Your like stays as it was. */
export function updateVisitedPost(post) {
  for (const visit of visits.values()) {
    visit.posts = visit.posts?.map((p) => (p.id === post.id ? { ...p, ...post, is_liked: p.is_liked, likes_count: p.likes_count } : p))
  }
}
