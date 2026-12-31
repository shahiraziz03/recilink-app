import { Link } from 'react-router-dom'
import PageMessage from '../components/PageMessage'

export default function NotFound() {
  return (
    <PageMessage title="Page not found" text="The link may be wrong, or the page was removed.">
      <Link
        to="/"
        className="btn-primary w-auto px-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2"
      >
        Go to Discover
      </Link>
    </PageMessage>
  )
}
