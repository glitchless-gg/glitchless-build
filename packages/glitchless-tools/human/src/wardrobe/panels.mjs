// Authored layers use the actor's actual bind space. Accept inert geometry only,
// without fetching textures, following paths or evaluating generator code.
export function panelCut(frame, data) {
  const parts = data?.pieces
  if (!Array.isArray(parts) || !parts.length || parts.length > 48)
    throw Error('Expected a garment with 1 to 48 pieces.')
  const positions = [],
    indices = [],
    regions = [],
    uv = [],
    attached = [],
    groups = [],
    palette = Object.create(null)
  for (const part of parts) {
    if (!part || typeof part !== 'object') throw Error('Expected a garment piece.')
    const {
      name,
      color,
      positions: xyz,
      indices: faces,
      uv: tex,
      bone,
      fiber,
      roughness = 0.76,
      metal = 0,
    } = part
    if (
      !/^[A-Za-z][A-Za-z0-9 _-]{0,47}$/.test(name) ||
      typeof name !== 'string' ||
      Object.hasOwn(palette, name)
    )
      throw Error('Give each garment piece a unique name.')
    if (
      typeof color !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(color) ||
      ![roughness, metal].every((v) => Number.isFinite(v) && v >= 0 && v <= 1) ||
      ![undefined, 'twill', 'hide', 'rib'].includes(fiber)
    )
      throw Error('Check material for ' + name)
    if (
      !Array.isArray(xyz) ||
      xyz.length < 9 ||
      xyz.length % 3 ||
      xyz.length + positions.length > 600000 ||
      !xyz.every((n) => Number.isFinite(n) && Math.abs(n) < 6) ||
      !Array.isArray(faces) ||
      !faces.length ||
      faces.length % 3 ||
      indices.length + faces.length > 1200000 ||
      !faces.every((i) => Number.isInteger(i) && i >= 0 && i < xyz.length / 3)
    )
      throw Error('Check bind-space triangles for ' + name)
    if (
      tex !== undefined &&
      (!Array.isArray(tex) ||
        tex.length !== (2 * xyz.length) / 3 ||
        !tex.every((v) => Number.isFinite(v) && Math.abs(v) < 1000))
    )
      throw Error('Check UV coordinates for ' + name)
    const anchor = bone === undefined ? null : frame.names.indexOf(bone)
    if (anchor === -1) throw Error('Unknown attachment joint for ' + name)
    const base = positions.length / 3
    palette[name] = [color, roughness, metal, fiber]
    groups.push({ name, start: indices.length, count: faces.length })
    for (let i = 0; i < xyz.length; i += 3) {
      const j = i / 3
      positions.push(xyz[i], xyz[i + 1], xyz[i + 2])
      uv.push(tex ? tex[j * 2] : xyz[i], tex ? tex[j * 2 + 1] : xyz[i + 1])
      regions.push(name)
      attached.push(anchor)
    }
    for (const index of faces) indices.push(base + index)
  }
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    uv: Float32Array.from(uv),
    attached,
    regions,
    groups,
    palette,
    ao: [],
  }
}
