import { useRef } from 'react'
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import Sidebar from './components/Sidebar'
import ErrorBoundary from './components/ErrorBoundary'
import Home from './pages/Home'
import Login from './pages/Login'
import Register from './pages/Register'
import RecipeDetail from './pages/RecipeDetail'
import Recommendations from './pages/Recommendations'
import Grocery from './pages/Grocery'
import PostRecipe from './pages/PostRecipe'
import Community from './pages/Community'
import Profile from './pages/Profile'
import Dashboard from './pages/Dashboard'
import PublicProfile from './pages/PublicProfile'
import Settings from './pages/Settings'
import NotFound from './pages/NotFound'
import useMainScrollMemory from './hooks/useMainScrollMemory'

const AUTH_ROUTES = ['/login', '/register']

function Layout() {
  const location = useLocation()
  const isAuthPage = AUTH_ROUTES.includes(location.pathname)

  // <main> is the only scroll container: top on new pages, restore on Back
  const mainRef = useRef(null)
  useMainScrollMemory(mainRef)

  if (isAuthPage) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
      </Routes>
    )
  }

  return (
    <div className="flex min-h-screen bg-white">
      {/* Fixed sidebar */}
      <Sidebar />

      {/* Main content — offset by sidebar width */}
      {/* relative: makes main the containing block for absolute children
          (e.g. sr-only inputs), so they can't stretch the window and add a
          second scrollbar. Only main scrolls. */}
      <main ref={mainRef} className="relative flex-1 ml-[72px] lg:ml-56 h-screen overflow-y-auto overflow-x-hidden min-w-0">
        {/* A crash in one page keeps the sidebar working */}
        <ErrorBoundary resetKey={location.key}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/recipes/:id" element={<RecipeDetail />} />
            <Route path="/recommendations" element={<Recommendations />} />
            <Route path="/grocery" element={<Grocery />} />
            <Route path="/post" element={<PostRecipe />} />
            <Route path="/community" element={<Community />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/users/:id" element={<PublicProfile />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout />
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
