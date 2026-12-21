# Tune the game in Unreal

Run **Play in Editor** or launch the editor with `-game` and focus the game viewport. Press **Shift + F8** to open or close Playtest. Unreal keeps F8 for Possess / Eject. Drag a slider to try a new value immediately, then choose **Back to game**. **Reset sliders** restores the values from registration. The simulation continues while the panel is open. Stopping Play clears your changes.

With the same game open in Build, choose **Talk or type to Glitchy** or **Message with screenshot**. The second option captures only the game viewport. A small Build window opens over the game and returns control to play. Use the mic to dictate text, check or remove the picture, then choose **Send to Glitchy** or **Dismiss**. You can reopen a pending message above chat in Build. Only sent messages reach the thread. **Copy note** copies text and values only.

## Connect the actual gameplay settings

Build the editor target once with the `Plugins/GlitchlessPlaytest` plugin enabled. For a Blueprint-only project, allow Unreal to compile the plugin with the local C++ toolchain.

1. On BeginPlay, get **Glitchless Playtest Subsystem** and check **Is Valid**. It exists in Play in Editor and standalone editor game sessions.
2. Call **Add Slider** for one to three settings. Give each a short unique label, a minimum, a maximum and the current gameplay value.
3. Connect **Apply** to a custom event with one float input. Set the live field the game reads. For example, use **Run speed**, 200 to 900, with the current **Max Walk Speed** as the default. In the event, set **Max Walk Speed** on Character Movement.
4. Wire one **Feedback** button to **Open Feedback** (`UGlitchlessPlaytestSubsystem::OpenFeedback(this)`). It opens local playtest review in the editor. In packaged games, expose that button only when player reporting is configured. It opens the enabled Glitchless SDK's bug report dialog. Leave the SDK's separate hotkey unset. Register sliders again on respawn with the same labels.

For C++, add `GlitchlessPlaytest` to the game module's dependencies and include `GlitchlessPlaytestSubsystem.h`. Bind a `UFUNCTION()` that accepts one float.

```cpp
if (auto* Menu = GetWorld()->GetSubsystem<UGlitchlessPlaytestSubsystem>())
{
    FGlitchlessSliderChange Change;
    Change.BindDynamic(this, &AMyCharacter::SetRunSpeed);
    Menu->AddSlider(TEXT("Run speed"), 200.f, 900.f, GetCharacterMovement()->MaxWalkSpeed, Change);
}
```

Test movement, change the value and test again, then reset it. Verify one note arrives in the correct Build thread for review. Packaged games omit the panel and its network code.

## Local gameplay timeline

The editor playtest subsystem starts timing automatically in a playable world. Use the Blueprint **Track** node or `if (auto* Kit = GetWorld()->GetSubsystem<UGlitchlessPlaytestSubsystem>()) Kit->Track(TEXT("checkpoint_reached"));` when the checkpoint changes.

Give each version its own kit. Track the actual start, key choice, progress, win, loss and retry with the same short fixed names across versions. No player data, attributes or free text. Check the sequence in **Last playtest** in Build. The local kit sends recent frame timings and up to 96 events to the paired Build window on this computer. No Cloud setup is needed.
