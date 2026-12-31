import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { getRecipes, searchRecipes } from '../api/recipes'
import RecipeTile from '../components/RecipeTile'

// ── Filters ───────────────────────────────────────────────────────────────────
const CUISINE_FILTERS = ['All', 'Malaysian', 'Asian', 'Western', 'Fusion', 'Italian', 'American']
const DIFFICULTY_FILTERS = ['Easy', 'Medium', 'Hard']
const DIET_FILTERS = [
  { value: 'halal', label: 'Halal' },
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
]
// Prep + cook minutes, sent as max_time
const TIME_FILTERS = [
  { value: 15, label: 'Up to 15 min' },
  { value: 30, label: 'Up to 30 min' },
  { value: 60, label: 'Up to 1 hour' },
]
// value is the tag sent to the API, label is shown
const TAG_FILTERS = [
  { value: 'ramadan', label: 'Ramadan' },
  { value: 'raya', label: 'Raya' },
  { value: 'chicken', label: 'Chicken' },
  { value: 'beef', label: 'Beef' },
  { value: 'seafood', label: 'Seafood' },
  { value: 'noodles', label: 'Noodles' },
  { value: 'rice', label: 'Rice' },
  { value: 'soup', label: 'Soup' },
  { value: 'dessert', label: 'Desserts' },
  { value: 'drink', label: 'Drinks' },
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'snack', label: 'Snacks' },
  { value: 'spicy', label: 'Spicy' },
]
const PAGE_SIZE = 24
const SEARCH_DEBOUNCE_MS = 400
const LIST_CACHE_MAX = 10

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const CHIP = `h-9 px-4 rounded-full text-sm font-semibold whitespace-nowrap flex-shrink-0 transition-colors ${FOCUS_RING}`
const CHIP_SMALL = `h-9 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap flex-shrink-0 transition-colors ${FOCUS_RING}`
const CHIP_ON = 'bg-[#261814] text-white'
const CHIP_OFF = 'bg-white text-[#594139] ring-1 ring-inset ring-[#e1bfb5] hover:bg-[#fff1ed]'

// ── Back restore ──────────────────────────────────────────────────────────────
// Lists already loaded, keyed by the filter state: { recipes, page, hasMore }.
// On Back the cached list renders on the first frame, so useMainScrollMemory
// lands on the same tile. Page 1 is not fetched again for a cached key.
const listCache = new Map()
// The last filter state (chips and search text), restored on Back
let lastFilters = null

function rememberList(key, entry) {
  listCache.delete(key)
  listCache.set(key, entry)
  while (listCache.size > LIST_CACHE_MAX) {
    listCache.delete(listCache.keys().next().value)
  }
}

const sortDiets = (diets) => [...diets].sort()

// ── Shelves (default view only) ───────────────────────────────────────────────
// All recipes, fetched once per page load (searchRecipes with no params) and
// kept here, so Back renders the shelves at once without a new request.
let shelfSource = null      // array once loaded
let shelfFailed = false     // the call failed: skip shelves this page load

const SHELF_MAX = 12
const SHELF_MIN = 4
const SWEET_WORDS = ['puding', 'pudding', 'kek', 'cake', 'kuih', 'cookie', 'brownie', 'mousse', 'aiskrim', 'ice cream']
const totalTimeOf = (r) => (r.prep_time || 0) + (r.cook_time || 0)

function uniqueTop(list) {
  const seen = new Set()
  const out = []
  for (const r of list) {
    if (seen.has(r.id)) continue
    seen.add(r.id)
    out.push(r)
    if (out.length === SHELF_MAX) break
  }
  return out
}

function buildShelves(source) {
  // Shelves only show recipes with a photo; the rest stay in the All recipes grid
  const all = source.filter((r) => String(r.image_url || '').trim() !== '')

  const isSweet = (r) =>
    (r.tags || []).some((t) => String(t).toLowerCase() === 'dessert') ||
    SWEET_WORDS.some((w) => String(r.title || '').toLowerCase().includes(w))

  const shelves = [
    {
      id: 'quick',
      title: 'Under 20 minutes',
      subtitle: 'Quick bites, drinks and simple meals',
      recipes: all
        .filter((r) => totalTimeOf(r) >= 1 && totalTimeOf(r) <= 20)
        .sort((a, b) => totalTimeOf(a) - totalTimeOf(b)),
    },
    {
      id: 'malaysian',
      title: 'Malaysian favourites',
      subtitle: 'Most saved by the community',
      seeAllCuisine: 'Malaysian',
      recipes: all
        .filter((r) => r.cuisine === 'Malaysian')
        .sort((a, b) => (b.saves_count || 0) - (a.saves_count || 0) || b.id - a.id),
    },
    {
      id: 'sweet',
      title: 'Sweet treats',
      subtitle: 'Desserts and kuih',
      recipes: all.filter(isSweet),
    },
    {
      id: 'saved',
      title: 'Most saved',
      subtitle: 'What people keep coming back to',
      recipes: all
        .filter((r) => (r.saves_count || 0) > 0)
        .sort((a, b) => b.saves_count - a.saves_count),
    },
  ]
  return shelves
    .map((shelf) => ({ ...shelf, recipes: uniqueTop(shelf.recipes) }))
    .filter((shelf) => shelf.recipes.length >= SHELF_MIN)
}

function filterKeyOf({ query, cuisine, difficulty, maxTime, tag, diets }) {
  return JSON.stringify([query.trim().toLowerCase(), cuisine, difficulty || '', maxTime || 0, tag || '', sortDiets(diets)])
}

// Search, cuisine, difficulty, time and tag use /recipes/search (all results
// at once). Diets alone still page through /recipes.
const isSearchMode = ({ query, cuisine, difficulty, maxTime, tag }) =>
  Boolean(query.trim() || cuisine !== 'All' || difficulty || maxTime || tag)

// ── Pieces ────────────────────────────────────────────────────────────────────
function SkeletonTile() {
  return (
    <div className="animate-pulse" aria-hidden="true">
      <div className="w-full aspect-[4/5] rounded-2xl bg-[#fff1ed]" />
      <div className="h-3.5 bg-[#fff1ed] rounded-full w-3/4 mt-2.5" />
    </div>
  )
}

const SHELF_TILE = 'w-[170px] sm:w-[190px] lg:w-[210px] flex-shrink-0 snap-start'
const ARROW = `w-8 h-8 rounded-full ring-1 ring-inset ring-[#e1bfb5] bg-white text-[#261814] items-center justify-center transition-colors hover:bg-[#fff1ed] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white ${FOCUS_RING}`

function ShelfHeading({ title, subtitle, children }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-3">
      <div className="min-w-0">
        <h2 className="text-lg font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>{title}</h2>
        {subtitle && <p className="text-sm text-[#8d7168] mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  )
}

function Shelf({ shelf, onOpen, onSeeAll }) {
  const rowRef = useRef(null)
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(false)

  const updateEnds = () => {
    const row = rowRef.current
    if (!row) return
    setAtStart(row.scrollLeft <= 2)
    setAtEnd(row.scrollLeft + row.clientWidth >= row.scrollWidth - 2)
  }

  // ResizeObserver also fires once on start, which sets the arrows
  useEffect(() => {
    const row = rowRef.current
    if (!row) return
    const observer = new ResizeObserver(() => updateEnds())
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  // Move by the number of fully visible tiles, landing on a tile edge, so the
  // first visible tile is never cut on the left
  const scrollBy = (direction) => {
    const row = rowRef.current
    const tile = row?.firstElementChild
    if (!row || !tile) return
    const style = getComputedStyle(row)
    const gap = parseFloat(style.columnGap) || 0
    const padLeft = parseFloat(style.paddingLeft) || 0
    const step = tile.getBoundingClientRect().width + gap
    const visible = Math.max(1, Math.floor((row.clientWidth - padLeft + gap) / step))
    const current = Math.round(row.scrollLeft / step)
    const target = Math.max(0, current + direction * visible)
    row.scrollTo({ left: target * step, behavior: 'smooth' })
  }

  return (
    <section aria-label={shelf.title}>
      <ShelfHeading title={shelf.title} subtitle={shelf.subtitle}>
        <div className="flex items-center gap-3 flex-shrink-0">
          {onSeeAll && (
            <button
              type="button"
              onClick={onSeeAll}
              className={`h-9 px-1 text-sm font-semibold text-[#261814] hover:underline underline-offset-4 rounded ${FOCUS_RING}`}
            >
              See all
            </button>
          )}
          {/* Desktop arrows; touch screens swipe instead */}
          <div className="hidden md:flex [@media(hover:none)]:hidden items-center gap-2">
            <button type="button" onClick={() => scrollBy(-1)} disabled={atStart} aria-label={`Scroll ${shelf.title} left`} className={`flex ${ARROW}`}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <button type="button" onClick={() => scrollBy(1)} disabled={atEnd} aria-label={`Scroll ${shelf.title} right`} className={`flex ${ARROW}`}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        </div>
      </ShelfHeading>

      <div
        ref={rowRef}
        onScroll={updateEnds}
        className="flex gap-4 overflow-x-auto snap-x snap-mandatory scroll-pl-1 scrollbar-none py-1 px-1 -mx-1"
      >
        {shelf.recipes.map((recipe) => (
          <div key={recipe.id} className={SHELF_TILE}>
            <RecipeTile fixedRatio recipe={recipe} onClick={() => onOpen(recipe)} />
          </div>
        ))}
      </div>
    </section>
  )
}

function SkeletonShelf() {
  return (
    <div aria-hidden="true">
      <div className="animate-pulse mb-3">
        <div className="h-5 bg-[#fff1ed] rounded-full w-40" />
        <div className="h-3.5 bg-[#fff1ed] rounded-full w-56 mt-2" />
      </div>
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={SHELF_TILE}><SkeletonTile /></div>
        ))}
      </div>
    </div>
  )
}

const GRID = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-x-5 gap-y-8'

// ── Discover page ─────────────────────────────────────────────────────────────
export default function Home() {
  const navigate = useNavigate()

  // Same visit (Back): restore the filters. Otherwise start clean.
  const restored = lastFilters

  const [search, setSearch] = useState(() => restored?.query ?? '')      // input text
  const [query, setQuery] = useState(() => restored?.query ?? '')        // debounced
  const [cuisine, setCuisine] = useState(() => restored?.cuisine ?? 'All')
  const [difficulty, setDifficulty] = useState(() => restored?.difficulty ?? null)
  const [maxTime, setMaxTime] = useState(() => restored?.maxTime ?? null)
  const [tag, setTag] = useState(() => restored?.tag ?? null)
  // Diet chips are manual filters, all off on load. Food preferences
  // personalise recommendations; Discover is the full collection.
  const [diets, setDiets] = useState(() => restored?.diets ?? [])

  const filterKey = filterKeyOf({ query, cuisine, difficulty, maxTime, tag, diets })
  const searchMode = isSearchMode({ query, cuisine, difficulty, maxTime, tag })
  const isDefaultView = !search.trim() && !query.trim() && cuisine === 'All' && !difficulty && !maxTime && !tag && diets.length === 0

  // Shelves data (module cache, so Back shows them on the first frame)
  const [shelfRecipes, setShelfRecipes] = useState(() => shelfSource)
  const [shelvesFailed, setShelvesFailed] = useState(() => shelfFailed)

  const [recipes, setRecipes] = useState(() => (filterKey && listCache.get(filterKey)?.recipes) || [])
  const [page, setPage] = useState(() => (filterKey && listCache.get(filterKey)?.page) || 1)
  const [hasMore, setHasMore] = useState(() => (filterKey && listCache.get(filterKey)?.hasMore) || false)
  const [loading, setLoading] = useState(() => !(filterKey && listCache.has(filterKey)))
  const [error, setError] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const genRef = useRef(0)              // bumps on filter change: older responses are dropped
  const loadingMoreRef = useRef(false)  // blocks a second request in the same frame
  const loadMoreRef = useRef(null)
  const sentinelRef = useRef(null)

  // Filters changed: show the cached list at once, or the skeleton
  // (reset during render, React's "reset state when a value changes")
  const [shownKey, setShownKey] = useState(filterKey)
  if (filterKey !== shownKey) {
    setShownKey(filterKey)
    const cached = filterKey ? listCache.get(filterKey) : null
    setRecipes(cached ? cached.recipes : [])
    setPage(cached ? cached.page : 1)
    setHasMore(cached ? cached.hasMore : false)
    setLoading(!cached)
    setError(false)
    setLoadingMore(false)
    setLoadMoreError(false)
  }

  // Remember the filters for Back
  useEffect(() => {
    lastFilters = { query, cuisine, difficulty, maxTime, tag, diets }
  })

  // Debounce the search text
  useEffect(() => {
    if (search === query) return
    const timer = setTimeout(() => setQuery(search), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [search, query])

  // All recipes for the shelves: once per page load, only when the default
  // view needs them. A failure just skips the shelves.
  useEffect(() => {
    if (!isDefaultView || shelfRecipes || shelvesFailed) return
    let cancelled = false
    searchRecipes({})
      .then((res) => {
        shelfSource = Array.isArray(res.data) ? res.data : []
        if (!cancelled) setShelfRecipes(shelfSource)
      })
      .catch(() => {
        shelfFailed = true
        if (!cancelled) setShelvesFailed(true)
      })
    return () => { cancelled = true }
  }, [isDefaultView, shelfRecipes, shelvesFailed])

  const shelves = shelfRecipes ? buildShelves(shelfRecipes) : []

  // First page for these filters (skipped when the list is cached)
  useEffect(() => {
    genRef.current += 1
    loadingMoreRef.current = false
    if (listCache.has(filterKey)) return
    const gen = genRef.current
    const key = filterKey
    const request = searchMode
      ? searchRecipes({
          q: query.trim() || undefined,
          cuisine: cuisine !== 'All' ? cuisine : undefined,
          difficulty: difficulty || undefined,
          maxTime: maxTime || undefined,
          tag: tag || undefined,
          preferences: diets,
        })
      : getRecipes(1, PAGE_SIZE, diets)

    request
      .then((res) => {
        if (gen !== genRef.current) return
        const list = Array.isArray(res.data) ? res.data : []
        const more = !searchMode && list.length === PAGE_SIZE
        setRecipes(list)
        setPage(1)
        setHasMore(more)
        setLoading(false)
        rememberList(key, { recipes: list, page: 1, hasMore: more })
      })
      .catch(() => {
        if (gen !== genRef.current) return
        setError(true)
        setLoading(false)
      })
    // query / cuisine / difficulty / maxTime / tag / diets only change together with filterKey
  }, [filterKey, attempt, searchMode, query, cuisine, difficulty, maxTime, tag, diets])

  // Next page (no search / cuisine / difficulty only)
  const loadMore = async () => {
    if (searchMode || loading || !hasMore || loadingMoreRef.current) return
    const gen = genRef.current
    const key = filterKey
    const nextPage = page + 1
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(false)
    try {
      const res = await getRecipes(nextPage, PAGE_SIZE, diets)
      if (gen !== genRef.current) return
      const pageList = Array.isArray(res.data) ? res.data : []
      const more = pageList.length === PAGE_SIZE
      const seen = new Set(recipes.map((r) => r.id))
      const next = [...recipes, ...pageList.filter((r) => !seen.has(r.id))]
      setRecipes(next)
      setPage(nextPage)
      setHasMore(more)
      rememberList(key, { recipes: next, page: nextPage, hasMore: more })
    } catch {
      if (gen === genRef.current) setLoadMoreError(true)
    } finally {
      if (gen === genRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }

  // The observer always calls the latest loadMore
  useEffect(() => {
    loadMoreRef.current = loadMore
  })

  // Load the next page 600px before the end of the grid scrolls into <main>
  useEffect(() => {
    if (searchMode || loading || loadingMore || !hasMore || loadMoreError) return
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) loadMoreRef.current?.()
      },
      { root: document.querySelector('main'), rootMargin: '600px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [searchMode, loading, loadingMore, hasMore, loadMoreError, page, filterKey])

  // ── Handlers ────────────────────────────────────────────────────────────────
  const toggleDiet = (value) => {
    setDiets((prev) => (prev.includes(value) ? prev.filter((d) => d !== value) : [...prev, value]))
  }

  const clearSearch = () => {
    setSearch('')
    setQuery('')
  }

  const clearAll = () => {
    clearSearch()
    setCuisine('All')
    setDifficulty(null)
    setMaxTime(null)
    setTag(null)
    setDiets([])
  }

  const retry = () => {
    shelfFailed = false // the shelves too, not only the list
    setShelvesFailed(false)
    setError(false)
    setLoading(true)
    setAttempt((a) => a + 1)
  }

  const anyActive = Boolean(search.trim() || cuisine !== 'All' || difficulty || maxTime || tag || diets.length > 0)
  const openRecipe = (recipe) => navigate(`/recipes/${recipe.id}`)

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 min-w-0">

      {/* ── Header ─────────────────────────────────────────────────── */}
      <h1 className="text-[28px] font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>
        Discover
      </h1>
      <p className="text-[15px] text-[#8d7168] mt-1">Recipes from home cooks and the ReciLink collection.</p>

      {/* ── Search ─────────────────────────────────────────────────── */}
      <div className="relative mt-5">
        <svg className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-[#8d7168] pointer-events-none"
          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
        </svg>
        <label htmlFor="discover-search" className="sr-only">Search recipes</label>
        <input
          id="discover-search"
          type="search"
          placeholder="Search recipes or ingredients"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-12 pl-11 pr-12 rounded-full bg-white border border-[#e1bfb5] text-[15px] text-[#261814] placeholder:text-[#8d7168] focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30 [&::-webkit-search-cancel-button]:hidden"
        />
        {search && (
          <button
            type="button"
            onClick={clearSearch}
            aria-label="Clear search"
            className={`absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-[#8d7168] hover:text-[#261814] hover:bg-[#fff1ed] transition-colors ${FOCUS_RING}`}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* ── Filters ────────────────────────────────────────────────── */}
      {/* Row 1: cuisine (single select) */}
      <div className="flex gap-2 overflow-x-auto scrollbar-none mt-4 py-1 px-1 -mx-1" role="group" aria-label="Cuisine">
        {CUISINE_FILTERS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCuisine(c)}
            aria-pressed={cuisine === c}
            className={`${CHIP} ${cuisine === c ? CHIP_ON : CHIP_OFF}`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Row 2: type of dish (one tag, tap again to clear) */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none mt-2 py-1 px-1 -mx-1" role="group" aria-label="Type of dish">
        {TAG_FILTERS.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setTag((prev) => (prev === t.value ? null : t.value))}
            aria-pressed={tag === t.value}
            className={`${CHIP_SMALL} ${tag === t.value ? CHIP_ON : CHIP_OFF}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Row 3: difficulty | cooking time (both tap again to clear) | diets (multi select) */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none mt-2 py-1 px-1 -mx-1">
        <div className="flex gap-2 flex-shrink-0" role="group" aria-label="Difficulty">
          {DIFFICULTY_FILTERS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDifficulty((prev) => (prev === d ? null : d))}
              aria-pressed={difficulty === d}
              className={`${CHIP_SMALL} ${difficulty === d ? CHIP_ON : CHIP_OFF}`}
            >
              {d}
            </button>
          ))}
        </div>
        <span className="w-px h-5 bg-[#e1bfb5] mx-1 flex-shrink-0" aria-hidden="true" />
        <div className="flex gap-2 flex-shrink-0" role="group" aria-label="Cooking time">
          {TIME_FILTERS.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setMaxTime((prev) => (prev === t.value ? null : t.value))}
              aria-pressed={maxTime === t.value}
              className={`${CHIP_SMALL} ${maxTime === t.value ? CHIP_ON : CHIP_OFF}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="w-px h-5 bg-[#e1bfb5] mx-1 flex-shrink-0" aria-hidden="true" />
        <div className="flex gap-2 flex-shrink-0" role="group" aria-label="Diet">
          {DIET_FILTERS.map((d) => (
            <button
              key={d.value}
              type="button"
              onClick={() => toggleDiet(d.value)}
              aria-pressed={diets.includes(d.value)}
              className={`${CHIP_SMALL} ${diets.includes(d.value) ? CHIP_ON : CHIP_OFF}`}
            >
              {d.label}
            </button>
          ))}
        </div>
        {anyActive && (
          <button
            type="button"
            onClick={clearAll}
            className={`h-9 px-2 ml-1 text-[13px] font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] whitespace-nowrap flex-shrink-0 rounded ${FOCUS_RING}`}
          >
            Clear all
          </button>
        )}
      </div>

      {/* ── Shelves (default view only) ────────────────────────────── */}
      {isDefaultView && !shelvesFailed && (shelfRecipes === null || shelves.length > 0) && (
        <div className="mt-8 space-y-10">
          {shelfRecipes === null ? (
            <SkeletonShelf />
          ) : (
            shelves.map((shelf) => (
              <Shelf
                key={shelf.id}
                shelf={shelf}
                onOpen={openRecipe}
                onSeeAll={shelf.seeAllCuisine ? () => setCuisine(shelf.seeAllCuisine) : null}
              />
            ))
          )}
          <h2 className="text-lg font-bold text-[#261814] pt-0" style={{ fontFamily: 'Plus Jakarta Sans' }}>
            All recipes
          </h2>
        </div>
      )}

      {/* ── Results ────────────────────────────────────────────────── */}
      <div className={isDefaultView && !shelvesFailed && (shelfRecipes === null || shelves.length > 0) ? 'mt-4' : 'mt-6'}>
        {searchMode && !loading && !error && recipes.length > 0 && (
          <p className="text-sm text-[#8d7168] mb-4">{recipes.length} {recipes.length === 1 ? 'recipe' : 'recipes'}</p>
        )}

        {error ? (
          <div className="rounded-2xl border border-[#f7ddd5] px-6 py-8 text-center">
            <p className="text-[15px] font-semibold text-[#261814]">Couldn't load recipes.</p>
            <button type="button" onClick={retry} className={`btn-primary w-auto mx-auto px-6 mt-4 ${FOCUS_RING}`}>
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className={GRID}>
            {Array.from({ length: 8 }, (_, i) => <SkeletonTile key={i} />)}
          </div>
        ) : recipes.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-base font-semibold text-[#261814]">No recipes match these filters.</p>
            <p className="text-sm text-[#8d7168] mt-1">Try another search or clear the filters.</p>
            {anyActive && (
              <button type="button" onClick={clearAll} className={`btn-outline w-auto mx-auto px-6 mt-5 ${FOCUS_RING}`}>
                Clear all
              </button>
            )}
          </div>
        ) : (
          <>
            <div className={GRID}>
              {recipes.map((recipe) => (
                <RecipeTile
                  key={recipe.id}
                  fixedRatio
                  recipe={recipe}
                  onClick={() => openRecipe(recipe)}
                />
              ))}
            </div>

            {loadingMore && (
              <div className={`${GRID} mt-8`}>
                {Array.from({ length: 4 }, (_, i) => <SkeletonTile key={i} />)}
              </div>
            )}

            {loadMoreError && (
              <p className="text-center text-[13px] text-[#8d7168] py-6">
                Couldn't load more recipes.{' '}
                <button
                  type="button"
                  onClick={() => loadMore()}
                  className={`font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] rounded ${FOCUS_RING}`}
                >
                  Try again
                </button>
              </p>
            )}

            {hasMore && !loadMoreError && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}

            {!hasMore && !loadMoreError && (
              <p className="text-center text-[13px] text-[#8d7168] py-10">You're all caught up.</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
