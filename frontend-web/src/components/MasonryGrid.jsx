import { useState, useEffect, useMemo, useRef, memo, startTransition } from 'react'
import { cardPhoto, loadPhotoRatio, photoRatio } from '../utils/photo'

const FIRST = 15            // cards to start with
const STEP = 10             // cards added at a time after that, so scrolling stays smooth
const PHOTOS = 20           // photos that start loading before their card is added
const AHEAD = 1400          // px below the screen where the next cards are added
const MAX_PHOTO = 480       // max-h of the photo in PostCard

const columnCount = () =>
  window.innerWidth >= 1536 ? 5 : window.innerWidth >= 1280 ? 4 : window.innerWidth >= 768 ? 3 : 2

const emptyColumns = (count) => Array.from({ length: count }, () => [])

/** About how high a card will be. Only used until the card is on the page. */
function cardHeight(post, width) {
  const lines = (text, letter) => Math.min(2, Math.ceil(((text || '').length * letter) / width))
  const ratio = photoRatio(cardPhoto(post)) || 1
  return Math.min(MAX_PHOTO, width / ratio) + 56 + 19 * lines(post.recipe?.title, 7.6) + 15 * lines(post.reason, 5.8)
}

/**
 * Each post goes to the column that is the shortest at that moment.
 * evenOut: the highest cards first, so the columns end at about the same place.
 */
function place(columns, heights, posts, width, evenOut = false) {
  const next = [...columns]
  const now = [...heights]
  const order = evenOut ? [...posts].sort((a, b) => cardHeight(b, width) - cardHeight(a, width)) : posts
  order.forEach((post) => {
    const shortest = now.indexOf(Math.min(...now))
    next[shortest] = [...next[shortest], post.id]
    now[shortest] += cardHeight(post, width)
  })
  return next
}

function SkeletonCard({ tall }) {
  return (
    <div className="mb-5 animate-pulse">
      <div className={`w-full rounded-2xl bg-[#fde3db] ${tall ? 'h-72' : 'h-48'}`} />
      <div className="pt-2 px-0.5 space-y-1.5">
        <div className="h-3.5 bg-[#fde3db] rounded-full w-3/4" />
        <div className="h-3 bg-[#fde3db] rounded-full w-1/2" />
      </div>
    </div>
  )
}

/** A column without new cards is not drawn again. */
const Column = memo(function Column({ col, ids, byId, renderItem, showMore }) {
  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <div data-cards>
        {ids.map((id) => byId.has(id) && (
          <div key={id} className="animate-card-in">{renderItem(byId.get(id))}</div>
        ))}
      </div>
      <div data-end className="flex-1" aria-hidden="true">
        {showMore && (ids.length > 0
          ? <div className="h-full min-h-[280px] rounded-2xl bg-[#fde3db] animate-pulse" />
          : [0, 1, 2].map((i) => <SkeletonCard key={i} tall={(col + i) % 2 === 0} />))}
      </div>
    </div>
  )
})

/**
 * Feed of photo cards in columns of about the same length. A card never moves
 * to another column, also when more cards come in. Cards are added a few at a
 * time, just before you get there, and only when the size of their photo is
 * known, so nothing jumps.
 * hasMore: more posts are on their way, so the columns end with a placeholder.
 * Without any card yet, that is the loading screen.
 * isComplete: these are all posts, so the feed ends with a short line.
 * onColumns gets the columns after each change. Given back as startColumns,
 * the feed is there again at once, as it was.
 */
export default function MasonryGrid({ items, renderItem, hasMore = false, isComplete = false, startColumns, onColumns }) {
  const [columns, setColumns] = useState(() => (
    startColumns?.length === columnCount() ? startColumns : emptyColumns(columnCount())
  ))
  const [isNear, setIsNear] = useState(true) // the end of a column is close to the screen
  const gridRef = useRef(null)

  const byId = useMemo(() => new Map(items.map((post) => [post.id, post])), [items])
  const waiting = useMemo(() => {
    const placed = new Set(columns.flat())
    return items.filter((post) => !placed.has(post.id))
  }, [items, columns])

  useEffect(() => onColumns?.(columns), [columns, onColumns])

  // Another number of columns: put the cards that are there in the new ones
  useEffect(() => {
    const onResize = () => {
      const count = columnCount()
      if (count === columns.length) return
      const placed = new Set(columns.flat())
      const width = gridRef.current.clientWidth / count - 16
      setColumns(place(emptyColumns(count), Array(count).fill(0), items.filter((p) => placed.has(p.id)), width))
      setIsNear(false)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [columns, items])

  // Add the next cards
  useEffect(() => {
    if (!isNear || waiting.length === 0) return
    let cancelled = false
    const isFirst = columns.every((ids) => ids.length === 0)
    // The last cards go together
    const isLast = !isFirst && !hasMore && waiting.length <= STEP * 2
    const next = isLast ? waiting : waiting.slice(0, isFirst ? FIRST : STEP)
    waiting.slice(0, PHOTOS).forEach((post) => loadPhotoRatio(cardPhoto(post)))
    Promise.all(next.map((post) => loadPhotoRatio(cardPhoto(post)))).then(() => {
      if (cancelled) return
      const cards = [...gridRef.current.querySelectorAll('[data-cards]')]
      const added = place(columns, cards.map((el) => el.offsetHeight), next, cards[0].clientWidth, isLast)
      startTransition(() => { // scrolling goes first
        setColumns(added)
        setIsNear(false)
      })
    })
    return () => {
      cancelled = true
    }
  }, [isNear, waiting, columns, hasMore])

  // Is the end of any column close? Looks again after each change.
  const isWaiting = waiting.length > 0
  useEffect(() => {
    if (!isWaiting || isNear) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setIsNear(true)
      },
      { root: document.querySelector('main'), rootMargin: `${AHEAD}px 0px` }
    )
    gridRef.current.querySelectorAll('[data-end]').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [isWaiting, isNear, columns])

  return (
    <>
      <div ref={gridRef} className="flex items-stretch gap-4">
        {columns.map((ids, col) => (
          <Column key={col} col={col} ids={ids} byId={byId} renderItem={renderItem} showMore={hasMore || isWaiting} />
        ))}
      </div>
      {isComplete && !isWaiting && (
        <p className="text-center text-[13px] text-[#8d7168] py-8">You're all caught up.</p>
      )}
    </>
  )
}
