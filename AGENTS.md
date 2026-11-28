# Instruções para agentes de IA (Codex e outros)

As instruções completas para conduzir a instalação deste repositório estão em [`CLAUDE.md`](./CLAUDE.md). Leia esse
arquivo inteiro antes de agir e siga-o como se tivesse sido escrito para você: a ordem dos passos, as regras que
não se negociam (nunca ver nem digitar senha, nunca pôr chave no chat ou em commit, nunca ligar envio real sem o
"pode ligar" da pessoa) e o mapa do código. Converse no idioma da pessoa (português, inglês ou espanhol), como diz a
seção "Idioma" do `CLAUDE.md`.

> **English:** the full instructions are in `CLAUDE.md` (in Portuguese). Read and follow all of it, and talk to the
> person in their own language; the English manual is `SETUP.en.md`.
>
> **Español:** las instrucciones completas están en `CLAUDE.md` (en portugués). Léelo entero y síguelo, y habla con
> la persona en su idioma; el manual en español es `SETUP.es.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
