import { useState } from 'react'
import { photoUrl, PHOTO } from '../utils/photo'
import { avatarColor, getInitials } from '../utils/avatar'

// A user's photo, or the first two letters of the name when there is no photo
// (or it can't be loaded). Use this everywhere a user is shown.
export default function Avatar({ username, src, size = 'w-7 h-7 text-[10px]', width = PHOTO.small, alt = '' }) {
  const [failedSrc, setFailedSrc] = useState(null)

  if (src && src !== failedSrc) {
    return (
      <img
        src={photoUrl(src, width)}
        alt={alt}
        onError={() => setFailedSrc(src)}
        className={`${size} rounded-full object-cover flex-shrink-0 bg-[#fff1ed]`}
      />
    )
  }
  return (
    <span className={`${size} rounded-full bg-gradient-to-br ${avatarColor(username)} flex items-center justify-center text-white font-bold flex-shrink-0`}>
      {getInitials(username)}
    </span>
  )
}
