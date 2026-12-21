import { createSwordRig, swordAction } from "./sword.mjs";

// Measure the guard once. Following the lowest vertex during a cut would
// introduce vertical motion even with stationary ankles.
function floorLift(T, model) {
  let bottom = Infinity;
  const p = new T.Vector3();
  model.scene.updateMatrixWorld(true);
  model.scene.traverse((o) => {
    if (
      !o.isSkinnedMesh ||
      ![o.material].flat().some((m) => /shoes|sandals|sneakers|boots/i.test(m.name))
    )
      return;
    const ids = o.geometry.index?.array;
    if (!ids) return;
    for (const i of new Set(ids)) {
      p.fromBufferAttribute(o.geometry.attributes.position, i);
      o.applyBoneTransform(i, p).applyMatrix4(o.matrixWorld);
      bottom = Math.min(bottom, p.y);
    }
  });
  return Number.isFinite(bottom) ? Math.max(-0.1, Math.min(0.15, 0.002 - bottom)) : 0.019;
}

// Solve against the export's actual rest axes and limb lengths. Each row is
// the usual raw UE pose followed by the blade quaternion in right-hand space.
// Use a separate bank so unarmed web players never download these samples.
export function bakeSword(T, model, raw, settings) {
  const hero = new T.Group(),
    weapon = new T.Group();
  hero.add(model.scene);
  model.humanoid.resetNormalizedPose();
  model.update(0);
  model.scene.updateMatrixWorld(true);
  const rig = createSwordRig(T, { hero, vrm: model }, weapon, settings);
  rig.update(0, settings.guard);
  const lift = floorLift(T, model);
  const stride = raw.length * 4 + 7;
  const clips = {},
    banks = [];
  let startFloat = 0;
  for (const name of ["slash", "parry"]) {
    const move = swordAction(name, { ...settings[name], guard: settings.guard });
    const { duration: seconds, contact, release } = move;
    const count = Math.ceil(seconds * 120) + 1;
    const data = new Float32Array(count * stride);
    const dt = seconds / (count - 1);
    rig.update(0, settings.guard);
    model.springBoneManager?.reset();
    for (let i = 0; i < count; i++) {
      rig.update(dt, move.sample(i * dt), i > 0);
      const base = i * stride;
      raw.forEach((node, j) => node.quaternion.toArray(data, base + 4 * j));
      model.humanoid.getRawBoneNode("hips").position.toArray(data, base + stride - 7);
      weapon.quaternion.toArray(data, base + stride - 4);
    }
    if (!data.every(Number.isFinite)) throw Error("Invalid sword pose for " + name);
    clips[name] = { startFloat, count, seconds, windup: settings[name].windup, contact, release };
    banks.push(Buffer.from(data.buffer));
    startFloat += data.length;
  }
  weapon.removeFromParent();
  model.scene.removeFromParent();
  const { grip, spacing } = settings;
  return {
    bank: Buffer.concat(banks),
    config: { version: 1, clips, grip, spacing, palms: rig.palms, lift },
  };
}
