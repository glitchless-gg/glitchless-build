# Glitchless Human

Generate a clothed, rigged human from 2 to 6 photos or JSON with Node.js. [Humanoit](https://github.com/azakhary/humanoit) supplies the Momentum body evaluator. This adapter runs the evaluator in memory, fits the suit, eyes and hair, bakes textures, evaluates poses, and writes a binary glTF. The base path uses Node alone. For portraits, add an optional headless Blender step to improve the game mesh and produce an editable Cycles scene. Neither path opens an editor or requires a service. Viewing uses a GPU or WebGL software renderer.

## Humanoit 1.5 game expressions

Version 0.30.0 pins an upstream 1.5.0 source snapshot at c4ebe8837b07. Use the matching editor for New Human. A new editor pin needs its own local studio configuration. Keep existing projects and the older configuration for rollback.

Run `node bin/glitchless-human portrait --out Finish` for [the two engine drivers](src/skin-eyes.md). The expression coefficients come from [the upstream VRM bindings](https://github.com/azakhary/humanoit/blob/c4ebe8837b0713fc2cd6ee58fae908f007265278/src/rig/vrm.js). Regular photo rigs now add six local Momentum controls for the brow, lid and lip movements. The photo fitter, optional GNM pass and dialogue rigs remain separate. A neutral likeness can stay identical across this upgrade. The CLI still writes game GLBs. Use the native editor for VRM export and review its metadata and asset terms there.

## Optional Google GNM

[Local GNM setup and comparison](skills/realistic-humans/head-fit.md#optional-local-gnm-face-fit) adds a CPU refinement pass to photo rigs. Standard fitting and packaging need no GNM installation. Only `install-gnm` fetches the pinned [Google GNM](https://github.com/google/GNM) source, GLR, GMR and GNM head weights, and isolated Python dependencies. Files live under `~/.cache/glitchless-human/gnm` or an absolute `GLITCHLESS_GNM_HOME`. With fitting stopped, remove the versioned head folder to reclaim space. Keep the emitted notices with the character.

## One local start

Run `glitchless-human studio --status`. On a new machine prepare a trusted clean Humanoit checkout at c4ebe8837b0713fc2cd6ee58fae908f007265278 with its locked dependencies. Run `glitchless-human studio --configure --root /absolute/editor --data /absolute/Humanoit` once. The data root contains the creator’s separately installed and licensed PrivateAssets. Omit data for the default. No keys, personal references or licensed character packs belong in the kit.

Use `studio --reference front.png --reference left.png --brief "Match the coat" --auto-review`. The agent can handle reviews when the creator starts the displayed session. Omit the flag for manual review. The [studio guide](skills/realistic-humans/wizard.md) covers supplying images from connected generation tools, in-memory GLB fitting, private CLI control and closing the session. Serving ends after 30 idle minutes. Save wanted work first. Project file operations, cloud jobs and blanket approvals are unavailable on this connection.

## Native Humanoit 1.5 New Human wizard

For a guided likeness use the [editor](https://humanoit.dev/) and [wizard workflow](skills/realistic-humans/wizard.md). Open New Human, add an authorized reference and a brief, then Start and Copy LLM instructions. Glitchless Build includes the local pairing tool and the wizard action. Keep the editor open for approvals. Before approving previews, check Tripo settings because approval can start a paid scan.

- `glitchless-human wizard` prints setup and readiness without contacting the editor. `wizard --state POLL.json` plans the next step from a private snapshot.
- For a standalone client, configure `glitchless-human wizard-mcp https://humanoit.dev` as a stdio MCP server. Use the exact trusted local origin for local development. Keep the profile from the editor when provided. Keep credentials out of CLI flags.
- Prepared packages include the [official server and guides](https://github.com/azakhary/humanoit/tree/c4ebe8837b0713fc2cd6ee58fae908f007265278/mcp) with licenses in `runtime/wizard/NOTICES.txt`. For a new source build, install dependencies in a separate clean checkout at `src/humanoit.json` → `wizard.commit` with `npm ci --ignore-scripts`, then run `node prepare_wizard.mjs /absolute/path/to/checkout` here. The bridge needs no editor asset pack. It loads on demand.

## What the offline kit uses

The offline kit uses the Humanoit 1.5 body evaluator, selected clothing modules and the local Momentum rig. Its separately adapted portrait code fits the generated mesh using Humanoit’s [camera registration and bounded solver](https://github.com/azakhary/humanoit/tree/v1.1/src/app/auto-align), [brow tracing](https://github.com/azakhary/humanoit/blob/v1.1/src/app/auto-align/brow-trace.js) and [hair silhouette fitting](https://github.com/azakhary/humanoit/blob/v1.1/src/hair-studio/design/fit.js). The matching modules and MIT notice live in `src/photo/upstream`. The solver runs synchronously on the local bind pose. The kit supplies the masks, Momentum controls, curl estimate, skinned hair and Blender fibers. The [editor wizard](https://github.com/azakhary/humanoit/blob/c4ebe8837b0713fc2cd6ee58fae908f007265278/docs/browser-and-mcp.md), native GroomLab, paid services and MetaHuman export remain separate.

The headless fitter adapts Humanoit's [whole-head refinement and lip checks](https://github.com/azakhary/humanoit/commit/0f3a4af18d94998182c4ec52c0a38a1b4dd73022) and [42-view verification](https://github.com/azakhary/humanoit/commit/42207b15e8525b55b7588a8add58c85f92c6d60b) to the Momentum rig. See the [head fit guide](skills/realistic-humans/head-fit.md) for the optional registered scan format, photo-only limits and matched engine review. To compare edits offline, run `glitchless-human verify-head --baseline Actor01/character.glb --source Actor02/character.glb --out HeadReview`.

## Check Humanoit updates

Run `glitchless-human check-updates` for Humanoit integration work and before each Build handoff. See [release review](skills/realistic-humans/updates.md) for the advisory report. Inside the kit, use these commands.

```sh
node bin/glitchless-human check-updates
node bin/glitchless-human check-updates --root /absolute/path/to/humanoit
node bin/glitchless-human check-updates --offline
```

In Glitchless Build call `glitchless_human` with only `{"action":"check-updates"}`. The CLI and Build return the same JSON. The optional CLI root reads only the local editor package identity and Git HEAD. This command also works in a source checkout before preparing the runtime.

The online check uses anonymous GET requests to [Humanoit on GitHub](https://github.com/azakhary/humanoit). It compares the first 100 [tags](https://github.com/azakhary/humanoit/tags), latest published release, main against the runtime pin, and experimental dev against main. Stable tag candidates use numeric major.minor or major.minor.patch with an optional v prefix. The report includes links to diffs and up to eight changed guides per comparison, plus up to five untrusted commit subjects. A missing release or optional dev branch is allowed. `--offline` skips GitHub entirely. Normal generation and describe remain offline.

Read `status` before acting on the result. A completed report uses `checked`. `partial`, `unavailable` and `offline` retain local provenance and never establish that you are up to date. An invalid CLI argument or an unreadable requested checkout is a command error. The checker sends no game input, credentials or local checkout revision. It never installs updates. See the [upgrade and rollback procedure](skills/realistic-humans/updates.md) for how to review a candidate in isolation.

The tested version, runtime commit, source digest and editor revision live in [src/humanoit.json](src/humanoit.json). The installer reads those same pins. The prepared body runtime also records its own commit in runtime/package.json.

## Edit live in a browser

Use this workflow to see an assistant change an open character and keep manual control and Undo. The full editor can use a different face, hair, skin and lighting system from the Momentum generator. Opening a window does not change a GLB. A `.humanoit` project is separate from a kit recipe. Check what carries through to the game after export.

If the editor is already open, use [Humanoit's built-in MCP connection](https://github.com/azakhary/humanoit/blob/main/docs/browser-and-mcp.md). The hosted site uses Companion. For an optional local WebMCP tab, use a trusted [editor checkout](https://github.com/azakhary/humanoit/tree/c4ebe8837b0713fc2cd6ee58fae908f007265278) with Node 22.12+ and run `npm ci` there first. Prepare the [character packages](https://github.com/azakhary/humanoit/blob/main/docs/packages.md) locally under their own terms. The kit includes neither the editor nor its private files.

From this kit run

```sh
node bin/glitchless-human editor --root /absolute/path/to/humanoit --port 5848
```

Open the printed URL in a browser on the same computer. This runs the checkout's development backend on loopback and adds browser tools in memory. Keep the terminal open. Use Ctrl+C to stop. The launcher honors the editor's `HUMANOIT_HOME` for packages. Keep private assets, saved projects and credentials outside the game and source control.

In **Settings → Integrations → AI assistant (MCP)** choose **Allow editor control** for edits or leave it off for inspection. Choose **Enable MCP** and connect one way.

- **Local MCP** works with a local client that can run a stdio server. Choose **Copy instructions**. Check the local script path and use the exact origin and profile in the trusted client's MCP settings. In Glitchless Build use **Settings → Tools**. Give the one-time code and port only to `humanoit_pair`. Keep the code out of shell commands, files and logs. This path supports additional tools for hair, captures and projects with the corresponding permissions.
- **Browser tools** appear in the local launcher when the browser exposes `document.modelContext.registerTool`. Choose **Enable browser tools** only if the host can also discover and call WebMCP tools. An embedded browser alone is insufficient. This grants access to this tab only. With control enabled an agent can inspect, open panels, read and edit controls and preview settings, and tint hair or a whole garment. File access, viewport capture and paid workflows are excluded. Use **Stop browser tools** to revoke that grant. Use local MCP when WebMCP is unavailable.

Close Settings. Try “Show me warmer portrait lighting and slightly darker brows. Leave the changes unsaved.” The agent should inspect first, read current settings, make one small change at a time and verify each result. Use **Disable MCP** to revoke access. The offline `make` command and Build's `glitchless_human` tool continue to generate assets independently.

## Match skin and eyes in Three.js and Unreal

Run `node bin/glitchless-human portrait --source look.json --out Finish` or call `glitchless_human` in Build with `{"action":"portrait","source":"look.json","out":"Finish"}`. Omit source for defaults. The input can be a Humanoit look or an extracted project JSON. The output contains nine numeric controls, material helpers, a template with binding disabled, instructions and the MIT notice. No editor window or new character generation is required.

Follow the [skin and eye guide](src/skin-eyes.md) for the exact Three.js shader and Unreal commandlet workflow. Use this with a compatible textured character that already has two separate eye surfaces. Verify the texture channels, pose, lighting and display transform at the same frame before refitting geometry. The shaders approximate close-up lighting and corneal optics. The offline preset rig has a different layout.

## Bring a Humanoit hairstyle into a game

For an existing character, keep its animation rig and the original hair cards. Compare a close-up from the editor with one from the game before changing the face or the cut. If fine flyaways are missing, check for a hybrid groom. A new headless recipe will not reproduce an edited project.

### Three.js

From the same look as the character export, open Hair → Edit hairstyle → Bake → Runtime data. Extract the ZIP into a private folder called `HairBake` with `style.json`, `fibers.f32` and `locks/` at its root. Preserve the export notices. Run the following from the prepared kit, substituting your paths.

```sh
node bin/glitchless-human groom --source HairBake --out HairWeb
```

Glitchless Build can run the same conversion with `glitchless_human` and `{"action":"groom","source":"HairBake","out":"HairWeb"}`. Both folders must be inside the game and the output must be new. The converter validates a little-endian version 1 lock bake, preserves the priority order of detail strands and quantizes their positions within the original bounds. Keep `locks/frames` intact. The output includes `strands.bin`, `groom.mjs`, `groom.json`, `groom_material.py` and `Portrait-NOTICE.txt`. Keep the notice with the renderer. No editor, Blender process, photos or API credits are required for conversion.

Load the mesh with GLTFLoader. Call this once after loading and before starting animation. Pass the actual skinned card mesh and a fit function calibrated to this character. The example assumes the hair and rig already share bind space and use meters.

```js
import * as THREE from 'three'
import { installGroom, installHairCards } from './HairWeb/groom.mjs'

async function addHair(cards, fit, mobile) {
  const response = await fetch(new URL('./HairWeb/strands.bin', import.meta.url))
  if (!response.ok) throw Error('Could not load the strand data')
  const center = [0, 1.61, .01] // Replace with your fitted scalp centre.
  if (cards.geometry.attributes.tangent && cards.material?.isMeshStandardMaterial && cards.material.map)
    installHairCards(cards, { center, gloss: .33 })
  return installGroom(THREE, cards, await response.arrayBuffer(), {
    center,
    bones: ['c_head', 'c_neck', 'c_spine3'],
    maxFibers: mobile ? 4000 : 18000,
    distance: 2,
    fit,
  })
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

For headless import, also enable Python Editor Script Plugin and Editor Scripting Utilities. Place the authorized file at `SourceArt/Hair/Strands.abc` under the target project. Run the editor commandlet with the kit and project paths set for your machine.

```sh
"$UNREAL_EDITOR" "$PROJECT" -unattended -nosound -nullrhi -run=pythonscript -script="$KIT/unreal/import_groom.py"
```

The helper creates `/Game/PortraitGrooms/Strands` and refuses to replace an existing asset. To keep multiple bakes, set `GLITCHLESS_GROOM_NAME` to the source stem, such as `MerchantHair`. Import and binding are separate. A successful commandlet log confirms an asset with groups. Launch the game with rendering enabled to check the actual curves and the fit.

### Unreal strand material

For close-up strand separation, shimmering temples, lashes or a frame-rate comparison, follow [Unreal close-ups and frame timing](unreal/groom-unreal.md). The groom action also emits the guide, a separate groom-close.json recipe, an optional lash material builder and the standalone TAA and timing helpers. Keep the existing look as the control.

The ABC supplies the curves. The Runtime data bake from the same style supplies the finish. Edit `material` in groom.json to a new /Game path. Enable the Python Editor Script Plugin. With the target project closed, run the generated helper from the game root.

```sh
export GLITCHLESS_GROOM_FINISH="$PWD/HairWeb/groom.json"
"$UNREAL_EDITOR" "$PROJECT" -unattended -nosound -nullrhi -run=pythonscript -script="$PWD/HairWeb/groom_material.py"
```

Assign the generated Hair material to strand slot zero on the Groom component. The helper leaves the mesh and level alone. Keep FileTint at zero unless the ABC has usable strand colors. For a revision use a fresh path or set rebuild to true for a generated material whose graph you intend to replace. The material uses the native strand tangent, seed and root distance. Keep card materials separate. Start with moderate roughness and low specular. A light restricted to hair can soften a harsh scene reflection. Check the actual level with rendering enabled.

Use a Groom Binding asset for a deforming scalp. For a rigid fit on an existing animated head, attach a Groom component to the actual head bone. Its relative transform is the groom-to-mesh fit relative to that bone's reference transform. Avoid applying the head translation twice. Use the Hair shading model with hair strand usage enabled. Blend the root and length pigments with Hair Attributes U, vary brightness with Seed and check the imported BaseColor before using it. Check warm key light, backlight and reflections on the crown. A separate lighting channel can tame a harsh scene reflection without changing skin exposure.

Keep the fallback card section available. Check `UGroomBlueprintLibrary::IsHairStrandsSupportedInWorld`, successful load and a nonempty groom before suppressing it. Reference the assets for cooking. Check in game, including the fallback, with the dialogue camera and a moving character. A rigid groom follows the head only. Bind or simulate long locks when the action takes them through the shoulders.

## Run the prepared kit

Use Node.js 22.12 or later. The prepared kit includes `runtime/` and needs no npm install. For the second character install Blender separately. From the extracted kit directory run the following commands.

```sh
node bin/glitchless-human describe
node bin/glitchless-human make --recipe examples/pilot.json --out Ren-01 --web
node bin/glitchless-human make --recipe examples/imani.json --out Imani-01 --blender --web
```

Open `Ren-01/index.html` directly in a modern WebGL 2 browser. Drag to rotate, scroll or pinch to zoom, and switch between Idle, Reach and the bind pose. Clicking a selected camera button returns to the portrait. Append `#clean` to hide the controls. Save GLB exports the embedded model byte for byte. Keep the accompanying `notices/` and `recipe.json` with any copy of the GLB.

For automation, omit `--web` to skip the viewer. Use `--recipe -` to read one JSON object on standard input. The parent directory must exist. Each run creates a fresh directory and refuses to overwrite an existing one. Success returns a JSON manifest on stdout. Failure returns a nonzero exit status and a JSON error on stderr.

```sh
printf '%s\n' '{"name":"Mira","body":{"height":171,"frame":-24},"iris":"#417154","clips":["Idle"]}' |
  node bin/glitchless-human make --recipe - --out Mira-01
```

## Talking photo rigs

Generate with photos and --audio to get the fitted PhotoSmile curve in Dialogue. For directed timing, edit the smile column in dialogue.json and pass it with --dialogue and the same audio. Review a held grin, blink and consonant closure. The frame-level blend also ships in speech-layer.mjs for live line banks. See [portrait checks](skills/realistic-humans/head-fit.md).

## Match portrait framing

Use `MatchHumanPortraitCamera` on a dedicated Unreal review camera with Three.js effective vertical FOV and the active render size. Follow the [lens comparison](src/skin-eyes.md) before changing a jawline. Photo fits now check eyelid clearance through a blink and, when the smile is clear, estimate four individual upper incisors. The [photo guide](skills/realistic-humans/head-fit.md) covers confidence and fallbacks.

## Make a rigged likeness from 2 to 6 photos

The local photo path uses Humanoit 1.5 iris and facial hair analysis with the kit’s own multi-view contour, glasses and smile fitting. Check `face.likeness` in `fit.json` and [review the fit](skills/realistic-humans/head-fit.md) before replacing a rig.

Use 2 to 6 different photos of one authorized adult in any order. Include a clear front view with both eyes visible. A second, slightly angled photo helps with color and shape. Try a relaxed mouth and an optional smile under even light. Use JPEG or PNG files at least 96 pixels on each side, up to 25 megapixels and 32 MiB per file.

```sh
node bin/glitchless-human make --photo front.jpg --photo angle.png --out Portrait01 --web --blender
```

For more depth, repeat `--photo` with a three-quarter view and a true side profile. Keep the camera near eye level, with a similar distance and lens for each shot. Turn the head without tilting it. Leave the nose, lips and chin clear against a plain contrasting background. Include the whole hairline and the visible eye. For a static comparison save `{"clips":[]}` in still.json and run

```sh
node bin/glitchless-human make --photo front.jpg --photo angled.jpg --photo three-quarter.jpg --photo side.png --recipe still.json --out Study01 --blender
```

Check `geometry.inputs` in `fit.json` even with just two photos. A clear front and an angled view can constrain depth. The fitter aligns each camera separately, then adjusts a shared face while limiting the influence of smiling mouths. The camera fit uses a scaled orthographic approximation. `geometry.alignment.views` reports the weighted landmark residuals directly before and after the shared shape solve. Lower values indicate a closer projection onto those same landmarks. They do not measure identity or accuracy from an unseen angle. The solver rejects triangle flips. The residuals and `geometry.depthChange` use 64 units per eye spacing.

The input numbers start at 1. Up to two views provide facial color. With a front and a true profile the fitter uses the front for color and the observed side outline for depth. With similar angles `geometry.method` reports a fallback. `face.browTrace.photos` lists views where a continuous brow ridge survived the frame mask. The eye and eyebrow fits are independent. A clearer view without glasses can help.

Check `hair.method` for `signed silhouette`. Short hair needs a visible crown in a front photo and supporting evidence in another view. `hair.hairline` and `hair.crown` are heights above the eyes in eye spacings. `hair.curl` estimates fiber bend from 0 to 1 using local contrast and direction. Texture, glare and blur can bias it. `hair.envelope` compares signed guide edges to the front mask before thickness bounds and tessellation. A usable side mask adds `hair.profileEnvelope`. A null profile means depth is estimated. The short-cut fallback uses hairline height. A recipe cut override wins. Compare the GLB strips and Blender fibers from the front and both sides.

Check `describe` for `photos.ready`. Generation runs offline. Blender is optional. The local [MediaPipe face detector](https://developers.google.com/edge/mediapipe/solutions/vision/face_detector) and landmarker use [ONNX exports](https://github.com/yakhyo/mediapipe-face-mesh-onnx). To upgrade an existing prepared runtime with ONNX Runtime already installed, run `python prepare_photo.py` once. The preparation step downloads checksum-pinned public models and a decoder.

The fitter estimates each brow, eyelid opening, lip contour and jaw from the selected views. It maps skin color to the face using matching landmarks, suppresses glare and broad shadows, and excludes detected frames and open mouths from those regions. The game mesh has a curved cornea, skinned lid margins and separate color, normal and roughness maps. Blender adds strands, skin scattering and fine texture. Use soft light and keep the eyes sharp. If possible include one view without glasses. The kit estimates skin hidden by frames and cannot recover detail missing from the selected images.

For the nose profile, add a side photo with the bridge, tip and upper lip clear against the background. The fitter checks the position of the tip relative to the eyes, then uses the visible edge above and below the tip to refine the bridge and underside. Check `face.noseProfile` in `fit.json` for the contributing photo numbers and sample count, including the tip. The field is absent when no single view provides enough detail across the bridge, tip and underside. The original depth fit then stays in place.

To fit the cheekbones and jaw, include a relaxed, nearly straight-on face with both sides of the jaw visible. In `fit.json`, `face.contour.photos` lists the input numbers used for width. The fitter downweights turned views and skips small faces and wide-open mouths. It compares three bands of the projected mesh with the observed spans. The signed `change` values for cheek, jaw and chin are lateral adjustments per side in units of 1/64 of the eye spacing. Positive values widen the mesh. Overlapping adjustments fade near the eyes and mouth. A `landmark fallback` keeps the initial outline when there is no reliable front view.

The skin fit compares each lower lid with the cheek on the same side. It skips color samples behind glasses and limits shadow and glare near the eye. Compare front and angled portraits with the same camera and lights, then move the key light to check that the shadow under the lid moves naturally.

Include at least one sharp photo with relaxed brows, open eyes and a clear view of the iris. For a person who wears glasses, a photo without frames can help the fit. Restore the glasses with `--glasses black` if needed. `face.eyeFit.photos` in `fit.json` lists the input numbers used to estimate lid curves, outer corner tilt, brow height and iris diameter. This step skips small, steeply angled or obscured eyes. If either eye lacks a usable view, the report shows `landmark fallback` and the fitter keeps its simpler estimate. Inspect both corners and the upper lid in front and three-quarter portraits. Catchlights depend on scene lighting. With Blender the upper and lower lash roots follow the lid edges on the rig.

Check `face.irisPhoto` and `face.maskedFrames` in `fit.json` for the source of the iris color and which input numbers had frames masked. A null iris source means the kit used a fallback. Set `iris` in the recipe for a color correction. For a still rig use a recipe with `{"clips":[]}` and omit audio. The GLB retains the rig and expression controls. Blender renders just the neutral portrait.

With layers, a front photo can also supply `hair.hairline` (height above the eye line) and `hair.part` (signed offset from the center, positive to the viewer's right). Both are estimates in eye spacings. A missing or null part means the masks lacked a clear, consistent seam. The default offset then follows the estimated sweep. A recipe's `sweep` overrides the direction. Use a side photo to help keep loose strands clear of the near eye. Check the game ribbons in the GLB as well as the finer individual strands in Blender. Both follow the same groups of guides at the crown, temples and nape.

For a runtime with face detection already installed, add hair detection with `python prepare_photo.py --hair-only` once. Check `photos.hairSegmentation` in `describe`. The [MediaPipe selfie segmenter](https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter) runs locally using the [ONNX conversion](https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX). Both views must show hair hanging beside the face to select layers. Otherwise the short-cut estimate remains. Check `fit.json` for the suggested and selected cuts and the left and right lengths measured below eye level in units of eye spacing.

* Include the crown and both sides of the hair. Use `--recipe` with e.g. `{"cut":"layers","hair":"#392519","tips":"#d6bf9e","drop":0.9,"sweep":1}` to correct a missed cut. The root and tip colors are independent. Drop ranges from 0.4 to 1.75 eye spacings and sweep is 1 or -1. This preset approximates loose, parted hair. The GLB uses tapered ribbons attached to the head. Blender follows those same guides with fine strands. Hair does not simulate independently.
* For a still rig pass a recipe with `{"clips":[]}` and omit audio and motion options. The mesh retains the expression controls. Blender renders one portrait.

* In Build pass `{"action":"make","photos":["front.jpg","angle.png"],"out":"Portrait01","web":true,"blender":true}` to `glitchless_human`. Supply 2 to 6 game-relative paths in photos. Use the CLI for absolute paths outside the project. Omit stock character selection.
* `fit.json` records the front, resting and smile input numbers starting at 1, plus warnings. The fitter does not verify who appears in the photos. A missing smile uses a generic Smile clip. The kit fits a template from projected landmarks and available outlines. Hair shape and color, glasses, iris, facial hair, unseen angles and body proportions are approximate. Height defaults to 178 cm. Override it with a recipe such as `{"body":{"height":171}}`.
* `--glasses auto|black|off` sets the frames. For a clear frontal standing photo add `--shirt` to sample fabric below the neck. This repeats a swatch over a fitted outfit. It estimates short sleeves from visible forearms and trouser color from a longer shot. The fit report lists these estimates. Obstructions, shadows or nearby objects may affect them. Use a wardrobe preset instead for a tailored garment or cloth simulation. In Build use `glasses` and `shirt`.
* Review Idle, Reach, Blink and Smile in the GLB viewer. With Blender, check the packed character.blend and portrait.png. A non-speaking fit with the Smile clip also renders smile.png. Keep the original photos and options for a later run with recipe.json. A dialogue run keeps PhotoSmile separate from speech shapes.
* Treat originals and outputs as private. The kit stores fitted parameters and derived texture pixels. It does not copy the source photos or their paths into the output. Keep personal assets out of the kit, shared builds and version control unless explicitly intended for distribution.

## Sword actions

Use `make --sword --web` to bake grip, five cuts and a thrust with the actor. [Customize the keys and attach a blade in both engines](skills/realistic-humans/sword.md).

## Wardrobe

Follow the [wardrobe design guide](skills/realistic-humans/wardrobe.md). Author panels in data or use the [Blender exporter](skills/realistic-humans/scripts/export_garment.py) and pass `--garment panels.json` to make. Keep those inputs with the recipe. For a voiced roster use [performances](skills/realistic-humans/performance.md) to bake each recording and check the moving rig.

Start with the actor's occupation, setting and daily movement. Keep their face, body and voice take fixed across fittings. Read the clothing silhouette from the gameplay camera before adding trim. Choose a cut for the role. Reserve guild for an explicitly requested embroidered waistcoat.

| Preset | Garment and materials | Where it reads best |
| --- | --- | --- |
| `athletic`, `boxing` | Configurable neckline, straps, piping and shorts | Fitted sleeveless designs. Check guard and overhead reach. |
| `ranger` | Fitted field coat, leather bracers, shoulder guard, harness and optional split tails | Outdoor travel and close combat |
| `guild` | Embroidered waistcoat, gathered sleeves, brass fastenings and tall boots | A period market or guild. The branch motif identifies an orchard worker at conversation distance. |
| `civic` | High collar, offset closure, angled yoke and a small role patch | Municipal or technical work. The light shoulder panel stays visible from behind. |
| `rain` | Weathered hide over rib knit, turned lapels, zip, flap pocket and ankle straps | A courier on a wet road. Check the grazing light across the folding elbow. |

In Build pass a preset name as `wardrobe` to `glitchless_human`. For a local comparison run these commands from the kit directory.

```sh
node bin/glitchless-human make --recipe examples/imani.json --wardrobe ranger --web --out Fitting-A
node bin/glitchless-human make --recipe examples/imani.json --wardrobe civic --web --out Fitting-B
node bin/glitchless-human make --recipe examples/imani.json --wardrobe rain --web --out Fitting-C
```

For custom colors put a wardrobe object in the actor JSON as in [the courier recipe](examples/courier.json). Pass the recipe alone to keep the customization. An explicit preset argument replaces the whole wardrobe, including overrides. With neither option the actor keeps the original racing suit.

```json
{"wardrobe":{"preset":"ranger","outer":"#174b43","under":"#c2b598","trim":"#d8a85d","fit":"regular","wear":0.26}}
```

Only `preset` is required in that object. Supply `#RRGGBB` colors for the shell, contrasting cloth and trim. Fit can be `close`, `regular` or `relaxed` and changes panel ease. Wear runs from 0 to 1 and controls variation in the surface finish. The resolved choice is saved to recipe.json and the scene metadata. Reuse the original voice, motion inputs and Blender settings when rebuilding a performance.

The offline generator drafts panels against the character in the bind pose using Humanoit's clothing helpers, resolves contacts and transfers skin weights. Each GLB has a shared skeleton with separate facial and clothed meshes. Load the whole glTF scene. Cropping it to the first mesh loses the clothing and legs. The kit fits these three patterns. Arbitrary garment meshes need their own bindings. Extreme body settings and deep bends may clip. Review shoulders, wrists, hips and feet during a turn, stride and pickup. Profile the high-detail geometry and author lower levels of detail for crowds.

The design studies draw on [Ophélie Gomes's layered tailoring](https://ophe_lie.artstation.com/projects/rl5XL5), [Julie Harff's approach to character and costume](https://blog.quanticdream.com/qd-me-julie-harff-costume-designer/) and [Capcom's Requiem gallery](https://news.capcomusa.com/2026/03/13/capcom-snapshots-grace/). The patterns and swatches are original. No reference images are shipped.

### Cloth in motion

For cloth physics, pass `wardrobe: "ranger", cloth: true, tails: true, locomotion: true, web: true` to Build. The short hem works on all four outfits. Optional tails lengthen the backs of ranger and guild coats. In recipe JSON nest both flags under `wardrobe`. To restore the ordinary short cut, pass `--no-cloth` or set `cloth: false` in the Build request. Existing recipes stay on the original rig by default.

```sh
node bin/glitchless-human make --recipe examples/courier.json --cloth --tails --locomotion --web --out Travel
```

The GLB keeps 127 body joints and adds 80 hem and 48 sleeve controls. The waist and cuffs stay attached. The solver runs at 90 Hz with stretch, shear and bending constraints, drag, gravity, limited travel and approximate contacts at the thighs, hands and forearms. Expect softer motion on guild sleeves and less travel on civic and rain. Review wrist contact, deep bends and rapid turns. There is no cloth self-collision, terrain contact or automatic setup for third-party clothing.

The exporter samples the character clips, including retargeted motion, and writes ordinary translation and rotation tracks. Inspect the bake in index.html, Blender or Unreal. Keep all cloth tracks on the same playback clock as the body. Unreal uses baked secondary motion. Live wind and unplanned accelerations require runtime simulation. Imported animations without these tracks will move the control parents only. To change a performance, re-export from the motion inputs.

Three.js play.html computes a live result from the final pose. For your own controller load the whole GLB in metres, with Y up and unit scene scale. Use the module beside the GLB. Skip the baked tracks before creating mixer actions to save work. Sample after setting the actor position and blending all body animation, then render. Use real seconds and a world-space wind velocity in metres per second. A missing wind vector means still air. Call `fabric.reset()` after warping the actor or seeking.

```js
import { createCloth } from './cloth.mjs'
const fabric = createCloth(THREE, gltf.scene)
if (fabric) {
  for (const clip of gltf.animations) {
    clip.tracks = clip.tracks.filter(t => !t.name.startsWith('cloth_'))
  }
}
const wind = new THREE.Vector3(1, 0, 0)
function frame(dt) {
  mixer.update(dt)
  fabric?.update(dt, wind)
  renderer.render(scene, camera)
}
```

Use one solver per actor. Check `cloth.peakMm` in the build result for maximum control displacement during the exported clips. This measures movement relative to the pinned shape. Inspect clearance from the body separately.

## Headless Blender

For a close-up add `--blender`. Tested on Blender 5.3.0 with its bundled Python, glTF importer and CPU Cycles. Set `GLITCHLESS_BLENDER` to an absolute executable path for a custom install. Otherwise the launcher tries the standard macOS app, then `blender` on PATH. It runs in background mode with factory settings and automatic script execution disabled. Each pass times out after 15 minutes. A missing binary or failed render exits with an error.

1. [The groom pass](blender/groom.py) samples the fitted mesh, traces short rays for contact shading and grows tapered hair, eyebrows, lashes and optional beard stubble. Strips inherit skin weights. Lashes also follow the Blink morph. The adapter opens the eye sockets, fits the eyes and writes the rig and materials into `character.glb`. This is the game asset.
2. [The studio pass](blender/studio.py) imports that GLB and verifies the bones, morph and clip names. It adds skin scattering, finer surface detail, head-bound hair curves, studio lights and a 78 mm camera. `character.blend` contains the packed textures. `portrait.png` is a 1600 × 1080 Cycles render. `blender.json` records the imported rig and curve count. Blender-only materials, backdrop and extra curves stay in the scene.

Use `character.glb` directly for the game. Re-exporting the studio can include unwanted objects and change the animations. See [Blender glTF material support](https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html) and [Principled BSDF](https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/principled.html). Keep a separate copy of the editable scene before hand edits. Rendering from that file again writes to the adjacent portrait.png.

## Choose a look

| Recipe | Controls and intended use |
| --- | --- |
| [Ren](examples/pilot.json) | One art-directed adult character for portraits. A 4096² color atlas, 2048² detail normals and roughness, skinned tapered hair ribbons, independent eye geometry and racing leathers. Retain the example colors and crop. Body proportions and eye color can vary. The painted face, beard and much of the hair color are fixed. Wardrobe can replace the jacket. |
| [Imani](examples/imani.json) | A second adult pilot with a measured two-view face, short hair, a fitted jaw, cheeks, nose and lips, and teal panels on the racing suit. Use as the starting point for new faces. |
| [Sport](examples/runner.json) | Procedural gameplay prototype with a 2048² color map. Vary skin, iris, hair, suit and accent using six-digit hex colors, stubble from 0 to 1 and cut from crop, buzz, layers or shaved. This is the CLI default. |

All looks use 29 body controls. Query `describe` for exact fields. Height is in cm from 145 to 210. Other body values are relative offsets from −100 to 100. Test modest changes first, especially at the shoulders. The height describes the body before hair and footwear. Use `"clips":[]` to export only the rig and Blink target.

Set optional `features` fields between −1 and 1. Positive values widen the jaw and noseWidth, project the cheeks and noseDepth, and add volume to the lips. Zero keeps the base shape. These controls make small changes to the mesh. They do not retouch the color map.

| Example | Game triangles | GLB size | Extra curves in Blender |
| --- | ---: | ---: | ---: |
| Ren, base | 203,199 | 37 MB | — |
| Ren, Blender | 264,107 | 46 MB | 70,869 |
| Imani, Blender | 200,354 | 36 MB | 42,417 |

Each example is a single high-detail mesh with 127 joints. The body, clothing and boots share a skinned surface, which can stretch under the arm during Reach. The GLB carries bone animation and a Blink morph. For speech, pass a voice file as shown below. The example meshes omit live pose correctives, cloth physics, facial performance capture and distance LODs. Budget texture memory and build lower LODs before instancing characters. See [art sources, generation prompts and review notes](looks/ren/SOURCES.md).

## Movement and game actions

The default export includes Idle and Reach. Add `--locomotion` for motion-captured Walk, Run, Jump and Leap plus authored StrafeLeft and StrafeRight. Add `--actions` for those clips, Idle, four action controls and five motion-captured variations of Arc. These sets work offline without Blender.

```sh
node bin/glitchless-human make --recipe examples/pilot.json --actions --web --out Hero
node bin/glitchless-human make --recipe examples/runner.json --locomotion --travel --out RootMotion
node bin/glitchless-human make --recipe examples/pilot.json --locomotion --motion Pickup=take.bvh --motion 'Wave=actor.glb#Wave' --web --out Actor
```

Open `Hero/play.html` for the interactive Three.js scene. Move with WASD or the arrows, hold Shift to run, press Space to jump and drag to orbit. A touch stick supports walking and running. Use E for voice, F to cycle imported actions and 1–4 for the four built-in actions. With `--actions`, choose Play demo or open `play.html#blend` to see ten Arc inputs grouped into four sequences. Use `play.html#demo` for the longer showcase. Press Q to switch between facing along the camera and turning with movement. In strafe mode A/D step sideways and S backsteps. Hold Shift+W or A/D and tap 1 for Arc or 2 for Pulse. On a phone hold the stick with one finger and tap the action with another. Use `index.html` for isolated review. The player needs Idle and the full in-place movement set. With a custom recipe containing no Idle, include Idle explicitly or select `--actions`.

| Clip | Intended use | Timing |
| --- | --- | --- |
| Walk, Run | Loop with a shared stride phase. Match Walk at 19% to Run at 0%. | Read distanceM and speedMps per character. |
| StrafeLeft, StrafeRight | Step left or right without turning the actor. | Both share one stride phase with forward locomotion. |
| Jump, Leap | Jump from standing or carry forward movement through Leap. | flightSeconds records takeoff and landing in the clip. |
| Arc | A sweeping light-blade effect. | trailOn, crest, trailOff |
| ArcDrive, ArcCross, ArcReturn, ArcRise, ArcSweep | The five takes used by the Arc control. | trailOn, crest, trailOff, chainAt, recovery |
| Pulse | A brief science-fiction energy burst. | charge, release, fade |
| Jetpack | Take off, hover briefly, descend and recover. | ignite, lift, hover, descend, touchdown |
| Dodge | Lean out of the way and recover in place. | lean, low, recovery |

`motion.json` and the GLB animation extras carry these markers in seconds. Play one-shots once and blend back to movement. Dispatch a marker when the playhead crosses its time. Clear active effects on cancel. The clips have no game logic. [The Three.js effects module](src/effects.mjs) draws temporary props, particles and lighting in play.html. The GLB contains the actor and skeletal motion. Recreate effects in other engines with animation events such as Unreal Anim Notifies. Video sound effects belong to the demonstration mix.

### Chain Arc variations

Hold **Shift+W** and tap **1**. Tap again while the first animation plays to queue one follow-up. Change to **A** or **D** before it starts. A held key does not auto-repeat. On touch devices tap **Arc** with a second finger. Use **2** for Pulse. The player displays the chosen take. Use the clip buttons in `index.html` to inspect each take or the original Arc by itself.

| Take | Preferred movement without recent history | CMU source |
| --- | --- | --- |
| ArcDrive | Run forward | 124_01 |
| ArcSweep | Walk forward | 124_09 |
| ArcReturn | Strafe right | 79_92 |
| ArcCross | Strafe left | 124_07 |
| ArcRise | Stand or backstep | 124_13 |

The same input can produce different results. Both samples resolve a tap at playback time. Normalize forward and right velocity by the actor's run and side speeds. Choose the closest `preferredVelocity` in `motion.json` by squared distance, adding 100 for the last take and 0.85 for the one before it. Clear this history after 2.4 seconds outside the sequence. A new direction never replaces an active take.

Each 1.2-second take allows one pending tap. When playback crosses `events.chainAt` (0.817 seconds), select the next take from current velocity, carry over the unused frame time and crossfade the poses over 260 ms. A later press during recovery starts the transition immediately. Extra taps while a request is pending merge into that request. The demo specifies only movement and button presses. Imported motions remain independent until reviewed and explicitly assigned a family, preferred velocity, markers and layer.

### Blend a moving attack

The runtime combines independent clips. The GLB does not need a separate clip for every movement and action pair. See [the shared calculations](src/blend.mjs) and [the live player](src/play.html).

1. Derive forward and lateral speed in actor space. Use a shared normalized phase. Advance it from the velocity divided by each stride distance. Weight the side step by its share of the combined phase rate. Reverse Walk for a backstep. Use the idle pose at zero speed.
2. Read `layer` and `branch` in motion.json. Arc and Pulse affect c_spine0 and its descendants while moving. Keep the root, pelvis and both legs on the base pose. Pulse eases in over 280 ms and out over 320 ms. The Arc variations use 260 ms at each end. When speed stays below 80% of walk speed for 300 ms, ease the lower body toward a planted pose over 200 ms. This keeps a quick reversal from dropping the hips. Keep the gait clock running even while the action recovers. Three.js gives speaking priority over the head, eyes, jaw and facial tracks.
3. Keep Jetpack, Dodge, jumps and custom imports as whole-body clips by default. Review contact points before masking custom motion. For a new game add its own movement controller, action rules and effects. Check both strafe directions, diagonals, stopping during a gesture and reversals. Replay with the overlay disabled and compare the pelvis and feet to isolate interference from ground slip.

### Make the moving pose read clearly

Review the action with the effect turned off, at normal and half speed. The original 1.4-second Arc is available for comparison. Each variation uses retimed motion capture for the upper body with authored gaze, wrists and light trail. Look for simultaneous holds that make the pose feel rigid. Check the end of the animation at a few stride phases. The exporter tests the local rotations of the spine, lower arm and wrist for prolonged holds through the center of Arc.

Each Arc take has its own `ribbon` array in motion.json for the visual effect. Interpolate its unit vectors in actor space at the normalized clip time, then normalize again. Both previews connect recent samples of the glow with a short fading surface. In Unreal the sample enables the bundled Procedural Mesh Component plugin. Use exports and player code from the same version.

### Movement options

The default keeps horizontal travel under game control. `--travel` writes the captured displacement on body_world and omits the interactive player. Do not drive the controller a second time. Vertical jump and jetpack motion are baked into the hips. For physics-driven altitude remove that track's vertical excursion before layering the pose. The sample uses a flat surface. Steep terrain needs foot placement and collision handling in the game.

For custom motion supply up to eight `--motion Name=FILE` options with distinct clip names. Use Blender 5.3 and a local animated humanoid BVH, FBX or GLB up to 90 seconds. Select a particular action with a quoted `#Name` suffix. Keep the originals and supply the same --motion bindings again when rebuilding a saved recipe. The retargeter fits the main body joints, head direction and feet. Check the joint map, offsets, hands and contacts on the new proportions. It does not transfer a source face rig or finger animation. A video needs a separate motion capture step.

Use an authorized Mixamo animation download or a [Meshy animation library](https://docs.meshy.ai/en/api/animation-library) export. For a new Meshy clip use the [animation API](https://docs.meshy.ai/en/api/animation) with a compatible Meshy rig task, then supply the downloaded animation file. This path never uploads an actor or buys animation credits.

## Fit another original face

Use an original or authorized reference. The kit projects a texture sheet and applies the supplied shape offsets. It does not reconstruct a head scan or infer landmarks. Try the included [Imani sheet and prompt](looks/imani/SOURCES.md) first.

1. Make a folder with `portrait.png` and `landmarks.json`. Use an RGB PNG up to 16,777,216 pixels. Put the straight-on view on the left and the profile looking left on the right. Match head size, neutral expression, lighting and eye level. Keep the hairline, ears, chin and upper neck visible. Soft diffuse lighting avoids painted highlights.
2. Copy the [landmark template](looks/imani/landmarks.json). Measure pixels from the upper left of the entire sheet with x increasing rightwards and y downwards. Use the viewer's left and right pupils, their average y, the brow centerline, central hairline, base of the nose, closed lip seam, mouth width from corner to corner and bottom of the chin. For the side view use eye center, ear center x and chin bottom y. The profile coordinates include the width of the front view.
3. Copy the Imani recipe and set name, skin, hair, iris, cut and face offsets. Run the command below with your folder. Inspect both profiles under a second light and adjust the landmarks or offsets if the jaw, brows or mouth drift. Choose a separate wardrobe preset to change the jacket.

```sh
node bin/glitchless-human make --identity looks/imani --recipe examples/imani.json --blender --web --out Face-01
```

`--identity` overrides look with `custom`. The saved recipe omits the local path and source sheet. Keep that folder separately and pass it again for a rerun. The GLB includes the projected appearance.

## Animate a character from an MP3

Give the agent the local audio file and the character's recipe. If Glitchless Build already produced an MP3 through its ElevenLabs MCP, reuse that file. For a downloadable result, save the audio on the machine running this command first. The animation step never calls a voice service and needs no API key or transcript.

```sh
node bin/glitchless-human make --recipe examples/imani.json --audio "line.mp3" --web --out Speaker
```

Reuse the character's recipe.json with its original inputs. For a photo fit, repeat all `--photo` arguments and any `--shirt` and `--glasses` options. For a prepared art sheet, repeat `--identity`. Add `--blender` for close-ups. The audio replaces embedded cues unless you supply an explicit `--dialogue` file. The output manifest includes the input format, gaze, model and number of detected speech sounds under `analysis`. It names the following files.

| Output | Use |
| --- | --- |
| character.glb | The Dialogue clip contains the eye and jaw rotations and 16 facial shapes with acting enabled. Both dental arches, the tongue and the mouth interior are part of the rig. |
| dialogue.wav | Synced playback audio. In a game start this file on the same clock as Dialogue. The GLB contains motion only. |
| dialogue.json | Editable timing for the mouth, gaze, head and blinks. The recipe also stores these keys. |
| index.html | With `--web`, open locally, select Dialogue and press **Play audio**. The viewer starts muted. |

Use one speaker per file. Keep takes between 0.5 and 90 seconds and at most 64 MiB. The kit decodes MP3 and mono or stereo 16-bit PCM WAV locally. For additional formats including FLAC and Ogg the optional FFmpeg executable must be on PATH or set via `GLITCHLESS_FFMPEG`. Some container formats need conversion to a seekable WAV first. Split long recordings at natural pauses. Clean recordings work best. Crosstalk, background music and strong effects can trigger unwanted motion.

The bundled English HuBERT model estimates speech sounds in overlapping windows. Their timing and loudness drive the jaw, tongue, lip rounding, spreading and closure. The eyes and head use procedural gestures based on phrase breaks, emphasis and the selected acting cues. Review fast lines, unusual pronunciations and other languages. The playback WAV and analysis use the same decoded range, accounting for encoder delay when available. The viewer uses the audio clock while sound is on.

### Estimate emotion from a voice

Plain `--audio` runs two local models. HuBERT estimates sounds and the [SUPERB Wav2Vec2 classifier](https://huggingface.co/onnx-community/wav2vec2-base-superb-er-ONNX) estimates neutral, happy, angry or sad delivery over short speech segments. The kit uses loudness, duration and how periodic the voice is to soften uncertain guesses. A quiet, breathy phrase can get a soft performance, and a short outburst can read as surprised. These are acting suggestions. A recording cannot establish the speaker's internal state. Laughter, sarcasm, whispers and mixed emotions are especially ambiguous.

The manifest's `analysis.predictions` lists the raw guess, relative score and resulting direction per phrase. The score ranks model outputs and is not a calibrated probability. `dialogue.json` records the final direction under `emotions`. Each cue has a start and end in seconds, an emotion name and strength from 0 to 1. To change one beat edit the cue and rerun with `--dialogue` and the original recording. Full takes can use `--emotion happy`, `--emotion sad` or another choice from `describe`. Use `--emotion off` to skip the classifier and the five extra morphs.

The acting pass layers anticipation, easing, head rotation, upper body lean and gaze over the speech gestures. A blink takes precedence over wide eyes, and a mouth closure attenuates corner movement. Review performance from the shot camera, including pauses. At a hard cut, allow time for the initial expression to develop.

### Build and automatic timing

When the Realistic humans skill and game-local tools are enabled, Build observes supported speech results on its connected ElevenLabs gateway. Use `glitchless_human` with `{"action":"takes"}` in the same game. Follow with `{"action":"make","take":"<selected id>","out":"Hero","actions":true,"web":true}`. Use the exact variation you want. You can also pass a project-relative MP3 or WAV as audio. Build matches the original bytes even after a rename and asks for an explicit take when multiple recordings match.

Build retains up to 32 takes per game on this host, keyed by game path under `~/.glitchless-build/voice-takes`. Each can include the tagged script, character times, recording digest and local audio. The observer accepts bounded JSON and SSE replies and audio from inline data or the ElevenLabs content host. A metadata-only take needs the local audio file. Responses over 3 MiB and streamed downloads over 8 MiB can require a manual audio or tag file. Build never requests a second speech generation to recover metadata.

With a standalone recording, place line.tags.json next to line.mp3 or pass --tags explicitly. The CLI also recognizes line.mp3.tags.json. Use --no-sidecar to ignore neighbors. When a provider omits the brackets from its alignment, the kit can match the spoken characters to the original script. A mismatch falls back to estimated tag positions. A sidecar carrying an audioSha256 for a different recording is rejected. The generated dialogue.tags.json contains reusable timed directions for the exported dialogue.wav. Keep the original provider response private.

### Preserve ElevenLabs v4 directions

If you already have the MP3, give it to the CLI. If you are generating new audio, the [Eleven v4 audio tags guide](https://elevenlabs.io/docs/help-center/product/core-capabilities/text-to-speech/how-do-audio-tags-work-with-eleven-v3-and-v4) describes the `eleven_v4` model and bracketed directions. Preserve the tagged input or the original alignment from [Create speech with timing](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps). You can omit the base64 audio field from saved timing JSON. No provider key goes into this kit.

```sh
node bin/glitchless-human make --audio "line.mp3" --tags timing.json --recipe examples/pilot.json --web --out Take-01
node bin/glitchless-human analyze --audio "line.mp3" --tags script.txt > revised.json
node bin/glitchless-human make --audio examples/imani.mp3 --tags examples/imani.tags.json --recipe examples/imani.json --web --out Directed
```

| Input to --tags | Behavior |
| --- | --- |
| ElevenLabs JSON containing alignment.characters and alignment.character_start_times_seconds | Read bracket positions from the original character timing. A bare alignment object also works. Use the exact audio those timestamps describe. |
| UTF-8 text such as `[surprised] Wait. [whispers] Did you hear that?` | Estimate tag positions from the relative text lengths and nearby speech pauses. Save only the lines by the speaker in this file. |
| [Timed tag list](examples/imani.tags.json) | Use ordered objects with start in seconds, tag name and optional end and strength. When an end is supplied, automatic direction resumes there. |

Tags direct the following speech until another recognized tag or their specified end. The last direction wins when multiple tags coincide. Tag timing is shaped by detected speech boundaries. A recognized cue can start the acting just before a word and ease out after it. Unrecognized effects such as background noises increment `ignoredTags` and leave automatic direction available. Check `analysis.emotionTiming` for audio, alignment, estimated, explicit or override. A plain MP3 does not carry the original prompt.

Supported styles include neutral, happy, angry, sad, surprised, worried, curious, soft, warm, wry and laugh. Examples of mapped directions include `[voice breaking]` for sad, `[mischievously]` for wry and `[chuckles]` for laugh. The complete vocabulary is in [emotion.mjs](src/emotion.mjs). A provider may accept many more tags than the rig maps. Audio and tag times must have the same origin, so shift timestamps with the clip whenever you add silence.

### Two speaking characters

Use the [Blue Boat](examples/Boat.md) example to try both bundled MP3s. Each isolated voice has silence in the other speaker's lines. Both runs use the same optional stereo mix for playback. Use `--gaze left` or `--gaze right` in front view for a partner, or leave it at `camera`. The soundtrack and performance must agree within 50 ms.

```sh
node bin/glitchless-human make --recipe examples/pilot.json --audio examples/ren.mp3 --gaze right --soundtrack examples/boat.wav --blender --web --out Ren-talking
node bin/glitchless-human make --recipe examples/imani.json --audio examples/imani.mp3 --gaze left --soundtrack examples/boat.wav --blender --web --out Imani-talking
```

### Edit or direct a performance

Run analysis alone for an editable take. Change the keys you need, then supply the same recording with the edited take. No recognition runs when you pass `--dialogue`.

```sh
node bin/glitchless-human analyze --audio "line.mp3" > line.json
node bin/glitchless-human make --recipe examples/imani.json --dialogue line.json --audio "line.mp3" --web --out Revised
```

For a hand-directed example use [Ren's cues](examples/ren-dialogue.json) or [Imani's cues](examples/imani-dialogue.json) with `--audio examples/mirror.wav`. To build a silent performance supply just `--dialogue`. The optional third number in a mouth key scales the gesture from 0 to 1.1, default 1. Weighted tracks blend neighbouring sounds to smooth the jaw and anticipate rounded vowels. Leave M at full strength for a firm seal.

Each track uses strictly increasing seconds within `duration` (0.5 to 90 seconds). Supply an empty array for an unused track. Values ease between keys and hold before the first and after the last key. Add explicit rest poses in pauses. The generator samples the performance at about 30 frames per second.

| Field | Key | Direction |
| --- | --- | --- |
| mouth | `[seconds, shape, strength?]` | Place the peak of the gesture. Choose rest, M, F, T, S, SH, L, R, O, U, A, AH, E, I or TH. M closes both lips for M, B and P. F also covers V. |
| head | `[seconds, yaw, pitch, roll, brow, smile, squint]` | Yaw ±25°, pitch ±18°, roll ±15°. Positive yaw looks toward screen right in the front view. Positive pitch looks up. Brow ranges from −1 for a frown to 1 for a lift. Smile and squint range from 0 to 1. |
| eyes | `[seconds, horizontal, vertical]` | Degrees relative to the head. Use ±18° horizontally and ±12° vertically. Positive looks right and up in the front view. For a quick glance use two keys about 0.08 s apart. |
| blinks | `seconds` | Each time is a closed-lid peak. Pair occasional blinks with a change of attention. |

Match both endpoints for looping shots. Review a closed lip immediately before a plosive, a wide vowel, eye direction on both sides of the cut and the listener's reaction. The original fictional dialogue and production notes are in [Mirror](examples/Mirror.md).

## Use in a game

**Three.js** loads the embedded GLB in [the viewer](src/viewer.html) with [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html). For an existing game load `character.glb` in metres with +Y up and +Z forward. Add the scene, construct an AnimationMixer on it, play a clip by name and update the mixer each frame with elapsed seconds. The renderer, camera, lights, ground and marina plate belong to the preview.

**Unreal Engine 5.9 wardrobe and speech.** Use `make --unreal` or `glitchless_human` with action make and unreal true. Include audio when creating a speaking rig. The [import and recording guide](unreal/README.md) and helpers ship in the actor folder. Capture a fixed-step gameplay take to transfer the final pose, including speech and IK. Keep attachments and sound on the same clock.

**Unreal Engine 5.9 motion sample.** After generating Hero with `--actions`, run `node unreal/create-sample.mjs Hero NewLab` in the kit. Build the editor target and run the setup command in [the project guide](unreal/PierBlend/README.md). The local C++ sample replays the same inputs as the web demo in Play in Editor and supports live movement, Arc and Pulse. It uses the imported clips and a poseable mesh. The GLB and Unreal import alone do not add controls.

**Unreal Engine 5.9** can [import glTF using Interchange](https://dev.epicgames.com/documentation/en-us/unreal-engine/importing-gltf-files-into-unreal-engine). The kit also includes an unattended importer. Enable Python Editor Script Plugin, Editor Scripting Utilities and glTF Interchange support in a project. Point UE_CMD at UnrealEditor-Cmd and UPROJECT at the project file. From the kit root, with the project closed, run this command.

```sh
GLITCHLESS_GLB="$PWD/Ren-01/character.glb" GLITCHLESS_FOLDER=Ren01 \
  "$UE_CMD" "$UPROJECT" -unattended -nop4 -nosound -nullrhi \
  -run=pythonscript -script="$PWD/unreal/import_character.py"
```

For a photo character the importer rebuilds the portrait surface, eyelid edges, layered hair when present, and glasses with translucent lenses. Inspect the eyes through the lenses in game lighting. For a wardrobe, the importer joins the skinned meshes as sections of one skeletal mesh and keeps the import copy in `SourceArt/GlitchlessImports` inside the project. This lets the sample use the same animation component for the face and clothing. Preserve that copy for reimport. Body, wardrobe and custom panels may otherwise import separately. Check that layered gear retains its own material and texture maps, including when two layers use the same fabric.

This saves a new folder under `/Game`, including the skeleton, skeletal mesh and project-local materials compatible with morph targets. Inspect the log for `EXPORT`. A failed import can leave partial assets. Inspect them before retrying in a new folder. Ren uses the Momentum skeleton and needs retargeting for mannequin animations. The separate dialogue sample has two levels. Open RenStudio.uproject in 5.9 and play RenDialogue or ImaniDialogue after shaders finish compiling. Its WAV loops with each animation. The standalone importer creates the character assets. To stage another scene, schedule the WAV with the Dialogue sequence. Verify the local materials after reopening the project.

## Agent integration

Keep the extracted kit together. From its root, link the [skill](skills/realistic-humans/SKILL.md) once on the execution host and start a fresh thread. Use an unused skill path.

```sh
DEST="${CODEX_HOME:-$HOME/.codex}/skills/realistic-humans"
mkdir -p "$(dirname "$DEST")"
test ! -e "$DEST" && test ! -L "$DEST" && ln -s "$PWD/skills/realistic-humans" "$DEST"
node "$DEST/scripts/human.mjs" describe
```

The launcher keeps relative input and output paths in the game folder. For a guide-only installation put the kit’s bin directory on PATH. For Glitchless Build, stage the extracted kit root at `packages/glitchless-tools/human` before packaging the desktop app. Keep generated likenesses and game files outside that directory. Try this request with the skill enabled.

> $realistic-humans Use the MP3 ElevenLabs already generated to make Imani speak. Give me the Three.js preview, the GLB, playback audio, editable timing and notices.

## Rebuild from source

Only if `runtime/` is absent, run `prepare.py` with a Python 3.11+ interpreter that has NumPy. The script verifies SHA-256 hashes, selects fixed archive members and runs the pinned upstream packing script. The first preparation downloads roughly 362 MiB including both speech models. Allow several GiB of temporary space for the unpacked model and packing work. The prepared runtime occupies about 276 MiB. For offline preparation, `--archives DIRECTORY` reads the pinned inputs from [prepare.py](prepare.py), [prepare_voice.py](prepare_voice.py), [prepare_photo.py](prepare_photo.py) and [prepare_emotion.py](prepare_emotion.py). Use selfie.onnx for the segmentation model. The speech emotion weights should be named superb.onnx. To upgrade an earlier prepared kit without a runtime/voice directory, run `"$PYTHON" prepare_voice.py` once. If only the emotion model is missing, run `"$PYTHON" prepare_emotion.py`.

```sh
"$PYTHON" prepare.py
# For the full release, prepare the wizard from its separate checkout after the offline runtime.
node prepare_wizard.mjs /absolute/path/to/checkout
npm test
```

To build a new offline kit after running the tests, use `"$PYTHON" bundle.py Glitchless-Human.zip`. The destination must be new. The archive contains the portable guide, runtime, scripts, tests, source art, examples and notices.

The kit tests run validation in a source-only checkout. With the runtime prepared they also generate a real model, check joints, morph and clip data, verify the embedded viewer and exercise overwrite protection. Use `GLITCHLESS_TEST_BLENDER=1 npm test` with Blender installed to render a custom identity and check the packed file, lash motion, hair curves and clip durations.

## Provenance

Walk, Run, Jump, Leap and the five Arc variations derive from [Carnegie Mellon Graphics Lab motion capture](https://mocap.cs.cmu.edu/). The variations use short sports excerpts sampled in Blender. The original Arc, Pulse, Jetpack and Dodge use authored poses. Retain the [motion notice](src/Motion-NOTICE.txt) with exports. Additional imports remain subject to their own terms.

The prepared kit includes the normalized sports samples. To rebuild them as a maintainer, place the five MotionBuilder BVH files named above in a directory as `124_01.bvh` and so on. Run `node blender/prepare_variations.mjs DIRECTORY` with Blender 5.3 available. Check the source hashes in `src/sports.json` and review the resulting motions in both players.

The adapter code is MIT licensed. [Humanoit 1.5 at c4ebe88](https://github.com/azakhary/humanoit/tree/c4ebe8837b0713fc2cd6ee58fae908f007265278), Three.js 0.181.2 and pngjs 7.0.0 are MIT licensed. [Momentum Human Rig v1.2.2](https://github.com/facebookresearch/MHR/releases/tag/v1.2.2) uses Apache-2.0. The pinned packer transforms its common rig and LOD0 data. The kit includes their licenses and change notices and copies them with each export. It uses the standalone body path described in [Humanoit's licenses](https://github.com/azakhary/humanoit/blob/main/LICENSES.md). There are no Epic MetaHuman, game or Unreal Engine binaries in the generator.

The voice runtime packages [the quantized English HuBERT model](https://huggingface.co/ron-jo/hubert-base-phoneme-en-onnx) and [minimp3-wasm](https://www.npmjs.com/package/minimp3-wasm) with [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/tree/v1.22.0). The [quantized SUPERB model](https://huggingface.co/onnx-community/wav2vec2-base-superb-er-ONNX) is distributed with its Apache-2.0 notice. Version pins, checksums and attribution are in prepare_voice.py and prepare_emotion.py. Retain the license and notice files under runtime/voice when distributing the kit. The exported game assets contain no model weights or speech runtime. The example voices are synthetic. Use recordings and references you have permission to use.
