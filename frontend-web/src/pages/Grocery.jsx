import { useState, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { getGrocerySuggestions, searchIngredients, matchRecipes } from '../api/recipes'
import { useAuth } from '../context/AuthContext'
import RecipeTile from '../components/RecipeTile'
import { cleanItem, readList, saveList } from '../utils/groceryLists'

// English names, the same as in the graph (see backend/app/core/ingredient_names.py),
// so every button gives suggestions
const QUICK_ADD_CATEGORIES = [
  { label: 'Aromatics', items: ['garlic', 'onion', 'shallots', 'ginger', 'lemongrass', 'chilli', 'pandan leaves', 'curry leaves', 'lime', 'cucumber'] },
  { label: 'Proteins', items: ['chicken', 'beef', 'minced beef', 'egg', 'prawns', 'anchovies', 'tofu', 'tempeh'] },
  { label: 'Dairy', items: ['milk', 'butter', 'cheddar cheese', 'parmesan', 'evaporated milk', 'condensed milk', 'coconut milk'] },
  { label: 'Grains', items: ['rice', 'flour', 'bread', 'spaghetti', 'rice noodles', 'rice vermicelli'] },
  { label: 'Sauces', items: ['soy sauce', 'sweet soy sauce', 'oyster sauce', 'chilli sauce', 'curry powder', 'tamarind paste', 'shrimp paste', 'fish sauce', 'tomato sauce'] },
]

// Same class strings as Recommendations
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const CHIP_SMALL = `h-9 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap flex-shrink-0 transition-colors ${FOCUS_RING}`
const CHIP_ON = 'bg-[#261814] text-white'
const CHIP_OFF = 'bg-white text-[#594139] ring-1 ring-inset ring-[#e1bfb5] hover:bg-[#fff1ed]'
const TEXT_LINK = `text-[13px] font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] whitespace-nowrap rounded ${FOCUS_RING}`
const SECTION_LABEL = 'text-sm font-semibold text-[#261814]'
const HEADING = 'text-lg font-bold text-[#261814] leading-tight'
const HEADING_FONT = { fontFamily: 'Plus Jakarta Sans' }
// The shopping list is next to it from lg, so fewer columns there than on other pages
const GRID = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-x-5 gap-y-8'
const CIRCLE = 'w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ring-1 ring-inset ring-[#e1bfb5] bg-white transition-colors'

const SEARCH_DELAY_MS = 150

// The last results, kept for Back from a recipe: { userId, home, results }
let lastPage = null

const sameItems = (a, b) => a.join('|') === b.join('|')

// "onion, garlic and 3 more"
function shortList(items) {
  if (items.length <= 3) return items.join(', ').replace(/, ([^,]*)$/, ' and $1')
  return `${items.slice(0, 2).join(', ')} and ${items.length - 2} more`
}

// Which recipe below needs a suggestion, if any
function reasonFor(item, recipes) {
  const needs = recipes.filter((r) => r.missing_ingredients.some((name) => cleanItem(name) === item))
  const last = needs.find((r) => r.missing_count === 1)
  if (last) return { text: 'The last thing for', title: last.title }
  return needs[0] ? { text: 'For', title: needs[0].title } : null
}

// ── Pieces ────────────────────────────────────────────────────────────────────
const X = 'M6 18L18 6M6 6l12 12'
const PLUS = 'M12 5v14M5 12h14'
const CHECK = 'M5 13l4 4L19 7'

function Icon({ path, className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={path} />
    </svg>
  )
}

function LoadError({ text, onRetry }) {
  return (
    <div role="alert" className="py-4">
      <p className="text-sm text-[#261814]">{text}</p>
      <button type="button" onClick={onRetry} className={`${TEXT_LINK} mt-2`}>Try again</button>
    </div>
  )
}

function SkeletonTile() {
  return (
    <div className="animate-pulse" aria-hidden="true">
      <div className="w-full aspect-[4/5] rounded-2xl bg-[#fff1ed]" />
      <div className="h-3.5 bg-[#fff1ed] rounded-full w-3/4 mt-2.5" />
    </div>
  )
}

// ── Main Grocery page ─────────────────────────────────────────────────────────
export default function Grocery() {
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const { user } = useAuth()
  const userId = user?.id

  const [home, setHome] = useState(() => readList('home', userId))
  const [shopping, setShopping] = useState(() => readList('shopping', userId))

  // Back from a recipe: show what was there, without loading again
  const [restored] = useState(() =>
    navigationType === 'POP' && lastPage?.userId === userId && sameItems(lastPage.home, home) ? lastPage : null
  )
  const [results, setResults] = useState(restored?.results ?? null) // null: nothing loaded yet
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0) // goes up on "Try again"
  const skipLoadRef = useRef(Boolean(restored))

  const [inputValue, setInputValue] = useState('')
  const [found, setFound] = useState({ query: '', items: [] }) // autocomplete
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const [category, setCategory] = useState(QUICK_ADD_CATEGORIES[0].label)
  const [liveText, setLiveText] = useState('')
  const inputRef = useRef(null)
  const searchRef = useRef(null)

  // "Add to grocery list" on a recipe sends { title, added } along. Show it once.
  const [fromRecipe, setFromRecipe] = useState(location.state?.fromRecipe ?? null)
  useEffect(() => {
    if (location.state?.fromRecipe) navigate(location.pathname, { replace: true, state: null })
  }, [location, navigate])

  useEffect(() => { saveList('home', userId, home) }, [userId, home])
  useEffect(() => { saveList('shopping', userId, shopping) }, [userId, shopping])

  // Suggestions (Neo4j) and recipes (PostgreSQL) follow what is at home. One can
  // fail without the other. A slow answer for an older list is ignored.
  useEffect(() => {
    if (home.length === 0) return
    if (skipLoadRef.current) {
      skipLoadRef.current = false
      return
    }
    let current = true
    const load = async () => {
      setLoading(true)
      const [groceries, matches] = await Promise.allSettled([getGrocerySuggestions(home), matchRecipes(home)])
      if (!current) return
      const next = {
        suggestions: (groceries.value?.data?.suggestions || []).map((s) => cleanItem(s.suggested_ingredient)),
        suggestionsFailed: groceries.status === 'rejected',
        recipes: matches.value?.data || [],
        recipesFailed: matches.status === 'rejected',
      }
      lastPage = next.suggestionsFailed || next.recipesFailed ? null : { userId, home, results: next }
      setResults(next)
      setLoading(false)
    }
    load()
    return () => { current = false }
  }, [userId, home, attempt])

  // ── Autocomplete ───────────────────────────────────────────────────────────
  const query = inputValue.trim()
  useEffect(() => {
    if (!query) return
    let current = true
    const timer = setTimeout(async () => {
      try {
        const res = await searchIngredients(query)
        if (current) setFound({ query, items: res.data.ingredients || [] })
      } catch (err) {
        console.error(err)
      }
    }, SEARCH_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [query])
  const options = query ? found.items.filter((item) => !home.includes(cleanItem(item))) : []

  useEffect(() => {
    const closeOutside = (e) => {
      if (searchRef.current && !searchRef.current.contains(e.target)) setDropdownOpen(false)
    }
    document.addEventListener('mousedown', closeOutside)
    return () => document.removeEventListener('mousedown', closeOutside)
  }, [])

  useEffect(() => {
    if (selectedIndex >= 0) searchRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  // ── Lists ──────────────────────────────────────────────────────────────────
  const addHome = (name) => {
    const item = cleanItem(name)
    if (!item) return
    setHome((prev) => (prev.includes(item) ? prev : [...prev, item]))
    setShopping((prev) => prev.filter((i) => i !== item))
  }

  const removeHome = (item) => {
    if (home.length === 1) setResults(null)
    setHome((prev) => prev.filter((i) => i !== item))
  }

  const clearHome = () => {
    setHome([])
    setResults(null)
  }

  const addToList = (items) => {
    setShopping((prev) => [...prev, ...items.filter((i) => !prev.includes(i))])
    setLiveText(`${items.length === 1 ? items[0] : `${items.length} items`} added to your shopping list`)
  }

  const bought = (item) => {
    addHome(item)
    setLiveText(`${item} is now at home`)
  }

  // From the search box: add, then ready for the next one
  const addFromSearch = (name) => {
    addHome(name)
    setInputValue('')
    setDropdownOpen(false)
    setSelectedIndex(-1)
    inputRef.current?.focus()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      setDropdownOpen(false)
      return
    }
    // Only the options for what is typed now, not for a moment ago
    const ready = dropdownOpen && found.query === query ? options : []
    if (ready.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setSelectedIndex((prev) =>
        e.key === 'ArrowDown' ? (prev + 1) % ready.length : prev <= 0 ? ready.length - 1 : prev - 1
      )
      return
    }
    if ((e.key === 'Enter' || e.key === ',') && query) {
      e.preventDefault()
      addFromSearch(e.key === 'Enter' && ready.length > 0 ? ready[Math.max(selectedIndex, 0)] : query)
      return
    }
    if (e.key === 'Backspace' && !inputValue && home.length > 0) removeHome(home[home.length - 1])
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  const retry = () => setAttempt((a) => a + 1)
  const recipes = results?.recipes ?? []
  const suggestions = (results?.suggestions ?? []).filter((item) => !shopping.includes(item) && !home.includes(item))
  const quickItems = QUICK_ADD_CATEGORIES.find((c) => c.label === category).items
  const dimmed = loading && results ? 'opacity-50' : ''

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 min-w-0">
      <h1 className="text-[28px] font-bold text-[#261814] leading-tight" style={HEADING_FONT}>Grocery</h1>
      <p className="text-[15px] text-[#8d7168] mt-1">Add what you have at home. See what you can cook and what to buy.</p>
      <p className="sr-only" aria-live="polite">{liveText}</p>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto_1fr] gap-x-10 gap-y-10 mt-5">

        {/* ── At home ──────────────────────────────────────────────── */}
        <section aria-label="At home" className="min-w-0">
          <div className="relative" ref={searchRef}>
            <svg className="absolute left-4 top-6 -translate-y-1/2 w-[18px] h-[18px] text-[#8d7168] pointer-events-none"
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
            <label htmlFor="pantry-search" className="sr-only">Add something you have at home</label>
            <input
              id="pantry-search"
              ref={inputRef}
              type="text"
              autoComplete="off"
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value)
                setSelectedIndex(-1)
                setDropdownOpen(true)
              }}
              onFocus={() => setDropdownOpen(true)}
              onKeyDown={handleKeyDown}
              placeholder="Add what you have, like egg or chicken"
              className="w-full h-12 pl-11 pr-4 rounded-full bg-white border border-[#e1bfb5] text-[15px] text-[#261814] placeholder:text-[#8d7168] focus:outline-none focus:border-[#FF6B35] focus:ring-2 focus:ring-[#FF6B35]/30"
            />

            {dropdownOpen && query && (
              <div className="absolute left-0 right-0 mt-1 bg-white border border-[#e1bfb5] rounded-xl shadow-lg z-50 overflow-y-auto max-h-60">
                {options.length > 0 ? (
                  options.map((option, i) => (
                    <button
                      key={option}
                      type="button"
                      data-active={i === selectedIndex || undefined}
                      onClick={() => addFromSearch(option)}
                      className={`w-full text-left px-4 py-2.5 text-sm text-[#261814] border-b border-[#f7ddd5] last:border-0 transition-colors capitalize focus:outline-none focus-visible:bg-[#fff1ed] ${
                        i === selectedIndex ? 'bg-[#fff1ed] font-semibold' : 'hover:bg-[#fff1ed]'
                      }`}
                    >
                      {option}
                    </button>
                  ))
                ) : (
                  <p className="px-4 py-3 text-sm text-[#8d7168]">
                    Press Enter to add "<span className="font-semibold text-[#261814]">{query}</span>"
                  </p>
                )}
              </div>
            )}
          </div>

          {home.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {home.map((item) => (
                <span key={item} className={`inline-flex items-center h-10 pl-4 rounded-full text-[13px] font-medium capitalize ${CHIP_ON}`}>
                  {item}
                  <button
                    type="button"
                    onClick={() => removeHome(item)}
                    aria-label={`Remove ${item}`}
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-white/80 hover:text-white ${FOCUS_RING}`}
                  >
                    <Icon path={X} />
                  </button>
                </span>
              ))}
              <button type="button" onClick={clearHome} className={`${TEXT_LINK} h-9 px-2`}>Clear all</button>
            </div>
          )}

          <div className="mt-6">
            <div className="flex items-center gap-x-5 overflow-x-auto scrollbar-none py-1 px-1 -mx-1" role="group" aria-label="Quick add">
              <span className={`${SECTION_LABEL} whitespace-nowrap`}>Quick add</span>
              {QUICK_ADD_CATEGORIES.map(({ label }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setCategory(label)}
                  aria-pressed={category === label}
                  className={`text-[13px] py-2 md:pt-0 md:pb-0.5 whitespace-nowrap border-b-2 transition-colors rounded-sm ${FOCUS_RING} ${
                    category === label
                      ? 'border-[#261814] text-[#261814] font-semibold'
                      : 'border-transparent text-[#8d7168] font-medium hover:text-[#261814]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {quickItems.map((item) => {
                const added = home.includes(item)
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => (added ? removeHome(item) : addHome(item))}
                    aria-pressed={added}
                    className={`${CHIP_SMALL} capitalize inline-flex items-center gap-1.5 ${
                      added ? 'bg-[#fff1ed] text-[#261814] ring-1 ring-inset ring-[#261814]' : CHIP_OFF
                    }`}
                  >
                    {added && <Icon path={CHECK} className="w-3 h-3" />}
                    {item}
                  </button>
                )
              })}
            </div>
          </div>
        </section>

        {/* ── Shopping list and suggestions ────────────────────────── */}
        <aside className="lg:row-span-2 lg:border-l lg:border-[#f7ddd5] lg:pl-8 min-w-0">
          <div className="lg:sticky lg:top-6">
            <section aria-labelledby="shopping-heading">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="shopping-heading" className={HEADING} style={HEADING_FONT}>Shopping list</h2>
                {shopping.length > 0 && (
                  <button type="button" onClick={() => setShopping([])} className={TEXT_LINK}>Clear</button>
                )}
              </div>

              {fromRecipe && (
                <div role="status" className="flex items-start gap-2 mt-3 rounded-xl bg-[#fff1ed] pl-3 text-[13px] text-[#594139]">
                  <p className="flex-1 py-2.5">
                    {fromRecipe.added > 0
                      ? `Added ${fromRecipe.added} item${fromRecipe.added === 1 ? '' : 's'} for `
                      : 'Nothing new to buy for '}
                    <span className="font-semibold capitalize">{fromRecipe.title}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setFromRecipe(null)}
                    aria-label="Close message"
                    className={`w-10 h-10 flex items-center justify-center rounded-full text-[#8d7168] hover:text-[#261814] ${FOCUS_RING}`}
                  >
                    <Icon path={X} />
                  </button>
                </div>
              )}

              {shopping.length === 0 ? (
                <p className="text-sm text-[#8d7168] mt-2">
                  Nothing to buy yet. You can also use "Add to grocery list" on a recipe.
                </p>
              ) : (
                <>
                  <p className="text-[13px] text-[#8d7168] mt-1">Tick what you bought. It moves to what you have.</p>
                  <ul className="mt-2 divide-y divide-[#f7ddd5] lg:max-h-[46vh] lg:overflow-y-auto">
                    {shopping.map((item) => (
                      <li key={item} className="flex items-center">
                        <button
                          type="button"
                          onClick={() => bought(item)}
                          aria-label={`I bought ${item}`}
                          className={`group flex-1 min-w-0 flex items-center gap-3 py-2.5 pl-1 text-left rounded ${FOCUS_RING}`}
                        >
                          <span className={`${CIRCLE} text-transparent group-hover:bg-[#261814] group-hover:text-white group-hover:ring-[#261814]`}>
                            <Icon path={CHECK} className="w-3 h-3" />
                          </span>
                          <span className="text-[15px] text-[#261814] capitalize truncate">{item}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShopping((prev) => prev.filter((i) => i !== item))}
                          aria-label={`Remove ${item} from the list`}
                          className={`w-10 h-10 flex items-center justify-center rounded-full text-[#8d7168] hover:text-[#261814] ${FOCUS_RING}`}
                        >
                          <Icon path={X} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            {home.length > 0 && (
              <section aria-labelledby="need-heading" className="mt-8">
                <h2 id="need-heading" className={SECTION_LABEL}>You might need</h2>
                <p className="text-[13px] text-[#8d7168] mt-0.5">Often cooked with what you have.</p>
                {results?.suggestionsFailed && !loading ? (
                  <LoadError text="Couldn't get suggestions." onRetry={retry} />
                ) : !results ? (
                  <div className="space-y-4 mt-4 animate-pulse" role="status" aria-label="Loading">
                    {[1, 2, 3, 4, 5].map((i) => <div key={i} className="h-3.5 w-32 rounded-full bg-[#fff1ed]" />)}
                  </div>
                ) : suggestions.length === 0 ? (
                  <p className="text-sm text-[#8d7168] mt-3">
                    {results.suggestions.length > 0 ? 'All of them are on your list.' : 'No suggestions for these yet.'}
                  </p>
                ) : (
                  <ul className={`mt-1 transition-opacity ${dimmed}`}>
                    {suggestions.map((item) => {
                      const reason = reasonFor(item, recipes)
                      return (
                        <li key={item}>
                          <button
                            type="button"
                            onClick={() => addToList([item])}
                            aria-label={`Add ${item} to the shopping list`}
                            className={`group w-full flex items-center gap-3 py-2 pl-1 text-left rounded ${FOCUS_RING}`}
                          >
                            <span className={`${CIRCLE} text-[#594139] group-hover:bg-[#FF6B35] group-hover:text-white group-hover:ring-[#FF6B35]`}>
                              <Icon path={PLUS} className="w-3 h-3" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[15px] text-[#261814] capitalize truncate">{item}</span>
                              {reason && (
                                <span className="block text-xs text-[#8d7168] truncate">
                                  {reason.text} <span className="capitalize">{reason.title}</span>
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>
        </aside>

        {/* ── Recipes ──────────────────────────────────────────────── */}
        <section aria-labelledby="recipes-heading" className="min-w-0">
          <h2 id="recipes-heading" className={HEADING} style={HEADING_FONT}>Recipes with what you have</h2>
          {home.length === 0 ? (
            <p className="text-sm text-[#8d7168] mt-2">Add a few things you have at home. Recipes will show here.</p>
          ) : results?.recipesFailed && !loading ? (
            <LoadError text="Couldn't get recipes." onRetry={retry} />
          ) : (
            <>
              <p className="text-sm text-[#8d7168] mt-0.5 mb-4">Best match first. Salt, sugar, pepper, oil and water are not counted.</p>
              {!results ? (
                <div className={GRID} role="status" aria-label="Loading">
                  {[1, 2, 3, 4].map((i) => <SkeletonTile key={i} />)}
                </div>
              ) : recipes.length === 0 ? (
                <p className="text-sm text-[#261814]">No recipes use these yet. Try a common one like garlic, egg or chicken.</p>
              ) : (
                <div className={`${GRID} transition-opacity ${dimmed}`}>
                  {recipes.map((recipe) => {
                    const missing = recipe.missing_ingredients.map(cleanItem)
                    const listed = missing.every((item) => shopping.includes(item))
                    return (
                      <div key={recipe.id}>
                        <RecipeTile fixedRatio recipe={recipe} onClick={() => navigate(`/recipes/${recipe.id}`)} />
                        <div className="px-1 mt-1 text-xs text-[#8d7168]">
                          {missing.length === 0 ? (
                            <p className="font-semibold text-[#261814]">You have everything</p>
                          ) : (
                            <>
                              <p>You have {recipe.have_count} of {recipe.have_count + missing.length}</p>
                              <p className="mt-0.5">Need {shortList(missing)}</p>
                              {listed ? (
                                <p className="mt-2 text-[13px]">On your list</p>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => addToList(missing)}
                                  aria-label={`Add what is missing for ${recipe.title} to the shopping list`}
                                  className={`${TEXT_LINK} mt-2`}
                                >
                                  Add to list
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
