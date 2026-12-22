import { gameOAuth, type GameProvider } from "@t3tools/shared/glitchless";
import { T } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { ensureLocalApi } from "../../localApi";
import { InlineButton } from "../ui/button";

export function TripoHelp() {
  return (
    <details className="rounded-lg border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">
        <T>Blocked by Tripo or Cloudflare?</T>
      </summary>
      <div className="mt-2 grid gap-1.5 text-xs leading-relaxed text-muted-foreground">
        <p>
          <T>
            Cancel this sign-in. Send the Ray ID, time and blocked site name to support@tripo3d.ai.
            Keep the full sign-in link and return address private.
          </T>
        </p>
        <InlineButton
          className="w-fit"
          onClick={() =>
            void ensureLocalApi().shell.openExternal(
              "https://www.tripo3d.ai/product-doc/studio/support/contact-us",
            )
          }
        >
          <T>Tripo support</T> <ExternalLinkIcon aria-hidden className="size-3" />
        </InlineButton>
      </div>
    </details>
  );
}

export function SignInGuide({ provider }: { readonly provider: GameProvider }) {
  const details = gameOAuth[provider.id];
  return (
    <div className="grid gap-2">
      <div className="grid gap-1.5 rounded-lg bg-muted/60 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        <p className="break-words font-medium text-foreground">
          <T>Sign-in starts at</T> <bdi>{new URL(details.page).hostname}</bdi>
        </p>
        {provider.id === "fal" ? (
          <p>
            <T>
              Build uses an app ID hosted at www.glitchless.gg. The provider may still show a review
              warning. Only continue if you started this request and agree to the permissions.
            </T>
          </p>
        ) : provider.id === "tripo" ? (
          <p>
            <T>
              Tripo registers Build for this connection. Review access to your 3D assets and
              generation tasks before continuing.
            </T>
          </p>
        ) : provider.id === "meshy" ? (
          <p>
            <T>
              Meshy registers Build for this connection and may show a review warning. Only continue
              if you started this request and agree to the permissions.
            </T>
          </p>
        ) : provider.id === "uthana" ? (
          <p>
            <T>
              Build requests permission to read and change your Uthana characters and motions.
              Generating motion and auto-rigging can use credits.
            </T>
          </p>
        ) : provider.id === "suno" ? (
          <p>
            <T>
              Suno can grant access to your library and allow tools to spend credits. Check the
              requested permissions first.
            </T>
          </p>
        ) : provider.id === "elevenlabs" ? (
          <p>
            <T>
              Build requests all ElevenLabs tool permissions, including Flows for sound effects and
              write access to agents, ads and webhooks. Generating media can use credits.
            </T>
          </p>
        ) : (
          <p>
            <T>
              Check the workspace and permissions before connecting. Build does not request
              permission to delete games.
            </T>
          </p>
        )}
      </div>
      {provider.id === "glitchless" ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          <T>
            Connect a Free workspace you own to unlock 5 games sharing 5,000 play sessions a month.
            You keep those slots if you disconnect. Usage sharing is optional.
          </T>
        </p>
      ) : null}
      {provider.id === "tripo" ? <TripoHelp /> : null}
    </div>
  );
}
