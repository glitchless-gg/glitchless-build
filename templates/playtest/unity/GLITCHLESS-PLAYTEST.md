# Unity playtest controls

Run in Play mode or a desktop Development Build. Press F8 in the Game view or click **Feedback**. Adjust up to three sliders, reset them to their starting values, or close the menu to keep playing. Tuning also works offline.

Use `GlitchlessPlaytest.OpenFeedback()` for a single game menu action. When the kit is installed alongside the bundled SDK, **Attach screenshot** uses the SDK's capture helper. In a release, expose the button only when player reporting is configured. The same call opens the SDK's player report form. Standalone kits without the SDK keep local notes and sliders.

Open this game in Build on the same computer. Choose **Message Glitchy** to open a small window over play. Speak with the mic or type a note, check any slider values and choose **Send to Glitchy** or **Dismiss**. Only your text and the attachments you confirm go to chat. If the window is closed, choose **Review** above chat in Build. **Copy feedback** works offline.

## Wire real controls

Keep `Assets/GlitchlessPlaytest.cs` in the same runtime assembly as your scripts or one they reference. Its menu starts automatically. Use unique labels up to 32 characters. Add these calls to the existing gameplay component, substituting the fields the game actually reads.

```csharp
void OnEnable()
{
    GlitchlessPlaytest.Slider(this, "Run speed", 2f, 12f, runSpeed, v => runSpeed = v);
    GlitchlessPlaytest.Slider(this, "Jump height", 1f, 6f, jumpHeight, v => jumpHeight = v);
}
```

Reset uses the value passed at registration. After disabling and re-enabling a component, register its controls again. If movement uses cached values, refresh those in the callback. Check `GlitchlessPlaytest.IsOpen` before processing player input, action events or camera cursor locking so typing cannot move the character. The game simulation can continue behind the menu.

Test movement before and after sliding, reset, then reopen the menu. Confirm that a note arrives for review and the game keeps running. Ordinary release builds compile out the menu, network code and slider calls.

## Local gameplay timeline

The editor and desktop development menu measure frames and count errors automatically. Use `GlitchlessPlaytest.Track("checkpoint_reached")` when the player reaches a checkpoint.

Give each version its own kit. Track the actual start, key choice, progress, win, loss and retry with the same short fixed names across versions. No player data, attributes or free text. Check the sequence in **Last playtest** in Build. The local kit sends recent frame timings and up to 96 events to the paired Build window on this computer. No Cloud setup is needed.
