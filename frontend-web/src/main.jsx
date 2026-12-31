import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {/* Last safety net: login, sidebar or anything outside a page */}
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
