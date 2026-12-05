import type { DiscoveredProfile } from "@/db/queries/leads";

export type ProfileCandidate = { username: string; fullName?: string | null; sourceDetail: string; source?: "search" | "comments" | "teleprompter_comments"; likedComment?: boolean };

export type CommentersOptions = { /** Like each collected comment on the way (only with real sending on): the first touch before the follow and the DM. */ likeComments?: boolean; /** With likeComments: stop liking after this many (the rest are still collected). */ likeLimit?: number };

/** A post found by a keyword search, with its author and how much it was talked about. */
export type PostCandidate = { url: string; kind: "post" | "reel"; author: string | null; likes: number | null; comments: number | null };

export type RecentPost = { url: string; caption: string; postedAt: string | null; kind: "post" | "reel" };

export type PublicProfile = Omit<DiscoveredProfile, "source" | "sourceDetail"> & { username: string; exists: boolean; isPrivate: boolean; recentPosts?: RecentPost[] };

export type SendOutcome =
  | { status: "sent"; sentAt: string; followed: boolean }
  | { status: "dry_run"; typedChars: number }
  | { status: "failed"; error: string; artifacts?: FailureArtifacts };

export type FailureArtifacts = {
  screenshotPath?: string;
  snapshotPath?: string;
  url?: string;
  consoleErrors: string[];
  failedRequests: string[];
  jobId: string;
};

export type SendOptions = { dryRun: boolean; jobId: string; random?: () => number; followFirst?: boolean };

/** The comment a reply answers: who wrote it and its first words, enough to find its "Reply" button on the page. */
export type ReplyTarget = { username: string; text: string };

/**
 * Everything the worker needs from Instagram's web interface. Two implementations:
 * the real one over the operator's Chrome (CDP) and a fake one for tests and simulations.
 */
export interface InstagramBrowser {
  readonly kind: "real" | "fake";
  connect(): Promise<void>;
  close(): Promise<void>;
  isLoggedIn(): Promise<boolean>;
  searchProfiles(query: string, limit: number, jobId: string): Promise<ProfileCandidate[]>;
  /** The posts of a keyword search, with author and engagement: the authors are candidates, the viral ones lend their commenters. */
  searchPosts(query: string, limit: number, jobId: string): Promise<PostCandidate[]>;
  /** The people who commented on a post or reel: whoever reacts to a viral video on the subject is a warm candidate. */
  commentersOf(postUrl: string, limit: number, jobId: string, options?: CommentersOptions): Promise<ProfileCandidate[]>;
  readProfile(username: string, jobId: string): Promise<PublicProfile>;
  sendDirectMessage(username: string, text: string, options: SendOptions): Promise<SendOutcome>;
  /** The account's own followers, newest first, as the followers list on its profile shows them. */
  recentFollowers(handle: string, limit: number, jobId: string): Promise<Array<{ username: string; fullName: string | null }>>;
  /** A post as the comment writer needs it: author, caption, date, and whether the account already commented there. */
  readPostForComment(url: string, kind: "post" | "reel", jobId: string, options?: { topComment?: boolean }): Promise<PostForComment | null>;
  /** Types a comment under a post, with human cadence; a dry-run types it and clears it without publishing. */
  commentOnPost(url: string, text: string, options: SendOptions & { replyTo?: ReplyTarget }): Promise<CommentOutcome>;
}

/** videoUrl: the post's playable mp4 when the page exposes one; imageUrl: its picture or cover (og:image). Both let the AI see it. */
/**
 * topComment: the most liked comment by someone other than the author and the account, when asked for and visible on the
 * page. On a viral post, a reply there is read by everyone who opens that comment; a comment of its own drowns.
 */
export type TopComment = { username: string; text: string; likes: number };
export type PostForComment = { url: string; kind: "post" | "reel"; author: string | null; caption: string; postedAt: string | null; alreadyCommented: boolean; imageUrl?: string | null; videoUrl?: string | null; topComment?: TopComment | null };
export type CommentOutcome = { status: "posted"; postedAt: string } | { status: "dry_run"; typedChars: number } | { status: "failed"; error: string; artifacts?: FailureArtifacts };

/** Instagram showed a restriction, a challenge or logged the operator out. The worker pauses on it. */
export class InstagramRestrictionError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
    this.name = "InstagramRestrictionError";
  }
}

/** CDP endpoint unreachable. The worker never opens its own Chrome; it pauses the browser queue instead. */
export class BrowserUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserUnavailableError";
  }
}
