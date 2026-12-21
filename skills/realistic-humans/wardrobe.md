# Design clothing for the game

## Start with the scene

Read the brief, current actor recipe, reference art, camera and controls. State what the player should recognize at gameplay distance, what the character carries, and which two poses put the outfit under the most stress. Infer ordinary details from the game. Preserve the established face, voice, body and gameplay unless asked to change them.

Sketch a silhouette using layers, openings, seams, closures, materials and a focal detail. Give each piece a job. Make teams readable in grayscale. For a roster, vary proportions and construction where the roles differ. Keep a uniform when the fiction calls for one. Draw original details and keep logos from references out.

- A downhill skier needs a windproof shell, articulated knees, gaiters and close cuffs. Check the tuck, pole plant and landing. Put readable contrast on the back for a chase camera.
- A space pirate might wear a pressurized undersuit, a cropped asymmetric coat and a salvage harness. Split the hem around the holster. Anchor the hard canister to a spine joint. Check the seated cockpit pose and the full draw.
- Two fighters seen from the waist up can read differently by neckline, shoulder exposure, piping, stance and glove silhouette. Check the guard against the jaw and the crossing arm at full extension.

These illustrate the design process. Build what this game needs. A color change alone rarely changes the silhouette.

## Choose the construction

1. Generate a baseline in a fresh folder. Inspect character.glb in its rest pose. Keep recipe, notices and source meshes outside public assets when possible. Use the actual wearer for fitting. If the body or proportions change, refit.
2. When a base pattern already matches, customize its cut, fabric and fit in recipe JSON. Use glitchless_human action make with recipe and a new out. Omit the separate wardrobe override to keep those settings. A bare pilot is only a fitting reference unless that suit belongs in the scene.
3. For a missing silhouette, author shaped panels, gear or an entire outer layer. Use the garment input below for skinned additions. It preserves the underlying meshes. It does not remove the existing suit or simulate cloth. If the design exposes covered skin, needs cutouts, custom textile maps, long flowing fabric or a completely different cut, rebuild the affected garment and coverage in Blender. Remove only fully covered faces on a working copy. Keep the armature, morph targets, original actor scale and motion data. Transfer weights from nearby body surfaces and paint corrections near joints. In a full replacement export, verify every clip and face shape again.
4. Review a real frame before building variants. Change the underlying cut if a silhouette or range of motion fails. Save editable inputs with the game.

## Pattern controls

Run glitchless-human describe for available base cuts. In a recipe set wardrobe.preset and choose outer, under and trim as #RRGGBB, fit as close, regular or relaxed and wear from 0 to 1. Ranger and guild support tails with cloth. Reserve guild for an embroidered waistcoat. Rain and civic also support cloth. Fitted patterns boxing and athletic share one construction with neckDrop 9–19, strapWidth 4–11 and shortsLength 22–48 in template centimetres. Set stripe to plain, twin or chevron and leave cloth and tails off. Adjust from measurements and camera tests. For instance the following is a fragment of a fitted recipe.

```json
{
  "wardrobe": {
    "preset": "athletic",
    "neckDrop": 14,
    "strapWidth": 6.2,
    "shortsLength": 36,
    "stripe": "plain",
    "fit": "regular",
    "outer": "#1a3849",
    "trim": "#e59d44",
    "under": "#14242c",
    "wear": 0.16
  }
}
```

## Make original geometry

Choose either method. Both produce the same inert JSON. No new named preset or engine code is needed for these additions.

- **Blender.** Import the baseline GLB at unit scale with the rig in rest position, feet at the original origin. Use a separate collection named Garment with only new meshes. Model around the skin or a fitted layer. Use loops across bends, shrinkwrap against the intended surface with a small offset, check normals and add thickness at exposed edges. Keep a single material per object. Set object custom property color to a hex string. Optional properties are bone, fiber, roughness and metal. Give each mesh a unique short ASCII name starting with a letter. Remove armature modifiers from the new meshes before exporting. Keep the rig for reference. Save your work. Use the supplied scripts/export_garment.py with a new output path. In Build read it with glitchless_skill_read and save the exact script locally. The exporter evaluates modifiers, triangulates, preserves UV seams and converts Blender axes.
- **Procedural.** Read the rest POSITION and index buffers with node transforms applied. Draft an outline on the chosen surface. For a chest patch, intersect rays along the chest normal with front-facing shirt triangles, use the nearest outward intersection for each vertex and offset each layer a few millimetres. Subdivide across curvature and joints. Reject a miss instead of placing the vertex at zero. Triangulate with outward winding. Check that the surface stays clear through motion.

```sh
blender -b tailor.blend --python-exit-code 1 -P export_garment.py -- panels.json
glitchless-human make --recipe wearer.json --garment panels.json --web --out Fitted
```

Build accepts game-relative inputs to glitchless_human.

```json
{
  "action": "make",
  "recipe": "wearer.json",
  "garment": "panels.json",
  "web": true,
  "out": "Fitted"
}
```

panels.json contains a pieces array with 1–48 objects. Each has name, color, flat positions in bind-space metres (+Y up, +Z forward) and local zero-based triangle indices. Optional uv has two scalars per vertex. Use fiber twill, rib or hide for textile detail, or omit for a plain surface. Roughness and metal use 0–1. Keep under 200,000 vertices and 400,000 triangles total and 16 MiB in Build.

Omit bone for flexible pieces. The kit transfers up to four weights from the body. Set bone to an existing joint such as c_spine2 for rigid hardware. Both use the same bind-space positions. The tool binds your shapes to the skeleton. You control their fit and clearance. Save the garment JSON separately for regeneration.

## Prove it in the game

Compare before and after with matching lens, light and action phase. Check the first read, front, back, dialogue crop and extreme poses in motion. Look for skin poking through, shoulder collapse, floating fasteners, sliding straps, seams flickering at distance and blocked player cues. Check every selectable actor after switching, and test movement, interaction, reset and the most demanding action on each requested engine. Keep only the layers the player can actually use or see. Measure frame time before adding crowd copies.

## Layered outfits in Unreal 5.9

Use glitchless_human action make with unreal true or add --unreal to the CLI. For a speaking rig include one real audio line at creation. Keep the full character.glb alongside the returned unrealKit. Follow unreal/README.md. Import each actor into a fresh content folder using unreal/import_character.py. This combines the generated body, fitted cut and custom panel sections in bind space for Interchange. It preserves separate material slots, disambiguates repeated fabric map names and keeps the clothing neutral under face shapes.

Check one skeleton and one mesh per actor. Compare every material assignment against the source, especially layers that use different maps with the same fabric name. Inspect neck and arm openings, seams, crests and rigid gear in guard, contact and recovery or the equivalent extremes for this game. Check both hands from the palm side. If a closed glove exposes skin, fit the hand inside and test a thin lining behind open laces. Check the silhouette again at full reach. Verify prop materials on a fresh launch and resolve any missing Nanite usage warning. Follow [Speech and Unreal](performance.md) for motion and capture.
