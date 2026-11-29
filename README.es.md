[Português](./README.md) · [English](./README.en.md) · **Español**

# Social Seller — tu vendedor de Instagram, con IA

Un sistema que corre en tu computador y hace el trabajo de un social seller (y de un SDR) en el Instagram de tu
negocio, con tu tono de voz, las 24 horas del día:

- **Atrae:** deja 10 comentarios al día (tú eliges cuántos) en posts recientes de donde circula tu público:
  profesión, fe, familia, dinero, ideas y hasta memes. Antes de escribir, **ve el video** (transcribe lo que se dice y
  lee la pantalla) y comenta lo que se dijo, de un modo que hace que quien lo lee abra tu perfil. Nunca vende ahí. Si
  un post no sirve, otro de la reserva toma su lugar.
- **Recibe:** responde a quien comenta en tus posts (en público y por mensaje directo, con el link), y da la
  bienvenida a quien empieza a seguirte.
- **Conversa:** responde los mensajes directos en minutos, entiende fotos, capturas, audios y videos, resuelve dudas
  con tu base de conocimiento (y el link exacto del tutorial), manda el link de compra en el momento justo, pide una
  recomendación a quien no va a comprar, y lleva cada conversación hasta el final.
- **No deja a nadie esperando:** revisa la bandeja de entrada cada 10 minutos; si tomaste una conversación y no
  respondiste en 2 horas, responde por ti; te avisa en el Mac lo que solo tú puedes decidir.
- **Lo muestra todo** en un panel (en portugués, inglés o español): lo que hizo hoy, quién te está esperando, cada conversación, y cuánto costó la IA
  (en reales y dólares).

Nació en [Scriptroom](https://scriptroom.online), una app de teleprompter, y **no sabe de ningún producto**: todo lo
que es de tu negocio vive en dos archivos de configuración (`config/business.json` y `config/knowledge.md`). El
código es el mismo para cualquier empresa.

## La forma más fácil: deja que una IA lo instale contigo

No necesitas saber programar. Abre [Claude Code](https://claude.com/claude-code) (o Codex) y pega:

> Quiero instalar el social seller de este repositorio para mi negocio: https://github.com/PitterLopes/instagram-social-seller

El archivo [`CLAUDE.md`](./CLAUDE.md) (y el [`AGENTS.md`](./AGENTS.md), para Codex) le enseña a la IA a guiar todo
como una conversación, un paso a la vez:

1. te pregunta por tu negocio y lee tu sitio web;
2. escribe la configuración y la base de conocimiento, y **te muestra los mensajes para que los apruebes**;
3. instala el sistema y crea las claves contigo (sin ver ni escribir nunca tu contraseña);
4. abre el Chrome dedicado para que entres al Instagram del negocio;
5. conecta la API oficial de Meta (para las respuestas en los mensajes directos y en los comentarios);
6. corre en **simulación**, te muestra lo que escribiría la IA, y ajusta hasta que te guste;
7. solo lo enciende de verdad cuando tú lo digas, con pocos mensajes por día al principio.

## Lo que necesitas

- Un **Mac** (recomendado: el sistema corre como servicio y se enciende solo), Windows o Linux, con **Node.js 22** y
  **Google Chrome**.
- Una cuenta **profesional** de Instagram (Business o Creator) de tu negocio.
- Una cuenta en [OpenRouter](https://openrouter.ai), que es donde corre la IA: unos pocos dólares al mes.
- Una cuenta de desarrollador en [Meta for Developers](https://developers.facebook.com) y una en
  [Cloudflare](https://cloudflare.com), ambas gratis.

**Sobre el riesgo:** responder por mensaje directo y en los comentarios usa la API oficial de Meta. Comentar en posts
de otras personas y dar la bienvenida usa tu Chrome, y la automatización del navegador va contra los términos de
Instagram: la cuenta puede ser restringida. El sistema trabaja despacio, en horario laboral, con pocos comentarios
por día, y se detiene solo a la primera señal de restricción.

## Paso a paso (para quien prefiere hacerlo por su cuenta)

El manual completo está en **[SETUP.es.md](./SETUP.es.md)**. En resumen:

```bash
git clone https://github.com/PitterLopes/instagram-social-seller.git social-seller
cd social-seller
npm install
cp .env.example .env
cp config/business.example.json config/business.json
cp config/knowledge.example.md config/knowledge.md
```

Completa los dos archivos de `config/` (el sistema se niega a encender mientras quede un `{{...}}`), pon la clave de
OpenRouter en el `.env`, abre el Chrome dedicado (`scripts/chrome-debug.sh`), configura Meta (sección 5 del SETUP) y
corre `npm run dev`. El panel se abre en http://localhost:3100, en modo simulación.

## Las IAs que usa, y cuánto cuesta

Todo pasa por [OpenRouter](https://openrouter.ai), con una sola clave y un tope de gasto mensual
(`OPENROUTER_MONTHLY_BUDGET_USD`, US$ 20 por defecto: al llegar a él, el sistema se pausa solo). Tres modelos, cada
uno en lo que hace mejor:

| Modelo | Para qué | Variable del `.env` |
|---|---|---|
| DeepSeek V4 Pro | escribir las respuestas por mensaje directo, los comentarios y los recordatorios | `OPENROUTER_MODEL` |
| DeepSeek V4.1 Flash | entender rápido lo que la persona quiso decir | `OPENROUTER_MODEL_FAST` |
| Gemini 3.8 Flash | ver y transcribir videos, escuchar audios, leer fotos y capturas | `OPENROUTER_MODEL_MEDIA` |

**Costo real**, medido en el primer negocio que usa el sistema (noviembre de 2026). El volumen: 10 comentarios al
día en posts del público, unas 40 conversaciones por mensaje directo al mes y todos los comentarios de sus propios
posts respondidos.

| Lo que hace la IA | Costo por uso | Por día | Por mes |
|---|---|---|---|
| Conversar por mensaje directo (entender, responder, recordar) | ~US$ 0,008 por respuesta | US$ 0,10 | US$ 2,90 |
| Responder comentarios en tus posts | ~US$ 0,009 | US$ 0,02 | US$ 0,55 |
| Ver el post antes de comentar (transcribir el video) | ~US$ 0,004 | US$ 0,05 | US$ 1,40 |
| Escribir el comentario en posts del público | ~US$ 0,0015 | US$ 0,02 | US$ 0,60 |
| Ver fotos, audios y videos que llegan por mensaje directo | ~US$ 0,001 | menos de US$ 0,01 | US$ 0,06 |
| **Total** | | **~US$ 0,18** | **~US$ 5,50** |

El costo crece con el volumen de conversaciones: el doble de conversaciones, cerca del doble de la primera línea. El
panel muestra el gasto del mes en reales y dólares, por finalidad, en la página "Custos" ("Costos").

## Lo que protege tu cuenta y a tus clientes

- **Nada inventado:** precio, plazo y funciones solo salen si están en la lista de lo que tú comprobaste; un
  verificador bloquea el resto antes de enviar.
- **Ritmo humano:** pocos comentarios por día, espaciados, en horario laboral; pausas entre páginas.
- **Interruptores de seguridad:** fallas seguidas, pedidos de "para" o cualquier señal de restricción de Instagram lo
  detienen todo.
- **Respeto:** quien dice "no" nunca más recibe nada; nadie recibe dos veces el mismo primer mensaje; tus
  conversaciones personales quedan contigo.
- **Tú tienes el control:** un botón pausa todo; el envío real tiene dos interruptores; lo que solo tú decides
  (reembolsos, alianzas) te espera a ti.

## Para desarrolladores

Next.js + React, TypeScript, SQLite (Drizzle), Playwright sobre el Chrome dedicado (CDP), OpenRouter, API de
Instagram (Graph) y un Cloudflare Worker para los webhooks. `npm run check` corre lint, tipos, pruebas y build;
`npm run simulate` corre el flujo completo con Instagram, IA y API falsos. Arquitectura en
[docs/architecture.md](./docs/architecture.md).

## Licencia y responsabilidad

Úsalo bajo tu propio riesgo, con tu propia cuenta y tus propias claves. El sistema es honesto por diseño (dice quién
es, no inventa, acepta un "no"), pero quien firma cada mensaje eres tú.
