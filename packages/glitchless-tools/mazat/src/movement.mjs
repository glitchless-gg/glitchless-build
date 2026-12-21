import { smooth, pulse, eyesAt, cuffSpring, bindCuffs } from "./performance.mjs";

// Simulation runs independently of render rate. The upper-body layer keeps
// the stride and jump live. A stationary second strike can use the full body.
export const fps = 30;
export const blank = () => ({ x: 0, z: 0, run: false, jump: false, attack: false, kick: false });
export function pilot(profile, x = 0, z = 0) {
  return {
    profile,
    action: "jab",
    x,
    z,
    vx: 0,
    vz: 0,
    yaw: 0,
    time: 0,
    phase: 0,
    air: -1,
    strike: -1,
    jumpQueue: 0,
    hitQueue: 0,
    leg: false,
    lastJump: false,
    lastHit: false,
    kicks: false,
  };
}
export function simulate(p, input, dt) {
  const len = Math.hypot(input.x, input.z),
    norm = Math.max(1, len);
  const speed = input.run ? p.profile.runSpeed : p.profile.walkSpeed;
  const damping = 1 - Math.exp(-dt * (p.air >= 0 ? 8.5 : 16));
  p.vx += ((speed * input.x) / norm - p.vx) * damping;
  p.vz += ((speed * input.z) / norm - p.vz) * damping;
  p.x = Math.min(2.84, Math.max(-2.84, p.x + p.vx * dt));
  p.z = Math.min(2, Math.max(-2.08, p.z + p.vz * dt));
  if (len > 0.03) {
    const d = Math.atan2(input.x, input.z) - p.yaw;
    p.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-dt * 14));
  }
  if (input.jump && !p.lastJump) p.jumpQueue = 0.17;
  const strike = input.attack || input.kick;
  if (strike && !p.lastHit) {
    p.hitQueue = 0.18;
    p.kicks = !!input.kick;
  }
  p.lastJump = !!input.jump;
  p.lastHit = strike;
  const { walkSpeed, runSpeed, slots } = p.profile;
  if (p.air >= 0 && (p.air += dt) >= slots.jump.seconds) p.air = -1;
  if (p.strike >= 0 && (p.strike += dt) >= slots[p.action].seconds) p.strike = -1;
  if (p.jumpQueue > 0 && p.air < 0) {
    p.air = 0;
    p.jumpQueue = 0;
  }
  if ((p.hitQueue > 0 || strike) && p.strike < 0) {
    p.strike = 0;
    p.leg = (p.hitQueue > 0 ? p.kicks : !!input.kick) && p.air < 0;
    p.action =
      p.air >= 0
        ? slots.airAttack
          ? "airAttack"
          : "jab"
        : p.leg
          ? "kick"
          : len > 0.03 && slots.movingJab
            ? "movingJab"
            : "jab";
    p.hitQueue = 0;
  }
  p.jumpQueue -= dt;
  p.hitQueue -= dt;
  p.time += dt;
  const v = Math.hypot(p.vx, p.vz);
  const stride = smooth(0.02, walkSpeed * 0.92, v);
  const dash = smooth(walkSpeed, runSpeed, v);
  const cadence = (1 - dash) / slots.walk.seconds + dash / slots.run.seconds;
  p.phase = (p.phase + dt * stride * cadence) % 1;
  const jump = Math.max(0, p.air / slots.jump.seconds);
  const action = slots[p.action],
    attack = Math.max(0, p.strike / action.seconds);
  const leap = pulse(jump, 0, slots.jump.fadeIn, 1 - slots.jump.fadeOut, 1);
  const hit = pulse(attack, 0, action.fadeIn, 1 - action.fadeOut, 1);
  const low = hit * (1 - leap) * (action.legs + (action.movingLegs - action.legs) * stride);
  return { stride, dash, leap, hit, low, jump, attack };
}

// Resample normalized Mazat clips with the VRM runtime so the spring chains,
// rig rest offsets and finger rotations travel with the body.
export function bakeMotion(T, model, raw, clips, profile) {
  const get = (name) => model.humanoid.getNormalizedBoneNode(name);
  const pelvis = get("hips"),
    rest = pelvis.position.clone(),
    q = new T.Quaternion(),
    neutral = new T.Quaternion();
  const size = raw.length * 4 + 3;
  // The source kick was recorded in different footwear. Measure the
  // supporting sole in the target skin, leaving the airborne clips alone.
  const shoes = [],
    point = new T.Vector3();
  model.scene.traverse((o) => {
    if (
      !o.isSkinnedMesh ||
      ![o.material].flat().some((m) => /shoes|sandals|sneakers|boots/i.test(m.name))
    )
      return;
    const ids = o.geometry.index?.array;
    if (ids) shoes.push([o, [...new Set(ids)]]);
  });
  const result = [];
  const reset = [...new Set(Object.values(clips).flatMap((c) => c.bones))]
    .map(get)
    .filter(Boolean)
    .map((n) => [n, n.quaternion.clone()]);
  for (const [name, tuning] of Object.entries(profile.slots)) {
    // Keep partial authored tracks independent of the previous slot.
    for (const [n, base] of reset) n.quaternion.copy(base);
    const idle = clips.idle;
    for (const [j, key] of idle.bones.entries())
      get(key)
        ?.quaternion.fromArray(idle.data, 4 * j)
        .normalize();
    const clip = clips[name],
      track = clip.bones.map(get);
    const stride = (track.length + Number(clip.offset)) * 4;
    const count = Math.max(2, Math.round(clip.duration * (tuning.end - tuning.start) * fps) + 1);
    const buf = new Float32Array(count * size);
    for (let frame = -10; frame < count; frame++) {
      const u =
        (tuning.start + ((tuning.end - tuning.start) * Math.max(frame, 0)) / (count - 1)) *
        (clip.frames - 1);
      const a = Math.floor(u) * stride,
        b = Math.min(clip.data.length - stride, a + stride),
        mix = u % 1;
      for (let j = 0; j < track.length; j++) {
        const n = track[j];
        if (!n) continue;
        const bone = clip.bones[j];
        n.quaternion
          .fromArray(clip.data, a + j * 4)
          .slerp(q.fromArray(clip.data, b + j * 4), mix)
          .normalize();
        if (tuning.relaxLegs && /Leg$|Foot$|Toes$/.test(bone))
          n.quaternion.slerp(neutral, tuning.relaxLegs);
        if (bone.endsWith("UpperArm"))
          n.rotateZ((bone.startsWith("left") ? 1 : -1) * tuning.armSpread);
      }
      pelvis.position.copy(rest);
      if (clip.offset) {
        const dy = clip.data[a + stride - 3] * (1 - mix) + clip.data[b + stride - 3] * mix;
        pelvis.position.y += (dy * tuning.lift * rest.y) / 0.877;
      }
      model.update(1 / fps);
      model.scene.updateMatrixWorld(true);
      if (frame === -10) model.springBoneManager?.reset();
      if (frame < 0) continue;
      raw.forEach((node, i) => node.quaternion.toArray(buf, frame * size + i * 4));
      const end = (frame + 1) * size;
      model.humanoid.getRawBoneNode("hips").position.toArray(buf, end - 3);
      if (tuning.ground && shoes.length) {
        let sole = Infinity;
        for (const [mesh, ids] of shoes)
          for (const i of ids) {
            point.fromBufferAttribute(mesh.geometry.attributes.position, i);
            mesh.applyBoneTransform(i, point).applyMatrix4(mesh.matrixWorld);
            sole = Math.min(sole, point.y);
          }
        if (Number.isFinite(sole)) buf[end - 2] -= Math.max(-0.11, Math.min(0.22, sole + 0.016));
      }
    }
    result.push(count);
    for (const v of buf) result.push(v);
  }
  return new Float32Array(result);
}

export function mixer(T, model, raw, bank, profile, tailor = false) {
  const size = raw.length * 4 + 3,
    clips = {};
  const hips = model.humanoid.getRawBoneNode("hips");
  let cursor = 0;
  for (const name of Object.keys(profile.slots)) {
    const count = bank[cursor++];
    clips[name] = { count, start: cursor };
    cursor += count * size;
  }
  if (cursor !== bank.length) throw Error("The motion data does not match this rig.");
  const upper = new Set();
  model.humanoid.getRawBoneNode("spine")?.traverse((n) => upper.add(n));
  const sides = ["left", "right"].map((side) => {
    const forearm = model.humanoid.getRawBoneNode(side + "LowerArm");
    const hand = model.humanoid.getRawBoneNode(side + "Hand");
    const eye = model.humanoid.getRawBoneNode(side + "Eye");
    if (!forearm || !hand) return { eye };
    return {
      forearm,
      hand,
      eye,
      rest: forearm.getWorldQuaternion(new T.Quaternion()),
      step: cuffSpring(T),
    };
  });
  const apply = bindCuffs(model, tailor),
    pos = new T.Vector3(),
    inv = new T.Quaternion();
  const q = new T.Quaternion(),
    r = new T.Quaternion();
  const influences = [];
  model.scene.traverse((o) => {
    for (const [k, i] of Object.entries(o.morphTargetDictionary ?? {})) {
      if (k.startsWith("Fcl_")) influences.push([o.morphTargetInfluences, i, k.slice(4)]);
    }
  });
  function layer(name, t, high, low) {
    if (high <= 0 && low <= 0) return;
    const c = clips[name],
      f = Math.min(1, t) * (c.count - 1);
    const a = c.start + Math.floor(f) * size,
      b = c.start + Math.min(c.count - 1, Math.floor(f) + 1) * size;
    const w = f % 1;
    for (let i = 0; i < raw.length; i++) {
      const node = raw[i];
      const k = high === low || upper.has(node) ? high : low;
      if (k === 0) continue;
      q.fromArray(bank, a + i * 4).slerp(r.fromArray(bank, b + i * 4), w);
      if (k >= 1) node.quaternion.copy(q);
      else node.quaternion.slerp(q, k);
    }
    for (let i = 0; i < 3; i++) {
      const offset = size - 3 + i;
      const v = bank[a + offset] * (1 - w) + bank[b + offset] * w;
      hips.position.setComponent(i, hips.position.getComponent(i) * (1 - low) + v * low);
    }
  }
  return function pose(p, state, dt) {
    const { stride, dash, leap, hit, low, jump, attack } = state;
    layer("idle", (p.time / profile.slots.idle.seconds) % 1, 1, 1);
    layer("walk", p.phase, stride, stride);
    layer("run", p.phase, dash, dash);
    layer("jump", jump, leap, leap);
    layer(p.action, attack, hit, low);
    const e = eyesAt(p.time, { lift: 0.032 * leap, effort: hit, look: 0.035 * Math.sin(p.yaw) });
    const face = {
      EYE_Close: e.blink,
      EYE_Angry: e.focus * 0.48,
      BRW_Angry: 0.85 * hit,
      EYE_Surprised: 0.32 * leap * (1 - e.blink),
      BRW_Surprised: 0.32 * leap,
      MTH_A: hit * 0.53,
      MTH_Up: 0.29 * (1 - hit),
    };
    for (const [weights, index, name] of influences) weights[index] = face[name] ?? 0;
    for (const side of sides)
      if (side.eye) side.eye.quaternion.premultiply(q.setFromEuler(new T.Euler(e.pitch, e.yaw, 0)));
    model.scene.updateWorldMatrix(true, true);
    const offsets = sides.flatMap(({ forearm, hand, step, rest }) => {
      if (!forearm) return [0, 0, 0];
      inv.copy(rest).multiply(forearm.getWorldQuaternion(q).invert());
      return step(hand.getWorldPosition(pos), inv, dt).toArray();
    });
    apply(offsets);
    return offsets;
  };
}
