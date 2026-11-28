import type { Lead } from "@/db/schema";
import type { BusinessConfig } from "@/lib/config";
import type { Language } from "@/features/leads/scoring";

/** Who is reading: someone who commented on a teleprompter post already knows the word; everyone else may not. */
export type OpeningAudience = "warm" | "cold";

export function audienceOf(lead: Pick<Lead, "source">): OpeningAudience {
  return lead.source === "teleprompter_comments" ? "warm" : "cold";
}

/**
 * The approved first messages (2026-10-18), one set per level of awareness. They are written once, by the owner's
 * choice, and sent as they are: the model only wrote them worse (turns of phrase that are not his, the product taken
 * for the physical device). Every one says the product is an app, and the cold ones explain what the screen does.
 * `{nome}` is the first name, `{dono}` the owner's first name.
 */
export const OPENING_TEXTS: Record<OpeningAudience, Array<{ name: string; isControl: boolean; text: string }>> = {
  warm: [
    {
      name: "Quem comentou: direta",
      isControl: true,
      text: 'Oi, {nome}! Vi que você comentou num post sobre teleprompter. Sou o {dono} e criei um app de teleprompter para iPhone: o roteiro fica na tela enquanto você grava e rola no ritmo da sua voz. É um aplicativo, não um aparelho. Posso te mandar para testar? Um "não" também me ajuda.',
    },
    {
      name: "Quem comentou: explica de leve",
      isControl: false,
      text: "Oi, {nome}! Vi que você comentou num post sobre teleprompter. Caso ainda não use: é o texto ficando na tela enquanto você grava, para ler olhando para a câmera, sem decorar. Eu fiz isso como app para iPhone, o texto rola no ritmo da sua voz. Não é um aparelho, é só o aplicativo. Posso te mandar para testar?",
    },
  ],
  cold: [
    {
      name: "Perfil frio: curta",
      isControl: true,
      text: 'Oi, {nome}! Sou o {dono}. Estou criando um app para iPhone que mostra o seu roteiro na tela enquanto você grava o vídeo, e o texto rola conforme você fala. É um aplicativo, não um aparelho. Posso te mandar para testar? Se não fizer sentido para você, me avisar também ajuda.',
    },
    {
      name: "Perfil frio: explica o problema",
      isControl: false,
      text: "{nome}, sou o {dono}. Criei um app de iPhone para quem grava vídeo e trava ou esquece o que ia falar: o roteiro aparece na tela, perto da câmera, e rola no ritmo da sua voz. Você lê sem decorar e sem desviar o olhar. É só o aplicativo, não precisa de equipamento. Posso te mandar para você testar e me dizer o que achou?",
    },
    {
      name: "Perfil frio: começa com pergunta",
      isControl: false,
      text: 'Oi, {nome}! Você costuma gravar vídeo falando para a câmera? Estou criando um app de iPhone que deixa o roteiro na tela enquanto você grava, rolando no ritmo da sua voz, para não precisar decorar. É um aplicativo, não um aparelho. Se quiser, te mando para testar. E se não fizer sentido, um "não" também me ajuda.',
    },
  ],
};

/**
 * Chile (2026-11-03): the owner's own text, in Chilean Spanish, with the honest "un grupo chico" in place of "5
 * profesionales" (the system writes to many more than five). The same text for both audiences: one approved version,
 * so each experiment is a control alone until he writes a second. `{profissao|tu rubro}` is the profession read on the
 * profile, in the plural ("abogadas", "kinesiólogos"), or "tu rubro" when the profile does not say.
 */
const CHILE_OPENING =
  "¡Hola, {nome}! Soy {dono}, desarrollador de una app de teleprompter para iPhone con IA que crea guiones de venta personalizados para {profissao|tu rubro}. Acabamos de adaptar la IA al mercado chileno y estoy buscando un grupo chico de profesionales chilenos para darles acceso Premium gratis por 3 meses, a cambio de 5 minutos de feedback. ¿Te tinca probarla?";

export const OPENING_TEXTS_ES: Record<OpeningAudience, Array<{ name: string; isControl: boolean; text: string }>> = {
  warm: [{ name: "Chile: Premium 3 meses por feedback", isControl: true, text: CHILE_OPENING }],
  cold: [{ name: "Chile: Premium 3 meses por feedback", isControl: true, text: CHILE_OPENING }],
};

/** The approved texts in the business's language. English-speaking leads of a Portuguese business keep the Portuguese ones, as before. */
export function openingTextsFor(language: Language): Record<OpeningAudience, Array<{ name: string; isControl: boolean; text: string }>> {
  return language === "es" ? OPENING_TEXTS_ES : OPENING_TEXTS;
}

const TITLES = new Set(["dr", "dra", "doutor", "doutora", "doctor", "doctora", "prof", "profa", "professor", "professora", "profesor", "profesora", "mestre", "padre", "pastor", "pastora", "lic", "licenciado", "licenciada", "ps", "psic", "klgo", "klga", "kine", "nut", "abog", "mg", "mgr", "arq", "ing", "tm"]);
// Words that open a business name, not a person's: "Cooperativa Agro", "Studio Bela", "Clínica Dental Sonrisa".
const BUSINESS_WORDS = new Set(["cooperativa", "clinica", "studio", "estudio", "escola", "escuela", "loja", "tienda", "instituto", "grupo", "agencia", "escritorio", "oficina", "consultorio", "consulta", "casa", "espaco", "espacio", "centro", "associacao", "asociacion", "igreja", "iglesia", "ministerio", "oficial", "canal", "rede", "red", "empresa", "banda", "projeto", "proyecto", "pet", "mega", "super", "inmobiliaria", "dental", "salon", "spa", "kinesiologia", "nutricion", "psicologia", "abogados"]);

/**
 * Professions as Chile says them, in the plural the opening uses ("guiones de venta personalizados para abogadas").
 * The feminine plural when the profile writes the feminine form. Most specific first: "corredora de propiedades"
 * before anything else, "terapeuta ocupacional" before "terapeuta".
 */
const PROFESSIONS_ES: Array<{ pattern: RegExp; masculine: string; feminine?: RegExp; femininePlural?: string }> = [
  // The creator market first: an agency, a school or a producer "para dentistas" is the agency, not the dentist.
  { pattern: /\b(escuela|academia|curso|cursos|taller)(s|es)? de (creador(es|as)?|creacion de contenido|contenido|reels|video|videos|oratoria)\b/, masculine: "escuelas de creadores de contenido" },
  { pattern: /\bproductora (audiovisual|de video|de videos)\b|\bproduccion audiovisual\b|\bproductoras audiovisuales\b/, masculine: "productoras audiovisuales" },
  { pattern: /\bvideo ?makers?\b|\bfilm ?makers?\b|\brealizador(a|es|as)? audiovisual(es)?\b|\bvideografo|\bvideografa/, masculine: "videomakers" },
  { pattern: /\bagencia(s)? (de marketing|de contenido|digital|de redes|creativa|de publicidad)\b/, masculine: "agencias de marketing y contenido" },
  { pattern: /\bcommunity managers?\b|\bsocial media( manager)?s?\b/, masculine: "community managers" },
  // The most specific first: a "médica estética" is said as such, not as "médicas"; an "ortodoncista" not as "dentistas".
  { pattern: /\bmedicina estetica\b|\bmedic[oa]s? esteticos?\b|\bmedicas? esteticas?\b/, masculine: "médicos estéticos", feminine: /\bmedicas? esteticas?\b|\bdra\b/, femininePlural: "médicas estéticas" },
  { pattern: /\bcirujan[oa]s? plastic[oa]s?\b|\bcirugia plastica\b/, masculine: "cirujanos plásticos", feminine: /\bcirujanas? plasticas?\b/, femininePlural: "cirujanas plásticas" },
  { pattern: /\bdermatolog[oa]s?\b|\bdermatologia\b/, masculine: "dermatólogos", feminine: /\bdermatologas?\b/, femininePlural: "dermatólogas" },
  { pattern: /\bortodoncistas?\b|\bortodoncia\b/, masculine: "ortodoncistas" },
  { pattern: /\basesor(a|es|as)? inmobiliari[oa]s?\b|\bbroker inmobiliari[oa]\b|\bbienes raices\b|\binversion inmobiliaria\b/, masculine: "asesores inmobiliarios", feminine: /\basesoras? inmobiliarias?\b/, femininePlural: "asesoras inmobiliarias" },
  { pattern: /\b(corredor|corredora|asesor|asesora)(es|as)? de seguros\b/, masculine: "corredores de seguros", feminine: /\b(corredoras?|asesoras?) de seguros\b/, femininePlural: "corredoras de seguros" },
  { pattern: /\basesor(a|es|as)? (financier[oa]s?|de inversiones)\b|\bplanificador(a)? financier[oa]\b|\beducacion financiera\b/, masculine: "asesores financieros", feminine: /\basesoras? (financieras?|de inversiones)\b|\bplanificadora\b/, femininePlural: "asesoras financieras" },
  { pattern: /\bdisenador(a|es|as)? de interiores\b|\binterioristas?\b|\binteriorismo\b/, masculine: "diseñadores de interiores", feminine: /\bdisenadoras? de interiores\b/, femininePlural: "diseñadoras de interiores" },
  { pattern: /\basesor(a|es|as)? tributari[oa]s?\b|\basesoria tributaria\b/, masculine: "asesores tributarios" },
  { pattern: /\b(corredor|corredora)(es|as)? de propiedades\b|\bagente inmobiliari[oa]\b/, masculine: "corredores de propiedades", feminine: /\bcorredoras? de propiedades\b|\bagente inmobiliaria\b/, femininePlural: "corredoras de propiedades" },
  { pattern: /\bkinesiolog[oa]s?\b|\bkinesiologia\b|\bklg[oa]\b/, masculine: "kinesiólogos", feminine: /\bkinesiologas?\b|\bklga\b/, femininePlural: "kinesiólogas" },
  { pattern: /\bfonoaudiolog[oa]s?\b/, masculine: "fonoaudiólogos", feminine: /\bfonoaudiologas?\b/, femininePlural: "fonoaudiólogas" },
  { pattern: /\bterapeutas? ocupacional(es)?\b/, masculine: "terapeutas ocupacionales" },
  { pattern: /\bnutricionistas?\b|\bnutriolog[oa]s?\b/, masculine: "nutricionistas" },
  { pattern: /\bpsicolog[oa]s?\b|\bpsicoterapeuta\b/, masculine: "psicólogos", feminine: /\bpsicologas?\b/, femininePlural: "psicólogas" },
  { pattern: /\babogad[oa]s?\b|\babog\b/, masculine: "abogados", feminine: /\babogadas?\b/, femininePlural: "abogadas" },
  { pattern: /\b(odontolog[oa]s?|dentistas?|ortodoncistas?|cirujan[oa]s? dentistas?)\b/, masculine: "dentistas" },
  { pattern: /\bmatronas?\b/, masculine: "matronas" },
  { pattern: /\b(dermatolog[oa]s?|medic[oa]s?|cirujan[oa]s?|pediatras?|ginecolog[oa]s?)\b/, masculine: "médicos", feminine: /\b(dermatologas?|medicas?|cirujanas?|ginecologas?)\b/, femininePlural: "médicas" },
  { pattern: /\bcontador(a|es|as)?\b/, masculine: "contadores", feminine: /\bcontadoras?\b/, femininePlural: "contadoras" },
  { pattern: /\barquitect[oa]s?\b/, masculine: "arquitectos", feminine: /\barquitectas?\b/, femininePlural: "arquitectas" },
  { pattern: /\bpersonal trainers?\b|\bentrenador(a|es|as)? personal(es)?\b/, masculine: "personal trainers" },
  { pattern: /\b(cosmetolog[oa]s?|esteticistas?|estetica facial)\b/, masculine: "cosmetólogas" },
  { pattern: /\bmaquillador(a|es|as)?\b|\bmakeup artist\b/, masculine: "maquilladoras" },
  { pattern: /\bveterinari[oa]s?\b/, masculine: "veterinarios", feminine: /\bveterinarias?\b/, femininePlural: "veterinarias" },
  { pattern: /\bfotograf[oa]s?\b/, masculine: "fotógrafos", feminine: /\bfotografas?\b/, femininePlural: "fotógrafas" },
  { pattern: /\b(creador|creadora)(es|as)? de contenido\b|\bcontent creator\b|\bugc creator\b/, masculine: "creadores de contenido", feminine: /\bcreadoras? de contenido\b/, femininePlural: "creadoras de contenido" },
  { pattern: /\bcoach(es)?\b/, masculine: "coaches" },
  { pattern: /\bconsultor(a|es|as)?\b/, masculine: "consultores", feminine: /\bconsultoras?\b/, femininePlural: "consultoras" },
  { pattern: /\bmentor(a|es|as)?\b/, masculine: "mentores", feminine: /\bmentoras?\b/, femininePlural: "mentoras" },
];

function plain(word: string): string {
  return word.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** The first name when the profile name looks like a person's; null for a business, a handle or anything doubtful (the message then greets without a name). */
export function firstNameOf(lead: Pick<Lead, "fullName" | "roleGuess">): string | null {
  if (lead.roleGuess === "store") return null;
  const words = (lead.fullName ?? "").trim().split(/\s+/).filter(Boolean);
  while (words.length > 0 && TITLES.has(plain(words[0]!).replace(/\.$/, ""))) words.shift();
  const first = words[0];
  if (!first || !/^[\p{L}]{3,15}$/u.test(first)) return null;
  if (BUSINESS_WORDS.has(plain(first))) return null;
  return first.charAt(0).toLocaleUpperCase("pt-BR") + first.slice(1).toLocaleLowerCase("pt-BR");
}

/** The profession on the profile (name, bio, category), as the Spanish opening says it; null when the profile does not say one. */
export function professionOf(lead: Pick<Lead, "fullName" | "bio" | "category">): string | null {
  const card = plain(`${lead.fullName ?? ""} \n ${lead.category ?? ""} \n ${lead.bio ?? ""}`);
  for (const p of PROFESSIONS_ES) {
    if (!p.pattern.test(card)) continue;
    return p.feminine && p.femininePlural && p.feminine.test(card) ? p.femininePlural : p.masculine;
  }
  return null;
}

/** Fills the name, the owner's name and the profession; without a name the greeting stays natural ("Oi!", "Oi, sou o Pitter.", "¡Hola!"). */
export function fillOpening(text: string, name: string | null, config: Pick<BusinessConfig, "owner">, profession: string | null = null): string {
  const owner = config.owner.name.split(/\s+/)[0] ?? config.owner.name;
  const withOwner = text.replaceAll("{dono}", owner).replace(/\{profissao\|([^}]+)\}/g, (_m, fallback: string) => profession ?? fallback);
  if (name) return withOwner.replaceAll("{nome}", name);
  return withOwner.replace(/^\{nome\}, /, "Oi, ").replace(", {nome}", "");
}
