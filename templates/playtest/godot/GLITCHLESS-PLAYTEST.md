# Live tuning for Godot 4

Build starts the local kit automatically through the GlitchlessPlaytest autoload in override.cfg. Keep that file in this version. The Godot editor and exported games ignore it, so also register the same autoload in project.godot when you create that file:

```ini
[autoload]
GlitchlessPlaytest="*res://addons/glitchless_playtest/playtest.gd"
```

Check for that line before every export. Without it, any script that names GlitchlessPlaytest fails to load in the exported game. The kit stays off in release builds. Never add a second copy of the script.

Bind actual game values. This example assumes an existing speed field.

```gdscript
func _ready() -> void:
    GlitchlessPlaytest.slider("Run speed", 100, 900, speed, 5, func(v: float): speed = v)
```

Register up to three values with unique short labels. Use a step that fits the default. Use `GlitchlessPlaytest.is_open()` to suppress normal keyboard and mouse input while adjusting. Let the simulation run. Press F8 or click **Feedback** (the Godot editor may reserve F8). Close with Escape or the same control. Reset restores this run's starting values.

Use `GlitchlessPlaytest.open_feedback()` for a single menu action. Debug runs use the local panel. **Attach screenshot** uses the bundled SDK to fit a picture of the game to the draft. In release builds, expose Feedback only when player reporting is configured. The same action opens the Glitchless autoload's report form.

Open this game in Build on the same computer. Choose **Message Glitchy** to open a small window over play. Speak with the mic or type a note, check any slider values and choose **Send to Glitchy** or **Dismiss**. Only your text and the attachments you confirm go to chat. If the window is closed, choose **Review** above chat in Build. Copy is available offline. No settings are saved to disk. Keep the generated routing marker in this file with the matching script. Release builds and web exports skip this menu. Web exports use the browser review bar.

## Local gameplay timeline

In debug runs the GlitchlessPlaytest autoload starts timing automatically. Use `GlitchlessPlaytest.track("checkpoint_reached")` where the actual checkpoint changes. Keep the autoload across scene changes.

Give each version its own kit. Track the actual start, key choice, progress, win, loss and retry with the same short fixed names across versions. No player data, attributes or free text. Check the sequence in **Last playtest** in Build. The local kit sends recent frame timings and up to 96 events to the paired Build window on this computer. No Cloud setup is needed.
