# Fit a face and review edits

Use 2 to 6 different photos of one authorized adult. Include a level front view and a turn. A relaxed, closed mouth gives the best lip measurements. Add a smile for expression review and a clear profile for depth. Keep the jaw and crown in frame. Use an unobstructed view when possible. Glasses hide part of the skin. Keep originals and derived scans private.

## Make the first rig

In Glitchless Build use `glitchless_human` with game-relative files.

```json
{
  "action": "make",
  "photos": ["front.jpg", "turn.jpg"],
  "out": "Actor01",
  "web": true,
  "blender": true
}
```

For files outside the game use the local CLI. Choose a fresh output folder for each version. Add `--shirt` only with a clear front view down to the waist.

```sh
glitchless-human make --photo front.jpg --photo turn.jpg --out Actor01 --web --blender
```

Read warnings, selected views and alignment in `fit.json`. Save the recipe and notices. The kit uses its own Momentum topology. Keep both original photos and options fixed when comparing revisions.

- `geometry.detail.passes` records trial gains and reasons for rejected steps. The photo fit can refine the jaw, cheek contour, depth and temples. It keeps the back of the skull estimated without a registered scan. Explicit changes to jaw, cheeks or lips in the recipe constrain automatic adjustments.
- `face.lipShape` uses relaxed landmarks to adjust thickness, width and corners. `face.lipTint` samples upper and lower color separately. If the mouth shape is wrong, compare silhouettes and contact before changing pigment. If the contour matches but the color differs, review exposure and tint. Smiling or tiny mouths can leave the fallback in place.
- `geometry.detail.photo` reports root mean square error on fixed samples set aside for the local corrections. They come from the same input photos. Values use a nominal 64 mm eye spacing. Never quote them as identity accuracy or physical measurements. Check individual regions and the rendered result even when the total improves.
- Accepted steps check for new triangle folds during blink, smile, jaw opening and combined poses. Also inspect teeth, lip contact, lid edges, hair and glasses in motion. A numerical check cannot rule out all clipping.

## Recheck without refitting

Keep the original bind pose, vertex order, UVs, scale and transforms. Use the kit's uncompressed character GLBs before Blender remeshing or engine conversion. The check evaluates the head surface of the first body primitive. It excludes hair, eyes, clothes and materials. Use the same baseline for successive edits.

```sh
glitchless-human verify-head --baseline Actor01/character.glb --source Actor02/character.glb --out HeadReview
```

```json
{
  "action": "verify-head",
  "baseline": "Actor01/character.glb",
  "source": "Actor02/character.glb",
  "out": "HeadReview"
}
```

Read `head.json` and view `orbit.png` in angle order. The 36 level views use 10° increments. Six tilted views check above and below. Green indicates a close match, red a surface closer to the camera and blue a surface farther away. Check missing, extra or clipped regions and the measured count. The original fit also includes `geometry.headReview`. Without a scan these compare the candidate to its starting mesh and show only what moved. A score of zero means no change.

## Optional registered scan

Add `--head-scan head.json` or Build's `headScan` field to either operation for a pre-aligned, neutral head mesh. A photo, an arbitrary GLB or a generated back view cannot substitute for a measured scan. Registration is external. Supply a JSON object with the following fields.

- `frame` must be `eye64-v1`. Center the eye line at the midpoint of the four upper and lower lid landmarks. Scale to 64 between the upper lid centers. Use +X toward the viewer's right, +Y up and +Z toward a frontal camera.
- `positions` is a flat XYZ number array in that frame. Use coordinates within ±350 and at most 300,000 vertices.
- `indices` is a flat array of zero-based triangle indices. Use consistent winding, at most 600,000 triangles and a file no larger than 32 MiB. Remove hair, garments and shoulders. Include the whole crown and rear skull for a volume check.

The solver tests broad, crown and rear, then finer cheek and jaw adjustments. The crown and rear pass requires a valid volume comparison and an overlap improvement. Check lip triangle bands, cross sections, directional distances, 90th percentile regressions and missing or excess volume. Open or clipped scans can make volume inconclusive. Keep the original registration throughout. An orbit against the scan compares both meshes to that scan.

## Review the pictures

Match camera height, yaw, crop, expression, lighting and exposure. Wait for shaders. Compare the same neutral frame, turn, smile and blink in Three.js and Unreal. Look at the jaw silhouette, cheek transitions, lip seal and lower lip in matching crops. Mark any angle beyond the references as estimated. Keep the previous rig available when a local improvement harms another view.
