import { clothSeparation } from "./separation.mjs";
import { garmentTopology, offsetAttribute, weaponSweep, bladeBounds } from "./garment.mjs";
// Position based cloth in world metres, Y up. Keep the same 60 Hz coefficients,
// constraint order and rest-space topology as the UE PanelCloth component.
export function panelSolver(T, rest, columns, structured = false, region) {
  if (
    !region &&
    (!Number.isInteger(columns) ||
      columns < 2 ||
      rest.length < 4 * columns ||
      rest.length % (columns * 2))
  )
    throw Error("Invalid paired panel grid");
  const vec = () => new T.Vector3(),
    links = [],
    lastHip = vec(),
    travel = vec(),
    delta = vec(),
    tmp = vec(),
    axis = vec();
  const flex = structured ? 0.52 : 1;
  const points = rest.map((v, i) => {
    if (region)
      return {
        x: v.clone(),
        before: vec(),
        last: v.clone(),
        out: vec(),
        free: Math.abs(region.free[i]),
        arm: region.free[i] < 0,
      };
    const x = i % columns,
      y = Math.floor((i % (rest.length / 2)) / columns);
    const link = (j, strength) => links.push({ i, j, length: v.distanceTo(rest[j]), strength });
    if (x) link(i - 1, 0.81);
    if (y) link(i - columns, 0.88);
    if (x && y) link(i - columns - 1, 0.38);
    if (x + 1 < columns && y) link(i - columns + 1, 0.38);
    if (x > 1) link(i - 2, 0.24);
    if (y > 1) link(i - columns * 2, 0.32);
    return {
      x: v.clone(),
      before: vec(),
      last: v.clone(),
      out: vec(),
      free: y / (rest.length / (2 * columns) - 1),
    };
  });
  if (region)
    for (let k = 0; k < region.edges.length; k += 3) {
      const i = region.edges[k],
        j = region.edges[k + 1];
      links.push({ i, j, strength: region.edges[k + 2], length: rest[i].distanceTo(rest[j]) });
    }
  let live = false,
    contacts = 0;
  const touched = new Uint8Array(rest.length);
  function collide(x, s, radius, out) {
    const u = Math.max(0, Math.min(1, tmp.subVectors(x, s.a).dot(s.axis) / s.len));
    tmp.addScaledVector(s.axis, -u);
    const d2 = tmp.lengthSq();
    if (d2 >= radius * radius) return false;
    const d = Math.sqrt(d2);
    x.addScaledVector(d > 1e-6 ? tmp.multiplyScalar(1 / d) : out, radius - d);
    return true;
  }
  function step(goals, hip, legs, scale, floor, worldScale = 1, blade, arms) {
    contacts = 0;
    touched.fill(0);
    travel.subVectors(hip, lastHip);
    const reset = !live || travel.length() > 0.65 * scale;
    lastHip.copy(hip);
    const speed = Math.min(1, Math.hypot(travel.x, travel.z) / (0.04 * scale));
    for (let i = 0; i < points.length; i++) {
      const { x, before, last, out, free: f } = points[i],
        goal = goals[i];
      out.subVectors(goal, hip).setY(0).normalize();
      if (reset || !f) {
        x.copy(goal);
        before.copy(goal);
      } else {
        delta.subVectors(x, before).multiplyScalar(0.86 + 0.075 * flex);
        before.copy(x);
        delta.addScaledVector(tmp.subVectors(goal, last), 0.076);
        delta.addScaledVector(tmp.subVectors(goal, x), 0.035 / flex + 0.065 * (1 - f));
        const lift = (0.13 * speed + 0.055 * Math.min(1, Math.abs(travel.y) / 0.05)) * f * f;
        x.add(delta).addScaledVector(out, 0.01 * scale * f * (0.095 + lift));
        x.y += 0.01 * scale * f * (lift - 0.086);
      }
      last.copy(goal);
    }
    let peak = 0;
    for (let pass = 0; !reset && pass < 3; pass++) {
      for (const { i, j, length, strength } of links) {
        const a = points[i],
          b = points[j],
          mass = a.free + b.free;
        if (!mass) continue;
        const len = delta.subVectors(b.x, a.x).length();
        if (len < 1e-8) continue;
        const blend = region ? 0.19 : 0.76;
        const target =
          strength === 1
            ? 0
            : blend * length * worldScale + (1 - blend) * goals[i].distanceTo(goals[j]);
        delta.multiplyScalar(((len - target) * strength) / (len * mass));
        a.x.addScaledVector(delta, a.free);
        b.x.addScaledVector(delta, -b.free);
      }
      for (let i = 0; i < points.length; i++) {
        const { x, free: f, out } = points[i];
        if (!f) continue;
        const goal = goals[i];
        delta.subVectors(x, goal);
        if (!points[i].arm)
          delta.addScaledVector(out, Math.max(0, 0.0044 * scale * f - delta.dot(out)));
        // Keep the hem from folding up through the backing garment on landing.
        delta.y = Math.min(delta.y, 0.071 * scale * flex * f);
        x.copy(goal).add(delta.clampLength(0, scale * flex * f * (0.072 + 0.093 * f)));
        const arm = points[i].arm;
        for (const leg of arm ? arms : legs)
          for (let j = 0; j < 2; j++) {
            const radius = scale * (arm ? (j ? 0.037 : 0.047) : j ? 0.065 : 0.092);
            axis.subVectors(leg[j + 1], leg[j]);
            const u = Math.min(
              1,
              Math.max(0, tmp.subVectors(x, leg[j]).dot(axis) / Math.max(1e-12, axis.lengthSq())),
            );
            tmp.addScaledVector(axis, -u);
            const dist = tmp.length();
            if (dist < radius)
              x.addScaledVector(dist > 1e-6 ? tmp.multiplyScalar(1 / dist) : out, radius - dist);
          }
        if (blade?.count && f > 0.055) {
          const r = blade.radius * Math.min(1, f * 5);
          for (let k = pass === 0 ? 0 : blade.count - 1; k < blade.count; k++) {
            if (collide(x, blade.samples[k], r, out) && !touched[i]) {
              touched[i] = 1;
              contacts++;
            }
          }
          if (pass === 2 && touched[i]) points[i].before.lerp(x, 0.44);
        }
        x.y = Math.max(x.y, floor + 0.008 * scale);
        if (pass === 2) peak = Math.max(peak, x.distanceTo(goal));
      }
    }
    live = true;
    return peak;
  }
  return {
    points,
    step,
    finish(p, blade) {
      if (
        collide(p.x, blade.samples[blade.count - 1], blade.radius * Math.min(1, p.free * 5), p.out)
      )
        p.before.lerp(p.x, 0.3);
    },
    get contacts() {
      return contacts;
    },
    reset() {
      live = false;
    },
  };
}

export function panelCloth(T, model, silk, look) {
  const bone = (name) => model.humanoid.getRawBoneNode(name);
  const hips = bone("hips");
  const chains = ["left", "right"].map((side) =>
    ["UpperLeg", "LowerLeg", "Foot"].map((k) => bone(side + k)),
  );
  if (!hips || chains.flat().some((b) => !b)) return;
  const vec = () => new T.Vector3(),
    hip = vec(),
    inverse = new T.Matrix4();
  const legs = chains.map((chain) => chain.map(vec));
  const armNodes = ["left", "right"]
    .map((side) => ["UpperArm", "LowerArm", "Hand"].map((k) => bone(side + k)))
    .filter((a) => a.every(Boolean));
  const arms = armNodes.map((chain) => chain.map(vec));
  const patched = new Set(),
    layers = [],
    local = vec(),
    normal = new T.Matrix3();
  function add(mesh, region) {
    const g = mesh.geometry;
    const ids = region?.ids ?? Array.from({ length: g.attributes.position.count }, (_, i) => i);
    const goals = ids.map((i) => vec().fromBufferAttribute(g.attributes.position, i));
    const simulation = panelSolver(
      T,
      goals,
      mesh.userData.columns,
      look.cloth === "structured",
      region,
    );
    const output = offsetAttribute(T, mesh, patched);
    mesh.frustumCulled = false;
    layers.push({ mesh, simulation, goals, ids, output, region });
  }
  if (silk) add(silk);
  if (look.coverage === "garment")
    model.scene.traverse((o) => {
      const region = garmentTopology(o, look);
      if (region) add(o, region);
    });
  if (!layers.length) return;
  const separation = clothSeparation(T, layers, look.fit.hips / 0.877);
  const sweep = weaponSweep(T),
    start = vec(),
    end = vec();
  let carry = 0,
    weapon,
    radius,
    base,
    tip;
  const api = {
    enabled: true,
    selfCollision: look.selfCollision === true,
    audit() {
      return separation.audit(model.scene.matrixWorld.getMaxScaleOnAxis());
    },
    peak: 0,
    contacts: 0,
    garmentPeak: 0,
    garmentContacts: 0,
    layers: layers.map((l) => l.region?.part ?? "panels"),
    bindWeapon(object, options = {}) {
      if (object) {
        const fit = bladeBounds(T, object);
        base = options.base ?? fit.base;
        tip = options.tip ?? fit.tip;
        radius = options.radius ?? fit.radius;
        if (![base, tip, radius].every(Number.isFinite) || base >= tip || radius <= 0)
          throw Error("Invalid cloth weapon capsule");
      }
      weapon = object;
      sweep.reset();
    },
    setEnabled(on) {
      api.enabled = Boolean(on);
      api.reset();
    },
    reset() {
      carry = 0;
      api.peak = api.contacts = api.garmentPeak = api.garmentContacts = 0;
      sweep.reset();
      for (const l of layers) {
        l.simulation.reset();
        l.output.array.fill(0);
        l.output.needsUpdate = true;
      }
    },
    step(dt) {
      if (!api.enabled || !Number.isFinite(dt) || dt <= 0) return;
      if (dt > 0.12) api.reset();
      carry += Math.min(dt, 0.1);
      if (carry < 1 / 60 - 1e-9) return;
      model.scene.updateWorldMatrix(true, false);
      model.scene.updateMatrixWorld(true);
      const scale = model.scene.matrixWorld.getMaxScaleOnAxis(),
        floor = model.scene.matrixWorld.elements[13];
      const size = (scale * look.fit.hips) / 0.877;
      hip.setFromMatrixPosition(hips.matrixWorld);
      chains.forEach((chain, k) =>
        chain.forEach((b, j) => legs[k][j].setFromMatrixPosition(b.matrixWorld)),
      );
      armNodes.forEach((chain, k) =>
        chain.forEach((b, j) => arms[k][j].setFromMatrixPosition(b.matrixWorld)),
      );
      for (const { mesh, goals, ids } of layers)
        for (let i = 0; i < ids.length; i++)
          mesh.getVertexPosition(ids[i], goals[i]).applyMatrix4(mesh.matrixWorld);
      api.contacts = api.garmentContacts = 0;
      while (carry >= 1 / 60 - 1e-9) {
        if (weapon?.visible) {
          weapon.updateWorldMatrix(true, false);
          sweep.update(
            start.set(0, base, 0).applyMatrix4(weapon.matrixWorld),
            end.set(0, tip, 0).applyMatrix4(weapon.matrixWorld),
            radius * weapon.matrixWorld.getMaxScaleOnAxis(),
          );
        } else sweep.reset();
        api.peak = api.garmentPeak = 0;
        for (const l of layers) {
          const peak = l.simulation.step(l.goals, hip, legs, size, floor, scale, sweep, arms);
          api.peak = Math.max(api.peak, peak);
          api.contacts += l.simulation.contacts;
          if (l.region) {
            api.garmentPeak = Math.max(api.garmentPeak, peak);
            api.garmentContacts += l.simulation.contacts;
          }
        }
        if (api.selfCollision) {
          separation.step(scale);
          api.peak = api.garmentPeak = 0;
          for (const l of layers) {
            let peak = 0;
            for (const p of l.simulation.points) {
              if (!p.free) continue;
              // Fitted sleeve shells share a tight elbow. Let the loose cuff
              // move farther, with blade contact still taking priority.
              if (p.arm) {
                const limit = size * (0.008 + 0.022 * Math.max(0, (p.free - 0.42) / 0.07) ** 2);
                local.subVectors(p.x, p.last);
                if (local.lengthSq() > limit * limit) {
                  local.setLength(limit).add(p.last).sub(p.x);
                  p.x.add(local);
                  p.before.addScaledVector(local, 0.89);
                }
              }
              // Keep a final pass for obstacles after fabric separation.
              if (sweep.count && p.free > 0.055) l.simulation.finish(p, sweep);
              p.x.y = Math.max(p.x.y, floor + 0.008 * size);
              peak = Math.max(peak, p.x.distanceTo(p.last));
            }
            api.peak = Math.max(api.peak, peak);
            if (l.region) api.garmentPeak = Math.max(api.garmentPeak, peak);
          }
        }
        carry -= 1 / 60;
      }
      for (const { mesh, ids, simulation, output } of layers) {
        normal.setFromMatrix4(inverse.copy(mesh.matrixWorld).invert());
        for (let i = 0; i < ids.length; i++) {
          const p = simulation.points[i];
          local.subVectors(p.x, p.last).applyMatrix3(normal);
          output.setXYZ(ids[i], local.x, local.y, local.z);
        }
        output.needsUpdate = true;
      }
    },
  };
  return api;
}
