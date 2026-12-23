// Coordinates in metres, Y up, +Z forward. No scene, input or network ownership.
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (x) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
const angle = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const ranges = {
  stride: [0.75, 1.25],
  cadence: [0.75, 1.3],
  armSwing: [0, 1.6],
  lean: [-8, 18],
  bank: [0, 18],
  load: [0, 0.13],
  turnRate: [2, 14],
  plant: [0, 1],
  clearance: [0.03, 0.24],
  maxHurdle: [0.05, 0.55],
};
export const defaults = Object.freeze({
  stride: 1,
  cadence: 1,
  armSwing: 1,
  lean: 5,
  bank: 8,
  load: 0.064,
  turnRate: 7,
  plant: 0.92,
  clearance: 0.09,
  maxHurdle: 0.34,
});
export function profile(input = {}) {
  if (!input || Array.isArray(input) || typeof input !== "object")
    throw Error("Expected a motion profile object");
  for (const [k, v] of Object.entries(input)) {
    if (!Object.hasOwn(ranges, k)) throw Error("Unknown motion setting " + k);
    const [lo, hi] = ranges[k];
    if (!Number.isFinite(v) || v < lo || v > hi) throw Error(k + " must be in " + lo + "…" + hi);
  }
  return { ...defaults, ...input };
}

// Called each update with the next solid along the current path. The host
// validates headroom and the landing. Missing terrain or a failed sweep blocks it.
export function hurdle(p, hit, speed, flight, clear) {
  if (
    !hit ||
    !Array.isArray(flight) ||
    speed <= 0 ||
    !Number.isFinite(speed) ||
    typeof clear !== "function"
  )
    return null;
  const { distance, height, depth, landing } = hit;
  const [up, down] = flight;
  if (
    ![distance, height, depth, landing, up, down].every(Number.isFinite) ||
    up < 0 ||
    down <= up ||
    distance <= 0 ||
    height <= 0 ||
    height > p.maxHurdle ||
    depth <= 0 ||
    Math.abs(landing) > 0.04
  )
    return null;
  const reach = speed * (down - up);
  const lead = (up + down) * speed * 0.5 - depth * 0.5;
  if (
    depth + 0.44 > reach ||
    distance > lead ||
    distance < lead - Math.min(0.19, (reach - depth) * 0.22)
  )
    return null;
  const plan = { takeoff: up, contact: down, distance: speed * down, apex: height + p.clearance };
  return clear(plan) === true ? plan : null;
}

// Keep host travel authoritative. Advance by measured distance, so the host
// can reject or clip a movement without advancing the feet through the wall.
export function controller(settings = {}) {
  let p = profile(settings),
    goal = p,
    yaw,
    phase = 0,
    turn = 0,
    look = 0,
    brake = 0,
    prev = 0,
    remaining = 0;
  return {
    tune(patch, seconds = 0.28) {
      if (!Number.isFinite(seconds) || seconds < 0) throw Error("Invalid blend time");
      goal = profile({ ...goal, ...patch });
      remaining = seconds;
      if (!seconds) p = goal;
    },
    get settings() {
      return { ...p };
    },
    reset(heading, start = 0) {
      if (!Number.isFinite(heading) || !(start >= 0 && start < 1) || !Number.isFinite(start))
        throw Error("Invalid heading or cycle phase");
      yaw = heading;
      phase = start;
      turn = look = brake = prev = 0;
    },
    get speedScale() {
      return p.cadence * p.stride;
    },
    update({ dt, speed, heading, cycle, run = 0, air = 0, landing = 0 }) {
      if (
        ![dt, speed, heading, cycle, run, air, landing].every(Number.isFinite) ||
        cycle <= 0 ||
        dt <= 0 ||
        speed < 0
      )
        throw Error("Use finite seconds, m/s, radians and positive cycle length");
      if (remaining > 0) {
        const w = Math.min(1, dt / remaining);
        p = Object.fromEntries(Object.keys(p).map((k) => [k, p[k] + w * (goal[k] - p[k])]));
        remaining = Math.max(0, remaining - dt);
      }
      yaw ??= heading;
      const d = angle(heading - yaw);
      const delta = clamp(d * (1 - Math.exp(-dt * 15)), -p.turnRate * dt, p.turnRate * dt);
      yaw += delta;
      const filter = 1 - Math.exp(-dt * 13);
      look += (clamp(d, -0.72, 0.72) - look) * filter;
      turn += (clamp(delta / dt / 5, -1, 1) - turn) * filter;
      brake += (clamp((prev - speed) / dt / 9) - brake) * filter;
      prev = speed;
      phase = (phase + (speed * dt) / (cycle * p.stride)) % 1;
      const profile = { ...p };
      return {
        phase,
        yaw,
        turn,
        look,
        speed,
        run: clamp(run),
        air: clamp(air),
        compression: clamp(0.85 * Math.abs(turn) + 0.6 * brake + landing),
        profile,
      };
    },
  };
}

// Pass the same Three namespace as the loader. Override individual bindings
// with node names or objects for other rigs. Call after sampling a fresh pose.
export function bindMotion(T, root, bindings = {}) {
  const v = () => new T.Vector3(),
    q = () => new T.Quaternion();
  const get = (id, a, b) => {
    const name = bindings[id];
    const n = name
      ? typeof name === "string"
        ? root.getObjectByName(name)
        : name
      : root.getObjectByName(a) || root.getObjectByName(b);
    if (!n) throw Error("Missing motion joint " + id + " (" + a + " or " + b + ")");
    return n;
  };
  const hips = get("hips", "J_Bip_C_Hips", "root"),
    spine = get("spine", "c_spine1", "J_Bip_C_Spine"),
    head = get("head", "c_head", "J_Bip_C_Head");
  const legs = ["l", "r"].map((s) => {
    const bone = (k, a, b) => get(s + k, s + "_" + a, "J_Bip_" + s.toUpperCase() + "_" + b);
    return {
      thigh: bone("Thigh", "upleg", "UpperLeg"),
      knee: bone("Knee", "lowleg", "LowerLeg"),
      foot: bone("Foot", "foot", "Foot"),
      arm: bone("Arm", "uparm", "UpperArm"),
      wrist: bone("Wrist", "wrist", "Hand"),
      sign: s === "l" ? 1 : -1,
    };
  });
  const world = (b) => b.getWorldPosition(v());
  const spin = (bone, axis, rad) => {
    const localAxis = axis.clone().applyQuaternion(bone.parent.getWorldQuaternion(q()).invert());
    bone.quaternion.premultiply(q().setFromAxisAngle(localAxis, rad));
  };
  const aim = (bone, child, end) => {
    const o = world(bone),
      parent = bone.parent.getWorldQuaternion(q());
    const delta = q().setFromUnitVectors(
      world(child).sub(o).normalize(),
      end.clone().sub(o).normalize(),
    );
    bone.quaternion
      .premultiply(parent.clone().invert().multiply(delta).multiply(parent))
      .normalize();
  };
  function pin(leg, target, front) {
    const { thigh, knee, foot } = leg;
    const a = world(thigh),
      b = world(knee),
      c = world(foot);
    const rotation = foot.getWorldQuaternion(q());
    const u = a.distanceTo(b),
      l = b.distanceTo(c);
    const axis = target.clone().sub(a);
    const d = clamp(axis.length(), Math.abs(u - l) + 0.001, u + l - 0.0002);
    axis.normalize();
    const t = (u * u - l * l + d * d) / (2 * d);
    const pole = b.clone().sub(a);
    pole.addScaledVector(axis, -pole.dot(axis));
    const preferred = front.clone().addScaledVector(axis, -front.dot(axis)).normalize();
    pole.addScaledVector(preferred, 0.045).normalize();
    const joint = a
      .clone()
      .addScaledVector(axis, t)
      .addScaledVector(pole, Math.sqrt(Math.max(0, u * u - t * t)));
    aim(thigh, knee, joint);
    aim(knee, foot, a.addScaledVector(axis, d));
    foot.quaternion.copy(foot.parent.getWorldQuaternion(q()).invert().multiply(rotation));
  }
  function release() {
    for (const l of legs) {
      l.lock = null;
      l.last = null;
    }
  }
  release();
  // Sparse clips may leave channels untouched. Restore them before the next mixer pass.
  const affected = [hips, spine, head, ...legs.flatMap((l) => [l.thigh, l.knee, l.foot, l.arm])];
  const saved = affected.map(() => [v(), q()]);
  let dirty = false;
  function restore() {
    if (!dirty) return;
    affected.forEach((n, i) => {
      n.position.copy(saved[i][0]);
      n.quaternion.copy(saved[i][1]);
    });
    dirty = false;
  }
  function savePose() {
    affected.forEach((n, i) => {
      saved[i][0].copy(n.position);
      saved[i][1].copy(n.quaternion);
    });
    dirty = true;
  }
  return {
    savePose,
    legs,
    hips,
    spine,
    pin,
    release,
    restore,
    apply(s, { groundAt = () => 0, arms = true, torso = true, sole = 0.09, lift = 0 } = {}) {
      savePose();
      const p = s.profile,
        rad = Math.PI / 180;
      const forward = new T.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw));
      const right = new T.Vector3(forward.z, 0, -forward.x);
      const up = new T.Vector3(0, 1, 0);
      const moving = ease(s.speed / 0.85),
        load = p.load * s.compression * (1 - s.air);
      const offsets = legs.map((l) => world(l.foot));
      hips.position.y += lift - load;
      if (torso) {
        spin(
          spine,
          right,
          (p.lean * (0.4 + 0.6 * s.run) * moving + 9 * s.compression + 6 * s.air) * rad,
        );
        spin(spine, forward, -p.bank * s.turn * rad);
        spin(spine, up, s.look * 0.34);
        spin(head, up, s.look * 0.42);
        spin(head, right, -p.lean * 0.48 * rad * moving);
      }
      for (const [i, l] of legs.entries()) {
        if (arms) {
          const swing = world(l.wrist).sub(world(l.arm)).dot(forward);
          spin(l.arm, right, -clamp(swing, -0.44, 0.44) * (p.armSwing - 1) * 1.65 * moving);
          spin(l.arm, forward, l.sign * (0.13 * s.compression + 0.22 * s.air));
        }
        const base = offsets[i],
          ground = groundAt(base.x, base.z);
        if (s.air > 0.03) {
          // Tuck the heels during clearance. The stock airborne pose supplies the leading knee.
          spin(l.thigh, right, -0.24 * s.air);
          spin(l.knee, right, 0.49 * s.air);
        }
        if (!Number.isFinite(ground) || s.air > 0.03) {
          l.lock = null;
          l.last = null;
          continue;
        }
        const high = base.y - ground - sole;
        const rising = l.last != null && base.y - l.last > 0.009;
        l.last = base.y;
        if (l.lock && (high > 0.064 || base.distanceTo(l.lock) > 0.21 || (rising && high > 0.03)))
          l.lock = null;
        if (!l.lock && high < 0.029 && !rising) l.lock = base.clone();
        const target = base.clone();
        if (l.lock) {
          const slide = base.clone().sub(l.lock);
          slide.y = 0;
          if (slide.length() > 0.115) l.lock.addScaledVector(slide, 1 - 0.115 / slide.length());
          const w = p.plant * (1 - ease((high - 0.015) / 0.052));
          target.x += (l.lock.x - base.x) * w;
          target.z += (l.lock.z - base.z) * w;
        }
        target.y += clamp(-high, 0, 0.055) * p.plant;
        if (load || target.distanceToSquared(base) > 1e-9) pin(l, target, forward);
      }
      root.updateMatrixWorld(true);
    },
  };
}

// Write paired .bones and .bin files outside the render loop. Use the same
// named hierarchy on import. The parent group owns travel, never a skin joint.
export function recorder(nodes, rate = 30) {
  const names = nodes.map((n) => n.name);
  if (
    !nodes.length ||
    nodes.length > 2048 ||
    !Number.isFinite(rate) ||
    new Set(names.map((n) => n.toLowerCase())).size !== nodes.length ||
    names.some((n) => !n || /[\r\n]/.test(n)) ||
    !(rate > 0 && rate <= 240)
  )
    throw Error("Invalid bone list or sample rate");
  const rows = [],
    width = 4 + nodes.length * 7;
  return {
    capture(group) {
      const row = new Float32Array(width);
      group.position.toArray(row);
      row[3] = group.rotation.y;
      nodes.forEach((n, i) => {
        n.position.toArray(row, 4 + i * 7);
        n.quaternion.toArray(row, 7 + i * 7);
      });
      if (!row.every(Number.isFinite)) throw Error("Invalid pose");
      rows.push(row);
    },
    finish() {
      if (!rows.length) throw Error("Empty take");
      const data = new Float32Array(rows.length * width);
      rows.forEach((r, i) => data.set(r, i * width));
      return { bones: ["CM1 " + rate, ...names].join("\n"), data };
    },
  };
}

// Generate from a validated JSON profile at build time. No runtime parser needed.
export function profileHeader(input) {
  const p = profile(input);
  return [
    "#pragma once",
    '#include "CharacterMotion.h"',
    "namespace CharacterMotion {",
    "inline constexpr Profile Configured{",
    ...Object.keys(defaults).map((k) => "  " + p[k] + ", // " + k),
    "};",
    "}",
    "",
  ].join("\n");
}
