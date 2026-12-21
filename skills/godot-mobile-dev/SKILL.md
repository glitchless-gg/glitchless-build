---
name: godot-mobile-dev
description: Build and verify Godot 4 games for touch, small screens, foldables, iOS or Android. Use for responsive layout, mobile performance and release preparation.
---

# Godot on a phone

Find project.godot, the intended engine version, existing test entry points and supported orientations. Use the project's own editor or a compatible local executable. Do not assume a particular installation path, account, bundle identifier or signing setup.

## Start with one playable loop

Separate rules from rendering. For deterministic playtests, record the seed, build and ordered inputs, then assert the end state. Exercise the same actions from the bot and the real controls. Keep test saves isolated. For automation use a finite timeout, muted audio and a clean exit on failure.

## Layout and input

- Pick a reference size and stretch strategy. Compute a shared safe content rectangle in viewport coordinates. Account for scaling before applying display insets. React to size changes without losing focus or gameplay state.
- Anchor controls to usable edges. Try a narrow phone, a tablet and a window that changes aspect ratio during play. Keep active targets away from the home gesture and split layouts clear of any hinge.
- Track each touch by index for simultaneous movement and action. Hold movement, tap attack with a second finger and release in both orders. Require one attack per tap and uninterrupted motion until its own finger lifts. Repeat after swapping fingers. Clear held inputs on interruption or focus loss. Check for duplicate mouse events.
- Save on suspension, restore on resume, pause audio intentionally, and recover from rotation or interruption during a transition.

## Verify before release

Run the project's headless checks with disposable saves. Assert the actual viewport size after layout. Try the longest labels, a filled menu and a narrow safe area. Check that changing focus leaves fixed buttons in place. The Game UI guide includes an optional Godot layout helper. Follow up on a real device when possible. Test cold launch, offline play, background and resume, multitouch, memory and frame pacing after warm-up. A simulated viewport cannot prove touch or thermal performance.

For a store build, check the export templates, platform SDK, privacy declarations, version and signing configuration. Keep signing materials outside the repo. Verify purchases and restoration only with approved sandbox fixtures. Provide a short route through onboarding to review important features. Keep publishing, agreements and production purchases separate from local testing. Report the tested build, device and remaining gaps.
