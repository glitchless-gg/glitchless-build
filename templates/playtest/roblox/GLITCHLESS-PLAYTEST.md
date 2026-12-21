# Tune while playing in Roblox Studio

Press **F8** or tap **Feedback** during a solo Studio Play session. Drag a slider to feel the change immediately. **Reset** restores the starting values. Stopping Play clears changes. Keep the game's ordinary defaults in its gameplay code. Studio supports text feedback and tuning.

## Wire the game once

Map `src/ServerScriptService` to `ServerScriptService` and `src/StarterPlayer/StarterPlayerScripts` to `StarterPlayer.StarterPlayerScripts` in your Rojo project. Studio projects can use the corresponding ModuleScript and LocalScript directly. Register one to three real values in the server script that owns the gameplay. For example, a wave spawner could set its existing delay this way.

```luau
local delayBetweenWaves = 8
if game:GetService("RunService"):IsStudio() then
    local playtest = require(game.ServerScriptService.GlitchlessPlaytest)
    playtest.slider("Wave delay (s)", 1, 20, delayBetweenWaves, 0.5, function(seconds)
        delayBetweenWaves = seconds
    end)
end
-- The wave loop reads delayBetweenWaves before each new wave.
```

The arguments are label, minimum, maximum, initial value, step and a short callback. Register once when the game starts. Reuse the real value in the loop. Verify the change in solo Play, then reset and check again. Leave these development scripts out of the published place.

## Send a note

Start with **Play game** in Build. On macOS and Windows, Build installs its local Studio feedback plugin before opening the place. Leave the game's HTTP requests setting alone. No pairing code or plugin download is needed.

In solo Play, click **Feedback** or press **F8**. Choose **Message Glitchy** to open a small window over play. Speak with the mic or type a note, check any slider values and choose **Send to Glitchy** or **Dismiss**. Only what you confirm goes to chat. If the window is closed, choose **Review** above chat in Build.

If Studio was already open without the plugin, start the place again from Build. If the plugin is disabled or Studio blocks local requests, **Select text** lets you copy the note and settings. Sliders work offline.

## Local gameplay timeline

Keep GlitchlessPlaytestStart, the server module and the StarterPlayer script in the place. Solo Studio Play uses client frame timing and server milestones. Call `playtest.track("checkpoint_reached")` from the server when the checkpoint changes.

Give each version its own kit. Track the actual start, key choice, progress, win, loss and retry with the same short fixed names across versions. No player data, attributes or free text. Check the sequence in **Last playtest** in Build. The local kit sends recent frame timings and up to 96 events to the paired Build window on this computer. No Cloud setup is needed.
