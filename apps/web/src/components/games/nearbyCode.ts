import { PAIRING_CODE_ALPHABET, PAIRING_CODE_LENGTH } from "@t3tools/contracts";

const PLACE_LENGTH = 4;

/** Four letters for an address on the local network, or null for any other kind of address. */
function placeOf(url: string): string | null {
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  const bytes = /^\d+\.\d+\.(\d+)\.(\d+)$/.exec(host);
  if (bytes === null) return null;
  let rest = Number(bytes[1]) * 256 + Number(bytes[2]);
  let place = "";
  for (let index = 0; index < PLACE_LENGTH; index++) {
    place = PAIRING_CODE_ALPHABET[rest % PAIRING_CODE_ALPHABET.length] + place;
    rest = Math.floor(rest / PAIRING_CODE_ALPHABET.length);
  }
  return place;
}

/**
 * The code a computer shows for its own row in another computer's nearby list. Any device on the
 * network can claim a name in that list, so the code ends with where the real computer is, and
 * `readNearbyCode` never lets it out to a different address.
 */
export function nearbyCode(code: string, url: string | undefined): string {
  return code + ((url && placeOf(url)) ?? "");
}

export type NearbyCode =
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "incomplete" | "elsewhere" };

/** Reads a code typed for the nearby computer at `url`. */
export function readNearbyCode(typed: string, url: string): NearbyCode {
  const text = typed.replace(/[\s-]/g, "").toUpperCase();
  if (
    text.length !== PAIRING_CODE_LENGTH + PLACE_LENGTH ||
    [...text].some((letter) => !PAIRING_CODE_ALPHABET.includes(letter))
  )
    return { kind: "incomplete" };
  return text.slice(PAIRING_CODE_LENGTH) === placeOf(url)
    ? { kind: "code", code: text.slice(0, PAIRING_CODE_LENGTH) }
    : { kind: "elsewhere" };
}
