import * as T from 'three'

const PALETTE = [
  { id: 'platform', label: '🧱 Platform', climbable: true, h: 0.65, radius: 1.35 },
  { id: 'stairs', label: '🪜 Stairs', climbable: true, h: 1.15, radius: 1.45 },
  { id: 'lantern', label: '💡 Lantern', climbable: false, h: 2.6, radius: 0.45 },
  { id: 'tree', label: '🌲 Tree', climbable: false, h: 3.4, radius: 0.75 },
  { id: 'crystal', label: '💎 Crystal', climbable: false, h: 1.8, radius: 0.55 },
]

const COLORS = [
  { name: 'Gold', hex: 0xffcf57 },
  { name: 'Mint', hex: 0x5fe3c2 },
  { name: 'Coral', hex: 0xf27d63 },
  { name: 'Cobalt', hex: 0x4d8df0 },
  { name: 'Stone', hex: 0xc9c2b8 },
  { name: 'Pine', hex: 0x3b8a57 },
]

function buildPropMesh(kind, hex) {
  const g = new T.Group()
  const mat = (c, em = 0) => new T.MeshStandardMaterial({ color: c, emissive: em, flatShading: true, roughness: 0.65 })
  if (kind === 'platform') {
    const slab = new T.Mesh(new T.BoxGeometry(2.4, 0.65, 2.4), mat(hex))
    slab.position.y = 0.325
    const trim = new T.Mesh(new T.BoxGeometry(2.46, 0.09, 2.46), mat(0xffffff))
    trim.position.y = 0.63
    g.add(slab, trim)
  } else if (kind === 'stairs') {
    for (let i = 0; i < 4; i++) {
      const h = (i + 1) * 0.28
      const step = new T.Mesh(new T.BoxGeometry(2.2, h, 0.62), mat(hex))
      step.position.set(0, h / 2, -0.9 + i * 0.6)
      g.add(step)
    }
  } else if (kind === 'lantern') {
    const post = new T.Mesh(new T.CylinderGeometry(0.08, 0.12, 2.3, 8), mat(0x283845))
    post.position.y = 1.15
    const lamp = new T.Mesh(new T.OctahedronGeometry(0.32), mat(hex, hex))
    lamp.material.emissiveIntensity = 0.55
    lamp.position.y = 2.45
    g.add(post, lamp)
  } else if (kind === 'tree') {
    const trunk = new T.Mesh(new T.CylinderGeometry(0.18, 0.28, 1.4, 8), mat(0x6d4732))
    trunk.position.y = 0.7
    const crown1 = new T.Mesh(new T.ConeGeometry(1.15, 1.7, 8), mat(hex))
    crown1.position.y = 1.95
    const crown2 = new T.Mesh(new T.ConeGeometry(0.82, 1.35, 8), mat(hex))
    crown2.position.y = 2.85
    g.add(trunk, crown1, crown2)
  } else {
    const base = new T.Mesh(new T.CylinderGeometry(0.45, 0.58, 0.25, 8), mat(0x223645))
    base.position.y = 0.125
    const gem = new T.Mesh(new T.OctahedronGeometry(0.55), mat(hex, hex))
    gem.material.emissiveIntensity = 0.42
    gem.position.y = 1.1
    g.add(base, gem)
  }
  g.userData.editorProp = true
  return g
}

/**
 * Attaches a live 3D raycasted Environment Editor to any Three.js world.
 * Works across Transform Milo (`milo-set.js`), Explore 25 / Zero-Shot (`worlds.js`),
 * and Celeste's Medallion University (`campus.js`).
 */
export function attachWorldEditor({
  scene,
  getCamera,
  getCanvas,
  floor = 0,
  worldKey = 'default',
  parent = null,
  worldToLocal = null,
  onChange = null,
}) {
  const storageKey = 'medallion_world_edits_' + String(worldKey).toLowerCase().replace(/[^a-z0-9]+/g, '_')
  const root = parent || scene
  const items = []
  let active = false
  let toolIdx = 0
  let colorIdx = 0

  const raycaster = new T.Raycaster()
  const ndc = new T.Vector2()
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -floor)
  const hitPoint = new T.Vector3()

  // Floating Edit Palette UI
  const bar = document.createElement('div')
  bar.className = 'worldEditPalette'
  bar.hidden = true
  bar.innerHTML = `
    <span class="editHint">Click ground to place</span>
    ${PALETTE.map((p, i) => `<button type="button" class="editTool" data-idx="${i}" aria-pressed="${i === 0}">${p.label}</button>`).join('')}
    <button type="button" class="editColor">🎨 Gold</button>
    <button type="button" class="editUndo">↩ Undo</button>
    <button type="button" class="editClear">🗑 Clear</button>
    <button type="button" class="editDone">✓ Done</button>
  `
  document.body.append(bar)

  const toolBtns = [...bar.querySelectorAll('.editTool')]
  const colorBtn = bar.querySelector('.editColor')
  const undoBtn = bar.querySelector('.editUndo')
  const clearBtn = bar.querySelector('.editClear')
  const doneBtn = bar.querySelector('.editDone')

  function save() {
    try {
      const data = items.map(it => ({ kind: it.kind, hex: it.hex, x: it.x, y: it.y, z: it.z }))
      localStorage.setItem(storageKey, JSON.stringify(data))
    } catch {}
  }

  function placeRaw({ kind, hex, x, y, z }, persist = true) {
    const spec = PALETTE.find(p => p.id === kind) || PALETTE[0]
    const mesh = buildPropMesh(spec.id, hex)
    mesh.position.set(x, y, z)
    root.add(mesh)
    const entry = {
      kind: spec.id,
      hex,
      x,
      y,
      z,
      climbable: spec.climbable,
      h: spec.h,
      radius: spec.radius,
      mesh,
    }
    items.push(entry)
    if (persist) save()
    onChange?.(items, entry)
    return entry
  }

  function loadSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
      if (Array.isArray(saved)) {
        for (const s of saved.slice(0, 60)) {
          if (s && Number.isFinite(s.x) && Number.isFinite(s.z)) {
            placeRaw({ kind: s.kind, hex: s.hex ?? 0xffcf57, x: s.x, y: s.y ?? floor, z: s.z }, false)
          }
        }
      }
    } catch {}
  }
  loadSaved()

  function undo() {
    const last = items.pop()
    if (!last) return
    root.remove(last.mesh)
    last.mesh.traverse(o => {
      if (o.isMesh) {
        o.geometry?.dispose()
        o.material?.dispose()
      }
    })
    save()
    onChange?.(items, null)
  }

  function clearAll() {
    while (items.length) undo()
  }

  function setActive(v) {
    active = Boolean(v)
    bar.hidden = !active
    const c = getCanvas?.()
    if (c) c.style.cursor = active ? 'crosshair' : ''
  }

  toolBtns.forEach(btn => {
    btn.onclick = () => {
      toolIdx = Number(btn.dataset.idx) || 0
      toolBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === toolIdx)))
    }
  })
  colorBtn.onclick = () => {
    colorIdx = (colorIdx + 1) % COLORS.length
    colorBtn.textContent = '🎨 ' + COLORS[colorIdx].name
  }
  undoBtn.onclick = undo
  clearBtn.onclick = clearAll
  doneBtn.onclick = () => setActive(false)

  function onPointerDown(e) {
    if (!active || e.button !== 0) return
    const canvas = getCanvas?.()
    const cam = getCamera?.()
    if (!canvas || !cam || e.target !== canvas) return
    const rect = canvas.getBoundingClientRect()
    ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
    ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(ndc, cam)
    if (!raycaster.ray.intersectPlane(plane, hitPoint)) return
    const loc = worldToLocal ? worldToLocal(hitPoint) : { x: hitPoint.x, y: floor, z: hitPoint.z }
    const spec = PALETTE[toolIdx]
    placeRaw({ kind: spec.id, hex: COLORS[colorIdx].hex, x: loc.x, y: loc.y, z: loc.z }, true)
    e.stopPropagation()
  }

  window.addEventListener('pointerdown', onPointerDown, true)

  /**
   * Computes climbable elevation offset (above floor) at local (x, z) for placed stairs/platforms.
   */
  function elevationAt(x, z, curH = 0) {
    let top = 0
    for (const it of items) {
      if (!it.climbable) continue
      if (Math.hypot(x - it.x, z - it.z) <= it.radius && curH + 0.85 >= it.h) {
        top = Math.max(top, it.h)
      }
    }
    return top
  }

  function isBlocked(x, z, curH = 0) {
    for (const it of items) {
      if (Math.hypot(x - it.x, z - it.z) < it.radius) {
        if (it.climbable && curH + 0.85 >= it.h) continue
        if (curH > it.h) continue
        return true
      }
    }
    return false
  }

  return {
    get active() { return active },
    get count() { return items.length },
    get items() { return items },
    setActive,
    toggle() { setActive(!active); return active },
    placeAt(x, z, kind = PALETTE[toolIdx].id, hex = COLORS[colorIdx].hex) {
      return placeRaw({ kind, hex, x, y: floor, z }, true)
    },
    elevationAt,
    isBlocked,
    undo,
    clearAll,
    dispose() {
      window.removeEventListener('pointerdown', onPointerDown, true)
      bar.remove()
      for (const it of items) {
        root.remove(it.mesh)
        it.mesh.traverse(o => {
          if (o.isMesh) {
            o.geometry?.dispose()
            o.material?.dispose()
          }
        })
      }
      items.length = 0
    },
  }
}
