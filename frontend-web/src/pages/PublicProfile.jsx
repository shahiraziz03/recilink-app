import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getUserProfile,
  getUserPosts,
  getUserSaved,
  getUserLiked,
  followUser,
  unfollowUser,
} from '../api/recipes'
import { isNotFound } from '../api/errors'
import PageMessage from '../components/PageMessage'
import ProfileTabs from '../components/ProfileTabs'
import UserListModal from '../components/UserListModal'
import Avatar from '../components/Avatar'
import { PHOTO } from '../utils/photo'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

export default function PublicProfile() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user: currentUser, token } = useAuth()

  const [profile, setProfile] = useState(null)
  const [posts, setPosts] = useState([])
  const [savedRecipes, setSavedRecipes] = useState([])
  const [likedPosts, setLikedPosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null) // null, 'not_found' or 'failed'
  const [attempt, setAttempt] = useState(0) // goes up on "Try again"
  const [isFollowing, setIsFollowing] = useState(false)
  const [followersCount, setFollowersCount] = useState(0)

  const [followBusy, setFollowBusy] = useState(false)
  const [listType, setListType] = useState(null) // popup: 'followers' or 'following'
  const closeList = useCallback(() => setListType(null), [])

  const isSelf = currentUser?.id && Number(currentUser.id) === Number(id)

  useEffect(() => {
    // If it's the logged in user, redirect to their personal profile page
    if (isSelf) {
      navigate('/profile', { replace: true })
      return
    }

    const loadProfile = async () => {
      setLoading(true)
      setError(null)
      try {
        const [profRes, postsRes, savedRes, likedRes] = await Promise.all([
          getUserProfile(id),
          getUserPosts(id).catch(err => {
            console.error('Error fetching user posts:', err)
            return { data: [] }
          }),
          token ? getUserSaved(id).catch(err => {
            console.error('Error fetching saved recipes:', err)
            return { data: [] }
          }) : { data: [] },
          token ? getUserLiked(id).catch(err => {
            console.error('Error fetching liked posts:', err)
            return { data: [] }
          }) : { data: [] },
        ])
        setProfile(profRes.data)
        setIsFollowing(Boolean(profRes.data.is_following))
        setFollowersCount(profRes.data.followers_count || 0)
        setPosts(postsRes.data || [])
        setSavedRecipes(savedRes.data || [])
        setLikedPosts(likedRes.data || [])
      } catch (err) {
        console.error('Error loading public profile:', err)
        setError(isNotFound(err) ? 'not_found' : 'failed')
      } finally {
        setLoading(false)
      }
    }

    loadProfile()
  }, [id, isSelf, navigate, attempt, token])

  const handleFollowToggle = async () => {
    if (!token) {
      navigate('/login')
      return
    }
    setFollowBusy(true)
    try {
      if (isFollowing) {
        await unfollowUser(id)
        setIsFollowing(false)
        setFollowersCount((prev) => Math.max(0, prev - 1))
      } else {
        await followUser(id)
        setIsFollowing(true)
        setFollowersCount((prev) => prev + 1)
      }
    } catch (err) {
      console.error('Error toggling follow:', err)
    } finally {
      setFollowBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <svg className="animate-spin w-7 h-7 text-[#FF6B35]" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
        </div>
      </div>
    )
  }

  if (error || !profile) {
    const failed = error === 'failed'
    return (
      <PageMessage
        title={failed ? "Couldn't load this profile" : 'User not found'}
        text={failed ? 'Please check your connection and try again.' : 'This account may have been removed, or the link is wrong.'}
      >
        {failed && (
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`btn-primary w-auto px-6 ${FOCUS_RING}`}>
            Try again
          </button>
        )}
        <button type="button" onClick={() => navigate('/community')} className={`${failed ? 'btn-outline' : 'btn-primary'} w-auto px-6 ${FOCUS_RING}`}>
          Go to Feed
        </button>
      </PageMessage>
    )
  }

  const pickUser = (u) => {
    setListType(null)
    navigate(currentUser && Number(currentUser.id) === Number(u.id) ? '/profile' : `/users/${u.id}`)
  }

  const tabs = {
    posts: { label: 'Posts', items: posts, empty: 'No posts yet.' },
    // Only logged in users can see what someone saved and liked
    ...(token && {
      saved: { label: 'Saved', items: savedRecipes, isRecipes: true, empty: 'No saved recipes yet.' },
      liked: { label: 'Liked', items: likedPosts, empty: 'No liked posts yet.' },
    }),
  }

  return (
    <div className="min-h-screen bg-white py-6 sm:py-8 max-w-[1600px] mx-auto w-full px-4 sm:px-6 lg:px-8">
      <button
        type="button"
        onClick={() => navigate(-1)}
        className={`inline-flex items-center gap-1.5 text-sm font-medium text-[#8d7168] hover:text-[#FF6B35] transition-colors rounded ${FOCUS_RING}`}
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
        </svg>
        Back
      </button>

      {/* ── Header (same look as your own profile) ────────────────── */}
      <div className="flex flex-col items-center text-center space-y-4 max-w-lg mx-auto">
        <Avatar
          username={profile.username}
          src={profile.avatar_url}
          alt={`${profile.username} profile photo`}
          width={PHOTO.card}
          size="w-28 h-28 text-3xl shadow-md"
        />

        <h1 className="text-2xl font-extrabold text-[#261814] tracking-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>
          {profile.username}
        </h1>

        <div className="flex items-center gap-4 text-sm text-gray-500 font-medium">
          <button
            type="button"
            onClick={() => setListType('followers')}
            className={`hover:text-[#FF6B35] transition-colors cursor-pointer rounded ${FOCUS_RING}`}
            title="View followers"
          >
            <span className="font-bold text-[#261814]">{followersCount}</span> {followersCount === 1 ? 'follower' : 'followers'}
          </button>
          <span>•</span>
          <button
            type="button"
            onClick={() => setListType('following')}
            className={`hover:text-[#FF6B35] transition-colors cursor-pointer rounded ${FOCUS_RING}`}
            title="View following"
          >
            <span className="font-bold text-[#261814]">{profile.following_count || 0}</span> following
          </button>
        </div>

        {profile.bio && (
          <p className="text-sm text-gray-600 leading-relaxed max-w-sm">{profile.bio}</p>
        )}

        <div className="pt-2">
          <button
            type="button"
            onClick={handleFollowToggle}
            disabled={followBusy}
            aria-pressed={isFollowing}
            className={`h-10 px-6 rounded-full text-sm font-semibold transition-colors disabled:opacity-60 ${FOCUS_RING} ${
              isFollowing ? 'bg-[#261814] text-white hover:bg-black' : 'bg-[#FF6B35] text-white hover:bg-[#e55928]'
            }`}
          >
            {isFollowing ? 'Following' : 'Follow'}
          </button>
        </div>
      </div>

      <div className="mt-8 sm:mt-10">
        <ProfileTabs tabs={tabs} />
      </div>

      {listType && (
        <UserListModal
          userId={id}
          type={listType}
          title={listType === 'followers' ? 'Followers' : 'Following'}
          onPick={pickUser}
          onClose={closeList}
        />
      )}
    </div>
  )
}
