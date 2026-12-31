// What a user has at home and the shopping list. Kept in this browser, one pair
// per account, so two people on the same laptop do not see each other's lists.
const KEYS = {
  home: 'recilink_pantry_ingredients',
  shopping: 'recilink_shopping_list',
}

// Not put on the shopping list: almost every kitchen has them
// (the same list as BASICS in backend/app/core/ingredient_names.py)
const BASICS = new Set(['salt', 'sea salt', 'sugar', 'black pepper', 'cooking oil', 'olive oil', 'water'])

export const cleanItem = (name) => String(name ?? '').toLowerCase().trim()

const unique = (list) => [...new Set(list.map(cleanItem).filter(Boolean))]

const keyFor = (list, userId) => `${KEYS[list]}_${userId ?? 'guest'}`

// Damaged data counts as an empty list
export function readList(list, userId) {
  try {
    const key = keyFor(list, userId)
    let saved = localStorage.getItem(key)
    if (saved === null) {
      // Saved before lists were per account: the first account to come here keeps it
      saved = localStorage.getItem(KEYS[list])
      if (saved === null) return []
      localStorage.setItem(key, saved)
      localStorage.removeItem(KEYS[list])
    }
    const items = JSON.parse(saved)
    return Array.isArray(items) ? unique(items) : []
  } catch {
    return []
  }
}

export function saveList(list, userId, items) {
  try {
    localStorage.setItem(keyFor(list, userId), JSON.stringify(items))
  } catch {
    // Storage is full or blocked: the list still works until the page is closed
  }
}

/**
 * From a recipe page: what the user ticked goes to "at home", the rest goes to
 * the shopping list. Returns the items that were not on the list yet.
 */
export function addRecipeToLists(userId, need, have) {
  const home = unique([...readList('home', userId), ...have])
  const shopping = readList('shopping', userId).filter((item) => !home.includes(item))
  const added = unique(need).filter(
    (item) => !BASICS.has(item) && !home.includes(item) && !shopping.includes(item)
  )
  saveList('home', userId, home)
  saveList('shopping', userId, [...shopping, ...added])
  return added
}
