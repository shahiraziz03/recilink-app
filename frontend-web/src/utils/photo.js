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
