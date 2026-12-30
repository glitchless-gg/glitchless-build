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

## Refine likeness with Humanoit 1.5

The photo command runs the editor's iris and facial hair analysis locally on the kit rig. No wizard, key, download or second command is needed for this step. The optional local GNM fit is independent. Use the same setting for both versions of a comparison.

1. Start with a relaxed front view and a three-quarter view. Add a smile if the character will smile. Only an open smile paired with a relaxed mouth can guide the Smile morph separately from the resting lip width. Avoid mixing lens sizes, strong filters or different hairstyles.
2. Check `face.likeness` in `fit.json` alongside the warnings. Photo numbers refer to input order. A missing adjustment means there was insufficient evidence or an existing fit took precedence. The iris size fallback requires agreement across two views. It does not copy gaze. Jaw taper uses consistent lower-face proportions. Inspect the nose in profile before making further depth edits.
3. For glasses, check `face.frames` for the view used to measure both rims and inspect brow clearance at a turn. If glare hides the eyes, use a relaxed photo without glasses as an additional view. Compare the actual hairline, temples, moustache and chin against both photos. A small chin patch needs texture and contrast across views. Dark shadows and compression can still bias the fit.
4. Keep the prior rig. Use the same camera, lighting and expression weights for both in Three.js and Unreal. Compare neutral, a turn toward the angled photo, blink, full smile and recovery. Check the corners of the mouth, tooth exposure, lid contact and frame clearance. Compare widths relative to eye spacing at matched poses. These are screen proportions only. Never infer an identity score or real-world dimensions from them. Keep reference panels and private likeness assets out of release bundles.

### Jaw, eyes and teeth

Inspect the same neutral turn and smile at the same focal length and camera height. Maintain an earlier rig alongside the candidate. In `fit.json` check the following.

- `face.contour` and `face.likeness.taper` guide jaw width below the ear. Compare the angle, chin length and neck transition in the resting view first. A smile can change the jaw position. The optional `chinDrop` estimates that movement separately. Preserve deliberate recipe changes.
- `face.likeness.lids` records resting opening and any supported smile measurements in the normalized eye frame. The fallback uses both eyes and rejects winks. Check the lower lid as the cheek rises, the outer corners during a full blink and pupil visibility through the lenses. An unobstructed front view is especially helpful for glasses.
- `face.likeness.teeth` requires a resolved bright band across the open smile. It controls enamel brightness, crown shape and tooth exposure. If absent, keep standard teeth. Never infer individual dental anatomy. Check gum visibility, bite, side clipping, lip closure and speech where present. Avoid changing lighting to correct a mesh issue.
- Compare measured spans relative to eye spacing in each engine. Smaller errors for a single pose can accompany worse results elsewhere. Check motion as well as stills and report both.

### Close-up verification

- Use the portrait export's `MatchHumanPortraitCamera` helper in an Unreal review camera to match Three.js effective vertical FOV. Compare jaw outlines first. Compare reference widths in multiple frames and avoid fitting a new face to differences between renderers. A measured long smile can add `face.likeness.jawArc` to the expression. The jaw recipe override keeps control.
- Check `face.lidContact` in the fit report and inspect a complete blink, including the two frames either side of closure. The solver uses the fitted eyeball surface at five blink weights. Look for exposed sclera at the outside corners and check eyelid motion under smile and gaze. The report describes bind-space corrections before optional GNM. Verify the final import in motion.
- When an open frontal grin has clear gaps between individual teeth, `face.likeness.teeth.incisors` reports an estimated center and two upper incisor widths per side in eye-normalized units. The sides run from image left to right, with the central tooth first on each side. Heights measure the visible edge as a fraction of mouth opening. Null heights retain the default. Check the gum curve, contact shadows, lip clearance and bite on both sides. A low-resolution or obscured grin retains the standard arch. Keep the lower teeth and unseen surfaces labeled as estimates.

## A talking portrait

Include a relaxed mouth and a frontal smile when available. Generate the rig with the actual audio. Reuse the same dialogue.json for comparisons. In each head key the sixth value sets smile strength from zero to one. To test a visible grin, ramp that value up as the last vowel ends, hold it over a rest key, then ease down. Check for competing emotion cues. Keep blinks independent. Photos define shape and the voice or authored cues define timing.

Check face.lidClosure in fit.json. The fitter samples the upper and lower edges by horizontal position, rolls the wet edge inward and checks the changed skin through the blink. A reduced gain means it backed off to protect the mesh. Zero retains the earlier skin path. Inspect both eyes during a relaxed blink and another while smiling. Watch for a bright slit, pinched outer corner or a doubled fold. A fine contact line can remain. Check the teeth against the smiling reference, including the gumline and cheek lift. Review at normal speed and frame by frame.

## Optional local GNM face fit

Use standard fitting by default. For a requested GNM comparison, first make the standard rig. Check `gnm-status` without a download. If missing, explain the size and install only when the user requests the download. Setup requires uv on PATH and about 6 GB free for the isolated Python 3.12 environment, dependencies and 1.96 GB of model data. Use a private, writable cache outside the game. The host can set GLITCHLESS_GNM_HOME to an absolute path before setup and keep it set for subsequent runs.

In Build call `{"action":"gnm-status"}`, then `{"action":"install-gnm"}` only as needed. These actions take no photos. Once ready, use `{"action":"make","photos":["front.jpg","turn.jpg"],"gnm":true,"out":"ActorGNM","web":true,"unreal":true}`. For the standalone CLI use the same inputs and a new output folder.

```sh
glitchless-human gnm-status
glitchless-human install-gnm
glitchless-human make --photo front.jpg --photo turn.jpg --gnm --web --unreal --out ActorGNM
```

Use at least two views showing both eyes. Add profiles only as extra references. The CPU pass estimates one neutral head, then adjusts the rigged face, mouth and expression shapes. Fitting stays local. On failure explain what happened and offer standard fitting. Never silently substitute a different fit or upload the photos. Omit headScan for this pass.

Review `fit.json` under `gnm`. The before and after errors measure distance to the estimated profile in rig millimeters. They cannot establish likeness. The original headReview precedes refinement. Compare both final GLBs with verify-head and inspect matched front, turn, blink, smile and speech. Look for lip gaps, glasses clipping and changes around the eyes. Keep the preferred result and record the flag with the recipe for future runs.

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
