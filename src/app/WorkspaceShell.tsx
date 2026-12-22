import { Outlet } from 'react-router'

import { GlobalActivityIndicator } from '../components/feedback/GlobalActivityIndicator'

/** The shell of the drawing page: no app sidebar, the whole window is the drawing. The way out is
 *  the back button and the breadcrumbs in the page's own top bar. */
export function WorkspaceShell() {
  return (
    <div className="workspace-shell">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <GlobalActivityIndicator />
      <main id="main" className="workspace-shell__main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  )
}
