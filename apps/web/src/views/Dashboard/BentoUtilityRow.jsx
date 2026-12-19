import { Link } from 'react-router-dom'
import { useStudioStore } from '../../stores/studioStore.js'
import { useAutomationStore } from '../../stores/automationStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { useUIStore } from '../../stores/uiStore.js'
import { wledBriToPct } from '../../lib/colors.js'
import { Toggle } from '../../components/Toggle/Toggle.jsx'
import styles from './Dashboard.module.css'

function collectGroupDeviceIds(groups, groupId, visited = new Set(), out = new Set()) {
  if (visited.has(groupId)) return out
  visited.add(groupId)
  const g = groups.find((x) => x.id === groupId)
  if (!g) return out
  for (const id of g.device_ids || []) out.add(id)
  for (const childId of g.child_group_ids || []) {
    collectGroupDeviceIds(groups, childId, visited, out)
  }
  return out
}

export function BentoUtilityRow({ devices, outdatedCount, onCount }) {
  const animations = useStudioStore((s) => s.animations)
  const timelineStatus = useStudioStore((s) => s.timelineStatus)
  const playTimeline = useStudioStore((s) => s.playTimeline)
  const stopTimeline = useStudioStore((s) => s.stopTimeline)

  const schedules = useAutomationStore((s) => s.schedules)
  const triggerSchedule = useAutomationStore((s) => s.triggerSchedule)

  const groups = useGroupStore((s) => s.groups)
  const sendGroupCommand = useGroupStore((s) => s.sendGroupCommand)
  const addToast = useUIStore((s) => s.addToast)

  const activeDevices = devices.filter((d) => d.is_online === 1 && (d.liveState?.on ?? false))
  const activeLeds = activeDevices.reduce((sum, d) => sum + (Number(d.led_count) || 0), 0)
  const estAmps = activeDevices.reduce((sum, d) => {
    const leds = Number(d.led_count) || 0
    const briPct = wledBriToPct(d.liveState?.bri ?? 0)
    return sum + leds * 0.014 * (briPct / 100)
  }, 0)

  const activeRuns = Array.isArray(timelineStatus?.runs) ? timelineStatus.runs : []
  const topTimelines = animations.slice(0, 2)
  const topSchedules = schedules.slice(0, topTimelines.length > 0 ? 1 : 2)
  const visibleGroups = groups.slice(0, 2)

  return (
    <div className={styles.bentoUtilityRow}>
      {/* Fleet Telemetry */}
      <article className={[styles.bentoCard, styles.span4].join(' ')}>
        <div>
          <div className={styles.bentoKicker}>Fleet Telemetry</div>
          <div className={styles.telemetryHeader}>
            <div className={styles.statBig}>{onCount} / {devices.length}</div>
            <span className={styles.telemetryLedsBadge}>{activeLeds} Active LEDs</span>
          </div>
        </div>
        <div className={styles.miniList}>
          <div className={styles.miniRow}>
            <span>Estimated Bus Draw</span>
            <strong className={styles.monoStrong}>{estAmps.toFixed(2)} A</strong>
          </div>
          <div className={styles.miniRow}>
            <span>Firmware Health</span>
            <strong
              className={styles.monoStrong}
              style={{ color: outdatedCount > 0 ? 'var(--accent-amber)' : 'var(--accent-emerald)' }}
            >
              {outdatedCount > 0 ? `${outdatedCount} Outdated` : 'All Current'}
            </strong>
          </div>
        </div>
      </article>

      {/* Quick Orchestration */}
      <article className={[styles.bentoCard, styles.span4].join(' ')}>
        <div className={styles.bentoHead}>
          <div>
            <div className={styles.bentoKicker}>Timelines &amp; Automation</div>
            <h2 className={styles.bentoTitle}>Quick Orchestration</h2>
          </div>
          <Link to="/studio" className={styles.bentoLink}>Studio</Link>
        </div>
        <div className={styles.miniList}>
          {topTimelines.length === 0 && topSchedules.length === 0 ? (
            <div className={styles.miniRow}>
              <span className={styles.miniEmpty}>No saved timelines or schedules yet.</span>
              <Link to="/automation" className={styles.miniActionBtn}>Configure</Link>
            </div>
          ) : (
            <>
              {topTimelines.slice(0, 1).map((tl) => {
                const isRunning = activeRuns.some((r) => r.animation_id === tl.id || r.animationId === tl.id)
                return (
                  <div key={tl.id} className={styles.miniRow}>
                    <div className={styles.miniMeta}>
                      <div className={styles.miniName}>{tl.name}</div>
                      <div className={styles.miniSub}>Studio Timeline &bull; {tl.duration_ms ?? 0}ms</div>
                    </div>
                    <button
                      type="button"
                      className={styles.miniActionBtn}
                      onClick={async () => {
                        try {
                          if (isRunning) {
                            await stopTimeline({ animation_id: tl.id })
                            addToast({ message: `Stopped "${tl.name}"`, type: 'info' })
                          } else {
                            const defaultTarget = devices.find((d) => d.is_online === 1) || devices[0]
                            if (!defaultTarget) {
                              addToast({ message: 'Register a device before playing a timeline', type: 'error' })
                              return
                            }
                            await playTimeline(tl.id, {
                              target_type: 'device',
                              target_id: defaultTarget.id,
                              loop: false,
                            })
                            addToast({ message: `Playing Timeline: ${tl.name}`, type: 'success' })
                          }
                        } catch (err) {
                          addToast({ message: err.message || 'Timeline action failed', type: 'error' })
                        }
                      }}
                    >
                      {isRunning ? 'Stop' : 'Play'}
                    </button>
                  </div>
                )
              })}
              {topSchedules.slice(0, 1).map((sch) => (
                <div key={sch.id} className={styles.miniRow}>
                  <div className={styles.miniMeta}>
                    <div className={styles.miniName}>{sch.name}</div>
                    <div className={styles.miniSub}>{sch.trigger_type || 'Schedule'} &bull; {sch.trigger_value || 'Configured'}</div>
                  </div>
                  <button
                    type="button"
                    className={styles.miniActionBtn}
                    onClick={async () => {
                      try {
                        await triggerSchedule(sch.id)
                        addToast({ message: `Triggered "${sch.name}"`, type: 'success' })
                      } catch (err) {
                        addToast({ message: err.message || 'Failed to trigger schedule', type: 'error' })
                      }
                    }}
                  >
                    Run
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      </article>

      {/* Synchronized Zones (Groups) */}
      <article className={[styles.bentoCard, styles.span4].join(' ')}>
        <div className={styles.bentoHead}>
          <div>
            <div className={styles.bentoKicker}>Synchronized Zones</div>
            <h2 className={styles.bentoTitle}>Groups ({groups.length})</h2>
          </div>
          <Link to="/groups" className={styles.bentoLink}>Manage</Link>
        </div>
        <div className={styles.miniList}>
          {visibleGroups.length === 0 ? (
            <div className={styles.miniRow}>
              <span className={styles.miniEmpty}>No groups defined.</span>
              <Link to="/groups" className={styles.miniActionBtn}>Create</Link>
            </div>
          ) : (
            visibleGroups.map((g) => {
              const memberIdSet = collectGroupDeviceIds(groups, g.id)
              const members = devices.filter((d) => memberIdSet.has(d.id))
              const online = members.filter((d) => d.is_online === 1)
              const anyOn = online.some((d) => d.liveState?.on)
              return (
                <div key={g.id} className={styles.miniRow}>
                  <div className={styles.miniMeta}>
                    <div className={styles.miniName}>{g.name}</div>
                    <div className={styles.miniSub}>
                      {online.length}/{members.length} Online
                    </div>
                  </div>
                  <Toggle
                    id={`bento-group-${g.id}`}
                    checked={anyOn}
                    disabled={online.length === 0}
                    onChange={(on) => {
                      sendGroupCommand(g.id, { on }).catch(() => {
                        addToast({ message: `Group "${g.name}" did not respond`, type: 'error' })
                      })
                    }}
                  />
                </div>
              )
            })
          )}
        </div>
      </article>
    </div>
  )
}
