// Widths in pixels, about twice the size on screen so photos stay sharp
export const PHOTO = { small: 200, card: 480, large: 1200 }

// https://res.cloudinary.com/<cloud>/image/upload/ + v123/recilink/abc.jpg
const CLOUDINARY = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/(image|video)\/upload\/)(v\d+\/.+)$/

/**
 * A smaller copy of a photo on Cloudinary: not wider than needed, and in the
 * lightest format the browser knows. Cloudinary makes it the first time and
 * keeps it. Photos on other websites are returned unchanged.
 */
export function photoUrl(url, width) {
  const parts = CLOUDINARY.exec(url || '')
  if (!parts) return url
  const [, start, type, file] = parts
  // A video cover is a frame of the video. With f_auto Cloudinary could send
  // a video instead of a picture, so it keeps its .jpg
  const format = type === 'image' ? 'f_auto,' : ''
  return `${start}${format}q_auto,c_limit,w_${width}/${file}`
}

/** The picture a feed card shows, in the size of the card. */
export const cardPhoto = (post) =>
  photoUrl(post?.cover_photo_url || post?.recipe?.image_url, PHOTO.card) || ''

// Width divided by height of the photos seen in this visit. It never changes
// again, so a card keeps its height.
const ratios = new Map()
const loading = new Map()

export const photoRatio = (src) => ratios.get(src)

// For a photo that is too slow or broken: covers of videos are tall, others wide
const usualRatio = (src) => (src.includes('/video/upload/') ? 0.6 : 4 / 3)

/**
 * Starts loading a photo and waits until its size is known, which is long
 * before all of it has arrived. A slow photo does not hold up the page: after
 * a while it gets the usual shape, and is cropped to fit when it arrives.
 */
export function loadPhotoRatio(src, patience = 1500) {
  if (!src || ratios.has(src)) return Promise.resolve()
  if (!loading.has(src)) {
    loading.set(src, new Promise((resolve) => {
      const img = new Image()
      const started = Date.now()
      const timer = setInterval(() => {
        if (img.naturalWidth || img.complete || Date.now() - started > patience) {
          ratios.set(src, img.naturalWidth ? img.naturalWidth / img.naturalHeight : usualRatio(src))
          clearInterval(timer)
          resolve()
        }
      }, 40)
      img.src = src
    }))
  }
  return loading.get(src)
}
