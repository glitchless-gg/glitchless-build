// Pure transformations shared by command-line revisions and the live editor.
const editable = new Set(
  "name build style locks wear hat hatColors hair tone iris eyeColor brow browColor lip values tints shading sculpt ears earColors facePaint facialHair earrings toenails".split(
    " ",
  ),
);
const maps = new Set(["values", "tints", "earColors", "hatColors", "shading", "sculpt"]);
export function validateRecord(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected a character settings object.");
  for (const [key, v] of Object.entries(value)) {
    if (["constructor", "prototype", "__proto__"].includes(key))
      throw Error("Unsupported setting key.");
    if (typeof v === "object") validateRecord(v, depth + 1);
  }
}
// Resolve pasted IDs against the same catalog as pieces. Some dresses have
// historical Tops- or Bottoms- IDs, so splitting on a dash loses the slot.
export function fitWear(input, rows) {
  const wear = {};
  const slots = new Map(rows.filter((r) => r.parts && !r.hidden).map((r) => [r.id, r.slot]));
  for (const id of input.wear) {
    const slot = slots.get(id);
    if (!slot) throw Error("Use garment IDs from pieces for wear. Put hair in locks.");
    if (Object.hasOwn(wear, slot)) throw Error("Choose only one garment for " + slot + ".");
    wear[slot] = id;
  }
  return { ...input, wear };
}

// Some MCP clients preserve literal surrounding quotes on dotted map keys.
// Only repair these two material maps. Keep Mazat's own piece validation.
export function materialSettings(input) {
  validateRecord(input);
  const normalized = { ...input };
  for (const field of ["tints", "textures"]) {
    if (!Object.hasOwn(input, field)) continue;
    validateRecord(input[field]);
    const clean = {};
    for (const [raw, value] of Object.entries(input[field])) {
      const key = raw.replace(/^(['"])([^'"]+)\1$/, "$2");
      if (["constructor", "prototype", "__proto__"].includes(key))
        throw Error("Unsupported setting key.");
      if (Object.hasOwn(clean, key)) throw Error("Duplicate material key in " + field + ": " + key);
      clean[key] = value;
    }
    normalized[field] = clean;
  }
  return normalized;
}
export function revise(original, patch) {
  patch = materialSettings(patch);
  const next = structuredClone(original);
  if (patch.wear) {
    next.tints = {};
    next.textures = {};
  }
  if (patch.style && !patch.locks) next.locks = {};
  // Each hat has its own palette. Empty it here, since the live editor merges fields.
  if (patch.hat !== undefined && patch.hat !== original.hat && original.hatColors)
    next.hatColors = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!editable.has(key)) throw Error("Unknown or protected character setting: " + key);
    if (maps.has(key)) {
      validateRecord(value);
      const prior = next[key] ?? {};
      next[key] = { ...prior, ...value };
      if (key === "sculpt" && value.values)
        next.sculpt.values = { ...prior.values, ...value.values };
    } else next[key] = value;
  }
  return next;
}
export function visible(recipe) {
  const { source: _source, textures, ...data } = recipe;
  return { ...data, textureKeys: Object.keys(textures ?? {}) };
}
