import { useState } from 'react'
import { photoUrl, PHOTO } from '../utils/photo'

/**
 * Recipe tile in the same minimalist style as the feed's PostCard.
 * Media block (rounded, no card border) with the text below it on the page
 * background. Badges show on hover, and always on touch screens.
 * The parent sets the masonry wrapper (break-inside-avoid mb-5).
 * fixedRatio (optional): 4:5 image box, so the height is known before the
 * photo loads (use in a regular grid). Default: natural height for masonry.
 * likesCount (optional): for posts. When given, the muted row shows a heart
 * and the likes count instead of the bookmark and saves count.
 * match (optional): a percentage, shown next to the title.
 */
export default function RecipeTile({ recipe, onClick, likesCount, match, fixedRatio = false }) {
  const [imgError, setImgError] = useState(false)

  const totalTime = (recipe?.prep_time || 0) + (recipe?.cook_time || 0)
  const hasImage = Boolean(recipe?.image_url) && !imgError
  const showLikes = likesCount !== undefined && likesCount !== null
  const first = showLikes ? (likesCount || 0) : (recipe?.saves_count || 0)
  const comments = recipe?.comments_count || 0

  const open = () => onClick && onClick(recipe)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          open()
        }
      }}
      aria-label={recipe?.title || 'Recipe'}
      className="group cursor-pointer rounded-2xl select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2"
    >
      {/* ── Media ─────────────────────────────────────────────── */}
      <div className={`relative w-full rounded-2xl overflow-hidden bg-neutral-100 group-hover:shadow-md transition-shadow duration-300 ${fixedRatio ? 'aspect-[4/5]' : ''}`}>
        {hasImage ? (
          <img
            loading="lazy"
            src={photoUrl(recipe.image_url, PHOTO.card)}
            alt={recipe?.title || 'Recipe'}
            className={fixedRatio ? 'w-full h-full block object-cover' : 'w-full block object-cover max-h-[420px]'}
            onError={() => setImgError(true)}
          />
        ) : (
          <div className={`w-full ${fixedRatio ? 'h-full' : 'aspect-[4/3]'} bg-[#fff1ed] flex items-center justify-center text-[#e1bfb5]`}>
            {/* Simple plate icon */}
            <svg className="w-12 h-12" fill="none" viewBox="0 0 48 48" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <circle cx="24" cy="26" r="14" />
              <circle cx="24" cy="26" r="8" />
              <path strokeLinecap="round" d="M6 8v10M10 8v10M8 18v22M42 8c-3 2-4 6-4 10h4v22" />
            </svg>
          </div>
        )}

        {/* Subtle darkening on hover */}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-colors duration-200 pointer-events-none" />

        {/* Hover badges (always visible on touch screens) */}
        <div className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity duration-200 pointer-events-none">
          {recipe?.difficulty && (
            <div className="absolute top-2.5 left-2.5">
              <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full text-white shadow-sm ${
                recipe.difficulty === 'Easy' ? 'bg-emerald-500/90' :
                recipe.difficulty === 'Medium' ? 'bg-[#FF6B35]/90' : 'bg-red-500/90'
              }`}>
                {recipe.difficulty}
              </span>
            </div>
          )}

          {recipe?.cuisine && (
            <div className="absolute top-2.5 right-2.5 hidden sm:block">
              <span className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-white/90 text-[#594139] shadow-sm">
                {recipe.cuisine}
              </span>
            </div>
          )}

          {totalTime > 0 && (
            <div className="absolute bottom-0 inset-x-0 pt-8 pb-2.5 px-3 bg-gradient-to-t from-black/60 via-black/20 to-transparent flex items-center gap-1 text-white text-xs font-medium">
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m6-2a10 10 0 11-20 0 10 10 0 0120 0z" />
              </svg>
              {totalTime}m
            </div>
          )}
        </div>
      </div>

      {/* ── Text below media ──────────────────────────────────── */}
      <div className="pt-2 px-1">
        <div className="flex items-start justify-between gap-2 text-sm leading-snug">
          <p className="min-w-0 font-semibold text-[#261814] line-clamp-2 capitalize">
            {recipe?.title || 'Untitled Recipe'}
          </p>
          {match !== undefined && (
            <span className="flex-shrink-0 font-bold text-[#C2410C] tabular-nums">
              {match}%<span className="sr-only"> match</span>
            </span>
          )}
        </div>

        {(first > 0 || comments > 0) && (
          <div className="flex items-center gap-3 mt-1 text-xs text-[#8d7168]">
            {first > 0 && (
              <span className="flex items-center gap-1" title={showLikes ? `${first} likes` : `${first} saves`}>
                {showLikes ? (
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                  </svg>
                ) : (
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                  </svg>
                )}
                {first}
              </span>
            )}
            {comments > 0 && (
              <span className="flex items-center gap-1" title={`${comments} comments`}>
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
                {comments}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
