// pcmWorklet reports smoothed microphone levels at 20 Hz. Count samples, not wall time:
// a stalled audio device or a suspended tab is never the end of a sentence.
export function createVoicePauseDetector() {
  let frames = 0;
  let voiced = 0;
  let previous = 0;
  let quiet = 0;
  let finished = false;
  return (level: number): "send" | "cancel" | "stop" | undefined => {
    if (finished) return;
    frames++;
    // A single click can ring through several smoothed readings. Its decaying tail
    // shouldn't count as sustained speech.
    const falling = level < previous * 0.85;
    previous = level;
    if (level >= 0.055) {
      if (!falling) voiced++;
      quiet = 0;
    } else if (level < 0.035) {
      quiet++;
      if (voiced < 6 && quiet >= 5) voiced = 0;
    } else {
      quiet = 0;
    }
    if (voiced >= 6 && quiet >= 30) {
      finished = true;
      return "send";
    }
    if (voiced < 6 && frames >= 300) {
      finished = true;
      return "cancel";
    }
    if (frames >= 4 * 60 * 20) {
      finished = true;
      return "stop";
    }
  };
}
