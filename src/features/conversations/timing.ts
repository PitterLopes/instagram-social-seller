/**
 * The follow-up must leave through the API, so it has to fit inside Meta's 24 h window that opens with the person's
 * last message. Whatever the model suggests, the follow-up is due no later than this many hours after that message.
 */
export const FOLLOW_UP_BEFORE_WINDOW_HOURS = 22;

/** After the follow-up, this is how long the person has before silence is read as "the app did not make sense". */
export const CLOSE_AFTER_FOLLOW_UP_HOURS = 24;

/** Seconds per character a person takes to type a DM on a phone, reading what she is answering included. */
const TYPING_SECONDS_PER_CHAR = 0.12;

/**
 * How long a reply waits before going out, so it reads as a person answering and not as a bot firing back in
 * seconds: a random gap between the configured bounds, plus the time it would take to type the text (capped at
 * 2 minutes). Zero bounds mean no wait, for tests.
 */
export function humanReplyDelaySeconds(text: string, minSeconds: number, maxSeconds: number, random: () => number = Math.random): number {
  const lo = Math.max(0, Math.min(minSeconds, maxSeconds));
  const hi = Math.max(lo, maxSeconds);
  if (hi === 0) return 0;
  const gap = lo + Math.floor(random() * (hi - lo + 1));
  const typing = Math.min(120, Math.round(text.length * TYPING_SECONDS_PER_CHAR));
  return gap + typing;
}

export function followUpInstant(now: Date, lastInboundIso: string | null, hours: number): Date {
  const suggested = new Date(now.getTime() + Math.max(hours, 1) * 3600 * 1000);
  if (!lastInboundIso) return suggested;
  const deadline = new Date(new Date(lastInboundIso).getTime() + FOLLOW_UP_BEFORE_WINDOW_HOURS * 3600 * 1000);
  return suggested < deadline ? suggested : deadline;
}
