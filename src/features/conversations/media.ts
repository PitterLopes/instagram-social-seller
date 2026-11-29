import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { InboundMedia } from "@/integrations/instagram/webhook";
import type { OpenRouterClient } from "@/integrations/openrouter/client";
import { logger } from "@/lib/logger";

const log = logger("media");
const run = promisify(execFile);

export const MEDIA_SCHEMA = {
  name: "media_description",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["description"],
    properties: { description: { type: "string", description: "O que a pessoa mandou, em português, até 600 caracteres." } },
  },
} as const;

const SYSTEM = [
  "Você descreve, para quem conversa por DM no Instagram, o que a pessoa acabou de mandar. Seja factual e curto (até 600 caracteres), em português.",
  "- Áudio ou vídeo com fala: transcreva o que a pessoa disse. Se for longo, resuma, mas mantenha perguntas, pedidos e números com as palavras dela.",
  "- Vídeo: diga se é a própria pessoa falando para a câmera, se parece ler, olhar para fora da lente, travar ou repetir; o ambiente e se a imagem e o som estão bons.",
  "- Foto ou print: leia todo texto visível (mensagem de erro, tela de aplicativo, preço, legenda) e diga o que a imagem mostra.",
  "- Não invente nem julgue a pessoa. Se não der para entender, diga isso.",
].join("\n");

const LABEL: Record<string, string> = { image: "Foto", ig_post: "Post compartilhado", audio: "Áudio", video: "Vídeo" };

export type MediaDeps = {
  ai: OpenRouterClient;
  maxBytes: number;
  ffmpegPath?: string | null;
  fetchImpl?: typeof fetch;
  leadId?: string | null;
};

/** The ffmpeg binary: the configured one, or the usual install places (launchd does not see the shell's PATH). */
export function findFfmpeg(configured?: string | null): string | null {
  const candidates = [configured, "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"].filter((c): c is string => Boolean(c));
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}

/**
 * One line per attachment, ready to sit in the conversation as what the person sent: "[Áudio: ...]", "[Foto: ...]".
 * Never throws: an attachment that cannot be opened becomes "[Vídeo que não consegui abrir]" and the AI asks about it.
 */
export async function describeMedia(items: InboundMedia[], deps: MediaDeps): Promise<string[]> {
  const lines: string[] = [];
  for (const item of items) lines.push(await describeOne(item, deps));
  return lines;
}

async function describeOne(item: InboundMedia, deps: MediaDeps): Promise<string> {
  const title = item.title?.replace(/\s+/g, " ").trim().slice(0, 300) || null;
  if (item.type === "ig_reel" || item.type === "reel") return `[Compartilhou um reels${title ? ` com a legenda: "${title}"` : ""}]`;
  if (item.type === "story_mention") return "[Mencionou você num story]";
  const label = LABEL[item.type];
  if (!label || !item.url) return `[Mandou um anexo (${item.type})${title ? `: "${title}"` : ""}]`;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prospector-media-"));
  try {
    const file = await download(item.url, path.join(dir, "in"), deps);
    if (!file) return `[${label} que não consegui abrir${title ? `, legenda: "${title}"` : ""}]`;
    const prepared = await prepare(item.type, file, dir, deps);
    if (!prepared) return `[${label} que não consegui abrir]`;
    const result = await deps.ai.call<{ description: string }>({
      purpose: "media",
      tier: "media",
      system: SYSTEM,
      user: `A pessoa mandou: ${label.toLowerCase()}${title ? ` (legenda: "${title}")` : ""}. Descreva.`,
      attachments: [prepared],
      schema: MEDIA_SCHEMA,
      maxTokens: 2000,
      temperature: 0.2,
      leadId: deps.leadId ?? null,
    });
    const description = result.json.description.replace(/\s+/g, " ").trim().slice(0, 700);
    return `[${label}${title && item.type === "ig_post" ? ` com a legenda "${title}"` : ""}: ${description || "não deu para entender o conteúdo"}]`;
  } catch (error: unknown) {
    log.warn("could not describe an attachment", { type: item.type, error: error instanceof Error ? error.message : String(error) });
    return `[${label} que não consegui abrir]`;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const POST_SYSTEM = [
  "Você assiste a um post público do Instagram para quem vai escrever um comentário nele. Em português, até 900 caracteres.",
  "- Vídeo com fala: transcreva o que a pessoa diz. Se for longo, resuma, mas mantenha as frases marcantes com as palavras dela.",
  "- Diga o que aparece: quem fala, onde, o texto escrito na tela ou na capa, e o tom (sério, emocionante, engraçado, meme).",
  "- Imagem: leia todo texto visível e diga o que ela mostra.",
  "- Não invente nem julgue. Se não der para entender, diga isso.",
].join("\n");

/**
 * What a public post says and shows, for the comment writer: the video transcribed and described (or, without a
 * playable video, the picture or cover read). Null when neither could be opened; never throws.
 */
export async function watchPost(post: { videoUrl?: string | null; imageUrl?: string | null; caption: string }, deps: MediaDeps): Promise<string | null> {
  const tries: Array<{ type: "video" | "image"; url: string }> = [];
  if (post.videoUrl) tries.push({ type: "video", url: post.videoUrl });
  if (post.imageUrl) tries.push({ type: "image", url: post.imageUrl });
  for (const item of tries) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prospector-post-"));
    try {
      const file = await download(item.url, path.join(dir, "in"), deps);
      if (!file) continue;
      const prepared = await prepare(item.type, file, dir, deps);
      if (!prepared) continue;
      const result = await deps.ai.call<{ description: string }>({
        purpose: "post_media",
        tier: "media",
        system: POST_SYSTEM,
        user: `Post (${item.type === "video" ? "vídeo" : "imagem"}). Legenda: "${post.caption.slice(0, 500)}". Descreva e transcreva.`,
        attachments: [prepared],
        schema: MEDIA_SCHEMA,
        maxTokens: 2000,
        temperature: 0.2,
      });
      const seen = result.json.description.replace(/\s+/g, " ").trim().slice(0, 1000);
      if (seen) return `${item.type === "video" ? "Vídeo" : "Imagem"}: ${seen}`;
    } catch (error: unknown) {
      log.warn("could not watch a post", { type: item.type, error: error instanceof Error ? error.message : String(error) });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return null;
}

async function download(url: string, target: string, deps: MediaDeps): Promise<{ path: string; mime: string } | null> {
  const res = await (deps.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res || !res.ok) return null;
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > deps.maxBytes) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > deps.maxBytes) return null;
  fs.writeFileSync(target, bytes);
  return { path: target, mime: (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim() };
}

/** Voice notes become small mp3s; videos are cut to two minutes at 480p, so the model call stays cheap and fast. */
async function prepare(type: string, file: { path: string; mime: string }, dir: string, deps: MediaDeps): Promise<{ kind: "image" | "audio" | "video"; mime: string; base64: string } | null> {
  const read = (p: string) => fs.readFileSync(p).toString("base64");
  if (type === "image" || type === "ig_post") return { kind: "image", mime: file.mime.startsWith("image/") ? file.mime : "image/jpeg", base64: read(file.path) };
  const ffmpeg = deps.ffmpegPath ?? null;
  if (type === "audio") {
    if (ffmpeg) {
      const out = path.join(dir, "audio.mp3");
      const ok = await run(ffmpeg, ["-v", "error", "-y", "-i", file.path, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", "-t", "600", out]).then(() => true, () => false);
      if (ok) return { kind: "audio", mime: "audio/mp3", base64: read(out) };
    }
    return { kind: "audio", mime: "audio/m4a", base64: read(file.path) };
  }
  if (type === "video") {
    if (ffmpeg) {
      const out = path.join(dir, "video.mp4");
      const ok = await run(ffmpeg, ["-v", "error", "-y", "-i", file.path, "-t", "120", "-vf", "scale=-2:480", "-r", "15", "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", out]).then(() => true, () => false);
      if (ok) return { kind: "video", mime: "video/mp4", base64: read(out) };
    }
    return { kind: "video", mime: "video/mp4", base64: read(file.path) };
  }
  return null;
}
