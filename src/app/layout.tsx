import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { StatusStrip } from "./_components/status-strip";
import { business } from "@/lib/config";
import { getDb } from "@/db/client";
import { waitingForOwner } from "@/db/queries/today";
import { APP_NAME } from "@/lib/brand";

/** The panel carries the name of whichever business this instance sells for. */
function companyName(): string {
  try {
    return business().company.name;
  } catch {
    return "";
  }
}

export function generateMetadata(): Metadata {
  const company = companyName();
  return {
    title: company ? `${company} · ${APP_NAME}` : APP_NAME,
    description: "Social seller de Instagram: comenta, recebe, conversa e vende, com o dono no controle.",
  };
}

const NAV: Array<{ href: string; label: string }> = [
  { href: "/", label: "Hoje" },
  { href: "/leads", label: "Conversas" },
  { href: "/exceptions", label: "Precisa de você" },
  { href: "/ai", label: "Custos" },
  { href: "/settings", label: "Ajustes" },
];

const MORE: Array<{ href: string; label: string; hint: string }> = [
  { href: "/jobs", label: "Fila de tarefas", hint: "o que o sistema vai fazer e quando" },
  { href: "/audit", label: "Registro", hint: "tudo o que aconteceu, linha a linha" },
  { href: "/experiments", label: "Experimentos", hint: "testes de texto de abertura" },
];

function waitingCount(): number {
  try {
    return waitingForOwner(getDb(), new Date(Date.now() - 7 * 86_400_000).toISOString(), 99).length;
  } catch {
    return 0;
  }
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const company = companyName();
  const waiting = waitingCount();
  return (
    <html lang="pt-BR">
      <body className="min-h-screen">
        <header className="border-b border-[var(--line)] bg-[var(--surface)]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <Link href="/" className="text-base font-semibold tracking-tight">
              {company ? `${company} ` : ""}
              <span className="text-[var(--muted)]">{APP_NAME}</span>
            </Link>
            <nav aria-label="Principal" className="flex flex-wrap items-center gap-1 text-sm">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 hover:bg-slate-100">
                  {item.label}
                  {item.href === "/exceptions" && waiting > 0 ? (
                    <span className="rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-white tabular-nums">{waiting}</span>
                  ) : null}
                </Link>
              ))}
              <details className="relative">
                <summary className="cursor-pointer list-none rounded-md px-2.5 py-1 text-[var(--muted)] hover:bg-slate-100">Mais ▾</summary>
                <div className="absolute right-0 z-10 mt-1 w-64 rounded-lg border border-[var(--line)] bg-white p-1 shadow-lg">
                  {MORE.map((item) => (
                    <Link key={item.href} href={item.href} className="block rounded-md px-3 py-2 hover:bg-slate-50">
                      <div className="text-sm">{item.label}</div>
                      <div className="text-xs text-[var(--muted)]">{item.hint}</div>
                    </Link>
                  ))}
                </div>
              </details>
            </nav>
          </div>
          <StatusStrip />
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
