// Cosmetic Three.js layer. All timing comes from the exported animation.
// No input, collisions, damage, or game state is owned by these visuals.
export function gameEffects(T, scene, model, motion) {
  const V = T.Vector3,
    up = new V(0, 1, 0),
    front = new V(0, 0, 1)
  const { smoothstep } = T.MathUtils
  const ease = (a, b, t) => smoothstep(t, a, b)
  const group = (parent) => {
    const g = new T.Group()
    parent.add(g)
    return g
  }
  const solid = (color) => new T.MeshStandardMaterial({ color, metalness: 0.47, roughness: 0.38 })
  const bright = (color, opacity = 1) =>
    new T.MeshBasicMaterial({
      color,
      toneMapped: false,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity === 1,
      side: T.DoubleSide,
      blending: opacity < 1 ? T.AdditiveBlending : T.NormalBlending,
    })
  const steel = solid(0x253445),
    silver = solid(0xbcc8cd),
    copper = solid(0xdb6129)
  const white = bright(0xf3ffff),
    blue = bright(0x38d9ff),
    orange = bright(0xffae43)
  function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
    const m = new T.Mesh(geometry, material)
    m.position.set(x, y, z)
    parent.add(m)
    return m
  }
  const box = (g, m, w, h, d, ...p) => mesh(g, new T.BoxGeometry(w, h, d), m, ...p)
  const cone = (g, m, a, b, h, ...p) => mesh(g, new T.CylinderGeometry(a, b, h, 24), m, ...p)
  const ring = (g, m, r, w, ...p) => mesh(g, new T.TorusGeometry(r, w, 8, 60), m, ...p)
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 128
  const pen = sprite.getContext('2d'),
    gradient = pen.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [s, v] of [
    [0, 1],
    [0.19, 0.46],
    [0.54, 0.095],
    [1, 0],
  ])
    gradient.addColorStop(s, 'rgba(255,255,255,' + v + ')')
  pen.fillStyle = gradient
  pen.fillRect(0, 0, 128, 128)
  const texture = new T.CanvasTexture(sprite)
  function flare(g, color, size, x, y, z) {
    const fx = new T.Sprite(
      new T.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        toneMapped: false,
      }),
    )
    fx.position.set(x, y, z)
    fx.scale.setScalar(size)
    g.add(fx)
    return fx
  }
  const bones = {}
  for (const key of ['r_wrist', 'r_lowarm', 'r_middle1', 'c_spine2', 'l_uparm', 'r_uparm', 'root'])
    bones[key] = model.getObjectByName(key)
  const point = (n) => bones[n].getWorldPosition(new V())
  const grip = motion.ArcDrive?.weapon?.type === 'sword' ? swordSocket(T, model) : null
  const arc = group(scene),
    pulse = group(scene),
    pack = group(scene),
    wave = group(scene)
  const power = new T.PointLight(0x58cfff, 0, 2.2)
  scene.add(power)
  if (grip) {
    cone(arc, steel, 0.016, 0.017, 0.21, 0, -0.022, 0)
    box(arc, copper, 0.22, 0.026, 0.04, 0, 0.097, 0)
    box(arc, steel, 0.042, 0.76, 0.011, 0, 0.486, 0)
    cone(arc, steel, 0, 0.021, 0.085, 0, 0.905, 0)
    cone(arc, copper, 0.023, 0.018, 0.04, 0, -0.135, 0)
  } else {
    // A light sculpture and a short ribbon sampled from its actual trail.
    cone(arc, steel, 0.025, 0.023, 0.2, 0, -0.03, 0)
    cone(arc, copper, 0.065, 0.048, 0.047, 0, 0.086, 0)
    cone(arc, orange, 0.048, 0.048, 0.014, 0, 0.112, 0)
    cone(arc, white, 0.003, 0.023, 0.79, 0, 0.512, 0)
    cone(arc, bright(0xff7c17, 0.6), 0.006, 0.055, 0.815, 0, 0.515, 0)
    for (let j = 0; j < 11; j++) flare(arc, 0xff8c1b, 0.29, 0, 0.13 + j * 0.075, 0)
  }
  const geometry = new T.BufferGeometry()
  const positions = new T.BufferAttribute(new Float32Array(6 * 3 * 48), 3)
  const colors = new T.BufferAttribute(new Float32Array(6 * 3 * 48), 3)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  const shine = bright(0xffffff, 0.72)
  shine.vertexColors = true
  const ribbon = mesh(scene, geometry, shine)
  ribbon.frustumCulled = false
  const history = []
  function trail(time) {
    if (history.length && time < history.at(-1).time) history.length = 0
    history.push({ time, a: arc.localToWorld(new V(0, 0.15, 0)), b: arc.localToWorld(new V(0, 0.905, 0)) })
    while (history.length > 48 || history[0].time < time - 0.118) history.shift()
    let count = 0
    for (let i = 1; i < history.length; i++) {
      for (const [j, side] of [
        [i - 1, 'a'],
        [i - 1, 'b'],
        [i, 'b'],
        [i, 'b'],
        [i, 'a'],
        [i - 1, 'a'],
      ]) {
        const p = history[j][side]
        const f = (1 - (time - history[j].time) / 0.118) ** 2 * (side === 'a' ? 0.07 : 1)
        positions.setXYZ(count, p.x, p.y, p.z)
        colors.setXYZ(count++, f, f * 0.45, f * 0.075)
      }
    }
    geometry.setDrawRange(0, count)
    positions.needsUpdate = colors.needsUpdate = true
  }
  // Floating concentric rings open around the glove.
  const core = group(pulse)
  core.position.z = 0.17
  mesh(core, new T.IcosahedronGeometry(0.067, 1), white)
  flare(core, 0x12caff, 0.75, 0, 0, 0)
  ring(pulse, blue, 0.099, 0.008, 0, 0, 0.102)
  ring(pulse, silver, 0.093, 0.012, 0, 0, -0.019)
  ring(pulse, steel, 0.107, 0.019, 0, 0, -0.053)
  for (let i = 0; i < 5; i++) {
    const petal = group(pulse)
    petal.rotation.z = (i * 2 * Math.PI) / 5
    box(petal, i === 0 ? copper : steel, 0.063, 0.044, 0.205, 0, 0.096, 0.024)
    box(petal, blue, 0.035, 0.006, 0.126, 0, 0.121, 0.032)
  }
  const rims = [
    ring(wave, bright(0x29dfff, 0.87), 0.22, 0.014),
    ring(wave, bright(0xe4ffff, 0.88), 0.175, 0.006),
  ]
  flare(wave, 0x06dcff, 1.55, 0, 0, 0)
  const streaks = []
  for (let i = 0; i < 18; i++) {
    const p = group(wave)
    p.rotation.z = i * 2.4
    streaks.push(
      box(p, i % 3 ? blue : white, 0.006, 0.006, 0.04 + 0.09 * (i % 4), 0, 0.13 + (i % 5) * 0.025, -0.08),
    )
  }
  // The harness follows the shoulder plane while the exhaust reacts to lift.
  box(pack, steel, 0.35, 0.39, 0.147)
  box(pack, copper, 0.28, 0.26, 0.039, 0, 0.017, -0.082)
  for (let i = 0; i < 4; i++) box(pack, steel, 0.153, 0.019, 0.022, 0, 0.082 - i * 0.043, -0.109)
  const plumes = []
  for (const side of [-1, 1]) {
    const g = group(pack)
    g.position.set(side * 0.213, 0, -0.062)
    cone(g, steel, 0.092, 0.101, 0.43)
    cone(g, copper, 0.073, 0.093, 0.085, 0, 0.246, 0)
    cone(g, silver, 0.096, 0.1, 0.108, 0, -0.17, 0)
    for (const y of [0.163, -0.103, -0.217]) cone(g, y === 0.163 ? silver : steel, 0.11, 0.11, 0.031, 0, y, 0)
    cone(g, blue, 0.099, 0.096, 0.016, 0, -0.241, 0)
    box(g, blue, 0.024, 0.17, 0.016, 0, 0.021, -0.099)
    const jet = group(g)
    jet.position.y = -0.25
    cone(jet, white, 0.057, 0.004, 0.39, 0, -0.19, 0)
    cone(jet, bright(0x1ce4ff, 0.72), 0.087, 0, 0.66, 0, -0.33, 0)
    cone(jet, bright(0x336dff, 0.31), 0.112, 0, 0.81, 0, -0.405, 0)
    flare(jet, 0x34dcff, 0.83, 0, -0.045, 0)
    flare(jet, 0x349bff, 0.47, 0, -0.33, 0)
    plumes.push(jet)
  }
  const dust = group(scene)
  const particles = Array.from({ length: 42 }, (_, i) =>
    flare(dust, i % 3 ? 0x99ddff : 0xffba68, 0.08, 0, 0, 0),
  )
  let origin, axis
  return (gesture, amount, share = 1) => {
    const name = gesture?.name,
      t = gesture?.time ?? 0,
      e = motion[name]?.events
    arc.visible = name === 'Arc' || motion[name]?.family === 'Arc'
    pulse.visible = name === 'Pulse'
    pack.visible = name === 'Jetpack'
    power.intensity = 0
    ribbon.visible = wave.visible = dust.visible = false
    if (!arc.visible) history.length = 0
    if (!pulse.visible) origin = null
    if (grip && (!name || motion[name]?.weapon?.type === 'sword')) {
      arc.visible = true
      pulse.visible = false
      const { origin, axis, edge } = grip()
      arc.position.copy(origin)
      arc.quaternion.setFromRotationMatrix(
        new T.Matrix4().makeBasis(edge, axis, new V().crossVectors(edge, axis)),
      )
      if (e && amount > 0 && t >= e.trailOn && t <= e.trailOff) {
        ribbon.visible = true
        trail(t)
        shine.opacity = 0.62 * amount
      } else history.length = 0
      return
    }
    if (!e || amount <= 0) return
    model.updateMatrixWorld(true)
    const wrist = point('r_wrist'),
      line = wrist.clone().sub(point('r_lowarm')).normalize()
    const palm = arc.visible ? point('r_middle1') : wrist.addScaledVector(line, 0.089)
    const world = (v) => v.applyQuaternion(model.quaternion)
    if (arc.visible) {
      function pathAt(key, time) {
        const take = motion[key],
          directions = take.ribbon
        const u = Math.min(time / take.duration, 1) * (directions.length - 1),
          k = Math.floor(u)
        return new V()
          .fromArray(directions[k])
          .lerp(new V().fromArray(directions[Math.min(k + 1, directions.length - 1)]), u - k)
          .normalize()
      }
      const direction = pathAt(name, t)
      if (gesture.previous) {
        const prior = pathAt(gesture.previous.name, gesture.previous.time)
        const delta = new T.Quaternion().setFromUnitVectors(prior, direction)
        direction.copy(prior).applyQuaternion(new T.Quaternion().slerp(delta, share))
      }
      world(direction)
      arc.position.copy(palm)
      arc.quaternion.setFromUnitVectors(up, direction)
      arc.scale.setScalar(amount)
      if (t > e.trailOn - 0.12 && t < e.trailOff + 0.18) {
        ribbon.visible = true
        trail(t)
        shine.opacity =
          0.88 * ease(e.trailOn - 0.12, e.trailOn, t) * (1 - ease(e.trailOff, e.trailOff + 0.18, t))
      }
      power.color.set(0xff813d)
      power.intensity = 1.4 * amount
      power.position.copy(palm).addScaledVector(direction, 0.32)
    } else if (pulse.visible) {
      if (t < e.release) origin = null
      const charge = ease(e.charge, e.release, t)
      const direction = line.lerp(world(front.clone()), charge * 0.8).normalize()
      pulse.position.copy(palm)
      pulse.quaternion.setFromUnitVectors(front, direction)
      pulse.rotateZ(t * 2.6)
      pulse.scale.setScalar(amount)
      core.scale.setScalar(0.24 + charge * (1 - ease(e.release, e.release + 0.17, t)))
      power.color.set(0x38dfff)
      power.position.copy(palm)
      power.intensity = amount * (0.5 + charge * 3.4) * (1 - ease(e.release, e.fade, t))
      if (t >= e.release && t < e.fade) {
        if (!origin) {
          origin = palm.clone()
          axis = direction.clone()
        }
        const u = (t - e.release) / (e.fade - e.release)
        wave.visible = true
        wave.position.copy(origin).addScaledVector(axis, 0.25 + u * 3.55)
        wave.quaternion.setFromUnitVectors(front, axis)
        wave.scale.setScalar((0.75 + 2 * u) * (1 - ease(0.7, 1, u)))
        rims[1].position.z = 0.18 * u
        for (const s of streaks) s.position.z = -u * 0.44
      }
    } else if (pack.visible) {
      const mid = point('c_spine2'),
        x = point('l_uparm').sub(point('r_uparm')).normalize()
      const y = mid.clone().sub(point('root')).normalize(),
        z = x.clone().cross(y).normalize()
      pack.position.copy(mid).addScaledVector(z, -0.193).addScaledVector(y, 0.054)
      pack.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(z), y, z))
      pack.scale.setScalar(amount)
      const thrust = ease(e.ignite, e.lift + 0.16, t) * (1 - ease(e.touchdown - 0.1, e.touchdown + 0.24, t))
      plumes.forEach((jet, i) =>
        jet.scale.set(thrust, thrust * (0.91 + 0.095 * Math.sin(t * 37 + i * 3)), thrust),
      )
      power.position.copy(pack.position).addScaledVector(y, -0.38)
      power.color.set(0x21cfff)
      power.intensity = thrust * 4.6
      dust.visible = thrust > 0.01
      dust.position.copy(model.position)
      particles.forEach((s, i) => {
        const k = (i * 0.211 + t * 1.42) % 1,
          r = 0.18 + k * 0.9
        s.position.set(Math.sin(i * 7.6) * r, 0.029 + k * k * 0.21, Math.cos(i * 7.6) * r)
        s.material.opacity = thrust * (1 - k) ** 2
      })
    }
  }
}
