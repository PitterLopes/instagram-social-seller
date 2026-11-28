import { logger } from "@/lib/logger";

const log = logger("instagram-api");

export type GraphConfig = {
  accessToken: string;
  graphVersion: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

export type GraphUserProfile = { id: string; username: string | null; name: string | null; followerCount: number | null };

export class GraphApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: number | null, readonly subcode: number | null) {
    super(message);
    this.name = "GraphApiError";
  }
  /**
   * Seen on 2026-11-24/25: "A ação é inválida porque não é a dona do tópico" (100/2534037). The thread belongs to another
   * app (the HighLevel automation took it); the API cannot write there, the browser can.
   */
  get isThreadOwnedElsewhere(): boolean {
    return this.code === 100 && this.subcode === 2534037;
  }
  /**
   * Seen on 2026-11-28 (status 500, subcode 2534023): "the comment already has a reply". Another app answered it in
   * private; Instagram allows one, so trying again never works.
   */
  get isCommentAlreadyAnswered(): boolean {
    return this.subcode === 2534023;
  }
  /** Meta reports the 24-hour window and policy blocks with these codes. */
  get isWindowOrPolicyError(): boolean {
    return this.code === 10 || this.code === 551 || (this.code === 100 && this.subcode === 2534022);
  }
}

/** Thin client over the Instagram Messaging endpoints. `/me` resolves to the Page (or IG user) that owns the token. */
export class InstagramGraphClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: GraphConfig) {
    this.base = `${config.baseUrl ?? "https://graph.facebook.com"}/${config.graphVersion}`;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async sendText(recipientId: string, text: string): Promise<{ messageId: string }> {
    const body = { recipient: { id: recipientId }, messaging_type: "RESPONSE", message: { text } };
    const data = await this.request<{ message_id?: string; recipient_id?: string }>("POST", "/me/messages", body);
    return { messageId: data.message_id ?? "" };
  }

  /** The one private reply Instagram allows per comment, within 7 days of it: a DM that opens the conversation. */
  async privateReply(commentId: string, text: string): Promise<{ messageId: string; recipientId: string | null }> {
    const body = { recipient: { comment_id: commentId }, message: { text } };
    const data = await this.request<{ message_id?: string; recipient_id?: string }>("POST", "/me/messages", body);
    return { messageId: data.message_id ?? "", recipientId: data.recipient_id ?? null };
  }

  /** A public reply under the comment, in the post's thread. */
  async replyToComment(commentId: string, text: string): Promise<{ id: string }> {
    const data = await this.request<{ id?: string }>("POST", `/${commentId}/replies`, { message: text });
    return { id: data.id ?? "" };
  }

  /** The usernames with a conversation in the account's inbox, newest first, up to `maxPages` pages of 50. */
  async conversationPartners(maxPages = 10): Promise<Set<string>> {
    const out = new Set<string>();
    let path: string | null = "/me/conversations?platform=instagram&fields=participants&limit=50";
    for (let page = 0; path && page < maxPages; page += 1) {
      const data: { data?: Array<{ participants?: { data?: Array<{ username?: string }> } }>; paging?: { cursors?: { after?: string }; next?: string } } = await this.request("GET", path);
      for (const c of data.data ?? []) for (const p of c.participants?.data ?? []) if (p.username) out.add(p.username.toLowerCase());
      path = data.paging?.next && data.paging.cursors?.after ? `/me/conversations?platform=instagram&fields=participants&limit=50&after=${encodeURIComponent(data.paging.cursors.after)}` : null;
    }
    return out;
  }

  /**
   * Conversations updated since `sinceIso`, newest first, each with its last few messages (newest first) and what they
   * carried. Used to find messages Meta never announced by webhook.
   */
  async recentConversations(sinceIso: string, maxPages = 3): Promise<RecentConversation[]> {
    const fields = "updated_time,participants,messages.limit(6){id,from,message,created_time,is_unsupported,attachments{image_data,video_data,file_url,mime_type}}";
    const out: RecentConversation[] = [];
    let path: string | null = `/me/conversations?platform=instagram&fields=${encodeURIComponent(fields)}&limit=25`;
    for (let page = 0; path && page < maxPages; page += 1) {
      type Raw = { updated_time?: string; participants?: { data?: Array<{ id?: string; username?: string }> }; messages?: { data?: Array<{ id?: string; message?: string; created_time?: string; is_unsupported?: boolean; from?: { id?: string; username?: string }; attachments?: { data?: Array<{ image_data?: { url?: string }; video_data?: { url?: string }; file_url?: string; mime_type?: string }> } }> } };
      const data: { data?: Raw[]; paging?: { cursors?: { after?: string }; next?: string } } = await this.request("GET", path);
      let older = false;
      for (const c of data.data ?? []) {
        const updated = c.updated_time ? new Date(c.updated_time).toISOString() : "";
        if (updated && updated < sinceIso) {
          older = true;
          break;
        }
        out.push({
          updatedAt: updated,
          participants: (c.participants?.data ?? []).map((p) => ({ id: p.id ?? "", username: p.username?.toLowerCase() ?? null })),
          messages: (c.messages?.data ?? []).map((m) => ({
            id: m.id ?? "",
            text: m.message ?? "",
            fromId: m.from?.id ?? null,
            fromUsername: m.from?.username?.toLowerCase() ?? null,
            createdAt: m.created_time ? new Date(m.created_time).toISOString() : "",
            unsupported: Boolean(m.is_unsupported),
            media: (m.attachments?.data ?? []).map((a) =>
              a.image_data?.url
                ? { type: "image", url: a.image_data.url, title: null }
                : a.video_data?.url
                  ? { type: "video", url: a.video_data.url, title: null }
                  : { type: a.mime_type?.startsWith("audio") ? "audio" : a.mime_type?.startsWith("video") ? "video" : a.mime_type?.startsWith("image") ? "image" : "file", url: a.file_url ?? null, title: null },
            ),
          })),
        });
      }
      path = !older && data.paging?.next && data.paging.cursors?.after ? `/me/conversations?platform=instagram&fields=${encodeURIComponent(fields)}&limit=25&after=${encodeURIComponent(data.paging.cursors.after)}` : null;
    }
    return out;
  }

  /** The conversation with one person, oldest message first (up to the last 20). */
  async conversationWith(igsid: string): Promise<Array<{ id: string; text: string; fromId: string | null; fromUsername: string | null; createdAt: string }>> {
    const data = await this.request<{ data?: Array<{ messages?: { data?: Array<{ id?: string; message?: string; from?: { id?: string; username?: string }; created_time?: string }> } }> }>(
      "GET",
      `/me/conversations?platform=instagram&user_id=${encodeURIComponent(igsid)}&fields=messages.limit(20){id,message,from,created_time}`,
    );
    const messages = data.data?.[0]?.messages?.data ?? [];
    return messages
      .map((m) => ({ id: m.id ?? "", text: m.message ?? "", fromId: m.from?.id ?? null, fromUsername: m.from?.username?.toLowerCase() ?? null, createdAt: m.created_time ? new Date(m.created_time).toISOString() : new Date().toISOString() }))
      .reverse();
  }

  async getUserProfile(igsid: string): Promise<GraphUserProfile> {
    const data = await this.request<{ id?: string; username?: string; name?: string; follower_count?: number }>(
      "GET",
      `/${igsid}?fields=id,username,name,follower_count`,
    );
    return { id: data.id ?? igsid, username: data.username ?? null, name: data.name ?? null, followerCount: data.follower_count ?? null };
  }

  /** Confirms the token is alive and tells which account owns it. */
  async whoAmI(): Promise<{ id: string; name: string | null }> {
    const data = await this.request<{ id?: string; name?: string; username?: string }>("GET", "/me?fields=id,name,username");
    return { id: data.id ?? "", name: data.name ?? data.username ?? null };
  }

  private async request<T>(method: "GET" | "POST", pathWithQuery: string, body?: unknown): Promise<T> {
    const separator = pathWithQuery.includes("?") ? "&" : "?";
    const url = `${this.base}${pathWithQuery}${separator}access_token=${encodeURIComponent(this.config.accessToken)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await this.fetchImpl(url, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; error_subcode?: number } };
      if (!res.ok || data.error) {
        const err = data.error ?? {};
        log.warn("graph api error", { status: res.status, code: err.code ?? null, subcode: err.error_subcode ?? null, path: pathWithQuery.split("?")[0] });
        throw new GraphApiError(err.message ?? `Graph API ${res.status}`, res.status, err.code ?? null, err.error_subcode ?? null);
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const API_WINDOW_HOURS = 24;

export function apiWindowExpiry(lastInboundIso: string): string {
  return new Date(new Date(lastInboundIso).getTime() + API_WINDOW_HOURS * 3600 * 1000).toISOString();
}

export function apiWindowOpen(expiresAtIso: string | null, now: Date = new Date()): boolean {
  return Boolean(expiresAtIso && new Date(expiresAtIso).getTime() > now.getTime());
}

export type RecentConversation = {
  updatedAt: string;
  participants: Array<{ id: string; username: string | null }>;
  messages: Array<{ id: string; text: string; fromId: string | null; fromUsername: string | null; createdAt: string; unsupported?: boolean; media: Array<{ type: string; url: string | null; title: string | null }> }>;
};
