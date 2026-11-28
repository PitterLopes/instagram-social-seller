import type { BusinessConfig } from "@/lib/config";

export type ProfileSignals = {
  username: string;
  recentPosts?: Array<{ caption: string; postedAt: string | null; kind: "post" | "reel" }> | null;
  fullName?: string | null;
  bio?: string | null;
  category?: string | null;
  followers?: number | null;
  posts?: number | null;
  isBusiness?: boolean | null;
  externalUrl?: string | null;
  location?: string | null;
  recentPostsSummary?: string | null;
  lastPublicPostAt?: string | null;
  /** The profile commented on a post about the product's own subject: it already knows what the product is, so it does not have to look like the audience. */
  warm?: boolean;
};

/** Above this many followers a commenter has a team or an audience of their own; a warm lead is judged on far less than a cold one. */
export const WARM_MAX_FOLLOWERS = 100_000;
/** Below this many posts the account is new, empty or a bot. */
export const WARM_MIN_POSTS = 3;

export type RoleGuess = "owner" | "employee" | "store" | "decision_maker" | "unknown";

export type IcpScore = {
  score: number;
  reasons: string[];
  segment: string | null;
  roleGuess: RoleGuess;
  priority: number;
  qualified: boolean;
};

const COUNCIL_PATTERNS: Array<{ pattern: RegExp; segmentHint: string }> = [
  { pattern: /\bcro[\s-]?\d|\bcro\b/i, segmentHint: "dentista" },
  { pattern: /\boab\b/i, segmentHint: "advogad" },
  { pattern: /\bcrn[\s-]?\d|\bcrn\b/i, segmentHint: "nutricionista" },
  { pattern: /\bcrp[\s-]?\d|\bcrp\b/i, segmentHint: "psic" },
  { pattern: /\bcref\b/i, segmentHint: "personal" },
  { pattern: /\bcreci\b/i, segmentHint: "corretor" },
  { pattern: /\bcrc\b/i, segmentHint: "contador" },
  { pattern: /\bcrm[\s-]?\d|\bcrm\b/i, segmentHint: "médic" },
  { pattern: /\bcrbm\b/i, segmentHint: "estética" },
  // Chile: health professionals show their Superintendencia de Salud registry number.
  { pattern: /\b(rnpi|superintendencia de salud|reg(istro)?\.?\s?sis)\b/i, segmentHint: "salud" },
];

// Portuguese and (Chilean) Spanish forms side by side: the same signals, whichever language the business works in.
const STORE_PATTERNS = /\b(cl[ií]nica|escrit[óo]rio|consult[óo]rio|est[úu]dio|studio|academia|franquia|franquicia|unidades?|equipe|equipo|time de|loja|tienda|sucursal(es)?)\b/i;
const EMPLOYEE_PATTERNS = /\b(estagi[áa]ri[oa]|estudante|estudiante|acad[êe]mic[oa]|residente|recepcionista|assistente|asistente|secret[áa]ri[oa]|aluno|aluna|alumn[oa]|practicante|interno|interna)\b/i;
const TITLE_PATTERNS = /\b(dr\.?|dra\.?|doutor|doutora|doctor|doctora|especialista|fundador|fundadora|ceo|s[óo]cio|s[óo]cia|propriet[áa]ri[oa]|due[ñn][oa])\b/i;
const CONTENT_PATTERNS = /\b(reels?|v[íi]deos?|conte[úu]do|contenido|dicas?|consejos?|tips|youtube|tiktok|podcast)\b/i;
const CTA_PATTERNS = /\b(agende|agendamento|agenda tu|agendar|reserva|reservas|cotiza|cotizaci[óo]n|whatsapp|wa\.me|link na bio|link en (la )?bio|atendimento|atenci[óo]n|consulta|or[çc]amento|presupuesto)\b/i;
const BRAZIL_PATTERNS = /\b(brasil|brazil|sp|rj|mg|rs|pr|sc|ba|pe|ce|go|df|es|s[ãa]o paulo|rio de janeiro|belo horizonte|curitiba|porto alegre|salvador|recife|fortaleza|bras[íi]lia|florian[óo]polis|goi[âa]nia|campinas|manaus|bel[ée]m)\b/i;

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** True when one of the terms appears as a whole word (accents and case ignored); "+56" and "🇨🇱" match as written. */
export function matchesAnyTerm(text: string, terms: string[]): boolean {
  const haystack = normalize(text);
  return terms.some((term) => {
    const t = normalize(term);
    if (!/^[a-z0-9]/.test(t)) return haystack.includes(t);
    return new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}($|[^a-z0-9])`, "i").test(haystack);
  });
}

/** Deterministic ICP score from public signals. The AI only writes messages; qualification is code. */
export function scoreProfile(profile: ProfileSignals, config: BusinessConfig): IcpScore {
  const reasons: string[] = [];
  let score = 0;
  const posts = profile.recentPosts ?? [];
  const postsText = posts.map((p) => p.caption).join(" \n ");
  const haystack = normalize([profile.fullName, profile.bio, profile.category, profile.recentPostsSummary, postsText, profile.username].filter(Boolean).join(" \n "));

  // The target is whoever already makes content (or is trying to), so content activity is the strongest signal.
  const reels = posts.filter((p) => p.kind === "reel").length;
  if (posts.length === 0) {
    score -= 40;
    reasons.push("no public post could be read");
  } else {
    score += 15;
    reasons.push(`${posts.length} recent post(s) read`);
    if (reels > 0) {
      score += 15;
      reasons.push(`${reels} reel(s) among them: records video`);
    }
    const spoken = posts.filter((p) => /\b(v[ií]deo|reels?|grav(ei|ando|o)|grab(é|e|ando|o)|dica|consejo|explic|hoje eu|hoy les|voc[êe] sabia|sab[ií]as|comenta)\b/i.test(p.caption)).length;
    if (spoken > 0) {
      score += 10;
      reasons.push("captions sound like someone talking to an audience");
    }
    const newest = posts.map((p) => p.postedAt).filter((d): d is string => Boolean(d)).sort().reverse()[0];
    if (newest) {
      const days = (Date.now() - new Date(newest).getTime()) / 86_400_000;
      if (days <= 14) {
        score += 10;
        reasons.push("posted in the last 2 weeks");
      } else if (days > 45) {
        score -= 15;
        reasons.push("last post older than 45 days");
      }
    }
  }

  const matchedKeywords = config.icp.keywords.filter((k) => haystack.includes(normalize(k)));
  if (matchedKeywords.length > 0) {
    score += Math.min(10 + matchedKeywords.length * 10, 35);
    reasons.push(`keywords: ${matchedKeywords.slice(0, 4).join(", ")}`);
  }

  const segment = guessSegment(haystack, config);
  if (segment) {
    score += 15;
    reasons.push(`segment: ${segment}`);
  }

  const councils = COUNCIL_PATTERNS.filter((c) => c.pattern.test(profile.bio ?? ""));
  if (councils.length > 0) {
    score += 15;
    reasons.push("professional council number in bio");
  }

  if (profile.isBusiness) {
    score += 5;
    reasons.push("business or creator account");
  }
  if (profile.category) {
    score += 5;
    reasons.push(`category: ${profile.category}`);
  }

  const followers = profile.followers ?? null;
  let tooBig = false;
  if (followers !== null) {
    const { min, max } = config.icp.followerRange;
    if (followers >= min && followers <= max) {
      score += 10;
      reasons.push(`followers in range (${followers})`);
    } else if (followers > max) {
      // Above the range the person has a team or an agency; the app competes with people, not with a blank page.
      tooBig = true;
      score -= 40;
      reasons.push(`too many followers for the target (${followers} > ${max})`);
    } else {
      score -= 20;
      reasons.push(`followers below range (${followers})`);
    }
  }

  if (CONTENT_PATTERNS.test(haystack)) {
    score += 10;
    reasons.push("talks about video content");
  }
  if (CTA_PATTERNS.test(haystack)) {
    score += 5;
    reasons.push("has a call to action for clients");
  }
  if ((profile.posts ?? 0) >= 12) {
    score += 5;
    reasons.push("publishes regularly");
  }
  if (posts.length === 0 && profile.lastPublicPostAt) {
    const days = (Date.now() - new Date(profile.lastPublicPostAt).getTime()) / 86_400_000;
    if (days > 60) {
      score -= 25;
      reasons.push("no public post in 60 days");
    }
  }
  // The business can demand an active video creator: a reel among the latest posts, and a post that is recent.
  const newestPost = posts.map((p) => p.postedAt).filter((d): d is string => Boolean(d)).sort().reverse()[0] ?? profile.lastPublicPostAt ?? null;
  const noReel = config.icp.requireReel && reels === 0;
  if (noReel) reasons.push("no reel among the latest posts: does not record video now");
  const maxDays = config.icp.maxDaysSinceLastPost;
  const stale = maxDays !== null && (!newestPost || (Date.now() - new Date(newestPost).getTime()) / 86_400_000 > maxDays);
  if (stale) reasons.push(newestPost ? `no post in the last ${maxDays} days` : "the date of the latest post could not be read");
  const inactive = noReel || stale;

  // Where the person is. The business may name its places (cities, districts, a phone prefix, a flag); without that,
  // the built-in list is Brazil's. With `requireLocation`, a profile that shows none of them is not a lead.
  const placeTerms = config.icp.locationTerms;
  const placeIn = (text: string | null | undefined): boolean => Boolean(text) && (placeTerms.length > 0 ? matchesAnyTerm(text!, placeTerms) : BRAZIL_PATTERNS.test(text!));
  const placeLabel = placeTerms.length > 0 ? config.icp.geography : "Brazil";
  let located = false;
  if (placeIn(profile.location)) {
    located = true;
    score += 5;
    reasons.push(`location in ${placeLabel}`);
  } else if (placeIn(profile.bio) || placeIn(profile.fullName) || placeIn(profile.category)) {
    located = true;
    score += 3;
    reasons.push(`place from ${placeLabel} in the bio`);
  } else if (placeIn(postsText)) {
    located = true;
    score += 2;
    reasons.push(`place from ${placeLabel} in the captions`);
  }
  const outsideArea = config.icp.requireLocation && !located;
  if (outsideArea) reasons.push(`nothing in the profile places the person in ${placeLabel}`);

  // Hashtag search ignores language: a profile that reads in a language the business does not work in is not a lead.
  const language = guessLanguage(`${profile.bio ?? ""} ${postsText}`);
  const allowed = config.icp.languages.map(languageCode);
  const foreign = language !== "unknown" && !allowed.includes(language);
  if (foreign) {
    score -= 60;
    reasons.push(`bio and captions read as ${LANGUAGE_NAMES[language]}, not ${allowed.map((l) => LANGUAGE_NAMES[l]).join(" or ")}`);
  } else if (language === "en") {
    reasons.push("writes in English");
  }

  // A competitor (someone who makes or sells a teleprompter, script, caption or content tool) is never a lead,
  // however much their profile looks like a creator's. Judged on the bio, the name, the category and the link, not on
  // the captions: a creator who mentions the app she uses is still a lead.
  // The business can name what is outside its audience outright: a clinic for a tool sold to accountants, a phone
  // repair shop for a tool sold to software houses. Read on the card (name, bio, category), like the competitor rule.
  const card = normalize(`${profile.fullName ?? ""} \n ${profile.bio ?? ""} \n ${profile.category ?? ""} \n ${profile.username}`);
  const excludedBy = config.icp.excludeTerms.map(normalize).filter((t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}`, "i").test(card));
  const excluded = excludedBy.length > 0;
  if (excluded) {
    score -= 100;
    reasons.push(`outside the audience: ${excludedBy.slice(0, 3).join(", ")}`);
  }
  const missingKeyword = config.icp.requireKeyword && matchedKeywords.length === 0;
  if (missingKeyword) reasons.push("none of the ICP keywords in the profile");

  const competitor = looksLikeCompetitor(profile, config);
  if (competitor) {
    score -= 100;
    reasons.push("looks like a competitor: makes or sells a content or teleprompter tool");
  }

  const roleGuess = guessRole(profile.bio ?? "", profile.fullName ?? "");
  if (roleGuess === "owner" || roleGuess === "decision_maker") {
    score += 10;
    reasons.push(`role: ${roleGuess}`);
  } else if (roleGuess === "employee") {
    score -= 30;
    reasons.push("looks like an employee or student");
  } else if (roleGuess === "store") {
    score -= 5;
    reasons.push("looks like a business page, not a person");
  }

  if (profile.warm) {
    // Someone who answered a teleprompter post knows the subject: what disqualifies is being a competitor, writing in
    // another language, being a shop or a page, a giant, or an account with nothing in it. Not matching the audience.
    const big = followers !== null && followers > WARM_MAX_FOLLOWERS;
    const empty = (profile.posts ?? posts.length) < WARM_MIN_POSTS;
    const page = roleGuess === "store";
    if (big) reasons.push(`too many followers even for a warm lead (${followers})`);
    if (empty) reasons.push("account with almost no posts");
    if (page) reasons.push("a business page, not a person");
    const warmQualified = !competitor && !foreign && !excluded && !big && !empty && !page && !outsideArea && !inactive;
    reasons.unshift("commented on a post about teleprompters: already knows the subject");
    return {
      score: warmQualified ? Math.max(60, Math.min(100, score + 40)) : Math.max(0, Math.min(100, score)),
      reasons,
      segment,
      roleGuess,
      priority: Math.round(100 + (warmQualified ? 30 : 0) + (profile.lastPublicPostAt ? 2 : 0)),
      qualified: warmQualified,
    };
  }

  const bounded = Math.max(0, Math.min(100, score));
  const priority = Math.round(bounded + (roleGuess === "owner" ? 5 : 0) + (profile.lastPublicPostAt ? 2 : 0));
  return {
    score: bounded,
    reasons,
    segment,
    roleGuess,
    priority,
    // A person who publishes, who is not an employee or a student, and whose profile gave us a real post to talk about.
    qualified: bounded >= 50 && roleGuess !== "employee" && posts.length > 0 && !tooBig && !foreign && !competitor && !excluded && !missingKeyword && !outsideArea && !inactive,
  };
}

export type Language = "pt" | "en" | "es";
export const LANGUAGE_NAMES: Record<Language, string> = { pt: "Portuguese", en: "English", es: "Spanish" };

/** "pt-BR" → "pt", "es-CL" → "es": the configured locale reduced to the language the detector tells apart. */
export function languageCode(locale: string): Language {
  if (locale.startsWith("es")) return "es";
  if (locale.startsWith("en")) return "en";
  return "pt";
}

// Words that tell the languages apart. Portuguese and Spanish share many ("que", "para", "como", "está"), so each
// list keeps only the words the other language does not write: "você/não/muito" against "usted/muy/pero/hoy".
const PT_WORDS = /(?<![\p{L}])(você|voce|vocês|não|nao|com|uma|mais|seu|sua|isso|dente|dentes|treino|hoje|também|tambem|pela|pelo|são|sao|quem|tudo|muito|muita|então|entao|fazer|aqui|meu|minha|nós|ainda|agora|obrigad[oa]|esse|essa|esses|essas|eu|ou|ao|aos|das|nas|na|até|pra|pro|ele|ela|seus|suas|nosso|nossa|vídeo|vídeos)(?![\p{L}])/giu;
const ES_WORDS = /(?<![\p{L}])(usted|ustedes|muy|pero|hoy|también|tambien|aquí|cómo|qué|más|los|las|del|el|y|con|una|nuestro|nuestra|puedes|hacer|desde|cuando|hay|tu|tú|tus|mi|mis|eso|esto|esta|este|estos|ahora|todo|todos|bien|gracias|año|años|mejor|sí)(?![\p{L}])/giu;
const EN_WORDS = /(?<![\p{L}])(the|and|you|your|with|this|that|for|are|have|from|about|what|when|our|how|get|just|more|here)(?![\p{L}])/giu;
// The Spanish words no Portuguese text writes. Only when one of them appears do the shared-looking ones ("todo", "esta",
// "tu", "mi") count as Spanish, so a Brazilian caption with "todo" or "esta" does not turn Spanish.
const ES_ONLY = /(?<![\p{L}])(usted|ustedes|muy|pero|hoy|también|aquí|cómo|qué|más|los|del|nuestro|nuestra|puedes|hacer|desde|cuando|hay|gracias|año|años|y)(?![\p{L}])/giu;

/** The language with clearly more of its own function words; "unknown" when the text is too short or mixed. */
export function guessLanguage(text: string): Language | "unknown" {
  const normalized = text.toLowerCase();
  const pt = (normalized.match(PT_WORDS) ?? []).length;
  const en = (normalized.match(EN_WORDS) ?? []).length;
  const esAll = (normalized.match(ES_WORDS) ?? []).length;
  const esOnly = (normalized.match(ES_ONLY) ?? []).length;
  // Without a single word only Spanish writes, the shared words ("con", "una", "esta", "mi") are Portuguese ones.
  const es = esOnly > 0 ? esAll : 0;
  const total = pt + en + es;
  if (total < 6) return "unknown";
  const ranked = ([["pt", pt], ["en", en], ["es", es]] as Array<[Language, number]>).sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  if (first![1] >= Math.max(second![1] * 2, 1)) return first![0];
  return "unknown";
}

/** True when the text has clearly more English than Portuguese function words (and enough words to tell). */
export function looksForeign(text: string): boolean {
  return guessLanguage(text) === "en";
}

const TOOL_WORDS = /\b(app|apps|aplicativo|aplicativos|software|saas|plataforma|platform|ferramenta|tool|extens[aã]o|extension|startup)\b/i;
const TOOL_SUBJECTS = /\b(teleprompter|prompter|roteiros?|scripts?|script ?writer|legendas?|captions?|edi[cç][aã]o de v[ií]deo|video edit\w*|cria[cç][aã]o de conte[uú]do|content creation|cria(r|dor(es)?) de conte[uú]do|ai video|v[ií]deos? com ia)\b/i;
const TOOL_CALLS = /\b(baixe|download|dispon[ií]vel na|available on|app store|play store|try (it )?free|teste gr[aá]tis|free trial|sign up|cadastre-se)\b/i;
const STORE_LINK = /(apps\.apple\.com|play\.google\.com|onelink\.me|app\.link|testflight\.apple\.com|\.app\/?$)/i;
/** Instagram's own category line, as the profile header shows it (it comes inside the bio text when the category field is empty). */
const PRODUCT_CATEGORY = /^\s*(produto\/servi[cç]o|product\/service|software|aplicativo|app page|p[aá]gina de app|empresa de (tecnologia|software|internet)|(internet|software|technology) company|tecnologia da informa[cç][aã]o|information technology company|marca|brand)\s*$/im;

/** A profile that presents itself as a product (a tool about scripts, captions, teleprompters or content), not as a creator. */
export function looksLikeCompetitor(profile: Pick<ProfileSignals, "bio" | "fullName" | "category" | "externalUrl" | "username">, config?: Pick<BusinessConfig, "icp">): boolean {
  const card = `${profile.fullName ?? ""} \n ${profile.bio ?? ""} \n ${profile.category ?? ""}`;
  // The business says what its competitors sell; without that, the built-in list is the one of a content tool.
  const terms = config?.icp.competitorTerms ?? [];
  const subjects = terms.length > 0 ? new RegExp(`\\b(${terms.map((t) => normalize(t).replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&").replace(/\\s+/g, "\\\\s+")).join("|")})`, "i") : TOOL_SUBJECTS;
  const normalizedCard = terms.length > 0 ? normalize(card) : card;
  const subject = subjects.test(normalizedCard) || subjects.test(terms.length > 0 ? normalize(profile.username) : profile.username);
  if (!subject) return false;
  if (profile.externalUrl && STORE_LINK.test(profile.externalUrl)) return true;
  // A profile Instagram itself files as a product, a brand or a software company, talking about scripts or teleprompters, is a product.
  const productCategory = PRODUCT_CATEGORY.test(profile.category ?? "") || PRODUCT_CATEGORY.test(profile.bio ?? "");
  if (productCategory) return true;
  if (TOOL_WORDS.test(card) && (TOOL_CALLS.test(card) || /\b(software|saas|app|aplicativo|tecnologia|technology|product|produto)\b/i.test(profile.category ?? ""))) return true;
  // "O app que escreve seus roteiros" / "Teleprompter app for creators": the tool word next to the subject, in the bio itself.
  return new RegExp(`${TOOL_WORDS.source}[^.\\n]{0,40}${TOOL_SUBJECTS.source}|${TOOL_SUBJECTS.source}[^.\\n]{0,40}${TOOL_WORDS.source}`, "i").test(profile.bio ?? "") && TOOL_CALLS.test(card);
}

export function guessSegment(haystackNormalized: string, config: BusinessConfig): string | null {
  let best: { segment: string; hits: number } | null = null;
  for (const segment of config.icp.segments) {
    const words = normalize(segment)
      .split(/[\s,]+/)
      .filter((w) => w.length >= 5 && !["profissionais", "pequenos", "pequeno", "proprio", "clinicas", "negocios", "gravam", "video", "atrair", "clientes", "escritorio", "autonomos", "consultorio"].includes(w));
    const hits = words.filter((w) => haystackNormalized.includes(w.replace(/s$/, ""))).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { segment, hits };
  }
  return best?.segment ?? null;
}

export function guessRole(bio: string, fullName: string): RoleGuess {
  const text = `${fullName} ${bio}`;
  if (EMPLOYEE_PATTERNS.test(text)) return "employee";
  const hasCouncil = COUNCIL_PATTERNS.some((c) => c.pattern.test(bio));
  const hasTitle = TITLE_PATTERNS.test(text);
  if (/\b(fundador|fundadora|ceo|s[óo]cio|s[óo]cia|propriet[áa]ri[oa]|diretor|diretora)\b/i.test(text)) return "decision_maker";
  if (hasCouncil || hasTitle) return "owner";
  if (STORE_PATTERNS.test(text)) return "store";
  return "unknown";
}

/** Best hour band to send, from the hour of the lead's last public post (when known). */
export function bestSendWindow(lastPublicPostAt: string | null | undefined, timeZone: string): string | null {
  if (!lastPublicPostAt) return null;
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(lastPublicPostAt)).find((p) => p.type === "hour")?.value ?? "12",
  );
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}
