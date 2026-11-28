import { z } from "zod";

const boolFromString = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const operatingHours = z
  .string()
  .regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/, "OPERATING_HOURS must look like 09:00-20:00");

const envSchema = z.object({
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  OPENROUTER_MODEL: z.string().min(1).default("deepseek/deepseek-v4-pro-0813"),
  OPENROUTER_MODEL_FAST: z.string().min(1).default("deepseek/deepseek-v4.1-flash"),
  /** Sees photos, watches videos and listens to voice notes people send in the DMs. Must accept image, audio and video. */
  OPENROUTER_MODEL_MEDIA: z.string().min(1).default("google/gemini-3.8-flash"),
  /** Largest attachment downloaded for the AI to look at, in MB. Bigger ones are described as not opened. */
  MEDIA_MAX_MB: z.coerce.number().positive().max(100).default(25),
  /** macOS notifications to the owner when a conversation waits for him (and when the AI took one back). */
  MAC_NOTIFICATIONS: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  /** ffmpeg turns voice notes into mp3 and trims long videos. Found in the usual places when unset. */
  FFMPEG_PATH: z.string().min(1).optional(),
  OPENROUTER_MONTHLY_BUDGET_USD: z.coerce.number().positive().default(20),
  /** Reais per dollar for the panel's costs. Unset: the day's quote is fetched and kept for 12 hours. */
  USD_BRL_RATE: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().positive().max(50).optional()),

  CHROME_CDP_URL: z.string().url().default("http://127.0.0.1:9222"),
  CHROME_PROFILE_DIR: z.string().default("./.chrome-profile"),
  BROWSER_SEND_ENABLED: boolFromString.default(false),
  /** Comments on the account's own posts get real replies (private and public). Off: the replies are written and recorded, not sent. */
  COMMENT_REPLIES_ENABLED: boolFromString.default(false),
  /** Cold prospecting (searches, profile reading and first DMs to strangers). Off: the browser only welcomes new followers. */
  COLD_OUTREACH_ENABLED: boolFromString.default(true),
  /** Comments on the audience's posts are really published. Off: written, typed and cleared, recorded for review. */
  POST_COMMENTS_ENABLED: boolFromString.default(false),
  /** Follow the person right before the first DM (real sends only; never in dry-run). */
  FOLLOW_BEFORE_DM: boolFromString.default(true),
  /** People answer in bursts of short messages; wait this long after the last one before replying once to all of them. */
  INBOUND_SETTLE_SECONDS: z.coerce.number().int().min(0).max(600).default(45),
  /** A reply to a person waits a human while before going out: a random gap in this range, plus typing time by length. */
  REPLY_DELAY_MIN_SECONDS: z.coerce.number().int().min(0).max(3600).default(90),
  REPLY_DELAY_MAX_SECONDS: z.coerce.number().int().min(0).max(3600).default(420),
  /** Minimum gap between two browser jobs (search, profile read, DM). Instagram goes quiet on a session that never rests. */
  BROWSER_PACING_SECONDS: z.coerce.number().int().min(0).max(3600).default(45),
  /** Keyword searches per day, rotating through the configured hashtags and keywords. */
  DISCOVERY_QUERIES_PER_DAY: z.coerce.number().int().min(0).max(50).default(4),
  /** No new searches while this many qualified leads are still waiting for their first DM. */
  DISCOVERY_BACKLOG_TARGET: z.coerce.number().int().min(1).max(1000).default(40),
  /** A post in a search with at least this many comments is "viral": its commenters become candidates too. */
  VIRAL_MIN_COMMENTS: z.coerce.number().int().min(0).max(100000).default(30),
  /** How many of the most commented posts of a search have their commenters read (0 turns it off). */
  VIRAL_POSTS_PER_QUERY: z.coerce.number().int().min(0).max(20).default(3),
  /** Commenters taken from each viral post. */
  COMMENTERS_PER_VIRAL_POST: z.coerce.number().int().min(1).max(100).default(8),
  /** Searches per day on the product's own subject (config icp.warmQueries): the people who comment on those posts already know what the product is. */
  WARM_QUERIES_PER_DAY: z.coerce.number().int().min(0).max(50).default(2),
  /** No new subject searches while this many warm leads are still waiting for their first DM. */
  WARM_BACKLOG_TARGET: z.coerce.number().int().min(1).max(1000).default(30),
  /** On a subject search, a post with at least this many comments lends its commenters. */
  WARM_MIN_COMMENTS: z.coerce.number().int().min(0).max(100000).default(5),
  /** How many of the most commented posts of a subject search have their commenters read. */
  WARM_POSTS_PER_QUERY: z.coerce.number().int().min(1).max(20).default(3),
  /** Commenters read from each of those posts. */
  WARM_COMMENTERS_PER_POST: z.coerce.number().int().min(1).max(100).default(10),
  /** Comments liked per post at discovery (the first touch). Each like is an action Instagram counts, so it stays a handful. */
  WARM_LIKES_PER_POST: z.coerce.number().int().min(0).max(50).default(5),
  /** Profiles read and scored per day: each one is a dozen page loads. */
  ENRICH_PER_DAY: z.coerce.number().int().min(1).max(1000).default(40),

  INSTAGRAM_APP_SECRET: z.string().optional(),
  INSTAGRAM_PAGE_ACCESS_TOKEN: z.string().optional(),
  INSTAGRAM_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  INSTAGRAM_BUSINESS_ACCOUNT_ID: z.string().optional(),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v26.0"),
  /** graph.instagram.com for tokens from "Instagram Login"; graph.facebook.com for Page tokens from Facebook Login. */
  META_GRAPH_BASE: z.string().url().default("https://graph.instagram.com"),

  /** Cloudflare inbox Worker (relay/): stable public webhook URL; the worker pulls events from it. */
  RELAY_URL: z.string().url().optional(),
  RELAY_TOKEN: z.string().optional(),

  DATABASE_URL: z.string().default("./data/prospector.db"),
  BACKUP_DIR: z.string().default("./backups"),

  MAX_DMS_PER_DAY: z.coerce.number().int().min(1).max(200).default(15),
  MIN_SECONDS_BETWEEN_DMS: z.coerce.number().int().min(10).default(90),
  MAX_SECONDS_BETWEEN_DMS: z.coerce.number().int().min(10).default(240),
  OPERATING_HOURS: operatingHours.default("09:00-20:00"),
  OPERATING_TIMEZONE: z.string().default("America/Sao_Paulo"),
  WARMUP_START_PER_DAY: z.coerce.number().int().min(1).default(5),
  WARMUP_STEP_PER_WEEK: z.coerce.number().int().min(0).default(5),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

/** Validated process environment. Fails loudly on the first read if a value is malformed. */
export function env(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  if (parsed.data.MIN_SECONDS_BETWEEN_DMS > parsed.data.MAX_SECONDS_BETWEEN_DMS) {
    throw new Error("Invalid environment: MIN_SECONDS_BETWEEN_DMS is greater than MAX_SECONDS_BETWEEN_DMS");
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: forget the cached environment so the next read re-parses process.env. */
export function resetEnvCache(): void {
  cached = null;
}

export function instagramApiConfigured(e: Env = env()): boolean {
  return Boolean(
    e.INSTAGRAM_APP_SECRET &&
      e.INSTAGRAM_PAGE_ACCESS_TOKEN &&
      e.INSTAGRAM_WEBHOOK_VERIFY_TOKEN &&
      e.INSTAGRAM_BUSINESS_ACCOUNT_ID,
  );
}

export function aiConfigured(e: Env = env()): boolean {
  return Boolean(e.OPENROUTER_API_KEY);
}
