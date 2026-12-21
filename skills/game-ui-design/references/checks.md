# Verify what the player can see and press

## Capture the hard case

1. Use disposable saves. Recreate the same moment before and after. Include the input device, viewport, scale and the action being attempted.
2. Test the busiest real scene. Fill all slots and put the longest localized label in the focused one. Compare the empty state, the first slot, the last and the return from a submenu. Watch the footer, neighboring controls and the playable area.
3. Check the smallest supported display at actual size. Try a short 16:9 window even when the development screen is 16:10. For a handheld, inspect 1280 × 800 at arm's length. As a starting point on a 720p layout try 18 px body text and 24 px dialogue. Match the actual font, language and viewing distance.
4. Hide tips and mute the test. Can the player identify the active character, target, cost, remaining resource and result of the last input? Pair color with shape or position. Repeat with effects reduced.

## Exercise the real input path

Send button-down and release through the window for each supported binding. Triggering an action by name can hide a missing input mapping. Start with no mouse movement. Navigate to the last item, confirm, press Back, switch devices and check focus and prompts. Try a second controller where the game supports one. Confirm a modal's closing press never reaches the scene below.

On a phone hold movement, tap action, then reverse which finger lands first. Release in both orders. Verify one action, no stuck movement, no duplicate mouse event and no important cue hidden under a thumb. Repeat after pause and resume. A resized desktop window can demonstrate fit only.

## Godot 4 layout test

Review the optional ui_audit.gd linked in the Game UI guide. If appropriate add it to the project's tests without overwriting existing files. Use a test preload only. With the helper beside the test and a mounted menu, adapt this example to the game's real controls.

```gdscript
const Audit = preload("ui_audit.gd")

func check_rewards(rows: Array[Button], title: Label, next_button: Button,
        safe: Rect2, hero_rect: Rect2) -> void:
    await get_tree().process_frame
    var fixed := {next_button: Audit.bounds(next_button)}
    for row in rows:
        row.grab_focus()
        await get_tree().process_frame
        await get_tree().process_frame
        assert(row.has_focus())
        var problems := Audit.issues([title, next_button], safe, [hero_rect], 18, fixed)
        assert(problems.is_empty(), "\n".join(problems))
```

Run with debug assertions enabled or use the project's test assertions. Wait for the game's layout and transitions to settle. Verify the actual viewport size. Use the same viewport coordinates for the safe area, protected rectangles and type scale. Use one type floor per group of controls. Pass only controls expected to be visible together. Exclude intentional scrolling and animation from the fixed set.

Check the test by deliberately moving a button in the fixture, then undo that movement. Bounds and theme sizes alone miss clipped text, custom drawing and font changes within rich text. Inspect real captures and report what was simulated or untested.
