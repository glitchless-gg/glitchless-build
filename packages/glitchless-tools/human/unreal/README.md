# From Glitchless Human to Unreal 5.9

This kit prepares a local import. Keep character.glb, recipe.json, notices and the optional audio together. Leave the original Three.js model intact. Use the full kit GLB before web compression, without a Blender re-export. For a different skeleton or a separate authored costume, use a matching import and retargeting workflow.

## Import one character

Enable the Python Editor Script Plugin, Editor Scripting Utilities and Interchange for the target project. Close the project before running the commandlet. Use absolute paths, a new content folder per character and the editor binary for the project's engine version. In a shell with UE_EDITOR and PROJECT set to the editor executable and .uproject file, run this from the actor directory.

```sh
GLITCHLESS_GLB="$PWD/character.glb" GLITCHLESS_FOLDER=Actor01 \
  "$UE_EDITOR" "$PROJECT" -run=pythonscript -script="$PWD/unreal/import_character.py" \
  -nullrhi -unattended -nop4 -nosound -stdout
```

Read EXPORT in the log for the mesh, skeleton, clips, materials and morphs. The importer stages compatible clothing and panel layers together under SourceArt/GlitchlessImports in the project. Keep this file for reimport. Never import it as another actor. Check the named materials in CharacterMaterials, including every badge or trim. On separate props that warn about missing Nanite usage, enable the material usage and resave, or disable Nanite for small conventional meshes. Reopen and verify the materials. Each actor should have one skeletal mesh, one skeleton and working facial targets. A successful commandlet alone cannot verify the rendered result.

## Optional gameplay take

For a talking actor, include one real line via audio or --audio when creating the rig. A silent character can have Blink alone. Add a line and regenerate from the recipe and garment inputs before recording speech. A supplied animation such as Dialogue imports with the GLB. For procedural acting, use the recorder with the same original GLB bytes and its live Three.js rig before scene transforms. First finish loading the model and any clips. Use a fixed simulation clock, reset to the same rest pose each step and apply the normal game layers. Never sample a paused mixer or rely on browser frame timing.

```js
import { recordTake } from './unreal/record-take.mjs'

const fps = 30
const take = recordTake(bytes, gltf.scene, { name: 'Performance', fps })
for (let frame = 0; frame <= Math.round(durationSeconds * fps); frame++) {
  // Implement poseActorAt with this game's mixer, speech, gaze and final IK.
  poseActorAt(frame / fps)
  gltf.scene.updateMatrixWorld(true)
  take.capture()
}
const animatedGlb = take.finish() // Uint8Array, save to a new .glb
```

Point GLITCHLESS_GLB at the new file. Use distinct clip names. A take up to 120 seconds includes its end key. Only changed joint transforms and face weights are appended. Put intentional actor travel on the root joint. Capture attached gear separately if its pose changes outside the skeleton. Use a socket for a fixed grip. For dynamic gear export its pivot transforms at the same times and interpolate positions and quaternions. With the default Interchange axes here, Three.js (x,y,z) metres become Unreal (x,z,y) × 100 cm and (x,y,z,w) rotations become (-x,-z,-y,w). Check a known wrist and forward vector before using this conversion on another export.

## Review in the engine

Play the clip and matching sound from the same clock. Check the jaw, blinks, gaze and running curves. If a clip lacks a face curve, drive that channel from an aligned weight track. Avoid applying a second expression layer to an already baked action. Test guard, full extension, twist and return from both sides. Look through openings and check the lining, skin, seams, logos and overlap. Review both the close and gameplay cameras. Finish shader compilation and warm the real scene before recording. Capture frames from the renderer with a fixed step. For a silent offscreen render, mux the matching audio at the same start frame. Verify frame count, mouth timing, impacts and the first and final frames.
