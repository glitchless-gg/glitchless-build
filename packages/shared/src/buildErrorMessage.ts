export const BUILD_TURN_START_ERROR =
  "Glitchless Build couldn’t start this request. Your message is still in chat. Try sending it again.";

// Older servers and saved runs can still carry the upstream name. Format only error
// copy at display time so recorded failures, dismissal keys and file paths stay intact.
export function displayBuildError(message: string): string {
  return message
    .replace(/(?<![\w.@\\/-])T3[ \u00a0]?Code(?![\w\\/-]|\.\w|:\S)/gi, "Glitchless Build")
    .replace(
      "Glitchless Build could not start this turn. Send the message again; if it keeps failing, check the server logs.",
      BUILD_TURN_START_ERROR,
    );
}
