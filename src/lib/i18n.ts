/**
 * The panel in Portuguese, English or Spanish. Pure module (no Next.js imports), so pages, the worker and the tests can
 * all use it. Portuguese stays the source: the maps in labels.ts are the Portuguese ones.
 */
import type { BusinessConfig } from "./config";
import { CHANNEL_LABELS, EVENT_LABELS, EXCEPTION_LABELS, FUNNEL_LABELS, INTENT_LABELS, JOB_STATUS_LABELS, JOB_TYPE_LABELS, MESSAGE_STATUS_LABELS, PIPELINE_LABELS, plainNotice } from "./labels";

export type Locale = "pt" | "en" | "es";
export const LOCALES: readonly Locale[] = ["pt", "en", "es"];
export const LOCALE_NAMES: Record<Locale, string> = { pt: "Português", en: "English", es: "Español" };
export const LOCALE_COOKIE = "panel_lang";
const INTL: Record<Locale, string> = { pt: "pt-BR", en: "en-US", es: "es-419" };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** The business's own language (the first of icp.languages): what the panel opens in until someone picks another. */
export function businessLocale(config: Pick<BusinessConfig, "icp"> | null): Locale {
  const first = config?.icp.languages[0] ?? "pt-BR";
  return first.startsWith("es") ? "es" : first.startsWith("en") ? "en" : "pt";
}

type Map = Record<string, string>;
export type Labels = { pipeline: Map; channel: Map; intent: Map; jobType: Map; jobStatus: Map; exception: Map; messageStatus: Map; event: Map; funnel: Map };

const EN: Labels = {
  pipeline: { discovered: "Found", qualified: "Qualified", contacted: "Contacted", replied: "Replied", interested: "Interested", whatsapp_handoff: "Sent to WhatsApp", registered: "Signed up", active_customer: "Customer", joined_affiliate_group: "Joined the group", active_affiliate: "Active affiliate", generated_customer: "Brought a customer", closed: "Closed" },
  channel: { browser_contact_pending: "First message pending", browser_contact_sent: "First message sent", waiting_inbound_reply: "Waiting for a reply", api_eligible: "Ready for the API", api_active: "Talking through the API", api_window_closed: "API window closed", human_review_required: "Needs you", do_not_contact: "Do not contact", blocked: "Blocked", completed: "Done" },
  intent: { interested: "Interested", asked_info: "Asked for information", asked_pricing: "Asked the price", wants_whatsapp: "Wants to talk to someone", not_the_owner: "Not the decision maker", will_forward: "Will pass it on", objection: "Objection", not_interested: "Not interested", opt_out: "Asked to stop", ambiguous: "Unclear", needs_human: "Needs a person" },
  jobType: { discover_profiles: "Find profiles", enrich_and_score: "Read and score a profile", send_first_dm: "Send a first message", process_inbound: "Handle a reply", handle_comment: "Answer a comment", check_echo: "Check a message the account sent", sweep_inbox: "Look for unannounced messages", refresh_tutorials: "Refresh the site's tutorials", send_browser_reply: "Reply through the browser (another app's thread)", plan_post_comments: "Pick posts to comment on", comment_on_post: "Comment on an audience post", check_followers: "Check new followers", welcome_follower: "Welcome a follower", send_api_reply: "Reply through the API", follow_up: "Follow-up", daily_backup: "Daily backup", review_experiments: "Review experiments" },
  jobStatus: { pending: "Queued", running: "Running", done: "Done", failed: "Failed", dead: "Gave up" },
  exception: { job_dead: "A task gave up after several tries", browser_unavailable: "Chrome unavailable", instagram_restriction: "Instagram restriction", circuit_breaker: "Automatic pause", duplicate_send_blocked: "Duplicate send blocked", send_failed: "Sending through the browser failed", claims_guard: "Message stopped by the claims checker", human_review: "Waiting for your reply", comment_from_known_lead: "Someone you already talk to commented", comment_dm_failed: "Meta refused a comment's message", comment_abuse: "Comment that looks like abuse or spam", comment_reply_refused: "Comment reply stopped by the checker", comment_public_reply_failed: "Public comment reply failed", post_comment_failed: "Comment on an audience post failed", api_window_closed: "API window closed", api_not_configured: "Meta API not set up", api_unauthorized: "Meta token refused", channel_ownership: "Wrong channel to send", budget_exceeded: "AI budget reached", relay_unreachable: "Cloudflare inbox down (internet or Cloudflare)" },
  messageStatus: { planned: "Planned", dry_run: "Simulated (not sent)", sent: "Sent", failed: "Failed", received: "Received" },
  event: { discovered: "Profile found", scored: "Profile scored", pipeline_changed: "Changed stage", channel_changed: "Changed channel", opening_written: "AI wrote the opening", opening_refused: "Opening stopped by the checker", first_dm_sent: "First message sent", followed: "Started following the person", first_dm_dry_run: "First message simulated", channel_handoff: "Conversation moved to the API", ig_user_id_linked: "Meta account linked", intent_classified: "Intent read", ai_decision: "AI decision", reply_refused: "Reply stopped by the checker", api_reply_sent: "Reply sent through the API", follow_up_scheduled: "Follow-up scheduled", manual_note: "Note", reply_scheduled: "AI reply queued", reply_cancelled: "Reply cancelled", reply_retry_later: "Reply will try again", new_follower: "Started following the account", welcome_dm_sent: "Got the welcome message", comment_answered: "Comment answered", conversation_adopted: "AI took over the conversation", owner_took_over: "You took over the conversation", ai_took_back: "AI replied for you (you didn't reply in time)", referral_asked: "AI asked for a referral", browser_reply_sent: "Reply sent through Chrome", owner_approved_reply: "Reply approved by you", closed_after_follow_up: "Closed after the reminder" },
  funnel: { customers: "Customers", affiliates: "Affiliates" },
};

const ES: Labels = {
  pipeline: { discovered: "Encontrado", qualified: "Calificado", contacted: "Contactado", replied: "Respondió", interested: "Interesado", whatsapp_handoff: "Derivado a WhatsApp", registered: "Registrado", active_customer: "Cliente", joined_affiliate_group: "Entró al grupo", active_affiliate: "Afiliado activo", generated_customer: "Trajo un cliente", closed: "Cerrado" },
  channel: { browser_contact_pending: "Primer mensaje pendiente", browser_contact_sent: "Primer mensaje enviado", waiting_inbound_reply: "Esperando respuesta", api_eligible: "Listo para la API", api_active: "Conversando por la API", api_window_closed: "Ventana de la API cerrada", human_review_required: "Te necesita", do_not_contact: "No contactar", blocked: "Bloqueado", completed: "Terminado" },
  intent: { interested: "Interesado", asked_info: "Pidió información", asked_pricing: "Preguntó el precio", wants_whatsapp: "Quiere hablar con alguien", not_the_owner: "No es quien decide", will_forward: "Lo va a pasar", objection: "Objeción", not_interested: "Sin interés", opt_out: "Pidió que paren", ambiguous: "Ambiguo", needs_human: "Necesita una persona" },
  jobType: { discover_profiles: "Buscar perfiles", enrich_and_score: "Leer y puntuar un perfil", send_first_dm: "Enviar un primer mensaje", process_inbound: "Procesar una respuesta", handle_comment: "Responder un comentario", check_echo: "Revisar un mensaje enviado por la cuenta", sweep_inbox: "Buscar mensajes sin aviso", refresh_tutorials: "Actualizar los tutoriales del sitio", send_browser_reply: "Responder por el navegador (conversación de otra app)", plan_post_comments: "Elegir posts para comentar", comment_on_post: "Comentar un post del público", check_followers: "Ver seguidores nuevos", welcome_follower: "Dar la bienvenida a un seguidor", send_api_reply: "Responder por la API", follow_up: "Seguimiento", daily_backup: "Respaldo diario", review_experiments: "Revisar experimentos" },
  jobStatus: { pending: "En cola", running: "Corriendo", done: "Terminado", failed: "Falló", dead: "Se rindió" },
  exception: { job_dead: "Una tarea se rindió tras varios intentos", browser_unavailable: "Chrome no disponible", instagram_restriction: "Restricción de Instagram", circuit_breaker: "Pausa automática", duplicate_send_blocked: "Envío duplicado bloqueado", send_failed: "Falló el envío por el navegador", claims_guard: "Mensaje frenado por el verificador de afirmaciones", human_review: "Esperando tu respuesta", comment_from_known_lead: "Comentó alguien con quien ya conversas", comment_dm_failed: "Meta rechazó el mensaje de un comentario", comment_abuse: "Comentario que parece ofensa o spam", comment_reply_refused: "Respuesta a comentario frenada por el verificador", comment_public_reply_failed: "Falló la respuesta pública a un comentario", post_comment_failed: "Falló un comentario en un post del público", api_window_closed: "Ventana de la API cerrada", api_not_configured: "API de Meta sin configurar", api_unauthorized: "Token de Meta rechazado", channel_ownership: "Canal equivocado para enviar", budget_exceeded: "Presupuesto de IA alcanzado", relay_unreachable: "Bandeja de Cloudflare caída (internet o Cloudflare)" },
  messageStatus: { planned: "Planificado", dry_run: "Simulado (no enviado)", sent: "Enviado", failed: "Falló", received: "Recibido" },
  event: { discovered: "Perfil encontrado", scored: "Perfil puntuado", pipeline_changed: "Cambió de etapa", channel_changed: "Cambió de canal", opening_written: "La IA escribió la apertura", opening_refused: "Apertura frenada por el verificador", first_dm_sent: "Primer mensaje enviado", followed: "Empezó a seguir a la persona", first_dm_dry_run: "Primer mensaje simulado", channel_handoff: "La conversación pasó a la API", ig_user_id_linked: "Cuenta de Meta vinculada", intent_classified: "Intención leída", ai_decision: "Decisión de la IA", reply_refused: "Respuesta frenada por el verificador", api_reply_sent: "Respuesta enviada por la API", follow_up_scheduled: "Seguimiento agendado", manual_note: "Nota", reply_scheduled: "Respuesta de la IA en cola", reply_cancelled: "Respuesta cancelada", reply_retry_later: "La respuesta lo intentará de nuevo", new_follower: "Empezó a seguir la cuenta", welcome_dm_sent: "Recibió la bienvenida", comment_answered: "Comentario respondido", conversation_adopted: "La IA tomó la conversación", owner_took_over: "Tomaste la conversación", ai_took_back: "La IA respondió por ti (no respondiste a tiempo)", referral_asked: "La IA pidió una recomendación", browser_reply_sent: "Respuesta enviada por Chrome", owner_approved_reply: "Respuesta aprobada por ti", closed_after_follow_up: "Cerrada tras el recordatorio" },
  funnel: { customers: "Clientes", affiliates: "Afiliados" },
};

const PT: Labels = { pipeline: PIPELINE_LABELS, channel: CHANNEL_LABELS, intent: INTENT_LABELS, jobType: JOB_TYPE_LABELS, jobStatus: JOB_STATUS_LABELS, exception: EXCEPTION_LABELS, messageStatus: MESSAGE_STATUS_LABELS, event: EVENT_LABELS, funnel: FUNNEL_LABELS };

export function labelsFor(locale: Locale): Labels {
  return locale === "en" ? EN : locale === "es" ? ES : PT;
}

/** Dates, relative times and numbers written the way the reader's language writes them. */
export function formatsFor(locale: Locale, timeZone = "America/Sao_Paulo") {
  const tag = INTL[locale];
  const rtf = new Intl.RelativeTimeFormat(tag, { numeric: "auto" });
  return {
    dateTime(iso: string | null | undefined): string {
      if (!iso) return "—";
      return new Intl.DateTimeFormat(tag, { timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
    },
    shortDateTime(iso: string): string {
      return new Intl.DateTimeFormat(tag, { timeZone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
    },
    relative(iso: string | null | undefined, now: Date = new Date()): string {
      if (!iso) return "—";
      const diff = (now.getTime() - new Date(iso).getTime()) / 1000;
      const abs = Math.abs(diff);
      if (abs < 60) return rtf.format(-Math.round(diff), "second");
      if (abs < 3600) return rtf.format(-Math.round(diff / 60), "minute");
      if (abs < 86400) return rtf.format(-Math.round(diff / 3600), "hour");
      return rtf.format(-Math.round(diff / 86400), "day");
    },
    int(value: number): string {
      return new Intl.NumberFormat(tag).format(value);
    },
    percent(value: number): string {
      return new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 1 }).format(value);
    },
    currency(value: number, currency: "BRL" | "USD", decimals = 2): string {
      return new Intl.NumberFormat(tag, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: decimals }).format(value);
    },
  };
}

/**
 * The notices the worker writes are in Portuguese (they are stored as text). The common ones read in the panel's
 * language; anything else shows as written.
 */
export function noticeIn(message: string, locale: Locale): string {
  const pt = plainNotice(message);
  if (locale === "pt") return pt;
  const en = locale === "en";
  const rules: Array<[RegExp, string]> = [
    [/^(@\S+) escreveu de novo, numa conversa que está com você(.*)$/s, en ? "$1 wrote again, in a conversation that is with you$2" : "$1 escribió de nuevo, en una conversación que está contigo$2"],
    [/^(@\S+) escreveu numa conversa que você está levando à mão$/, en ? "$1 wrote in a conversation you are handling yourself" : "$1 escribió en una conversación que llevas tú"],
    [/^(@\S+) espera uma resposta que a IA não conseguiu escrever sem afirmar algo que você não provou(.*)$/s, en ? "$1 is waiting for an answer the AI couldn't write without claiming something you haven't proven$2" : "$1 espera una respuesta que la IA no pudo escribir sin afirmar algo que no has comprobado$2"],
    [/^(@\S+) precisa de resposta sua: (.*)$/s, en ? "$1 needs your reply: $2" : "$1 necesita tu respuesta: $2"],
    [/^A boas-vindas para (@\S+) não saiu \(detalhe técnico: (.*)\)$/s, en ? "The welcome to $1 didn't go out (technical detail: $2)" : "La bienvenida a $1 no salió (detalle técnico: $2)"],
    [/^A primeira mensagem para (@\S+) não saiu \(detalhe técnico: (.*)\)$/s, en ? "The first message to $1 didn't go out (technical detail: $2)" : "El primer mensaje a $1 no salió (detalle técnico: $2)"],
    [/^Caixa de entrada na Cloudflare indisponível: (.*)$/s, en ? "Cloudflare inbox unavailable: $1" : "Bandeja de Cloudflare no disponible: $1"],
    [/^(@\S+) \(já em contato ou fechado\) comentou (.*): responda à mão se fizer sentido\.$/s, en ? "$1 (already in touch or closed) commented $2: reply yourself if it makes sense." : "$1 (ya en contacto o cerrado) comentó $2: responde tú si tiene sentido."],
  ];
  for (const [pattern, replacement] of rules) if (pattern.test(pt)) return pt.replace(pattern, replacement);
  return pt;
}
