import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const businessSchema = z.object({
  owner: z.object({
    name: z.string().min(1),
    role: z.string().min(1),
    /**
     * Who the AI is when it writes as the owner: how the owner talks, in his own words, with real lines he wrote. Read in every
     * conversation and comment prompt, after the facts. Optional: without it, the AI writes as a plain, direct colleague.
     */
    persona: z
      .object({
        about: z.string().min(1),
        traits: z.array(z.string().min(1)).default([]),
        avoid: z.array(z.string().min(1)).default([]),
        examples: z.array(z.string().min(1)).default([]),
      })
      .optional(),
  }),
  company: z.object({
    name: z.string().min(1),
    website: z.string().url(),
    instagramHandle: z.string().min(2),
  }),
  links: z.object({
    appStore: z.string().url().nullable(),
    whatsapp: z.string().url().nullable(),
    affiliateGroup: z.string().url().nullable(),
    /** Landing page per niche ("escritório de contabilidade" → url): sent instead of the general link when the person is clearly from that niche. */
    byNiche: z.record(z.string(), z.string().url()).default({}),
    /**
     * App Store campaign links: `pt` (the provider token from App Store Connect) and one `ct` per channel, so App Analytics
     * shows downloads and subscriptions by where the link went out (the AI's conversations, the price DM of the comments,
     * the referrals). Null: the plain store link.
     */
    campaign: z
      .object({
        providerToken: z.string().min(3),
        conversation: z.string().min(2).max(40).default("ig-dm-ia"),
        comment: z.string().min(2).max(40).default("ig-comentario"),
        referral: z.string().min(2).max(40).default("ig-indicacao"),
      })
      .nullable()
      .default(null),
  }),
  offer: z.object({
    oneLinePitch: z.string().min(10),
    howItWorks: z.array(z.string().min(1)).min(1),
    revenueModel: z.string().min(1),
    /** Honest first-person context for the first DM: who is writing, why, and what a reply (even a "no") does for them. */
    founderStory: z.string().min(20),
    /** What the person gets without paying, said in the words the reply should use ("o primeiro roteiro é grátis, sem cartão"). */
    trialNote: z.string().default("o teste é grátis"),
    /** What the opening praises: one real post in detail ("post") or the person's body of work as a whole ("profile"). */
    complimentFocus: z.enum(["post", "profile"]).default("post"),
    /** How the product sits next to agencies and freelancers; used when a lead says someone else makes their videos. */
    positioning: z.array(z.string().min(1)).default([]),
    marketJargon: z.record(z.string(), z.string()),
  }),
  claims: z.object({
    verified: z.array(z.string().min(1)).min(1),
    unverified: z.array(z.string()),
    forbiddenTopics: z.array(z.string()),
  }),
  icp: z.object({
    segments: z.array(z.string().min(1)).min(1),
    keywords: z.array(z.string().min(1)).min(1),
    hashtags: z.array(z.string().min(1)),
    geography: z.string().min(1),
    language: z.string().min(2),
    /** Searches on the product's own subject ("#teleprompter", "app de teleprompter"). The people who comment on those posts already know what the product is, so they qualify without matching a profile: only a competitor, a foreign-language or oversized profile is out. */
    warmQueries: z.array(z.string().min(2)).default([]),
    /** Languages a lead may publish in; the first is the business's own. "es" is any Spanish ("es-CL" is the same, kept for Chile). A profile that reads as another language is not a lead. */
    languages: z.array(z.enum(["pt-BR", "en", "es", "es-CL"])).default(["pt-BR"]),
    /** Places that put a profile in the business's market, as they appear in a location, a bio or a caption ("Santiago", "Viña del Mar", "+56", "🇨🇱"). Empty: the built-in list of Brazilian cities and states. */
    locationTerms: z.array(z.string().min(2)).default([]),
    /** When true, a profile qualifies only if one of the `locationTerms` shows in it: the market is a country, not a language. */
    requireLocation: z.boolean().default(false),
    /** What a competitor sells, in words that appear in a bio ("teleprompter", "crm para whatsapp"). A profile filed as a product, or selling a tool, about these is never a lead. */
    competitorTerms: z.array(z.string().min(2)).default([]),
    /** Words that put a profile outside the audience when they appear in the name, the bio or the category ("clínica", "imobiliária", "celular"). */
    excludeTerms: z.array(z.string().min(2)).default([]),
    /** When true, a profile only qualifies if at least one ICP keyword appears in it: the audience is defined by trade, not by behaviour. */
    requireKeyword: z.boolean().default(false),
    /** When false, discovery searches only the hashtags, not the keywords: a keyword without a city ("curso de oratoria") brings the whole Spanish-speaking world. */
    searchKeywords: z.boolean().default(true),
    /** When true, a profile qualifies only if a reel shows among the latest posts read: the audience already records video. */
    requireReel: z.boolean().default(false),
    /** When set, a profile qualifies only if its newest post is at most this many days old: the audience publishes now, not once. */
    maxDaysSinceLastPost: z.number().int().positive().nullable().default(null),
    followerRange: z.object({ min: z.number().int().min(0), max: z.number().int().min(1) }),
    exclude: z.array(z.string()),
  }),
  affiliates: z.object({ enabled: z.boolean(), topics: z.array(z.string()) }),
  /**
   * Replies to comments on the account's own posts and ads. Another tool may already answer some words (a "comment
   * ROTEIRO" automation): those comments are left to it, since Instagram allows one private reply per comment.
   */
  /**
   * DMs from people the system did not write to first (they answered another automation's message, or wrote on their
   * own). With adoptInbound, the AI takes the conversation over with its history, unless the owner is the one talking.
   */
  conversations: z
    .object({
      adoptInbound: z.boolean().default(false),
      /** The beginnings of the messages other automations send from the account: those are not the owner talking. */
      automationTexts: z.array(z.string().min(5)).default([]),
      /** The owner wrote by hand in the thread within these hours: the conversation is his, the AI stays out. */
      ownerActiveHours: z.number().int().min(1).max(168).default(48),
      /**
       * When the owner took a conversation by hand and the person wrote back, the AI answers if the owner has not within
       * these hours (and Meta's 24 h window is still open). Null: the conversation waits for the owner however long it takes.
       */
      ownerReplyHours: z.number().min(0.5).max(22).nullable().default(null),
      /** Names the AI never writes, even when the lead does: the competitors. */
      competitorNames: z.array(z.string().min(2)).default([]),
      /**
       * Someone who will not use the product (not interested, wrong phone) is asked, once, if they know someone who would.
       * The conversation stays open for the answer; a second "no" closes it.
       */
      askReferral: z.boolean().default(false),
      /**
       * The AI answers everything itself: a request for WhatsApp or "a person", a question the knowledge base does not
       * cover, a technical problem. It says honestly what it does not know and points to the support e-mail, and the
       * conversation stays with it. Only a complaint, a legal matter or a sensitive subject (intent needs_human) still
       * goes to the owner. Off (the default): those cases get a holding reply and pass to the owner.
       */
      alwaysAnswer: z.boolean().optional(),
    })
    .optional(),
  /** The knowledge base the AI reads before every reply (the site, the support FAQ, the owner's answers), as Markdown. Path from the project root. */
  knowledgeFile: z.string().optional(),
  /**
   * The help page with one link per tutorial (scriptroom.online/tutorials#2.4). It is read once a day into `cacheFile`; when
   * someone asks how to do something, the tutorials that match their words go in front of the AI with their exact links.
   */
  tutorials: z
    .object({
      url: z.string().url(),
      cacheFile: z.string().min(1).default("data/tutorials.json"),
      lang: z.string().min(2).default("pt"),
    })
    .optional(),
  /**
   * Comments on recent posts of the audience (from the hashtag searches), written for that post: the profile is what
   * brings people back, so the comment never sells, never links and never names the product.
   */
  postComments: z
    .object({
      enabled: z.boolean().default(false),
      /** Where to look for posts; empty: icp.hashtags. The audience's profession and life subjects (faith, family, money, ideas), interleaved by group, never the product's (those are competitors and shops). */
      hashtags: z.array(z.string().min(2)).default([]),
      perDay: z.number().int().min(1).max(20).default(5),
      /** Searches a day to find the posts; each search reads a dozen posts, which Instagram counts. */
      queriesPerDay: z.number().int().min(1).max(5).default(1),
      /** A comment on a post older than a few days is read by almost nobody (measured in December 2026: 80% of the AI's comments went on posts over a week old, and almost none got a like). */
      maxPostAgeDays: z.number().int().min(1).max(60).default(3),
      /** A post with a conversation, not a giant one where the comment drowns. */
      minComments: z.number().int().min(0).default(2),
      maxComments: z.number().int().min(1).default(300),
      /** The same author gets at most one comment in this many days. */
      authorCooldownDays: z.number().int().min(1).default(30),
      /** Minutes between two comments, at least. */
      minGapMinutes: z.number().int().min(10).default(40),
      /**
       * The owner's own comments on other people's posts, as he writes them by hand. The AI comments in this voice (short,
       * a reaction or something about himself), not in the DM persona's: seen in December 2026, the persona's "Rapaz" and
       * "de verdade" opened half of the AI's comments, and the owner's short personal ones were the ones people liked.
       */
      examples: z.array(z.string().min(3)).optional(),
      /** Words and openings a comment never uses: the tics that make a string of comments read as written by a machine. */
      avoid: z.array(z.string().min(2)).optional(),
      /**
       * Viral videos: fresh reels with a big conversation under them. The comment there is written to start a thread of
       * replies (an opinion, a question people want to answer, a recorder's point of view), so curious readers open the
       * profile. Never selling. These count inside perDay.
       */
      viral: z
        .object({
          enabled: z.boolean().default(false),
          perDay: z.number().int().min(1).max(10).default(3),
          minComments: z.number().int().min(10).default(80),
          maxPostAgeDays: z.number().int().min(1).max(60).default(3),
          /** Extra hashtags for big creators of the audience's subjects; searched together with `hashtags`. */
          hashtags: z.array(z.string().min(2)).default([]),
        })
        .optional(),
      /**
       * Humor and memes, where everyone passes: searched once a day, at most `perDay` comments, short and witty, never
       * selling. Off when absent.
       */
      light: z
        .object({
          hashtags: z.array(z.string().min(2)).default([]),
          perDay: z.number().int().min(1).max(5).default(2),
        })
        .optional(),
    })
    .optional(),
  /** A welcome DM, by the browser, to whoever starts following the account. */
  followers: z
    .object({
      enabled: z.boolean().default(false),
      /** The welcome text. Placeholders: {nome}, {dono}. */
      dm: z.string().min(20),
    })
    .optional(),
  comments: z
    .object({
      enabled: z.boolean().default(false),
      /** Comments with any of these words belong to another automation and are never touched. */
      handledElsewhere: z.array(z.string().min(2)).default([]),
      /** The private reply to someone asking the price. Placeholders: {nome}, {link}. */
      dmPrice: z.string().min(20),
      /** The private reply to someone asking for the app without the keyword ("eu preciso", "quero"). */
      dmInterest: z.string().min(20),
      /** Short public replies under a comment that got a DM, picked in turn ("Te chamei no direct 😉"). */
      publicAcks: z.array(z.string().min(2)).min(1),
      /** Instagram accepts a private reply only within 7 days of the comment. */
      maxAgeDays: z.number().int().min(1).max(7).default(7),
      /**
       * Everyone who comments hears back: a short public reply written for what they said, and `dmOpening` as the private
       * reply (praise, a question, anything else). An objection still gets the public answer only; a friend tagged, abuse
       * and the words another automation answers get nothing. Off: only price and interest get a DM.
       */
      replyAll: z.boolean().optional(),
      /** The private reply to everyone else who comments, when replyAll is on. Placeholders: {nome}, {dono}, {link}. */
      dmOpening: z.string().min(20).optional(),
      /**
       * Words a post asks people to comment to get the link ("comenta ROTEIRO"): they get `dmInterest` with no model in
       * between. Only for words no other automation answers (keep them out of handledElsewhere).
       */
      linkKeywords: z.array(z.string().min(2)).optional(),
    })
    .optional(),
});

export type BusinessConfig = z.infer<typeof businessSchema>;

const CONFIG_PATH = path.resolve(process.cwd(), "config/business.json");

let cached: BusinessConfig | null = null;

/** The only place real business data lives. Everything else reads from here. */
export function business(): BusinessConfig {
  if (cached) return cached;
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(
      `config/business.json not found. Copy config/business.example.json and fill it in.`,
    );
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as unknown;
  const parsed = businessSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid config/business.json: ${issues}`);
  }
  if (containsPlaceholder(JSON.stringify(raw))) {
    throw new Error("config/business.json still contains {{PLACEHOLDERS}}");
  }
  cached = parsed.data;
  return cached;
}

export function containsPlaceholder(text: string): boolean {
  return /\{\{[^}]+\}\}/.test(text);
}

export function parseBusiness(raw: unknown): BusinessConfig {
  return businessSchema.parse(raw);
}

export function resetBusinessCache(): void {
  cached = null;
}

export type LinkChannel = "conversation" | "comment" | "referral";
/** The store link for one channel, with its App Store campaign token when one is configured. */
export function storeLinkFor(config: Pick<BusinessConfig, "links" | "company">, channel: LinkChannel): string {
  const base = config.links.appStore;
  const campaign = config.links.campaign;
  if (!base) return config.company.website;
  if (!campaign) return base;
  const url = new URL(base);
  url.searchParams.set("pt", campaign.providerToken);
  url.searchParams.set("ct", campaign[channel]);
  url.searchParams.set("mt", "8");
  return url.toString();
}
