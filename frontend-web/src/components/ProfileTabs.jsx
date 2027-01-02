import { useNavigate, useSearchParams } from 'react-router-dom'
import RecipeTile from './RecipeTile'
import { postAsRecipe } from '../utils/post'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

/**
 * The tabs of a profile, your own or someone else's. The open tab is in the
 * address (?tab=liked), so Back returns to it.
 * tabs: { name: { label, items, isRecipes, empty, button, goTo, note } }
 *   Posts open the post popup. isRecipes: recipes, they open the recipe page.
 *   button and goTo (optional): what to do when the tab is empty.
 *   note (optional): a short line above the items.
 */
export default function ProfileTabs({ tabs }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  // Nothing chosen yet: the first tab that has something
  const names = Object.keys(tabs)
  const activeTab = names.find((name) => name === searchParams.get('tab'))
    || names.find((name) => tabs[name].items.length > 0)
    || names[0]
  const tab = tabs[activeTab]

  return (
    <div className="space-y-6">
      <div className="flex border-b border-gray-100 text-sm font-semibold gap-6 justify-center">
        {names.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === activeTab}
            onClick={() => setSearchParams({ tab: name }, { replace: true })}
            className={`pb-3 text-center transition-all rounded-sm ${FOCUS_RING} ${
              name === activeTab
                ? 'border-b-2 border-[#261814] text-[#261814] font-bold'
                : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            {tabs[name].label} ({tabs[name].items.length})
          </button>
        ))}
      </div>

      {tab.note && tab.items.length > 0 && (
        <p className="text-center text-xs text-[#8d7168]">{tab.note}</p>
      )}

      {/* Masonry (same columns as the Community feed) */}
      {tab.items.length === 0 ? (
        <div className="text-center py-16 text-gray-400 space-y-3">
          <p className="text-sm">{tab.empty}</p>
          {tab.button && (
            <button
              type="button"
              onClick={() => navigate(tab.goTo)}
              className="bg-gray-100 hover:bg-[#ffe9e3] text-[#FF6B35] text-xs font-bold px-4 py-2 rounded-full active:scale-95 transition-all"
            >
              {tab.button}
            </button>
          )}
        </div>
      ) : (
        <div className="columns-2 md:columns-3 xl:columns-4 2xl:columns-5 gap-4">
          {tab.items.map((item) => (
            <div key={`${activeTab}-${item.id}`} className="break-inside-avoid mb-5">
              {tab.isRecipes ? (
                <RecipeTile recipe={item} onClick={() => navigate(`/recipes/${item.id}`)} />
              ) : (
                <RecipeTile
                  recipe={postAsRecipe(item)}
                  likesCount={item.likes_count || 0}
                  onClick={() => navigate(`/community?post=${item.id}`)}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
