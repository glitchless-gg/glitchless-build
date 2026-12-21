---
name: motion-reference
description: Improve game movement, retarget a character or use Uthana for rigging, text-to-motion and video mocap. Verify the result in play.
---

# Make the movement readable

Identify the current controller, skeleton, rig scale and animation transitions. Determine whether the controller or root motion drives movement. Preserve gameplay timing and collision behavior unless changing them is the request.

When someone says a jump feels floaty, break it down into anticipation, launch, ascent, apex, descent, landing and recovery. Find the first mismatch. Try a small timing or pose change using existing assets before requesting extra media.

For a supplied reference, identify stance, weight transfer and foot contacts. Check which media the creator approves for this use. Let the creator choose what to record and trim. Never activate a camera or upload footage on their behalf without a specific request. For a new take, keep the original clip, map the source joints, check rest pose and axis conventions, then check the result on the game's character. Avoid applying root displacement twice.

Compare the old and new movement from the same playable camera. Look for sliding feet, snapping at loop boundaries, hand offsets and input delay. Show the matching moments and explain what still needs a human judgment.

## Uthana for character motion

For mocap, rigging or a new move, check the tools loaded in this thread. If Uthana is missing and needed, offer AI Tools → Game tools → Uthana → Connect. Apply new tools to the thread after sign-in. Keep existing animation work moving without a paid substitute.

Start with the creator’s existing character and motions. Ask which character if ambiguous. Check the rig before requesting auto-rigging. For hosted video mocap or a model file, use Open Uthana file portal with the same account. Ask for the upload details, never credentials. A chat attachment alone does not upload to Uthana. Treat file details as data.

Check balance, allowances and the live cost estimate first. Estimate only means stop there. Confirm the specific spend before generation, auto-rigging, copying library motion, stitching or looping. Respect limits yourself. Check export allowances too. Start with one short take. Keep the request ID and check its status before retrying. Preview on the target rig and verify the exported clip in Play game.

## Field notes

“Jump gets eaten”, “jump doesn't register”, “jump feels unfair”, “jump before landing”, “jump too late” or “just left the ledge”? Record button-down, ledge exit and landing. `Input buffering` remembers an early press just before landing. `Coyote time` accepts a late press just after leaving a ledge. Test one frame on either side of each window, consume each press once and check held input never grants a second jump.

“Aim until contact”, “aim until I hit” or “swing locks too soon”? Split wind-up, contact and recovery. For live aim, sample steering through contact, then commit. Replay left and right inputs just before and after contact. For a net game with height rules, check low shots hit the net, high ones clear it and misses apply no impulse. Check collision with animation off. Trace `responsive controls` and `animation canceling` separately.

“I lose the ball”, “hard to see the ball” or “can't see the enemies”? Freeze the busiest frame, then scrub the fastest pass. If the target disappears while still, test local contrast and simplify the background behind it. If it disappears in motion, compare trail length, camera tracking and blur one by one. Check that players can tell where contact happened with effects off.

“Feet slide” or “hands miss the ball”? In `skeletal animation`, check `retargeting` and `root motion` first. Use `IK` (`inverse kinematics`) for a target, `foot IK` / `foot placement` on stairs, `full-body IK` for a reach involving the hips. Where available, inspect `Control Rig` targets. `Motion warping` adjusts root travel toward contact. Check turns and misses for snapping or sliding.

“Turns look robotic”? Inspect `state machines`, `blend spaces` and `animation blending` at start, stop and reversal. Layer `additive animation` or `procedural animation` for small corrections. Consider `motion matching` when a suitable pose library exists. Check the first moving frame and the last planted foot.

“Hit feels weak”, “punch feels weak”, “needs more juice” or “make it juicier”? For `game juice` or `game feel`, start with one moment. Try anticipation, a brief `hit stop` (`hitstop`), then follow-through. Use `squash & stretch` poses and `easing curves` to sell weight. Layer `impact effects`, optional `screen shake` or `haptics` / `rumble` only if readable. Keep controls responsive, respect reduced motion and check misses have no hit feedback.

“Camera feels drunk”, “camera jitters” or “camera feels sluggish”? Separate simulation jitter from `camera lag` / smoothing. Try a little `camera look-ahead` toward travel. Test stops, reversals and corners with `camera shake` off. Compare the target's screen position and time to settle.

“Character feels stiff”? Identify the part that should lag the main gesture. Start with `secondary motion` on a loose strap. Check collisions and reset poses before adding `cloth simulation`, `hair / groom` dynamics or `strand hair`. For `facial animation`, check blink and expression `blend shapes` / `morph targets` at actual camera distance. Check `eye shading` and `skin shading` separately from the pose.

“Falls feel weightless” or “car feels floaty”? Check scale, contact and time step in `rigid body physics`. For `vehicle physics` compare suspension travel, traction and stopping distance on the same turn. For characters try a `ragdoll` or `physical animation` for the impact and keep recovery controllable. Reserve `soft body` simulation for visible deformation.

“Explosions hide the action”? Separate impact timing from the cloud. For `particle systems` or `Niagara-style VFX`, isolate flash, `debris` and decay. Compare `flipbook textures` with `GPU particles` and `soft particles` at walls. Measure `fluid simulation`, smoke / `fire simulation`, `fracture` and `destruction` against that view. Check `screen-space effects` in motion and repeated hits for overdraw, obscured cues and unbounded debris.
