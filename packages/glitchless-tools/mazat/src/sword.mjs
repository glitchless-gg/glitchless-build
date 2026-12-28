// A planted two-hand action for a normalized VRM. Angles are radians, time
// is seconds. Keep the gameplay clock and hit decisions in the host game.
// Each key is [blade yaw, elevation, turn, sink, side, lift, reach].
// Positions are fractions of the leg length (sink) or arm length (the rest).
const guard = [1.4, -0.12, -0.12, 0.15, 0.05, -0.53, 0.73];
export const swordProfiles = {
  parry: {
    draw: [1.88, -0.21, -0.56, 0.215, 0.32, -0.52, 0.57],
    hit: [-0.91, 0.43, 0.6, 0.235, -0.14, -0.17, 0.86],
    finish: [-1.38, 0.55, 0.81, 0.19, -0.37, 0.04, 0.64],
    windup: 0.065,
    cut: 0.14,
    hold: 0.12,
    follow: 0.15,
    recover: 0.46,
  },
  slash: {
    draw: [1.76, 0.68, -0.63, 0.17, 0.34, 0.07, 0.59],
    hit: [-0.38, 0.08, 0.38, 0.23, 0, -0.29, 0.9],
    finish: [-1.59, -0.23, 0.8, 0.25, -0.33, -0.57, 0.66],
    windup: 0.24,
    cut: 0.16,
    hold: 0.035,
    follow: 0.16,
    recover: 0.44,
  },
};
const clamp = (n, lo = 0, hi = 1) => Math.min(Math.max(n, lo), hi);
const ease = (t) => t * t * (3 - 2 * t);
const blend = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

export function swordAction(profile = "parry", overrides = {}) {
  if (!Object.hasOwn(swordProfiles, profile)) throw Error("Select parry or slash.");
  const p = { guard, ...swordProfiles[profile], ...overrides };
  for (const key of ["guard", "draw", "hit", "finish"]) {
    if (!Array.isArray(p[key]) || p[key].length !== 7 || !p[key].every(Number.isFinite))
      throw Error("Provide seven finite values for " + key + ".");
  }
  for (const key of ["windup", "cut", "hold", "follow", "recover"]) {
    if (!Number.isFinite(p[key]) || p[key] < (key === "hold" ? 0 : 0.001))
      throw Error("Invalid sword timing for " + key + ".");
  }
  const contact = p.windup + p.cut,
    release = contact + p.hold;
  const end = release + p.follow,
    duration = end + p.recover;
  function sample(time, brace = 0) {
    // Before input a threat can load the guard, without starting a swing.
    if (time < p.windup)
      return blend(p.guard, p.draw, brace + (1 - brace) * ease(clamp(time / p.windup)));
    if (time < contact) {
      const t = (time - p.windup) / p.cut;
      // Hips lead the blade. Accelerate into contact before hit stop.
      const key = blend(p.draw, p.hit, t * t * (1.85 - 0.85 * t));
      key[2] = p.draw[2] + (p.hit[2] - p.draw[2]) * ease(clamp(t * 1.25));
      return key;
    }
    if (time < release) return p.hit;
    if (time < end) return blend(p.hit, p.finish, 1 - (1 - (time - release) / p.follow) ** 3);
    const t = clamp((time - end) / p.recover);
    const key = blend(p.finish, p.guard, ease(t));
    key[1] += 0.32 * Math.sin(Math.PI * t) ** 2;
    return key;
  }
  return { contact, release, duration, sample };
}

// Solve in actor space. Preserve bone lengths and the end orientation instead
// of translating joints. A pole on the bend side avoids elbow/knee flips.
export function createSwordRig(T, { hero, vrm, trim }, weapon, options = {}) {
  const { grip = 0, spacing = 0.145, roll = 0, stance = 0.38, stagger = 0.22 } = options;
  if (![grip, spacing, roll, stance, stagger].every(Number.isFinite) || spacing <= 0)
    throw Error("Check sword handle offsets and stance.");
  const v = (x, y, z) => new T.Vector3(x, y, z);
  const q = () => new T.Quaternion();
  const bone = (name) => vrm.humanoid.getNormalizedBoneNode(name);
  const raw = (name) => vrm.humanoid.getRawBoneNode(name);
  const at = (node) => hero.worldToLocal(node.getWorldPosition(v()));
  const orient = (node) =>
    hero.getWorldQuaternion(q()).invert().multiply(node.getWorldQuaternion(q()));
  const setRotation = (node, rotation) =>
    node.quaternion.copy(orient(node.parent).invert().multiply(rotation));
  const up = v(0, 1, 0);
  function aim(node, child, target) {
    const base = at(node);
    const delta = q().setFromUnitVectors(
      at(child).sub(base).normalize(),
      target.clone().sub(base).normalize(),
    );
    setRotation(node, delta.multiply(orient(node)));
  }
  function chain(start, mid, end) {
    const a = at(start).distanceTo(at(mid)),
      b = at(mid).distanceTo(at(end));
    // Start from the same rest axes each time. Repeated swings otherwise
    // accumulate twist on the two bones even though their endpoints agree.
    const restStart = start.quaternion.clone(),
      restMid = mid.quaternion.clone();
    function solve(target, pole, rotation) {
      start.quaternion.copy(restStart);
      mid.quaternion.copy(restMid);
      const origin = at(start),
        axis = target.clone().sub(origin);
      const distance = clamp(axis.length(), Math.abs(a - b) + 0.00001, a + b - 0.00001);
      axis.normalize();
      const along = (a * a - b * b + distance * distance) / (2 * distance);
      const offset = Math.sqrt(Math.max(0, a * a - along * along));
      const bend = pole.addScaledVector(axis, -pole.dot(axis)).normalize();
      aim(start, mid, origin.addScaledVector(axis, along).addScaledVector(bend, offset));
      aim(mid, end, target);
      setRotation(end, rotation);
    }
    return { length: a + b, solve };
  }
  const hips = bone("hips"),
    rest = hips.position.clone();
  const sides = ["right", "left"].map((name, index) => {
    const sign = index ? 1 : -1;
    const joint = (part) => bone(name + part);
    const foot = joint("Foot"),
      hand = joint("Hand"),
      shoulder = joint("UpperArm");
    const leg = chain(joint("UpperLeg"), joint("LowerLeg"), foot);
    const arm = chain(shoulder, joint("LowerArm"), hand);
    const ankle = at(foot);
    ankle.x = sign * stance * leg.length;
    ankle.z = -sign * stagger * leg.length;
    const boot = q().setFromAxisAngle(up, sign * 0.29);
    const palm = v(sign * arm.length * 0.135, -arm.length * 0.05, 0);
    const rawHand = raw(name + "Hand");
    const socket = rawHand.worldToLocal(hero.localToWorld(at(hand).add(palm)));
    const anchors = [raw(name + "Foot"), raw(name + "Toes")].filter(Boolean);
    for (const finger of ["Index", "Middle", "Ring", "Little"]) {
      for (const part of ["Proximal", "Intermediate", "Distal"]) {
        const knuckle = joint(finger + part);
        if (knuckle) knuckle.rotation.z = -sign * (part === "Distal" ? 0.73 : 1.19);
      }
    }
    return {
      sign,
      shoulder,
      arm,
      leg,
      ankle,
      boot,
      palm,
      socket,
      rawHand,
      anchors,
      offset: grip - (index * spacing) / weapon.scale.y,
    };
  });
  const length = sides[0].arm.length;
  const markers = sides.flatMap((s) => s.anchors);
  const world = (b) => b.getWorldPosition(v());
  const palmWorld = (s) => s.rawHand.localToWorld(s.socket.clone());
  const handle = (s) => weapon.localToWorld(v(0, s.offset, 0));
  const axis = () => weapon.getWorldQuaternion(q());
  // A socket on the real hand also follows the character outside an attack.
  sides[0].rawHand.add(weapon);
  trim?.cloth?.bindWeapon(weapon, options.cloth);
  let feet, lastBlade, report;
  function reset() {
    // Retain the last pre-input pose to catch a teleport on frame one.
    report = { foot: 0, grip: 0, arc: 0, step: 0, samples: 0 };
  }
  function update(dt, key, active = false) {
    const [yaw, pitch, turn, sink, side, lift, reach] = key;
    hips.position.copy(rest);
    hips.position.y -= sink * sides[0].leg.length;
    hips.position.x += turn * 0.051 * length;
    hips.rotation.set(0, turn * 0.43, 0);
    bone("spine").rotation.set(0.14 + sink * 0.32, turn * 0.34, -turn * 0.06);
    const chest = bone("chest") || bone("upperChest");
    if (chest) chest.rotation.y = turn * 0.23;
    const gaze = bone("neck") || bone("head");
    gaze.rotation.set(-0.17, -turn * 0.85, 0);
    for (const s of sides) s.leg.solve(s.ankle, v(s.sign * 0.68, 0, 1), s.boot);
    const dir = v(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    );
    const face = v().crossVectors(dir, up).normalize();
    const swordQ = q().setFromRotationMatrix(
      new T.Matrix4().makeBasis(face, dir, face.clone().cross(dir)),
    );
    swordQ.multiply(q().setFromAxisAngle(up, roll));
    const center = at(sides[0].shoulder)
      .lerp(at(sides[1].shoulder), 0.5)
      .addScaledVector(v(-side, lift, reach), length);
    // Solve both wrists around one handle. Bring the shared target in for
    // shorter arms rather than stretching a limb or detaching the rear hand.
    for (const s of sides) {
      s.origin = at(s.shoulder);
      const x = v(s.sign * 0.55, 0.62, 1).multiplyScalar(s.sign);
      x.addScaledVector(dir, -x.dot(dir)).normalize();
      s.rotation = q().setFromRotationMatrix(
        new T.Matrix4().makeBasis(x, dir.clone().cross(x), dir),
      );
      s.delta = dir
        .clone()
        .multiplyScalar((-s.sign * spacing) / 2)
        .sub(s.palm.clone().applyQuaternion(s.rotation));
    }
    for (let pass = 0; pass < 4; pass++)
      for (const s of sides) {
        const offset = center.clone().add(s.delta).sub(s.origin);
        const excess = offset.length() - s.arm.length * 0.985;
        if (excess > 0) center.addScaledVector(offset.normalize(), -excess);
      }
    for (const s of sides)
      s.arm.solve(center.clone().add(s.delta), v(s.sign * 0.82, -1, -0.38), s.rotation);
    vrm.update(dt);
    setRotation(weapon, swordQ);
    weapon.position
      .copy(sides[0].socket)
      .sub(v(0, grip * weapon.scale.y, 0).applyQuaternion(weapon.quaternion));
    trim?.(dt);
    if (!active || !feet) {
      feet = markers.map(world);
      lastBlade = up.clone().applyQuaternion(axis());
      reset();
    }
    markers.forEach((b, i) => {
      report.foot = Math.max(report.foot, world(b).distanceTo(feet[i]));
    });
    for (const s of sides) report.grip = Math.max(report.grip, palmWorld(s).distanceTo(handle(s)));
    const blade = up.clone().applyQuaternion(axis());
    const angle = (lastBlade.angleTo(blade) * 180) / Math.PI;
    report.arc += angle;
    report.step = Math.max(report.step, angle);
    if (angle > 0.1) report.samples++;
    lastBlade = blade;
    return report;
  }
  // Hand-local centres, independent of the mesh pivot. Unreal checks the
  // two real palm sockets against the hilt after skeletal evaluation.
  return { update, reset, palms: sides.map((s) => s.socket.toArray()) };
}

// Opt in only for the player in a one-button game. The host reports when
// its real input window is open. Build issues actual keys in a muted page.
export function swordCheck({ attack = "Space", start = "Space" } = {}) {
  const data = document.documentElement.dataset;
  data.mazatAttack = attack;
  data.mazatStart = start;
  return (stage, stats) => {
    if (stage === data.mazatSword) return;
    if (stage === "done") data.mazatStrike = JSON.stringify(stats);
    // Keep the completed sample through transitions to the next round.
    else if (stage === "swing" || stage === "start") delete data.mazatStrike;
    data.mazatSword = stage;
  };
}
