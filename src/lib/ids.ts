import { randomUUID, createHash } from "node:crypto";

export function newId(): string {
  return randomUUID();
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const SHORTCODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** Instagram's epoch: a media id carries its creation time, in ms since this instant, above the low 23 bits. */
const INSTAGRAM_EPOCH_MS = 1_314_220_021_721;

/** When a post or reel was published, read from its link (/p/{code}/ or /reel/{code}/), without opening it. Null when the link is not a real one. */
export function postedAtFromUrl(url: string, now: Date = new Date()): Date | null {
  const code = url.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{10,12})(?:[/?#]|$)/)?.[1];
  if (!code) return null;
  let id = 0n;
  for (const ch of code) id = id * 64n + BigInt(SHORTCODE_ALPHABET.indexOf(ch));
  const at = new Date(Number(id >> 23n) + INSTAGRAM_EPOCH_MS);
  return at.getTime() > INSTAGRAM_EPOCH_MS && at.getTime() <= now.getTime() + 86_400_000 ? at : null;
}
