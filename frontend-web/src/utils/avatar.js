export function getInitials(username) {
  return username ? username.slice(0, 2).toUpperCase() : '?'
}

// One colour per user, from all letters of the name, so "testuser1" and
// "testuser2" look different. Always draw users with <Avatar />.
export function avatarColor(username) {
  const colors = [
    'from-[#FF6B35] to-[#ff9a72]',
    'from-violet-400 to-purple-500',
    'from-emerald-400 to-teal-500',
    'from-sky-400 to-blue-500',
    'from-pink-400 to-rose-500',
    'from-[#FF6B35] to-[#ffb698]',
  ]
  const sum = [...(username || '')].reduce((total, letter) => total + letter.charCodeAt(0), 0)
  return colors[sum % colors.length]
}
