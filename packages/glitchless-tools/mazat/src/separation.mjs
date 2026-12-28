// Metres. The native player uses the same constraints in centimetres.
// The grid contains mobile particles only. UV duplicates and nearby bind
// neighbours must not repel each other when the cloth is at rest.
export function clothSeparation(T, layers, size) {
  const nodes = [],
    wrap = [],
    pairs = [],
    direction = new T.Vector3();
  for (const { simulation, region, goals } of layers)
    for (let i = 0; i < goals.length; i++) {
      const p = simulation.points[i];
      if (p.free <= 0.035) continue;
      const node = { p, rest: goals[i].clone(), layer: simulation };
      nodes.push(node);
      if (!region) wrap.push(node);
    }
  // Track the backing fabric even when a fast turn carries it through a
  // sparse panel triangle. Retain the authored gap, not a global layer rank.
  for (const n of nodes) {
    if (n.p.arm || !wrap.length || n.layer === wrap[0].layer) continue;
    let best = 0.062 ** 2 * size * size,
      outer;
    for (const other of wrap) {
      const d = n.rest.distanceToSquared(other.rest);
      if (d >= best) continue;
      const gap = Math.hypot(other.rest.x, other.rest.z) - Math.hypot(n.rest.x, n.rest.z);
      if (gap < 0.003 * size) continue;
      best = d;
      outer = other.p;
    }
    if (outer) pairs.push([n.p, outer]);
  }
  // One bind-space triangle per panel particle supplies a continuous
  // backing surface even where the skirt is much coarser than the embroidery.
  const pads = [],
    tri = new T.Triangle(),
    near = new T.Vector3(),
    weights = new T.Vector3();
  if (wrap.length)
    for (const { region, simulation, goals } of layers) {
      if (!/^skirt$/i.test(region?.part)) continue;
      const ids = region.indices;
      for (const n of wrap) {
        let best = (0.055 * size) ** 2,
          pad;
        for (let i = 0; i < ids.length; i += 3) {
          const a = ids[i],
            b = ids[i + 1],
            c = ids[i + 2];
          if (
            !simulation.points[a].free &&
            !simulation.points[b].free &&
            !simulation.points[c].free
          )
            continue;
          tri.set(goals[a], goals[b], goals[c]);
          if (tri.getArea() < 1e-8) continue;
          tri.closestPointToPoint(n.rest, near);
          const d = n.rest.distanceToSquared(near);
          if (d >= best || !tri.getBarycoord(near, weights)) continue;
          best = d;
          pad = {
            p: n.p,
            a: simulation.points[a],
            b: simulation.points[b],
            c: simulation.points[c],
            w: weights.clone(),
          };
        }
        if (pad) pads.push(pad);
      }
    }
  const heads = new Int32Array(32768),
    next = new Int32Array(nodes.length);
  const bucket = (x, y, z) =>
    (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 32767;
  function shift(p, t) {
    p.x.addScaledVector(direction, t);
    p.before.addScaledVector(direction, 0.89 * t);
  }
  function resolve(a, b, distance) {
    const k = distance / (a.free + b.free);
    shift(a, -k * a.free);
    shift(b, k * b.free);
  }
  // A dry run uses the same distance criterion on both variants for QA.
  function visit(scale, solve) {
    const gap = 0.013 * size * scale,
      inv = 0.5 / gap,
      near = gap * gap,
      local = (0.025 * size) ** 2;
    heads.fill(-1);
    let hits = 0;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i],
        p = a.p.x;
      const x = p.x * inv,
        y = p.y * inv,
        z = p.z * inv;
      const ix = Math.floor(x - 0.5),
        iy = Math.floor(y - 0.5),
        iz = Math.floor(z - 0.5);
      for (let dx = ix; dx <= ix + 1; dx++)
        for (let dy = iy; dy <= iy + 1; dy++)
          for (let dz = iz; dz <= iz + 1; dz++) {
            for (let j = heads[bucket(dx, dy, dz)]; j >= 0; j = next[j]) {
              const b = nodes[j],
                dd = p.distanceToSquared(b.p.x);
              if (dd >= near) continue;
              const d0 = a.rest.distanceToSquared(b.rest);
              if (d0 < local) continue;
              const d = Math.sqrt(dd);
              if (d < gap * 0.72) hits++;
              if (!solve) continue;
              if (d > 1e-7) direction.subVectors(b.p.x, p).multiplyScalar(1 / d);
              else direction.subVectors(b.p.last, a.p.last).normalize();
              if (!direction.lengthSq()) direction.copy(b.p.out);
              resolve(a.p, b.p, 0.91 * (gap - d));
            }
          }
      const key = bucket(Math.floor(x), Math.floor(y), Math.floor(z));
      next[i] = heads[key];
      heads[key] = i;
    }
    return hits;
  }
  function backing(scale, solve) {
    let hits = 0;
    for (const [inner, outer] of pairs) {
      const n = outer.out;
      const offset = direction.subVectors(outer.last, inner.last).dot(n);
      const gap = Math.min(0.012 * size * scale, Math.max(0, offset));
      if (gap <= 0) continue;
      const depth = gap - direction.subVectors(outer.x, inner.x).dot(n);
      if (depth > 0.012 * size * scale) hits++;
      if (!solve || depth <= 0) continue;
      direction.copy(n);
      resolve(inner, outer, Math.min(0.017 * size * scale, 0.63 * depth));
    }
    for (const { p, a, b, c, w } of pads) {
      const margin = 0.014 * scale * size * Math.min(1, p.free * 4);
      const depth =
        margin -
        direction
          .copy(p.x)
          .addScaledVector(a.x, -w.x)
          .addScaledVector(b.x, -w.y)
          .addScaledVector(c.x, -w.z)
          .dot(p.out);
      if (depth > 0.012 * size * scale) hits++;
      if (solve && depth > 0) {
        direction.copy(p.out);
        shift(p, Math.min(0.018 * scale * size, 0.78 * depth) * Math.min(1, p.free * 5));
      }
    }
    return hits;
  }
  return {
    step(scale) {
      backing(scale, true);
      return visit(scale, true);
    },
    audit(scale = 1) {
      return { overlaps: visit(scale, false), crossings: backing(scale, false) };
    },
  };
}
