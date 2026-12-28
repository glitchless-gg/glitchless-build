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

## Live garment physics

For a featured native Anime hero start with `"hybrid":{"coverage":"garment","cloth":"flow"}`. Add `"panels":"auto"` only when the design calls for embroidered side panels. Choose structured for heavier fabric or off for skin weights. Use a fresh export and check hybrid.layers in character.json. Retune keeps the fit. The bare VRM retains the original look.

The fitter reads the indexed triangles for each compatible section. It ties duplicate seam vertices, anchors fitted areas and varies freedom toward loose hems and sleeve ends. It recognizes named clothing parts such as skirts, linings, sashes, cuffs and coats. It skips unsupported sections including vertex-tinted materials, sections over 12,000 referenced vertices and pieces without a suitable loose region. Shoes and rigid accessories stay skinned. Inspect the actual result before claiming coverage.

### Three.js

Use one pose writer per 1/60 s step. actor.advance(input, dt) handles normal movement. For a planted strike use swordRig(actor, weapon) and its update method. Both update the cloth automatically. For a custom layer use `const state = actor.advance(input, dt, true)`, finish the layer, update the VRM and call `actor.trim?.(dt, state.dash)` once. Call `actor.cloth?.reset()` on cuts or respawn.

The sword rig binds a capsule along local +Y using the weapon bounds. Fit custom geometry with its grip at zero. Measure the blade in weapon-local units. For example, `swordRig(actor, weapon, {cloth:{base:0.1,tip:0.94,radius:0.035}})`. For your own weapon driver call `actor.cloth?.bindWeapon(weapon, options)` once after equipping, update the transform before cloth and use bindWeapon(null) to detach. Hide unused weapons. One weapon is active at a time.

Use actor.cloth?.setEnabled(false) for a skin-only comparison and true to resume. For the previous panel-only behavior export with coverage panels and detach the collider after binding. At 60 Hz, peak and garmentPeak are maximum offsets in metres. contacts counts particle contacts in the last update, garmentContacts counts those on underlying layers and their difference counts contacts on embroidered panels.

### Unreal 5.9

Run `node Hero/UE/launch.mjs --sword --test` and repeat with --panels-only for the previous panel simulation without blade contact. Use --no-cloth for skin weights. Save separate captures between runs. Omit --sword for locomotion. Native flags are -PanelsOnly and -NoPanelCloth. PoseCheck logs panel and garment displacement in centimetres plus contacts. Keep SourceArt/cloth.json beside motion.json, including when migrating runtime data. Without it the skinned sections remain visible.

The practice pawn uses the real hand pose and the imported sword bounds along local +Z in centimetres. For a custom prop set BladeBase, BladeTip and Sweep.Radius in EquipSword. Keep the final pose, sword transform and simulation step in that order. The procedural layers reuse the garment paint and ink materials.

### Review

Compare the same camera, profile and pose. Run, jump, turn, stop, parry and perform a low slash. Inspect the forearms, cuffs, waist, underlayers and hem at normal speed and half speed. Check that contact stops after the blade clears. Use a narrower radius or move the capsule start beyond the guard for persistent sleeve contacts. Profile the final cast on target hardware.

This is a 60 Hz particle solver with limb capsules, a flat floor and up to 12 blade samples per tick. Contact is one-way and cosmetic. Keep combat damage and parry timing separate. Fast motion, sparse triangles, alpha-cut fabric and overlapping layers can give false contacts or visible clipping. There is no arbitrary world collision or force feedback to the sword. Supply terrain height separately for slopes.

### Checking cloth separation

Make a fresh export to upgrade older players. Use `"hybrid":{"cloth":"flow","selfCollision":true}` for mobile fabric. The boolean defaults to true for new cloth exports. Plain hybrid shading alone adds no cloth. Retuning a motion profile keeps the exported cloth settings.

1. Match the camera, character, gear, motion profile and inputs. Start each take at the same pose. Keep the sword and underlying garment active for both takes.
2. In Three.js set `actor.cloth.selfCollision` to false for the baseline or true for the new pass, then call `actor.cloth.reset()` before replay. Check that actor.cloth exists first. After stepping, sample `actor.cloth.audit()` for diagnostics only.
3. In Unreal run `node Hero/UE/launch.mjs --sword --test --no-self-collision`, save the captures, then repeat without the final switch. The native switch is `-NoSelfCollision`. Check PoseCheck in Saved/MotionCheck.log. A switch cannot restore layers omitted at export.
4. Inspect the side view during a deep cut and recovery. Watch the embroidered edges, skirt lining, sleeves and leg clearance in motion. For timing use normal gameplay without captures or audit queries. Warm up both paths, alternate the order and compare frame times at the same resolution.

The solver pushes apart mobile cloth points within and across layers, skips nearby rest neighbours and anchors, and checks a fitted skirt surface behind each compatible panel. Fitted sleeves have less travel near the elbow than at the cuff. The final pass restores blade and floor clearance. Prefer clean sleeve silhouettes over the lowest particle count when inner and outer surfaces are designed to sit close together. At reference scale, `overlaps` counts sampled pairs originally at least 25 mm apart that now lie within 9.36 mm. `crossings` counts backing constraints short by more than 12 mm. Counts can include hidden fabric and repeated contacts. Inspect the video even when the counts reach zero. Sparse triangles, fast swings and pinned sections can still intersect between samples. Check the underlying fit first, then try structured cloth or remove a redundant layer.
