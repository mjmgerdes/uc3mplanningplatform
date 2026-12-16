import { Component, useEffect, type ReactNode } from 'react'
import { CataloguePage } from './CataloguePage.tsx'
import { CourseDrawer } from './CourseDrawer.tsx'
import { BuilderPage } from './BuilderPage.tsx'
import { ComparePage } from './ComparePage.tsx'
import { TransferPage } from './TransferPage.tsx'
import { GraduationPage } from './GraduationPage.tsx'
import { DataPage } from './DataPage.tsx'
import { AccountMenu, SyncBanner } from './Account.tsx'
import { PAGES, usePlanner, type Page } from './context.tsx'

const VIEWS: Record<Page, () => ReactNode> = {
  catalogue: CataloguePage,
  builder: BuilderPage,
  compare: ComparePage,
  transfer: TransferPage,
  graduation: GraduationPage,
  data: DataPage,
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  override render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="page">
        <h1>This page could not be shown</h1>
        <p>{this.state.error.message}</p>
        <p>Your saved data is unchanged. Open Data Management to export a backup, or reload.</p>
        <button onClick={() => window.location.reload()}>Reload</button>
      </div>
    )
  }
}

export function App() {
  const { page, store, undoLabel, redoLabel, problem, openCourse, active } = usePlanner()
  const View = VIEWS[page]
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      // Leave the browser's own text undo alone while typing.
      if (el.matches('input:not([type=checkbox]):not([type=range]), textarea, select')) return
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
      e.preventDefault()
      if (e.shiftKey) store.redo()
      else store.undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store])
  return (
    <>
      <header className="topbar">
        <span className="brand">Madrid Planner <small>Spring 2027</small></span>
        <nav aria-label="Main">
          {PAGES.map(([id, label]) => (
            <a key={id} href={`#/${id}`} aria-current={page === id ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <div className="history">
          {active && <span className="active-name" title="Active schedule">{active.name}</span>}
          <button onClick={store.undo} disabled={!undoLabel} title={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'}>Undo</button>
          <button onClick={store.redo} disabled={!redoLabel} title={redoLabel ? `Redo: ${redoLabel}` : 'Nothing to redo'}>Redo</button>
          <AccountMenu />
        </div>
      </header>
      {problem && (
        <div className="banner" role="alert">
          {problem} <button onClick={store.dismissProblem}>Dismiss</button>
        </div>
      )}
      <SyncBanner />
      <main>
        <ErrorBoundary key={page}>
          <View />
        </ErrorBoundary>
      </main>
      {openCourse && <CourseDrawer key={openCourse} code={openCourse} />}
    </>
  )
}
