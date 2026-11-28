import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { experimentAssignments, experimentVariants, experiments, leads, messages, type Experiment, type ExperimentVariant } from "@/db/schema";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { Funnel } from "@/features/leads/states";
import type { OpeningVariantConfig } from "@/integrations/openrouter/prompts";
import { pickVariant, reviewExperiment, type VariantStats } from "./assign";
import { audit } from "@/db/queries/events";
import { openingTextsFor, type OpeningAudience } from "./opening-texts";
import type { Language } from "@/features/leads/scoring";

/** One experiment per level of awareness: a reply rate from people who know the word is not comparable with one from people who do not. And one per language: a Chilean reply rate is not a Brazilian one. */
export function openingExperimentName(audience: OpeningAudience, language: Language = "pt"): string {
  return language === "es" ? `opening_fixed_es_${audience}` : `opening_fixed_${audience}`;
}
// The model-written styles ("opening_style_honest") gave way to the approved fixed texts on 2026-10-18.
const RETIRED_EXPERIMENTS = ["opening_style", "opening_style_honest"];

/** The opening experiment of an audience ships with the system: the approved texts, one variable, control included. */
export function ensureOpeningExperiment(db: Db, funnel: Funnel = "customers", audience: OpeningAudience = "cold", language: Language = "pt"): Experiment {
  const variable = openingExperimentName(audience, language);
  // When the business changes language (Brazil → Chile, 2026-11-03), the other language's experiment of this audience ends.
  const otherLanguage = openingExperimentName(audience, language === "es" ? "pt" : "es");
  for (const retired of [...RETIRED_EXPERIMENTS, otherLanguage]) {
    db.update(experiments)
      .set({ status: "concluded", concludedAt: nowIso(), updatedAt: nowIso() })
      .where(and(eq(experiments.variable, retired), eq(experiments.status, "running")))
      .run();
  }
  const existing = db
    .select()
    .from(experiments)
    .where(and(eq(experiments.variable, variable), eq(experiments.funnel, funnel), eq(experiments.status, "running")))
    .get();
  if (existing) return existing;
  const now = nowIso();
  const id = newId();
  db.insert(experiments)
    .values({ id, name: `${audience === "warm" ? "Primeira mensagem: quem comentou em post de teleprompter" : "Primeira mensagem: quem não conhece teleprompter"}${language === "es" ? " (Chile)" : ""}`, variable, funnel, status: "running", explorationShare: 0.2, minSampleSize: 30, createdAt: now, updatedAt: now })
    .run();
  for (const v of openingTextsFor(language)[audience]) {
    const config: OpeningVariantConfig = { style: "fixed", audience, text: v.text };
    db.insert(experimentVariants)
      .values({ id: newId(), experimentId: id, name: v.name, isControl: v.isControl, weight: 1, config: JSON.stringify(config), createdAt: now })
      .run();
  }
  return db.select().from(experiments).where(eq(experiments.id, id)).get()!;
}

export function listExperiments(db: Db): Experiment[] {
  return db.select().from(experiments).all();
}

export function listVariants(db: Db, experimentId: string): ExperimentVariant[] {
  return db.select().from(experimentVariants).where(eq(experimentVariants.experimentId, experimentId)).all();
}

/** Idempotent per lead: the same lead always gets the same variant. */
export function assignVariant(db: Db, experiment: Experiment, leadId: string, random: () => number = Math.random): ExperimentVariant {
  const existing = db
    .select({ variantId: experimentAssignments.variantId })
    .from(experimentAssignments)
    .where(and(eq(experimentAssignments.experimentId, experiment.id), eq(experimentAssignments.leadId, leadId)))
    .get();
  const variants = listVariants(db, experiment.id);
  if (existing) return variants.find((v) => v.id === existing.variantId)!;
  const picked = pickVariant(variants, experiment.explorationShare, random);
  db.insert(experimentAssignments)
    .values({ id: newId(), experimentId: experiment.id, variantId: picked.id, leadId, createdAt: nowIso() })
    .onConflictDoNothing()
    .run();
  return picked;
}

export function variantConfig(variant: ExperimentVariant): OpeningVariantConfig {
  return JSON.parse(variant.config) as OpeningVariantConfig;
}

/** Sent = first DMs actually sent with the variant; replied = the lead has an inbound message; interested = pipeline past replied. */
export function variantStats(db: Db, experimentId: string): VariantStats[] {
  const variants = listVariants(db, experimentId);
  return variants.map((v) => {
    const sent = db
      .select({ count: sql<number>`count(distinct ${messages.leadId})` })
      .from(messages)
      .where(and(eq(messages.variantId, v.id), eq(messages.status, "sent"), eq(messages.direction, "outbound")))
      .get()?.count ?? 0;
    const replied = db
      .select({ count: sql<number>`count(distinct ${leads.id})` })
      .from(leads)
      .innerJoin(messages, and(eq(messages.leadId, leads.id), eq(messages.variantId, v.id), eq(messages.status, "sent")))
      .where(sql`${leads.repliedAt} is not null`)
      .get()?.count ?? 0;
    const interested = db
      .select({ count: sql<number>`count(distinct ${leads.id})` })
      .from(leads)
      .innerJoin(messages, and(eq(messages.leadId, leads.id), eq(messages.variantId, v.id), eq(messages.status, "sent")))
      .where(sql`${leads.pipelineState} in ('interested','whatsapp_handoff','registered','active_customer')`)
      .get()?.count ?? 0;
    return { variantId: v.id, sent, replied, interested, isControl: v.isControl };
  });
}

/** Runs the conservative review and, when it decides, shifts weights gradually. Never concludes on its own. */
export function reviewAndAdjust(db: Db, experiment: Experiment): string {
  const stats = variantStats(db, experiment.id);
  const outcome = reviewExperiment(stats, experiment.minSampleSize);
  if (outcome.decision === "shift_weight") {
    for (const [variantId, weight] of Object.entries(outcome.weights)) {
      db.update(experimentVariants).set({ weight }).where(eq(experimentVariants.id, variantId)).run();
    }
    db.update(experiments).set({ updatedAt: nowIso() }).where(eq(experiments.id, experiment.id)).run();
    audit(db, "ai", "experiment_weights_shifted", experiment.id, { leaderId: outcome.leaderId, weights: outcome.weights, reason: outcome.reason });
  }
  return outcome.reason;
}

export function setExperimentStatus(db: Db, experimentId: string, status: "running" | "paused" | "concluded", winnerVariantId?: string | null): void {
  db.update(experiments)
    .set({ status, winnerVariantId: winnerVariantId ?? null, concludedAt: status === "concluded" ? nowIso() : null, updatedAt: nowIso() })
    .where(eq(experiments.id, experimentId))
    .run();
}
