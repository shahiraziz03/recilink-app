import API from './recipes.js'
import { BASE_URL } from './config'
import { errorMessage, REQUEST_LIMIT_MS } from './errors'

const UPLOAD_STALL_MS = 60 * 1000        // no progress while sending
const UPLOAD_PROCESS_MS = 3 * 60 * 1000  // sent, the server is storing the file

/** One request. Throws an Error with a text that can be shown to the user. */
async function call(method, url, { data, fallback, timeout = REQUEST_LIMIT_MS } = {}) {
  try {
    const res = await API.request({ method, url, data, timeout })
    return res.data
  } catch (err) {
    if (err.response?.status === 401) throw new Error('Please log in again to continue.', { cause: err })
    throw new Error(errorMessage(err, fallback), { cause: err })
  }
}

/**
 * Create a new recipe + community post in one flow.
 * Step 1: POST /recipes  → get recipe_id
 * Step 2: POST /posts    → link caption + photo to recipe
 */
export async function createRecipePost(recipeData, postData) {
  // Step 1 — Create the recipe. A longer limit, so a slow save is not sent twice
  const recipe = await call('post', '/recipes', {
    data: recipeData, timeout: 60 * 1000, fallback: 'Failed to create recipe',
  })

  // Step 2 — Create the community post linked to that recipe
  const postPayload = {
    recipe_id: recipe.id,
    caption: postData.caption || null,
  }
  if (postData.video_url) {
    postPayload.video_url = postData.video_url
  } else if (postData.cover_photo_url) {
    postPayload.cover_photo_url = postData.cover_photo_url
  }

  try {
    return await call('post', '/posts', { data: postPayload, fallback: 'Failed to create post' })
  } catch (error) {
    // If step 2 (POST /posts) fails, delete the recipe that was just created
    await call('delete', `/recipes/${recipe.id}`).catch(() => {})
    throw error
  }
}

/** Fetch all community posts (public feed). */
export const getCommunityFeed = () =>
  call('get', '/posts', { fallback: 'Failed to fetch community feed' })

/** Cuisines that have posts, most posts first. */
export const getPostCuisines = () =>
  call('get', '/posts/cuisines', { fallback: 'Failed to fetch cuisines' })

/** Fetch a single community post by ID. */
export const getPostById = (postId) =>
  call('get', `/posts/${postId}`, { fallback: 'Failed to fetch post' })

/** Update an existing post and its linked recipe. */
export const updateRecipePost = (postId, payload) =>
  call('put', `/posts/${postId}`, { data: payload, fallback: 'Failed to update post' })

/** Delete a post (and its linked recipe if owned). */
export async function deleteRecipePost(postId) {
  await call('delete', `/posts/${postId}`, { fallback: 'Failed to delete post' })
  return true
}

export const getPersonalizedPostFeed = (token, offset = 0, limit = 12) =>
  API.get('/posts/feed/personalized', {
    params: { offset, limit },
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  })

/**
 * Upload image or video to /uploads endpoint with progress reporting and abort support.
 */
export function uploadMedia(file, token, onProgress = null, signal = null) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const formData = new FormData()

    const isVideo = file.type?.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)
    const isImage = file.type?.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(file.name)

    let fileToSend = file
    if ((!file.type || file.type === 'application/octet-stream') && isVideo) {
      fileToSend = new File([file], file.name, { type: 'video/mp4' })
    } else if ((!file.type || file.type === 'application/octet-stream') && isImage) {
      fileToSend = new File([file], file.name, { type: 'image/jpeg' })
    }
    formData.append('file', fileToSend)

    const authToken = token || localStorage.getItem('recilink_token')

    let aborted = false

    // Give up when nothing moves. A big video that keeps uploading is fine.
    let timer = 0
    const giveUpAfter = (ms) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        aborted = true
        xhr.abort()
        reject(new Error('The upload stopped. Check your connection and try again.'))
      }, ms)
    }
    xhr.onloadend = () => clearTimeout(timer)

    if (signal) {
      if (signal.aborted) {
        return reject(new DOMException('Upload aborted', 'AbortError'))
      }
      signal.addEventListener('abort', () => {
        aborted = true
        xhr.abort()
        reject(new DOMException('Upload aborted', 'AbortError'))
      })
    }

    xhr.upload.onload = () => giveUpAfter(UPLOAD_PROCESS_MS)
    xhr.upload.onprogress = (event) => {
      giveUpAfter(event.loaded < event.total ? UPLOAD_STALL_MS : UPLOAD_PROCESS_MS)
      if (event.lengthComputable && onProgress) {
        const percent = Math.round((event.loaded / event.total) * 100)
        onProgress(percent)
      }
    }

    xhr.onload = () => {
      if (aborted) return
      let data = {}
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        // Not JSON (e.g. an HTML error page from a proxy): keep data = {}.
        // The status check below still rejects with a clear message.
      }


      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data)
      } else {
        const msg = data.detail || (xhr.status === 413 ? 'File too large' : `Upload failed with status ${xhr.status}`)
        reject(new Error(msg))
      }
    }

    xhr.onerror = () => {
      if (aborted) return
      reject(new Error('Network error during upload. Please check your server connection.'))
    }

    xhr.onabort = () => {
      if (!aborted) {
        reject(new DOMException('Upload aborted', 'AbortError'))
      }
    }

    xhr.open('POST', `${BASE_URL}/uploads`)
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`)
    }
    giveUpAfter(UPLOAD_STALL_MS)
    xhr.send(formData)
  })
}
