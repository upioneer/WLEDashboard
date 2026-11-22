import { useState } from 'react'
import { useStudioStore } from '../../stores/studioStore.js'
import { useDeviceStore } from '../../stores/deviceStore.js'
import { useGroupStore } from '../../stores/groupStore.js'
import { useUIStore } from '../../stores/uiStore.js'
import { hexToRgb } from '../../lib/colors.js'
import { sortedByName } from '../../lib/sort.js'
import styles from './PaletteDesigner.module.css'

export function PaletteDesigner() {
  const customPalettes  = useStudioStore(s => s.customPalettes)
  const savePalette     = useStudioStore(s => s.savePalette)
  const deletePalette   = useStudioStore(s => s.deletePalette)
  const setPreviewColor = useStudioStore(s => s.setPreviewColor)
  const captureSandboxDevice = useStudioStore(s => s.captureSandboxDevice)
  const sandboxCount    = useStudioStore(s => Object.keys(s.sandbox).length)
  const clearSandbox    = useStudioStore(s => s.clearSandbox)
  const restoreSandbox  = useStudioStore(s => s.restoreSandbox)
  const devices         = useDeviceStore(s => s.devices)
  const sendCommand     = useDeviceStore(s => s.sendCommand)
  const groups          = useGroupStore(s => s.groups)
  const sendGroupCommand = useGroupStore(s => s.sendGroupCommand)
  const addToast        = useUIStore(s => s.addToast)

  const [paletteName, setPaletteName] = useState('Cyber Neon Gradient')
  const [stops, setStops]             = useState(['#ff0055', '#7000ff', '#00e5ff', '#ffea00'])
  const [targetType, setTargetType]   = useState('device')
  const [targetId, setTargetId]       = useState('')

  const gradientCss = `linear-gradient(90deg, ${stops.join(', ')})`

  const handleAddStop = () => {
    if (stops.length >= 8) return
    setStops([...stops, '#ffffff'])
  }

  const handleRemoveStop = (index) => {
    if (stops.length <= 2) return
    setStops(stops.filter((_, i) => i !== index))
  }

  const handleUpdateStop = (index, color) => {
    const updated = [...stops]
    updated[index] = color
    setStops(updated)
    setPreviewColor(color)
  }

  const handleSavePalette = async () => {
    if (!paletteName.trim()) return
    try {
      await savePalette({
        name: paletteName.trim(),
        colors: stops,
      })
      addToast({ message: `Saved custom palette "${paletteName}"`, type: 'success' })
    } catch {
      addToast({ message: 'Failed to save custom palette', type: 'error' })
    }
  }

  const pushStopsToTarget = async (colorList, label) => {
    if (!targetId) {
      addToast({ message: 'Select a target device or group first', type: 'error' })
      return
    }
    const rgbStops = (colorList || []).slice(0, 3).map(hexToRgb)
    if (rgbStops.length === 0) return

    // WLED palette 5 ("Colors 1&2&3") blends the segment's primary, secondary, and tertiary color slots
    const payload = {
      on: true,
      pl: -1,
      seg: [{ id: 0, pal: 5, col: rgbStops }],
    }

    if (targetType === 'group') {
      const grp = groups.find(g => g.id === targetId)
      if (!grp) return
      for (const memberId of grp.device_ids ?? []) {
        captureSandboxDevice(devices.find(d => d.id === memberId))
      }
      try {
        await sendGroupCommand(grp.id, payload, { fromStudio: true })
        addToast({ message: `Applied "${label}" to group "${grp.name}"`, type: 'success' })
      } catch {
        addToast({ message: `Group "${grp.name}" did not respond`, type: 'error' })
      }
      return
    }

    const dev = devices.find(d => d.id === targetId)
    if (!dev) return
    captureSandboxDevice(dev)
    const res = await sendCommand(dev, payload, { fromStudio: true })
    if (res.stale) return
    if (res.ok) {
      addToast({ message: `Applied "${label}" to "${dev.name}"`, type: 'success' })
    } else {
      addToast({ message: `"${dev.name}" did not respond`, type: 'error' })
    }
  }

  const targetOptions = targetType === 'group' ? sortedByName(groups) : sortedByName(devices)

  return (
    <div className={styles.container}>
      {/* Palette Builder Card */}
      <div className={styles.designerCard}>
        <div className={styles.cardHeader}>
          <input
            type="text"
            value={paletteName}
            onChange={e => setPaletteName(e.target.value)}
            className={styles.nameInput}
            placeholder="Palette Name..."
          />
          <button className={styles.saveBtn} onClick={handleSavePalette}>
            Save Custom Palette
          </button>
        </div>

        {/* Live Gradient Preview Bar */}
        <div className={styles.gradientPreviewWrapper}>
          <div className={styles.gradientBar} style={{ background: gradientCss }} />
        </div>

        {/* Color Stops Controls */}
        <div className={styles.stopsHeader}>
          <span>Color Stops ({stops.length}/8)</span>
          {stops.length < 8 && (
            <button className={styles.addStopBtn} onClick={handleAddStop}>+ Add Color Stop</button>
          )}
        </div>

        <div className={styles.stopsGrid}>
          {stops.map((color, i) => (
            <div key={i} className={styles.stopCard}>
              <span className={styles.stopNum}>Stop #{i + 1}</span>
              <input
                type="color"
                value={color}
                onChange={e => handleUpdateStop(i, e.target.value)}
                className={styles.colorPicker}
              />
              <span className={styles.hexCode}>{color}</span>
              {stops.length > 2 && (
                <button
                  type="button"
                  className={styles.removeStopBtn}
                  onClick={() => handleRemoveStop(i)}
                  title="Remove color stop"
                  aria-label={`Remove stop ${i + 1}`}
                >
                  x
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Hardware Push Controls */}
        <div className={styles.applyRow}>
          <span className={styles.applyLabel}>Push to Hardware:</span>
          <select
            value={targetType}
            onChange={e => { setTargetType(e.target.value); setTargetId('') }}
            className={styles.applySelect}
            aria-label="Target type"
          >
            <option value="device">Device</option>
            <option value="group">Group</option>
          </select>
          <select
            value={targetId}
            onChange={e => setTargetId(e.target.value)}
            className={styles.applySelect}
            aria-label="Select target"
          >
            <option value="">Select {targetType}...</option>
            {targetOptions.map(t => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <button
            type="button"
            className={styles.applyBtn}
            disabled={!targetId}
            onClick={() => pushStopsToTarget(stops, paletteName || 'Custom Palette')}
          >
            Apply to Target
          </button>
          {sandboxCount > 0 && (
            <>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => { clearSandbox(); addToast({ message: 'Studio changes kept', type: 'success' }) }}
              >
                Keep Changes
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={async () => { await restoreSandbox(); addToast({ message: 'Devices restored', type: 'info' }) }}
              >
                Restore
              </button>
            </>
          )}
          <span className={styles.applyHint}>Sends first 3 stops to WLED Colors 1&amp;2&amp;3 palette (ID 5).</span>
        </div>
      </div>

      {/* Custom Palette Library */}
      {customPalettes.length > 0 && (
        <div className={styles.libraryCard}>
          <h3 className={styles.cardTitle}>Custom Palette Library</h3>
          <div className={styles.paletteGrid}>
            {customPalettes.map(p => {
              const bg = `linear-gradient(90deg, ${(p.colors || []).join(', ')})`
              return (
                <div key={p.id} className={styles.paletteItemCard}>
                  <div className={styles.paletteMeta}>
                    <span className={styles.paletteItemName}>{p.name}</span>
                    <div className={styles.paletteActions}>
                      <button
                        type="button"
                        className={styles.miniApplyBtn}
                        disabled={!targetId}
                        title={targetId ? 'Apply this palette to selected target' : 'Pick a target above first'}
                        onClick={() => pushStopsToTarget(p.colors || [], p.name)}
                      >
                        Apply
                      </button>
                      <button type="button" className={styles.deleteBtn} onClick={() => deletePalette(p.id)}>
                        Delete
                      </button>
                    </div>
                  </div>
                  <div
                    className={styles.miniGradientBar}
                    style={{ background: bg }}
                    onClick={() => {
                      setPaletteName(p.name)
                      setStops(p.colors || [])
                    }}
                    title="Click to load into editor"
                  />
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
