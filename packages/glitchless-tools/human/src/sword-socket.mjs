// A +Z blade, +Y edge. The socket follows the final blended pose, including
// turns and interruptions. No dependence on the effects, clip name or time.
export function swordSocket(T, model) {
  const bones = ['r_wrist', 'r_index1', 'r_pinky1'].map((name) => model.getObjectByName(name))
  if (!bones.every(Boolean)) throw Error('Sword grip requires a right wrist, index and pinky.')
  const [wrist, index, little] = bones
  const vector = () => new T.Vector3()
  const a = vector(),
    b = vector(),
    c = vector(),
    along = vector(),
    inward = vector()
  const origin = vector(),
    axis = vector(),
    edge = vector()
  return () => {
    wrist.getWorldPosition(a)
    index.getWorldPosition(b)
    little.getWorldPosition(c)
    origin.lerpVectors(b, c, 0.5)
    along.subVectors(origin, a)
    const scale = along.length() / 0.077
    along.normalize()
    axis.subVectors(b, c).normalize().addScaledVector(along, 0.34).normalize()
    inward.crossVectors(axis, along).normalize()
    edge.crossVectors(inward, axis).normalize()
    origin.addScaledVector(inward, 0.024 * scale).addScaledVector(edge, -0.009 * scale)
    return { origin, axis, edge }
  }
}
