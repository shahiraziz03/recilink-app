import { useEffect, useId, useState } from 'react'
import { suggestIngredients } from '../api/recipes'

const WAIT_MS = 150 // after the last letter
const NOTHING = { q: '', suggestions: [], did_you_mean: [], known: true }

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1)
const clean = (text) => text.trim().replace(/\s+/g, ' ')
const recipeCount = (n) => (n ? `${n} ${n === 1 ? 'recipe' : 'recipes'}` : 'No recipe yet')

// The typed letters stand out inside the name
function Name({ text, typed }) {
  const at = text.toLowerCase().indexOf(typed.toLowerCase())
  if (!typed || at < 0) return text
  const end = at + typed.length
  return (
    <>
      {text.slice(0, at)}
      <span className="font-semibold text-[#C2410C]">{text.slice(at, end)}</span>
      {text.slice(end)}
    </>
  )
}

/**
 * Text box that suggests ingredient names while you type: the number of recipes
 * that use each one, the name for another word ("shrimp" gives "Prawns"), and
 * "Did you mean" for a typo.
 *
 * Two ways to use it:
 *  - pick only (Recommendations, Settings): only names that recipes use.
 *  - allowNew (Post): any name is fine. allowNew(text) says if the text can be
 *    an ingredient at all ("200g" cannot).
 *
 * onPick(name, isNew): chosen from the list. onEnter: Enter without a choice.
 * Other props go to the input.
 */
export default function IngredientInput({
  value, onChange, onPick, onEnter, allowNew, added = [], inputRef, onKeyDown, onBlur, ...inputProps
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState(NOTHING)
  const [failed, setFailed] = useState(false)
  const [active, setActive] = useState(-1)
  const typed = clean(value)
  const ready = answer.q === typed // the list is for the text in the box
  const pickOnly = !allowNew

  useEffect(() => {
    if (!open || !typed || ready) return
    let old = false
    const timer = setTimeout(async () => {
      try {
        const res = await suggestIngredients(typed, pickOnly)
        if (old) return
        setAnswer({ ...res.data, q: typed })
        setFailed(false)
      } catch {
        if (old) return
        // No connection: typing a name still works
        setAnswer({ ...NOTHING, q: typed })
        setFailed(true)
      }
    }, WAIT_MS)
    return () => { old = true; clearTimeout(timer) }
  }, [open, typed, ready, pickOnly])

  const notAdded = (row) => !added.includes(row.name)
  const suggestions = answer.suggestions.filter(notAdded)
  const meant = answer.did_you_mean.filter(notAdded)
  const exact = answer.suggestions.some((row) => row.name === typed.toLowerCase())
  const canAdd = ready && !exact && (failed || Boolean(allowNew?.(typed)))
  // Post: a full name we know, with nothing else to choose. The list would only be in the way
  const fineAsTyped = Boolean(allowNew) && answer.known && !failed && meant.length === 0 &&
    suggestions.every((row) => row.name === typed.toLowerCase())

  const options = ready && fineAsTyped ? [] : [
    ...suggestions,
    ...meant,
    ...(canAdd ? [{ name: typed, add: true }] : []),
  ]
  const showList = open && Boolean(typed) && (ready || options.length > 0)

  // Pick only: the first name is ready for Enter. With new names allowed, only
  // the same name is, so Enter never changes "fish" into "fish sauce".
  const startAt = pickOnly || suggestions[0]?.name === typed.toLowerCase() ? 0 : -1
  const current = active >= 0 ? active : startAt
  const chosen = showList && ready ? options[current] : undefined

  const close = () => { setOpen(false); setActive(-1) }

  const pick = (row) => {
    onPick(row.name, Boolean(row.add) && !failed && !answer.known)
    close()
  }

  const handleKeyDown = (e) => {
    onKeyDown?.(e)
    if (e.defaultPrevented) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!typed) return
      e.preventDefault()
      if (!showList) { setOpen(true); return }
      if (!options.length) return
      const step = e.key === 'ArrowDown' ? 1 : -1
      const from = current < 0 && step < 0 ? 0 : current
      setActive((from + step + options.length) % options.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (chosen) pick(chosen)
      else { if (!pickOnly) close(); onEnter?.() }
    } else if (e.key === 'Escape' && showList) {
      e.preventDefault()
      close()
    }
  }

  const emptyText = (() => {
    if (!ready || options.length > 0 || !pickOnly) return ''
    return answer.suggestions.length > 0 || answer.did_you_mean.length > 0
      ? 'Already added'
      : `No recipe uses "${typed}" yet`
  })()

  const optionId = (i) => `${listId}-${i}`

  return (
    <div className="relative min-w-0 w-full">
      <input
        {...inputProps}
        ref={inputRef}
        type="text"
        autoComplete="off"
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1) }}
        onFocus={() => { if (pickOnly && typed) setOpen(true) }}
        onBlur={(e) => { close(); onBlur?.(e) }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList && options.length > 0}
        aria-controls={listId}
        aria-activedescendant={chosen ? optionId(current) : undefined}
      />

      {showList && (options.length > 0 || emptyText) && (
        // onMouseDown: the box keeps the focus, so the list stays open for the click
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 right-0 top-full mt-1 z-50 max-h-72 overflow-y-auto rounded-xl border border-[#e1bfb5] bg-white py-1 shadow-lg"
        >
          {meant.length > 0 && suggestions.length === 0 && (
            <p className="px-4 pt-2 pb-1 text-[13px] text-[#8d7168]">Did you mean</p>
          )}
          <ul id={listId} role="listbox" aria-label="Ingredients">
            {options.map((row, i) => (
              <li
                key={row.add ? '+' : row.name}
                id={optionId(i)}
                ref={(el) => { if (el && i === active) el.scrollIntoView({ block: 'nearest' }) }}
                role="option"
                aria-selected={i === current}
                onClick={() => pick(row)}
                onMouseMove={() => { if (i !== active) setActive(i) }}
                className={`flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2 text-[15px] text-[#261814] ${
                  i === current ? 'bg-[#fff1ed]' : ''
                } ${row.add && i > 0 ? 'border-t border-[#f7ddd5]' : ''}`}
              >
                {row.add ? (
                  <span className="min-w-0 break-words font-medium text-[#C2410C]">
                    Add "{typed}"{!answer.known && !failed && ' as new'}
                  </span>
                ) : (
                  <>
                    <span className="min-w-0 truncate"><Name text={capital(row.name)} typed={typed} /></span>
                    {row.other_name && <span className="min-w-0 truncate text-[13px] text-[#8d7168]">{row.other_name}</span>}
                    <span className="ml-auto flex-shrink-0 pl-2 text-[13px] text-[#8d7168]">{recipeCount(row.recipes)}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
          {emptyText && <p className="px-4 py-2.5 text-sm text-[#8d7168]">{emptyText}</p>}
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {showList && ready ? emptyText || `${options.length} ${options.length === 1 ? 'choice' : 'choices'}` : ''}
      </p>
    </div>
  )
}
