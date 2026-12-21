/** Reusable with Three.js and a VRM 1.0 runtime. Distances are metres, times are seconds. */
export function smooth(a, b, x) {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}
export function pulse(t, a, b, c, d) {
  return smooth(a, b, t) * (1 - smooth(c, d, t));
}
// Apply an offset to the eye bones only after the humanoid update.
// Dialogue directors can replace the idle glances with attention targets.
export function eyesAt(t, { look = 0, lift = 0, effort = 0, smile = 0, blinkAt } = {}) {
  const phase = t % 8.1;
  const near =
    blinkAt ??
    Math.max(
      pulse(phase, 1.07, 1.137, 1.181, 1.302),
      pulse(phase, 4.48, 4.544, 4.575, 4.73),
      pulse(phase, 6.37, 6.437, 6.49, 6.61),
    );
  const micro = pulse(phase, 1.81, 1.89, 2.92, 3.02) - pulse(phase, 5.16, 5.23, 5.72, 5.82);
  const blink = Math.min(1, Math.max(0, near));
  const joy = Math.min(1, Math.max(0, smile));
  return {
    yaw: Math.max(-0.24, Math.min(0.24, look + micro * 0.043 + 0.006 * Math.sin(4.31 * t))),
    pitch: Math.max(-0.13, Math.min(0.13, -lift + Math.sin(2.67 * t) * 0.009 + blink * 0.04)),
    blink,
    squint: (1 - blink) * Math.min(0.66, 0.35 * joy + 0.49 * effort),
    focus: (1 - blink) * Math.min(0.85, effort),
  };
}

// These UVs are specific to the dual iris atlas on the Mazat Anime build.
// Build from the selected iris hue. Unspecified colors use the underlying texture.
export function irisShader(hex) {
  const rgb = /^#[a-f0-9]{6}$/i.test(hex)
    ? hex
        .slice(1)
        .match(/../g)
        .map((c) => parseInt(c, 16))
    : null;
  const color = rgb
    ? "vec3(" + rgb.map((c) => (c / Math.max(120, ...rgb)).toFixed(4)).join(",") + ")"
    : "col / max(.25, max(col.r, max(col.g,col.b)))";
  return [
    "vec3 irisHue = " + color + ";",
    "vec2 iris = (uv - vec2(uv.x < .5 ? .254 : .746, .514)) / vec2(.102, .232);",
    "float core = length(iris);",
    "float pupil = 1. - smoothstep(.31, .369, length((iris+vec2(.0,.041))*vec2(1.,.845)));",
    "float edge = smoothstep(.66, .97, core);",
    "float lower = smoothstep(.02, .78, iris.y);",
    "col *= (.61+.42*lower)*(1.-edge*.59);",
    "col += (vec3(.011,.011,.011)+.237*irisHue)*lower*(1.-smoothstep(.63,.89,core));",
    "col = mix(col, vec3(.003,.012,.027), pupil*.89);",
    "float flash = 1.-smoothstep(.117,.16, length(iris-vec2(-.34,-.36)));",
    "float pointLight = 1.-smoothstep(.038,.083,length(iris-vec2(.34,.38)));",
    "float ring = 1.-smoothstep(.01,.058,abs(core-.58));",
    "col += (.24*irisHue)*ring*lower;",
    "col = mix(col,vec3(1.,.969,.85),max(flash,.91*pointLight));",
  ].join("\n");
}
export function lightIrises(vrm, hex) {
  const irisGLSL = irisShader(hex);
  for (const m of vrm.materials ?? []) {
    if (!m.isMToonMaterial || !/EyeIris/i.test(m.name) || m.userData.dualIris) continue;
    const compile = m.onBeforeCompile,
      key = m.customProgramCacheKey;
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(m, shader, renderer);
      const tag = "col += totalEmissiveRadiance;";
      shader.fragmentShader = shader.fragmentShader.replace(
        tag,
        tag + "\n#ifndef OUTLINE\n" + irisGLSL + "\n#endif\n",
      );
    };
    m.customProgramCacheKey = () => key.call(m) + "-dual-iris-2-" + irisGLSL;
    m.userData.dualIris = true;
    m.needsUpdate = true;
  }
}

export function cuffWeight(distance, forearm) {
  return forearm > 0 ? smooth(0.09, 0.94, distance / forearm) ** 1.12 : 0;
}
// Damped spring, driven by hand acceleration and gravity. Project into the
// bind frame so that bending the elbow cannot detach the shoulder seam.
export function cuffSpring(T, scale = 1) {
  const prev = new T.Vector3(),
    vel = new T.Vector3(),
    spring = new T.Vector3();
  const x = new T.Vector3(),
    v = new T.Vector3(),
    target = new T.Vector3(),
    out = new T.Vector3();
  let live = false;
  return function step(position, inverseChange, dt) {
    if (!live || dt > 0.12 || position.distanceTo(prev) > 0.95 * scale) {
      prev.copy(position);
      vel.set(0, 0, 0);
      x.set(0, -0.028 * scale, 0);
      spring.set(0, 0, 0);
      live = true;
    }
    if (dt > 0 && dt <= 0.12) {
      v.subVectors(position, prev).divideScalar(dt);
      target.subVectors(v, vel).multiplyScalar(-0.00155 / dt);
      target.y -= 0.034 * scale;
      target.clampLength(0, 0.079 * scale);
      const count = Math.ceil(dt * 120),
        h = dt / count;
      for (let i = 0; i < count; i++) {
        spring.addScaledVector(target, 305 * h).addScaledVector(x, -305 * h);
        spring.multiplyScalar(Math.exp(-14.5 * h));
        x.addScaledVector(spring, h).clampLength(0, 0.079 * scale);
      }
      vel.copy(v);
      prev.copy(position);
    }
    out.copy(x).applyQuaternion(inverseChange);
    out.x *= 0.29;
    return out;
  };
}
// The caller selects verified loose garment sections. Always deform from
// immutable bind positions. Shared outline geometry is updated just once.
export function bindCuffs(vrm, tailor = false, pattern = /Bodice|Cuffs|Sleeve/i, collect) {
  const groups = new Map(),
    sides = ["left", "right"].map((s) => [
      vrm.humanoid.getRawBoneNode(s + "LowerArm"),
      vrm.humanoid.getRawBoneNode(s + "Hand"),
    ]);
  vrm.scene.traverse((o) => {
    if (
      !o.isSkinnedMesh ||
      groups.has(o.geometry) ||
      ![o.material].flat().some((m) => pattern.test(m.name))
    )
      return;
    const { position: pos, skinIndex: index, skinWeight: weight } = o.geometry.attributes;
    if (!pos || !index || !weight || pos.isInterleavedBufferAttribute) return;
    const shorten =
      tailor &&
      [o.material].flat().some((m) => /Crimson festival robe.*(?:Bodice|Cuffs)/i.test(m.name));
    const basis = o.bindMatrix.clone().invert();
    const entries = [];
    for (const [side, [arm, hand]] of sides.entries()) {
      const a = o.skeleton.bones.indexOf(arm),
        b = o.skeleton.bones.indexOf(hand);
      if (a < 0 || b < 0) continue;
      const bind = (id) =>
        arm.position
          .clone()
          .setFromMatrixPosition(
            basis.clone().multiply(o.skeleton.boneInverses[id].clone().invert()),
          );
      const start = bind(a),
        axis = bind(b).sub(start),
        length = axis.length();
      if (length < 0.025) continue;
      axis.normalize();
      const fingers = new Set();
      hand.traverse((n) => fingers.add(o.skeleton.bones.indexOf(n)));
      const point = arm.position.clone();
      for (let i = 0; i < pos.count; i++) {
        let influence = 0;
        for (let k = 0; k < 4; k++) {
          const bone = index.getComponent(i, k);
          if (bone === a || bone === b || (shorten && fingers.has(bone)))
            influence += weight.getComponent(i, k);
        }
        if (influence < 0.01) continue;
        point.fromBufferAttribute(pos, i).sub(start);
        let along = point.dot(axis);
        if (shorten && along > 0.09 * length && influence > 0.5) {
          const u = Math.min(1, (along / length - 0.09) / 1.41);
          point.addScaledVector(axis, -along).multiplyScalar(1 - 0.145 * u);
          along -= u * 0.583 * length;
          point.addScaledVector(axis, along).add(start);
          pos.setXYZ(i, point.x, point.y, point.z);
          if (u > 0.195) {
            index.setXYZW(i, a, 0, 0, 0);
            weight.setXYZW(i, 1, 0, 0, 0);
            influence = 1;
          }
        }
        const w = influence * cuffWeight(along, length);
        if (w > 0) entries.push([3 * i, side * 3, w]);
      }
    }
    if (shorten) {
      pos.needsUpdate = true;
      index.needsUpdate = true;
      weight.needsUpdate = true;
    }
    if (entries.length && collect) collect(o.geometry, entries);
    if (entries.length) groups.set(o.geometry, { pos, entries, base: pos.array.slice() });
  });
  return (offsets) => {
    for (const { pos, entries, base } of groups.values()) {
      for (const [i, side, w] of entries) {
        for (let k = 0; k < 3; k++) pos.array[i + k] = base[i + k] + w * offsets[side + k];
      }
      pos.needsUpdate = true;
    }
  };
}
