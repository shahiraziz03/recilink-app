import { Component } from 'react'
import PageMessage from './PageMessage'

// The browser could not get the file of a page (offline, or the app was updated)
const PAGE_NOT_LOADED = /dynamically imported module|importing a module script/i

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

/**
 * Shows a message when a page crashes, instead of a white screen.
 * A new resetKey (the user went to another page) clears the message.
 * React only supports this in a class component.
 */
export default class ErrorBoundary extends Component {
  state = { crashed: false, notLoaded: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError(error) {
    return { crashed: true, notLoaded: PAGE_NOT_LOADED.test(String(error?.message)) }
  }

  static getDerivedStateFromProps(props, state) {
    return props.resetKey === state.resetKey ? null : { crashed: false, resetKey: props.resetKey }
  }

  render() {
    const { crashed, notLoaded } = this.state
    if (!crashed) return this.props.children
    return (
      <PageMessage
        title="Something went wrong"
        text={notLoaded
          ? "This page couldn't be loaded. Check your connection and try again."
          : "This page couldn't be shown. Try again, or go back to Discover."}
      >
        <button
          type="button"
          // React remembers a file that failed, so that needs a fresh start
          onClick={() => (notLoaded ? window.location.reload() : this.setState({ crashed: false }))}
          className={`btn-primary w-auto px-6 ${FOCUS_RING}`}
        >
          Try again
        </button>
        {/* A normal link: loads the app again from the start */}
        <a href="/" className={`btn-outline w-auto px-6 ${FOCUS_RING}`}>Go to Discover</a>
      </PageMessage>
    )
  }
}
