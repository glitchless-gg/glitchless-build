import { T } from "gt-react";

/** The same preview at first launch and whenever the creator changes their mind. */
export function BuildUsageDetails() {
  return (
    <details className="text-xs leading-relaxed">
      <summary className="w-fit cursor-pointer underline-offset-2 hover:underline">
        <T>What gets shared?</T>
      </summary>
      <div className="mt-1.5 max-w-prose space-y-1.5">
        <p>
          <T>
            Glitchless gets the app version, operating system, game engine, AI provider, features
            used, voice or text input type, wait times, launch and feedback results, and types of
            errors or crashes.
          </T>
        </p>
        <p>
          <T>
            Reports show which built-in skills were attached or read and whether supported tools
            succeeded. Custom names, tool inputs and outputs stay private.
          </T>
        </p>
        <p>
          <T>
            Build also reports which built-in services are connected and how many Devin sessions
            start. Account details and session links stay private.
          </T>
        </p>
        <p>
          <T>A report might show that someone played a Godot game on macOS after four minutes.</T>
        </p>
        <p>
          <T>
            Each attempt gets a random ID. Usage reports never include account or device IDs, game
            names, messages, files, recordings, screenshots or logs.
          </T>
        </p>
        <p>
          <T>Turn sharing off in Settings → About to stop reports and discard unsent data.</T>
        </p>
      </div>
    </details>
  );
}
