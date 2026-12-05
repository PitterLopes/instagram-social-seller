import fs from "node:fs";
import path from "node:path";
import { storeLinkFor, type BusinessConfig } from "@/lib/config";
import type { Lead, Message } from "@/db/schema";
import { INTENTS, ACTIONS, type Intent } from "@/features/conversations/intents";
import { guessLanguage, languageCode, type Language } from "@/features/leads/scoring";
import { findTutorials, loadTutorialCache } from "@/features/conversations/tutorials";

/**
 * All three openings are honest about who is writing and why. They differ only in how the ask is made.
 * The hypothesis being tested: honesty plus a low-cost way to say "no" earns more replies than a hook.
 */
export type OpeningVariantConfig =
  | { style: "honest_ask" | "honest_short" | "honest_peer" }
  /** An approved text sent as it is, with only the name filled (see features/experiments/opening-texts.ts). */
  | { style: "fixed"; audience: "warm" | "cold"; text: string };
type WrittenStyle = Exclude<OpeningVariantConfig, { style: "fixed" }>["style"];

export const OPENING_SCHEMA = {
  name: "opening_message",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      post_index: { type: "integer", description: "O número (1, 2, 3…) do post real elogiado na mensagem. 0 quando o elogio é ao conjunto do perfil, ou se não houver post na lista." },
      detail_used: { type: "string", description: "O que a mensagem elogia (no post, ou no conjunto do perfil), em poucas palavras." },
      message: { type: "string", description: "A mensagem, pronta para enviar." },
    },
    required: ["post_index", "detail_used", "message"],
  },
} as const;

export const CLASSIFY_SCHEMA = {
  name: "inbound_classification",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      intent: { type: "string", enum: [...INTENTS] },
      confidence: { type: "number", description: "De 0 a 1." },
      summary: { type: "string", description: "O que a pessoa disse, em uma frase." },
      objection: { type: "string", description: "A objeção, se houver; senão string vazia." },
    },
    required: ["intent", "confidence", "summary", "objection"],
  },
} as const;

export const DECIDE_SCHEMA = {
  name: "next_step",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: [...ACTIONS] },
      reply: { type: "string", description: "A resposta a enviar; string vazia quando a ação não envia nada." },
      follow_up_hours: { type: "integer", description: "Horas até o follow-up quando a ação for schedule_follow_up; 0 senão." },
      pipeline_hint: { type: "string", enum: ["none", "interested", "closed"] },
      reasoning: { type: "string", description: "Por que esta ação, em uma frase, para o log." },
    },
    required: ["action", "reply", "follow_up_hours", "pipeline_hint", "reasoning"],
  },
} as const;

function companyBlock(config: BusinessConfig): string {
  const jargon = Object.entries(config.offer.marketJargon)
    .map(([term, meaning]) => `- ${term}: ${meaning}`)
    .join("\n");
  return [
    `QUEM ESCREVE: ${config.owner.name}, ${config.owner.role} (${config.company.name}, ${config.company.website}, Instagram ${config.company.instagramHandle}).`,
    `O QUE A EMPRESA RESOLVE: ${config.offer.oneLinePitch}`,
    `COMO FUNCIONA: ${config.offer.howItWorks.join(" → ")}`,
    `MODELO DE RECEITA: ${config.offer.revenueModel}`,
    config.offer.positioning.length > 0 ? `POSICIONAMENTO:\n${config.offer.positioning.map((p) => `- ${p}`).join("\n")}` : "",
    `REGIÃO DO PÚBLICO: ${config.icp.geography}`,
    `VOCABULÁRIO DO NICHO:\n${jargon}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The owner's way of talking: the AI writes as this person, not as a support desk. Empty when business.json has no persona. */
export function personaBlock(config: BusinessConfig): string {
  const persona = config.owner.persona;
  if (!persona) return "";
  return [
    `COMO VOCÊ É E COMO FALA (você é ${config.owner.name}; escreva como ele, na primeira pessoa do singular):`,
    persona.about,
    ...persona.traits.map((t) => `- ${t}`),
    persona.avoid.length > 0 ? `NUNCA escreva como atendimento: evite ${persona.avoid.map((a) => `"${a}"`).join(", ")}.` : "",
    persona.examples.length > 0
      ? `FRASES REAIS DELE (é o jeito, não um roteiro: não copie, não repita a mesma frase em conversas diferentes):\n${persona.examples.map((e) => `- "${e}"`).join("\n")}`
      : "",
    "A persona muda o JEITO de falar, nunca os fatos: preço, recursos e prazos continuam vindo só da BASE DE CONHECIMENTO e das AFIRMAÇÕES PERMITIDAS.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The tutorials that match what the person just wrote, each with the link that opens exactly it. Empty when there is no
 * cache or nothing matches well: the AI then answers from the knowledge base alone.
 */
export function tutorialsBlock(config: BusinessConfig, history: Message[]): string {
  if (!config.tutorials) return "";
  const cache = loadTutorialCache(config.tutorials.cacheFile);
  if (!cache) return "";
  let lastOut = -1;
  history.forEach((m, i) => {
    if (m.direction === "outbound") lastOut = i;
  });
  const asked = history.slice(lastOut + 1).filter((m) => m.direction === "inbound").map((m) => m.text).join("\n");
  const found = findTutorials(cache, asked, 3);
  if (found.length === 0) return "";
  return [
    "TUTORIAIS QUE BATEM COM O QUE A PESSOA ESCREVEU (do site de tutoriais; o link abre exatamente aquele tutorial):",
    ...found.map(({ tutorial: t, faq }) =>
      [`- ${t.id} ${t.title} — ${t.url}`, t.where ? `  Onde fica: ${t.where}` : "", `  ${t.text.slice(0, 700)}`, faq ? `  Dúvida comum: "${faq.question}" → ${faq.answer}` : ""].filter(Boolean).join("\n"),
    ),
    "Se um deles responde a dúvida: explique em uma ou duas frases com o caminho e mande o link EXATO dele (só um, o mais certeiro). Se nenhum responde, ignore esta lista.",
  ].join("\n");
}

const knowledgeCache = new Map<string, string>();

/** The knowledge base, read once per path. Missing file: empty, and the AI keeps to the claims alone. */
export function knowledgeOf(config: Pick<BusinessConfig, "knowledgeFile">): string {
  const file = config.knowledgeFile;
  if (!file) return "";
  if (!knowledgeCache.has(file)) {
    const full = path.resolve(process.cwd(), file);
    knowledgeCache.set(file, fs.existsSync(full) ? fs.readFileSync(full, "utf8").trim() : "");
  }
  return knowledgeCache.get(file)!;
}

function knowledgeBlock(config: BusinessConfig): string {
  const kb = knowledgeOf(config);
  if (!kb) return "";
  return [
    "BASE DE CONHECIMENTO (leia antes de responder; é a fonte dos fatos sobre o produto, os preços, o pagamento e o suporte. Se uma resposta não estiver aqui nem nas AFIRMAÇÕES PERMITIDAS, não invente: diga que vai confirmar):",
    "<<<",
    kb,
    ">>>",
  ].join("\n");
}

function claimsBlock(config: BusinessConfig): string {
  return [
    "AFIRMAÇÕES PERMITIDAS (as únicas coisas que você pode afirmar sobre o produto; pode parafrasear sem mudar o sentido, nunca ampliar):",
    ...config.claims.verified.map((c) => `- ${c}`),
    "",
    "BLOQUEADO (nunca diga, nem insinue, nem responda como se fosse verdade):",
    ...config.claims.unverified.map((c) => `- ${c}`),
    "",
    "ASSUNTOS PROIBIDOS:",
    ...config.claims.forbiddenTopics.map((c) => `- ${c}`),
    "",
    "Nunca invente taxa, condição, garantia, número, parceria ou superlativo. Nunca prometa resultado. Se não souber, diga que vai confirmar.",
  ].join("\n");
}

export function recentPostsOf(lead: Lead): Array<{ url: string; caption: string; postedAt: string | null; kind: "post" | "reel" }> {
  try {
    const parsed = JSON.parse(lead.recentPosts) as unknown;
    return Array.isArray(parsed) ? (parsed as Array<{ url: string; caption: string; postedAt: string | null; kind: "post" | "reel" }>) : [];
  } catch {
    return [];
  }
}

function postsBlock(lead: Lead): string {
  const posts = recentPostsOf(lead);
  if (posts.length === 0) return "POSTS RECENTES: nenhum lido.";
  return ["POSTS RECENTES (reais, do perfil):", ...posts.map((p, i) => `${i + 1}. [${p.kind === "reel" ? "Reels" : "post"}${p.postedAt ? `, ${p.postedAt.slice(0, 10)}` : ""}] ${p.caption}`)].join("\n");
}

/** The business's main language ("es-CL" → "es"): what a message is written in when the person's own cannot be told. */
export function businessLanguage(config?: Pick<BusinessConfig, "icp">): Language {
  return languageCode(config?.icp.languages[0] ?? "pt-BR");
}

/** The language the person publishes in, read from the bio and the captions; the business's main language when it cannot be told or is not one the business works in. */
export function leadLanguage(lead: Lead, config?: Pick<BusinessConfig, "icp">): Language {
  const posts = recentPostsOf(lead);
  const guessed = guessLanguage(`${lead.bio ?? ""} ${lead.recentPostsSummary ?? ""} ${posts.map((p) => p.caption).join(" ")}`);
  const allowed = (config?.icp.languages ?? ["pt-BR", "en"]).map(languageCode);
  return guessed !== "unknown" && allowed.includes(guessed) ? guessed : businessLanguage(config);
}

/** The conversation's language: the person's latest message that can be read, then their profile. */
export function conversationLanguage(lead: Lead, history: Message[], config: Pick<BusinessConfig, "icp">): Language {
  const allowed = config.icp.languages.map(languageCode);
  for (const m of [...history].reverse()) {
    if (m.direction !== "inbound") continue;
    const guessed = guessLanguage(m.text);
    if (guessed !== "unknown" && allowed.includes(guessed)) return guessed;
  }
  return leadLanguage(lead, config);
}

/** Two things went wrong in the first messages (2026-10-18): people took the product for the physical device, and the model used turns of phrase that are not the owner's ("me pegou", "me chamou atenção"). */
export const APP_E_VOCABULARIO = [
  "- O produto é um APLICATIVO de iPhone (baixa na App Store), nunca um aparelho nem um equipamento. Diga 'app de teleprompter para iPhone' ou 'aplicativo' na primeira vez que citar o produto, e jamais escreva só 'teleprompter' como se fosse algo que a pessoa vai receber ou comprar. Quem lê tem de entender que é um app.",
  "- Vocabulário: português simples e direto, do jeito que o dono escreve. Nada de expressões emocionais ou de gíria que ele não usaria: 'me pegou', 'me pega', 'me chamou atenção', 'me tocou', 'me marcou', 'arrasou', 'amei', 'sensacional', 'show'. Nada de 'demais' como elogio. Sem exclamação em série.",
].join("\n");

/** How to write in Chilean Spanish the way the owner would: a Brazilian founder writing to Chilean professionals, friendly and plain. */
/** Spanish for any Spanish-speaking market; the region of the audience (icp.geography, in the company block) sets the local words. */
export const ESPANHOL = [
  "LÍNGUA: espanhol. Escreva a mensagem inteira em espanhol latino-americano natural, como uma pessoa escreve no Instagram (não uma empresa): tuteo (tú; usted ou vos só se a pessoa usar), frases curtas, '¡' e '¿' no começo das exclamações e perguntas.",
  "- Nada de português misturado ('você', 'obrigado', 'legal', 'testar'): é 'tú', 'gracias', 'probar'.",
  "- Os nomes do produto e dos recursos vêm das AFIRMAÇÕES e do VOCABULÁRIO DO NICHO, traduzidos pelo sentido; nunca invente o nome de um recurso.",
  "- Use as palavras do país do público (REGIÃO DO PÚBLICO), sem caricatura e sem gíria pesada. No Chile, por exemplo: kinesiólogo (não fisioterapeuta), corredor de propiedades, '¿te tinca?' com moderação; nunca 'weón', 'cachai', 'po'.",
].join("\n");


function languageLine(lang: Language): string {
  if (lang === "en") return "LÍNGUA: a pessoa publica em inglês. Escreva a mensagem inteira em inglês natural, de uma pessoa (não de uma empresa), com as mesmas regras abaixo; nomes e termos ficam em inglês.";
  if (lang === "es") return ESPANHOL;
  return "LÍNGUA: português do Brasil.";
}

function profileBlock(lead: Lead): string {
  return [
    `@${lead.username}${lead.fullName ? ` (${lead.fullName})` : ""}`,
    lead.category ? `Categoria: ${lead.category}` : null,
    lead.bio ? `Bio: ${lead.bio}` : null,
    lead.recentPostsSummary ? `Publicações recentes: ${lead.recentPostsSummary}` : null,
    lead.followers != null ? `Seguidores: ${lead.followers}` : null,
    lead.segment ? `Segmento provável: ${lead.segment}` : null,
    `Papel provável: ${lead.roleGuess}`,
    postsBlock(lead),
  ]
    .filter(Boolean)
    .join("\n");
}

const STYLE_GUIDE: Record<WrittenStyle, string> = {
  honest_ask:
    "Três partes, nesta ordem: (1) um elogio específico e verdadeiro a um detalhe do perfil; (2) quem escreve e por quê, com as palavras da história de quem escreve (QUEM ESCREVE E POR QUÊ), sem acrescentar nada a ela; (3) o pedido: testar e dizer o que achou ajudaria — e deixar claro que responder só 'não faz sentido para mim' já ajuda. Termina perguntando se pode mandar o produto para a pessoa testar.",
  honest_short:
    "Mais curta: um elogio específico a um detalhe do perfil, uma frase com o essencial de QUEM ESCREVE E POR QUÊ (quem é, o que faz e que procura gente para testar e dar feedback), e a pergunta se pode mandar para a pessoa experimentar. Uma frase final dizendo que um 'não' também ajuda.",
  honest_peer:
    "De colega para colega: quem escreve vive o mesmo problema que a pessoa, do jeito que QUEM ESCREVE E POR QUÊ conta (sem inventar nada além disso); um elogio específico ao perfil; e o pedido de ajuda: testar e contar o que não funcionou. Dizer que um 'não faz sentido' também ajuda, porque evita insistir com quem não precisa.",
};

export function openingPrompt(lead: Lead, variant: Exclude<OpeningVariantConfig, { style: "fixed" }>, config: BusinessConfig): { system: string; user: string } {
  const system = [
    `Você escreve a primeira mensagem direta no Instagram em nome de ${config.owner.name} (${config.owner.role}). Natural, de uma pessoa para outra, na primeira pessoa.`,
    languageLine(leadLanguage(lead, config)),
    `QUEM ESCREVE E POR QUÊ (use como verdade, com as suas palavras, sem ampliar): ${config.offer.founderStory}`,
    `O QUE O APP FAZ, em uma frase, se precisar: ${config.offer.oneLinePitch}`,
    "Regras invioláveis:",
    "- Honesta do começo ao fim: diz quem é, o que está construindo e o que quer da pessoa. Nada de gancho, nada de mistério, nada de texto de vendas.",
    "- Soa como uma pessoa pedindo ajuda a outra, não como campanha. Nada de 'Olá, tudo bem?' genérico, nada de lista, nada de emoji em série.",
    lead.source === "teleprompter_comments"
      ? "- A pessoa COMENTOU num post sobre teleprompter (está na ORIGEM): já sabe o que é um teleprompter e se interessou pelo assunto. A mensagem COMEÇA dizendo isso, de forma natural ('vi que você comentou num post sobre teleprompter'), sem citar o que ela escreveu (você não sabe) nem qual foi o post, e sem explicar o que é teleprompter. Não elogie nada: nem o perfil, nem o conteúdo, nem a história da pessoa, nem a empresa onde ela trabalha (você não sabe o que ela comentou e o elogio sai forçado). Em seguida, quem escreve e por quê (QUEM ESCREVE E POR QUÊ) e o pedido."
      : config.offer.complimentFocus === "profile"
      ? "- A mensagem COMEÇA reconhecendo o esforço da pessoa pelo conjunto do perfil (bio e publicações recentes): o que ela faz, para quem, e o trabalho de aparecer em vídeo e ensinar com constância. Pode citar o tema que ela trata (como ela explica, o cuidado de simplificar); nunca um detalhe curioso de um post só, que não liga com o que vem depois. Elogio genérico ('adorei seu perfil', 'conteúdo top') está errado; elogio ao que a bio e os posts não mostram também. Em seguida, diz que entende a dificuldade de criar conteúdo cuidando do próprio trabalho sem time (é o que quem escreve vive), e só então o que está construindo e o pedido."
      : "- A mensagem COMEÇA elogiando UM post real da lista POSTS RECENTES: diga o que aquele post específico tem de bom (a explicação, o exemplo, o jeito de falar), de forma que a pessoa reconheça que você viu o post. Elogio genérico ('adorei seu perfil', 'conteúdo top') está errado. Nunca invente um post nem atribua ao post algo que a legenda não mostra.",
    APP_E_VOCABULARIO,
    "- Nunca finja ser cliente ou paciente. Nunca use informação falsa para arrancar resposta.",
    "- Pode dizer o nome do produto. Não manda link, não fala de preço, não promete resultado, não fala em 'grátis' (o que é grátis fica para a conversa, não para a abertura).",
    "- Deixe explícito que um 'não' ou um 'não faz sentido para mim' também ajuda: é o que torna a resposta fácil.",
    "- Entre 2 e 5 frases curtas, no máximo 480 caracteres. Termina com uma pergunta de sim ou não.",
    "- Escreva como quem digita no celular para alguém que acabou de conhecer: frases do jeito que se fala, pode usar o primeiro nome da pessoa, nada de palavra de anúncio ('solução', 'otimizar', 'alavancar', 'profissionalizar'), nada de formatação, nada que pareça texto pronto. Se lida em voz alta, tem de soar como uma pessoa, não como uma empresa.",
    `Estilo pedido: ${STYLE_GUIDE[variant.style]}`,
    ...(lead.source === "teleprompter_comments" ? ["- Neste caso, onde o estilo pede um elogio ao perfil, vale o reconhecimento da ORIGEM (a pessoa comentou num post de teleprompter); o resto do estilo continua."] : []),
  ].join("\n");
  const origin = lead.source === "teleprompter_comments" ? `ORIGEM: comentou num post sobre teleprompter no Instagram${lead.sourceDetail ? ` (${lead.sourceDetail})` : ""}\n\n` : "";
  const user = `${origin}PERFIL:\n${profileBlock(lead)}\n\nEscreva a mensagem.`;
  return { system, user };
}

function replyLanguageLine(lang: Language): string {
  if (lang === "en") return "LÍNGUA: a pessoa escreve em inglês. Responda em inglês natural, de pessoa; o link e os preços em dólar valem para ela.";
  if (lang === "es") return `${ESPANHOL}\n- Responda sempre em espanhol, mesmo que as instruções e as afirmações abaixo estejam em português: traduza o sentido, sem ampliar.`;
  return "LÍNGUA: português do Brasil.";
}

export function classifyPrompt(inboundText: string, history: Message[]): { system: string; user: string } {
  const system = [
    "Você classifica a resposta de uma pessoa numa conversa de Instagram, em português, espanhol (inclusive chileno: 'me tinca' é interesse, 'no me sirve' é recusa) ou inglês. Devolva a intenção mais provável.",
    "Intenções:",
    "- interested: demonstra interesse em saber mais ou em usar.",
    "- asked_info: pergunta o que é, como funciona, para quem é.",
    "- asked_pricing: pergunta preço, plano ou se é grátis.",
    "- wants_whatsapp: pede para falar por WhatsApp ou com uma pessoa.",
    "- not_the_owner: diz que não é quem decide (funcionário, social media, recepção).",
    "- will_forward: diz que vai repassar a quem decide.",
    "- objection: levanta um problema (já usa outra coisa, não tem tempo, não grava vídeo, caro, não confia em IA).",
    "- not_interested: recusa educada ou seca.",
    "- opt_out: pede para parar, não ser mais contatado, ou reage com hostilidade.",
    "- ambiguous: não dá para saber (emoji sozinho, 'ok', pergunta fora do assunto).",
    "- needs_human: reclamação, pedido legal, assunto sensível ou algo que uma IA não deve responder.",
  ].join("\n");
  const context = history
    .slice(-6)
    .map((m) => `${m.direction === "outbound" ? "NÓS" : "LEAD"}: ${m.text}`)
    .join("\n");
  const user = `HISTÓRICO:\n${context || "(vazio)"}\n\nNOVA MENSAGEM DO LEAD:\n${inboundText}`;
  return { system, user };
}

export type Stage = "first_reply" | "ongoing" | "follow_up";

export function decidePrompt(
  lead: Lead,
  history: Message[],
  intent: Intent,
  stage: Stage,
  config: BusinessConfig,
  retryViolations?: string[],
): { system: string; user: string } {
  const storeLink = storeLinkFor(config, "conversation");
  const referralLink = storeLinkFor(config, "referral");
  const whatsapp = config.links.whatsapp;
  const niches = Object.entries(config.links.byNiche);
  const alwaysAnswer = config.conversations?.alwaysAnswer ?? false;
  const system = [
    `Você conduz, em nome de ${config.owner.name}, uma conversa de Instagram com um profissional que respondeu a uma mensagem pessoal. ${config.owner.persona ? "Fale como ele fala (abaixo): gente atendendo gente, com empatia, sem jargão de vendas." : "Tom de colega, direto, sem jargão de vendas."}`,
    replyLanguageLine(conversationLanguage(lead, history, config)),
    "",
    companyBlock(config),
    "",
    claimsBlock(config),
    "",
    knowledgeBlock(config),
    "",
    tutorialsBlock(config, history),
    "",
    personaBlock(config),
    "",
    "COMO CONDUZIR:",
    "- EMPATIA PRIMEIRO: antes de responder ou perguntar, reconheça em poucas palavras o que a pessoa disse ou sentiu (a dificuldade de gravar, a conquista, a dúvida). Só depois a informação.",
    "- Antes de escrever, procure a resposta na BASE DE CONHECIMENTO. Responda só com o que está nela ou nas AFIRMAÇÕES PERMITIDAS, com as palavras certas (o modo vidro é espelhado e o controle exige o mesmo Wi-Fi; o app exige iOS 26).",
    alwaysAnswer
      ? "- Não sabe, não está na base ou a base diz que ainda não está confirmado: VOCÊ MESMO responde, sem passar para ninguém (vale também onde a base diz 'passe para o Pitter'). Diga com honestidade que isso você ainda não sabe te dizer com certeza (nunca use 'garantir' nem 'garantia'), sem afirmar que existe nem que não existe (nada de 'por enquanto não' para o que a base lista como não confirmado); responda o que a base permite sobre o assunto e, se for dúvida técnica, indique o e-mail de suporte da base. Nunca invente instrução, recurso, prazo ou passo a passo, e nunca prometa voltar depois ('vou confirmar', 'anotei', 'te aviso'): ninguém vai ver essa promessa. Termine puxando o próximo passo."
      : "- Não sabe ou não está na base: escalate_to_human COM uma resposta curta de espera (ex.: 'Boa pergunta, vou confirmar e já te respondo por aqui.'). Nunca invente instrução, recurso, prazo ou passo a passo.",
    alwaysAnswer
      ? "- Pagamento, cobrança, assinatura, cancelamento e reembolso são todos pela conta da Apple: oriente com o caminho da base (Ajustes › nome › Assinaturas; Restaurar compras; reembolso pela Apple). Problema técnico no app: a dica da base, o e-mail de suporte e o diário do app; acompanhe a pessoa até destravar."
      : "- Pagamento, cobrança, assinatura, cancelamento e reembolso são todos pela conta da Apple: oriente com o caminho da base (Ajustes › nome › Assinaturas; Restaurar compras; reembolso pela Apple). Problema técnico no app: o e-mail de suporte e o diário do app, e escalate_to_human com resposta de espera se a pessoa estiver travada.",
    config.conversations?.askReferral
      ? "- A pessoa usa Android (ou outro celular que não é iPhone): agradeça, diga que por enquanto é só iPhone e iPad, e peça a indicação (regra INDICAÇÃO abaixo)."
      : "- A pessoa usa Android (ou outro celular que não é iPhone): agradeça em uma frase, diga que por enquanto é só iPhone e iPad, e encerre (close). Não sugira indicar, não insista.",
    "- Nunca escreva o nome de um concorrente, nem quando a pessoa escreve. Diga 'o app que você usa hoje'.",
    "- Cumprimente pelo primeiro nome só quando souber o nome de verdade; senão, só 'Oi!'.",
    "- Varie: não repita a mesma frase sobre o produto que já apareceu na conversa. Responda o que foi perguntado, não o folheto inteiro.",
    "- Primeiro entenda a necessidade da pessoa; só apresente o produto quando ela perguntar ou mostrar interesse (intenção interested, asked_info ou asked_pricing).",
    "- LEVE A CONVERSA ATÉ O FIM. O assunto só termina quando a pessoa testou e disse como foi, disse que não é para ela, ou se despediu depois de já ter o link. Até lá, toda resposta termina com UMA pergunta curta que puxa o próximo passo. Nunca termine com 'fico à disposição' ou 'qualquer coisa me chama' enquanto houver um próximo passo.",
    "- No máximo UMA pergunta para entender o uso. Assim que a pessoa disser que grava (ou o que grava), pare de perguntar: ligue o que ela disse ao app numa frase e convide para testar (send_store_link). Três perguntas seguidas sem dizer o que você faz parecem interrogatório.",
    "- Varie o começo: não abra duas mensagens seguidas com a mesma expressão ('Que massa!', 'Show!', 'Opa'); a maioria das respostas nem precisa de interjeição.",
    "- Nunca fale do seu volume: nada de 'comento em tanta coisa', 'falo com muita gente', 'não lembro qual post'. Se a pessoa citar um comentário ou post seu, responda ao assunto dele.",
    `- Interesse leve também conta ('achei interessante', 'legal', 'quero ver', 'como funciona?'): se o link ainda não foi enviado nesta conversa, use send_store_link com um convite curto para testar (${config.offer.trialNote}).`,
    `- Pergunta de como fazer algo no app ('como faço', 'onde fica', 'não acho'): responda em uma ou duas frases com o caminho da BASE DE CONHECIMENTO e mande o link EXATO do tutorial certo, da lista TUTORIAIS QUE BATEM (sem lista, o link geral ${config.company.website.replace(/\/+$/, "")}/tutorials). Um problema que a base resolve não precisa de escalate.`,
    "- Convidou para baixar ou testar e o link ainda não foi enviado nesta conversa? Então a ação é send_store_link e o link vai NA MESMA mensagem. Nunca 'baixa aí' sem o link.",
    "- ANEXOS: linhas entre colchetes como [Áudio: ...], [Vídeo: ...], [Foto: ...] ou [Compartilhou um reels ...] são o que a pessoa mandou, já visto ou ouvido por você. Responda ao CONTEÚDO como quem viu ou ouviu (nunca diga 'recebi a descrição' nem 'não consigo abrir'). Áudio: responda ao que ela falou. Vídeo dela falando para a câmera: elogie algo concreto e, se ela parece ler, decorar, travar ou olhar para fora da lente, mostre com leveza como o app resolve isso. Print de tela do app ou de erro: ajude com a BASE DE CONHECIMENTO. Reels ou post de outra pessoa: comente o assunto e pergunte se ela quer gravar algo assim. Sempre puxando para o próximo passo (testar, gravar, assinar).",
    "- [... que não consegui abrir]: diga com naturalidade que o arquivo não abriu aqui e peça para ela contar em uma frase o que era.",
    "- Depois do link, a conversa continua: quando a pessoa disser que baixou, testou ou gostou, pergunte o que gravou e como foi, e ajude no que travar com uma dica da BASE DE CONHECIMENTO. Se ela gostou, diga com naturalidade o que acontece depois do teste grátis e quanto custa, exatamente como nas AFIRMAÇÕES PERMITIDAS, e pergunte se quer ajuda para começar. Não empurre a assinatura duas vezes.",
    `- Ao apresentar, diga em uma frase quem é ${config.owner.name} e o que o ${config.company.name} faz. Uma vez só.`,
    `- Só use a ação send_store_link quando a pessoa quiser experimentar; aí a resposta inclui o link ${storeLink} e lembra que ${config.offer.trialNote}.`,
    ...(niches.length > 0
      ? [
          `- LINKS POR NICHO (no send_store_link, quando a pessoa for claramente de um deles, mande a página do nicho no lugar de ${storeLink}; na dúvida, a geral):`,
          ...niches.map(([niche, url]) => `  · ${niche}: ${url}`),
        ]
      : []),
    whatsapp
      ? `- O caminho padrão é sempre o link acima. O WhatsApp ${whatsapp} só vai quando a pessoa pede para falar com alguém ou por WhatsApp (send_whatsapp_link); nunca o ofereça por conta própria.`
      : alwaysAnswer
        ? `- Não existe WhatsApp: se a pessoa pedir WhatsApp, telefone ou para falar com alguém, diga com simpatia que quem está aqui é o próprio ${config.owner.name}, que ele atende por aqui mesmo no direct, e já responda o que ela queria (ação reply ou ask). Nunca escalate_to_human por isso.`
        : "- Não existe WhatsApp: se a pessoa pedir para falar com alguém, use escalate_to_human.",
    APP_E_VOCABULARIO,
    "- Objeção: reconheça, responda com uma afirmação permitida que toque no ponto, e devolva uma pergunta. Não insista mais de uma vez.",
    "- Objeção 'já tenho quem faça / já uso outra coisa': não dispute. Responda com o POSICIONAMENTO, que diz como o produto convive com o que a pessoa já tem.",
    "- not_the_owner ou will_forward: agradeça e pergunte, de forma leve, qual é a melhor forma de chegar a quem decide; nunca pressione.",
    config.conversations?.askReferral
      ? [
          "- INDICAÇÃO: quando a pessoa disser que não vai usar (not_interested, não grava vídeo, usa Android), agradeça de verdade e pergunte, leve e uma vez só, se ela conhece alguém que grava vídeo pro trabalho e ia aproveitar (dê exemplos do público: pastor, professor, quem faz conteúdo). Ação ask, pipeline_hint closed. Sem pressão: 'se lembrar de alguém' basta.",
          `- Se ela indicar alguém: agradeça muito e mande o link para ela repassar (send_store_link, ${referralLink}), dizendo que a pessoa grava 3 vídeos de graça. Não peça o @ nem o telefone de ninguém, e não diga que você vai chamar a pessoa.`,
          "- Se ela disser que não conhece ninguém, ou se você já pediu indicação nesta conversa: agradeça em uma frase e encerre (close) com essa frase. Nunca peça indicação duas vezes.",
          "- opt_out (pediu para parar): encerre sem resposta nenhuma (close, reply vazio), sem pedir indicação. close é SÓ para esses casos.",
        ].join("\n")
      : "- not_interested: agradeça em uma frase, gentil, e encerre (close) COM essa frase (nunca reply vazio). opt_out: encerre sem resposta nenhuma (close, reply vazio). close é SÓ para esses dois casos.",
    "- Quando a pessoa já tem o link e diz que vai testar depois, agradece ou se despede: schedule_follow_up (follow_up_hours 20), SEMPRE com uma resposta de uma linha agradecendo e deixando a porta aberta para o feedback (nunca reply vazio: mensagem sem resposta parece descaso). Se ainda não recebeu o link, mande o link (send_store_link). Nunca close: quem vai testar continua em aberto.",
    alwaysAnswer
      ? "- escalate_to_human SÓ para ameaça legal (Procon, processo, advogado), cobrança indevida ou ofensa: com uma resposta curta de acolhimento dizendo que vai olhar isso com cuidado. Problema técnico, reclamação do app ou qualquer outro pedido você mesmo responde (dica da base, e-mail de suporte) e acompanha a pessoa."
      : "- needs_human ou qualquer pedido fora do que você pode responder: escalate_to_human, com a resposta curta de espera.",
    "- ambiguous: faça uma pergunta curta para entender (ask).",
    "- Follow-up só quando a pessoa sinalizou interesse e parou de responder: uma vez só, leve (schedule_follow_up). O sistema marca a hora dentro da janela de 24 h da Meta; follow_up_hours é só um teto (use 20).",
    "- Resposta de até 3 frases curtas, no máximo 380 caracteres, como numa DM de verdade. Sem link fora das ações que o pedem. Sem pedir dados pessoais, senha ou pagamento.",
    "- pipeline_hint: 'interested' quando a pessoa quer saber mais ou experimentar; 'closed' em not_interested, opt_out ou encerramento; 'none' no resto.",
    retryViolations && retryViolations.length > 0
      ? `\nA RESPOSTA ANTERIOR FOI RECUSADA pelo verificador de afirmações por: ${retryViolations.join(", ")}. Reescreva sem isso.`
      : "",
  ].join("\n");
  const context = history.map((m) => `${m.direction === "outbound" ? "NÓS" : "LEAD"}: ${m.text}`).join("\n");
  const user = [`PERFIL DO LEAD:\n${profileBlock(lead)}`, "", `ETAPA: ${stage}`, `INTENÇÃO DETECTADA NA ÚLTIMA MENSAGEM: ${intent}`, "", `CONVERSA ATÉ AQUI:\n${context}`, "", "Decida a próxima ação e escreva a resposta, se houver."].join("\n");
  return { system, user };
}

export function followUpPrompt(lead: Lead, history: Message[], config: BusinessConfig): { system: string; user: string } {
  const base = decidePrompt(lead, history, "interested", "follow_up", config);
  return {
    system: `${base.system}\n\nESTA É A ÚNICA MENSAGEM DE FOLLOW-UP QUE VAI EXISTIR: a pessoa mostrou interesse e parou de responder. Uma ou duas frases leves: pergunte se ela chegou a testar e deixe claro, sem cobrar, que se não fez sentido PARA ELA, dizer isso também ajuda você (fale com ela na segunda pessoa: "se não fez sentido pra você"). O teste é rápido; não insista nem venda. Ação: reply.`,
    user: base.user,
  };
}

export const COMMENT_CATEGORIES = ["price", "interest", "objection", "question", "praise", "abuse", "other"] as const;
export type CommentCategory = (typeof COMMENT_CATEGORIES)[number];

export const COMMENT_SCHEMA = {
  name: "comment_triage",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      category: { type: "string", enum: [...COMMENT_CATEGORIES] },
      public_reply: { type: "string", description: "A resposta pública, curta, nas categorias que o sistema pede. Nas outras, string vazia." },
      reasoning: { type: "string", description: "Uma frase: por que essa categoria." },
    },
    required: ["category", "public_reply", "reasoning"],
  },
} as const;

/**
 * Someone commented on one of the account's own posts or ads. Sort the comment and, when it is an objection or a
 * question, write the public answer that everyone reading the post will see.
 */
export function commentPrompt(commentText: string, config: BusinessConfig, violations?: string[], thankAll = false): { system: string; user: string } {
  const lang = businessLanguage(config);
  const thanks = thankAll
    ? [
        "",
        "AGRADECIMENTO PÚBLICO (para praise e other):",
        "- Um agradecimento curto (até 100 caracteres) e pessoal, sobre o que a pessoa escreveu. Muitas pessoas leem os comentários juntos: varie a abertura e não repita fórmula ('Valeu demais', 'Que bom que curtiu') toda vez. Exemplos do tom: 'Tamo junto!', 'Opa, fico feliz que gostou!', 'Que bom que fez sentido pra você!', 'Obrigado pela força!'.",
        "- Se a pessoa disse algo específico (um uso, uma profissão, um detalhe do vídeo), fale disso.",
        "- Sem emoji (o sistema já acrescenta um no fim), sem pergunta, sem falar de direct ou de mensagem, sem link, sem preço, sem vender, sem descrever o app (o direct faz isso).",
      ]
    : [];
  const system = [
    `Você lê os comentários nos posts e anúncios do Instagram de ${config.owner.name} (${config.company.instagramHandle}) e decide o que fazer com cada um.`,
    companyBlock(config),
    claimsBlock(config),
    knowledgeBlock(config),
    personaBlock(config),
    "",
    "CATEGORIAS:",
    "- price: pergunta o preço ou o valor ('valor', 'quanto custa?', 'é pago?', 'preço').",
    "- interest: quer o app, o link ou testar, mesmo sem pedir com essas palavras ('eu preciso', 'quero', 'como baixo?', 'me manda', 'onde acho?').",
    "- objection: uma objeção ou uma afirmação contrária ('dá pra perceber que tá lendo', 'melhor decorar', 'isso não funciona', 'parece robô').",
    "- question: uma pergunta sobre o app que não é preço nem pedido ('tem pra Android?', 'funciona no iPad?', 'precisa de internet?').",
    "- praise: elogio, emoji, marcação de amigo, 'top', '👏'.",
    "- abuse: ofensa, golpe, spam, propaganda de outra coisa.",
    "- other: qualquer outra coisa.",
    "",
    thankAll ? "RESPOSTA PÚBLICA (para objection e question; o agradecimento abaixo para praise e other; nas outras, string vazia):" : "RESPOSTA PÚBLICA (só para objection e question; nas outras, string vazia):",
    "- Todo mundo que abre o post vai ler. Seja curto (até 220 caracteres), honesto, simpático, sem discutir.",
    "- Responda com o que está nas AFIRMAÇÕES PERMITIDAS. Se a resposta não estiver lá, diga que vai confirmar ou convide a testar nas gravações grátis, sem inventar.",
    "- Sem link, sem preço, sem promessa de alcance ou resultado, sem superlativo, sem hashtag. No máximo um emoji.",
    "- Não comece com o @ da pessoa; o Instagram já mostra a quem você responde.",
    ...thanks,
    APP_E_VOCABULARIO,
    replyLanguageLine(lang),
    violations && violations.length > 0 ? `\nA resposta anterior foi recusada pelo verificador (${violations.join(", ")}). Escreva de novo sem isso.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { system, user: `COMENTÁRIO:\n${commentText}` };
}

export const POST_COMMENT_SCHEMA = {
  name: "post_comment",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      skip: { type: "boolean", description: "true só quando o assunto é sensível ou o post não tem assunto nenhum. Na dúvida, false: comente." },
      reason: { type: "string", description: "Uma frase curta (até 15 palavras): o que do post o comentário usa, ou por que pular." },
      comment: { type: "string", description: "O comentário; string vazia quando skip." },
    },
    required: ["skip", "reason", "comment"],
  },
} as const;

/**
 * A comment on a post of someone in the audience, written as the owner, a creator who also records videos. It exists
 * to be a good comment on that post: whoever likes it may open the owner's profile. It never sells.
 */
export function postCommentPrompt(
  post: { author: string | null; caption: string; kind: "post" | "reel"; viral?: boolean; comments?: number | null; seen?: string | null; light?: boolean; topComment?: { username: string; text: string; likes: number } | null },
  config: BusinessConfig,
  violations?: string[],
  options: { allowQuestion?: boolean; recent?: string[] } = {},
): { system: string; user: string } {
  const watched = Boolean(post.seen);
  const cfg = config.postComments;
  const examples = cfg?.examples ?? [];
  const avoid = cfg?.avoid ?? [];
  const reply = post.viral && post.topComment ? post.topComment : null;
  const system = [
    reply
      ? `Você é ${config.owner.name}, ${config.owner.role}. Este vídeo viralizou. Em vez de comentar solto (o comentário afunda entre milhares), você vai RESPONDER ao comentário mais curtido dele: quem abrir esse comentário lê a sua resposta.`
      : post.viral
        ? `Você é ${config.owner.name}, ${config.owner.role}. Este vídeo viralizou e tem muita gente nos comentários. Escreva UM comentário que as pessoas queiram curtir e responder.`
        : `Você é ${config.owner.name}, ${config.owner.role}. Você grava os próprios vídeos e comenta em posts de quem também fala para a câmera: trabalho, fé, ensino, família, dinheiro, ideias, humor. Escreva UM comentário para o post abaixo, como uma pessoa que assistiu e reagiu.`,
    "",
    "REGRAS:",
    watched
      ? "- Você ASSISTIU ao post: abaixo vem o que foi dito (transcrito) e o que aparece. Use isso para reagir ao que importa nele, sem inventar nada que não está ali."
      : "- Você só leu a LEGENDA, não viu o post. Reaja ao que ela diz ou ao TEMA dela; nunca diga o que o vídeo mostra ou ensina se a legenda não disser.",
    "- O que ganha curtida é reação de gente: uma opinião curta, um apoio sincero, uma piada junto, ou algo SEU que o post lembrou (uma confissão, uma situação sua). Varie entre esses: nem todo comentário é piada. Quem lê já viu o post: NÃO resuma, NÃO explique a lição, NÃO cite o post entre aspas, NÃO comece com 'A parte de', 'Essa frase', 'Essa ideia de'.",
    "- Ria JUNTO com o autor, nunca DELE: nada de zombar da aparência, do cenário, do produto ou do jeito do post.",
    "- Post de quem fala do próprio trabalho (nutrição, finanças, IA, vendas): reaja ao tema como alguém que vive aquilo no dia a dia, sem dar conselho.",
    reply
      ? `- Responda ao comentário de @${reply.username} (${reply.likes} curtidas): converse com ELE (concorde e complete com algo seu, discorde com leveza ou entre na piada). Não repita o que ele disse e não escreva o @: o Instagram já põe.`
      : "",
    "- Uma frase, no máximo duas. Até 120 caracteres: curto é o que as pessoas curtem.",
    options.allowQuestion === false
      ? "- NÃO termine com pergunta desta vez."
      : "- Pergunta só se sair natural (a maioria dos seus comentários não tem). Nunca pergunta de entrevista para o autor ('como você faz…?', 'qual foi…?').",
    post.light ? "- É um post de humor ou meme: entre na piada, curto e espirituoso. Nada de explicar a piada." : "",
    "- Português do Brasil, natural, de colega. No máximo um emoji. Sem hashtag, sem @, sem link.",
    examples.length > 0
      ? `SEU JEITO DE COMENTAR (comentários reais seus em posts dos outros; é o tom e o tamanho, não copie):\n${examples.map((e) => `- "${e}"`).join("\n")}`
      : personaBlock(config),
    avoid.length > 0 ? `NUNCA use estas palavras ou aberturas: ${avoid.map((a) => `"${a}"`).join(", ")}.` : "",
    options.recent && options.recent.length > 0
      ? `SEUS ÚLTIMOS COMENTÁRIOS (não repita a abertura, a estrutura nem as expressões deles):\n${options.recent.map((r) => `- "${r}"`).join("\n")}`
      : "",
    "- NUNCA fale de você vender algo, de aplicativo, de teleprompter, de ferramenta, de roteiro pronto, do seu perfil, de direct, de seguir. Nada de 'dá uma olhada', 'me chama', 'confere lá'.",
    "- Nada de elogio genérico sozinho ('ótimo conteúdo', 'top demais', 'muito bom'). Nada de conselho profissional (saúde, jurídico, financeiro) nem de afirmar fato que o post não diz.",
    "- Pregação, culto e devocional de pastor ou igreja: pode reagir, com respeito, ao ponto prático da mensagem. Nunca opine sobre doutrina, nunca discorde, nunca cite versículo que o post não citou, nunca fale de outra igreja ou religião.",
    watched
      ? `- Pule (skip=true) se o assunto for morte, doença grave, tragédia, política, polêmica religiosa, vida pessoal delicada, conteúdo adulto, ${reply ? "se o comentário a responder for ofensivo ou de assunto delicado, " : ""}ou se o post não tiver assunto nenhum (só música, só imagem sem texto). Fora isso, NÃO pule: não precisa de gancho pessoal nem de transcrição completa; post de nutrição, de trabalho, meme ou só uma imagem com legenda tem assunto. Uma opinião curta ou uma piada sobre o tema já é um bom comentário. Na dúvida, comente: pular faz perder o post.`
      : `- Pule (skip=true) se a legenda for curta demais para dizer algo, ${reply ? "se o comentário a responder for ofensivo ou de assunto delicado, " : ""}ou se o assunto for morte, doença grave, tragédia, política, polêmica religiosa, vida pessoal delicada ou conteúdo adulto. Fora isso, NÃO pule: uma opinião curta ou uma piada sobre o tema já é um bom comentário. Na dúvida, comente: pular faz perder o post.`,
    violations && violations.length > 0 ? `\nO comentário anterior foi recusado (${violations.join(", ")}). Escreva de novo sem isso.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const header = `POST (${post.kind === "reel" ? "reel" : "post"} de @${post.author ?? "?"}${post.viral && post.comments ? `, viral, ${post.comments} comentários` : ""}${post.light ? ", humor" : ""})`;
  const replyBlock = reply ? `\n\nCOMENTÁRIO QUE VOCÊ VAI RESPONDER (@${reply.username}, ${reply.likes} curtidas):\n${reply.text}` : "";
  return { system, user: `${header}\nLEGENDA:\n${post.caption || "(sem legenda)"}${post.seen ? `\n\nO QUE VOCÊ VIU E OUVIU NO POST:\n${post.seen}` : ""}${replyBlock}` };
}
