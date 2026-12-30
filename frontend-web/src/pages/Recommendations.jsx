import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { getRecommendations, searchRecipes, getPopularIngredients, searchIngredients, getMyProfile } from '../api/recipes'
import { useAuth } from '../context/AuthContext'
import RecipeTile from '../components/RecipeTile'

// Used when the popular list is short or the request fails
const FALLBACK_POPULAR = ['chicken', 'garlic', 'onion', 'egg', 'rice', 'ginger']
// Basics almost every kitchen has: not useful as suggestions
const BASIC_INGREDIENTS = new Set(['salt', 'water', 'sugar', 'oil', 'cooking oil', 'ice', 'black pepper', 'seasoning powder'])
const POPULAR_MAX = 8

// Dietary filter (FR40): same chips as Discover
const DIET_FILTERS = [
  { value: 'halal', label: 'Halal' },
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
]
const DIET_VALUES = DIET_FILTERS.map((d) => d.value)

// Same class strings as Discover (Home.jsx)
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const CHIP_SMALL = `h-9 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap flex-shrink-0 transition-colors ${FOCUS_RING}`
const CHIP_ON = 'bg-[#261814] text-white'
const CHIP_OFF = 'bg-white text-[#594139] ring-1 ring-inset ring-[#e1bfb5] hover:bg-[#fff1ed]'
const GRID = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-x-5 gap-y-8'
const TEXT_LINK = `h-9 px-2 ml-1 text-[13px] font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] whitespace-nowrap flex-shrink-0 rounded ${FOCUS_RING}`
const SECTION_LABEL = 'text-sm font-semibold text-[#261814] mb-2'
const TILE_NOTE = 'px-1 mt-1 text-xs text-[#8d7168]'

// ── Back restore ──────────────────────────────────────────────────────────────
// The last page state, kept for Back from a recipe (like Discover). Only used
// for the same user: { userId, ingredients, diets, dietsTouched, results, excludeTitle }
let lastPage = null

const usesLine = (matched, total) => `Uses ${matched} of your ${total} ingredient${total === 1 ? '' : 's'}`

const sameDiets = (a = [], b = []) => [...a].sort().join(',') === [...b].sort().join(',')
// Same set of ingredients, in any order
const sameIngredients = (a = [], b = []) => [...a].sort().join('|') === [...b].sort().join('|')
const RESEARCH_DELAY_MS = 500

// ── Enrich recipe names with PostgreSQL data (id, photo, counts) ──────────────
async function enrichRecipes(names) {
  const enriched = await Promise.all(
    names.map(async (name) => {
      try {
        const res = await searchRecipes({ q: name })
        const match = res.data?.find(
          (r) => r.title.toLowerCase().trim() === name.toLowerCase().trim()
        ) || res.data?.find((r) => r.title.toLowerCase().includes(name.toLowerCase().trim()))
        return match
          ? {
              name,
              id: match.id,
              title: match.title,
              image_url: match.image_url,
              cuisine: match.cuisine,
              difficulty: match.difficulty,
              prep_time: match.prep_time,
              cook_time: match.cook_time,
              saves_count: match.saves_count,
              comments_count: match.comments_count,
            }
          : { name }
      } catch {
        return { name }
      }
    })
  )
  return enriched
}

// ── Recommendations for ingredients + diets, split into the two sections ──────
// closest: the Jaccard list. more: the ingredient match list without any
// recipe already in closest. Recipes with no id cannot be opened, so they
// are left out.
async function fetchRecommendations(ingredients, diets, excludeTitle) {
  const res = await getRecommendations(ingredients, diets)
  const { ingredient_matches, jaccard_scores } = res.data

  const names = [...new Set([...jaccard_scores, ...ingredient_matches].map((r) => r.recipe))]
  const enriched = await enrichRecipes(names)
  const byName = Object.fromEntries(enriched.map((r) => [r.name, r]))

  const seen = new Set()
  const pick = (list, extra) =>
    list
      .filter((r) => r.recipe.toLowerCase().trim() !== excludeTitle)
      .map((r) => ({ ...byName[r.recipe], ...extra(r) }))
      .filter((r) => {
        if (!r.id || seen.has(r.id)) return false
        seen.add(r.id)
        return true
      })

  const closest = pick(jaccard_scores, (r) => ({ jaccard: r.jaccard_score, matched: r.matched_ingredients }))
  const more = pick(ingredient_matches, (r) => ({ matched: r.matched_ingredients }))
  return { closest, more }
}

// ── Pieces ────────────────────────────────────────────────────────────────────
function SkeletonTile() {
  return (
    <div className="animate-pulse" aria-hidden="true">
      <div className="w-full aspect-[4/5] rounded-2xl bg-[#fff1ed]" />
      <div className="h-3.5 bg-[#fff1ed] rounded-full w-3/4 mt-2.5" />
    </div>
  )
}

function XIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}

function ResultSection({ title, subtitle, recipes, note, onOpen }) {
  if (recipes.length === 0) return null
  return (
    <section aria-label={title}>
      <div className="mb-4">
        <h2 className="text-lg font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>{title}</h2>
        {subtitle && <p className="text-sm text-[#8d7168] mt-0.5">{subtitle}</p>}
      </div>
      <div className={GRID}>
        {recipes.map((recipe) => {
          const line = note(recipe)
          return (
            <div key={recipe.id}>
              <RecipeTile fixedRatio recipe={recipe} onClick={() => onOpen(recipe)} />
              {line && <p className={TILE_NOTE}>{line}</p>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

// ── Main Recommendations page ─────────────────────────────────────────────────
export default function Recommendations() {
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const { token, user } = useAuth()
  const userId = user?.id ?? null
  const inputRef = useRef(null)

  // Where the page starts:
  //  - auto: opened from a recipe page (location.state), searched once on load
  //  - restore: Back to this page, same user. Saved results show at once if
  //    their ingredients and diets match the saved chips; otherwise search
  //    again with the saved chips. No saved ingredients: no results.
  //  - fresh: empty page
  const [start] = useState(() => {
    const saved = lastPage && lastPage.userId === userId ? lastPage : null
    const list = location.state?.ingredients
    const isBack = navigationType === 'POP'
    if (list?.length && !(isBack && saved)) {
      return {
        ingredients: [...new Set(list.map((i) => i.toLowerCase().trim()))],
        diets: [],
        dietsTouched: false,
        results: null,
        excludeTitle: (location.state.excludeTitle || '').toLowerCase().trim(),
        pending: [...new Set(list.map((i) => i.toLowerCase().trim()))],
      }
    }
    if (saved) {
      const hasIngredients = saved.ingredients.length > 0
      const fits = Boolean(saved.results) && hasIngredients &&
        sameIngredients(saved.results.ingredients, saved.ingredients) &&
        sameDiets(saved.results.diets, saved.diets)
      return {
        ingredients: saved.ingredients,
        diets: saved.diets,
        dietsTouched: saved.dietsTouched,
        results: fits ? saved.results : null,
        excludeTitle: saved.excludeTitle,
        pending: saved.results && !fits && hasIngredients ? saved.ingredients : null,
      }
    }
    return { ingredients: [], diets: [], dietsTouched: false, results: null, excludeTitle: '', pending: null }
  })

  const [inputValue, setInputValue] = useState('')
  const [ingredients, setIngredients] = useState(start.ingredients)
  const [apiPopular, setApiPopular] = useState([])
  const [loading, setLoading] = useState(Boolean(start.pending))
  const [error, setError] = useState(false)
  // { closest, more, ingredients, diets }: ingredients and diets of that search
  const [results, setResults] = useState(start.results)
  const [excludeTitle] = useState(start.excludeTitle)

  // Dietary filter: starts from the saved profile when logged in
  const [diets, setDiets] = useState(start.diets)
  const [profileReady, setProfileReady] = useState(() => !token)
  const dietsTouchedRef = useRef(start.dietsTouched) // the user tapped a chip: the profile no longer overrides
  const dietsRef = useRef(start.diets)
  const pendingRef = useRef(start.pending)            // a search waiting for the profile diets
  const requestRef = useRef(0)                        // only the latest response is shown
  const ingredientsRef = useRef(start.ingredients)    // current ingredients, for searches started from callbacks
  const timerRef = useRef({ id: null })               // waiting search after an ingredient change
  const viewRef = useRef({ results: start.results, loading: Boolean(start.pending), error: false })

  // Autocomplete states
  const [suggestionsList, setSuggestionsList] = useState([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const autocompleteRef = useRef(null)

  // Reset selected index when suggestions change
  useEffect(() => {
    setSelectedIndex(-1)
  }, [suggestionsList])

  // Scroll selected suggestion into view when navigating with arrow keys
  useEffect(() => {
    if (selectedIndex >= 0) {
      const activeEl = document.querySelector('.autocomplete-item-active')
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [selectedIndex])

  // Popular ingredients on mount (the fallback list fills any gap)
  useEffect(() => {
    getPopularIngredients()
      .then((res) => {
        if (res.data?.popular_ingredients?.length > 0) setApiPopular(res.data.popular_ingredients)
      })
      .catch(() => {})
  }, [])

  // Keep the page state for Back, whenever it changes
  useEffect(() => {
    dietsRef.current = diets
    ingredientsRef.current = ingredients
    viewRef.current = { results, loading, error }
    lastPage = { userId, ingredients, diets, dietsTouched: dietsTouchedRef.current, results, excludeTitle }
  })

  // Leaving the page: drop a waiting search
  useEffect(() => {
    const timer = timerRef.current
    return () => clearTimeout(timer.id)
  }, [])

  const cancelWaiting = () => {
    clearTimeout(timerRef.current.id)
    timerRef.current.id = null
  }

  // One search for these ingredients and diets. A newer search wins; a failed
  // search hides old results, so results that ignore the diet never stay.
  // Any waiting search is cancelled, so only one runs.
  const runSearch = useCallback(async (ings, dietList) => {
    clearTimeout(timerRef.current.id)
    timerRef.current.id = null
    const id = ++requestRef.current
    setLoading(true)
    setError(false)
    try {
      const lists = await fetchRecommendations(ings, dietList, excludeTitle)
      if (id !== requestRef.current) return
      setResults({ ...lists, ingredients: ings, diets: dietList })
    } catch {
      if (id !== requestRef.current) return
      setResults(null)
      setError(true)
    } finally {
      if (id === requestRef.current) setLoading(false)
    }
  }, [excludeTitle])

  // Search again with the CURRENT ingredients when the diets change (only if
  // results are showing or a search is running)
  const researchWithDiets = useCallback((nextDiets) => {
    const { results: shown, loading: busy } = viewRef.current
    const ings = ingredientsRef.current
    if ((shown || busy) && ings.length) runSearch(ings, nextDiets)
  }, [runSearch])

  // Saved diets from the profile, once. No token: no call. Failure: chips
  // stay as they are. A chip the user tapped wins.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    getMyProfile()
      .then((res) => {
        if (cancelled || dietsTouchedRef.current) return
        const saved = (res.data?.dietary_preferences || [])
          .map((p) => String(p).trim().toLowerCase())
          .filter((p) => DIET_VALUES.includes(p))
        const next = [...new Set(saved)]
        if (sameDiets(next, dietsRef.current)) return
        setDiets(next)
        // A waiting search picks up the new diets by itself
        if (!pendingRef.current) researchWithDiets(next)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setProfileReady(true)
      })
    return () => { cancelled = true }
  }, [token, researchWithDiets])

  // Waiting search (from a recipe page, or Back with changed diets), after
  // the profile diets are known
  useEffect(() => {
    if (!profileReady || !pendingRef.current) return
    const ings = pendingRef.current
    pendingRef.current = null
    runSearch(ings, diets)
  }, [profileReady, diets, runSearch])

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(event.target)) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Fetch autocomplete suggestions as the user types
  useEffect(() => {
    const cleaned = inputValue.trim()
    if (!cleaned) {
      setSuggestionsList([])
      return
    }

    const delayDebounce = setTimeout(async () => {
      try {
        const res = await searchIngredients(cleaned)
        // Filter out already selected ingredients
        const filtered = (res.data.ingredients || []).filter(
          item => !ingredients.includes(item.toLowerCase())
        )
        setSuggestionsList(filtered)
      } catch (err) {
        console.error(err)
      }
    }, 150) // Short debounce to minimize requests

    return () => clearTimeout(delayDebounce)
  }, [inputValue, ingredients])

  // Clear all: no ingredients, no results, no error. A waiting or running
  // search is cancelled (its response is ignored). Diets stay on.
  const clearAll = () => {
    cancelWaiting()
    requestRef.current += 1
    pendingRef.current = null
    ingredientsRef.current = []
    setIngredients([])
    setResults(null)
    setError(false)
    setLoading(false)
  }

  // Every add or remove goes through here. Before the first search, and in
  // the error state, nothing runs by itself. With results showing or a search
  // running, search again 500 ms after the last change. Back to the same
  // ingredients as the results: no search.
  const updateIngredients = (next) => {
    if (next.length === 0) {
      clearAll()
      return
    }
    ingredientsRef.current = next
    setIngredients(next)
    const { results: shown, loading: busy, error: failed } = viewRef.current
    if (failed || (!shown && !busy)) return
    cancelWaiting()
    if (shown && sameIngredients(next, shown.ingredients) && sameDiets(shown.diets, dietsRef.current)) {
      // Stop a running search for other ingredients, so these results stay
      if (busy) {
        requestRef.current += 1
        setLoading(false)
      }
      return
    }
    timerRef.current.id = setTimeout(() => {
      timerRef.current.id = null
      runSearch(ingredientsRef.current, dietsRef.current)
    }, RESEARCH_DELAY_MS)
  }

  const addIngredient = (name) => {
    const cleaned = name.toLowerCase().trim()
    if (!cleaned) return
    if (!ingredients.includes(cleaned)) updateIngredients([...ingredients, cleaned])
    setInputValue('')
    setSuggestionsList([])
    setShowSuggestions(false)
    inputRef.current?.focus()
  }

  const removeIngredient = (name) => {
    updateIngredients(ingredients.filter(i => i !== name))
  }

  const handleKeyDown = (e) => {
    if (showSuggestions && suggestionsList.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIndex(prev => (prev + 1) % suggestionsList.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIndex(prev => (prev <= 0 ? suggestionsList.length - 1 : prev - 1))
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const selected = selectedIndex >= 0 ? suggestionsList[selectedIndex] : suggestionsList[0]
        addIngredient(selected)
        return
      }
    }
    if ((e.key === 'Enter' || e.key === ',') && inputValue.trim()) {
      e.preventDefault()
      addIngredient(inputValue)
    }
    if (e.key === 'Backspace' && !inputValue && ingredients.length > 0) {
      removeIngredient(ingredients[ingredients.length - 1])
    }
  }

  const findRecipes = () => {
    if (ingredients.length === 0) return
    runSearch(ingredients, diets)
  }

  // The ingredients and diets that are on now
  const retry = () => {
    if (ingredients.length === 0) return
    runSearch(ingredients, diets)
  }

  const changeDiets = (nextDiets) => {
    dietsTouchedRef.current = true
    setDiets(nextDiets)
    researchWithDiets(nextDiets)
  }

  const toggleDiet = (value) => {
    changeDiets(diets.includes(value) ? diets.filter((d) => d !== value) : [...diets, value])
  }

  const openRecipe = (recipe) => navigate(`/recipes/${recipe.id}`)

  // Popular: API list first, then the fallback, no basics or duplicates, up to 8.
  // An ingredient already added is hidden.
  const popularShown = (() => {
    const seen = new Set()
    const out = []
    for (const raw of [...apiPopular, ...FALLBACK_POPULAR]) {
      const name = String(raw).toLowerCase().trim()
      if (!name || BASIC_INGREDIENTS.has(name) || seen.has(name)) continue
      seen.add(name)
      out.push(name)
      if (out.length === POPULAR_MAX) break
    }
    return out.filter((name) => !ingredients.includes(name))
  })()

  const closest = results?.closest || []
  const more = results?.more || []
  const foundCount = new Set([...closest, ...more].map((r) => r.id)).size
  const searchedCount = results?.ingredients?.length || 0
  // Results for other ingredients or diets than the chips on screen are dimmed
  const stale = Boolean(results) && (!sameIngredients(ingredients, results.ingredients) || !sameDiets(diets, results.diets))
  const dimmed = loading || stale
  const liveText = loading ? 'Finding recipes' : results ? `${foundCount} ${foundCount === 1 ? 'recipe' : 'recipes'} found` : ''

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 min-w-0">

      {/* ── Header ─────────────────────────────────────────────────── */}
      <h1 className="text-[28px] font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>
        What's in your kitchen?
      </h1>
      <p className="text-[15px] text-[#8d7168] mt-1">Add the ingredients you have and find recipes that use them.</p>

      {/* ── Ingredient search with autocomplete ────────────────────── */}
      <div className="relative mt-5" ref={autocompleteRef}>
        <svg className="absolute left-4 top-6 -translate-y-1/2 w-[18px] h-[18px] text-[#8d7168] pointer-events-none"
          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
        </svg>
        <label htmlFor="ingredient-search" className="sr-only">Add an ingredient</label>
        <input
          id="ingredient-search"
          ref={inputRef}
          type="text"
          autoComplete="off"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value)
            setShowSuggestions(true)
          }}
          onFocus={() => setShowSuggestions(true)}
          onKeyDown={handleKeyDown}
          placeholder="Add an ingredient, like chicken or garlic"
          className="w-full h-12 pl-11 pr-4 rounded-full bg-white border border-[#e1bfb5] text-[15px] text-[#261814] placeholder:text-[#8d7168] focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30"
        />

        {showSuggestions && inputValue.trim() && (
          <div className="absolute left-0 right-0 mt-1 bg-white border border-[#e1bfb5] rounded-xl shadow-lg z-50 overflow-y-auto max-h-60">
            {suggestionsList.length > 0 ? (
              suggestionsList.map((suggestion, idx) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => addIngredient(suggestion)}
                  className={`w-full text-left px-4 py-2.5 text-sm border-b border-[#f7ddd5] last:border-0 transition-colors capitalize focus:outline-none focus-visible:bg-[#fff1ed] ${
                    idx === selectedIndex
                      ? 'bg-[#fff1ed] text-[#261814] font-semibold autocomplete-item-active'
                      : 'text-[#261814] hover:bg-[#fff1ed]'
                  }`}
                >
                  {suggestion}
                </button>
              ))
            ) : (
              <p className="px-4 py-3 text-sm text-[#8d7168]">
                Press Enter to add "<span className="font-semibold text-[#261814]">{inputValue.trim()}</span>"
              </p>
            )}
          </div>
        )}
      </div>

      {/* ── Selected ingredients ───────────────────────────────────── */}
      {ingredients.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          {ingredients.map((ing) => (
            <span key={ing} className={`inline-flex items-center h-10 pl-4 rounded-full text-[13px] font-medium capitalize ${CHIP_ON}`}>
              {ing}
              {/* 40px hit area inside the chip, so it never covers the next chip */}
              <button
                type="button"
                onClick={() => removeIngredient(ing)}
                aria-label={`Remove ${ing}`}
                className={`w-10 h-10 rounded-full flex items-center justify-center text-white/80 hover:text-white ${FOCUS_RING}`}
              >
                <XIcon />
              </button>
            </span>
          ))}
          <button type="button" onClick={clearAll} className={TEXT_LINK}>
            Clear all
          </button>
        </div>
      )}

      {/* ── Popular ingredients ────────────────────────────────────── */}
      {popularShown.length > 0 && (
        <div className="mt-5">
          <p className={SECTION_LABEL}>Popular ingredients</p>
          <div className="flex flex-wrap gap-2">
            {popularShown.map((ing) => (
              <button
                key={ing}
                type="button"
                onClick={() => addIngredient(ing)}
                className={`${CHIP_SMALL} ${CHIP_OFF} capitalize`}
              >
                {ing}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Diet (more than one can be on) ─────────────────────────── */}
      <div className="mt-5">
        <p className={SECTION_LABEL}>Diet</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Dietary filter">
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
        {diets.includes('halal') && (
          <p className="text-xs text-[#8d7168] mt-2">
            Halal checks ingredient names only. It does not confirm certification.
          </p>
        )}
      </div>

      {/* ── Find recipes ───────────────────────────────────────────── */}
      <div className="mt-6">
        <button
          type="button"
          onClick={findRecipes}
          disabled={ingredients.length === 0 || loading}
          className={`inline-flex items-center justify-center gap-2 w-full sm:w-auto h-11 px-6 rounded-full bg-[#FF6B35] hover:bg-[#e55928] text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-[#FF6B35] ${FOCUS_RING}`}
        >
          {loading ? (
            <>
              <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
              </svg>
              Finding recipes...
            </>
          ) : 'Find recipes'}
        </button>
      </div>

      <p className="sr-only" aria-live="polite">{liveText}</p>

      {/* ── Results ────────────────────────────────────────────────── */}
      <div className="mt-10">
        {error ? (
          <div className="rounded-2xl border border-[#f7ddd5] px-6 py-8 text-center">
            <p className="text-[15px] font-semibold text-[#261814]">Couldn't get recommendations.</p>
            <button type="button" onClick={retry} className={`btn-primary w-auto mx-auto px-6 mt-4 ${FOCUS_RING}`}>
              Try again
            </button>
          </div>
        ) : results ? (
          <div
            className={`space-y-10 transition-opacity ${dimmed ? 'opacity-50 pointer-events-none' : ''}`}
            aria-busy={dimmed ? 'true' : undefined}
          >
            <ResultSection
              title="Closest to what you have"
              subtitle="The best overall match with your ingredients."
              recipes={closest}
              onOpen={openRecipe}
              note={(r) => {
                const parts = []
                if (typeof r.matched === 'number' && searchedCount) parts.push(usesLine(r.matched, searchedCount))
                if (typeof r.jaccard === 'number') parts.push(`${Math.round(r.jaccard * 100)}% match`)
                return parts.length ? parts.join(' · ') : null
              }}
            />
            <ResultSection
              title="More that use your ingredients"
              recipes={more}
              onOpen={openRecipe}
              note={(r) => (typeof r.matched === 'number' && searchedCount ? usesLine(r.matched, searchedCount) : null)}
            />

            {foundCount === 0 && results.diets.length > 0 && (
              <div className="text-center py-16">
                <p className="text-base font-semibold text-[#261814]">No recipes fit this diet</p>
                <p className="text-sm text-[#8d7168] mt-1">Try other ingredients or turn off a diet.</p>
                <button type="button" onClick={() => changeDiets([])} className={`btn-outline w-auto mx-auto px-6 mt-5 ${FOCUS_RING}`}>
                  Clear diets
                </button>
              </div>
            )}

            {foundCount === 0 && results.diets.length === 0 && (
              <div className="text-center py-16">
                <p className="text-base font-semibold text-[#261814]">No matches found</p>
                <p className="text-sm text-[#8d7168] mt-1">Try a common ingredient like garlic, onion or chicken.</p>
              </div>
            )}

            <details className="pt-4 border-t border-[#f7ddd5] text-sm text-[#8d7168]">
              <summary className={`w-fit cursor-pointer font-semibold text-[#594139] rounded ${FOCUS_RING}`}>
                How are these picked?
              </summary>
              <p className="mt-2 max-w-2xl leading-relaxed">
                ReciLink compares your ingredients with each recipe's ingredients. The match percentage is the Jaccard similarity: shared ingredients divided by all the different ingredients in both lists. A higher number means the two lists are more alike.
              </p>
            </details>
          </div>
        ) : loading ? (
          <div className={GRID}>
            {Array.from({ length: 10 }, (_, i) => <SkeletonTile key={i} />)}
          </div>
        ) : (
          <p className="text-center text-sm text-[#8d7168] py-16">Your matches will show here.</p>
        )}
      </div>
    </div>
  )
}
