// A post from a profile page as a RecipeTile recipe (these posts have no prep or cook time)
export function postAsRecipe(post) {
  return {
    id: post.id,
    title: post.recipe_title,
    image_url: post.cover_photo_url || post.recipe_image_url,
    cuisine: post.recipe_cuisine,
    difficulty: post.recipe_difficulty,
    comments_count: post.comments_count,
  }
}
