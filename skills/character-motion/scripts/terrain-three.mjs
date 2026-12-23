// Metres, +Y up. Supply the same THREE, Capsule and Octree as the application.
// Build the static tree from collision meshes only. No private animation data or inputs.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => {
  let t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export function staticTerrain(T, Capsule, tree) {
  const v = () => new T.Vector3(),
    up = new T.Vector3(0, 1, 0);
  const shape = new Capsule(v(), v(), 1);
  function hit(p, r, h) {
    shape.start.copy(p).y += r;
    shape.end.copy(p).y += h - r;
    shape.radius = r;
    const result = tree.capsuleIntersect(shape);
    return result && result.depth > 1e-6 ? result : null;
  }
  function ray(p, dir, length) {
    const result = tree.rayIntersect(new T.Ray(p, dir));
    if (!result || result.distance > length) return null;
    return {
      point: result.position,
      normal: result.triangle.getNormal(v()),
      distance: result.distance,
    };
  }
  function ground(p, above = 0.27, below = 0.34) {
    return ray(p.clone().addScaledVector(up, above), up.clone().negate(), above + below);
  }
  // Short sweeps with a binary refinement at first overlap. All starts must be free.
  function sweep(a, b, r, h) {
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / (r * 0.17)));
    const p = v();
    for (let i = 1; i <= n; i++) {
      let hi = i / n,
        lo = (i - 1) / n;
      const obstacle = hit(p.lerpVectors(a, b, hi), r, h);
      if (!obstacle) continue;
      for (let k = 0; k < 10; k++) {
        const mid = (lo + hi) * 0.5;
        if (hit(p.lerpVectors(a, b, mid), r, h)) hi = mid;
        else lo = mid;
      }
      return { position: p.lerpVectors(a, b, lo), normal: obstacle.normal };
    }
    return null;
  }
  return { hit, ray, ground, sweep };
}

export function capsuleMotor(T, terrain, spawn, options = {}) {
  const {
    radius: r = 0.3,
    height: h = 1.84,
    stepHeight = 0.17,
    speed = 3.55,
    gravity = 13.23,
    jumpSpeed = 4.38,
    acceleration = 13.6,
    braking = 13.8,
    friction = 6,
    airControl = 0.35,
    minFloorY = Math.SQRT1_2,
    maxHurdle = 0.36,
    margin = 0.07,
  } = options;
  if (
    ![
      r,
      h,
      stepHeight,
      speed,
      gravity,
      jumpSpeed,
      acceleration,
      braking,
      friction,
      airControl,
      minFloorY,
      maxHurdle,
      margin,
    ].every(Number.isFinite) ||
    r <= 0 ||
    h < 2 * r ||
    stepHeight < 0 ||
    speed <= 0 ||
    gravity <= 0 ||
    jumpSpeed <= 0 ||
    acceleration <= 0 ||
    braking <= 0 ||
    friction < 0 ||
    airControl < 0 ||
    airControl > 1 ||
    minFloorY <= 0 ||
    minFloorY > 1 ||
    margin < 0
  )
    throw Error("Invalid capsule settings");
  const up = new T.Vector3(0, 1, 0),
    v = () => new T.Vector3();
  const p = spawn.clone(),
    velocity = v();
  const test = (a, b) => terrain.sweep(a, b, r, h);
  let grounded = false,
    vy = 0,
    held = false;
  function reset(at) {
    if (![at.x, at.y, at.z].every(Number.isFinite) || terrain.hit(at, r, h))
      throw Error("Spawn must be clear of solid geometry");
    p.copy(at);
    velocity.set(0, 0, 0);
    vy = 0;
    held = false;
    const floor = test(p, p.clone().addScaledVector(up, -0.05));
    grounded = !!floor && floor.normal.y >= minFloorY;
    if (grounded) p.copy(floor.position);
  }
  reset(spawn);
  function clearHurdle() {
    const s = velocity.length();
    if (!grounded || s < 0.75 || maxHurdle <= stepHeight) return false;
    const dir = velocity.clone().normalize(),
      flight = (2 * jumpSpeed) / gravity,
      range = s * flight;
    const front = terrain.ray(p.clone().addScaledVector(up, stepHeight + 0.01), dir, range * 0.5);
    if (!front || front.normal.dot(dir) > -0.85 || front.distance < range * 0.5 - 0.3) return false;
    const top = terrain.ground(
      p.clone().addScaledVector(dir, front.distance + 0.02),
      maxHurdle + 0.05,
      0.03,
    );
    const rise = top?.point.y - p.y;
    if (
      !top ||
      top.normal.y < minFloorY ||
      rise <= stepHeight ||
      rise > maxHurdle ||
      rise + margin > jumpSpeed ** 2 / (2 * gravity)
    )
      return false;
    const end = p.clone().addScaledVector(dir, range),
      side = v().crossVectors(up, dir);
    for (const offset of [v(), dir, dir.clone().negate(), side, side.clone().negate()]) {
      const g = terrain.ground(end.clone().addScaledVector(offset, r), maxHurdle + 0.06, 0.08);
      if (!g || g.normal.y < minFloorY || Math.abs(g.point.y - p.y) > 0.04) return false;
    }
    let last = p.clone();
    for (let i = 1; i <= 16; i++) {
      const t = (flight * i) / 16;
      const next = p
        .clone()
        .addScaledVector(velocity, t)
        .addScaledVector(up, jumpSpeed * t - gravity * t * t * 0.5);
      if (test(last, next)) return false;
      last = next;
    }
    return true;
  }
  function walk(delta) {
    // Only step over walkable support. Sweep up, forward and down, preserving headroom.
    const raised = p.clone().addScaledVector(up, stepHeight + 0.0005);
    const head = test(p, raised);
    if (head) raised.copy(head.position);
    const end = raised.clone().add(delta);
    const wall = test(raised, end);
    if (wall) return false;
    const floor = test(
      end,
      p
        .clone()
        .add(delta)
        .addScaledVector(up, -stepHeight - 0.012),
    );
    if (!floor) {
      const next = p.clone().add(delta);
      if (test(p, next)) return false;
      p.copy(next);
      grounded = false;
      return true;
    }
    if (floor.position.y - p.y > stepHeight + 0.0001) return false;
    // At a stair lip the rounded end can contact a steep edge. Check the
    // actual tread just beyond contact instead of treating the edge as a ramp.
    if (floor.normal.y < minFloorY) {
      const edge = floor.position.clone().addScaledVector(floor.normal, -r - 0.005);
      edge.y = p.y;
      const tread = terrain.ground(edge, stepHeight + 0.001, stepHeight);
      if (!tread || tread.normal.y < minFloorY || tread.point.y < floor.position.y - 0.01)
        return false;
    }
    p.copy(floor.position);
    return true;
  }
  function horizontal(delta) {
    const next = p.clone().add(delta);
    if (grounded && walk(delta)) return;
    const wall = test(p, next);
    if (!wall) {
      // A steep rise rejected above must not be climbed by the fallback.
      if (!grounded) p.copy(next);
      return;
    }
    p.copy(wall.position);
    const normal = wall.normal.clone();
    normal.y = 0;
    normal.normalize();
    if (normal.lengthSq() < 0.5) return;
    const slide = next.sub(p).projectOnPlane(normal);
    if (grounded) walk(slide);
    else {
      const end = p.clone().add(slide);
      p.copy(test(p, end)?.position ?? end);
    }
    velocity.addScaledVector(normal, -Math.min(0, velocity.dot(normal)));
  }
  function step(dt, { x = 0, z = 0, jump = false, assist = false } = {}) {
    if (![dt, x, z].every(Number.isFinite) || dt <= 0 || dt > 1 / 20)
      throw Error("Use a fixed simulation step of 1/20 second or smaller");
    const start = p.clone(),
      input = new T.Vector3(x, 0, z).clampLength(0, 1);
    const wasGrounded = grounded;
    const manual = jump && !held;
    held = jump;
    const auto = !!(grounded && !manual && assist && input.dot(velocity) > 1.5 && clearHurdle());
    const launched = grounded && (auto || manual);
    if (launched) {
      grounded = false;
      vy = jumpSpeed;
    }
    let s = velocity.length();
    if (input.lengthSq() > 1e-8) {
      if (grounded)
        velocity.lerp(input.clone().normalize().multiplyScalar(s), Math.min(dt * friction, 1));
      velocity
        .addScaledVector(input, dt * acceleration * (grounded ? 1 : airControl))
        .clampLength(0, speed);
    } else if (grounded) {
      velocity.setLength(Math.max(0, s - (friction * s + braking) * dt));
    }
    const n = Math.max(1, Math.ceil((velocity.length() * dt) / (r * 0.2)));
    const sub = dt / n;
    for (let i = 0; i < n; i++) {
      if (!grounded) {
        const dy = vy * sub - 0.5 * gravity * sub * sub;
        vy = Math.max(-49, vy - gravity * sub);
        const end = p.clone().addScaledVector(up, dy);
        const contact = test(p, end);
        p.copy(contact?.position ?? end);
        if (contact) {
          if (dy < 0 && contact.normal.y >= minFloorY) grounded = true;
          vy = 0;
        }
      }
      horizontal(velocity.clone().multiplyScalar(sub));
    }
    const actual = Math.hypot(p.x - start.x, p.z - start.z) / dt;
    return {
      position: p.clone(),
      speed: actual,
      vy,
      grounded,
      auto,
      launched,
      landed: !wasGrounded && grounded,
      blocked: input.lengthSq() > 0.01 && actual < 0.01,
    };
  }
  return {
    step,
    reset,
    clearHurdle,
    get position() {
      return p.clone();
    },
    get grounded() {
      return grounded;
    },
  };
}

// Layer this on bindMotion after restoring and sampling a fresh local pose.
// Keep a separate instance per actor. The rig's parent is upright, unit-scale.
export function terrainLegs(
  T,
  rig,
  terrain,
  { sole = 0.09, minFloorY = Math.SQRT1_2, shoe = null, balance = 0 } = {},
) {
  if (!Number.isFinite(sole) || sole <= 0 || sole >= 0.45 || !(minFloorY > 0 && minFloorY <= 1))
    throw Error("Check sole and slope limit");
  if (!Number.isFinite(balance) || balance < 0 || balance > 1)
    throw Error("Balance must be in [0,1]");
  const { legs, hips } = rig;
  const v = () => new T.Vector3(),
    q = () => new T.Quaternion(),
    up = new T.Vector3(0, 1, 0);
  const world = (o) => o.getWorldPosition(v());
  const shift = v();
  let supportBias = 0,
    bank = 0,
    twist = 0,
    lastHeight = null,
    lastPosition = null;
  const previousForward = v();
  let pelvis = 0;
  let flat;
  if (shoe) {
    const { toe, heel, halfWidth, lead = 0, rest } = shoe;
    if (
      ![toe, heel, halfWidth, lead].every(Number.isFinite) ||
      toe <= 0 ||
      heel <= 0 ||
      halfWidth <= 0 ||
      Math.abs(lead) > 0.12 ||
      !Array.isArray(rest) ||
      rest.length !== 2 ||
      rest.some(
        (r) =>
          !Array.isArray(r) ||
          r.length !== 4 ||
          !r.every(Number.isFinite) ||
          Math.hypot(...r) < 0.9,
      )
    )
      throw Error(
        "Expected positive shoe dimensions, lead in seconds and two flat foot quaternions",
      );
    flat = rest.map((r) => q().fromArray(r).normalize());
  }
  const records = legs.map(() => ({
    normal: up.clone(),
    anchor: null,
    weight: 0,
    raw: 0,
    error: 0,
  }));
  function support(p, position) {
    const g = terrain.ground(v().set(p.x, position.y, p.z), 0.29, 0.4);
    return g && g.normal.y >= minFloorY ? g : null;
  }
  function shoeFloor(i, rotation, goal, position, height) {
    const { toe, heel, halfWidth } = shoe;
    const transform = rotation.clone().multiply(flat[i].clone().invert());
    // Test the rotated shoe, including the leading corners during swing.
    for (const z of [-heel - 0.008, 0, toe * 0.52, toe * 0.73, toe * 0.85, toe + 0.012]) {
      for (const x of [-halfWidth, halfWidth]) {
        const off = v().set(x, -sole, z).applyQuaternion(transform);
        const ground = support(off.clone().add(goal), position);
        if (ground) height = Math.max(height, ground.point.y - off.y + 0.002);
      }
    }
    return height;
  }
  // Express support points relative to the ankle in the flat +Z shoe frame.
  // The centre ray chooses a tread. If a lip crosses the sole, search nearby
  // for a flat landing instead of rotating the boot across two different steps.
  function footprint(a, i, base, leg, position, forward, s, lift) {
    const { toe, heel, lead = 0 } = shoe;
    const at = (p) => support(p, position);
    const weight = s.profile.plant * (1 - smooth(0.047, 0.128, lift));
    const radius = Math.min(0.36, 0.18 + toe);
    if (
      a.anchor &&
      (lift > 0.12 ||
        Math.hypot(base.x - a.anchor.x, base.z - a.anchor.z) > radius + (balance ? 0.09 : 0) ||
        a.axis.dot(forward) < (balance ? -0.1 : 0.58))
    ) {
      a.anchor = null;
      a.released = true;
    }
    if (lift > 0.12 || s.speed < 0.04) a.released = false;
    const heading = q().setFromAxisAngle(up, s.yaw);
    const raw = leg.foot.getWorldQuaternion(q());
    // Blend stride lead in early on the forward swing. Do not pull the
    // trailing foot toward a new tread while it is still lifting away.
    const reserve = smooth(0.05, 0.15, s.speed * lead);
    const startLift = 0.245 + 0.095 * reserve;
    const approach =
      !a.anchor && !a.released && base.clone().sub(position).dot(forward) > -0.1 - 0.2 * reserve;
    // Reserve leg reach for the end of an uphill stance. Sample the grade
    // at the uncorrected landing, then let the tread search reject edges.
    let bias = clamp(s.speed * lead, -0.21, 0.21);
    if (!a.anchor && !a.released && reserve > 0 && lift < startLift) {
      const ground = at(base.clone().addScaledVector(forward, bias));
      if (ground)
        bias +=
          reserve *
          Math.min(0.115, bias * 0.71) *
          smooth(0.035, 0.225, -ground.normal.dot(forward));
    }
    let landing;
    if (!a.anchor && !a.released && lift < 0.128 && s.profile.plant > 0.25) {
      const preferred = base.clone().addScaledVector(forward, bias);
      let best = Infinity;
      for (const d of [
        0,
        0.04,
        -0.04,
        0.08,
        -0.08,
        0.12,
        -0.12,
        0.16,
        -0.16,
        ...(balance ? [0.2, -0.2, 0.24, -0.24] : []),
      ]) {
        const pivot = preferred.clone().addScaledVector(forward, d);
        const g = at(pivot);
        if (!g) continue;
        let cost = Math.abs(d) + 0.15 * Math.abs(g.point.y - position.y);
        for (const edge of [
          toe + 0.012,
          -heel - 0.012 - (balance ? sole * Math.max(0, g.normal.dot(forward)) : 0),
        ]) {
          const f = at(pivot.clone().addScaledVector(forward, edge));
          if (!f) cost += 0.4;
          else if (Math.abs(f.point.clone().sub(g.point).dot(g.normal)) > 0.024)
            cost += balance ? 0.35 : 0.24;
          else if (g.normal.dot(f.normal) < 0.98)
            cost += balance && g.normal.dot(forward) > 0.05 ? 0.12 : 0.075;
        }
        if (cost < best) {
          best = cost;
          landing = pivot;
        }
        if (cost < 0.04) break;
      }
    }
    if (landing && lift < 0.046) {
      a.anchor = landing;
      a.axis = forward.clone();
      a.turn = heading.clone();
    }
    const goal = base.clone();
    if (a.anchor) goal.lerp(a.anchor, weight);
    else {
      if (landing) goal.lerp(landing, weight);
      if (approach)
        goal.addScaledVector(
          forward,
          bias * (s.profile.plant * (1 - smooth(0.047, startLift, lift)) - weight),
        );
    }
    const g = at(goal);
    if (!g) {
      a.anchor = null;
      a.weight = 0;
      return null;
    }
    a.weight = weight;
    const target = q()
      .setFromUnitVectors(up, g.normal)
      .multiply(a.anchor ? a.turn : heading)
      .multiply(flat[i]);
    const rotation = raw.slerp(target, weight);
    const height = shoeFloor(i, rotation, goal, position, g.point.y + sole);
    a.raw = base.y - height;
    goal.y = base.y + (height - base.y) * (height > base.y ? s.profile.plant : weight);
    return { goal, height, rotation };
  }
  function release() {
    lastHeight = lastPosition = null;
    supportBias = bank = twist = 0;
    shift.set(0, 0, 0);
    pelvis = 0;
    for (const a of records) {
      a.anchor = null;
      a.released = false;
      a.normal.copy(up);
      a.weight = a.raw = a.error = 0;
    }
  }
  function solve({ dt, position, grounded }, s) {
    if (!(dt > 0 && Number.isFinite(dt))) throw Error("Expected positive seconds");
    const plant = s.profile.plant;
    if (!grounded || !plant) {
      release();
      return records;
    }
    const forward = new T.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw));
    let drop = 0,
      reachLimit = 0;
    const blend = 1 - Math.exp(-23 * dt);
    const goals = legs.map((leg, i) => {
      const a = records[i],
        base = world(leg.foot),
        lift = base.y - position.y - sole;
      a.raw = a.error = 0;
      let goal, height, rotation;
      if (shoe) {
        const contact = footprint(a, i, base, leg, position, forward, s, lift);
        if (!contact) return null;
        ({ goal, height, rotation } = contact);
      } else {
        a.weight = plant * (1 - smooth(0.02, 0.12, lift));
        if (
          a.anchor &&
          (lift > 0.06 || Math.hypot(base.x - a.anchor.x, base.z - a.anchor.z) > 0.16)
        )
          a.anchor = null;
        goal = base.clone();
        if (a.anchor) goal.lerp(a.anchor, a.weight);
        goal.y = position.y;
        const g = terrain.ground(goal);
        if (!g || g.normal.y < minFloorY) {
          a.anchor = null;
          a.normal.copy(up);
          a.weight = 0;
          return null;
        }
        a.normal.lerp(g.normal, blend).normalize();
        height = g.point.y + sole;
        a.raw = base.y - height;
        if (!a.anchor && lift < 0.032 && a.weight > 0.25) a.anchor = base.clone();
        rotation = q()
          .slerp(q().setFromUnitVectors(up, a.normal), a.weight)
          .multiply(leg.foot.getWorldQuaternion(q()));
        goal.y = base.y + (height - base.y) * (height > base.y ? plant : a.weight);
      }
      const thigh = world(leg.thigh),
        knee = world(leg.knee);
      const reach = thigh.distanceTo(knee) + knee.distanceTo(base) - 0.0008;
      const vertical = Math.sqrt(
        Math.max(0, reach * reach - (thigh.x - goal.x) ** 2 - (thigh.z - goal.z) ** 2),
      );
      reachLimit = Math.min(reachLimit, (goal.y + vertical - thigh.y) * a.weight);
      drop = Math.min(drop, (goal.y - base.y) * a.weight);
      return { goal, height, rotation, thigh, reach };
    });
    // Load the supporting side, then roll and yaw the pelvis over the
    // measured thigh axis. Keep the unmodified clip's foot goals in world space.
    const bias = v();
    const strength = balance * plant;
    let anticipate = 0;
    const root = world(hips);
    if (balance) {
      const side = v().crossVectors(up, forward);
      const movement = lastPosition ? position.clone().sub(lastPosition) : v();
      movement.y = 0;
      const speed = movement.length() / dt;
      const moving = smooth(0.08, 1.6, speed);
      // Start lowering the pelvis during a downhill approach.
      if (speed > 0.15) {
        const dir = movement.clone().normalize();
        const ahead = support(
          position.clone().addScaledVector(dir, Math.min(0.52, speed * 0.18)),
          position,
        );
        if (ahead) anticipate = clamp(position.y - ahead.point.y, 0, 0.15) * 0.87 * moving;
      }
      const angle = lastPosition
        ? Math.atan2(-previousForward.dot(side), previousForward.dot(forward))
        : 0;
      lastPosition = position.clone();
      previousForward.copy(forward);
      const w = 1 - Math.exp(-16 * dt);
      let load = 0,
        split = 0;
      for (const [i, g] of goals.entries()) {
        if (!g) continue;
        const sign = Math.sign(g.thigh.clone().sub(root).dot(side));
        load += sign * records[i].weight;
        split += sign * g.goal.clone().sub(root).dot(forward);
      }
      supportBias += w * (clamp(load, -1, 1) * moving - supportBias);
      bank += w * (clamp((angle * speed) / (dt * 13), -1, 1) * moving - bank);
      twist += w * (clamp(split / 0.65, -1, 1) * moving - twist);
      bias.copy(side).multiplyScalar((0.031 * supportBias + 0.08 * bank) * strength);
      const tilt = q().setFromAxisAngle(forward, (0.05 * supportBias - 0.08 * bank) * strength);
      const turn = q().setFromAxisAngle(up, -0.067 * twist * strength);
      const pose = hips.getWorldQuaternion(q());
      hips.quaternion.copy(
        hips.parent.getWorldQuaternion(q()).invert().multiply(turn).multiply(tilt).multiply(pose),
      );
      reachLimit = 0;
      goals.forEach((g, i) => {
        if (!g) return;
        g.thigh = world(legs[i].thigh).add(bias);
        const offset = g.goal.clone().sub(g.thigh);
        const planar = Math.max(
          0,
          Math.hypot(offset.x, offset.z) - (shoe ? g.reach * 0.071 * strength : 0),
        );
        const vertical = Math.sqrt(Math.max(0, g.reach * g.reach - planar ** 2));
        reachLimit = Math.min(reachLimit, (offset.y + vertical) * records[i].weight);
      });
    }
    pelvis +=
      blend *
      (clamp(
        Math.min(drop * 0.82, -anticipate * strength) - s.compression * s.profile.load,
        -0.19,
        0,
      ) -
        pelvis);
    // Ease recovery in world space so a step up cannot add its full height
    // to the same frame as a knee release.
    if (balance && lastHeight !== null) {
      const rawHeight = root.y + pelvis;
      const filtered = lastHeight + (rawHeight - lastHeight) * (1 - Math.exp(-13 * dt));
      pelvis += strength * clamp(filtered - rawHeight, -0.13, 0.06);
      pelvis = clamp(Math.min(pelvis, -anticipate * strength * 0.82), -0.21, 0.035);
    }
    pelvis = Math.min(pelvis, Math.max(shoe ? -0.21 : -0.17, reachLimit));
    lastHeight = root.y + pelvis;
    // Project the hip onto the planted legs' reachable discs without moving
    // the gameplay capsule. Decay the correction as each foot releases.
    if (shoe) {
      shift.multiplyScalar(1 - blend);
      goals.forEach((g, i) => {
        if (!g || records[i].weight <= 0.25) return;
        const { thigh, reach } = g;
        const delta = g.goal.clone().sub(thigh);
        const dy = delta.y - pelvis;
        const allowed = Math.sqrt(Math.max(0, reach * reach - dy * dy));
        delta.y = 0;
        delta.sub(shift);
        const distance = delta.length();
        if (distance > allowed)
          shift
            .addScaledVector(delta, (records[i].weight * (distance - allowed)) / distance)
            .clampLength(0, reach * 0.09);
      });
    }
    hips.position.add(
      up
        .clone()
        .multiplyScalar(pelvis)
        .add(shift)
        .add(bias)
        .applyQuaternion(hips.parent.getWorldQuaternion(q()).invert()),
    );
    goals.forEach((g, i) => {
      if (!g) return;
      const leg = legs[i];
      rig.pin(leg, g.goal, forward);
      // A leg at full extension can pull a trailing toe across a riser
      // even though the requested ankle goal was clear. Re-test once.
      const actual = world(leg.foot);
      if (shoe && Math.hypot(actual.x - g.goal.x, actual.z - g.goal.z) > 0.002) {
        const y = shoeFloor(i, g.rotation, actual, position, actual.y);
        if (y > actual.y + 0.001) {
          actual.y += (y - actual.y) * plant;
          rig.pin(leg, actual, forward);
        }
      }
      leg.foot.quaternion.copy(
        leg.foot.parent.getWorldQuaternion(q()).invert().multiply(g.rotation),
      );
      records[i].error = world(leg.foot).y - g.height;
    });
    return records;
  }
  return { solve, release, records };
}
