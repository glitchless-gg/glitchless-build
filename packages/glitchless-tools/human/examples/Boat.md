# The Blue Boat

Ren and Imani are fictional adults in a marina repair shop. This second scene follows [Mirror](Mirror.md). The seven lines below are for captions and review. The analyzer sees only the audio.

| Start | Speaker | Line |
| --- | --- | --- |
| 0.66 s | Imani | Good news! |
| 1.63 s | Imani | I found your mirror. |
| 3.00 s | Ren | Perfect. |
| 4.10 s | Ren | Where’s my car? |
| 5.51 s | Imani | See that blue boat by the bridge? |
| 7.74 s | Ren | Yeah? |
| 8.92 s | Imani | It’s right under it. |

The original lines were synthesized locally with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) using blends of am_michael, am_fenrir and am_onyx for Ren and af_kore and af_heart for Imani. Each person has a separate 11.2-second voice file at 44.1 kHz, MP3 128 kbps. Both tracks start at the same time. The stereo mix in boat.wav adds panning, quiet room tone and early reflections.

Follow the [two-character commands](../README.md#two-speaking-characters). In a shared scene, play the mix once with both Dialogue clips. For a single voice, pass its MP3 without --soundtrack. Keep one character silent while the other speaks by preserving the lead-in and pauses. Cut on frames 82, 159, 221, 252 and 300 at 30 fps, starting on Imani. Listen for the B closures in “blue boat by the bridge.”
