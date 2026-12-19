import { useEffect, useState, useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useAutomationStore } from '../../stores/automationStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { useStripStore } from '../../stores/stripStore.js'
import { useStudioStore } from '../../stores/studioStore.js'
import { useUIStore } from '../../stores/uiStore.js'
import { rgbToHex } from '../../lib/colors.js'
import { STRIP_PATTERNS } from '../../lib/stripPatterns.js'
import { ScheduleEditorModal } from '../../components/ScheduleEditorModal/ScheduleEditorModal.jsx'
import { RoutineEditorModal } from '../../components/RoutineEditorModal/RoutineEditorModal.jsx'
import styles from './Automation.module.css'

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const WEATHER_LABELS = {
  thunderstorm: 'Thunderstorm',
  rain: 'Rain',
  drizzle: 'Drizzle',
  snow: 'Snow',
  atmosphere: 'Mist / Fog',
  clear_day: 'Clear Day',
  clear_night: 'Clear Night',
  clouds: 'Cloudy',
  extreme: 'Extreme Alert',
  any: 'Any Condition',
}

function formatDaysLabel(days) {
  if (!Array.isArray(days) || days.length === 0 || days.length === 7) return null
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  if (sorted.join(',') === '1,2,3,4,5') return 'Weekdays'
  if (sorted.join(',') === '0,6') return 'Weekends'
  return sorted.map(d => DAY_SHORT[d] ?? '').filter(Boolean).join(', ')
}

function formatOffset(offset) {
  const n = Number(offset) || 0
  if (n === 0) return ''
  return n > 0 ? ` +${n}m` : ` ${n}m`
}

export function Automation() {
  const {
    schedules, routines, sunTimes, loading, error,
    fetchAutomation, addSchedule, updateSchedule, removeSchedule, triggerSchedule,
    addRoutine, updateRoutine, removeRoutine, executeRoutine,
  } = useAutomationStore()

  const devices       = useDeviceStore(s => s.devices)
  const fetchDevices  = useDeviceStore(s => s.fetchDevices)
  const groups        = useGroupStore(s => s.groups)
  const fetchGroups   = useGroupStore(s => s.fetchGroups)
  const strips        = useStripStore(s => s.strips)
  const fetchStrips   = useStripStore(s => s.fetchStrips)
  const animations    = useStudioStore(s => s.animations)
  const effects       = useStudioStore(s => s.effects)
  const fetchStudio   = useStudioStore(s => s.fetchStudioData)
  const addToast      = useUIStore(s => s.addToast)

  const [activeTab, setActiveTab]                   = useState('schedules')
  const [editingSchedule, setEditingSchedule]       = useState(null)
  const [isCreatingSchedule, setIsCreatingSchedule] = useState(false)
  const [editingRoutine, setEditingRoutine]         = useState(null)
  const [isCreatingRoutine, setIsCreatingRoutine]   = useState(false)

  useEffect(() => {
    fetchAutomation()
    fetchDevices()
    fetchGroups()
    fetchStrips()
    fetchStudio()
  }, [fetchAutomation, fetchDevices, fetchGroups, fetchStrips, fetchStudio])

  const resolvers = useMemo(() => ({
    targetName: (type, id) => {
      if (type === 'device') {
        const d = devices.find(x => x.id === id)
        return d ? `Device: ${d.name}` : `Device (${String(id).slice(0, 8)})`
      }
      if (type === 'group') {
        const g = groups.find(x => x.id === id)
        return g ? `Group: ${g.name}` : `Group (${String(id).slice(0, 8)})`
      }
      if (type === 'strip') {
        const s = strips.find(x => x.id === id)
        return s ? `Strip: ${s.name}` : `Strip (${String(id).slice(0, 8)})`
      }
      if (type === 'timeline') {
        const a = animations.find(x => x.id === id)
        return a ? `Timeline: ${a.name}` : `Timeline (${String(id).slice(0, 8)})`
      }
      if (type === 'routine') {
        const r = routines.find(x => x.id === id)
        return r ? `Routine: ${r.name}` : `Routine (${String(id).slice(0, 8)})`
      }
      return `${type} (${String(id).slice(0, 8)})`
    },
    actionSummary: (targetType, payload = {}) => {
      if (targetType === 'strip') {
        if (payload?.action === 'stop') return { text: 'Stop Strip' }
        const patLabel = STRIP_PATTERNS.find(p => p.id === payload?.pattern)?.label || payload?.pattern || 'Play'
        const col = Array.isArray(payload?.params?.color1) ? rgbToHex(...payload.params.color1) : null
        return { text: `Play ${patLabel}`, color: col }
      }
      if (targetType === 'timeline') {
        if (payload?.action === 'stop') return { text: 'Stop Timeline' }
        const loopSuffix = payload?.loop ? ' (Loop)' : ''
        return { text: `Play Timeline${loopSuffix}` }
      }
      if (targetType === 'routine') {
        return { text: 'Run Routine' }
      }
      if (payload?.ps && Number(payload.ps) > 0) {
        return { text: `WLED Preset #${payload.ps}` }
      }
      const seg0 = payload?.seg?.[0]
      const briPct = Math.round(((payload?.bri ?? 255) / 255) * 100)
      if (seg0 && typeof seg0.fx === 'number' && seg0.fx > 0) {
        const fxLabel = seg0.fxName || effects.find(e => e.id === seg0.fx)?.name || `Effect #${seg0.fx}`
        const col = Array.isArray(seg0.col?.[0]) ? rgbToHex(...seg0.col[0]) : null
        return { text: `${fxLabel} (${briPct}%)`, color: col }
      }
      if (seg0 && Array.isArray(seg0.col?.[0])) {
        const col = rgbToHex(...seg0.col[0])
        return { text: `Solid ${col} (${briPct}%)`, color: col }
      }
      if (payload?.on === false) return { text: 'Power OFF' }
      return { text: `Power ON (${briPct}%)` }
    },
  }), [devices, groups, strips, animations, routines, effects])

  const handleTriggerSchedule = useCallback(async (sch) => {
    try {
      await triggerSchedule(sch.id)
      addToast({ message: `Triggered "${sch.name}"`, type: 'success' })
    } catch {
      addToast({ message: 'Failed to trigger schedule', type: 'error' })
    }
  }, [triggerSchedule, addToast])

  const handleExecuteRoutine = useCallback(async (rt) => {
    try {
      await executeRoutine(rt.id)
      addToast({ message: `Executing routine "${rt.name}"...`, type: 'info' })
    } catch {
      addToast({ message: 'Failed to execute routine', type: 'error' })
    }
  }, [executeRoutine, addToast])

  if (loading) return <AutomationSkeleton />
  if (error)   return <AutomationError message={error} onRetry={fetchAutomation} />

  return (
    <main className={styles.page} id="main-content">
      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <h1 className={styles.title}>Automation</h1>
          <p className={styles.subtitle}>
            Time-based schedules, astronomical sunrise/sunset triggers, weather rules, and multi-step lighting routines.
          </p>
        </div>

        {sunTimes && (
          <Link
            to="/settings"
            className={styles.sunBadge}
            title="Astronomical solar times based on your region. Click to configure location in Settings."
          >
            <span className={styles.sunItem}>Sunrise: <strong>{sunTimes.sunrise}</strong></span>
            <span className={styles.sunDivider}>•</span>
            <span className={styles.sunItem}>Sunset: <strong>{sunTimes.sunset}</strong></span>
            <span className={styles.sunDivider}>•</span>
            <span className={styles.sunBadgeHint}>Update in Settings</span>
          </Link>
        )}
      </header>

      {/* Tabs & Primary Action */}
      <div className={styles.tabToolbar}>
        <div className={styles.tabs} role="tablist">
          <button
            className={[styles.tabBtn, activeTab === 'schedules' && styles.tabActive].filter(Boolean).join(' ')}
            onClick={() => setActiveTab('schedules')}
            role="tab"
            aria-selected={activeTab === 'schedules'}
          >
            Schedules ({schedules.length})
          </button>
          <button
            className={[styles.tabBtn, activeTab === 'routines' && styles.tabActive].filter(Boolean).join(' ')}
            onClick={() => setActiveTab('routines')}
            role="tab"
            aria-selected={activeTab === 'routines'}
          >
            Routines ({routines.length})
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <Link
            to="/guides?topic=automations-routines"
            style={{
              padding: '0.4rem 0.8rem',
              borderRadius: 'var(--radius-s)',
              border: '1px solid var(--border-default)',
              color: 'var(--text-secondary)',
              textDecoration: 'none',
              fontSize: '0.8rem',
              fontWeight: 500,
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--surface-raised)',
              transition: 'all 120ms ease',
            }}
            title="Read how schedules, suncalc triggers, and routines work"
          >
            Automation Guide
          </Link>
          {activeTab === 'schedules' ? (
            <button className={styles.primaryBtn} onClick={() => setIsCreatingSchedule(true)}>
              + Create Schedule
            </button>
          ) : (
            <button className={styles.primaryBtn} onClick={() => setIsCreatingRoutine(true)}>
              + Create Routine
            </button>
          )}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'schedules' ? (
        <SchedulesTab
          schedules={schedules}
          resolvers={resolvers}
          onEdit={s => setEditingSchedule(s)}
          onDelete={async (id, name) => {
            try {
              await removeSchedule(id)
              addToast({ message: `Schedule "${name}" removed`, type: 'success' })
            } catch (err) {
              addToast({ message: err?.message || 'Failed to remove schedule', type: 'error' })
            }
          }}
          onToggle={async (s, enabled) => {
            try {
              await updateSchedule(s.id, { enabled })
            } catch (err) {
              addToast({ message: err?.message || 'Failed to update schedule', type: 'error' })
            }
          }}
          onTrigger={handleTriggerSchedule}
          onCreate={() => setIsCreatingSchedule(true)}
        />
      ) : (
        <RoutinesTab
          routines={routines}
          resolvers={resolvers}
          onEdit={r => setEditingRoutine(r)}
          onDelete={async (id, name) => {
            try {
              await removeRoutine(id)
              addToast({ message: `Routine "${name}" removed`, type: 'success' })
            } catch (err) {
              addToast({ message: err?.message || 'Failed to remove routine', type: 'error' })
            }
          }}
          onToggle={async (r, enabled) => {
            try {
              await updateRoutine(r.id, { enabled })
            } catch (err) {
              addToast({ message: err?.message || 'Failed to update routine', type: 'error' })
            }
          }}
          onExecute={handleExecuteRoutine}
          onCreate={() => setIsCreatingRoutine(true)}
        />
      )}

      {/* Modals */}
      {(isCreatingSchedule || editingSchedule) && (
        <ScheduleEditorModal
          schedule={editingSchedule}
          onClose={() => { setIsCreatingSchedule(false); setEditingSchedule(null) }}
          onSave={async (data) => {
            if (editingSchedule) {
              await updateSchedule(editingSchedule.id, data)
              addToast({ message: `Schedule "${data.name}" updated`, type: 'success' })
            } else {
              await addSchedule(data)
              addToast({ message: `Schedule "${data.name}" created`, type: 'success' })
            }
          }}
        />
      )}

      {(isCreatingRoutine || editingRoutine) && (
        <RoutineEditorModal
          routine={editingRoutine}
          onClose={() => { setIsCreatingRoutine(false); setEditingRoutine(null) }}
          onSave={async (data) => {
            if (editingRoutine) {
              await updateRoutine(editingRoutine.id, data)
              addToast({ message: `Routine "${data.name}" updated`, type: 'success' })
            } else {
              await addRoutine(data)
              addToast({ message: `Routine "${data.name}" created`, type: 'success' })
            }
          }}
        />
      )}
    </main>
  )
}

// ─── Schedules Tab ────────────────────────────────────────────────────────────

function TriggerBadgeContent({ sch }) {
  if (sch.trigger_type === 'time') {
    return (
      <>
        <ClockIcon />
        <span>{sch.trigger_value}</span>
      </>
    )
  }
  if (sch.trigger_type === 'sunrise') {
    return (
      <>
        <SunriseIcon />
        <span>Sunrise{formatOffset(sch.offset_minutes)}</span>
      </>
    )
  }
  if (sch.trigger_type === 'sunset') {
    return (
      <>
        <SunsetIcon />
        <span>Sunset{formatOffset(sch.offset_minutes)}</span>
      </>
    )
  }
  if (sch.trigger_type === 'weather') {
    return (
      <>
        <WeatherIcon />
        <span>Weather: {WEATHER_LABELS[sch.trigger_value] ?? sch.trigger_value}</span>
      </>
    )
  }
  return <span>{sch.trigger_type}</span>
}

function SchedulesTab({ schedules, resolvers, onEdit, onDelete, onToggle, onTrigger, onCreate }) {
  if (schedules.length === 0) {
    return (
      <div className={styles.emptyState}>
        <p className={styles.emptyTitle}>No Schedules Configured</p>
        <p className={styles.emptyBody}>
          Schedules trigger power, colors, effects, presets, virtual strips, or timelines automatically by clock, sun, or weather.
        </p>
        <button className={styles.primaryBtn} onClick={onCreate}>Create Your First Schedule</button>
      </div>
    )
  }

  return (
    <section className={styles.list} aria-label="Schedules list">
      {schedules.map(sch => {
        const action = resolvers.actionSummary(sch.target_type, sch.payload)
        const daysText = formatDaysLabel(sch.days_of_week)
        return (
          <div key={sch.id} className={[styles.itemCard, !sch.enabled && styles.itemDisabled].filter(Boolean).join(' ')}>
            <div className={styles.itemHeader}>
              <div className={styles.itemIdentity}>
                <span className={styles.itemName}>{sch.name}</span>
                <span className={[styles.triggerBadge, styles[sch.trigger_type]].filter(Boolean).join(' ')}>
                  <TriggerBadgeContent sch={sch} />
                </span>
              </div>
              <div className={styles.itemActions}>
                <button className={styles.triggerBtn} onClick={() => onTrigger(sch)}>
                  Run Now
                </button>
                <button className={styles.editBtn} onClick={() => onEdit(sch)}>Edit</button>
                <button className={styles.deleteBtn} onClick={() => onDelete(sch.id, sch.name)}>Delete</button>
                <label className={styles.switch}>
                  <input
                    type="checkbox"
                    checked={sch.enabled}
                    onChange={e => onToggle(sch, e.target.checked)}
                  />
                  <span className={styles.slider} />
                </label>
              </div>
            </div>

            <div className={styles.itemMeta}>
              <span className={styles.metaChip}>{resolvers.targetName(sch.target_type, sch.target_id)}</span>
              <span className={styles.metaChip}>
                {action.color && (
                  <span className={styles.inlineSwatch} style={{ backgroundColor: action.color }} />
                )}
                {action.text}
              </span>
              {daysText && <span className={styles.metaChip}>{daysText}</span>}
              {sch.last_run_at && (
                <span className={styles.lastRun}>Last run: {sch.last_run_at}</span>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}

// ─── Routines Tab ─────────────────────────────────────────────────────────────

function RoutinesTab({ routines, resolvers, onEdit, onDelete, onToggle, onExecute, onCreate }) {
  if (routines.length === 0) {
    return (
      <div className={styles.emptyState}>
        <p className={styles.emptyTitle}>No Routines Configured</p>
        <p className={styles.emptyBody}>
          Routines let you execute multi-step lighting timelines with delays between actions.
        </p>
        <button className={styles.primaryBtn} onClick={onCreate}>Create Your First Routine</button>
      </div>
    )
  }

  return (
    <section className={styles.list} aria-label="Routines list">
      {routines.map(rt => (
        <div key={rt.id} className={[styles.itemCard, !rt.enabled && styles.itemDisabled].filter(Boolean).join(' ')}>
          <div className={styles.itemHeader}>
            <div className={styles.itemIdentity}>
              <span className={styles.itemName}>{rt.name}</span>
              <span className={styles.stepBadge}>{(rt.steps || []).length} Steps</span>
            </div>
            <div className={styles.itemActions}>
              <button className={styles.triggerBtn} onClick={() => onExecute(rt)}>
                Execute Timeline
              </button>
              <button className={styles.editBtn} onClick={() => onEdit(rt)}>Edit</button>
              <button className={styles.deleteBtn} onClick={() => onDelete(rt.id, rt.name)}>Delete</button>
              <label className={styles.switch}>
                <input
                  type="checkbox"
                  checked={rt.enabled}
                  onChange={e => onToggle(rt, e.target.checked)}
                />
                <span className={styles.slider} />
              </label>
            </div>
          </div>

          {rt.description && <p className={styles.itemDesc}>{rt.description}</p>}

          <div className={styles.timelinePreview}>
            {rt.steps.map((st, i) => {
              const summary = resolvers.actionSummary(st.target_type, st.payload)
              return (
                <div key={i} className={styles.previewStep}>
                  <span className={styles.stepNum}>{i + 1}</span>
                  <span>
                    {summary.color && (
                      <span className={styles.inlineSwatch} style={{ backgroundColor: summary.color }} />
                    )}
                    {resolvers.targetName(st.target_type, st.target_id)}: {summary.text}
                  </span>
                  {st.delay_ms > 0 && <span className={styles.delayTag}>+{st.delay_ms / 1000}s</span>}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </section>
  )
}

function ClockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  )
}

function SunriseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 18a5 5 0 0 0-10 0" />
      <line x1="12" y1="2" x2="12" y2="9" />
      <polyline points="8 6 12 2 16 6" />
      <line x1="2" y1="18" x2="22" y2="18" />
    </svg>
  )
}

function SunsetIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 18a5 5 0 0 0-10 0" />
      <line x1="12" y1="9" x2="12" y2="2" />
      <polyline points="16 6 12 10 8 6" />
      <line x1="2" y1="18" x2="22" y2="18" />
    </svg>
  )
}

function WeatherIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </svg>
  )
}

function AutomationSkeleton() {
  return (
    <main className={styles.page} id="main-content" aria-busy="true">
      <header className={styles.header}>
        <div className={styles.skeletonTitle} />
      </header>
      <div className={styles.list}>
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className={styles.skeletonCard} />
        ))}
      </div>
    </main>
  )
}

function AutomationError({ message, onRetry }) {
  return (
    <main className={styles.page} id="main-content">
      <div className={styles.emptyState}>
        <p className={styles.emptyTitle}>Error loading automation</p>
        <p className={styles.emptyBody}>{message}</p>
        <button className={styles.primaryBtn} onClick={onRetry}>Try Again</button>
      </div>
    </main>
  )
}
