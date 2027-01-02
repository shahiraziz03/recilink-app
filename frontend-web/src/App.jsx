import { lazy, Suspense, useEffect, useRef } from 'react'
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import Sidebar from './components/Sidebar'
import { MobileTabBar, MobileTopBar } from './components/MobileNav'
import WakingUp from './components/WakingUp'
import ErrorBoundary from './components/ErrorBoundary'
import Home from './pages/Home'
import NotFound from './pages/NotFound'
import useMainScrollMemory from './hooks/useMainScrollMemory'

const AUTH_ROUTES = ['/login', '/register', '/forgot-password']

// Discover comes with the first load. The other pages are separate files,
// fetched when they are opened or a moment after the first page is ready.
const pageLoaders = []
const page = (load) => {
  pageLoaders.push(load)
  return lazy(load)
}
const RecipeDetail = page(() => import('./pages/RecipeDetail'))
const Community = page(() => import('./pages/Community'))
const Recommendations = page(() => import('./pages/Recommendations'))
const Grocery = page(() => import('./pages/Grocery'))
const PostRecipe = page(() => import('./pages/PostRecipe'))
const EditRecipe = page(() => import('./pages/EditRecipe'))
const Profile = page(() => import('./pages/Profile'))
const Dashboard = page(() => import('./pages/Dashboard'))
const PublicProfile = page(() => import('./pages/PublicProfile'))
const Settings = page(() => import('./pages/Settings'))
const Login = page(() => import('./pages/Login'))
const Register = page(() => import('./pages/Register'))
const ForgotPassword = page(() => import('./pages/ForgotPassword'))
const Privacy = page(() => import('./pages/Privacy'))

const PREPARE_PAGES_MS = 2000

function PageLoading() {
  return <div className="min-h-page" role="status" aria-label="Loading page" />
}

function Layout() {
  const location = useLocation()
  const isAuthPage = AUTH_ROUTES.includes(location.pathname)

  // <main> is the only scroll container: top on new pages, restore on Back
  const mainRef = useRef(null)
  useMainScrollMemory(mainRef)

  // Get the other pages ready, so opening one later is instant
  useEffect(() => {
    const timer = setTimeout(() => {
      pageLoaders.forEach((load) => load().catch(() => {})) // tried again when opened
    }, PREPARE_PAGES_MS)
    return () => clearTimeout(timer)
  }, [])

  if (isAuthPage) {
    return (
      <ErrorBoundary resetKey={location.key}>
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    )
  }

  return (
    <div className="h-dvh flex flex-col bg-white">
      {/* Fixed sidebar. Phones have a top bar and a bottom bar instead. */}
      <Sidebar />

      {/* Main content, beside the sidebar or above the bottom bar */}
      {/* relative: makes main the containing block for absolute children
          (e.g. sr-only inputs), so they can't stretch the window and add a
          second scrollbar. Only main scrolls. */}
      <main ref={mainRef} className="relative flex-1 min-h-0 md:ml-[72px] lg:ml-56 overflow-y-auto overflow-x-hidden min-w-0">
        <MobileTopBar />
        {/* A crash in one page keeps the sidebar working */}
        <ErrorBoundary resetKey={location.key}>
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/recipes/:id" element={<RecipeDetail />} />
              <Route path="/recommendations" element={<Recommendations />} />
              <Route path="/grocery" element={<Grocery />} />
              <Route path="/post" element={<PostRecipe />} />
              <Route path="/post/:postId/edit" element={<EditRecipe />} />
              <Route path="/community" element={<Community />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/users/:id" element={<PublicProfile />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
      <MobileTabBar onTop={() => mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} />
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout />
        <WakingUp />
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
