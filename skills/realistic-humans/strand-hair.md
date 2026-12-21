# Keep the editor hairstyle

For an existing character keep the approved face, rig, clips and wardrobe. Compare the editor hairline and part to a game close-up. Hybrid hair can lose its individual strands in a character GLB. For a permitted export use the same saved project for the mesh and Hair → Edit hairstyle → Bake. Keep the notices. If MCP cannot write files, use permitted editor controls or existing exports.

- **Three.js** uses Runtime data. Extract the ZIP into a private game folder. Call `glitchless_human` with `{"action":"groom","source":"HairBake","out":"HairWeb"}` or run `glitchless-human groom --source HairBake --out HairWeb`. The output is a new folder. Load strands.bin as an ArrayBuffer and import installGroom from groom.mjs. Call `installGroom(THREE, cards, data, {bones, fit, maxFibers})` once on the matching skinned card mesh. In fit(p, weights) move each XYZ point into bind space and set weights in bone order. Use head, neck and chest for long hair. Keep cards for distance and lower the strand budget on phones.
- **Unreal** uses Unreal groom · ABC. Enable Groom, Alembic Groom Importer and compute skin cache. Import as Groom and verify render strands as well as guides. Use a matching binding or attach in the head bone’s reference space for a rigid fit. Check the Hair material, root tint and highlights. Hide cards only after the groom loads on a supported renderer.

Compare crown height, forward axis and shoulder clearance with the clothed mesh. The hair bake and character export may differ in scale and origin. Inspect a turn, dialogue and fast action at game distance. Check flyaways, parting, clipping and card fallback. Report which engines ran and whether movement is rigid, weighted or simulated.

## Implementation

Load the mesh with GLTFLoader. Call this once after loading and before starting animation. Pass the actual skinned card mesh and a fit function calibrated to this character. The example assumes the hair and rig already share bind space and use meters.

```js
import * as THREE from "three";
import { installGroom, installHairCards } from "./HairWeb/groom.mjs";

async function addHair(cards, fit, mobile) {
  const response = await fetch(new URL("./HairWeb/strands.bin", import.meta.url));
  if (!response.ok) throw Error("Could not load the strand data");
  const center = [0, 1.61, 0.01]; // Replace with your fitted scalp centre.
  if (
    cards.geometry.attributes.tangent &&
    cards.material?.isMeshStandardMaterial &&
    cards.material.map
  )
    installHairCards(cards, { center, gloss: 0.33 });
  return installGroom(THREE, cards, await response.arrayBuffer(), {
    center,
    bones: ["c_head", "c_neck", "c_spine3"],
    maxFibers: mobile ? 4000 : 18000,
    distance: 2,
    fit,
  });
}
```

With a short cut in matching bind space omit `bones` and `fit` to follow `c_head`. Otherwise replace the bone names with your skeleton's names. In `fit(p, weights)` mutate the XYZ array in place, then fill up to four nonnegative bone weights in the specified order. For long hair, use the same head, neck and chest weights as the cards. Increase the neck weight below the jaw and the chest weight towards the shoulder. Fit the ends outside the coat before animation. If the crown floats, compare the bounds of `locks/cards/positions.f32` and the exported card positions before guessing a scale. Check front and side landmarks too.

The renderer uses WebGLRenderer, a perspective camera and tangent-aligned strips. It shades the strands with a view-space portrait light, root and tip colors and baked exposure. Use `gain`, `color`, `roots` and `radius` to match the scene. The draw count fades to zero between 0.8 and 1.8 times `distance` in world units. The budget limits geometry at load time. Keep the cards visible and skip the strand download on constrained devices. Remove the returned child and dispose its geometry and material when replacing it. The shared skeleton belongs to the character.

### Directional hair shading

Keep the full Runtime data bake. The groom action reports `directional: true` for GHR2. It stores the transported frames for each lock, four visibility samples and the local sheen data. Older bakes without a frames directory produce GHR1 and use averaged exposure. A partial frames folder needs a fresh extraction. Pair new data with the emitted module.

Set `center` to the scalp centre in the same bind space as the fitted points. Pass a world-space THREE.Vector3 pointing toward the main light as `key` for moving gameplay lights or use the default camera-relative studio key for portraits. Check the crown in motion. First reduce excessive specular and widen a sharp band. Then tune the tint. A change to the dye alone can leave a bright stripe at the part.

For a skinned MeshStandardMaterial with a map, UV tangents along U and root to tip along V, call `installHairCards(cards, { center, gloss: .33 })` after the card alpha mask hook. This gives the supporting cards a studio highlight aligned with the fibres. Reverse `direction` with −1 for inverted V. Use the returned function to restore the original hook. Leave incompatible cards on their original material. Verify close, distant and cards-only views.

### Unreal Engine

Enable Groom (HairStrands), Alembic Groom Importer (AlembicHairImporter) and Support Compute Skin Cache. Restart after changing plugins. Use the hair Bake panel's **Unreal groom · ABC** file. Import with GroomImportOptions and verify the imported asset is a Groom with render curves. A guide-only file is insufficient. Check units before scaling. Our bake was already in centimeters with +X forward and Z up. A GLB imported through Interchange can face +Y. Apply any axis change once.

For headless import, read `realistic-humans/scripts/import_groom.py` with glitchless_skill_read and save it locally. Enable Python Editor Script Plugin and Editor Scripting Utilities. Place the authorized file in the project at `SourceArt/Hair/Strands.abc` and pass `-unattended -nosound -nullrhi -run=pythonscript -script=ABSOLUTE_SCRIPT_PATH` to UnrealEditor with the project path. Set GLITCHLESS_GROOM_NAME to another source stem for a fresh bake. Confirm the new asset under /Game/PortraitGrooms. Check the curves in a rendered session.

### Unreal strand material

The ABC supplies the curves. The Runtime data bake from the same style supplies the finish. Edit `material` in groom.json to a new /Game path. Enable the Python Editor Script Plugin. With the target project closed, run the generated helper from the game root.

```sh
export GLITCHLESS_GROOM_FINISH="$PWD/HairWeb/groom.json"
"$UNREAL_EDITOR" "$PROJECT" -unattended -nosound -nullrhi -run=pythonscript -script="$PWD/HairWeb/groom_material.py"
```

Assign the generated Hair material to strand slot zero on the Groom component. The helper leaves the mesh and level alone. Keep FileTint at zero unless the ABC has usable strand colors. For a revision use a fresh path or set rebuild to true for a generated material whose graph you intend to replace. The material uses the native strand tangent, seed and root distance. Keep card materials separate. Start with moderate roughness and low specular. A light restricted to hair can soften a harsh scene reflection. Check the actual level with rendering enabled.

Use a Groom Binding asset for a deforming scalp. For a rigid fit on an existing animated head, attach a Groom component to the actual head bone. Its relative transform is the groom-to-mesh fit relative to that bone's reference transform. Avoid applying the head translation twice. Use the Hair shading model with hair strand usage enabled. Blend the root and length pigments with Hair Attributes U, vary brightness with Seed and check the imported BaseColor before using it. Check warm key light, backlight and reflections on the crown. A separate lighting channel can tame a harsh scene reflection without changing skin exposure.

Keep the fallback card section available. Check `UGroomBlueprintLibrary::IsHairStrandsSupportedInWorld`, successful load and a nonempty groom before suppressing it. Reference the assets for cooking. Check in game, including the fallback, with the dialogue camera and a moving character. A rigid groom follows the head only. Bind or simulate long locks when the action takes them through the shoulders.

## Sharper close-ups and frame rate

Use the groom action’s groom-unreal.md for the full Unreal procedure. Keep the original material and make a second one using groom-close.json. The reference shader groups pigment by scalp UV and reduces single-fiber glints. Enable planar or polar rootLayout only after checking how the exporter mapped the roots. Leave it off for constant, missing or discontinuous root UVs. Keep fileTint at zero without valid Alembic strand colors. Verify the groom before hiding the card fallback. Inspect light and dark streaks around the temples, part, ends and any hair accessories.

For skinned lash ribbons, check transverse U, V from root to tip, a valid transverse tangent, grayscale vertex colors and blink shapes before trying the optional lash_material.py. Keep existing textured lash cards. Check both eyelids through the closed blink.

GroomDialogue.h temporarily raises sampling on a standalone UE 5.9 TAA camera. Enable stable rasterization on the groom, compare against native samples, and release the scoped settings on dialogue exit and EndPlay. Check the actual renderer. A requested sample count can exceed the platform limit. Inspect the same shot at normal and half speed. Test a stationary hold separately. Watch for less detail masking flicker.

For in-game FPS, warm up a packaged Development build with rendering on. Run the same route twice in reverse order, with frame caps, VSync and captures off. Use GroomFrameTimes.h and groom-timing.mjs from the groom output. Keep gameplay, dialogue and cuts separate, with full-run totals including transitions. Compare native cards, native strands, the prior setup and the new finish. Report hardware and resolution, frame-time percentiles, hitches and variation across runs. Keep the measured preset local to that target.
