import { useState, useEffect, useRef, useCallback } from 'react'
import { Link, useNavigate, useNavigationType } from 'react-router-dom'
import { getDashboardStats, getTryNext } from '../api/recipes'
import { useAuth } from '../context/AuthContext'
import { photoUrl, PHOTO } from '../utils/photo'

// Same class strings as Discover (Home.jsx)
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'
const CHIP_SMALL = `h-9 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap flex-shrink-0 transition-colors ${FOCUS_RING}`
const CHIP_ON = 'bg-[#261814] text-white'
const CHIP_OFF = 'bg-white text-[#594139] ring-1 ring-inset ring-[#e1bfb5] hover:bg-[#fff1ed]'
const PAGE = 'max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 min-w-0'
const H1 = 'text-[28px] font-bold text-[#261814] leading-tight'
const H2 = 'text-lg font-bold text-[#261814] leading-tight'
const CARD = 'rounded-2xl border border-[#f7ddd5]'
const JAKARTA = { fontFamily: 'Plus Jakarta Sans' }

const MIN_RECIPES = 3        // fewer than this says nothing about a taste
const COMPACT_WIDTH = 560    // graph width in px, below it: fewer, smaller nodes

// ── Back restore ──────────────────────────────────────────────────────────────
// The last view, shown at once on Back from a recipe and then refreshed.
// Only for the same user: { userId, cuisine, focus, selectedId, page, stats, tryNext }
let lastView = null

const capital = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '')
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// ── Text at the top ───────────────────────────────────────────────────────────
function headline({ cuisine_filter, signature, favourite_cuisine, favourite_cuisine_count, total_recipes }) {
  if (cuisine_filter) {
    return signature
      ? `For ${cuisine_filter} recipes, your signature ingredient is ${signature.name}.`
      : `You saved or posted ${plural(total_recipes, `${cuisine_filter} recipe`)}.`
  }
  // "Mostly" only when more than half of the recipes are that cuisine
  const leans = favourite_cuisine && favourite_cuisine_count * 2 > total_recipes
  const taste = leans ? `Your taste is mostly ${favourite_cuisine}` : 'You like a mix of cuisines'
  return signature ? `${taste}, and your signature ingredient is ${signature.name}.` : `${taste}.`
}

// Two cuisines with the same count: no single favourite
function favouriteCuisine({ cuisine_filter, cuisines, favourite_cuisine }) {
  if (!favourite_cuisine) return 'None yet'
  const tie = !cuisine_filter && cuisines.length > 1 && cuisines[0].count === cuisines[1].count
  return tie ? 'A mix' : favourite_cuisine
}

function explanation({ cuisine_filter, signature, total_recipes }) {
  if (!signature) return 'No single ingredient stands out from the other recipes on ReciLink yet.'
  // Both in percent, so the two numbers can be compared
  const mine = Math.round((100 * signature.count) / total_recipes)
  const everyone = signature.everyone_percent < 1 ? 'less than 1' : signature.everyone_percent
  return `It is in ${mine}% of the ${cuisine_filter ? `${cuisine_filter} ` : ''}recipes you saved or posted, but only ${everyone}% of all recipes on ReciLink.`
}

// ── Graph layout ──────────────────────────────────────────────────────────────
// Places in % of the graph area. My recipes sit on the left side of the ring,
// recipes to try on the right. With one kind only, it uses the whole ring.
// next is null while they load: my recipes already take their final places.
function ringPlaces(mine, next, compact) {
  const at = (degrees) => {
    const a = (degrees * Math.PI) / 180
    return { x: 50 + 38 * Math.cos(a), y: 50 + 32 * Math.sin(a) }
  }
  const circle = (n) => Array.from({ length: n }, (_, i) => at(180 + (i * 360) / n))
  const arc = (n, middle, step) => Array.from({ length: n }, (_, i) => at(middle + (i - (n - 1) / 2) * step))
  if (next === 0) return { mine: circle(mine), next: [] }
  if (!mine) return { mine: [], next: circle(next || 0) }
  return {
    mine: arc(mine, 180, mine > 4 ? 42 : compact ? 60 : 50),
    next: arc(next || 0, 0, compact ? 76 : 44),
  }
}

// ── Pieces ────────────────────────────────────────────────────────────────────
function Photo({ recipe, className }) {
  const [failed, setFailed] = useState(false)
  if (recipe.image_url && !failed) {
    return (
      <img src={photoUrl(recipe.image_url, PHOTO.small)} alt="" className={`${className} object-cover`} onError={() => setFailed(true)} />
    )
  }
  return (
    <span className={`${className} bg-[#fff1ed] flex items-center justify-center text-[#c9988a]`}>
      <svg className="w-1/2 h-1/2" fill="none" viewBox="0 0 48 48" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <circle cx="24" cy="26" r="14" />
        <circle cx="24" cy="26" r="8" />
        <path strokeLinecap="round" d="M6 8v10M10 8v10M8 18v22M42 8c-3 2-4 6-4 10h4v22" />
      </svg>
    </span>
  )
}

function StatCard({ label, value }) {
  return (
    <div className={`${CARD} px-3.5 sm:px-4 py-3.5 min-w-0`}>
      <p className="text-[13px] text-[#8d7168]">{label}</p>
      <p className="mt-0.5 text-base sm:text-xl font-bold text-[#261814] leading-snug break-words" style={JAKARTA}>{value}</p>
    </div>
  )
}

// With onPick the rows are buttons that put the ingredient in the graph
function Bars({ title, rows, total, active, onPick }) {
  const cells = (row) => (
    <>
      <span className={`leading-snug ${onPick ? 'group-hover:underline underline-offset-2' : ''} ${row.name === active ? 'font-bold' : ''}`}>
        {capital(row.name)}
      </span>
      <span className="h-2.5 rounded-full bg-[#fff1ed] overflow-hidden" aria-hidden="true">
        <span className="block h-full rounded-full bg-[#FF6B35]" style={{ width: `${(100 * row.count) / total}%` }} />
      </span>
      <span className="text-right tabular-nums">{row.count}</span>
    </>
  )
  const grid = 'w-full grid grid-cols-[7.5rem_minmax(0,1fr)_1.5rem] items-center gap-3 text-left text-sm text-[#261814]'
  return (
    <section>
      <h2 className={H2} style={JAKARTA}>{title}</h2>
      <p className="text-sm text-[#8d7168] mt-0.5">
        Out of {plural(total, 'recipe')} you saved or posted.{onPick && ' Pick one to see it in the graph.'}
      </p>
      <ul className="mt-3">
        {rows.map((row) => (
          <li key={row.name}>
            {onPick ? (
              <button
                type="button"
                onClick={() => onPick(row.name)}
                aria-pressed={row.name === active}
                className={`group ${grid} py-1.5 rounded-lg cursor-pointer ${FOCUS_RING}`}
              >
                {cells(row)}
              </button>
            ) : (
              <div className={`${grid} py-1.5`}>{cells(row)}</div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function GraphNode({ recipe, place, dashed, selected, compact, onSelect }) {
  const size = compact ? 52 : 64
  // In the upper half the name goes above the photo, away from the line
  const above = place.y < 45
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${recipe.title}, ${dashed ? 'suggested for you' : recipe.posted ? 'posted by you' : 'saved by you'}`}
      className={`group absolute rounded-xl flex items-center ${above ? 'flex-col-reverse' : 'flex-col'} ${FOCUS_RING}`}
      style={{
        left: `${place.x}%`,
        width: compact ? 72 : 116,
        transform: 'translateX(-50%)',
        ...(above
          ? { bottom: `calc(${100 - place.y}% - ${size / 2}px)` }
          : { top: `calc(${place.y}% - ${size / 2}px)` }),
      }}
    >
      <span
        className={`block rounded-full p-[3px] bg-white border-2 transition-colors ${
          dashed ? 'border-dashed' : ''
        } ${
          selected ? 'border-[#261814]' : dashed ? 'border-[#8d7168]' : 'border-[#FF6B35]'
        }`}
        style={{ width: size, height: size }}
      >
        <Photo key={recipe.image_url} recipe={recipe} className="w-full h-full rounded-full" />
      </span>
      <span className={`${above ? 'mb-1' : 'mt-1'} text-center capitalize leading-tight line-clamp-2 group-hover:underline underline-offset-2 text-[#261814] ${
        compact ? 'text-[11px]' : 'text-[13px]'
      } ${selected ? 'font-bold' : 'font-medium'}`}>
        {recipe.title}
      </span>
    </button>
  )
}

function IngredientGraph({ sectionRef, stats, tryNext, center, selectedId, page, onFocus, onSelect, onPage, onOpen }) {
  const areaRef = useRef(null)
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < COMPACT_WIDTH))
    observer.observe(area)
    return () => observer.disconnect()
  }, [])

  const chips = stats.graph_ingredients
  const mineIds = new Set(stats.recipes.map((r) => r.id))
  const cuisine = stats.cuisine_filter
  const uses = (r) => r.ingredients.includes(center)

  // Recipes with a photo first. The order never depends on the selection, so
  // a click does not move anything.
  const allMine = stats.recipes.filter(uses).sort((a, b) => Boolean(b.image_url) - Boolean(a.image_url))
  // More names would overlap, so the rest is on the next pages
  const limit = compact ? 4 : 6
  const pages = Math.max(1, Math.ceil(allMine.length / limit))
  const first = (page % pages) * limit
  const mine = allMine.slice(first, first + limit)
  const next = (tryNext || [])
    .filter((r) => uses(r) && !mineIds.has(r.id) && (!cuisine || r.cuisine === cuisine))
    .slice(0, compact ? 2 : 3)

  const places = ringPlaces(mine.length, tryNext ? next.length : null, compact)
  const nodes = [
    ...mine.map((recipe, i) => ({ recipe, place: places.mine[i], dashed: false })),
    ...next.map((recipe, i) => ({ recipe, place: places.next[i], dashed: true })),
  ]
  // Without a click the first recipe is selected, so the panel is never empty
  const selected = nodes.find((n) => n.recipe.id === selectedId) || nodes[0]
  const activeId = selected?.recipe.id
  const others = selected ? selected.recipe.ingredients.filter((i) => i !== center) : []
  // Narrow: one row that scrolls sideways. Wide: two rows, more on scroll.
  const otherChips = others.length > 0 && (
    <div className={`flex gap-1.5 p-0.5 -mx-0.5 scrollbar-none ${
      compact ? 'mt-2.5 overflow-x-auto' : 'mt-1.5 flex-wrap max-h-[66px] overflow-y-auto'
    }`}>
      {others.map((name) => (
        <button
          key={name}
          type="button"
          onClick={() => onFocus(name)}
          title={`Put ${name} in the centre`}
          className={`h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap flex-shrink-0 transition-colors ${CHIP_OFF} ${FOCUS_RING}`}
        >
          {capital(name)}
        </button>
      ))}
    </div>
  )

  return (
    <section ref={sectionRef} className={`${CARD} p-4 sm:p-5 min-w-0 scroll-mt-4`}>
      <h2 className={H2} style={JAKARTA}>Your ingredient graph</h2>
      <p className="text-sm text-[#8d7168] mt-0.5">These ingredients stand out in what you saved or posted. Pick one to see its recipes.</p>

      <div className="flex flex-wrap gap-2 mt-4" role="group" aria-label="Ingredient in the centre">
        {[...chips, ...(chips.includes(center) ? [] : [center])].map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onFocus(name)}
            aria-pressed={name === center}
            className={`${CHIP_SMALL} ${name === center ? CHIP_ON : CHIP_OFF}`}
          >
            {capital(name)}
          </button>
        ))}
      </div>

      {/* ── Selected recipe: above the graph, with a steady height, so a
          click never moves the graph ─────────────────────────────── */}
      <div
        className={`mt-4 rounded-xl bg-[#fff8f6] flex items-center ${compact ? 'p-3 min-h-[196px]' : 'px-4 py-3 min-h-[140px]'}`}
        aria-live="polite"
      >
        {selected ? (
          <div className={`w-full min-w-0 ${compact ? '' : 'flex items-center gap-4'}`}>
            <div className="flex-1 min-w-0">
              <div className={`flex items-center min-w-0 ${compact ? 'gap-3' : 'gap-4'}`}>
                <Photo
                  key={selected.recipe.image_url}
                  recipe={selected.recipe}
                  className={`rounded-xl flex-shrink-0 ${compact ? 'w-12 h-12' : 'w-16 h-16'}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold text-[#261814] capitalize leading-snug line-clamp-2">
                    {selected.recipe.title}
                  </p>
                  <p className="text-[13px] text-[#8d7168] leading-snug">
                    {selected.dashed
                      ? selected.recipe.reason
                      : selected.recipe.posted ? 'You posted this' : 'You saved this'}
                    {!compact && others.length > 0 && '. Also uses:'}
                  </p>
                  {!compact && otherChips}
                </div>
              </div>
              {compact && otherChips}
            </div>
            <button
              type="button"
              onClick={() => onOpen(selected.recipe.id)}
              className={`btn-primary flex-shrink-0 ${compact ? 'mt-2.5' : 'w-auto px-5'} ${FOCUS_RING}`}
            >
              Open recipe
            </button>
          </div>
        ) : (
          <p className="text-sm text-[#594139]">No recipe uses {center} yet.</p>
        )}
      </div>

      <div ref={areaRef} className="relative h-[460px] mt-2">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden="true">
          {nodes.map(({ recipe, place, dashed }) => (
            <line
              key={recipe.id}
              x1="50" y1="50" x2={place.x} y2={place.y}
              stroke={dashed ? '#8d7168' : '#FF6B35'}
              strokeWidth={recipe.id === activeId ? 3 : 2}
              strokeDasharray={dashed ? '6 5' : undefined}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <div
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#FF6B35] text-[#261814] font-bold flex items-center justify-center text-center leading-tight p-1 sm:p-2 z-10 break-words ${
            compact ? 'w-20 h-20 text-xs' : 'w-[108px] h-[108px] text-[15px]'
          }`}
        >
          {capital(center)}
        </div>
        {nodes.map(({ recipe, place, dashed }) => (
          <GraphNode
            key={recipe.id}
            recipe={recipe}
            place={place}
            dashed={dashed}
            compact={compact}
            selected={recipe.id === activeId}
            onSelect={() => onSelect(recipe.id)}
          />
        ))}
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#8d7168]">
        {mine.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="w-6 border-t-2 border-[#FF6B35]" aria-hidden="true" />Saved or posted by you
          </span>
        )}
        {next.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="w-6 border-t-2 border-dashed border-[#8d7168]" aria-hidden="true" />Suggested for you, not saved yet
          </span>
        )}
      </div>

      <p className="mt-3 text-sm text-[#594139]">
        {allMine.length === 0
          ? `No recipe you saved or posted uses ${center} yet.`
          : `${plural(allMine.length, 'recipe')} you saved or posted ${allMine.length === 1 ? 'uses' : 'use'} ${center}${
              pages > 1 ? `, showing ${mine.length > 1 ? `${first + 1} to ${first + mine.length}` : 'the last one'}` : ''}.`}
        {' '}Click a recipe to see what else is in it.{' '}
        {pages > 1 && (
          <button
            type="button"
            onClick={() => onPage((page % pages) + 1)}
            className={`font-semibold text-[#261814] underline underline-offset-4 decoration-[#e1bfb5] hover:text-[#FF6B35] rounded cursor-pointer ${FOCUS_RING}`}
          >
            {page % pages === pages - 1 ? 'Back to the first' : 'Show more'}
          </button>
        )}
      </p>
    </section>
  )
}

function Skeleton() {
  return (
    <div className={`${PAGE} animate-pulse`} aria-busy="true" aria-label="Loading your dashboard">
      <div className="h-8 w-2/3 max-w-xl rounded-full bg-[#fff1ed]" />
      <div className="h-4 w-1/2 max-w-md rounded-full bg-[#fff1ed] mt-3" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-14">
        {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-[76px] rounded-2xl bg-[#fff1ed]" />)}
      </div>
      <div className="h-[480px] rounded-2xl bg-[#fff1ed] mt-6" />
    </div>
  )
}

function ErrorBox({ onRetry }) {
  return (
    <div role="alert" className={`${CARD} px-6 py-8 text-center`}>
      <p className="text-[15px] font-semibold text-[#261814]">Couldn't load your dashboard.</p>
      <button type="button" onClick={onRetry} className={`btn-primary w-auto mx-auto px-6 mt-4 ${FOCUS_RING}`}>
        Try again
      </button>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function Dashboard() {
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const { token, user } = useAuth()
  const userId = user?.id ?? null

  const [start] = useState(() =>
    navigationType === 'POP' && lastView && lastView.userId === userId ? lastView : null)
  const [stats, setStats] = useState(start?.stats ?? null)
  const [tryNext, setTryNext] = useState(start?.tryNext ?? null)
  const [cuisine, setCuisine] = useState(start?.cuisine ?? null)
  const [focus, setFocus] = useState(start?.focus ?? null)
  const [selectedId, setSelectedId] = useState(start?.selectedId ?? null)
  const [page, setPage] = useState(start?.page ?? 0) // graph: which recipes of the ingredient
  const [loading, setLoading] = useState(!start)
  const [error, setError] = useState(false)
  const requestRef = useRef(0) // only the latest answer is shown
  const graphRef = useRef(null)

  const load = useCallback((wanted) => {
    const id = ++requestRef.current
    getDashboardStats(wanted)
      .then((res) => {
        if (id !== requestRef.current) return
        setStats(res.data)
        setError(false)
        setLoading(false)
      })
      .catch(() => {
        if (id !== requestRef.current) return
        setError(true)
        setLoading(false)
      })
  }, [])

  useEffect(() => {
    if (!token) {
      navigate('/login')
      return
    }
    load(start?.cuisine ?? null)
    // The dashed recipes come later. Without them the page still works.
    let active = true
    getTryNext()
      .then((res) => { if (active) setTryNext(res.data?.recipes || []) })
      .catch(() => { if (active) setTryNext((old) => old || []) })
    return () => { active = false }
  }, [token, navigate, load, start])

  useEffect(() => {
    if (stats) lastView = { userId, cuisine, focus, selectedId, page, stats, tryNext }
  }, [userId, cuisine, focus, selectedId, page, stats, tryNext])

  const pickCuisine = (value) => {
    if (value === cuisine) return
    setCuisine(value)
    setFocus(null)
    setSelectedId(null)
    setPage(0)
    setLoading(true)
    load(value)
  }

  const retry = () => {
    setLoading(true)
    setError(false)
    load(cuisine)
  }

  const pickIngredient = (name) => {
    setFocus(name)
    setSelectedId(null)
    setPage(0)
  }

  // On small screens the graph is above the bars: bring it back into view
  const pickFromBars = (name) => {
    pickIngredient(name)
    if (!window.matchMedia('(min-width: 1024px)').matches) {
      graphRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const crumb = (
    <Link to="/profile" className={`inline-block text-[13px] font-medium text-[#8d7168] hover:text-[#FF6B35] rounded mb-2 ${FOCUS_RING}`}>
      Back to profile
    </Link>
  )

  if (!stats) {
    if (error && !loading) return <div className={PAGE}>{crumb}<ErrorBox onRetry={retry} /></div>
    return <Skeleton />
  }

  if (stats.all_total < MIN_RECIPES) {
    return (
      <div className={PAGE}>
        {crumb}
        <h1 className={H1} style={JAKARTA}>Your dashboard needs a few more recipes</h1>
        <p className="text-[15px] text-[#8d7168] mt-1 max-w-xl">
          Save or post {MIN_RECIPES} recipes to see your favourite cuisine, your signature ingredient and your ingredient graph.
          You have {stats.all_total} so far.
        </p>
        <div className="flex flex-wrap gap-3 mt-6">
          <button type="button" onClick={() => navigate('/')} className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>
            Find recipes to save
          </button>
          <button type="button" onClick={() => navigate('/post')} className={`btn-outline w-auto px-6 ${FOCUS_RING}`}>
            Post a recipe
          </button>
        </div>
      </div>
    )
  }

  const hasData = stats.total_recipes > 0
  const center = focus || stats.graph_ingredients[0]
  return (
    <div className={PAGE}>
      {crumb}
      <h1 className={`${H1} max-w-5xl`} style={JAKARTA}>{headline(stats)}</h1>
      <p className="text-[15px] text-[#8d7168] mt-1">{explanation(stats)}</p>

      {/* ── Cuisine filter (FR57) ──────────────────────────────────── */}
      {stats.cuisines.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-5" role="group" aria-label="Filter by cuisine">
          {[null, ...stats.cuisines.map((c) => c.name)].map((value) => (
            <button
              key={value ?? 'all'}
              type="button"
              onClick={() => pickCuisine(value)}
              aria-pressed={value === cuisine}
              className={`${CHIP_SMALL} ${value === cuisine ? CHIP_ON : CHIP_OFF}`}
            >
              {value ?? 'All'}
            </button>
          ))}
        </div>
      )}

      {error && !loading ? (
        <div className="mt-6"><ErrorBox onRetry={retry} /></div>
      ) : hasData && (
        <div
          className={`mt-6 transition-opacity ${loading ? 'opacity-50 pointer-events-none' : ''}`}
          aria-busy={loading ? 'true' : undefined}
        >
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Recipes saved" value={stats.saved_count} />
            <StatCard label="Recipes posted" value={stats.posted_count} />
            <StatCard label={stats.cuisine_filter ? 'Cuisine' : 'Favourite cuisine'} value={favouriteCuisine(stats)} />
            <StatCard label="Signature ingredient" value={capital(stats.signature?.name) || 'None yet'} />
          </div>

          <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_23rem] gap-x-8 gap-y-8 mt-6 items-start">
            {stats.graph_ingredients.length > 0 && (
              <IngredientGraph
                sectionRef={graphRef}
                stats={stats}
                tryNext={tryNext}
                center={center}
                selectedId={selectedId}
                onFocus={pickIngredient}
                page={page}
                onSelect={setSelectedId}
                onPage={(value) => {
                  setPage(value)
                  setSelectedId(null)
                }}
                onOpen={(id) => navigate(`/recipes/${id}`)}
              />
            )}
            <div className="space-y-9 lg:pt-5">
              <Bars
                title="Most common ingredients"
                rows={stats.top_ingredients}
                total={stats.total_recipes}
                active={center}
                onPick={pickFromBars}
              />
              <Bars title="Kinds of dishes" rows={stats.main_ingredients.slice(0, 6)} total={stats.total_recipes} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
