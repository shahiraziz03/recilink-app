// Kinds of dishes. For You compares these tags to find similar food, so they are
// suggested first. Same lists as backend/app/core/food_match.py.
const FOOD_TAGS = ['chicken', 'beef', 'seafood', 'noodles', 'rice', 'soup', 'dessert', 'drink', 'breakfast', 'snack']

const WORDS = {
  chicken: 'chicken', ayam: 'chicken',
  beef: 'beef', daging: 'beef',
  seafood: 'seafood', fish: 'seafood', ikan: 'seafood', salmon: 'seafood',
  prawn: 'seafood', prawns: 'seafood', shrimp: 'seafood', udang: 'seafood',
  noodle: 'noodles', noodles: 'noodles', mee: 'noodles', bihun: 'noodles',
  rice: 'rice', nasi: 'rice',
  soup: 'soup', sup: 'soup',
  cake: 'dessert', pudding: 'dessert', cookies: 'dessert',
  juice: 'drink', smoothie: 'drink', milkshake: 'drink', tea: 'drink', coffee: 'drink',
}

const OTHER_TAGS = ['halal', 'spicy', 'quick', 'healthy', 'vegetarian', 'vegan']

/** Tags to offer for a recipe: what its name says first, then the other kinds of dishes. */
export function suggestTags(title, used, limit = 12) {
  const words = String(title || '').toLowerCase().match(/[a-z]+/g) || []
  const fromTitle = words.map((w) => WORDS[w]).filter(Boolean)
  return [...new Set([...fromTitle, ...FOOD_TAGS, ...OTHER_TAGS])].filter((t) => !used.includes(t)).slice(0, limit)
}
