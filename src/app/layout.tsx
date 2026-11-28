import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { StatusStrip } from "./_components/status-strip";
import { getLocale } from "./_components/locale";
import { setLocaleAction } from "./actions";
import { business } from "@/lib/config";
import { getDb } from "@/db/client";
import { waitingForOwner } from "@/db/queries/today";
import { APP_NAME } from "@/lib/brand";
import { LOCALES, type Locale } from "@/lib/i18n";

const TEXT = {
  pt: {
    description: "Social seller de Instagram: comenta, recebe, conversa e vende, com o dono no controle.",
    nav: { today: "Hoje", conversations: "Conversas", waiting: "Precisa de você", costs: "Custos", settings: "Ajustes", more: "Mais" },
    more: [
      { href: "/jobs", label: "Fila de tarefas", hint: "o que o sistema vai fazer e quando" },
      { href: "/audit", label: "Registro", hint: "tudo o que aconteceu, linha a linha" },
      { href: "/experiments", label: "Experimentos", hint: "testes de texto de abertura" },
    ],
    language: "Idioma do painel",
  },
  en: {
    description: "An Instagram social seller: it comments, welcomes, talks and sells, with the owner in control.",
    nav: { today: "Today", conversations: "Conversations", waiting: "Needs you", costs: "Costs", settings: "Settings", more: "More" },
    more: [
      { href: "/jobs", label: "Task queue", hint: "what the system will do, and when" },
      { href: "/audit", label: "Log", hint: "everything that happened, line by line" },
      { href: "/experiments", label: "Experiments", hint: "opening-message tests" },
    ],
    language: "Panel language",
  },
  es: {
    description: "Un social seller de Instagram: comenta, recibe, conversa y vende, con el dueño al mando.",
    nav: { today: "Hoy", conversations: "Conversaciones", waiting: "Te necesita", costs: "Costos", settings: "Ajustes", more: "Más" },
    more: [
      { href: "/jobs", label: "Cola de tareas", hint: "qué va a hacer el sistema, y cuándo" },
      { href: "/audit", label: "Registro", hint: "todo lo que pasó, línea por línea" },
      { href: "/experiments", label: "Experimentos", hint: "pruebas del mensaje de apertura" },
    ],
    language: "Idioma del panel",
  },
} satisfies Record<Locale, unknown>;

/** The panel carries the name of whichever business this instance sells for. */
function companyName(): string {
  try {
    return business().company.name;
  } catch {
    return "";
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const company = companyName();
  return { title: company ? `${company} · ${APP_NAME}` : APP_NAME, description: TEXT[await getLocale()].description };
}

function waitingCount(): number {
  try {
    return waitingForOwner(getDb(), new Date(Date.now() - 7 * 86_400_000).toISOString(), 99).length;
  } catch {
    return 0;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const t = TEXT[locale];
  const company = companyName();
  const waiting = waitingCount();
  const nav = [
    { href: "/", label: t.nav.today },
    { href: "/leads", label: t.nav.conversations },
    { href: "/exceptions", label: t.nav.waiting },
    { href: "/ai", label: t.nav.costs },
    { href: "/settings", label: t.nav.settings },
  ];
  return (
    <html lang={locale === "pt" ? "pt-BR" : locale}>
      <body className="min-h-screen">
        <header className="border-b border-[var(--line)] bg-[var(--surface)]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <Link href="/" className="text-base font-semibold tracking-tight">
              {company ? `${company} ` : ""}
              <span className="text-[var(--muted)]">{APP_NAME}</span>
            </Link>
            <nav aria-label="Principal" className="flex flex-wrap items-center gap-1 text-sm">
              {nav.map((item) => (
                <Link key={item.href} href={item.href} className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 hover:bg-slate-100">
                  {item.label}
                  {item.href === "/exceptions" && waiting > 0 ? (
                    <span className="rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-white tabular-nums">{waiting}</span>
                  ) : null}
                </Link>
              ))}
              <details className="relative">
                <summary className="cursor-pointer list-none rounded-md px-2.5 py-1 text-[var(--muted)] hover:bg-slate-100">{t.nav.more} ▾</summary>
                <div className="absolute right-0 z-10 mt-1 w-64 rounded-lg border border-[var(--line)] bg-white p-1 shadow-lg">
                  {t.more.map((item) => (
                    <Link key={item.href} href={item.href} className="block rounded-md px-3 py-2 hover:bg-slate-50">
                      <div className="text-sm">{item.label}</div>
                      <div className="text-xs text-[var(--muted)]">{item.hint}</div>
                    </Link>
                  ))}
                </div>
              </details>
            </nav>
            <form action={setLocaleAction} className="ml-auto flex items-center gap-0.5 text-xs" aria-label={t.language}>
              {LOCALES.map((l) => (
                <button
                  key={l}
                  type="submit"
                  name="locale"
                  value={l}
                  aria-pressed={l === locale}
                  className={`rounded px-1.5 py-0.5 font-medium uppercase ${l === locale ? "bg-slate-800 text-white" : "text-[var(--muted)] hover:bg-slate-100"}`}
                >
                  {l}
                </button>
              ))}
            </form>
          </div>
          <StatusStrip locale={locale} />
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
