# A character that stays editable

## Working from pictures

Review permitted pictures in order. Identify the silhouette, fringe, hair length, eyes, skin tone, clothing layers, shoes, signature accessory and two or three dominant colors. Resolve conflicts against the brief. A drawing guides the agent's choices and is never baked into the character automatically. Mazat has no automatic face scan or multiview solver.

If the brief requests a concept, use the existing signed-in Gemini image tool in Build or the local Nano Banana skill. Reuse an existing render before generating. A useful prompt is “Original adult game character. Full body from head to boots. Neutral stance with arms slightly away from the torso. Front, left profile and back, consistent proportions, same hair part and outfit in all views. Plain grey backdrop, even light, clear flat colors, no type.” Add the creator's direction. Check the returned image, preserve it in the game's art folder and pass its relative filename as reference. Add another job only for an approved change. Avoid credentials, external uploads or vendor changes as recovery steps.

Start from options. Use the exact template id, body, style, hair and iris values. Sculpt is the Anime build. Chibi and PS2 are alternative builds. Start with small adjustments. The PS2 shader is its own look. Check each silhouette, body proportions and material treatment independently.

```json
{"action":"options","section":"templates"}
{"action":"pieces","body":"Female","query":"dress"}
{"action":"make","source":"Kaede/character.avatar.json","patch":{"build":"Chibi"},"out":"KaedeSmall"}
{"action":"editor","source":"Kaede/character.avatar.json","reference":"art/design.png"}
{"action":"live","method":"inspect"}
{"action":"live","method":"update","revision":1,"patch":{"hair":"Bluish Purple","eyeColor":"#e49237","browColor":"hair"}}
{"action":"live","method":"view","revision":2,"frame":"face"}
{"action":"live","method":"portrait","revision":2}
{"action":"live","method":"save","revision":2,"out":"KaedeB"}
{"action":"close"}
```

Replace example revisions with current values. Use only reviewed appearance fields. Patching values, tints and shading merges keys. Supplying wear replaces the outfit and clears old tints and texture overrides. Supplying locks replaces the hair map. Changing style resets locks unless supplied together. Inspect textureKeys before an outfit change. Keep the original project. Files and embedded textures stay out of inspection replies.

The tab shows the local reference in an expandable panel. It is excluded from the saved package. Browser WebMCP tools become available after Allow agent edits on supporting browsers. Discover mazat_inspect, mazat_update, mazat_view, mazat_undo, mazat_redo and mazat_export on the actual tab. Export triggers a browser download in vrm or project format. Build live uses a separate local connection with the same history and guards, including in browsers without WebMCP. Save writes a verified new package. Keep one writer, wait for the build to finish, and respect Disconnect agent. Never post the link outside the session. Reloading ends browser consent.

## Dye keys

Use `"wear":{"Tops":"Tops-010","Shoes":"Shoes-110"}` or `"wear":["Tops-010","Shoes-110"]`. Build resolves exact garment IDs through the catalog, including historical IDs. Select a single garment per slot and keep hair in locks. Supplying wear replaces the outfit, so include every layer you want to keep.

Read materials and dyes from the selected piece. Use each key exactly once as a JSON property name. For example, a piece that lists the key `AccessoryArm-105.0.primary` accepts `{"tints":{"AccessoryArm-105.0.primary":"#181c32"}}`. Apply it only when that piece is worn. The adapter strips one accidental pair of literal quotes around a material key. Duplicate keys after cleanup are rejected. For large recipes write the JSON once and call `{"action":"make","source":"hero.recipe.json","out":"Hero"}`. Keep this editable file separate from the browser assets.

## Import and verify

Keep the project and original rig. Use inspect on the exported character.vrm. Check materials, expression names, springs, skin and bone counts. A generic GLB loader may ignore MToon, normalized bones, expressions and springs. An imported VRM can have fewer editable fields. Prefer the editable JSON for revisions. The offline viewer embeds the avatar, Three.js, the VRM plugin, studio lights and the matching Mazat shader adapter.

In Three.js register VRMLoaderPlugin from @pixiv/three-vrm on GLTFLoader. Retrieve gltf.userData.vrm, applyMazatStyle(vrm, gltf.parser.json) from loader.mjs, add studioLights with the saved light, and call vrm.update(dt) after normalized animation. For baked raw playback use the order below. Compare the same pose, lighting, exposure and outline at gameplay and portrait distances. Use a frame capture from the target game before claiming parity.

Keep source credits and review avatar rights before distributing. Use separate assets for optional Tripo props. Check the model, price and existing jobs before generating props.

## Play in both engines

Each `make` or Build live save writes a complete preview folder. The original VRM remains editable through its project. Keep the export together. In the examples below `Hero` is the export folder.

- **Three.js** opens offline in `Hero/play.html`. For portrait and expression checks, open `Hero/index.html`.
- **Unreal Engine 5.9** uses `node Hero/UE/launch.mjs`. On macOS double-click `UE/Play.command`. On Windows use `UE/Play.cmd`. The first run builds a C++ editor module, imports the mesh and materials, then launches the game. Later runs reuse the build and assets. Use `--prepare` to stop after import. Open `UE/MotionStage.uproject` and press Play for editor work. The empty Entry map spawns the set at play time.
- Use Node 22.12+, a local UE 5.9 editor and its matching C++ toolchain. Set `UE_ROOT` to the installation containing Engine if discovery fails. Python runs inside Unreal. Allow time for the first shader build. The browser preview works independently.
- Walk with WASD or arrows, hold Shift to run, press Space to jump, J or primary click to attack and K for the alternate ground attack. Hold to repeat. Three.js also supports touch. Steering stays live in the air and while attacking. The bounded practice stage has no opponents, damage or terrain collision.

### A playable Three.js game in Build

Use the game’s actual index.html or registered Play version. Keep both local SDK tags and the game’s controls. Load a local module with `<script type="module" src="./scene.js"></script>`. Place Hero inside that entry folder. A standalone scene.js can use the following loop with a zero-margin body. In an existing game keep its renderer, animation loop, input handling and camera. Use one copy of Three.js.

```js
import { THREE as T, loadCharacter, keyboard } from "./Hero/preview.mjs";

const renderer = new T.WebGLRenderer({ antialias: true });
document.body.append(renderer.domElement);
const scene = new T.Scene();
scene.background = new T.Color(0xe3e4ef);
const camera = new T.PerspectiveCamera(36, 1, 0.1, 60);
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
resize();
addEventListener("resize", resize);
const actor = await loadCharacter();
scene.add(actor.hero, ...actor.lights, new T.GridHelper(16, 24));
const input = keyboard();
const clock = new T.Clock();
let carry = 0;
renderer.setAnimationLoop(() => {
  carry += Math.min(0.1, clock.getDelta());
  while (carry >= 1 / 60) {
    actor.advance(input(), 1 / 60);
    carry -= 1 / 60;
  }
  const { x, z } = actor.hero.position;
  camera.position.set(x, 1.4, z + Math.max(3.6, 2.6 / camera.aspect));
  camera.lookAt(x, 0.95, z);
  renderer.render(scene, camera);
});
```

The module bundles Three.js, the VRM loader, Mazat shading, lights, eye and sleeve handling, and the current Unreal pose bank. Only the adjacent character.vrm is fetched. Keep the export intact. No package installation, manual sync, extra model copy or import map is needed. For an older export run retune first. Keep custom code outside preview.mjs. For additional NPCs call `loadCharacter({ track: false })`. Call `input.dispose()` when removing keyboard listeners. For custom controls use `blank()` from preview.mjs and set x, z, run, jump, attack and kick. The example uses bounded practice movement. Integrate collision and world travel in your controller for larger levels.

Call `game_check` with `{"path":"index.html","testMovement":true}` on the game entry. For a registered version use its relative HTML path. For the standard movement player the separate muted browser presses W, Shift, Space, moving J, standing J and K. It waits for simulated motion and recovery. Check `movement` for `passed` or the first missed state. Only the player should publish `data-mazat-motion`. Keep the normal simulation running. A static splash, scripted replay or a text label alone cannot verify input. Inspect the actual game for sliding, clipping and jump timing too.

If reason is entry, use a valid Play page. Hero/play.html is for offline play. For asset failures check asset.path and asset.status relative to the page. Status can be null if no HTTP response arrived. Check spelling, supported types and path scope. Private JSON and BIN files stay out of Play. Use preview.mjs instead of fetching the UE source files. Test startup again after fixing the first missing asset.

## Planted sword attacks in Three.js

For a stationary fighter, import the helpers from the newly exported preview.mjs. Retune an older complete export with its motion/profile.json, then update the matching copy of preview.mjs in the registered game. Keep notices, the VRM and the module together. Use one pose writer per frame. The sword rig owns the normalized bones and calls vrm.update. Use the usual locomotion player for running or airborne attacks. For Unreal, use the baked sword clips and --sword as described below.

Fit the weapon before binding. Put the hilt at the local origin with the blade along +Y. Wrap a differently oriented GLB in a group. Keep the handle narrow enough for both palms when scaling an oversized blade. Set the actor's scale and facing once. Bind at rest, then keep its root still through a planted strike. The helper attaches to the raw right hand and solves the support arm, knees and ankles. Use grip for the front palm's local Y offset and spacing for the distance between palms in actor units. Adjust roll in radians. Stance and stagger are fractions of leg length.

```js
import { loadCharacter, swordRig, swordAction, swordCheck } from "./Hero/preview.mjs";
const actor = await loadCharacter({ track: false });
scene.add(actor.hero, ...actor.lights);
const arms = swordRig(actor, weapon, { grip: 0, spacing: 0.14, roll: 0 });
const move = swordAction("parry", { cut: 0.19, hold: 0.12 });
const publish = swordCheck({ start: "Space", attack: "Space" });
let elapsed = -1;
function tryParry() {
  // call on accepted input inside the game's real timing window
  arms.reset();
  elapsed = 0;
}
function pose(dt, onTitle, canParry) {
  if (elapsed < 0) {
    arms.update(dt, move.sample(-1));
    publish(onTitle ? "start" : canParry ? "ready" : "wait");
    return;
  }
  elapsed += dt;
  const metrics = arms.update(dt, move.sample(elapsed), true);
  if (elapsed >= move.duration) {
    publish("done", metrics);
    elapsed = -1;
  } else publish("swing");
}
```

Use the game's real start, input and win logic. Keep scoring responsive. Align impact sparks with move.contact and release the freeze at move.release. For a variable pause, drive the sample time up to contact, hold it there, then resume at release. Blend a new draw from the current pose if another swing interrupts recovery. Use move.sample(-1, brace) to load the guard as danger approaches. Pass that same brace (0 to 1) to sample during windup. Keep body and weapon continuous on the first input frame.

Choose parry for a rising deflection or slash for a descending cut. Pass windup, cut, hold, follow and recover in seconds. The optional guard, draw, hit and finish keys each use [blade yaw, elevation, torso turn, sink, side, lift, reach]. Angles are radians. Sink uses leg length. The last three values use arm length. Positive yaw and side go to the fighter's right. Keep this data editable in the game. Start with the exported swordProfiles for a new variation.

Use swordCheck only on the player in a custom combat scene. Bind Space, Enter, a lowercase letter or Click (center). Omit the start stage for a live arena. Publish ready only when input works. Publish swing while sampling real motion, then done with the final accumulated measurements after recovery. Use game_check with the registered HTML path and testMovement true. Require ready, movement passed and a sword result. Build rejects foot or toe drift above 20 mm, palm error above 25 mm, under 5 moving samples, less than 90 degrees of accumulated travel or a single step above 75 degrees. Check the returned footMm, gripMm, samples, arcDegrees and stepDegrees. Inspect the actual replay at full speed and slowed down for boot contact, a readable edge, hand placement, scarf clearance and clipping. Also play an early miss, retry and successive strikes. A timing check alone cannot establish visual quality.

## Sword combat in Unreal 5.9

Use a fresh export with UE/SourceArt/sword.bin. For an older project use make with source Hero/character.avatar.json, motion Hero/motion/profile.json and a new out folder. Preserve any custom C++ or stage files separately. Retune updates existing banks and the web module. It leaves the Unreal template, prop and imported assets intact.

```sh
node Hero/UE/launch.mjs --sword --test --all-frames
node Hero/UE/launch.mjs --sword
```

Double-click UE/Sword.command on macOS or UE/Sword.cmd on Windows to play with the trail. J or primary click cuts down. K parries up. Hold to repeat. WASD, Shift, Space and R still work. Omit --sword for unarmed controls. To use the armed setup in the editor, start it with -SwordMode. This is a practice stage. The game owns enemies, collision, scoring and damage.

Edit sword in Hero/motion/profile.json, then retune using that file and restart Play. A partial profile also works on make.

```json
{
  "sword": {
    "spacing": 0.125,
    "roll": -0.45,
    "slash": { "windup": 0.24, "cut": 0.16 },
    "parry": { "hold": 0.12, "recover": 0.39 }
  }
}
```

The shared guard and per-move draw, hit and finish arrays use [blade yaw, elevation, torso turn, sink, side, lift, reach]. Angles use radians. Sink, stance and stagger scale with leg length. Side, lift and reach scale with arm length. Adjust grip and spacing in metres. Time windup, cut, hold, follow and recover in seconds. Both moves share a guard for smooth repeats. The Three.js preview exports swordSettings and uses those defaults in swordRig and swordAction. Explicit game overrides win.

The exporter solves the two arms, hips, ankles and fingers against this VRM at 120 Hz. Unreal interpolates local bone rotations and the right-hand socket from the same samples. Keep that layer above the spine at full strength during movement. Let the legs walk and jump. Use sword.clips in UE/SourceArt/motion.json to time game events. Detect crossing contact on the gameplay clock, hold through release, then follow through. Don't replace the pose with a punch track or move the sword independently.

Keep the practice sword or replace UE/SourceArt/Sword.glb with one trusted static mesh in metres. Bake its transforms, place the leading palm at the origin and point the blade along +Y. Leave space behind the origin for the support hand. Use vertex colors or add one matching Sword.png or Sword.jpg base-color map alongside a UV-mapped mesh. Use --import after changing the prop. Check both palms and the blade tip on the actual mesh. Bad pivots can pass a socket check.

The silent --sword --test drill captures a planted slash, a rising parry and a traveling jump attack at 60 Hz. Inspect UE/Saved/MotionCheck/sword.json and the PNGs. Require less than or equal to 20 mm drift at the ankles and available toes during planted strikes and 25 mm error at the palms for all strikes. Require at least five moving samples and 90 degrees of total blade travel, with each step at most 75 degrees. Confirm recovery to guard. Moving attacks allow foot travel. Inspect the grip, planted soles, clothing and collision clearance at full and reduced speed. The drill uses scripted inputs. Check live keys separately.

For comparisons add --baseline to --sword --test for the old jab and kick with a rigid sword attachment. This mode records observations without enforcing two-handed limits. Save each take outside Saved/MotionCheck before the next run. Match the camera, prop, keys, resolution and frame rate. For a clean comparison leave --trail off. For an effects pass, add --trail to sweep a tapered ribbon along the outer blade during the cut. Use --side for a three-quarter view, --hd for 1440 square and --all-frames for every frame.

## Extending the Unreal 5.9 stage

Keep the supplied C++ pawn setup, animation instance and import pipeline. Extend the Surface helper in UE/Source/MotionStage/PracticeMode.cpp. For a new movable component or actor use the UE 5.9 zero rotation constant.

```cpp
A->SetActorLocationAndRotation(FVector(0, -1800, 0), FRotator::ZeroRotator);
```

In UE/import_avatar.py use the same reflected property assignment as shade when adding material inputs. Unreal's Python struct takes no input_name constructor argument.

```python
import unreal as ue
pin = ue.CustomInput()
pin.set_editor_property("input_name", "uv")
```

Run `node Hero/UE/launch.mjs --build --import --test` after changing both code and materials. Verify the MotionStage ready line, expected clip IDs and fresh frames in Saved/MotionCheck. This exercises the scripted input sequence. Verify keyboard controls separately in live Play before reporting a manual Unreal test.

## Change the motion

Search by name or ID with `glitchless-anime motions --query kick`. The complete installed list is in `Hero/motion/available.json`. The names in `motion/profile.json` are input roles. Assign any compatible clip to a role. The library is pinned, so verify IDs locally.

Edit the profile and save. A minimal profile can contain just these changes. Omitted settings inherit the kit defaults.

```json
{
  "version": 1,
  "walkSpeed": 1.04,
  "slots": {
    "walk": { "clip": "studio-215", "rate": 1.2 },
    "run": "studio-208",
    "jab": { "clip": "studio-229", "rate": 1.23 },
    "movingJab": { "clip": "studio-229", "rate": 1.38, "movingLegs": 0.02 },
    "airAttack": { "clip": "studio-229", "rate": 1.55 },
    "kick": { "clip": "studio-225", "rate": 1.14 }
  }
}
```

Apply it with the following command from the parent of Hero. Substitute `node bin/glitchless-anime` with the correct path if the CLI is not on PATH.

```sh
glitchless-anime retune --source Hero/motion/profile.json
```

Reload the browser and restart Play or relaunch Unreal. Retune rewrites preview.mjs, play.html, selected clip data, Unreal timing and pose samples together. It preserves the VRM, rig, compiled module and imported assets. For an alternate take use a new folder.

```sh
glitchless-anime make --source Hero/character.avatar.json --motion Hero/motion/profile.json --out HeroB
```

In Build use `glitchless_anime` with these arguments. The motion field on make or live save also accepts a profile object.

```json
{"action":"motions","query":"run"}
{"action":"make","recipe":{"template":"ren","name":"Hero"},"motion":{"slots":{"kick":"studio-203"}},"out":"Hero"}
{"action":"retune","source":"Hero/motion/profile.json"}
```

| Setting                      | What to change                                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| idle, walk, run              | Loop clips. Keep matching foot contact at the cuts. Walk and run share stride phase.                                                                                                           |
| jump                         | Full body. Choose a clip with hip motion. Set lift to scale vertical travel.                                                                                                                   |
| jab, kick                    | Primary and alternate grounded attacks. Names stay the same even when swapping the animation.                                                                                                  |
| movingJab, airAttack         | Optional overrides for a moving primary attack and either air attack. Both fall back to jab. The controller chooses at strike start.                                                           |
| walkSpeed, runSpeed          | World speed in metres per second. Run must be faster. Tune cycle rate separately if feet slide.                                                                                                |
| rate, start, end             | Rate is a multiplier from 0.1 to 5. Start and end are fractions of the source take. A 2 s clip from 0.25 to 1 at rate 1.5 plays for 1 s.                                                       |
| fadeIn, fadeOut              | Fractions of a jump or strike. Use positive values totaling at most one. Shorten the attack fade for faster contact.                                                                           |
| legs, movingLegs             | Lower-body contribution from 0 to 1 while still or moving. For a running punch set movingLegs to 0. Full jump weight protects the airborne pose.                                               |
| armSpread, relaxLegs, ground | Optional pose corrections. Use radians for shoulder clearance and 0 to 1 for leg relaxation. Ground corrects the lowest recognized shoe during planted actions. Disable it for airborne kicks. |

## Bring your own animation

Add a named entry to `custom` and select its ID like any other clip. This example makes the primary attack a brief nod so you can test a new track quickly.

```json
{
  "custom": {
    "local-nod": {
      "duration": 0.45,
      "tracks": {
        "head": [
          [0, 0, 0, 1],
          [0.13, 0, 0, 0.9915],
          [0, 0, 0, 1]
        ]
      }
    }
  },
  "slots": { "jab": { "clip": "local-nod", "legs": 0, "movingLegs": 0, "rate": 1 } }
}
```

Use IDs starting with `local-`. For mocap, retarget to normalized VRM humanoid local rotations relative to rest first. Sample all tracks uniformly across duration in seconds. Each sample is an XYZW quaternion. The identity is [0,0,0,1]. Use identical frame counts per track. Optional `hipsY` contains one vertical offset per frame in metres at the reference hip height of 0.877 m. The controller supplies horizontal travel. Unkeyed channels start from the idle reference. Include the full upper body for a custom strike. Raw FBX, video and camera-space joint positions require conversion. Respect motion and avatar rights.

## Verify and integrate

Run `node Hero/UE/launch.mjs --test` to capture a silent exercise into `UE/Saved/MotionCheck`. Add `--all-frames` to keep every 30 fps frame. Edit `UE/SourceArt/check.json` to change test inputs. Each row is [frames, right, forward on screen toward camera, run, jump, primary, alternate]. This file only drives the check. Inspect start, turns, foot contacts, jumps, moving strikes and landings. Use `--build` after changing native code and `--import` to refresh generated material setup. Use a fresh export for a different mesh.

Both players use the same retargeted bank. The exporter reads each skin and maps the rig by humanoid role. In Three.js use the supplied VRM loader and the motion modules. Resolve the node indices in `UE/SourceArt/motion.json` in the given order. Call `pilot(runtime)`, create `mixer(THREE, vrm, raw, bank, runtime, tailor)` once, and run `simulate` and the returned pose function at 60 Hz. The bank is a Float32Array of `UE/SourceArt/motion.bin`. Apply the parent position and yaw before evaluating the pose. A subsequent normalized VRM update can overwrite those raw rotations.

The Unreal editor project includes source, per-character skeletal mesh import, material setup and an animation instance. Existing games need to integrate their own pawn, collision, input and camera. Use a separate asset folder per character when migrating. Keep SourceArt beside Content for the editor. Cooking and staging runtime data for a distributable game are separate steps. Eye accents and damped sleeve response depend on the rig and garment. Sleeve motion does not simulate cloth collisions. Check custom imports for missing bones, texture support, outlines and morph channels.

### Eyes and sleeves

Use eyesAt for small paired glances, irregular blinks and effort. Lead a head turn slightly with the eyes. Ease squint on blinks and layer the eye rotation after the body pose. Preserve lip weights when mixing speech with locomotion. Only apply lightIrises to known Anime dual iris UVs. Keep other builds and unknown imports on their original materials.

Use bindCuffs for compatible loose garment sections. Pin near the elbow, increasing influence at the hem. Drive each cuffSpring from wrist motion and gravity. Convert offsets to bind space and displace from rest. On the generated Unreal rig, the three signed displacement channels per side use an 8 cm basis. Check a wave, stop and landing from both sides.

## Maintenance

Use check-updates for a read-only GitHub comparison. Review the upstream creator, editor hooks, project schema, library manifest, license and engine loaders before changing the commit and kit version. Rebuild in a separate directory. Test an old project, all builds, a current VRM import, browser undo and disconnect before changing the default. Keep earlier working files until verified.
