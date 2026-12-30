// Browser and tests share this decision. The session owner delegates visual review
// once. The native graph still decides whether the evidence can unlock the node.
export function reviewEvent(state, request, inspected, enabled) {
  if (!enabled) throw Error('Agent review is off in this session.')
  if (!state || state.id !== request.wizardId || state.revision !== request.revision)
    throw Error('This review changed. Poll the current revision.')
  if (
    state.paused ||
    state.allowHair || state.tripo ||
    state.allowGeneration ||
    Object.values(state.nodes).some((n) => n.job || n.status === 'paused')
  )
    throw Error('Review suspended. Check pauses, jobs and providers.')
  const node = state.nodes[request.nodeId]
  if (node?.status !== 'review' || node.rejectedOutputs || node.legacyReview || node.decision === 'rejected')
    throw Error('Only a current, unrejected review with evidence can advance.')
  const images =
    node.id === 'ideation'
      ? [node.outputs.master]
      : ['previews', 'result'].includes(node.id)
        ? Object.entries(node.outputs)
            .filter(([key]) => key !== 'template')
            .map(([, id]) => id)
        : [node.outputs['review-sheet']]
  if (!images.length || images.some((id) => !id || !state.images[id] || !inspected.has(id)))
    throw Error('Read and check every current review image first.')
  if (typeof request.reason !== 'string' || request.reason.trim().length < 8 || request.reason.length > 400)
    throw Error('Give the visual reason for accepting this version.')
  return {
    type: 'approve',
    nodeId: node.id,
    ...(node.outputs['review-sheet'] ? { reviewImage: node.outputs['review-sheet'] } : {}),
  }
}
