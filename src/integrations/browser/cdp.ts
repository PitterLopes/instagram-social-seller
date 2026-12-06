import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import type { CommentOutcome, CommentersOptions, FailureArtifacts, InstagramBrowser, PostCandidate, PostForComment, ProfileCandidate, PublicProfile, RecentPost, ReplyTarget, SendOptions, SendOutcome, TopComment } from "./types";
import { BrowserUnavailableError, InstagramRestrictionError } from "./types";
import { typingPlan } from "@/features/campaigns/limits";
import { logger } from "@/lib/logger";
import { normalizeUsername } from "@/features/leads/dedupe";

const log = logger("browser");
const INSTAGRAM_HOST = /(^|\.)instagram\.com$/;
const MAX_POSTS_TO_READ = 3;
/** Reading a profile is four page loads at most; anything longer is a stuck page, not a slow one. */
const JOB_DEADLINE_MS = 150_000;
const RESTRICTION_TEXT = /(try again later|tente novamente mais tarde|we restrict certain activity|restringimos certas atividades|suspicious|suspeita|confirm it's you|confirme que é você|challenge)/i;
const LOGIN_TEXT = /(log in|entrar|phone number, username, or email|telefone, nome de usuário ou email)/i;

/** Probe the CDP endpoint without Playwright. Cheap, and testable against a tiny fake HTTP server. */
export async function probeCdp(cdpUrl: string, timeoutMs = 3000): Promise<{ ok: true; browser: string } | { ok: false; error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = new URL("/json/version", cdpUrl);
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) {
      return { ok: false, error: `CHROME_CDP_URL must point to 127.0.0.1, not ${url.hostname}` };
    }
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return { ok: false, error: `CDP endpoint answered ${res.status}` };
    const data = (await res.json()) as { Browser?: string };
    return { ok: true, browser: data.Browser ?? "unknown" };
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Chrome 156 (seen 2026-10-22 → 2026-11-03): with no tab open in the window, it refuses the browser-context calls
 * Playwright makes while attaching ("Browser context management is not supported"), and both instances stopped
 * sending. A blank tab opened through the DevTools HTTP endpoint gives Chrome a page target; the attach then works.
 */
export function isNoPageTargetError(error: unknown): boolean {
  return error instanceof Error && /Browser context management is not supported/i.test(error.message);
}

export async function openBlankTab(cdpUrl: string, timeoutMs = 3000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = new URL("/json/new?about:blank", cdpUrl);
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) return false;
    const res = await fetch(url, { method: "PUT", signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export type RealBrowserOptions = { cdpUrl: string; artifactsDir?: string };

/**
 * Drives Instagram inside the operator's own Chrome (already logged in) through the DevTools protocol.
 * Rules: reuse the logged-in context, own tab per job, never bringToFront, never leave instagram.com,
 * close the tab in `finally`, and never open a new Chrome when the endpoint is down.
 */
export class RealInstagramBrowser implements InstagramBrowser {
  readonly kind = "real" as const;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;

  constructor(private readonly options: RealBrowserOptions) {}

  async connect(): Promise<void> {
    if (this.browser?.isConnected()) return;
    const probe = await probeCdp(this.options.cdpUrl);
    if (!probe.ok) throw new BrowserUnavailableError(`browser_unavailable: ${probe.error}`);
    try {
      this.browser = await chromium.connectOverCDP(this.options.cdpUrl, { timeout: 10_000 });
    } catch (first: unknown) {
      let error = first;
      if (isNoPageTargetError(first) && (await openBlankTab(this.options.cdpUrl))) {
        log.warn("Chrome refused the attach with no tab open; opened a blank tab and retried");
        try {
          this.browser = await chromium.connectOverCDP(this.options.cdpUrl, { timeout: 10_000 });
          error = null;
        } catch (second: unknown) {
          error = second;
        }
      }
      if (error) throw new BrowserUnavailableError(`browser_unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!this.browser) throw new BrowserUnavailableError("browser_unavailable: could not attach to Chrome");
    const contexts = this.browser.contexts();
    const context = contexts[0];
    if (!context) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
      throw new BrowserUnavailableError("browser_unavailable: Chrome has no open context (open a window in the dedicated profile)");
    }
    this.context = context;
    log.info("connected to Chrome over CDP", { browser: probe.browser });
    await this.closeLeftoverTabs(context);
  }

  /**
   * A killed worker leaves its tabs open, possibly with a half-typed draft in a message box. The dedicated profile
   * is ours: every Instagram tab that is not the plain home page was opened by a job. Clear any draft, then close.
   */
  private async closeLeftoverTabs(context: BrowserContext): Promise<void> {
    for (const page of context.pages()) {
      const url = page.url();
      if (!/^https?:\/\/(www\.)?instagram\.com\/.+/.test(url) || /^https?:\/\/(www\.)?instagram\.com\/?$/.test(url)) continue;
      try {
        const boxes = page.getByRole("textbox");
        const count = await boxes.count();
        for (let i = 0; i < count; i += 1) {
          const box = boxes.nth(i);
          const text = (await box.innerText().catch(() => "")).trim();
          if (!text) continue;
          await box.click();
          await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
          await page.keyboard.press("Backspace");
          log.warn("cleared a draft left in a message box", { url, chars: text.length });
        }
      } catch {
        // nothing to clear, or the page is gone
      }
      await page.close().catch(() => undefined);
      log.info("closed a tab left by a previous run", { url });
    }
  }

  async close(): Promise<void> {
    // Disconnect only; closing would quit the operator's Chrome.
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
    this.context = null;
  }

  async isLoggedIn(): Promise<boolean> {
    return this.withPage("login-check", async (page) => {
      await this.goto(page, "https://www.instagram.com/");
      const body = await page.locator("body").innerText({ timeout: 10_000 }).catch(() => "");
      const hasLoginForm = (await page.locator('input[name="username"]').count()) > 0;
      return !hasLoginForm && !LOGIN_TEXT.test(body.slice(0, 400));
    });
  }

  async searchProfiles(query: string, limit: number, jobId: string): Promise<ProfileCandidate[]> {
    const posts = await this.searchPosts(query, limit, jobId);
    const seen = new Set<string>();
    const out: ProfileCandidate[] = [];
    for (const post of posts) {
      if (!post.author || seen.has(post.author)) continue;
      seen.add(post.author);
      out.push({ username: post.author, sourceDetail: query });
      if (out.length >= limit) break;
    }
    return out;
  }

  async searchPosts(query: string, limit: number, jobId: string): Promise<PostCandidate[]> {
    return this.withPage(jobId, async (page) => {
      const term = query.replace(/^#/, "");
      await this.goto(page, `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(term)}`);
      await page.waitForTimeout(1500);
      await this.assertNotRestricted(page);
      // The search page is a grid of posts about the term. The people who published them are the candidates:
      // by construction they already make content on the subject. The grid renders after the page itself, and on a
      // slow afternoon (2026-10-12) a fixed 4 s wait saw nothing: wait for the first post, then give the rest a moment.
      const grid = page.locator('a[href*="/p/"], a[href*="/reel/"]');
      await grid.first().waitFor({ state: "attached", timeout: 20_000 }).catch(() => undefined);
      if ((await grid.count()) === 0) {
        await page.mouse.wheel(0, 600);
        await grid.first().waitFor({ state: "attached", timeout: 10_000 }).catch(() => undefined);
      }
      await page.waitForTimeout(2500);
      await this.assertNotRestricted(page);
      const hrefs = await grid.evaluateAll((anchors) => anchors.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
      if (hrefs.length === 0) log.warn("search grid did not render", { query, url: page.url() });
      const codes: Array<{ url: string; kind: "post" | "reel" }> = [];
      const seenCodes = new Set<string>();
      for (const href of hrefs) {
        const match = /\/(p|reel)\/([A-Za-z0-9_-]+)\/?/.exec(href);
        if (!match || seenCodes.has(match[2]!)) continue;
        seenCodes.add(match[2]!);
        codes.push({ url: `https://www.instagram.com/${match[1]}/${match[2]}/`, kind: match[1] === "reel" ? "reel" : "post" });
      }
      const me = await this.loggedInUsername(page);
      const authors = new Set<string>();
      const out: PostCandidate[] = [];
      for (const code of codes.slice(0, Math.max(limit * 2, 12))) {
        const meta = await this.readPostMeta(page, code.url);
        if (!meta.author || meta.author === me) continue;
        out.push({ url: code.url, kind: code.kind, author: meta.author, likes: meta.likes, comments: meta.comments });
        authors.add(meta.author);
        if (authors.size >= limit) break;
      }
      return out;
    });
  }

  async commentersOf(postUrl: string, limit: number, jobId: string, options: CommentersOptions = {}): Promise<ProfileCandidate[]> {
    return this.withPage(jobId, async (page) => {
      await this.goto(page, postUrl);
      await page.waitForTimeout(2500);
      await this.assertNotRestricted(page);
      const me = await this.loggedInUsername(page);
      const description = (await page.locator('meta[property="og:description"]').getAttribute("content").catch(() => null)) ?? "";
      const author = parseOgAuthorAndDate(description).username?.toLowerCase() ?? null;
      // Comment authors are links whose text is the handle itself; a mention inside a comment reads "@handle" and the
      // caption author is excluded by name. The list loads in pages: "Carregar mais comentários" or a scroll.
      const nav = new Set(["", "reels", "direct", "explore", "accounts", "p", "stories", "legal", "popular", "reel"]);
      const seen = new Set<string>();
      const out: ProfileCandidate[] = [];
      let likes = 0;
      for (let round = 0; round < 8 && out.length < limit; round += 1) {
        if (round > 0) {
          const more = page.locator('button:has(svg[aria-label*="mais comentários" i]), button:has(svg[aria-label*="more comments" i])').first();
          if ((await more.count()) > 0) await more.click().catch(() => undefined);
          else await page.mouse.wheel(0, 1200);
          await page.waitForTimeout(1500 + Math.floor(Math.random() * 1500));
          await this.assertNotRestricted(page);
        }
        const links = await page.locator('a[href^="/"]').evaluateAll((anchors) => anchors.map((a) => ({ href: (a as HTMLAnchorElement).getAttribute("href") ?? "", text: (a.textContent ?? "").trim().toLowerCase() }))).catch(() => []);
        const before = out.length;
        for (const link of links) {
          const match = /^\/([a-z0-9._]{1,30})\/$/i.exec(link.href);
          if (!match) continue;
          const handle = match[1]!.toLowerCase();
          if (nav.has(handle) || handle === me || handle === author || seen.has(handle) || link.text !== handle) continue;
          seen.add(handle);
          // The first touch is a like on the person's own comment: the nearest block around her handle that holds a
          // heart is her comment (the post's heart lives outside the comment list). Best effort, never a failure.
          let likedComment = false;
          if (options.likeComments && likes < (options.likeLimit ?? Infinity)) {
            const heart = page.locator(`xpath=//a[@href="/${handle}/"]/ancestor::*[.//*[name()="svg" and (@aria-label="Curtir" or @aria-label="Like")]][1]//*[name()="svg" and (@aria-label="Curtir" or @aria-label="Like")]`).first();
            if ((await heart.count()) > 0) {
              likedComment = await heart.click({ timeout: 3000 }).then(() => true).catch(() => false);
              if (likedComment) likes += 1;
              await page.waitForTimeout(700 + Math.floor(Math.random() * 900));
            }
          }
          out.push({ username: handle, sourceDetail: `comentários de ${postUrl}`, likedComment });
          if (out.length >= limit) break;
        }
        if (round > 0 && out.length === before) break; // nothing new loaded: the thread is exhausted
      }
      if (out.length === 0) log.warn("no commenters read", { postUrl, url: page.url() });
      return out;
    });
  }

  async readProfile(username: string, jobId: string): Promise<PublicProfile> {
    const handle = normalizeUsername(username);
    return this.withPage(jobId, async (page) => {
      const response = await this.goto(page, `https://www.instagram.com/${handle}/`);
      await page.waitForTimeout(1500);
      await this.assertNotRestricted(page);
      if (response && response.status() === 404) return { username: handle, exists: false, isPrivate: false };
      const bodyText = await page.locator("body").innerText({ timeout: 10_000 }).catch(() => "");
      if (/página não está disponível|page isn't available|sorry, this page/i.test(bodyText.slice(0, 600))) {
        return { username: handle, exists: false, isPrivate: false };
      }
      const description = (await page.locator('meta[property="og:description"]').getAttribute("content").catch(() => null)) ?? "";
      const title = (await page.locator('meta[property="og:title"]').getAttribute("content").catch(() => null)) ?? "";
      const counts = parseOgCounts(description);
      const headerText = await page.locator("header").first().innerText({ timeout: 5000 }).catch(() => "");
      const isPrivate = /esta conta é privada|this account is private/i.test(bodyText);
      const external = await page.locator('header a[href^="http"]:not([href*="instagram.com"])').first().getAttribute("href").catch(() => null);
      const fullName = parseOgName(title) ?? null;
      const headerLines = headerText.split("\n").map((l) => l.trim()).filter(Boolean);
      const bio = extractBio(headerLines, handle, fullName);
      const postLinks = isPrivate ? [] : await this.collectPostLinks(page, handle);
      const recentPosts: RecentPost[] = [];
      for (const link of postLinks.slice(0, MAX_POSTS_TO_READ)) {
        const post = await this.readPost(page, link);
        if (post) recentPosts.push(post);
      }
      const lastPublicPostAt = recentPosts.map((p) => p.postedAt).filter((d): d is string => Boolean(d)).sort().reverse()[0] ?? null;
      const category = headerLines.find((l) => /^(dentista|advogad|cl[íi]nica|m[ée]dic|nutri|psic|personal|est[ée]tica|corretor|contador|consultor|servi[çc]o|sa[úu]de|educa|empres)/i.test(l) && l.length < 60) ?? null;
      return {
        username: handle,
        exists: true,
        isPrivate,
        fullName,
        bio,
        category,
        followers: counts.followers,
        following: counts.following,
        posts: counts.posts,
        isBusiness: Boolean(category),
        externalUrl: external,
        location: null,
        recentPostsSummary: recentPosts.map((p) => `[${p.kind}] ${p.caption}`).join("\n") || null,
        recentPosts,
        lastPublicPostAt,
      };
    });
  }

  /** The author of a post, from `og:description` (`… - username no Date`) or the first profile link in the post body. */
  private async readPostAuthor(page: Page, url: string): Promise<string | null> {
    return (await this.readPostMeta(page, url)).author;
  }

  /** Author and engagement of a post, from the og:description ("1.234 curtidas, 56 comentários - autor no …") with the page links as fallback for the author. */
  private async readPostMeta(page: Page, url: string): Promise<{ author: string | null; likes: number | null; comments: number | null }> {
    const engagement = { likes: null as number | null, comments: null as number | null };
    try {
      await this.goto(page, url);
      await page.waitForTimeout(1500 + Math.floor(Math.random() * 1500));
      await this.assertNotRestricted(page);
      const description = (await page.locator('meta[property="og:description"]').getAttribute("content").catch(() => null)) ?? "";
      Object.assign(engagement, parseOgEngagement(description));
      const fromOg = parseOgAuthorAndDate(description).username;
      if (fromOg) return { author: fromOg, ...engagement };
      const links = await page.locator('a[href^="/"][role="link"]').evaluateAll((anchors) => anchors.map((a) => ({ href: (a as HTMLAnchorElement).getAttribute("href") ?? "", text: (a.textContent ?? "").trim().toLowerCase() })));
      const nav = new Set(["", "reels", "direct", "explore", "accounts", "p", "stories", "legal", "popular"]);
      for (const link of links) {
        const match = /^\/([a-z0-9._]{1,30})\/$/i.exec(link.href);
        if (!match) continue;
        const handle = match[1]!.toLowerCase();
        if (nav.has(handle) || link.text !== handle) continue;
        return { author: handle, ...engagement };
      }
      return { author: null, ...engagement };
    } catch (error: unknown) {
      if (error instanceof InstagramRestrictionError) throw error;
      return { author: null, ...engagement };
    }
  }

  /** The operator's own handle, read from the "Perfil" link in the navigation; never a candidate. */
  private async loggedInUsername(page: Page): Promise<string | null> {
    const links = await page.locator('a[href^="/"][role="link"]').evaluateAll((anchors) => anchors.map((a) => ({ href: (a as HTMLAnchorElement).getAttribute("href") ?? "", text: (a.textContent ?? "").trim().toLowerCase() }))).catch(() => []);
    const profile = links.find((l) => /^(perfil|profile)$/.test(l.text) && /^\/[a-z0-9._]{1,30}\/$/i.test(l.href));
    return profile ? profile.href.replace(/\//g, "").toLowerCase() : null;
  }

  /** Post and reel permalinks in grid order (newest first), from the profile page. */
  private async collectPostLinks(page: Page, handle: string): Promise<Array<{ url: string; kind: "post" | "reel"; alt: string | null }>> {
    const items = await page
      .locator('main a[href*="/p/"], main a[href*="/reel/"]')
      .evaluateAll((anchors) => anchors.map((a) => ({ href: (a as HTMLAnchorElement).getAttribute("href") ?? "", alt: a.querySelector("img")?.getAttribute("alt") ?? null })));
    const seen = new Set<string>();
    const out: Array<{ url: string; kind: "post" | "reel"; alt: string | null }> = [];
    for (const item of items) {
      const match = /^(?:\/([a-z0-9._]{1,30}))?\/(p|reel)\/([A-Za-z0-9_-]+)\/?/i.exec(item.href);
      if (!match) continue;
      if (match[1] && match[1].toLowerCase() !== handle) continue; // collab or tagged post from another account
      const url = `https://www.instagram.com/${match[2]}/${match[3]}/`;
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ url, kind: match[2] === "reel" ? "reel" : "post", alt: usableAlt(item.alt) });
    }
    log.debug("post links collected", { handle, count: out.length });
    return out;
  }

  /** Opens one permalink and reads the caption and the date; a few seconds per post, like a person skimming. */
  private async readPost(page: Page, link: { url: string; kind: "post" | "reel"; alt?: string | null }): Promise<RecentPost | null> {
    try {
      await this.goto(page, link.url);
      await page.waitForTimeout(1500 + Math.floor(Math.random() * 1500));
      await this.assertNotRestricted(page);
      const description = (await page.locator('meta[property="og:description"]').getAttribute("content").catch(() => null)) ?? "";
      const title = (await page.locator('meta[property="og:title"]').getAttribute("content").catch(() => null)) ?? "";
      const datetime = await page.locator("time[datetime]").first().getAttribute("datetime").catch(() => null);
      const og = parseOgAuthorAndDate(description);
      let caption = extractCaption(description, title) ?? link.alt ?? null;
      if (!caption) {
        const bodyText = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
        caption = pickCaptionFromText(bodyText, og.username);
      }
      if (!caption) return null;
      const postedAt = datetime ? new Date(datetime).toISOString() : og.postedAt;
      return { url: link.url, caption: caption.slice(0, 400), postedAt, kind: link.kind };
    } catch (error: unknown) {
      if (error instanceof InstagramRestrictionError) throw error;
      return null;
    }
  }

  async sendDirectMessage(username: string, text: string, options: SendOptions): Promise<SendOutcome> {
    const handle = normalizeUsername(username);
    return this.withPage(options.jobId, async (page, artifacts) => {
      try {
        await this.goto(page, `https://www.instagram.com/${handle}/`);
        await page.waitForTimeout(1500);
        await this.assertNotRestricted(page);
        let followed = false;
        if (options.followFirst && !options.dryRun) {
          const follow = page.getByRole("button", { name: /^(follow|seguir)$/i }).first();
          if ((await follow.count()) > 0) {
            await follow.click();
            await page.waitForTimeout(2000 + Math.floor(Math.random() * 3000));
            await this.assertNotRestricted(page);
            followed = true;
            log.info("followed before messaging", { username: handle });
          }
        }
        const messageButton = page.getByRole("button", { name: /^(message|enviar mensagem|mensagem)$/i }).first();
        const messageLink = page.getByRole("link", { name: /^(message|enviar mensagem|mensagem)$/i }).first();
        if ((await messageButton.count()) > 0) await messageButton.click();
        else if ((await messageLink.count()) > 0) await messageLink.click();
        else {
          // Some profiles show no message button in the header (seen on 2026-10-12); it lives in the "Opções" menu.
          const options = page.getByRole("button", { name: /^(opções|options)$/i }).first();
          if ((await options.count()) === 0) return { status: "failed", error: "message button not found", artifacts: await this.captureFailure(page, artifacts) };
          await options.click();
          await page.waitForTimeout(1200);
          const inMenu = page.locator('[role="dialog"]').getByRole("button", { name: /^(enviar mensagem|send message|mensagem|message)$/i }).first();
          if ((await inMenu.count()) === 0) {
            await page.keyboard.press("Escape");
            return { status: "failed", error: "message option not found in the profile menu", artifacts: await this.captureFailure(page, artifacts) };
          }
          await inMenu.click();
        }
        // Seen on 2026-10-12: the web client opens the thread as an inline panel on the profile page (the URL does
        // not change), with an unnamed textbox. Older builds navigated to /direct/t/…; both end in a textbox.
        await page.waitForTimeout(2500);
        await this.assertNotRestricted(page);
        // Seen on 2026-10-12 with a business sender writing to a verified creator: a dialog offers a paid "priority"
        // message or a plain contact request. Always the plain request; the priority one is a partnership product.
        const contactRequest = page.locator('[role="dialog"]').getByRole("button", { name: /^(enviar solicitação de contato|send message request|send request)$/i }).first();
        if ((await contactRequest.count()) > 0) {
          log.info("choosing the plain message request over the priority message", { username: handle });
          await contactRequest.click();
          await page.waitForTimeout(2000);
        }
        const notNow = page.getByRole("button", { name: /^(not now|agora não)$/i }).first();
        if ((await notNow.count()) > 0) await notNow.click().catch(() => undefined);
        const named = page.getByRole("textbox", { name: /message|mensagem/i });
        const box = (await named.count()) > 0 ? named.first() : page.getByRole("textbox").last();
        await box.waitFor({ state: "visible", timeout: 15_000 });
        await box.click();
        const plan = typingPlan(text, options.random);
        await typeInto(page, box, text, plan, options.dryRun);
        await page.waitForTimeout(options.dryRun ? 300 : plan.pauseBeforeSendMs);
        const typed = (await box.innerText().catch(() => "")).trim();
        if (typed.replace(/\s+/g, " ") !== text.replace(/\s+/g, " ")) {
          await this.clearBox(page);
          return { status: "failed", error: "typed text does not match the planned message", artifacts: await this.captureFailure(page, artifacts) };
        }
        if (options.dryRun) {
          await this.clearBox(page);
          log.info("dry-run: message typed and cleared, not sent", { username: handle, chars: text.length });
          return { status: "dry_run", typedChars: text.length };
        }
        await page.keyboard.press("Enter");
        await page.waitForTimeout(2500);
        await this.assertNotRestricted(page);
        // Seen on 2026-11-23: the DM went out but the thread had not drawn it yet. Look again, then after a reload, before
        // calling it a failure (a failure is never resent, so a false one only hides a sent message).
        const needle = text.slice(0, 40).replace(/\s+/g, " ");
        const visible = async () => (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).replace(/\s+/g, " ").includes(needle);
        let confirmed = await visible();
        if (!confirmed) {
          await page.waitForTimeout(5000);
          confirmed = await visible();
        }
        if (!confirmed) {
          await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
          await page.waitForTimeout(5000);
          confirmed = await visible();
        }
        if (!confirmed) return { status: "failed", error: "message not visible in thread after sending", artifacts: await this.captureFailure(page, artifacts) };
        return { status: "sent", sentAt: new Date().toISOString(), followed };
      } catch (error: unknown) {
        if (error instanceof InstagramRestrictionError) throw error;
        return { status: "failed", error: error instanceof Error ? error.message : String(error), artifacts: await this.captureFailure(page, artifacts) };
      }
    });
  }

  async recentFollowers(handle: string, limit: number, jobId: string): Promise<Array<{ username: string; fullName: string | null }>> {
    const own = normalizeUsername(handle);
    return this.withPage(jobId, async (page) => {
      await this.goto(page, `https://www.instagram.com/${own}/`);
      await page.waitForTimeout(2500);
      await this.assertNotRestricted(page);
      // Seen on 2026-11-15: /<handle>/followers/ opened directly shows no list; the list is a dialog opened from the
      // "N seguidores" link in the header (whose href is "#"). Newest followers come first.
      const link = page.locator("header a").filter({ hasText: /seguidores|followers/i }).first();
      if ((await link.count()) === 0) throw new Error("followers link not found on the profile header");
      await link.click();
      const dialog = page.locator('[role="dialog"]').last();
      await dialog.waitFor({ state: "visible", timeout: 15_000 });
      await page.waitForTimeout(3000);
      const rows = await dialog.locator('a[href^="/"]').evaluateAll((anchors) =>
        anchors.map((a) => {
          const href = a.getAttribute("href") ?? "";
          let row: Element | null = a;
          for (let i = 0; i < 6 && row && !/(remover|remove)/i.test(row.textContent ?? ""); i += 1) row = row.parentElement;
          return { href, text: row?.textContent ?? "" };
        }),
      );
      await page.keyboard.press("Escape").catch(() => undefined);
      const seen = new Set<string>();
      const out: Array<{ username: string; fullName: string | null }> = [];
      for (const r of rows) {
        const m = /^\/([a-z0-9._]{1,30})\/$/i.exec(r.href);
        if (!m) continue;
        const username = m[1]!.toLowerCase();
        if (username === own || seen.has(username)) continue;
        seen.add(username);
        // The row reads "<username> · Seguir <Full Name> Remover"; the name is what sits between the two buttons.
        const name = r.text.split(/Seguir|Follow|Seguindo|Following/).pop()?.split(/Remover|Remove/)[0]?.trim() ?? "";
        out.push({ username, fullName: name && name.toLowerCase() !== username ? name.slice(0, 80) : null });
        if (out.length >= limit) break;
      }
      return out;
    });
  }

  async readPostForComment(url: string, kind: "post" | "reel", jobId: string, options?: { topComment?: boolean }): Promise<PostForComment | null> {
    return this.withPage(jobId, async (page) => {
      // The page loads the post's data (with the playable video) as JSON: listen while it opens, so the AI can watch it.
      const videos: string[] = [];
      const onResponse = async (response: { url(): string; headers(): Record<string, string>; text(): Promise<string> }) => {
        try {
          const type = response.headers()["content-type"] ?? "";
          if (!/json|javascript|text\/html/.test(type) && !/graphql|\/api\/v1\//.test(response.url())) return;
          videos.push(...extractVideoUrls(await response.text()));
        } catch {
          // a response that cannot be read is simply not used
        }
      };
      page.on("response", onResponse);
      try {
        const post = await this.readPost(page, { url, kind });
        if (!post) return null;
        const description = (await page.locator('meta[property="og:description"]').getAttribute("content").catch(() => null)) ?? "";
        const author = parseOgAuthorAndDate(description).username;
        const me = await this.loggedInUsername(page);
        // Our handle as a link inside the comments means we already wrote there.
        const handles = me ? await page.locator(`a[href="/${me}/"]`).count() : 0;
        const imageUrl = (await page.locator('meta[property="og:image"]').getAttribute("content").catch(() => null)) || null;
        videos.push(...extractVideoUrls(await page.content().catch(() => "")));
        const src = await page.locator("video").first().getAttribute("src", { timeout: 1500 }).catch(() => null);
        if (src && /^https?:/.test(src)) videos.push(src);
        const topComment = options?.topComment ? await this.topCommentOf(page, url, [author, me]).catch(() => null) : null;
        return { url, kind, author, caption: post.caption, postedAt: post.postedAt, alreadyCommented: handles > 1, imageUrl, videoUrl: videos[0] ?? null, topComment };
      } finally {
        page.off("response", onResponse);
      }
    });
  }

  /**
   * The most liked comment by someone else, read from the comments the page itself loads (the same request the post makes),
   * and only when its words are on the page: the reply has to find its "Reply" button.
   */
  private async topCommentOf(page: Page, url: string, exclude: Array<string | null>): Promise<TopComment | null> {
    const shortcode = /\/(?:p|reel|reels)\/([A-Za-z0-9_-]+)/.exec(url)?.[1];
    if (!shortcode) return null;
    const skip = exclude.filter(Boolean).map((u) => u!.toLowerCase());
    const comments = await page.evaluate(async (code: string) => {
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
      let id = 0n;
      for (const c of code) id = id * 64n + BigInt(alphabet.indexOf(c));
      const res = await fetch(`/api/v1/media/${id}/comments/?can_support_threading=true&permalink_enabled=false`, { headers: { "x-ig-app-id": "936619743392459", "x-requested-with": "XMLHttpRequest" }, credentials: "include" });
      if (!res.ok) return [];
      const json = (await res.json()) as { comments?: Array<{ text?: string; comment_like_count?: number; user?: { username?: string } }> };
      return (json.comments ?? []).map((c) => ({ username: c.user?.username ?? "", text: c.text ?? "", likes: c.comment_like_count ?? 0 }));
    }, shortcode);
    const body = (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).replace(/\s+/g, " ");
    const best = comments
      .filter((c) => c.username && !skip.includes(c.username.toLowerCase()) && c.text.replace(/\s+/g, " ").trim().length >= 3 && !/[@#]|https?:/.test(c.text))
      .sort((a, b) => b.likes - a.likes)[0];
    if (!best || best.likes < 1) return null;
    return body.includes(best.text.replace(/\s+/g, " ").trim().slice(0, 30)) ? { username: best.username.toLowerCase(), text: best.text.slice(0, 300), likes: best.likes } : null;
  }

  /** Clicks the "Reply" under the comment of `target`; false when that comment or its button is not on the page. */
  private async openReply(page: Page, target: ReplyTarget): Promise<boolean> {
    const marked = await page.evaluate(
      ({ snippet, username }: { snippet: string; username: string }) => {
        // No named helper functions in here: tsx wraps them in __name(), which does not exist in the page (seen 2026-12-06).
        // The innermost elements holding the comment's words, then the smallest box around one of them that has both the
        // commenter's link and a "Reply": that box is the comment's row. Seen 2026-12-06: starting from outer boxes found
        // the post author's "Reply" first.
        const holders = [...document.querySelectorAll("span, div")].filter(
          (el) => (el.textContent ?? "").replace(/\s+/g, " ").includes(snippet) && ![...el.children].some((child) => (child.textContent ?? "").replace(/\s+/g, " ").includes(snippet)),
        );
        for (const holder of holders) {
          let node: Element | null = holder;
          for (let up = 0; node && up < 12; up += 1, node = node.parentElement) {
            if (!node.querySelector(`a[href="/${username}/"]`)) continue;
            const button = [...node.querySelectorAll('[role="button"], button, span')].find((b) => /^(responder|reply)$/i.test((b.textContent ?? "").replace(/\s+/g, " ").trim()));
            if (!button) continue;
            button.setAttribute("data-social-seller-reply", "1");
            return true;
          }
        }
        return false;
      },
      { snippet: target.text.replace(/\s+/g, " ").trim().slice(0, 30), username: target.username },
    );
    if (!marked) return false;
    await page.locator('[data-social-seller-reply="1"]').first().click();
    await page.waitForTimeout(800);
    return true;
  }

  async commentOnPost(url: string, text: string, options: SendOptions & { replyTo?: ReplyTarget }): Promise<CommentOutcome> {
    return this.withPage(options.jobId, async (page, artifacts) => {
      try {
        await this.goto(page, url);
        await page.waitForTimeout(2000 + Math.floor(Math.random() * 2000));
        await this.assertNotRestricted(page);
        // Seen on 2026-11-15: a textarea labelled "Adicione um comentário..."; the "Publicar" button appears once it has text.
        const box = page.locator('textarea[aria-label*="coment" i], textarea[aria-label*="comment" i], textarea[placeholder*="coment" i]').first();
        if ((await box.count()) === 0) return { status: "failed", error: "comment box not found (comments may be off)", artifacts: await this.captureFailure(page, artifacts) };
        // A reply: Instagram puts "@author " in the box; the text goes after it.
        let prefix = "";
        if (options.replyTo) {
          if (!(await this.openReply(page, options.replyTo))) return { status: "failed", error: "reply target not found on the page", artifacts: await this.captureFailure(page, artifacts) };
          prefix = (await box.inputValue().catch(() => "")) || "";
          if (!prefix.trim().toLowerCase().startsWith(`@${options.replyTo.username}`)) {
            await box.fill("").catch(() => undefined);
            return { status: "failed", error: "the reply box did not open for that comment", artifacts: await this.captureFailure(page, artifacts) };
          }
        }
        await box.click();
        const plan = typingPlan(text, options.random);
        await typeInto(page, box, prefix && !/\s$/.test(prefix) ? ` ${text}` : text, plan, options.dryRun);
        await page.waitForTimeout(options.dryRun ? 300 : plan.pauseBeforeSendMs);
        const typed = ((await box.inputValue().catch(() => "")) || "").trim();
        if (typed.replace(/\s+/g, " ") !== `${prefix} ${text}`.trim().replace(/\s+/g, " ")) {
          await box.fill("").catch(() => undefined);
          return { status: "failed", error: "typed comment does not match the planned text", artifacts: await this.captureFailure(page, artifacts) };
        }
        if (options.dryRun) {
          await box.fill("").catch(() => undefined);
          log.info("dry-run: comment typed and cleared, not published", { url, chars: text.length });
          return { status: "dry_run", typedChars: text.length };
        }
        const publish = page.getByRole("button", { name: /^(publicar|post)$/i }).first();
        if ((await publish.count()) > 0) await publish.click();
        else await page.keyboard.press("Enter");
        await page.waitForTimeout(3500);
        await this.assertNotRestricted(page);
        // Seen on 2026-11-15: the comment was published but only showed up after a reload. Look again before calling it a failure;
        // a failure here is never retried, so a comment is never typed twice.
        const needle = text.slice(0, 40).replace(/\s+/g, " ");
        const visible = async () => (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).replace(/\s+/g, " ").includes(needle);
        let seen = await visible();
        if (!seen) {
          await page.waitForTimeout(6000);
          await this.goto(page, url);
          await page.waitForTimeout(4000);
          seen = await visible();
        }
        if (!seen) return { status: "failed", error: "comment not visible after publishing", artifacts: await this.captureFailure(page, artifacts) };
        return { status: "posted", postedAt: new Date().toISOString() };
      } catch (error: unknown) {
        if (error instanceof InstagramRestrictionError) throw error;
        return { status: "failed", error: error instanceof Error ? error.message : String(error), artifacts: await this.captureFailure(page, artifacts) };
      }
    });
  }

  private async clearBox(page: Page): Promise<void> {
    await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
    await page.keyboard.press("Backspace");
  }

  private async goto(page: Page, url: string) {
    const host = new URL(url).hostname;
    if (!INSTAGRAM_HOST.test(host)) throw new Error(`Navigation outside instagram.com refused: ${url}`);
    return page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  }

  private async assertNotRestricted(page: Page): Promise<void> {
    const url = page.url();
    if (/\/challenge\//.test(url) || /\/accounts\/login/.test(url)) {
      throw new InstagramRestrictionError("Instagram asked for login or a challenge (with the invisible Chrome, open the window with scripts/chrome-login.sh)", url);
    }
    const dialog = await page.locator('div[role="dialog"]').first().innerText({ timeout: 500 }).catch(() => "");
    if (RESTRICTION_TEXT.test(dialog)) throw new InstagramRestrictionError("Instagram showed a restriction dialog", dialog.slice(0, 300));
  }

  private async withPage<T>(jobId: string, fn: (page: Page, artifacts: { consoleErrors: string[]; failedRequests: string[]; jobId: string }) => Promise<T>): Promise<T> {
    if (!this.context) await this.connect();
    const context = this.context!;
    const page = await context.newPage();
    await ensureDesktopWidth(context, page);
    page.setDefaultTimeout(8_000);
    page.setDefaultNavigationTimeout(30_000);
    const artifacts = { consoleErrors: [] as string[], failedRequests: [] as string[], jobId };
    page.on("console", (msg) => {
      if (msg.type() === "error") artifacts.consoleErrors.push(msg.text().slice(0, 300));
    });
    page.on("requestfailed", (req) => artifacts.failedRequests.push(`${req.method()} ${req.url().slice(0, 200)}`));
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = frame.url();
      // Blank, error and Chrome-internal pages are not "leaving Instagram"; only a real foreign host is.
      if (!/^https?:/i.test(url)) return;
      const host = new URL(url).hostname;
      if (!INSTAGRAM_HOST.test(host)) {
        log.warn("tab left instagram.com; closing it", { url });
        void page.close().catch(() => undefined);
      }
    });
    let timer: NodeJS.Timeout | null = null;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`browser job exceeded ${JOB_DEADLINE_MS / 1000}s`)), JOB_DEADLINE_MS);
    });
    try {
      return await Promise.race([fn(page, artifacts), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
      await page.close().catch(() => undefined);
    }
  }

  private async captureFailure(page: Page, base: { consoleErrors: string[]; failedRequests: string[]; jobId: string }): Promise<FailureArtifacts> {
    const dir = path.resolve(process.cwd(), this.options.artifactsDir ?? ".");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const screenshotPath = path.join(dir, "screenshots", `${base.jobId}-${stamp}.png`);
    const snapshotPath = path.join(dir, "traces", `${base.jobId}-${stamp}.txt`);
    fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
    await page.screenshot({ path: screenshotPath, fullPage: false }).catch(() => undefined);
    const snapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 }).catch(() => "");
    fs.writeFileSync(snapshotPath, [`url: ${page.url()}`, "", snapshot, "", "console errors:", ...base.consoleErrors, "", "failed requests:", ...base.failedRequests].join("\n"));
    return { screenshotPath, snapshotPath, url: page.url(), consoleErrors: base.consoleErrors, failedRequests: base.failedRequests, jobId: base.jobId };
  }
}

export function parseOgCounts(description: string): { followers: number | null; following: number | null; posts: number | null } {
  const grab = (label: RegExp) => {
    const match = description.match(label);
    return match ? parseCompactNumber(match[1]!) : null;
  };
  return {
    followers: grab(/([\d.,]+\s?[KkMm]?)\s+(?:followers|seguidores)/i),
    following: grab(/([\d.,]+\s?[KkMm]?)\s+(?:following|seguindo)/i),
    posts: grab(/([\d.,]+\s?[KkMm]?)\s+(?:posts|publicações)/i),
  };
}

export function parseCompactNumber(raw: string): number | null {
  const text = raw.trim().toLowerCase().replace(/\s/g, "");
  const match = /^([\d.,]+)([km])?$/.exec(text);
  if (!match) return null;
  let digits = match[1]!;
  const suffix = match[2];
  if (suffix) digits = digits.replace(",", ".");
  else digits = digits.replace(/[.,]/g, "");
  const value = Number(digits);
  if (Number.isNaN(value)) return null;
  if (suffix === "k") return Math.round(value * 1000);
  if (suffix === "m") return Math.round(value * 1_000_000);
  return value;
}

/**
 * What Instagram renders (seen on 2026-10-12, logged in, pt-BR):
 * - post og:title: `Name no Instagram: "caption…"` (en: `on Instagram`);
 * - post/reel og:description: `129 likes, 0 comments - username no June 15, 2026` (en: `on`), sometimes followed by `: "caption"`;
 * - reel og:title is only the name: the caption comes from the page text instead.
 */
export function extractCaption(description: string, title: string): string | null {
  for (const text of [title, description]) {
    const quoted = /(?:no|on) Instagram:\s*[""“](.+?)[""”]?\s*$/s.exec(text) ?? /:\s*[""“](.+?)[""”]?\s*$/s.exec(text);
    if (quoted?.[1]?.trim()) return quoted[1].trim();
  }
  return null;
}

/** The author and the date from `… - username no June 15, 2026` (or `on`). */
/**
 * The playable mp4 of a post, from the JSON the page loads ("video_versions": [{"url": …}] or "video_url"). The
 * streaming segments (bytestart/byteend) are video-only and are left out.
 */
export function extractVideoUrls(text: string): string[] {
  const found: string[] = [];
  const clean = (u: string) => u.replace(/\\u0026/g, "&").replace(/\\\//g, "/").replace(/&amp;/g, "&");
  for (const m of text.matchAll(/"video_versions"\s*:\s*\[\s*\{[^\]]*?"url"\s*:\s*"([^"]+)"/g)) found.push(clean(m[1]!));
  for (const m of text.matchAll(/"video_url"\s*:\s*"([^"]+)"/g)) found.push(clean(m[1]!));
  return [...new Set(found)].filter((u) => /^https:\/\//.test(u) && !/bytestart|byteend/.test(u));
}

/** "1.234 curtidas, 56 comentários - …" or "1,234 likes, 56 comments - …": the numbers before the author. */
export function parseOgEngagement(description: string): { likes: number | null; comments: number | null } {
  const toNumber = (raw: string): number | null => {
    const m = /^([\d.,]+)\s*([KkMm])?$/.exec(raw.trim());
    if (!m) return null;
    const base = Number(m[1]!.replace(/[.,]/g, (sep, offset, whole: string) => (whole.length - offset <= 3 && m[2] ? "." : "")));
    if (Number.isNaN(base)) return null;
    return Math.round(base * (m[2]?.toLowerCase() === "k" ? 1000 : m[2]?.toLowerCase() === "m" ? 1_000_000 : 1));
  };
  const likes = /([\d.,]+\s*[KkMm]?)\s*(likes|curtidas)/i.exec(description);
  const comments = /([\d.,]+\s*[KkMm]?)\s*(comments|coment[áa]rios)/i.exec(description);
  return { likes: likes ? toNumber(likes[1]!) : null, comments: comments ? toNumber(comments[1]!) : null };
}

export function parseOgAuthorAndDate(description: string): { username: string | null; postedAt: string | null } {
  const match = /-\s*([a-z0-9._]{1,30})\s+(?:no|on)\s+([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(description);
  if (!match) return { username: null, postedAt: null };
  const date = new Date(`${match[2]} 12:00:00 UTC`);
  return { username: match[1]!.toLowerCase(), postedAt: Number.isNaN(date.getTime()) ? null : date.toISOString() };
}

/** Caption from the reel page text: the first long line that is not navigation and starts with the username line's successor. */
export function pickCaptionFromText(bodyText: string, username: string | null): string | null {
  const lines = bodyText.split("\n").map((l) => l.trim()).filter((l) => l.length >= 25);
  const noise = /^(página inicial|reels|mensagens|pesquisa|notificações|novo post|painel profissional|configurações|também da meta|mais|ver tradução|curtir|comentar|compartilhar|salvar|áudio original)/i;
  for (const line of lines) {
    if (noise.test(line)) continue;
    if (username && line.toLowerCase() === username) continue;
    if (/^\d[\d.,]*\s*(curtidas|likes|comentários|comments)/i.test(line)) continue;
    return line.slice(0, 400);
  }
  return null;
}

/** Grid images carry the caption as alt text; generic alts ("Clipe", "Foto do perfil…") are not captions. */
export function usableAlt(alt: string | null): string | null {
  if (!alt) return null;
  const text = alt.trim();
  if (text.length < 15) return null;
  if (/^(foto do perfil|profile photo|clipe|reel|photo by|foto de|no photo description|nenhuma descrição)/i.test(text)) return null;
  return text.slice(0, 400);
}

export function parseOgName(title: string): string | null {
  const match = /^(.*?)\s*\(@/.exec(title);
  const name = match?.[1]?.trim();
  return name ? name : null;
}

/** The header text has name, handle, counts and buttons; the bio is what is left. */
export function extractBio(lines: string[], handle: string, fullName: string | null): string | null {
  const noise = /^(seguir|follow|mensagem|message|enviar mensagem|seguindo|following|\d[\d.,]*\s?[kKmM]?\s*(publicações|posts|seguidores|followers|seguindo|following)|publicações|posts|seguidores|followers|ver tradução|see translation)$/i;
  const kept = lines.filter((l) => l.toLowerCase() !== handle && l !== fullName && !noise.test(l) && !/^@/.test(l) && l.length <= 200);
  const bio = kept.join("\n").trim();
  return bio.length > 0 ? bio : null;
}

/**
 * Types with human cadence, a word at a time, keeping the keys inside the box and the caret at the end.
 * Seen on 2026-11-04 and 2026-11-15: the box lost focus mid-typing (Instagram's notifications panel opened) and the
 * keys went to the page; clicking back put the caret in the middle of the text and the rest came out of order; and
 * splitting the text by UTF-16 units broke the 🙏 in two. Now each word goes in whole (insertText, no stray key
 * presses), focus is checked before each word, and a refocus moves the caret to the end first.
 */
/**
 * Seen on 2026-11-16: after the Mac restarted, Chrome came back with a 634 px window, Instagram served the phone layout and
 * profiles rendered blank ("message button not found"). The window is widened back to desktop width before any page is used.
 */
async function ensureDesktopWidth(context: BrowserContext, page: Page): Promise<void> {
  try {
    const width = await page.evaluate(() => window.outerWidth);
    if (width >= 1280) return;
    const session = await context.newCDPSession(page);
    const { windowId } = (await session.send("Browser.getWindowForTarget")) as { windowId: number };
    await session.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await session.send("Browser.setWindowBounds", { windowId, bounds: { width: 1440, height: 1000 } });
    await session.detach().catch(() => undefined);
    log.warn("Chrome window was narrow; widened to desktop width", { from: width });
  } catch (error: unknown) {
    log.warn("could not check the Chrome window width", { error: error instanceof Error ? error.message : String(error) });
  }
}

async function typeInto(page: Page, box: Locator, text: string, plan: { perCharMs: number[] }, dryRun: boolean): Promise<void> {
  const toEnd = async () => {
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End").catch(() => undefined);
    await page.keyboard.press("End").catch(() => undefined);
  };
  await page.waitForTimeout(400);
  await toEnd();
  const pieces = text.match(/\n|[^\s\n]+[^\S\n]*|[^\S\n]+/g) ?? [];
  let offset = 0;
  for (const piece of pieces) {
    const focused = await box.evaluate((el: Element) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false);
    if (!focused) {
      await page.keyboard.press("Escape").catch(() => undefined);
      await box.click();
      await page.waitForTimeout(300);
      await toEnd();
    }
    if (piece === "\n") await page.keyboard.press("Shift+Enter");
    else await page.keyboard.insertText(piece);
    // Human cadence only matters for a real send; a dry-run types fast so an interruption leaves nothing behind.
    const ms = plan.perCharMs.slice(offset, offset + piece.length).reduce((a, b) => a + b, 0);
    await page.waitForTimeout(dryRun ? 10 : Math.max(ms, 120));
    offset += piece.length;
  }
}
