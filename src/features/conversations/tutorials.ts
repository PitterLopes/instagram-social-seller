import fs from "node:fs";
import path from "node:path";

/** One tutorial of the help page, with the link that opens exactly it. */
export type Tutorial = { id: string; title: string; where: string | null; text: string; url: string };
/** One line of "Algo deu errado?": the question people ask, the one-line answer, and the tutorials it points to. */
export type TutorialFaq = { question: string; answer: string; refs: string[] };
export type TutorialCache = { fetchedAt: string; source: string; tutorials: Tutorial[]; faqs: TutorialFaq[] };

const decode = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(li|p)>/gi, ". ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\.(\s*\.)+/g, ".")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Reads the tutorials page (scriptroom.online/tutorials): every `<details class="srt-t" id="sr-pt-t-2.4">` is one tutorial and
 * opens at `<page>#2.4`, the same link the page's "Copiar o link deste tutorial" button copies.
 */
export function parseTutorials(html: string, pageUrl: string, lang = "pt"): TutorialCache {
  const base = pageUrl.split("#")[0]!.split("?")[0]!;
  const tutorials: Tutorial[] = [];
  const block = new RegExp(`<details class="srt-t" id="sr-${lang}-t-([0-9.]+)">([\\s\\S]*?)</details>`, "g");
  for (const m of html.matchAll(block)) {
    const [, id, body] = m as unknown as [string, string, string];
    const title = decode(body.match(/<span class="srt-tit">([\s\S]*?)<\/span>/)?.[1] ?? "");
    const whereRaw = body.match(/<p class="srt-onde">([\s\S]*?)<\/p>/)?.[1] ?? null;
    const where = whereRaw ? decode(whereRaw.replace(/<b>Onde fica<\/b>|<b>Where<\/b>|<b>Dónde está<\/b>/i, "")) : null;
    const corpo = (body.match(/<div class="srt-corpo">([\s\S]*)<\/div>/)?.[1] ?? "")
      .replace(/<p class="srt-onde">[\s\S]*?<\/p>/, "")
      .replace(/<p class="srt-pe">[\s\S]*?<\/p>/, "");
    if (!title) continue;
    tutorials.push({ id, title, where, text: decode(corpo), url: `${base}#${id}` });
  }
  const faqs: TutorialFaq[] = [];
  const section = html.match(new RegExp(`<section id="sr-${lang}-respostas"[\\s\\S]*?</section>`))?.[0] ?? "";
  for (const m of section.matchAll(/<div class="srt-r"><h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p>(?:<p class="srt-ver">([\s\S]*?)<\/p>)?<\/div>/g)) {
    const refs = [...(m[3] ?? "").matchAll(/data-ir="([0-9.]+)"/g)].map((r) => r[1]!);
    faqs.push({ question: decode(m[1]!).replace(/^[“"]|[”"]$/g, ""), answer: decode(m[2]!), refs });
  }
  return { fetchedAt: new Date().toISOString(), source: base, tutorials, faqs };
}

const STOP = new Set(
  "a o e de da do das dos em no na nos nas um uma uns umas que se pra para por com sem eu voce vc tu me te meu minha seu sua isso esse essa este esta ele ela eles elas mas mais ou ja nao sim como onde quando qual quais quero queria fazer faco faz tem ter tenho ta to estou esta estava app aplicativo scriptroom ai la aqui oi ola obrigado obrigada valeu bom dia tarde noite depois antes agora hoje vou vai falo fala falar consigo consegue posso pode preciso coisa tudo nada muito pouco gente".split(" "),
);
/** Lowercase, no accents, a light stem: "gravações" and "gravar" meet at "grava". */
export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t))
    .map((t) => (t.length > 6 ? t.slice(0, 6) : t.replace(/(oes|aes|s)$/, "")));
}

/**
 * The tutorials that best match what the person wrote. Rare words weigh more than common ones ("fundo", "créditos" over
 * "vídeo", "texto"); the "Algo deu errado?" questions weigh most (they are written in the words people use), then the
 * title, the "where", the text. Nothing when the match is weak.
 */
export function findTutorials(cache: TutorialCache, query: string, limit = 3): Array<{ tutorial: Tutorial; faq: TutorialFaq | null; score: number }> {
  const q = [...new Set(tokens(query))];
  if (q.length === 0) return [];
  const idf = idfOf(cache);
  const weigh = (text: string) => {
    const have = new Set(tokens(text));
    return q.reduce((sum, t) => sum + (have.has(t) ? idf.get(t) ?? 0 : 0), 0);
  };
  const scored = new Map<string, { tutorial: Tutorial; faq: TutorialFaq | null; score: number }>();
  for (const t of cache.tutorials) scored.set(t.id, { tutorial: t, faq: null, score: weigh(t.title) * 3 + weigh(t.where ?? "") * 1.5 + weigh(t.text) });
  const bestFaq = new Map<string, number>();
  for (const f of cache.faqs) {
    const s = weigh(f.question) * 4 + weigh(f.answer);
    if (s === 0) continue;
    for (const ref of f.refs) {
      const entry = scored.get(ref);
      if (!entry) continue;
      entry.score += s;
      // The tutorial carries the "Algo deu errado?" line that matched it best.
      if ((bestFaq.get(ref) ?? 0) < s) {
        bestFaq.set(ref, s);
        entry.faq = f;
      }
    }
  }
  return [...scored.values()]
    .filter((e) => e.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((e) => ({ ...e, score: Math.round(e.score * 10) / 10 }));
}

const MIN_SCORE = 12;
const idfMemo = new WeakMap<TutorialCache, Map<string, number>>();
/** How rare each word is across the tutorials and the questions: log(N / documents with the word). */
function idfOf(cache: TutorialCache): Map<string, number> {
  const known = idfMemo.get(cache);
  if (known) return known;
  const docs = [...cache.tutorials.map((t) => `${t.title} ${t.where ?? ""} ${t.text}`), ...cache.faqs.map((f) => `${f.question} ${f.answer}`)];
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(tokens(d))) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = new Map<string, number>();
  for (const [t, n] of df) idf.set(t, Math.log((docs.length + 1) / n));
  idfMemo.set(cache, idf);
  return idf;
}

const cacheMemo = new Map<string, { mtimeMs: number; cache: TutorialCache }>();
/** The cached tutorials, read again only when the file changed. Missing or broken file: null, and the AI goes without. */
export function loadTutorialCache(file: string): TutorialCache | null {
  const full = path.resolve(process.cwd(), file);
  try {
    const { mtimeMs } = fs.statSync(full);
    const memo = cacheMemo.get(full);
    if (memo && memo.mtimeMs === mtimeMs) return memo.cache;
    const cache = JSON.parse(fs.readFileSync(full, "utf8")) as TutorialCache;
    cacheMemo.set(full, { mtimeMs, cache });
    return cache;
  } catch {
    return null;
  }
}

/** Downloads the page and replaces the cache, but only with a page that really has tutorials in it. */
export async function refreshTutorials(url: string, file: string, fetchImpl: typeof fetch = fetch): Promise<{ tutorials: number; faqs: number }> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`tutorials page answered ${res.status}`);
  const cache = parseTutorials(await res.text(), url);
  if (cache.tutorials.length < 10) throw new Error(`tutorials page had only ${cache.tutorials.length} tutorials; cache kept`);
  const full = path.resolve(process.cwd(), file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(`${full}.tmp`, JSON.stringify(cache));
  fs.renameSync(`${full}.tmp`, full);
  return { tutorials: cache.tutorials.length, faqs: cache.faqs.length };
}
