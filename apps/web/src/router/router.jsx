import { lazy, Suspense } from 'react'
import { createBrowserRouter, useRouteError } from 'react-router-dom'
import { AppLayout } from '../layouts/AppLayout.jsx'
import { Dashboard } from '../views/Dashboard/Dashboard.jsx'

const SpatialView = lazy(() => import('../views/SpatialView/SpatialView.jsx').then(m => ({ default: m.SpatialView })))
const Groups = lazy(() => import('../views/Groups/Groups.jsx').then(m => ({ default: m.Groups })))
const Automation = lazy(() => import('../views/Automation/Automation.jsx').then(m => ({ default: m.Automation })))
const StudioView = lazy(() => import('../views/Studio/StudioView.jsx'))
const VirtualStripsView = lazy(() => import('../views/VirtualStrips/VirtualStripsView.jsx').then(m => ({ default: m.VirtualStripsView })))
const AdvancedView = lazy(() => import('../views/Advanced/AdvancedView.jsx').then(m => ({ default: m.AdvancedView })))
const Guides = lazy(() => import('../views/Guides/Guides.jsx').then(m => ({ default: m.Guides })))
const Settings = lazy(() => import('../views/Settings/Settings.jsx').then(m => ({ default: m.Settings })))
const DeviceManager = lazy(() => import('../views/DeviceManager/DeviceManager.jsx').then(m => ({ default: m.DeviceManager })))

function RouteSuspense({ children }) {
  return (
    <Suspense
      fallback={
        <div
          style={{
            padding: '2rem 2.5rem',
            color: 'var(--text-secondary)',
            font: 'var(--type-small)',
          }}
          aria-busy="true"
        >
          Loading view...
        </div>
      }
    >
      {children}
    </Suspense>
  )
}

function RouteErrorBoundary() {
  const error = useRouteError();
  return (
    <div style={{ padding: '2rem 3rem', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <h2 style={{ color: '#ef4444', marginBottom: '1rem', font: 'var(--type-h2)' }}>Oops! Something went wrong.</h2>
      <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem' }}>The application encountered an unexpected error in this view.</p>
      <pre style={{ background: '#1a1d29', padding: '1rem', borderRadius: '8px', maxWidth: '800px', overflowX: 'auto', color: '#f87171', border: '1px solid #2d3348', fontSize: '0.85rem' }}>
        {error?.message || error?.statusText || 'Unknown error'}
      </pre>
      <button 
        onClick={() => window.location.reload()}
        style={{ marginTop: '2rem', padding: '0.75rem 1.5rem', background: 'var(--accent-primary)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 500 }}
      >
        Reload Page
      </button>
    </div>
  )
}

const childRoutes = [
  { index: true,           element: <Dashboard /> },
  { path: 'spatial',       element: <RouteSuspense><SpatialView /></RouteSuspense> },
  { path: 'groups',        element: <RouteSuspense><Groups /></RouteSuspense> },
  { path: 'automation',    element: <RouteSuspense><Automation /></RouteSuspense> },
  { path: 'studio',        element: <RouteSuspense><StudioView /></RouteSuspense> },
  { path: 'strips',        element: <RouteSuspense><VirtualStripsView /></RouteSuspense> },
  { path: 'advanced',      element: <RouteSuspense><AdvancedView /></RouteSuspense> },
  { path: 'guides',        element: <RouteSuspense><Guides /></RouteSuspense> },
  { path: 'settings',      element: <RouteSuspense><Settings /></RouteSuspense> },
  { path: 'devices',       element: <RouteSuspense><DeviceManager /></RouteSuspense> },
].map(route => ({ ...route, errorElement: <RouteErrorBoundary /> }))

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    errorElement: <RouteErrorBoundary />,
    children: childRoutes,
  },
])
