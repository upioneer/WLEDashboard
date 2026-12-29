import { lazy, Suspense, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useStudioStore } from '../../stores/studioStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { PixelStripCanvas } from '../../components/PixelStripCanvas/PixelStripCanvas.jsx'
import { PresetBrowser } from './PresetBrowser.jsx'
import styles from './StudioView.module.css'

const TimelineEditor = lazy(() => import('./TimelineEditor.jsx').then(m => ({ default: m.TimelineEditor })))
const PaletteDesigner = lazy(() => import('./PaletteDesigner.jsx').then(m => ({ default: m.PaletteDesigner })))
const AudioVisualizer = lazy(() => import('../../components/AudioVisualizer/AudioVisualizer.jsx').then(m => ({ default: m.AudioVisualizer })))
const MatrixEditor = lazy(() => import('./MatrixEditor.jsx').then(m => ({ default: m.MatrixEditor })))
const ObjectDesigner = lazy(() => import('./ObjectDesigner.jsx').then(m => ({ default: m.ObjectDesigner })))
const StripPerformer = lazy(() => import('./StripPerformer.jsx').then(m => ({ default: m.StripPerformer })))

export default function StudioView() {
  const activeTab        = useStudioStore(s => s.activeTab)
  const setActiveTab     = useStudioStore(s => s.setActiveTab)
  const fetchStudioData  = useStudioStore(s => s.fetchStudioData)
  const loading          = useStudioStore(s => s.loading)
  const error            = useStudioStore(s => s.error)

  useEffect(() => {
    fetchStudioData()
  }, [fetchStudioData])

  // Studio reads both target stores but never loaded them: a refresh or
  // deep link straight into /studio left every target picker empty with no
  // path to groups. Refetch-on-empty also self heals a failed first load.
  useEffect(() => {
    if (useDeviceStore.getState().devices.length === 0) {
      useDeviceStore.getState().fetchDevices()
    }
    if (useGroupStore.getState().groups.length === 0) {
      useGroupStore.getState().fetchGroups()
    }
  }, [])

  // Studio is non-destructive: leaving with unkept previews restores them
  useEffect(() => {
    return () => {
      useStudioStore.getState().restoreSandbox()
    }
  }, [])

  if (loading) return <StudioSkeleton />
  if (error) return <StudioError message={error} onRetry={fetchStudioData} />

  return (
    <main className={styles.page} id="main-content">
      {/* Header Title */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <h1 className={styles.title}>Effect Studio</h1>
          <p className={styles.subtitle}>
            Browse WLED presets, build multi-track keyframe timelines, stream audio DDP visualizers, design 2D matrix artwork, and build 3D objects.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Link
            to="/guides?topic=studio-timelines-matrix"
            className={styles.guideLink}
            title="Read the Effect Studio, Matrix & 3D Objects Guide"
          >
            Studio Guide
          </Link>
        </div>
      </header>

      {/* Live LED Strip Pixel Simulator - Pinned / Sticky when scrolling */}
      <div className={styles.stickySimulator}>
        <PixelStripCanvas />
      </div>

      {/* Navigation Tabs */}
      <div className={styles.tabBar}>
        <button
          className={[styles.tabBtn, activeTab === 'presets' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('presets')}
        >
          Preset Browser
        </button>
        <button
          className={[styles.tabBtn, activeTab === 'timeline' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('timeline')}
        >
          Timeline Animator
        </button>
        <button
          className={[styles.tabBtn, activeTab === 'palette' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('palette')}
        >
          Palette Creator
        </button>
        <button
          className={[styles.tabBtn, activeTab === 'audio' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('audio')}
        >
          Audio Visualizer
        </button>
        <button
          className={[styles.tabBtn, activeTab === 'matrix' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('matrix')}
        >
          2D Matrix Canvas
        </button>
        <button
          className={[styles.tabBtn, activeTab === 'objects' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('objects')}
        >
          3D Objects
        </button>
        <button
          className={[styles.tabBtn, activeTab === 'strips' && styles.tabBtnActive].filter(Boolean).join(' ')}
          onClick={() => setActiveTab('strips')}
        >
          Virtual Strips
        </button>
      </div>

      {/* Active Tab Panel */}
      <div className={styles.tabContent}>
        <Suspense fallback={<div className={styles.skeletonCanvas} aria-busy="true" />}>
          {activeTab === 'presets' && <PresetBrowser />}
          {activeTab === 'timeline' && <TimelineEditor />}
          {activeTab === 'palette' && <PaletteDesigner />}
          {activeTab === 'audio' && <AudioVisualizer />}
          {activeTab === 'matrix' && <MatrixEditor />}
          {activeTab === 'objects' && <ObjectDesigner />}
          {activeTab === 'strips' && <StripPerformer />}
        </Suspense>
      </div>
    </main>
  )
}

function StudioSkeleton() {
  return (
    <main className={styles.page} aria-busy="true">
      <div className={styles.skeletonHeader} />
      <div className={styles.skeletonCanvas} />
    </main>
  )
}

function StudioError({ message, onRetry }) {
  return (
    <main className={styles.page}>
      <div className={styles.errorBox}>
        <p>Error loading Studio: {message}</p>
        <button className={styles.tabBtnActive} onClick={onRetry}>Retry</button>
      </div>
    </main>
  )
}
