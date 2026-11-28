import { execFile } from "node:child_process";
import { logger } from "./logger";

const log = logger("notify");

/**
 * A macOS notification on the owner's screen (the Mac the system runs on is the one he works at). Silent anywhere else,
 * and never throws: a notification that does not show is not worth stopping a job for.
 */
export function notifyOwner(title: string, body: string, enabled: boolean): void {
  if (!enabled || process.platform !== "darwin") return;
  const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').slice(0, 220)}"`;
  execFile("osascript", ["-e", `display notification ${quote(body)} with title ${quote(title)} sound name "Glass"`], (error) => {
    if (error) log.warn("notification not shown", { error: error.message });
  });
}
