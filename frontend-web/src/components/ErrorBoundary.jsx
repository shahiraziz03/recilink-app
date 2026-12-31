import { Component } from 'react'
import PageMessage from './PageMessage'

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B35] focus-visible:ring-offset-2'

/**
 * Shows a message when a page crashes, instead of a white screen.
 * A new resetKey (the user went to another page) clears the message.
 * React only supports this in a class component.
 */
export default class ErrorBoundary extends Component {
  state = { crashed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError() {
    return { crashed: true }
  }

  static getDerivedStateFromProps(props, state) {
    return props.resetKey === state.resetKey ? null : { crashed: false, resetKey: props.resetKey }
  }

  render() {
    if (!this.state.crashed) return this.props.children
    return (
      <PageMessage title="Something went wrong" text="This page couldn't be shown. Try again, or go back to Discover.">
        <button
          type="button"
          onClick={() => this.setState({ crashed: false })}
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
