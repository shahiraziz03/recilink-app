import axios from 'axios'
import { BASE_URL } from './config'
import { REQUEST_LIMIT_MS } from './errors'

const API = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_LIMIT_MS,
})

// Attach token to every request if available
API.interceptors.request.use((config) => {
  const token = localStorage.getItem('recilink_token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Handle expired or invalid tokens cleanly
API.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const url = error.config?.url || ''
      if (!url.includes('/auth/login') && !url.includes('/auth/register')) {
        localStorage.removeItem('recilink_token')
        localStorage.removeItem('recilink_user')
        window.dispatchEvent(new Event('recilink-logout'))
      }
    }
    return Promise.reject(error)
  }
)

// Recipes
export const getRecipes = (page = 1, limit = 12, preferences = []) => {
  const params = new URLSearchParams({ page, limit })
  if (preferences && preferences.length > 0) {
    params.append('preferences', preferences.join(','))
  }
  return API.get(`/recipes?${params.toString()}`)
}

export const getRecipeById = (id) => API.get(`/recipes/${id}`)

export const searchRecipes = ({ q, cuisine, difficulty, maxTime, tag, preferences = [] }) => {
  const params = new URLSearchParams()
  if (q) params.append('q', q)
  if (cuisine) params.append('cuisine', cuisine)
  if (difficulty) params.append('difficulty', difficulty)
  if (maxTime) params.append('max_time', maxTime)
  if (tag) params.append('tag', tag)
  if (preferences && preferences.length > 0) {
    params.append('preferences', preferences.join(','))
  }
  return API.get(`/recipes/search?${params.toString()}`)
}

export const createRecipe = (data) => API.post('/recipes', data)

// Posts
export const getPosts = () => API.get('/posts')
export const getPostById = (id) => API.get(`/posts/${id}`)
export const createPost = (data) => API.post('/posts', data)

// Recommendations
export const getRecommendations = (ingredients, preferences = []) =>
  API.post('/recommendations/recipes', { ingredients, preferences })

export const getGrocerySuggestions = (ingredients) =>
  API.post('/recommendations/grocery', { ingredients })

export const getPopularIngredients = () =>
  API.get('/recommendations/popular-ingredients')

export const searchIngredients = (q) =>
  API.get(`/recommendations/ingredients/search?q=${encodeURIComponent(q)}`)

// Suggestions while typing. inRecipes: only names that recipes use
export const suggestIngredients = (q, inRecipes = false) =>
  API.get('/recommendations/ingredients/suggest', { params: { q, in_recipes: inRecipes } })

// Is each name known, or probably a typo?
export const checkIngredients = (ingredients) =>
  API.post('/recommendations/ingredients/check', { ingredients })

export const getSimilarRecipes = (recipeId, limit = 10) =>
  API.get(`/recommendations/recipes/${recipeId}/similar?limit=${limit}`)

// Recipe Matching / Pantry
export const matchRecipes = (ingredients) =>
  API.post('/recipes/match', { ingredients, all_matches: true })

// Social Actions
export const getComments = (recipeId) =>
  API.get(`/social/recipes/${recipeId}/comments`)

export const createComment = (recipeId, content) =>
  API.post(`/social/recipes/${recipeId}/comments`, { content })

export const toggleSaveRecipe = (recipeId) =>
  API.post(`/social/recipes/${recipeId}/save`)

export const isRecipeSaved = (recipeId) =>
  API.get(`/social/recipes/${recipeId}/is-saved`)

export const getSavedRecipes = () =>
  API.get('/social/recipes/saved')

// Profile and Following
export const getUserProfile = (userId) =>
  API.get(`/social/users/${userId}/profile`)

export const followUser = (userId) =>
  API.post(`/social/users/${userId}/follow`)

export const unfollowUser = (userId) =>
  API.delete(`/social/users/${userId}/follow`)

export const getUserFollowers = (userId) =>
  API.get(`/social/users/${userId}/followers`)

export const getUserFollowing = (userId) =>
  API.get(`/social/users/${userId}/following`)

export const getMyProfile = () =>
  API.get('/profile/me')

export const updateMyProfile = (data) =>
  API.put('/profile/me', data)

// Account settings: { username }. Email cannot be changed for now.
export const updateAccount = (data) =>
  API.put('/profile/account', data)

// { current_password, new_password }
export const changePassword = (data) =>
  API.put('/profile/password', data)

// Google on my account: { connected, email, has_password }
export const getGoogleStatus = () =>
  API.get('/auth/google/link')

export const connectGoogle = (credential) =>
  API.post('/auth/google/link', { credential })

export const disconnectGoogle = () =>
  API.delete('/auth/google/link')

// Dashboard: my statistics, all cuisines or one
export const getDashboardStats = (cuisine) =>
  API.get('/profile/stats', { params: cuisine ? { cuisine } : {} })

// Dashboard graph: For You recipes I do not have yet
export const getTryNext = () =>
  API.get('/profile/stats/try-next')

export const getStreak = () =>
  API.get('/profile/streak')

export const dailyCheckin = () =>
  API.post('/profile/checkin')

export const getUserSaved = (userId) =>
  API.get(`/social/users/${userId}/saved`)

export const getUserLiked = (userId) =>
  API.get(`/social/users/${userId}/liked`)

export const getUserPosts = (userId) =>
  API.get(`/social/users/${userId}/posts`)

// Post likes & feeds
export const toggleLikePost = (postId) =>
  API.post(`/social/posts/${postId}/like`)

export const getLikedPosts = () =>
  API.get('/social/posts/liked')

export const getTrendingPosts = () =>
  API.get('/posts/trending')

export const getFollowingPosts = () =>
  API.get('/posts/feed/following')

export async function getPersonalizedFeed(token) {
  return API.get('/recommendations/personalized', {
    headers: { Authorization: `Bearer ${token}` }
  }).then(r => r.data)
}

export default API
