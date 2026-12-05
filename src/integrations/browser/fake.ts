import type { CommentOutcome, CommentersOptions, InstagramBrowser, PostCandidate, PostForComment, ProfileCandidate, PublicProfile, ReplyTarget, SendOptions, SendOutcome, TopComment } from "./types";
import { InstagramRestrictionError, BrowserUnavailableError } from "./types";

export type FakeProfile = PublicProfile & { keywords?: string[] };

export type FakeBrowserOptions = {
  profiles?: FakeProfile[];
  /** Commenters by post URL, for the comment-based discovery. */
  commenters?: Record<string, string[]>;
  /** Comment counts by username for the one fake post each matching profile has (`https://www.instagram.com/p/fake-<username>/`). */
  viralComments?: Record<string, number>;
  loggedIn?: boolean;
  /** Posts by URL for the comment outreach: caption, author, date. */
  posts?: Record<string, { author: string; caption: string; postedAt?: string; alreadyCommented?: boolean; imageUrl?: string; videoUrl?: string; topComment?: TopComment }>;
  /** The account's own followers, newest first. */
  followers?: Array<{ username: string; fullName?: string | null }>;
  unavailable?: boolean;
  restrictedAfterSends?: number;
  failSendFor?: string[];
};

/** In-memory Instagram used by tests and by the simulation mode. Records every DM it "sends". */
export class FakeInstagramBrowser implements InstagramBrowser {
  readonly kind = "fake" as const;
  readonly sent: Array<{ username: string; text: string; dryRun: boolean; jobId: string }> = [];
  readonly followed: string[] = [];
  connected = false;
  private readonly profiles = new Map<string, FakeProfile>();

  constructor(private readonly options: FakeBrowserOptions = {}) {
    for (const p of options.profiles ?? []) this.profiles.set(p.username.toLowerCase(), p);
  }

  async connect(): Promise<void> {
    if (this.options.unavailable) throw new BrowserUnavailableError("fake CDP endpoint is down");
    this.connected = true;
  }

  async close(): Promise<void> {
    this.connected = false;
  }

  async isLoggedIn(): Promise<boolean> {
    return this.options.loggedIn ?? true;
  }

  readonly comments: Array<{ url: string; text: string; dryRun: boolean; replyTo?: ReplyTarget }> = [];

  async readPostForComment(url: string, kind: "post" | "reel", _jobId: string, options?: { topComment?: boolean }): Promise<PostForComment | null> {
    const p = this.options.posts?.[url];
    return p ? { url, kind, author: p.author, caption: p.caption, postedAt: p.postedAt ?? new Date().toISOString(), alreadyCommented: p.alreadyCommented ?? false, imageUrl: p.imageUrl ?? null, videoUrl: p.videoUrl ?? null, topComment: options?.topComment ? (p.topComment ?? null) : null } : null;
  }

  async commentOnPost(url: string, text: string, options: SendOptions & { replyTo?: ReplyTarget }): Promise<CommentOutcome> {
    this.comments.push({ url, text, dryRun: options.dryRun, ...(options.replyTo ? { replyTo: options.replyTo } : {}) });
    return options.dryRun ? { status: "dry_run", typedChars: text.length } : { status: "posted", postedAt: new Date().toISOString() };
  }

  async recentFollowers(_handle: string, limit: number, _jobId: string): Promise<Array<{ username: string; fullName: string | null }>> {
    return (this.options.followers ?? []).slice(0, limit).map((f) => ({ username: f.username.toLowerCase(), fullName: f.fullName ?? null }));
  }

  async searchProfiles(query: string, limit: number, _jobId: string): Promise<ProfileCandidate[]> {
    const q = query.toLowerCase().replace(/^#/, "");
    const out: ProfileCandidate[] = [];
    for (const p of this.profiles.values()) {
      const text = `${p.username} ${p.fullName ?? ""} ${p.bio ?? ""} ${(p.keywords ?? []).join(" ")}`.toLowerCase();
      if (text.includes(q)) out.push({ username: p.username, fullName: p.fullName ?? null, sourceDetail: query });
      if (out.length >= limit) break;
    }
    return out;
  }

  readonly likedComments: string[] = [];

  async commentersOf(postUrl: string, limit: number, _jobId: string, options: CommentersOptions = {}): Promise<ProfileCandidate[]> {
    const handles = this.options.commenters?.[postUrl] ?? [];
    const taken = handles.slice(0, limit);
    const liked = options.likeComments ? taken.slice(0, options.likeLimit ?? taken.length) : [];
    this.likedComments.push(...liked);
    return taken.map((username) => ({ username, fullName: this.profiles.get(username.toLowerCase())?.fullName ?? null, sourceDetail: `comentários de ${postUrl}`, likedComment: liked.includes(username) }));
  }

  async searchPosts(query: string, limit: number, _jobId: string): Promise<PostCandidate[]> {
    const q = query.toLowerCase().replace(/^#/, "");
    const out: PostCandidate[] = [];
    for (const p of this.profiles.values()) {
      const text = `${p.username} ${p.fullName ?? ""} ${p.bio ?? ""} ${(p.keywords ?? []).join(" ")}`.toLowerCase();
      if (!text.includes(q)) continue;
      out.push({ url: `https://www.instagram.com/p/fake-${p.username}/`, kind: "reel", author: p.username, likes: null, comments: this.options.viralComments?.[p.username] ?? 0 });
      if (out.length >= limit) break;
    }
    return out;
  }

  async readProfile(username: string, _jobId: string): Promise<PublicProfile> {
    const p = this.profiles.get(username.toLowerCase());
    if (!p) return { username, exists: false, isPrivate: false };
    return p;
  }

  async sendDirectMessage(username: string, text: string, options: SendOptions): Promise<SendOutcome> {
    if (!this.connected) throw new BrowserUnavailableError("fake browser not connected");
    const realSends = this.sent.filter((s) => !s.dryRun).length;
    if (this.options.restrictedAfterSends !== undefined && !options.dryRun && realSends >= this.options.restrictedAfterSends) {
      throw new InstagramRestrictionError("Try again later", "fake restriction");
    }
    if (this.options.failSendFor?.includes(username)) {
      return { status: "failed", error: "message button not found", artifacts: { consoleErrors: [], failedRequests: [], jobId: options.jobId } };
    }
    this.sent.push({ username, text, dryRun: options.dryRun, jobId: options.jobId });
    if (options.dryRun) return { status: "dry_run", typedChars: text.length };
    const followed = Boolean(options.followFirst);
    if (followed) this.followed.push(username);
    return { status: "sent", sentAt: new Date().toISOString(), followed };
  }
}
