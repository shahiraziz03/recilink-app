// A saved post and its recipe, as the values of the recipe form, and back.

const clean = (text) => String(text || '').toLowerCase().trim().replace(/\s+/g, ' ')
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1)
// Titles are stored in lowercase: "homemade mee tarik" reads "Homemade Mee Tarik"
const titleCase = (text) => text.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase())

/**
 * One ingredient of the recipe as a form row. saved: what it was, so a row that
 * did not change is sent back exactly as it was stored.
 * A recipe from the phone app keeps the whole line ("2 cawan santan pekat").
 * It stays one text, with the amount in it.
 */
function toRow(line, details) {
  const detail = details.find((d) => clean(d.raw || d.name) === clean(line)) ||
    details.find((d) => clean(d.name) === clean(line)) || null
  const wholeLine = Boolean(detail?.raw) && clean(detail.raw) !== clean(detail.name)
  const row = {
    name: wholeLine ? line : capital(line),
    amount: wholeLine || detail?.quantity == null ? '' : String(detail.quantity),
    unit: wholeLine ? '' : detail?.unit || '',
  }
  return {
    ...row,
    saved: { ...row, line, detail },
    check: { name: row.name.trim(), known: true, did_you_mean: [] }, // already in a recipe: no questions
  }
}

export function toForm(post, recipe, cuisines) {
  const known = cuisines.includes(recipe.cuisine)
  const photo = post.cover_photo_url || recipe.image_url || null
  return {
    title: titleCase(recipe.title || ''),
    description: recipe.description || '',
    cuisine: known ? recipe.cuisine : recipe.cuisine ? 'Other' : '',
    customCuisine: known ? '' : recipe.cuisine || '',
    difficulty: recipe.difficulty || 'Medium',
    prepTime: recipe.prep_time ?? '',
    cookTime: recipe.cook_time ?? '',
    servings: recipe.servings || 4,
    ingredients: (recipe.all_ingredients || recipe.ingredients || []).map((i) => toRow(String(i), recipe.ingredient_details || [])),
    steps: recipe.steps || [],
    tags: recipe.tags || [],
    caption: post.caption || '',
    videoUrl: post.video_url || null,
    coverUrl: post.video_url ? null : photo,
  }
}

/** The ingredient lines and amounts to save, for the rows of the form. */
export function fromRows(rows) {
  const lines = []
  const details = []
  for (const { name, amount, unit, saved } of rows) {
    const text = name.trim()
    const sameName = Boolean(saved) && text === saved.name.trim()
    lines.push(sameName ? saved.line : text)
    if (sameName && amount === saved.amount && unit === saved.unit) {
      details.push(saved.detail || { name: saved.line })
      continue
    }
    const quantity = amount === '' ? null : Number(amount)
    details.push({
      name: sameName ? saved.line : text,
      quantity: Number.isFinite(quantity) ? quantity : null,
      unit: unit || null,
      note: sameName ? saved.detail?.note || null : null,
    })
  }
  return { lines, details }
}
