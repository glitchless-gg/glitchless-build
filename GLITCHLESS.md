# Glitchless Build

Glitchless Build is an independent, unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code/tree/64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff). For desktop release targets and verification, read [Building for macOS, Windows and Linux](docs/operations/glitchless-release.md). The Mac preview instructions below cover a separate local test package.

## Run locally

Run `./start-build --browser` from this directory on macOS. The launcher uses npm to install the pinned Node and pnpm locally if needed, then installs the workspace from its lockfile. Start with Node and npm available. For a checkout with dependencies already installed, `pnpm dev:build` starts the same app without opening a browser. The optional native resource monitor needs a Rust toolchain supporting the 2024 edition.

Keep the terminal open. If the browser asks you to pair, open the private `pairingUrl` printed in your terminal in that browser. Keep the link to yourself. Stop the development server with Ctrl+C in its terminal. The local web client uses 127.0.0.1 port 7192 and the API uses port 15232. Use the default ports for automatic browser sign-in. Standard T3 commands still refer to the upstream development profile.

Build keeps its own state in `~/.glitchless-build/userdata`. Set `GLITCHLESS_BUILD_HOME` before starting to use a different private profile. A new profile starts in Auto mode with the gateway enabled and three Glitchless entries. Subsequent runs preserve removals and edits. Build skips importing the upstream app’s data, disables upstream product analytics for this launch and leaves the project list empty until you choose a folder or import projects. The agent integrations can still recognize existing CLI sign-ins.

## Optional desktop usage reports

With sharing on, each built-in skill counts once per run when attached. Successful guide reads count separately. Supported tools report a fixed tool or provider label and a success flag for each completed call, including retries. A successful reference save or Assets tool call counts toward feature use. Opening either viewer also counts separately. Custom skill and tool names, inputs and outputs stay private.

On first launch the sharing box starts checked. **Start and share** saves your choice on this device. Clear the box and choose **Get started** to continue privately. Opening the tour or leaving the page sends nothing. Existing profiles stay off until you enable **Settings → About → Data and privacy → Share usage data with Glitchless**. You can use all the same features with sharing off.

Usage reports help us understand how often creators get to play the version they requested, whether F8 feedback leads to a playable change, which crew tasks needed retries, which features get used and how each release performs. They contain rounded times and fixed labels for the app version, operating system, engine, provider family, input type, features, results and problems. Build counts each supported service it finds connected once per app launch, including a saved Devin connection. It counts new Devin sessions when the service confirms them. Reports exclude tokens, organization IDs, session links and custom server names. The [event definitions](packages/contracts/src/buildUsage.ts) and the [desktop sender](apps/desktop/src/app/BuildUsage.ts) show what can be sent. The sender uses a local game key to match actions. It sends a temporary random attempt ID to Glitchless and a separate random ID for each batch. It leaves out game names, paths, chat, prompts, screenshots, recordings, code, raw errors, account and device IDs, and agent traces.

Turning sharing off discards pending reports and stops future sends. Reports already received follow the team's Glitchless retention settings. Queued events are held in memory for at most one hour and an app restart drops them. While sharing is on, Build keeps a short note on this device about new game ideas you haven't played yet, so a restart or a long build still counts as a first play. It holds a hashed local game key, the attempt ID, times, the engine and the steps reached. The attempt ID changes after an hour. Playing the game clears its entry, entries older than a day are ignored, and turning sharing off deletes the note. Build honors `DO_NOT_TRACK=1` and managed telemetry restrictions. Development launches and isolated preview profiles do not send production reports. Upstream product analytics remain disabled. The choices for connecting AI providers, local playtest data, submitting a bug report and adding Glitchless Cloud to your own game are separate.

## Connections

On first launch choose the accounts you need, or skip them all. **Tools → Game tools** in the game panel, **Settings → Tools**, and the new thread shortcuts reopen setup. A connection belongs to one Build environment across its projects. Each provider still sets its own access and credit terms.

| Connection                                                               | How Build uses it                                                                                                                                                                                                 |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Glitchless Cloud](https://www.glitchless.gg/connect.html)               | Sign in to your workspace for games, SDK setup, dashboards and player data. Build requests read, dashboard and management access. It leaves game deletion out.                                                    |
| [Suno](https://help.suno.com/en/articles/14551425)                       | Music and soundtracks using the official Suno MCP connection.                                                                                                                                                     |
| [ElevenLabs](https://elevenlabs.io/docs/eleven-api/resources/mcp-server) | Voices, sound effects, music, images and video through the hosted MCP server. Uses [Build's public client document](https://www.glitchless.gg/glitchless-build-oauth.json) for browser sign-in. No API key entry. |
| [fal](https://fal.ai/docs/documentation/setting-up/mcp)                  | Images and video using the browser sign-in endpoint.                                                                                                                                                              |
| [Tripo Studio](https://github.com/Tripo-Developer/Tripo-Studio-MCP)      | 3D models and rigging through the Studio connection.                                                                                                                                                              |
| [Meshy](https://docs.meshy.ai/en/api/remote-mcp)                         | Models and textures through Meshy’s remote MCP server.                                                                                                                                                            |
| [Uthana](https://uthana.com/docs/api/capabilities/hosted-mcp)            | Character rigging, animation from text or video, and retargeting through browser sign-in.                                                                                                                         |

Glitchy asks before it uses credits. Say “I approve the spending” or “it can use ElevenLabs” and that counts for the rest of that chat, for the services you name. Glitchy passes your approval to its helpers, so a builder can make its own art and sound without waiting. Say “stop spending” to take it back. An approval without an amount has no limit, so add one if you want it, such as “up to 500 credits”.

To approve a tool for every chat in one game, type a limit such as “200 credits a day” in the **Paid tools** box under Glitchy’s request and choose **Save limits**. You can change it any time in **Game design → Tech → Paid tools**. This also lets Glitchy and its helpers send that game’s art to the tool. Glitchy still asks before a job that would go over. Clear the limit to be asked first again. Build can’t block a charge, so set a hard cap with the tool itself if you need one.

For **Uthana**, choose **Connect** and review access to read and change your characters and motions. To use your own video or model, select **Open Uthana file portal**, sign in with the same account, then paste the upload details into chat. Files you attach to chat stay separate. Ask Glitchy for an estimate first. Generating motion and auto-rigging can spend credits. Check [Uthana’s costs and allowances](https://uthana.com/docs/api/capabilities/hosted-mcp#costs-and-spending) before starting.

For **ElevenLabs**, Build requests all permissions advertised by the hosted MCP server, including Flows for sound effects and write access to agents, ads and webhooks. Review them before approving. For an older connection choose **Game tools → ElevenLabs → Update access**. You can cancel without disconnecting. If an existing thread still has the old tools, use **Apply new tools to thread** when idle. [ElevenCreative](https://elevenlabs.io/docs/eleven-creative/mcp) uses `creative_generate_in_flow` for sound effects and music. Checking account usage alone does not verify access to Flows.

**Sign in** opens the provider’s own flow. The [public OAuth client document](https://www.glitchless.gg/glitchless-build-oauth.json) identifies Build to providers that support it. New Glitchless sign-ins use that public ID and return to `http://127.0.0.1:7192/glitchless-oauth.html`. Glitchless Cloud must recognize this exact pair. An older grant can keep its original identity until you reconnect. Tripo, Meshy and Uthana register Build per client. A provider can still display an unverified-app warning. Check the domain and permissions. Cancel if they differ from what you expect. If Tripo blocks the login, the help panel links to provider support. The local return page passes the response to the waiting dialog in the same browser. If you used a different browser, use **Copy return address** and paste it into the sign-in dialog. Treat the return address as private. Build uses T3’s gateway and server secret store. The app marks a provider connected when the gateway reports a held grant. A saved grant alone cannot prove that a specific paid tool is available.

**Disconnect** signs out locally before removing the configuration. It leaves generated assets and your provider account intact. To revoke access at the source, use the provider’s account settings. If you cancel sign-in you can finish later or remove that entry. To connect your own tool, open **Tools → MCP servers → Add server** and enter its command or URL. Select **All projects** to edit servers for the environment. A project or thread can restrict tools further. A chat hint checks Build's connections when you mention a provider by name. It does not block sending.

### Run a task on Devin Cloud

In the desktop app, open **Settings → Game tools → Devin Cloud**. Enter your organization ID and a [Devin personal access token](https://docs.devin.ai/api-reference/personal-access-tokens) with permission to use sessions. Build checks the connection without starting a machine. The credentials and session links are encrypted on this computer when secure storage is available. Otherwise they last until you quit.

Open **Cloud → Devin Cloud** below the crew in a game. Studio shows a shortcut on that game’s card only while Devin is running. You can also ask Glitchy to “test HellBowl 1.1.3 on two Devin machines, one for movement and one for the boss fight” and select **Review in Devin**. Edit the tasks before starting. Each task gets its own machine. You can start up to four together.

For one task with a matching local version, the chat card shows the version and file count. To send those files and start one machine with a 5 ACU limit, type **I approve 5 ACUs** in the same chat or click **Approve 5 ACUs and start**. Select **View session** to check the result. Use **Review in Devin** to inspect the files, change the budget or select a different version. A draft alone never starts a machine.

- **Game version** lists standalone builds by name. The picker suggests the Play target when available, or a release that uniquely matches the version number in your task. Build prepares managed versions locally when you select them. For games kept outside Build’s projects folder, choose **Prepare files** and confirm the folder in the system picker. Changing versions clears the previous file review.
- **Local folder** works without GitHub. Choose a self-contained playable folder and check **Review files** for anything private. Build skips hidden files, links, archives, common credential files and likely tokens. These checks can miss sensitive data. Build accepts up to 5,000 files and 100 MiB before compression. It checks the contents again before sending one ZIP for the batch.
- **Task only** starts a prototype or custom task without game files.
- **GitHub** uses a repository Devin can access. Include the branch in the task if needed.

Leave **Machine label** blank for the default or use a platform or pool name configured in your Devin organization. Set the limit in agent compute units (ACUs) per machine. **Start on Devin Cloud** sends the reviewed tasks, settings and selected files or repository to Devin and can use your [Devin plan](https://docs.devin.ai/admin/billing/usage). Build does not send your chat history or apply remote edits to your game.

Select a machine to follow its live replies or send a follow-up through [Devin ACP](https://docs.devin.ai/api-reference/acp). A message can wake a machine. **Refresh** checks its status and usage.

**View report** retrieves the latest reply and output filenames without sending a message. For the full history, screenshots and logs, choose **Open in Build** in a local thread with browser access, or **Open Devin** for your usual browser. You may need to sign in separately in Build’s browser. **Draft for Glitchy** adds the reply to the current chat draft for review.

**End session** permanently stops that machine. Closing Build, removing a link or disconnecting leaves remote sessions alone. Even a finished task can have a running machine.

If Build loses a start confirmation, you can still review a new task and prepare its files locally. Use **Open Devin** to check the earlier run. If it started, paste its session URL into **Earlier session link** and select **Link session**. Build verifies your organization and restores the link without starting another machine. If no session started, confirm that after checking Devin. Always check a missing follow-up in Devin before sending it again.

### Free + Build

In **Tools → Game tools**, sign in to Glitchless Cloud as a workspace owner. After sign-in, that workspace has room for up to five games on Free. All five share 5,000 play sessions a month and 14 days of history. Check **Plan & billing** in Cloud for the current count. Local games never use a Cloud slot. Sharing Build usage data is optional.

You keep the extra slots if you disconnect. A paid workspace keeps its higher limits and gets the five slots if it returns to Free. An existing Build connection qualifies at its next successful token refresh. If you signed in before Build had its own app ID, reconnect through Game tools.

### Connect an installed editor

In **Tools → Game tools → Engine & editor tools (local)**, click **Connect** beside Godot 4, Blender or Aseprite. Build checks the installed app and saves the bundled bridge only after it responds. Open **Setup guide** to check again or turn it off. Existing custom servers stay under **Settings → Tools → MCP servers**.

- **Godot** checks a script or runs a short, muted headless playtest. Only run projects you trust. Playtests execute game code.
- **Blender** inspects a saved scene or GLB, simplifies meshes and exports a new GLB. Save your work in the editor first.
- **Aseprite** reads layers and tags or writes a new PNG sprite sheet and JSON metadata.

These tools work with files in the selected game. They leave open editor windows alone. No plug-in download, shell install or sign-in is needed. Roblox Studio, Unreal and Unity use their own local bridge setup.

## Start a game

On your first visit, you can type your idea or tap the mic right on the welcome screen. The short example on the TV runs locally. Pause or replay it anytime. **Take a tour** keeps your draft intact.

Choose **Get started** to set up an agent or skip that step. **Edit idea** takes you back to your draft. When setup finishes, **New game** opens with your words ready to edit. Nothing is sent to your coding agent until you choose **Guided setup** or **Just prompt**. Leaving the field blank takes you to the home screen. Choosing a project to import opens that project instead. The draft lasts only for this visit.

For your next game, choose **Add a game → New game**. Type an idea or tap the mic. **Recording** and the moving bars show when the mic is active. Tap the stop square to add your words. Open **Options** to change the suggested name, engine, folder or local SDK. **Local folder** opens an existing game and **Repository** accepts a Git URL or lets you select a host.

- **Include Glitchless** starts on. With **Decide later** or **Custom**, Build records the setup request and shows **SDK pending**. Ask Glitchy to finish setup once you choose a runtime. Cloud stays off. Browser games get a local copy of the SDK, its loader and a page with both scripts in order. Intake starts off. Play the game to verify a frame sample. Godot, Unity, Unreal and Roblox get their own SDK files and setup notes. The agent still needs to wire them into the first playable and verify the result in that engine. Choosing an engine does not install the editor. While Build runs, it checks npm and GitHub every six hours for patch releases of the game SDKs. New games and new versions get a verified patch, and existing files stay as they are. The check sends no game or account details. Turn it off with **Settings → Provider update checks**. Larger SDK updates arrive with a new Build release.
- Turn the option off before creation to start without the kit. To connect later, use **Set up Glitchless**. Confirm the game and workspace first. A Cloud connection is a separate step. Verify a marked tester session for the right version before using player reports.
- Build initializes local Git, adds engine-specific exclusions for generated files and creates a first checkpoint. It creates no remote and publishes nothing. When Git lacks an identity, the initial commit can use a local Build identity without writing to your Git configuration. Build respects an explicit configuration-only policy and commit hooks.

**Just prompt** sends your idea directly. **Guided setup** asks two or three clickable questions together. The first chat bubble shows your idea. Open **Details** to see the setup instructions.

**Glitchy suggests choices** and **Glitchy illustrates** start checked when available. Uncheck them to ask the lead to choose defaults or skip image generation. The chat path requests one original concept image from included tools. Generation can use your connected account allowance. The prototype can arrive first. A connected provider determines which tools and models are available.

**Choose cards** opens the alternate walkthrough. Pick a first move, camera and mood, enter your own or skip. This path can use a lightweight writer. It sends your confirmed idea, format and earlier choices to the text connection. With illustration enabled and a signed-in Codex connection, it can also send the card descriptions to the native image tool. Up to three requests each ask for three illustrations and a cover. You can choose while the images load. **Stop new art** stops future requests. **Use as box art** saves a library thumbnail on this device. Art for the game itself has a separate preference.

Card setup and offline setup end with **Interview me first**, **Try a mockup first** or **Build the first playable**. Each opens an editable draft. Typing alone never sends the idea.

**Archive** moves a thread to the sidebar archive. **Restore** returns it to your active threads. **Move to Settings archive** takes a thread out of the sidebar. Find it in **Settings → Archive**.

### Game design

Open **Game design** in the composer or game panel. The Historian records the current title, pitch, genre, objective, mechanics, visual style and latest decision. This is the living design document. It stays with the project across threads. The story Writer handles story and dialogue. The Artist can make a concept image in a separate folder while the Builder creates a playable version.

- **Story** gives a quick overview. Edit the fields yourself or choose **Update from chat** to draft a request for the Historian to capture the latest decisions. This also works for projects created before Build had a Historian.
- **Tech** shows the engine, graphics, code, audio, physics and SDK signals Build can identify in local project files. Pick a version to inspect its own folder. Build checks common markers, dependencies and a few entry files when you open Tech. Unusual layouts may need **Update from chat**. Creation tools come from the Historian’s notes. Completed tool calls in the current thread appear separately. A connected account alone does not count as use. The engine preference below the list guides future work.
- **Art** brings illustrations, captures and references together. **References** opens the game’s reference collection. **Assets** opens its live review board.
- **Quest log** shows the current development objective, live crew progress, the latest decisions and up to twelve earlier revisions. The Historian tracks what you’re trying to accomplish, such as “Prototyping · Lock down art direction”. Use **New quest** to set a goal, **Edit quest** to revise it or **Mark complete** when you finish. You can reopen a goal and restore earlier design revisions. A late Historian result cannot overwrite a newer edit. The current quest sits under **Play game** in the game panel. Its arrow folds it to one line on this device. In chat, the quest can show your latest playtest. Choose **Mark done** to finish it or **×** to hide the update without changing the quest.
- **Ideas / Next up** holds six possibilities. The Historian reviews chat suggestions at milestones and marks work done when you confirm it or a verified result matches the goal. Ideas you park yourself stay until you remove them or they’re completed. Choose **Done** to record a win yourself. **Earlier ideas** keeps the last 24 finished or archived ideas. Choose **Reopen** to put one back.

For older projects without a structured design, the selected text provider can summarize the saved brief and guided choices. Unsent manual drafts stay local. The summary uses the current run’s selected Writer when available. Otherwise it uses the game lead. Build reuses it until the brief changes.

### Stream with Build

Use the shield in the chat header or **Settings → General → Streaming** to turn on **Broadcast mode**. It masks common secrets, private links, emails, connected computer names and paths on this device. It covers terminals, sign-in codes, labeled billing details and sensitive browser pages. Public pages, References and Assets can stay visible. Build silences thread and review alerts. You can still see a generic status by **Game library** and open the library to choose which game to show. Approvals still need your attention. Press **F9** in a focused Build window to cover it immediately. **Resume with masking** keeps the shield on. New browser starters also relay F9 from the focused game.

Check your capture before going live. The game, arbitrary images and unfamiliar secrets can still be visible. Copying keeps the original text. External windows and other apps' alerts are outside Build. For an overlay alone, use **Spectator view** and capture its local Browser Source.

Open **Game design → Settings → Crew themes** or use **Crew themes** in Crew studio. Try a preset or ask “Give my Glitchy bots a red panda crew theme. Say ‘Roll out!’ when the crew swarms.” Preview the poses and lines, then **Save and use** to switch on this device. Export a theme as JSON and import it on another machine. To share the active bots and captions, opt in separately in Spectator view. Switching themes or starting another session resets that permission.

**Game design → Settings → Crew studio** lists active assignments with their status. Requests for input come first. Use **Show all** for larger crews. **Show idle agents** and **Hide idle agents** change what you see without stopping work or deleting a thread.

Choose **Fire** on a finished or failed agent, the × on its desk, or **Fire all failed** to take agents off the crew. You can also ask Glitchy to fire them. Stop a working agent first. Their files and chats stay. Open **Show fired agents** at the bottom of the list to **Rehire** one.

### Show viewers your quest

1. Open **Game design → Quest log**. If there’s no objective, choose **New quest**. Review the wording, then open **Game design → Settings → Spectator view** and choose **Start overlay → Preview**.
2. In OBS on this computer, add a **Browser Source** at 1920 × 1080 above your game capture. Choose **Copy link** in Build and paste it into the source. The private part of the address stays hidden in Build.
3. Pick TL, TR, BL or BR to leave room for your game and webcam. The corner is remembered on this device. While the overlay is on, use **Let’s cook!**, **Chat’s idea!** or **Playtest time!** under **Play game** to celebrate in the center.

The current quest stays pinned until you choose **Show current quest** or enable **Share new quests automatically**. The source shows the public phase, objective, completion, active crew count and announcements. These options start off every session.

- **Share new quests automatically** follows the next objective without waiting for you to review its wording.
- **Show animated crew desks** puts Glitchy in the middle and up to four helpers alongside. By default the captions come from a fixed list for each role. Reduced motion stops typing and caption rotation.
- **Share bots and captions with OBS** sends the selected theme’s pixel art and phrases. Theme colors and celebrations work without desks. Desk labels and speech bubbles appear only when animated desks are on. Check the wording before you share. Build never sends the crew’s task descriptions, chat transcript or file names.
- **Show session stats** adds elapsed time, completed builder jobs and reported tokens for this chat since the overlay started. Estimates use available local rates. Incomplete or unknown pricing leaves the cost blank.

Collapsing the objective in Build leaves the overlay on air. **Stop sharing**, switching games or closing Build ends sharing. Each session needs a fresh link, even when Build can reuse port 5392. The overlay listens only on 127.0.0.1 and chooses an available port if necessary. For public playtests, pair with Glitchless Stream on itch.io or OpenGame.

### Try an idea in chat

Ask “What is coyote time?” and use the example to compare the same jump with and without a grace period. Try the same thing with bloom, ambient occlusion, hitstop or screen shake. These are examples. They leave your game alone.

Glitchy can show current crew tasks, offer playable versions or bring recent pictures from **Assets** into a reply. Choose **Keep** or **Redo** to update the local board. For a skill tree, ask for two or three upgrade paths. Pick one and use **Draft this path** to review it before sending.

In a big game, **Assets** shows a long run of numbered frames in one folder as one item, and the newest 100 pictures of each section with a button for more. In crew folders, 24 frames make a run and scratch folders such as `tmp`, `cache` and `build` are left out. The page says how many files that covers. Anything you marked or an agent posted stays. To change it, add `"ignore": ["renders", "!build"]` or `"frames": 48` to `glitchless.board.json` and reload the page. A name that starts with `!` brings a folder back.

Ask “Why did wave two hit so early in my last playtest?” If the recording includes both wave starts and the first clear, drag the timing slider to see how much breathing room you would have had. The preview holds your original clear time fixed. **Play once** tries the new value on the same browser build when the game exposes a matching live control. Your next normal launch uses the saved settings. Native games keep their live controls in the game.

These replies work across providers in Build’s desktop and web chat. The available controls depend on the answer, the game and your access. Ask for plain text to skip them.

### Compare versions

Open **Versions → Compare versions** under **Play game** to compare takes or design studies and pick your favorite. Use the previous and next arrows or search lists longer than six choices. Each take remembers its own notes. **Send to Glitchy** sends feedback directly to a running agent when supported and keeps the game open. **Choose this version** drafts a message with the exact path. Send it to tell Glitchy what to keep. Your other versions stay available.

A scene can offer up to three live sliders for things like tower range or wave spacing. Try different values, reset them or switch scenes. Adjustments stay with each scene while the board is open. Changed values appear in the draft alongside your notes. Your notes and pins stay on this device. The [first playable guide](skills/first-playable/SKILL.md) describes the controls and file names. Build opens top-level storyboard and mockup HTML files and verified playable folders on request, inside a sandbox with scripts enabled.

### Change direction after trying it

Open **Game design → Tech**. Choose a new **Game engine**, enter a custom one or clear your preference. This updates instructions for future work. Existing files and SDKs stay in place. In **Story**, choose **Edit brief** to change how the game should feel. Use **Update from chat** to ask Glitchy for a revision. The draft stays editable. Review the new direction next to the current one and keep what you learned. Manual revisions take effect when you save. The Historian records the new design after a successful update. Your own edits take priority.

The brief lives in Build’s per-game settings on this environment. It creates no file in the game folder. The latest saved text goes to the game lead as design context on future requests and into the assignments the lead prepares. Earlier decisions can still appear in chat history. A new creative decision takes priority over older design notes.

Try “We’re doing a v2. Keep the two heroes and turn the tower defense level into a footrace.” Glitchy should keep the heroes, leave the old tower rules out of the next brief and propose one race you can try. If a project instruction actually blocks the change, Glitchy should identify the file, explain the conflict and suggest a small revision. Changing the creative direction never grants new permissions.

**Decisions** keeps up to twelve earlier briefs. Choose **Restore** to bring one into the editor. Review it before saving it as a new revision. **Start a new direction** empties the editor. Choose **Clear direction** to retire the old brief or **Cancel** to leave it untouched. A change saved in another window blocks older proposals from replacing it.

### Set how Glitchy works

Open **Game design → Tech → How Glitchy works** to give the lead a short working preference for this game. Try “Let me play one wave before adding upgrades. Show me what changed in two sentences.” You can save up to 600 characters. This preference stays separate from the design text, even when you accept a suggested rewrite or restore a previous idea.

The lead gets this text by default. Check the sharing box to send it to Build helpers, including helpers on other providers. Keep secrets out. Clear the field and save to return to the defaults on future turns. This will leave earlier messages with the providers that already received them. These preferences grant no extra permissions.

New games include a short, editable `AGENTS.md` in the game folder. Use it for shared tips that stay useful across rounds, such as how to reach a tricky level. Keep private notes out of this file. Build sends each teammate their current assignment separately. Existing projects keep their own files.

Glitchy starts with a small playable change. On the selected Astra 6.3 model, Build asks for a gameplay-camera check before detailed 3D work. On Opus 5.5, Build asks for an existing engine solution and a check for a likely failure. Opus 5.6 says its plan first, checks each finished piece once instead of repeating checks that passed, and looks into reported blockers. That applies to the lead, builders, Artist, Gameplay and Researcher. All models keep the same goal and limits. Choosing an approach never changes the selected provider or launches another worker.

### Talk to Glitchy

In **Settings → Voice**, turn on **Send after a pause** to send one spoken command from an empty chat box. Tap the mic, speak, then pause. Stop keeps a draft and Cancel discards it. Dictation sends text. Choose **Transcribe with** to set where dictation runs. Turn on **Voice notes** to send the recording when your model accepts audio. The clip can include background voices and stays attached to the chat. Both switches start off.

### Follow a turn

The row above the message box shows the current step and elapsed time even when you scroll back. When the agent sends a plan, open the task count to check individual steps. The row shows when the agent needs an answer or approval. It clears when the turn ends.

When another game needs a decision, select **Needs you** under **Game library** to go straight to its chat. **Ready** marks an unread completion. **Cooking** includes helpers still running. In the sidebar, look for the green flame. When some threads are waiting, a count of **1 / 4** means one of the four is actively cooking. To get pop-ups or sounds off air, open **Settings → General → Notifications** and enable **In-app notifications** or **Thread notifications**.

Set **Settings → General → Notifications → Notification volume** or use the speaker in the sidebar when thread sounds are enabled. **Test sound** previews the level even with thread alerts off. Mute and unmute to restore the previous volume. The initial volume is 40% and sound alerts stay off until enabled. Volume is local to this device. Game and voice audio use their existing levels.

### Play and iterate

Press **Play game**. Glitchy sets up each version and keeps your chosen build as the default. In browser projects, Play and the card above chat follow the latest verified build unless you chose a different version. When several numbered versions are built together, a lower number finishing late stays in **Versions**. While you play, **Playing v2** identifies the version on screen. **Testing v3** means Build is checking another version in the background. When **v3 ready** appears, choose **Switch** or keep playing. Your game stays open until you switch.

An empty starter page is skipped. **Loaded** means a game scene or menu appeared and the startup checks passed. Play a round to check the controls and gameplay.

Open **Versions** under Play to try a different build. In the browser player, click the version in the top bar. The arrow beside Play in the chat header opens the same list. Each version can use its own engine, export or launch action. Trying a build keeps your default intact. Select an earlier saved build to replay a temporary copy.

**Browser** games open in Build’s isolated player. Try a phone width or landscape view without restarting the game. **Full screen** hides Build’s controls. Use the corner button to return or press **F8** to reopen feedback without resetting play. **Restart game** reloads it. **Back to chat** closes the player. A game that uses modules, browser storage, cross-origin assets or a service may need a server.

Press **F8** to open the review bar. Type a note or tap the mic. The **Recording** indicator and moving bars show when the mic is listening and picking up sound. Tap the stop square to add the transcript to your note.

**Attach screenshot** captures the game and shows a thumbnail. Remove it with **×** or choose **Send to Glitchy** to share it with or without a note. Pressing Enter in the note field also sends. Your game stays open. If the provider cannot accept the note or image live without stopping work, **Queued** means it will follow the active turn. If the send fails, the note and image stay ready to retry.

Open **More** to pin a spot, compare the game against a reference or save a PNG. Feedback includes the current game path, any pin and any slider changes.

For a browser game with local Glitchless tracking, click inside **Play game** and play a round. Open the FPS readout for a timeline, or open **Tools → Developer tools → Play options → Last playtest** after returning to chat. Build keeps the latest local session for each game on this device, including retries. The timeline shows up to 96 event names, errors and sampled slow frames with times since load. Gameplay details depend on the events the game records.

After you play, your next message to Glitchy carries the new recording, and feedback you send from a running game carries the run you are in. Glitchy opens with what stood out, such as where you lost or a slow spot, then does what you asked. The box above the composer shows when a recording is included. Clear it, or write “don’t share my run”, to keep that run back.

For a full review ask “What went wrong in my last playtest?” or choose **Ask Glitchy** in the report. Glitchy can also compare the recordings you have shared in any chat for that game. The selected model receives a report as part of the message. Glitchless Cloud and screenshots are optional. **Clear playtest** removes the local copy. Messages you already sent keep their copy.

In new browser games with **Include Glitchless**, a local runtime error can show **Fix with Glitchy**. Choose it to draft a message with the playable path, error, location and available stack. Review it before sending. **Dismiss** keeps the game open. **Restart game** clears the error. Older projects keep their original startup files.

**Native games** open on the computer hosting your project, from the game or its Studio card. Godot starts the main scene. Unreal starts the game in its own window. Unity projects with the Play helper enter Play mode. Roblox Studio uses the packaged playtest helper with a local place file. If only the editor opens, Build tells you to press Play there. You need a compatible engine or a local game executable. If Build can’t find Godot on this computer, choose the folder it’s in when asked. Only launch projects you trust.

**Last playtest** also works in new Godot debug runs, Unity editor and desktop development runs, Unreal editor play and standalone editor games, and Roblox Studio solo Play. With **Include Glitchless** on, Build gives each version a separate SDK and local playtest kit. Keep the game open in Build as you play. The latest local report contains recent frame timing and up to 96 timed milestones. The game supplies its own choices and outcomes through the hooks in `GLITCHLESS-PLAYTEST.md`. A dash means the error count is unavailable. Older projects and custom engines need compatible hooks. This path needs no Cloud account.

**Live controls** work in a connected development build. Press **F3** in Godot, **F8** in Unity and Roblox Studio or **Shift+F8** in Unreal. Godot games made before Build 0.1.109 keep **F8**. The **Feedback** button in the game shows its key. Choose **Message Glitchy** or, in Unreal, **Talk or type to Glitchy**. For a picture, choose **Message with screenshot** in Unreal or attach one in a supported kit. Build opens a small window over the game. Tap the mic to dictate text, check any picture and slider values, then choose **Send to Glitchy** or **Dismiss**. The game can't start recording or send a message on its own.

For **Roblox Studio**, the first **Play game** with the current playtest kit installs **GlitchlessBuildFeedback** in Studio’s local plugins on macOS or Windows. It connects solo Play to Build on this computer. No pairing code or change to the game’s HTTP settings is needed. You can disable the plugin in Studio and use **Select text** to copy feedback instead.

Build holds one unsent note and its picture in memory for this playtest. **Review** above chat brings them back, even with the game panel open. Older kits use **Review in Build** to open the same composer. Send before changing threads or quitting Build.

New games use one **Feedback** action. In local browser previews and the latest Unreal, Godot and Unity kits with the bundled SDK, **Attach screenshot** captures the game. Check the picture in Build and remove it if needed. Only **Send to Glitchy** shares it with the agent. In a released game with reporting configured, Feedback opens the SDK's player report form instead. Connecting to Cloud is optional. Roblox Studio supports local text and sliders.

You can also speak or type a note under **Playtest feedback**. Build keeps it with the version you were playing when you started the note, even if you try a different one before sending. In a custom engine, controls depend on the integration. Browser exports can use the browser review bar.

**Tools → Developer tools → Play options** is for manual overrides. You can set a page or launch action on this device, expand a running preview or plan phone testing. **Reset Play preference** returns control to Glitchy. Build checks a version again before starting its native launcher. Custom command actions always show the command for review and can open a local preview. Configuration alone never runs them.

For maintainers, Build discovers standard games at the root or in assigned playable folders. For multiple versions Glitchy can maintain `.glitchless/play.json` in the project root. Its `default` names an ID in `versions`. Each version has a stable `id`, display `name`, `engine` and either a project-relative `path` or a saved project script ID in `action`. The file cannot contain commands. Keep earlier entries when switching the default. Add `"hidden": true` to an entry to take that version out of Play. Its files stay. Play leaves out an entry it cannot use, keeps the others and gives the reason under **Versions**. `game_check` with the path `.glitchless/play.json` gives agents the same list.

A project folder can be a link to a folder on another drive. Links inside the project are still refused.

| Engine   | Local entry                                                             |
| -------- | ----------------------------------------------------------------------- |
| `web`    | HTML file                                                               |
| `godot`  | `project.godot` with a main scene                                       |
| `unity`  | `ProjectSettings/ProjectVersion.txt` beside the project’s Assets folder |
| `unreal` | `.uproject`                                                             |
| `roblox` | `.rbxl` or `.rbxlx`                                                     |
| `custom` | Native executable for the host or a Mac app bundle                      |

Choose **Take a tour** on the welcome screen, on the empty home screen or in **Game tools**. It also opens by itself after first setup if you haven’t started a game. The tour points at the real Studio and game panel around a sample game: Cooking, your crew, Play and feedback, and connecting tools. Use **Skip tour** or press **Esc** at any time to go back. The tour never creates a project or sends a prompt.

**Game overview** shows the title, Play and your current quest, then Assets, References, Quest log, Game design, Theme and Player data. Crew studio, **Computers** and **Tools** follow. Rest the pointer on a row to see what it does. **Computers** includes Devin Cloud. **Tools** connects agents, creative tools and MCP servers, and holds the developer tools. If your last playtest had errors, a notice under Play offers **Fix it**, which drafts a message to review. **Compare in Play** pins an image from Assets for a side-by-side comparison with a browser game. For optional draft prompts, open **+ → Ask Glitchy** in the side panel. Review a draft before sending. Playtest feedback in chat shows the game or prototype name. Glitchy and the Historian still receive the exact playable path.

For an existing game, choose **Game design → Story → Earlier chats** with broadcast mode off. **Find chats** checks active and archived Build conversations in this project. You can also include local interactive Codex and Claude Code chats from this exact game folder, including sessions older than 30 days. Worktrees, helpers and automated Codex runs are excluded. Long histories are sampled across time. Check the excerpts and the named Writer before **Draft design** sends the selection and current design to that model. **Use this design** saves the reviewed direction in Build with an undo point. Scanning does not import threads or edit game files.

**Background tasks** summarizes longer commands in the game panel. Open **Details** to inspect the full command and stop it when needed.

The bundled local servers expose [UI library](https://github.com/glitchless-gg/glitchless-ui) searches and additions, [Glitchless Board](https://github.com/glitchless-gg/glitchless-board) review, playtests and Steam Deck tools to agents supporting stdio. Build starts the bundled tools in the game folder or the thread’s separate checkout. If it cannot find that folder, reopen the game before running a playtest. Ask naturally for visual references or choose **Find and save references**. With the game UI guide enabled, Glitchy and its workers are instructed to check the library, inspect press kits, gameplay footage and illustrated guides, save permitted images, and verify them by ID. References to other studios stay under their original game with ownership off. Keep the source, author and usage notes. Some sources can only be linked. A saved reference can be found in another game on the same environment. Permission to use artwork in a release is a separate decision. Open **Assets → Asset board** from the game panel or use **Asset board** in Crew studio. The first click creates `glitchless.board.json` in this game if needed. Agents can post new takes as they arrive. Choose **Keep** or **Redo** yourself. The board uses the selected project, while Glitchless UI holds reusable references. Playbots require a compatible game and test setup. Deck needs a paired device. Local tools keep their own prerequisites and never receive the cloud gateway's OAuth grant.

Open **Assets** to review new work. Helpers can use unmarked takes while you play. **Keep all** accepts the latest unmarked takes without changing previous decisions or notes. **Redo** flags a take for another pass.

### Find gameplay references

For a new game, Glitchy is instructed to start a Researcher alongside the Builder and Artist when allowed. For another pass, open **Game design → Art**, choose **Find and save references** and send the draft. Glitchy asks a Researcher on the lead’s provider to study the games you named and close matches for the mechanics. For tower defense, compare range, cost and wave cues. For a reward screen, look at the choice and what happens when play resumes. Ask for art history or mood references explicitly if that is your goal.

Open **References** to browse **This game**. Switch to **All games** for the shared library, including older captures without a game tag or citation. Search titles, game names and frame labels. **Filters** narrows the results by game and screen type. When clips are saved, **Media** separates screenshots from videos. Pick a timeline frame, slow playback down or loop a transition. Clips start muted. Adding H.264 MP4 or VP8/VP9 WebM clips and extracting extra frames requires FFmpeg and ffprobe. You can browse saved frames and play compatible clips without them.

The Researcher gets the current design and the project’s enabled tools. It can add permitted images and clips to the shared local Glitchless UI library and verify them there. The assignment tells it to leave game files alone. Ordinary research and reviews still use plan mode. When access is missing or a reference cannot be saved, the Researcher can cite the original source. The Art tab separates library IDs from inspected links marked **Source only**. Results depend on provider capabilities and available sources.

## Build with an agent

Use a trusted game folder. A project can run code, build scripts and tools with access to your computer. Choose a provider and permissions in the composer. Your request and relevant context go to the provider you select. A provider can have additional tools from your own installation.

For new games, Build prefers Gemini 4 Neon with High reasoning when Antigravity offers it. The next choice is the latest stable Claude Opus the connected account offers. An explicit default takes priority. Choose **New game → Options → Lead model** to override the default before starting. Open **Worker models** there to save the builders, story, art, Game Historian and review choices for the game. Both **Guided setup** and **Just prompt** use those choices. Existing threads keep their selection.

To use **Grok Build**, open **Settings → Providers → Add provider → Grok Build**. Choose **Next** through Identity and Config, then **Add instance**. Sign in from the new provider’s settings. No API key is required for browser sign-in. If it’s already listed, enable it there. Pick a model in the composer to lead a chat. Open **Worker models → More models**, select models from your connected accounts and press **Save**. In an existing chat, **Worker models** is in **Crew studio**. The choices apply across chats for this game on this device until you change them. Build checks that those models are still available before sending.

Glitchy decides which work to delegate from the conversation, including short follow-ups and answers to questions. **Worker models** sets the defaults. Ask for any model on your connected accounts and Glitchy uses it, whether or not it’s in Worker models. For example, “Have Neon review the trailer” sends the review to Neon, and Glitchy keeps using Neon for reviews in that chat until you change it. If a model isn’t connected or is turned off in settings, Glitchy says so and lists what you can use. Reviews stay read-only. Build suggests Neon High for story and dialogue when connected. Pick **Same as lead** to keep writing with the lead. With Astra, Opus, Sonnet or Neon leading, Build suggests the latest Astra and Opus as workers. If the account has no Opus, it suggests Sonnet instead. Suggestions follow available stable versions on the connected accounts. A manual selection keeps the model you picked. Each selected provider may receive assignment details, use your allowance and access the game. Check the selection before you send.

Implementation workers use Auto when supported and allowed by the lead. Even a Full access lead gives builders at most Auto. A more restrictive lead, provider or managed policy can further limit them. Read-only assignments stay Supervised. Auto can still ask for decisions or tool permissions. Existing profiles keep their permission preferences.

Glitchy checks which models can use the requested tool, starting with your crew. One eligible Artist can handle generation, status checks and downloads for a batch while Glitchy takes playtest feedback. A builder can also make what its own work needs with the tools in its session. Glitchy asks for any missing approval for uploads, generation charges and download credits first. Independent work can start together. Build spaces out Suno downloads to avoid bursts. Glitchy groups related work into one assignment. A role describes what the helper owns. A guide supplies techniques for that assignment. Neither the number of guides nor the number of tools determines the size of the crew.

- Ask “Play wave three, tune the difficulty spike and try it again.” **Gameplay** handles the run, balance and retest together. It starts in the game folder and gets the selected version when available. For a test alone the helper is instructed to leave game files unchanged. Use the permission controls for access restrictions.
- Try “Zerg it. Check the reward curve while someone makes the coin icon and its pickup sound.” **Artist** can deliver the visuals and sound together in a separate asset folder while **Gameplay** works on the current version. Audio alone needs no concept image. Generation depends on available tools and allowances.
- **Builder** handles implementation, **Writer** maintains Game design, and **Researcher** gathers reference material. Small changes and questions can stay with Glitchy. Request specific parallel work when you want it.
- Ask “Do the controls feel responsive?” for a review. Reviewers and planners use plan mode. Choose a review provider only if it may read the game and review brief.
- Ask “Add a restart button” for a change to the game. A single builder can edit the current folder. Independent implementation work can use separate Git checkouts from a commit.
- Ask “Zerg it. Build three versions of the first level so I can play them.” Glitchy is instructed to launch one implementation task per version. Each prototype gets its own writable folder, even in a new game with uncommitted changes. For browser games, open **Play game** when the first take passes its load check. Switch between finished takes in **Versions**, add feedback and choose which one to take further.
- Try “Keep the builder for version two available for a few playtests.” **Available for feedback** means that worker is idle. Each round of feedback can continue in the same thread until you release the worker. Waiting starts no model turns. Tell Glitchy when you’re done with them. One-off assignments finish after the report.
- Ask for more versions in the same conversation. Build has no fixed worker count or total number of starts. Explicit counts and requests to work alone guide the lead. Provider availability, usage limits and approval settings still apply. A worker cannot start another crew. Build blocks duplicate tasks and overlapping builders in the same shared game folder.
- A short **Cooking** animation celebrates one builder or artist starting. It shows **Swarm** when several helpers are working together. Choose **Quiet** or turn on system reduced motion to suppress the animation. Open **Crew studio** to follow each task and inspect the worker’s thread. An exclamation mark means a worker needs approval or an answer.

Build-managed workers run on the same computer unless you [use other computers](#use-other-computers). Separate folders keep the variants organized, but do not isolate untrusted code. Use a trusted project and check what the agent actually ran.

### Use other computers

Let another computer do the heavy work, such as Unreal builds, compiles and playtests, while you play or stream on this one.

1. Install Build from [glitchless.gg/build](https://glitchless.gg/build) on the other computer and sign in to Claude or Codex there. Install the engine there too if your game needs one.
2. There, open **Studio → Add a computer → Let another computer use this one**. Turn on network access if asked, which restarts Build, then make a link.
3. Here, open **Studio → Add a computer → Use another computer from here** and paste the link. On the same network you can also pick the computer from **Computers nearby** and type its code.
4. Turn on **Do heavy work** for it. Over plain Wi-Fi, Build warns that the connection is not encrypted and asks before going on.

From then on, a crew’s building, art and testing jobs run on that computer. Build copies the game over first and brings changed files back when each job ends. Progress, questions and approvals show here, in **Crew studio** and the Studio **Inbox**. If that computer is off or missing the AI a job needs, the job runs here instead. You can also name a computer in chat, such as “Package the Windows build on SWARM-1 and run the tests.”

To move a whole game yourself, open the **…** menu on its Studio card and choose **Copy to** or **Bring back changes from**. When both computers changed the same file, yours stays in place and the other version goes in `.glitchless/other-computer` inside the game folder. Only changed files are sent after the first copy. Engine caches, `.git`, `node_modules` and `.env` files stay where they are, so set up any keys on the other computer yourself. Helpers put packaged builds, test reports and screenshots in the game’s `Builds` folder, which comes back complete.

The link lets this computer’s agents change files and run commands on the other one. Only connect computers you own and trust. Each link works once.

On plain Wi-Fi that connection is not encrypted, so someone already on the network could take control of the other computer. Use it only at home, on Wi-Fi you trust. With Tailscale on both computers the connection is encrypted.

To check on work from your phone, choose **Studio → Open on phone** and scan the code. Watching, approving and playing browser games work over the same Wi-Fi. Voice and notifications need Tailscale.

### Build with a friend

Invite someone to work on one of your games with you. You both need Build and a free GitHub account. Build makes the private shared copy and does the rest.

1. Open the game panel, choose **Friends** and connect GitHub. Build copies a short code and opens GitHub, where you paste it. You can make an account there too.
2. Type your friend’s GitHub name or paste a link to their profile. Build shows how many files it will send, then asks before anything leaves your computer.
3. Press **Copy message** and send it to your friend. In their Build they choose **Add a game → Join a friend’s game**. The game is waiting for them there.

After that you each work on your own copy. **Send my changes** shares what you did. **Get their changes** brings in theirs, after a save point you can go back to. The game panel shows **New changes** when there is something to get. You can also ask Glitchy to do either one.

When you both changed the same code file, Build combines the two if the changes are in different places. For art, maps and anything it can’t combine, yours stays and theirs goes in `.glitchless/from-friend` inside the game folder. Press **Ask Glitchy to combine them** to sort those out.

Your friend gets the game’s files. They don’t get your chats, your undo history or any access to your computer. `.env`, key files and anything in `.gitignore` stay with you, but a key typed into your code is sent with that code. Files over 100 MB are left out and listed, and a game can be up to about 1.9 GB. Changes to agent instructions and Play settings can run commands, so they wait until you say yes.

**Remove** a friend at any time. They keep the copy they already have. **Disconnect this game** stops sharing from your computer and leaves the shared copy on GitHub. You can’t reconnect that copy later, so sharing or joining again makes a new one.

## Skills and game art

The [game guides](skills/README.md) travel as extra context with supported Codex, Claude, ACP, Grok Build, OpenCode, Pi and Muse Code turns. On providers with a single prompt field, the provider can retain quoted game notes in its own history. Build keeps your original chat message separate. Build selects relevant guides from the request and game files. Guided setup and prototype workers both receive **First playable** and **Game UI** when enabled, independent of the language of the game idea. Each worker uses its own available tools. A new or incomplete starter can add **Glitchless setup**. A visual pass can also add a native image guide. **Game art** defaults to **Ask first**. When offered, you can request Nano Banana 3 or Codex Image 2.6 if included, or choose **My assets only**. The provider still has to expose that tool in the current session. Additional costs require a separate decision. Try “Make a photorealistic game in a rainy station. Start with one playable room.” The [scene guide](skills/photoreal-scenes/SKILL.md) includes seven ways to test light, materials and motion on the same walk. Automatic matching currently recognizes English requests. In other languages include a guide name such as `$game-ui-design` or `$godot-mobile-dev`. It skips native slash commands. **Last turn skills** lists the guides selected at dispatch. It does not prove a model used every step. Opening the controls shows the guide text and lets you turn off each Build copy. Turning a Build guide off does not remove a provider's independently installed skills.

Open a game cover to rename its display title, pick existing art, upload a raster image or ask Glitchy to design a cover and theme. **Pixel art** asks for a 16 × 16 design the app renders locally. **Agent image** asks the selected agent to use its image tool when available. Codex and Antigravity have separate guides. The Antigravity shortcut `$nano-banana-3` requests the guide and leaves the actual model choice to the tools in that session. Generation may consume credits. Only request files you are allowed to use. Build does not supply a separate image account.

For an editable hero prop, try “Use $game-asset-production to refine this 3D asset. Check its silhouette and moving parts before texturing it.” The guide asks for an engine check under moving light before repeating the workflow across a scene.

For a live backdrop, open **Theme** beside **Game design** in the game panel. Choose **Pixel world → Follow Historian → Save changes**. The Historian can compose a landscape, sky and pixel emblem in the game’s colors during a normal design update. Older games start with a scene based on their design and title. Pin a landscape to override the choice. The lead lights up while working, and up to five helpers appear as they join or wait. Turn off **Motion** for a still backdrop or choose **Use app theme** to remove it. The choice stays on this device and costs no model calls.

The agent can return a data-only `glitchless-look` block with a palette, a backdrop, pixel art or a reference to a PNG, JPEG or WebP inside `.glitchless-art/` at the active game root. Preview a file before accepting. The app rejects unsupported paths, symlinks, oversized images and executable markup. Save the cover, theme or both. These preferences stay on this device and can be reset. A generated file in the game folder stays there independently. Review it before committing the project.

When you’re signed in to Glitchless Cloud, open **Player data** beside **Theme** in the game panel, or use **+ → Ask Glitchy**. Both offer **Player insights**, **Live performance** and **Player feedback** for existing games unless Glitchless is off for that game. These drafts use the selected agent to query your Glitchless workspace. Check the game and workspace before sending. Tool results can include the text of player reports. Requesting a redacted summary does not prevent the agent from receiving the original report. For a local project start with the playtest, debug and lag actions instead.

A passing playtest comparison can still contain existing errors. Check the last checkpoint, remaining errors and measured build before accepting a change. Headless runs can validate the route and error counts. Use a rendered build on the intended hardware for a frame-rate claim.

The bundled Deck tool requires the local game ID, paired device and an explicit action. `measure` runs an already installed build. `send` transfers a build. `send-and-launch` does both. Confirm the operation with the creator first.

## Check for updates

In a release with updates enabled, choose **Check for Updates** from the app menu. Choose **Download** when a new version is available. Finish active tasks before choosing **Restart**. You can also download and install from **Settings → About**.

Local previews have no public update feed. Use the [preview installer](#update-and-roll-back) for local builds. To start receiving public updates, install a signed release with the Build feed once. Your games and chats live outside the app bundle.

## Build the Mac preview

Use Node 26.14.0, pnpm 12.26.0, macOS command line tools and Rust with 2024 edition support on Apple silicon. All Mac packages, including local previews, require a Developer ID Application certificate and its private key in Keychain. Save your 10-character Apple Team ID in `~/.config/glitchless-build/mac-team-id` or set `GLITCHLESS_MAC_TEAM_ID`. If both are present they must match. Keep using the same team across updates so macOS recognizes the app. An unavailable or mismatched signer stops packaging. Local previews skip notarization and public updates.

```sh
pnpm install --frozen-lockfile
pnpm run studio:preview --verify
```

The command checks the game guides and SDK snapshot, packages the app, verifies the signed bundle and disposes of the staging directory.

To keep a Mac package, set a new version in `apps/desktop/package.json` and run `pnpm run studio:package`. It saves a signed app, an Apple silicon ZIP and `SHA256SUMS` in `.t3/exports/<version>/`. A checkout with an existing private `../exports` source and skills handoff uses that location instead. The command prints the app path and refuses to overwrite a previous version. For a first install, copy the app into `~/Applications`.

For an existing installation of an older preview, use `pnpm run studio:preview --stage`. Staging creates one installer and two launchers. To replace an older staged preview, use `pnpm run studio:preview --stage --replace-pending`. Build checks the pending installer and both launchers before replacing them. It leaves the running app alone.

### Update and roll back

1. Save your game and quit Build. Open **Install Glitchless Build.command** in `~/Applications`. The updater checks the installer digest, app identity, signature and current version before switching.
2. After verification, the updater keeps the previous app and removes recognized obsolete copies and used installers. If the Mac stops between moves, reopen the launcher to restore the verified copy. Run the launcher again to finish the switch.
3. Quit Build and open **Roll Back Glitchless Build.command** to return to the previous app. The install launcher switches forward again without downloading anything. This changes the application bundle only. Keep separate backups of game files and profile data.

A successful launch can retry cleanup of recognized leftovers. Busy files, unknown folders and newer installers stay in place. The desktop defaults to `~/.glitchless-build/desktop`. Set `GLITCHLESS_BUILD_DESKTOP_HOME` for a separate profile. Quit the browser development server before desktop sign-in so both processes do not need the same callback port.

### Developer storage

Use `pnpm run studio:qa node path/to/smoke-test.mjs` for a disposable local test. The wrapper provides a separate home, profile and temporary directory. It does not sandbox programs or change the flags of Electron processes they launch.

For desktop smoke tests, use [the desktop launcher](scripts/smoke-desktop-app.ts) in a checkout with the seeded test database. Custom Electron checks should use [createDesktopSmokeProfile](scripts/lib/desktop-smoke-profile.ts), pass its `args` and `env` to the child, and call `dispose()` after the child exits. Use test accounts and fixtures only. This launcher mutes audio and uses a mock Keychain for the temporary Mac profile. Never use the mock switch with an installed profile or real credentials. A normal Mac app uses system encryption for saved connections.

After a successful `studio:package`, Build keeps the two newest verified versions unpacked. An older `Glitchless Build.app` is removed only when idle and backed by a matching ZIP. Build checks the signature, version, archive checksum and contents. By default, ZIPs, source archives and guide packs stay local. The next package retries skipped copies.

To archive older releases on a removable Mac disk, create `Projects/glitchless-studio-archives/exports` on a writable external APFS volume with folder permissions `0700`. Put its volume UUID alone in a private `.archive-volume` file (mode `0600`) in the local export root. Remove that file to turn archiving off. The setting stays outside the app.

After two newer releases have passed verification, Build copies the older release ZIP, any matching source and skills archives, and their checksums. It verifies the copies before removing the local files. If the disk is away, Build keeps the archives locally and retries at the next package or cleanup. Unexpected files, busy builds and destination conflicts stay local.

Use `pnpm run studio:clean` to preview older unpacked copies and abandoned temporary jobs. Add `--apply` to run the same checks and cleanup. Temporary jobs must belong to this checkout, be older than one hour, have no owner process and be idle. Normal success and failure paths release their own scratch immediately. This leaves installed dependencies, the shared pnpm store, user profiles and game folders alone.

## Focused checks

```sh
node scripts/build-game-sdks.mjs
node --test scripts/studio-preview.test.mjs
node scripts/build-game-skills.mjs
node --test packages/glitchless-tools/{board,deck,editors}.test.mjs
pnpm exec vp test run apps/server/src/{gameSpectator,gameLibrary,project/NewGame,mcp/EditorConnection}.test.ts apps/web/src/components/games/{spectatorStats.test.ts,GameSpectator.browser.test.tsx}
pnpm exec vp test run packages/shared/src/{gameSkills,gameDirection,glitchlessLook,glitchlessCrew}.test.ts apps/web/src/components/{game-tools/connections,games/{crewChoice,gameBrief,gameTaskLabel,playTarget}}.test.ts
pnpm exec vp test run apps/web/src/components/games/{GameWalkthrough,GamePlay,CrewStudio}.browser.test.tsx
pnpm exec vp test run apps/server/src/{assets/AssetAccess,orchestration-v2/{Orchestrator.control-reads,ProviderSessionManager,ThreadLaunchService,ThreadForkService},mcp/{OrchestratorMcpService,McpToolAccess}}.test.ts
```

Use test credentials and disposable game folders. Keep the app source separate from user data, screenshots of private work, sign-in links and session logs. Review [notices](NOTICES.md) before distributing a fork.
