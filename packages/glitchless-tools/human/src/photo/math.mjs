export const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x))
export function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const bell = (x) => Math.exp(-x * x)

// Bound each observation around the weighted median before averaging.
export function robust(samples, value, radius) {
  const pairs = samples.map((s) => [value(s), s.weight]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const weight = pairs.reduce((sum, [, w]) => sum + w, 0)
  let mid = 0,
    sum = 0
  for (const [v, w] of pairs) {
    mid = v
    sum += w
    if (sum > weight * 0.5) break
  }
  return mid + pairs.reduce((s, [v, w]) => s + clamp(v - mid, -radius, radius) * w, 0) / weight
}
