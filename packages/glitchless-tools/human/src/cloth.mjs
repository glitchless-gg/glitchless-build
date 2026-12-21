// World-space position based cloth. This file is also shipped beside the GLB.
// Pass the same Three namespace used by your GLTFLoader. Call after posing,
// before rendering. Absolute control transforms replace the portable bake.
export function createCloth(T, model) {
  const config = model.userData.cloth
  if (!config) return null
  if (config.version !== 1) throw Error('Unknown cloth revision')
  const node = (name) => {
    const obj = model.getObjectByName(name)
    if (!obj) throw Error('Missing cloth joint ' + name)
    return obj
  }
  const v = () => new T.Vector3(),
    step = 1 / 90
  const { scale: k, preset, tails } = config
  const softness = { ranger: 0.78, guild: 1, civic: 0.44, rain: 0.66 }[preset]
  const points = [],
    links = [],
    sections = []
  const diff = v(),
    flow = v(),
    wind = v()
  const capsules = [
    ['upleg', 'lowleg', 0.146, 0.087],
    ['wrist', 'middle3', 0.073, 0.059],
  ]
  const contacts = capsules.flatMap(([start, end, r1, r2]) =>
    ['l_', 'r_'].map((side) => ({
      start: node(side + start),
      end: node(side + end),
      r1,
      r2,
      a: v(),
      b: v(),
      prevA: v(),
      prevB: v(),
      origin: v(),
      axis: v(),
    })),
  )
  for (const { parent, first, rest, rows, cols } of config.panels) {
    const arm = parent !== 'root'
    const section = { parent: node(parent), inverse: new T.Matrix4() }
    sections.push(section)
    const grid = rest.map((local, i) => {
      const row = Math.floor(i / cols),
        f = row / (rows - 1)
      const pin = row === 0 || (arm && row === rows - 1)
      const ctrl = pin ? null : node('cloth_' + (first + i - cols))
      const tail = tails ? 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / cols) : 0
      const slack = arm ? Math.sin(Math.PI * f) : f ** 1.35
      const limit = (arm ? 0.021 : 0.078 + 0.108 * tail) * slack * softness * k
      const p = {
        section,
        arm,
        ctrl,
        base: v().fromArray(local),
        current: v(),
        last: v(),
        goal: v(),
        world: v(),
        before: v(),
        slack,
        limit,
        invMass: pin ? 0 : 1,
        tail,
      }
      points.push(p)
      return p
    })
    // Closed circumferential bands with warp, weft, shear and two-hop bend links.
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const a = grid[r * cols + c]
        if (!arm && a.ctrl) {
          a.above = grid[(r - 1) * cols + c]
          a.below = grid[Math.min(rows - 1, r + 1) * cols + c]
        }
        function link(y, x, stiffness) {
          if (y >= rows) return
          const b = grid[y * cols + ((cols + x) % cols)],
            sum = a.invMass + b.invMass
          if (sum) links.push({ a, b, rest: a.base.distanceTo(b.base), stiffness: stiffness / sum })
        }
        link(r, c + 1, 0.79)
        link(r + 1, c, 0.86)
        link(r + 1, c - 1, 0.26)
        link(r + 1, c + 1, 0.26)
        link(r + 2, c, 0.13 / softness)
        link(r, c + 2, 0.09 / softness)
      }
  }
  const from = v(),
    to = v(),
    local = v(),
    identity = new T.Quaternion()
  function project(p) {
    const x = p.current
    diff.subVectors(x, p.goal)
    if (diff.lengthSq() > p.limit * p.limit) x.copy(p.goal).addScaledVector(diff.normalize(), p.limit)
    if (p.arm) {
      // Keep the gathered fabric outside the forearm. Its local X axis
      // runs from the elbow to the wrist in the Momentum skeleton.
      local.copy(x).applyMatrix4(p.section.inverse)
      const radius = k * 0.047,
        r2 = local.y * local.y + local.z * local.z
      if (r2 < radius * radius && r2 > 1e-12) {
        const f = radius / Math.sqrt(r2)
        local.y *= f
        local.z *= f
        x.copy(local).applyMatrix4(p.section.parent.matrixWorld)
        diff.subVectors(x, p.goal)
        if (diff.lengthSq() > p.limit * p.limit) x.copy(p.goal).addScaledVector(diff.normalize(), p.limit)
      }
      return
    }
    // Retain a little ease over the seat between the two thigh capsules.
    local.copy(x).applyMatrix4(p.section.inverse)
    const inset = local.x * p.base.x + local.z * p.base.z
    const radius2 = p.base.x * p.base.x + p.base.z * p.base.z
    if (inset < 0.81 * radius2) {
      const correction = 0.81 - inset / radius2
      local.x += p.base.x * correction
      local.z += p.base.z * correction
      x.copy(local).applyMatrix4(p.section.parent.matrixWorld)
    }
    // Taper the leg capsule below the hip. A partial projection keeps the
    // attachment bound even if a pose folds a thigh into the waistband.
    for (const l of contacts) {
      const t = Math.max(0, Math.min(1, diff.subVectors(x, l.origin).dot(l.axis) / l.length2))
      const radius = k * (l.r1 + (l.r2 - l.r1) * t)
      const d = diff.addScaledVector(l.axis, -t).lengthSq()
      if (d < radius * radius && d > 1e-12) {
        const scale = radius / Math.sqrt(d) - 1
        x.addScaledVector(diff, scale * Math.min(1, p.slack * 2))
      }
    }
    diff.subVectors(x, p.goal)
    if (diff.lengthSq() > p.limit * p.limit) x.copy(p.goal).addScaledVector(diff.normalize(), p.limit)
  }
  function simulate(t) {
    for (const l of contacts) {
      l.origin.lerpVectors(l.prevA, l.a, t)
      l.axis.lerpVectors(l.prevB, l.b, t).sub(l.origin)
      l.length2 = Math.max(1e-9, l.axis.lengthSq())
    }
    for (const p of points) {
      p.goal.lerpVectors(p.before, p.world, t)
      if (!p.ctrl) {
        p.current.copy(p.goal)
        continue
      }
      // Verlet integration. Relative drag uses m/s in the world frame.
      // Shape recovery grows near a pin and on stiffer textiles.
      diff.subVectors(p.current, p.last)
      p.last.copy(p.current)
      flow.copy(wind).multiplyScalar(step).sub(diff).clampLength(0, 0.13)
      const drag = (p.arm ? 0.028 : 0.054 + 0.029 * p.tail) * softness
      p.current.addScaledVector(diff, 0.946).addScaledVector(flow, drag)
      p.current.y -= 9.81 * step * step
      const recovery = ((p.arm ? 0.12 : 0.044 - 0.024 * p.tail) * (1.32 - 0.65 * p.slack)) / softness
      p.current.lerp(p.goal, recovery)
    }
    for (let pass = 0; pass < 4; pass++) {
      for (const { a, b, rest, stiffness } of links) {
        const d = diff.subVectors(b.current, a.current).length()
        if (d < 1e-8) continue
        const force = (1 - rest / d) * stiffness
        if (a.invMass) a.current.addScaledVector(diff, force)
        if (b.invMass) b.current.addScaledVector(diff, -force)
      }
      for (const p of points) if (p.ctrl) project(p)
    }
  }
  let ready = false,
    carry = 0
  function reset() {
    ready = false
    carry = 0
    for (const p of points)
      if (p.ctrl) {
        p.ctrl.position.copy(p.base)
        p.ctrl.quaternion.identity()
      }
  }
  function update(dt, air) {
    if (!Number.isFinite(dt) || dt < 0 || dt > 0.12) {
      reset()
      dt = 0
    }
    if (air && Number.isFinite(air.x + air.y + air.z)) wind.copy(air).clampLength(0, 12)
    else wind.setScalar(0)
    model.updateWorldMatrix(true, true)
    for (const s of sections) s.inverse.copy(s.parent.matrixWorld).invert()
    for (const l of contacts) {
      l.a.setFromMatrixPosition(l.start.matrixWorld)
      l.b.setFromMatrixPosition(l.end.matrixWorld)
    }
    for (const p of points) {
      p.world.copy(p.base).applyMatrix4(p.section.parent.matrixWorld)
    }
    if (!ready || points[0].world.distanceToSquared(points[0].before) > 0.75 ** 2) {
      carry = 0
      for (const p of points) {
        p.current.copy(p.world)
        p.last.copy(p.world)
        p.goal.copy(p.world)
      }
      ready = true
    } else if (dt > 0) {
      const total = carry + dt,
        count = Math.floor((total + 1e-10) / step)
      for (let i = 1; i <= count; i++) simulate(Math.min(1, (step * i - carry) / dt))
      carry = total - count * step
    }
    for (const p of points) {
      // Apply the simulated difference to the actual frame's pose, even
      // above the solver rate, without one tick of lag on the pinned edge.
      if (p.ctrl) {
        diff.subVectors(p.current, p.goal)
        p.ctrl.position.copy(p.world).add(diff).applyMatrix4(p.section.inverse)
      }
      // Rotate the local frame with the warp to carry the baked normal map
      // through the bend. Limit rotation where several controls overlap.
      if (p.above) {
        const a = p.above,
          b = p.below
        from.subVectors(b.base, a.base).normalize()
        to.copy(b.current).applyMatrix4(p.section.inverse)
        local.copy(a.current).applyMatrix4(p.section.inverse)
        to.sub(local).normalize()
        p.ctrl.quaternion.setFromUnitVectors(from, to).slerp(identity, 0.35)
      }
      p.before.copy(p.world)
    }
    for (const l of contacts) {
      l.prevA.copy(l.a)
      l.prevB.copy(l.b)
    }
  }
  return { update, reset }
}
