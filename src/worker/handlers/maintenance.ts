import { backupDatabase } from "@/db/backup";
import { resolveDatabasePath } from "@/db/client";
import { audit } from "@/db/queries/events";
import { listExperiments, reviewAndAdjust } from "@/features/experiments/queries";
import { refreshTutorials } from "@/features/conversations/tutorials";
import { logger } from "@/lib/logger";
import { done, type JobHandler } from "./types";

const log = logger("maintenance");

export const dailyBackup: JobHandler = async (_job, ctx) => {
  if (resolveDatabasePath(ctx.env.DATABASE_URL) === ":memory:") return done("skipped: in-memory database");
  const target = await backupDatabase({ databaseUrl: ctx.env.DATABASE_URL, backupDir: ctx.env.BACKUP_DIR, now: ctx.now() });
  audit(ctx.db, "worker", "backup_written", target);
  return done(target);
};

export const reviewExperiments: JobHandler = async (_job, ctx) => {
  const notes: string[] = [];
  for (const experiment of listExperiments(ctx.db).filter((e) => e.status === "running")) {
    notes.push(`${experiment.name}: ${reviewAndAdjust(ctx.db, experiment)}`);
  }
  return done(notes.join(" | ") || "no running experiments");
};

/** Once a day, the tutorials page is read again, so a new tutorial or a changed answer reaches the AI the same day. */
export const refreshTutorialsJob: JobHandler = async (_job, ctx) => {
  const cfg = ctx.config.tutorials;
  if (!cfg) return done("no tutorials page configured");
  try {
    const result = await refreshTutorials(cfg.url, cfg.cacheFile);
    audit(ctx.db, "worker", "tutorials_refreshed", cfg.url, result);
    return done(`${result.tutorials} tutorials, ${result.faqs} common questions cached`);
  } catch (error: unknown) {
    // The previous cache stays: yesterday's tutorials are better than none.
    log.warn("tutorials not refreshed", { error: error instanceof Error ? error.message : String(error) });
    return done("tutorials page not read; previous cache kept");
  }
};
