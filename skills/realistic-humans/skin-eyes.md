# Match a Humanoit face in a game

Use this workflow for an existing textured Humanoit export with separate left and right eyes. Keep the character, rig, expression tracks and hair. The portable kit includes shader code and a template. Supply your own authorized assets. For the offline kit's centered shared Eyes atlas use installPortrait with part 'paired' and a lidClosure callback on the opaque textured material. Keep the original eye joints. Check both pupils and the blink at game distance. Painted eyes or unrelated UVs need a different adapter.

## Isolate the difference

1. Save a neutral portrait and a short line in the current game. Record the camera, frame index, lights, exposure, render scale, gaze, expression and post effects. Match them when comparing builds.
2. Confirm the skin color map, normal map, packed roughness and both eye maps survived export. Inspect the actual imported slots. Base and iris color use sRGB. Normal and packed data are linear. Use the green roughness channel. Check whether the section really carries vertex colors before multiplying by them.
3. Compare the same head with the game lights and studio lights, then the same pose with filmic tone mapping enabled and disabled. Change one thing each time. A relaxed eyelid or closed mouth changes the comparison. Match the lighting before reshaping a face.
4. ACES off bypasses the filmic display curve in Three.js. Midtones and saturation can change, highlights can clip, and the final conversion to display color still matters. Use a softer shoulder on the face if that view wins. Leave the landscape on its existing grade. Unreal's filmic renderer needs its own comparison.

### Match the camera before adjusting the jaw

Three.js PerspectiveCamera uses a vertical field of view. For an Unreal perspective camera, include the generated `HumanExpressions.h` from the portrait output. In a dedicated review view, call `MatchHumanPortraitCamera(Camera, VerticalDegrees, ViewportSize)` with a UCameraComponent pointer, the effective vertical angle from `camera.getEffectiveFOV()` and the actual render extent as FIntPoint. Check the returned bool. Reapply on lens or viewport changes. This optional helper sets horizontal FOV, the aspect constraint and the aspect ratio. Use a separate camera to keep gameplay framing intact. It assumes centered, symmetric perspective without lens distortion.

Keep camera distance, focus point, pose and expression weights fixed. Compare head height and a fixed span such as the glasses first. Measure the outer contour over several rows between the mouth and chin on a plain background. Compare against each engine's previous rig with the same lens. A landmark detector can shift with shadows or eye highlights. If the silhouettes already agree, check shading before changing geometry. Always label a lens change in a comparison.

## Prepare a folder

In Build, call `glitchless_human` with `{"action":"portrait","source":"look.json","out":"Finish"}`. From the offline kit run `node bin/glitchless-human portrait --source look.json --out Finish`. Use a new folder. Omit source for defaults. Accept a local look JSON or the project.json extracted from an authorized save. Keep private projects outside the published game. The helper copies nine numeric settings only, including zeros. Keep Portrait-NOTICE.txt with the shaders.

Use `portrait.json` as a starting point. Measure eye height from the bind origin at the centre of the globes. Set faceScale to the ratio of the fitted head to the original export. Check that both iris textures use the Humanoit 26.18 mm eye atlas. The offset is different on each side. Verify iris centring on a straight-ahead gaze before enabling depth.

## Drive Humanoit 1.5 expressions

Run action `portrait` with a fresh output folder. The two drivers share one coefficient table. They also work without installing the skin shaders. Inspect the actual GLB target names and the imported Unreal morph list first.

- Choose `editor` on a native ARKit-style export with lower camel case names such as `mouthSmileLeft` and `browInnerUp`. Use happy, sad, angry, surprised, relaxed and blink. The driver also includes blinkLeft, blinkRight, lookLeft, lookRight, lookUp, lookDown and aa, ih, ou, ee, oh. Some exports omit individual controls.
- Choose `photo` for a new offline photo rig without dialogue. Verify Blink, Smile, BrowLift, BrowKnit, Squint, Concern, Downturn and EyesWide. The six main cues above map to these approximate controls. Rebuild older two-control photo rigs from their private inputs for the additional movement. For rigs with PhotoSmile and a speech track, keep the dialogue driver.
- Use one writer per face channel. The driver writes absolute values and clears omitted cues every frame. For live speech or gaze, merge signals first or let the existing performance own those channels. Keep other animation on the body. Do not add a second jaw movement to photo Smile.

In Three.js bind each actor once. Call the returned function after the animation mixer each frame, passing continuous strengths from 0 to 1. Animate into and out of each pose.

```js
import { bindExpressions } from "./Finish/expressions.mjs";
const applyFace = bindExpressions(actor, "editor");
function updateFace(smile, blink) {
  applyFace({ happy: smile, blink });
}
```

In Unreal 5.9 import morph targets, include `HumanExpressions.h` in the game module and call the helper on the face skeletal mesh component after its pose update. The final argument selects the photo rig. Pass false for the editor rig.

```cpp
ApplyHumanExpressions(Face, {{TEXT("happy"), Smile}, {TEXT("blink"), Blink}}, bPhoto);
```

Verify neutral, blink, surprise, concern (sad), smile and return to neutral on front and turning views. Check lid contact, pupils, teeth and both sides of the mouth. Compare identical timing, lighting and camera within each engine. A preset comparison on an existing rig tests expression mixing. Evaluate a change in likeness separately with neutral and profile images.

## Eye optics

Start with corneaIOR 1.41 and the saved eyeWetness, eyeIrisDepth and eyeIris. The IOR range is 1.2 to 1.6. These adapters bend the iris sample relative to a straight-on view. A curved surface reflects a soft key and a smaller, cooler fill. The upper lid dims the reflection and a narrow highlight follows the lower edge. These are approximations on one globe. A custom eye atlas or very different eyelids need a new fit.

For each eye read its own blink curve, subtract 0.22 times its eye-wide curve and clamp to −0.18 through 1. Zero is open. One is shut. Use the face mesh as the source if the eye mesh lacks these curves. For a custom rig check the curve names and signs. Leaving the input out gives an open-lid approximation. Inspect a large crop. A bright line crossing the iris means the lower edge needs recalibration. Tune the aperture against the actual upper and lower lid rims in millimetres, then check gaze extremes. Do not paint highlights on the texture.

## Three.js

For a Y-up, +Z-forward rig in metres, call this after GLTFLoader. Replace the example material names with the actual ones. Use distinct opaque standard materials for skin and each eye. Clone a shared material before editing it. Keep the existing maps and UVs.

```js
import { installPortrait } from "./Finish/portrait.mjs";
import cfg from "./Finish/portrait-data.mjs";
import { createPoseLayer } from "./Finish/pose-layer.mjs";
const pose = createPoseLayer(THREE, character);
let closure = 0;
const parts = new Map([
  ["Skin", "skin"],
  ["Iris_L", "left"],
  ["Iris_R", "right"],
]);
const undo = [];
const matched = new Set();
character.traverse((mesh) => {
  if (!mesh.isMesh) return;
  for (const material of [mesh.material].flat()) {
    const part = parts.get(material.name);
    if (!part) continue;
    const side = part === "left" ? "Left" : "Right";
    const curve = (name) =>
      mesh.morphTargetInfluences?.[mesh.morphTargetDictionary?.[name + side]] ?? 0;
    undo.push(
      installPortrait(material, part, {
        corneaIOR: cfg.corneaIOR,
        lidClosure:
          part === "skin"
            ? undefined
            : () => Math.max(closure, curve("eyeBlink") - 0.22 * curve("eyeWide")),
        look: cfg.look,
        eyeHeight: cfg.eyeHeightCm / 100,
        faceScale: cfg.faceScale,
        studio: cfg.studio,
        resolve: "direct",
      }),
    );
    matched.add(part);
  }
});
if (matched.size !== 3) throw Error("Check the three portrait slots");
// Call once each frame, including frames where the dialogue owns both eyes.
function animate(dt, offsets) {
  pose.restore();
  mixer.update(dt);
  closure = pose.apply(offsets); // yaw, pitch and breath in radians, blink in [0,1]
  character.updateMatrixWorld(true);
  // Update cloth, read grip and render here.
}
// For a baseline or a new look, call undo.forEach(restore => restore()).
```

Three.js can skip unchanged animation tracks. Never add per-frame offsets directly to eye rotations or keep a running maximum blink. Fade procedural offsets to zero during authored dialogue. The helper restores the mixed pose, applies bounded local gaze and drives every split primitive with a Blink morph. Check both irises at load, 10 and 30 seconds, a complete blink, speech, return to idle and a camera toggle. Test at 30 and 60 FPS. For other rigs with separate eyeBlink tracks, read each side from the mesh carrying its morph. Use only the skin atlas on the face. Keep clothing slots separate.

Use `direct` for direct canvas output. Use `scene` to keep the existing display transform. For a linear half-float target with **spare alpha above 1**, use `float-alpha` and import `portraitResolve` from the same module. Insert that GLSL string outside main in the final pass. Keep the original sample alpha before any post effects, then resolve just once.

```glsl
vec3 displayInput = gl_FragColor.rgb;
#include <tonemapping_fragment>
gl_FragColor.rgb = ghDisplay(displayInput, gl_FragColor.rgb, originalSample.a - 1.);
#include <colorspace_fragment>
```

The material blends the scene with a camera-relative soft key, fill and rim at close range. Skin uses a color-dependent light wrap, regional sheen, pores and grazing fuzz. The eyes sample the iris through a curved surface with lid shading and a reflected panel. Results approximate the editor. They do not include its live eyelid samples or full diffusion lookup. Use a lower studio setting for action scenes. Keep alpha intact through intermediate passes. Check the shader log for incompatible Three.js chunks.

## Unreal Engine 5.9

Enable the editor Python plugin. Make a backup of the mesh and current slot bindings. In portrait.json set the project asset paths under /Game, including mesh, the five textures and a new output directory. Slots contain current material object names. The default expects an Interchange rig with Z up and Y forward in centimetres. Check normal compression and the green channel direction with side light. Adjust gain only to compensate for this scene's light.

```bash
export GLITCHLESS_PORTRAIT="$PWD/Finish/portrait.json"
"$UNREAL_EDITOR" "$PROJECT" -unattended -nosound -nullrhi -run=pythonscript -script="$PWD/Finish/portrait_materials.py"
```

The default bind value is false. This creates editable materials and a subsurface profile in an unused folder and leaves the mesh slots alone. Verify the paths and preview the materials. Set bind to true and rerun to save the three slot assignments. Rebuilding in the same folder replaces generated graphs owned by that mesh. Keep custom edits in copies. Restore the previous material references to undo. The script leaves the original materials intact.

The skin uses Unreal's subsurface profile, pore normal, two roughness lobes and a close-up fill adjustment. Each eye keeps the original texture and adds refraction, lid attenuation and a reflected softbox. For dark scenes lower the Panel material parameter or set it to zero. The simulated reflection uses an emissive input. The game keeps its existing tone mapper.

Use one dynamic material instance per eye slot. After animation updates, set the scalar `LidClosure` to that eye's value. `CorneaIOR`, `Wetness`, `IrisDepth`, `Panel` and `CorneaSpecular` are independent. If a second bright reflection comes from a world light, reduce CorneaSpecular before boosting Panel. Leave Panel low in dark areas.

## Verify in motion

A successful commandlet only verifies asset creation. Launch the level with rendering, inspect the shader log and compare the same dialogue frames, including a blink, a glance, an angled view and a return to gameplay. Check that the silhouette, lip movements and hair stayed aligned, the sclera retains detail, and reflections move off the pupil. Check the face in shadow for glow and examine the background for a grade change. Verify the web build at desktop and phone widths with sound muted. Report which passes were actually rendered.

## Speech with a fitted smile

Use one exported Dialogue clip and its matching audio clock. On a speaking photo rig, Smile lifts the lip corners and PhotoSmile includes jaw travel and the fitted teeth. The clip blends these automatically, reducing the open smile on lip seals, rounding and strong vowels. Regenerate older clips to bake this motion. Keep the separate Smile clip for silent poses.

- In Three.js, play Dialogue on the whole character. For a bank of live lines, use the matching speech-layer.mjs and lines.mjs over a restored base pose. Verify all split meshes including the mouth and lid margins.
- In Unreal 5.9 import the skeletal animation with morph curves. Check the Dialogue sequence for Blink, Smile, PhotoSmile, Round and Seal, plus the c_jaw rotation track. Scrub from a closed M to a held grin. If only the jaw moves, inspect curve import and the animation blueprint before changing the fit.
- Avoid a second expression writer, extra jaw rotation or a full-strength Smile clip over Dialogue. Test pause, seek and release. Verify the photographed grin, a blink and a lip seal on both sides at a matched field of view.
