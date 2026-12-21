# PierBlend for Unreal Engine 5.9

With --sword, the sample uses five authored cuts, a thrust on 2, and SwordSocket.h for the palm grip. Edit sword-cuts.json and rebake with --sword-cuts to change the choreography. Otherwise it uses the five motion-captured Arc variations and the built-in Procedural Mesh Component plugin for its fading trail. Wait for first-run shader compilation. Open PierBlend.uproject with UE 5.9 and a matching C++ compiler. Build the PierBlendEditor target if requested. If Content/Concourse.umap exists, open Concourse and click Play. Give the viewport keyboard focus. The 12.6-second demonstration repeats until you take control.

| Input | Result |
| --- | --- |
| W / S | Walk forward or backstep |
| Shift + W | Run |
| A / D | Strafe left or right relative to the actor |
| 1 | Arc. Tap again during playback to queue one follow-up. |
| 2 | Pulse |
| Q / E | Rotate the camera |
| R | Replay from the start |

The demo sends ten identical Arc requests in groups of three, three, two and two. Run and tap 1, tap again and switch to a side step. The next take is chosen at the transition from actor-relative velocity and the two most recent takes. Drive favors running, Cross favors left, Return favors right, Sweep favors walking and Rise favors standing or stepping back. An early tap waits for chainAt, then the two animations overlap for 260 ms. Quick reversals stay on the locomotion pose. A sustained stop blends in the planted action.

This is a local editor sample. The actor faces the far end of the lane. Orbit only moves the camera. Movement stays on the flat deck. The game mode uses the generated animation sequences on a poseable mesh, with no extra animation blueprint or physics controller. Effects are visual cues. Cloth movement comes from the imported clips. The Unreal sample focuses on moving Arc and Pulse. Use the animation assets in the Content Browser to inspect other clips.

## Populate a new project

Skip this section if the level is included. For a new project use the kit's `node unreal/create-sample.mjs Hero NewLab` after generating Hero with `--actions`. Keep the project file name and SourceArt paths. SourceArt/character.glb and motion.json must come from the same export. The internal content folder is named Ren for every actor.

Build PierBlendEditor in Development, close the editor, then import. Here is a Mac example from the project directory with UE_ROOT set to the 5.9 installation. On other systems build with the matching editor target and pass the same import flags to UnrealEditor-Cmd.

```sh
PROJECT="$(pwd -P)/PierBlend.uproject"
"$UE_ROOT/Engine/Build/BatchFiles/Mac/Build.sh" PierBlendEditor Mac Development -Project="$PROJECT"
"$UE_ROOT/Engine/Binaries/Mac/UnrealEditor" "$PROJECT" -unattended -nop4 -nosound -nullrhi -run=pythonscript -script="$(pwd -P)/SourceArt/setup.py"
```

The setup script imports into /Game/Ren and builds /Game/Concourse once. A photo actor can have a separate portrait material, lid edges, hair and transparent lenses. Verify those sections and check for 127 bones or 255 with cloth. Retain the original notices. For another actor generate a new project. Check the output for EXPORT and review any errors before playing.

## Verify the layer

Start UnrealEditor with the project, /Game/Concourse and `-game -nosound -nullrhi -unattended -benchmark -deterministic -fps=60 -BlendTrace -BlendTest -stdout -FullStdOutLogOutput`. This logs poses at 60 steps per second and exits after one pass. Repeat with `-NoOverlay`. Ignore the initial setup pose. For each frame compare JOINTS in order of pelvis, left forefoot, right forefoot and right wrist in centimetres. The first three should match whenever the logged lower-body weight is zero. Compare the MOTION entries and frame numbers for the selected takes. `-BlendKeys` exercises the player controller separately with synthetic key events.

Redirect the first log to attack.log and the second to baseline.log. From the kit root, run `node unreal/check-blend.mjs /path/to/attack.log /path/to/baseline.log`. The check compares the movement clock, pelvis and forefeet, verifies wrist motion and checks for ten attacks across all five takes. Use the standard demo without manual input for these runs.

For a visual check, run the first pass again with `-RenderOffscreen -windowed -ResX=1440 -ResY=810 -BlendShots` in place of `-nullrhi`. The sample saves seven frames under `Saved/Blend_*.png`. The same filenames are reused on each pass. Let shaders finish compiling before judging materials.

See Source/PierBlend/PierBlendMode.cpp for shared phase, the branch rooted at c_spine0, timing, and effects. To adapt to your gameplay code, preserve the locomotion clock and use an upper-body branch in a layered pose. Blend toward a full-body action as speed approaches zero. For cooked builds explicitly reference assets and stage motion metadata, or move it into a data asset. This example targets Play in Editor and editor game mode.

