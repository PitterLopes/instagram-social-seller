[Português](./SETUP.md) · [English](./SETUP.en.md) · **Español**

# Social Seller — manual del operador

Este sistema es el vendedor de Instagram de tu negocio, con IA. **Atrae** (comenta en posts recientes y virales de
tu público), **recibe** (responde a quien comenta en tus posts, en público y por mensaje directo, y da la bienvenida
a quien empieza a seguirte), **conversa** por mensaje directo hasta la venta (por la **API oficial de Meta**), y **no
deja a nadie esperando** (revisa la bandeja de entrada, responde cuando tú desapareces, te avisa en el Mac). Corre
solo en tu computador. Nada se sube a ningún servidor, salvo a OpenRouter (la IA), a Meta (la API) y a tu bandeja de
entrada en Cloudflare (los webhooks). Lo que es de tu negocio vive en `config/business.json` y `config/knowledge.md`;
el resto del código no sabe de ningún producto.

**Antes de empezar, el aviso honesto:** las respuestas por mensaje directo y en los comentarios usan la API oficial y
siguen las reglas de Meta. En cambio, comentar en posts de otras personas y dar la bienvenida usa tu Chrome, y la
automatización por la interfaz de Instagram va contra sus términos de uso. El sistema imita el ritmo de una persona y
se detiene solo a la primera señal de restricción, pero la cuenta puede ser limitada. Por eso arranca en **modo
simulación**: nada sale de verdad hasta que tú enciendas cada interruptor, a propósito.

> Si usas Claude Code o Codex, no necesitas leer todo este manual: abre la carpeta ahí y pide que instale el social
> seller. El `CLAUDE.md` guía la conversación paso a paso. Este manual es el mismo camino, a mano.

---

## 1. Lo que necesitas

- macOS, Linux o Windows con **Node.js 22 o más nuevo** (`node -v`).
- **Google Chrome** instalado.
- Una cuenta **Business o Creator** de Instagram, de tu negocio. Es la que comenta y conversa.
- Una clave de **OpenRouter** solo para este proyecto (paso 3).
- Una app en **Meta for Developers** con el producto Instagram y una cuenta en **Cloudflare** (paso 5). Sin ellas,
  el sistema no le responde a nadie.

## 2. Instalar

```bash
git clone https://github.com/PitterLopes/instagram-social-seller.git social-seller
cd social-seller
npm install
cp .env.example .env
cp config/business.example.json config/business.json
cp config/knowledge.example.md config/knowledge.md
```

Los dos archivos de `config/` son **los únicos lugares** con datos reales del negocio, y ninguno de los dos va a
git:
- **`business.json`:** quién escribe y cómo habla (`owner.persona`), la empresa, los links, la oferta, los hechos que
  puedes comprobar (`claims.verified`) y lo que hace cada parte del social seller (sección 2b);
- **`knowledge.md`:** todo lo que necesitaría saber una persona nueva de atención al cliente; la IA lo lee antes de
  cada respuesta.

Reemplaza todos los `{{...}}`: el sistema se niega a encender mientras quede uno. Después de editar, reinicia el
worker.

## 2b. El social seller en el `business.json`

Cada parte se enciende y se apaga por separado; el comentario de cada campo en `src/lib/config.ts` explica los
detalles.

- **`postComments`:** comentarios en posts recientes de tu público, encontrados por los `hashtags`: los de la
  **profesión** de quien compra y los de los temas de su vida (fe, familia, dinero, ideas), nunca los de tu producto.
  Usa de 20 a 40, con los grupos de temas intercalados en la lista: cada día busca los siguientes, y así cubre temas
  distintos. Cada comentario se escribe para ese post, con tu voz, sin vender, sin link y sin el nombre del producto:
  quien lo lee abre tu perfil por curiosidad.
  - `perDay`: empieza con 3 a 5;
  - `viral`: videos con mucha conversación, donde el comentario atrae respuestas. Enciéndelo después de la primera
    semana.
  - `light`: hashtags de humor y memes, con su propio límite diario (`perDay`, 2 por defecto).
  - Antes de escribir, la IA ve el post: el modelo de medios (`OPENROUTER_MODEL_MEDIA`) transcribe el video y lee la
    imagen. Si un post no sirve, el siguiente de la reserva del día toma el mismo horario; si la reserva se acaba y
    faltan comentarios, hace hasta 3 búsquedas extra ese día.
- **`comments`:** quien comenta en **tus** posts.
  - `linkKeywords`: la palabra que piden tus videos ("comenta QUIERO") recibe `dmInterest`, con el link;
  - quien pregunta el precio recibe `dmPrice`;
  - `replyAll`: todo lo demás (elogio, emoji, pregunta) recibe un agradecimiento público y `dmOpening` por mensaje
    directo;
  - `handledElsewhere`: palabras que responde otra automatización. Meta acepta **un** mensaje privado por comentario,
    así que dos automatizaciones con la misma palabra chocan.
- **`followers`:** la bienvenida para quien empieza a seguirte (por Chrome).
- **`conversations`:** los mensajes directos.
  - `adoptInbound`: la IA toma a quien escribe primero;
  - `ownerReplyHours`: pasado ese tiempo sin respuesta tuya en una conversación que tomaste, responde la IA;
  - `askReferral`: pide una recomendación a quien no va a comprar;
  - `competitorNames`: nombres que la IA nunca escribe;
  - `automationTexts`: el comienzo de los mensajes que otra automatización manda desde la cuenta.
- **`tutorials`:** la página de ayuda con un link por tutorial. Se lee una vez al día, y la IA manda el link exacto
  de la duda.
- **`links.campaign`:** el código de campaña de la App Store por canal, para ver de dónde vinieron las descargas y
  las suscripciones.

## 3. La clave de OpenRouter

1. Entra a https://openrouter.ai/settings/keys y crea una clave **nueva, solo para este proyecto** (ponle el nombre
   "Social Seller"). Define un **límite de crédito** en la misma clave (US$ 20 es un buen comienzo).
2. Pégala en el `.env`, en la línea `OPENROUTER_API_KEY=`. Nunca pegues la clave en el chat, en una captura ni en un
   commit.
3. `OPENROUTER_MONTHLY_BUDGET_USD=20` es el tope del mes: al llegar ahí, el sistema **se pausa solo**.

Por qué una clave aparte: el costo de este proyecto aparece por separado en el panel de OpenRouter, y si se filtra
revocas solo esa, sin tocar nada más.

**Qué modelos de IA usa, y por qué.** Son dos, definidos en el `.env` y ya completados en el `.env.example`:

- `OPENROUTER_MODEL=deepseek/deepseek-v4-pro-0813` — escribe el primer mensaje y decide cada respuesta de la
  conversación. Se eligió porque escribe bien en portugués, respeta la estructura pedida (elogio real, quién escribe,
  el pedido, el "no" también ayuda) y cuesta centavos: una apertura sale por menos de US$ 0,01.
- `OPENROUTER_MODEL_FAST=deepseek/deepseek-v4.1-flash` — clasifica la intención de cada respuesta recibida
  (interesado, pidió precio, no es quien decide, pidió que pararan…). Tarea simple, modelo barato y rápido.

Con 10 mensajes por día y las conversaciones que generan, el gasto ronda **US$ 1 a 3 al mes**. El tope
`OPENROUTER_MONTHLY_BUDGET_USD` pausa el sistema si se pasa. El razonamiento ("thinking") de los modelos queda
apagado a propósito: encendido, DeepSeek se pasa del tamaño de respuesta y se pone lento.

Puedes cambiar cualquiera de los dos por otro modelo de OpenRouter con solo cambiar la línea en el `.env` (por
ejemplo `anthropic/claude-sonnet-5-5` para la escritura, más caro y un poco mejor en los matices). Lo que no cambia:
el verificador de afirmaciones corre sobre el texto de cualquier modelo, así que un modelo "demasiado creativo" solo
genera más rechazos y revisiones humanas, no mensajes equivocados. Si lo cambias, corre una semana en simulación y lee
los mensajes en el panel antes de encender el envío real.

## 4. El Chrome con perfil dedicado (comentarios y bienvenidas)

La API de Meta no comenta en posts de otras personas ni abre una conversación con quien nunca escribió. Eso sale por
tu Chrome, en una **ventana aparte**, con un **perfil aparte** del tuyo personal (Chrome 136+ lo exige para abrir el
puerto de depuración).

macOS / Linux:

```bash
./scripts/chrome-debug.sh
```

Windows (PowerShell):

```powershell
.\scripts\chrome-debug.ps1
```

El script abre Chrome con el perfil en `.chrome-profile/` y el puerto de depuración en `127.0.0.1:9222`. En la
ventana que se abre, **entra a Instagram una vez** con la cuenta del negocio. El sistema abre su propia pestaña,
escribe y cierra la pestaña; nunca toma tu mouse ni tu teclado.

Después del login, `CHROME_HEADLESS=true` en el `.env` hace que ese Chrome corra **sin ventana**: nunca aparece ni te
roba el foco mientras trabajas. Para volver a entrar a Instagram (o responder un desafío de seguridad),
`scripts/chrome-login.sh <nome>` abre la ventana y, cuando la cierras, el Chrome invisible vuelve solo.

> **Seguridad:** el puerto de depuración da control total sobre esa sesión abierta. Queda en `127.0.0.1`, nunca en
> `0.0.0.0`, y nunca en una máquina compartida. Si Chrome no está abierto, el sistema **no** abre otro: registra
> "Chrome indisponível" ("Chrome no disponible") y pausa la fila del navegador.

## 5. La API oficial de Meta (los mensajes directos y los comentarios)

Sin esta parte, el sistema no le responde a nadie: cada mensaje y cada comentario va a **"Precisa de você"** ("Te
necesita") en el panel, y tú respondes a mano. Con ella, la IA responde sola dentro de las reglas. Toma una hora, y
la mayor parte es hacer clic en Meta for Developers. Nada de esto le pide tu contraseña a nadie: quien inicia sesión
eres tú, en tu navegador.

> Los nombres de botones y menús de Meta e Instagram que aparecen abajo están en español; según el idioma de tu
> cuenta pueden variar un poco.

1. **La bandeja de entrada en Cloudflare** (carpeta `relay/`): Meta exige una URL pública para entregar los
   mensajes, y esta es un Worker pequeño que los guarda hasta que tu computador los busca (funciona con el computador
   apagado; los eventos esperan hasta 14 días). Con una cuenta en Cloudflare: `cd relay && npm install && npx
   wrangler login && npx wrangler deploy --name <um-nome-seu>-inbox`. Genera dos secretos largos y guárdalos en el
   Worker y en el `.env`: `npx wrangler secret put VERIFY_TOKEN` (= `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` en el `.env`) y
   `npx wrangler secret put RELAY_TOKEN` (= `RELAY_TOKEN`). `RELAY_URL` en el `.env` es la URL que imprimió el
   deploy. El tercer secreto, `APP_SECRET`, viene del paso 3.
2. **La app en Meta for Developers:** "Crear app", caso de uso **"Administrar mensajes y contenido en Instagram"**,
   conectada al portafolio comercial de tu negocio (si el portafolio ya tiene la verificación de la empresa, mejor:
   es la que habilita el uso de verdad). En la página del caso de uso, pestaña "Configuración de la API con inicio de
   sesión de Instagram": **"Add all required permissions"** (`instagram_business_basic`,
   `instagram_business_manage_comments`, `instagram_business_manage_messages`).
3. **La clave secreta** ("Clave secreta de la app de Instagram" › Mostrar): cópiala en `INSTAGRAM_APP_SECRET` en el
   `.env` y en el Worker (`npx wrangler secret put APP_SECRET` dentro de `relay/`). Con ella el Worker comprueba que
   cada mensaje viene de verdad de Meta.
4. **El webhook:** en la sección "3. Configurar webhooks", URL de devolución de llamada `<RELAY_URL>/webhook` y el
   verify token del paso 1; "Verificar y guardar". Suscríbete a los campos **`messages`** (los mensajes directos) y
   **`comments`** (los comentarios en tus posts); el resto se ignora.
5. **La cuenta como evaluadora:** en "Roles de la app" › "Agregar personas" › **Evaluador de Instagram**, el @ de tu
   negocio. La invitación se acepta **en Instagram**, con la sesión iniciada en la cuenta del negocio (sirve el
   Chrome dedicado del paso 4): Configuración › Apps y sitios web › Invitaciones de evaluador › Aceptar.
6. **El inicio de sesión de la empresa:** en la sección "4. Configurar el inicio de sesión para empresas de
   Instagram" › Configurar, URL de redireccionamiento `<RELAY_URL>/oauth`. Guardar.
7. **El token, sin ventana emergente y sin contraseña.** Abre, en el Chrome dedicado (ya con la sesión iniciada en la
   cuenta del negocio), esta URL, cambiando `<ID>` por el "Identificador de la app de Instagram" de la página del
   caso de uso:
   `https://www.instagram.com/oauth/authorize?client_id=<ID>&redirect_uri=<RELAY_URL>/oauth&response_type=code&scope=instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments`
   Haz clic en "Permitir". La página de vuelta (un 404 del Worker, es normal) tiene `?code=...` en la dirección: ese
   código vale una sola vez y se cambia por un token de corta duración en
   `POST https://api.instagram.com/oauth/access_token` (`client_id`, `client_secret`, `grant_type=authorization_code`,
   `redirect_uri`, `code`) y ese por uno de 60 días en
   `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=...&access_token=...`.
   Guarda el de 60 días en `INSTAGRAM_PAGE_ACCESS_TOKEN`. Obtén el id de la cuenta en
   `GET https://graph.instagram.com/v26.0/me?fields=id,user_id,username&access_token=...` y guarda el **`user_id`** en
   `INSTAGRAM_BUSINESS_ACCOUNT_ID`. Por último, suscribe la cuenta a los mensajes:
   `POST https://graph.instagram.com/v26.0/me/subscribed_apps?subscribed_fields=messages,comments&access_token=...`.
   (Alternativa: el botón "Agregar cuenta" › "Generar token" de la misma página hace lo mismo con una ventana
   emergente, que Chrome tiene que permitir, y pide ahí el inicio de sesión de la cuenta del negocio.) **El token
   vence en 60 días:** antes de eso, renuévalo con
   `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...` y cámbialo en
   el `.env`.
8. **Publicar la app** (menú "Publicar"): Meta solo entrega webhooks a una app publicada. Para publicarla exige, en
   Configuración › Básica, un ícono de 1024×1024, la URL de la política de privacidad, una categoría y la URL de
   eliminación de datos. Si dice que la "URL de la política no es válida", revisa en el Depurador de contenido
   compartido (Herramientas): puede que su rastreador haya recibido un 429 de tu sitio; "Volver a extraer" suele
   resolverlo.
9. **Prueba:** en la sección del webhook, "Probar" en el campo `messages` › "Enviar al servidor".
   `GET <RELAY_URL>/health` muestra `total: 1`, y el worker local recoge el evento en la siguiente pasada (lo
   descarta porque no es un lead: está bien).

**No hace falta pedirle a Meta la "revisión de la app"** para conversar con tus leads: con la cuenta del negocio como
evaluadora, la app publicada y el portafolio verificado, las respuestas salen por la API. La revisión solo sería
necesaria para ofrecer el servicio a otras empresas (modo "Tech Provider", irreversible).

## 6. Correr

Un comando levanta el panel y el worker:

```bash
npm run dev
```

Panel en **http://localhost:3100**, en la página **"Hoje"** ("Hoy"). La franja de arriba dice el estado:
"Funcionando", "Simulação" ("Simulación") y el gasto de IA del mes, en reales y dólares. El worker agenda el día
solo:
- los comentarios en posts del público, espaciados, en el horario de operación;
- la lectura de los nuevos seguidores cada 2 horas;
- la revisión de la bandeja de entrada cada 10 minutos;
- la página de tutoriales, una vez al día.

> El horario de operación usa la zona horaria `OPERATING_TIMEZONE` del `.env`, que viene en `America/Sao_Paulo`.
> Cámbiala por la tuya (por ejemplo `America/Santiago` o `America/Mexico_City`). El gasto se muestra en reales
> brasileños y en dólares; lo que cobra OpenRouter es en dólares.

Las respuestas de los mensajes directos y de los comentarios llegan por la bandeja de entrada en Cloudflare a
cualquier hora.

Para correr sin el panel: `npm run worker`. Para correr una sola pasada: `npm run worker:once`.

## 6b. Prospección en frío (opcional, apagada por defecto)

Con `COLD_OUTREACH_ENABLED=true`, el sistema también busca perfiles desconocidos, los lee, les pone puntaje y les
manda un primer mensaje por Chrome. Es el modo de mayor riesgo para la cuenta; el social seller funciona sin él.

- **A quién apunta:** a quien ya graba videos hablando de su propio trabajo, o lo está intentando. La profesión es
  solo una pista; lo que califica es tener posts públicos recientes, de preferencia Reels. A un perfil sin posts que
  se puedan leer no se le escribe: no hay qué elogiar ni qué probar.
- **Antes de enviar, el sistema lee hasta 3 posts de la persona** (texto y fecha) y **empieza a seguir** el perfil
  (solo con el envío real; `FOLLOW_BEFORE_DM=true` en el `.env`).
- **El mensaje es honesto de principio a fin:** empieza elogiando un post real (la IA tiene que señalar cuál, y el
  código lo verifica), dice quién eres y por qué escribes (con las palabras de
  `config/business.json › offer.founderStory`), pide que lo prueben y den su opinión, y deja claro que un "no tiene
  sentido para mí" también ayuda. Sin link, sin precio, sin promesas. Escrito como quien escribe desde el celular,
  nunca como una empresa.
- **Tres variantes en el experimento** (pedido completo, corta, de colega), medidas por la tasa de respuesta.
- **Ritmo:** empieza con 5 mensajes por día y sube despacio. El tope vive en dos lugares: en el panel
  (`limits.override`, que se lee en cada envío) y en el `.env` (`MAX_DMS_PER_DAY`, `WARMUP_START_PER_DAY`,
  `WARMUP_STEP_PER_WEEK`). Para cambiarlo, cambia los dos.

## 7. Probar, en el orden correcto

1. **Simulación completa, sin internet:** `npm run simulate`. Corre el flujo completo con un Instagram falso, una IA
   falsa y una API falsa, y escribe `data/simulation-report.md`. Sirve para ver el camino de punta a punta.
2. **Ensayo con el Instagram de verdad:** con el Chrome del paso 4 con la sesión iniciada y Meta configurada,
   `npm run dev`. Con los interruptores apagados, el sistema hace todo y **no publica nada**:
   - los comentarios en posts del público quedan en el registro;
   - las respuestas a tus comentarios quedan en la línea de tiempo, marcadas "Simulada";
   - la bienvenida se escribe y se borra.

   Léelo todo en el panel ("Hoje" y **"Conversas"** ("Conversaciones")) y ajusta el `business.json` hasta que te
   guste.
3. **Encenderlo de verdad, solo cuando tú lo autorices,** un interruptor a la vez, reiniciando después de cambiar el
   `.env`:
   - `COMMENT_REPLIES_ENABLED=true`: respuestas a los comentarios de tus posts (API oficial);
   - `POST_COMMENTS_ENABLED=true`: comentarios en los posts del público (Chrome);
   - `BROWSER_SEND_ENABLED=true` y, en la franja de arriba, **"Ligar envio real"** ("Encender envío real"):
     bienvenidas y cualquier mensaje por Chrome.

   Las respuestas de los mensajes directos por la API salen apenas Meta esté configurada.

## 8. Pausar, reanudar y los límites

- **"Pausar tudo"** ("Pausar todo"): botón rojo en la franja de arriba (o cualquier alerta de Instagram, error
  repetido, presupuesto de IA o demasiados pedidos de parar: el sistema se pausa solo y abre una excepción que dice
  por qué).
- **"Retomar tudo"** ("Reanudar todo"): el mismo botón. Antes, revisa "Precisa de você".
- **Límites**: pestaña **"Ajustes"**. El `.env` es el tope; en el panel solo puedes ajustar a la baja (menos
  mensajes por día, intervalo más largo, horario más corto).
- **No contactar**: pestaña **"Registro"**. Quien pide que paren entra solo y nunca más recibe nada, por
  ningún canal.

## 9. Respaldo y restauración

- Respaldo automático una vez al día en `backups/` (se guardan los 30 últimos). Para hacerlo ahora:
  `npm run db:backup`.
- Restaurar: detén el panel y el worker (Ctrl+C), y luego
  ```bash
  npm run db:restore -- backups/prospector-<data>.db
  ```
  El archivo actual queda guardado como `.before-restore`, así que puedes volver atrás.

## 10. Si la clave se filtra

1. OpenRouter: https://openrouter.ai/settings/keys → revoca la clave, crea otra, actualiza el `.env`.
2. Meta: en la app, Configuración › Básica › **restablecer el App Secret**; genera un nuevo token de la Página;
   actualiza el `.env`.
3. Reinicia `npm run dev`. Los leads, las conversaciones y el historial quedan en `data/prospector.db`, no se pierde
   nada.
4. Si la sesión de Instagram pudo quedar expuesta, cambia la contraseña de la cuenta y cierra la sesión en los otros
   dispositivos.

## 11. Lo que muestra el panel

- **"Hoje"** ("Hoy"): lo que hizo el social seller en el día (comentarios, respuestas, bienvenidas, quién escribió,
  links enviados), quién te está esperando, los últimos 30 días, las conversaciones recientes y los comentarios del
  día.
- **"Conversas"** ("Conversaciones"): cada persona, por etapa, con la línea de tiempo y las acciones.
- **"Precisa de você"** ("Te necesita"): una línea por cada persona que espera una respuesta tuya, y los avisos del
  sistema agrupados. La espera desaparece sola cuando alguien responde.
- **"Custos"** ("Costos"): la IA del mes en reales y dólares, por finalidad.
- **"Ajustes"**: límites e integraciones.
- **"Mais"** ("Más"): la fila de tareas, el registro de todo (con la lista de no contactar) y los experimentos.

El panel abre en el idioma del negocio (`icp.languages`) y cambia con el selector **PT · EN · ES** de arriba; en español las páginas son Hoy, Conversaciones, Te necesita, Costos, Ajustes y Más.

Marca "Cadastrado" ("Registrado") y "Cliente ativo" ("Cliente activo") a mano en el lead cuando lo sepas: la App
Store no dice quién instaló a partir de un mensaje directo, y son esos dos números los que dicen si la prospección
paga la cuenta.

## 12. Segunda instancia: otro producto, el mismo código

El sistema no sabe de ningún producto: todo lo que es de un negocio vive en `config/business.json` (empresa, oferta,
historia de quien escribe, posicionamiento, hechos verificados, público, hashtags, links por nicho y WhatsApp), en el
`.env` (claves, token de Meta, cuenta, puertos) y en las carpetas que git ignora (`.chrome-profile/`, `data/`). Para
prospectar para otro producto, **se clona el mismo repositorio en otra carpeta** y se completan esas tres cosas. Las
correcciones de código van al repositorio y llegan a las dos copias con `git pull`; cada copia reinicia su worker.

**Lo que separa las instancias en la misma máquina:**

| | 1ª instancia | 2ª instancia |
|---|---|---|
| Carpeta | `~/prospector` | `~/outro-produto/prospector` |
| Chrome dedicado | puerto 9222 | `CHROME_DEBUG_PORT=9223 scripts/chrome-debug.sh` (perfil propio) |
| Panel | 3100 | `PANEL_PORT=3101` en el `.env` |
| Bandeja de entrada | Worker `<produto-1>-inbox` | `npx wrangler deploy --name <produto-2>-inbox` + secretos propios |
| App de Meta | app del producto 1 | app propia, en el portafolio de la empresa 2 |
| Clave de OpenRouter | una por producto, con límite propio | ídem |

**Cómo se armó la segunda instancia (receta para el próximo producto):**

1. Clonar, `npm install`, `.env` a partir del `.env.example` con los puertos y la URL del Worker nuevo.
2. Chrome dedicado en el puerto nuevo; la persona inicia sesión en el Instagram del producto ahí. **La ventana tiene
   que tener ancho de escritorio**: con 744 px Instagram muestra el diseño de celular y la caja de mensaje no queda
   donde el worker la busca (el script pasó a abrir con 1440 px).
3. Worker de la bandeja de entrada publicado con otro nombre; `VERIFY_TOKEN` y `RELAY_TOKEN` generados; `APP_SECRET`
   después de la app de Meta.
4. En Meta for Developers: app nueva (caso de uso Instagram) **en el portafolio de la empresa** (ya con verificación
   de empresa y de acceso); "Add all required permissions"; webhook con la URL del Worker y el verify token (Meta
   suscribe todos los campos; importan `messages` y `comments`); la cuenta de Instagram como **Evaluadora de Instagram** (la
   invitación se acepta en Instagram, en Configuración › Apps y sitios web, por el Chrome dedicado); inicio de sesión
   de la empresa con la URL de redireccionamiento `…workers.dev/oauth`; ficha de la app (ícono 1024, política,
   términos, eliminación de datos, categoría) y **Publicar**. Si Meta dice que la "URL de la política no es válida",
   revisa en el Depurador de contenido compartido: un sitio puede devolverle 429 a su rastreador; "Volver a extraer"
   lo resuelve.
5. **El token sin ninguna contraseña:** la URL de autorización (`instagram.com/oauth/authorize?client_id=<id do app
   Instagram>&redirect_uri=…/oauth&response_type=code&scope=instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments`)
   abierta en el Chrome dedicado (ya con la sesión iniciada), "Permitir", el `code` leído de la URL de vuelta,
   cambiado en `api.instagram.com/oauth/access_token` y después en
   `graph.instagram.com/access_token?grant_type=ig_exchange_token` (60 días; renovar antes con
   `refresh_access_token`). `POST /me/subscribed_apps?subscribed_fields=messages`. El id de la cuenta para el `.env`
   es el `user_id` de `/me?fields=id,user_id,username`.
6. Clave de OpenRouter nueva, `business.json` completo (a partir de la landing page y de lo que puedes comprobar),
   `npm run dev`, simulación, y solo entonces el envío real.

## 13. Historial y estado

Lo que pasó en el piloto de cada negocio (fechas, decisiones de cuota, conversaciones, lecciones de Instagram) queda
en un diario `docs/piloto-AAAA-MM.md` **en la máquina del negocio, fuera de git**: tiene nombres y conversaciones de
clientes. Este manual describe el sistema, no a un operador. Las lecciones que sirven para todos se convierten en
código, pruebas y comentarios.

## 14. Otras redes (planeado, no construido)

El sistema se diseñó con la red aislada en una capa. Es genérico (y sirve para cualquier red): la base de datos y los
estados del lead, la fila de tareas, la IA que escribe y conduce, el verificador de afirmaciones, los experimentos de
abordaje, el seguimiento único, los interruptores de seguridad, la cuota y el ritmo, el panel. Es de Instagram: la
implementación del navegador (buscar perfiles, leer un perfil, mandar el primer mensaje, detectar restricciones), la
continuación por la API de Meta y el puntaje por Reels y seguidores.

**Para LinkedIn** haría falta: (1) un adaptador de navegador nuevo (búsqueda por cargo, sector y palabra clave;
lectura del encabezado, el "acerca de" y la actividad; detección de restricciones); (2) el primer contacto en dos
pasos — **solicitud de conexión → aceptación → mensaje** — con dos estados más en el embudo, recordando que la nota
de la invitación tiene 300 caracteres y, en cuentas gratuitas, solo algunas al mes pueden llevar nota; (3) la lectura
de las respuestas también por el navegador, revisando la bandeja de mensajes cada pocos minutos, porque LinkedIn no
tiene una API de mensajes abierta; (4) puntaje por cargo, sector, tamaño de empresa y actividad reciente, en un
bloque de público por red en el `business.json`; (5) límites conservadores: 15 a 20 invitaciones por día, 100 por
semana — la cuenta es tu perfil personal, y LinkedIn restringe más rápido que Instagram. Esfuerzo: dos o tres días de
código después de que el flujo de Instagram esté aprobado, más una semana en simulación para calibrar los selectores
de la interfaz.

**Las demás:**

| Red | Primer contacto | Respuesta | Observación |
|---|---|---|---|
| Facebook (Páginas) | mensaje desde la Página, API oficial de Messenger | API oficial | lo más parecido a lo que ya existe; la misma app de Meta |
| LinkedIn | navegador (invitación + mensaje) | navegador | la más riesgosa para la cuenta |
| TikTok | navegador | navegador | sin API de mensajes directos |
| X | API paga de mensajes directos | API | el abordaje en frío por mensaje directo rinde poco |
| WhatsApp | no sirve para frío: la API exige opt-in y plantillas aprobadas | | bueno como destino, no como origen |

Orden recomendado cuando llegue el momento: Facebook primero (barato, la misma API), LinkedIn después.

## 15. Correr como servicio de macOS (sin terminal)

El panel, el worker y el Chrome dedicado mueren con la pestaña de terminal que los abrió, y un reinicio del Mac tumba
los tres. En macOS, regístralos como agentes de inicio de sesión, una vez por instancia:

```bash
scripts/launchd/install.sh minhaempresa
```

Esto crea tres agentes (`br.prospector.<nome>.chrome`, `.panel`, `.worker`) en `~/Library/LaunchAgents`, que se
levantan al iniciar sesión y vuelven solos si se caen; el worker espera a que Chrome responda antes de empezar. Los
logs quedan en `logs/launchd-*.log` en la carpeta de la instancia. Para detener uno a mano,
`launchctl bootout gui/$(id -u)/br.prospector.<nome>.<serviço>`; para quitarlo todo,
`scripts/launchd/install.sh <nome> remove`. Después de registrarlos, no abras el worker ni el panel desde la
terminal: serían dos procesos en el mismo Chrome (ver el caso del worker fantasma en el diario). Cerrar la ventana
del Chrome dedicado hace que se vuelva a abrir en segundos; para cerrarlo de verdad, detén el agente.

## 16. El tiempo de respuesta es humano

Nadie responde un mensaje directo en segundos. La respuesta a quien escribe espera un tiempo aleatorio entre
`REPLY_DELAY_MIN_SECONDS` y `REPLY_DELAY_MAX_SECONDS` (90 s a 7 min, en el `.env`), más el tiempo de "escribir" el
texto (unas 12 centésimas por letra, hasta 2 min). Si la persona vuelve a escribir antes de que salga la respuesta,
la respuesta anterior se cancela y el mensaje nuevo se responde junto con el anterior. El seguimiento y el primer
mensaje directo no cambian.

## 17. Tres ajustes de abordaje que viven en `config/business.json`

- **En qué se fija el elogio de la apertura** (`offer.complimentFocus`): `"post"` (el valor por defecto) obliga al
  mensaje a elogiar un post real de la lista y rechaza el que no cita ninguno; `"profile"` elogia el perfil en
  conjunto (lo que hace la persona, para quién, la constancia de aparecer en video) y dice que quien escribe entiende
  lo difícil que es crear contenido sin equipo, antes de ofrecer el producto. Usa `"profile"` cuando el detalle de un
  post no conecta con lo que viene después.
- **En qué idiomas publican los leads** (`icp.languages`, por defecto `["pt-BR"]`): con `["pt-BR", "en"]` el perfil
  en inglés califica, la apertura y las respuestas le salen en inglés (el código lee el idioma de la bio y de los
  textos de los posts) y el verificador de afirmaciones también lee promesas en inglés. Pon el link de la tienda sin
  país (`https://apps.apple.com/app/id…`) y los precios en las dos monedas en las afirmaciones verificadas.
- **Quién está fuera del público, dicho con palabras** (`icp.excludeTerms`, vacío por defecto): términos que, en el
  nombre, la bio o la categoría, sacan el perfil de la fila ("clínica", "inmobiliaria", "celular"). Y
  `icp.requireKeyword: true` exige que al menos una palabra clave del perfil ideal aparezca en el perfil: sirve para
  el negocio cuyo público se define por el rubro (contadores, empresas de software), y no por el comportamiento (quien
  graba videos).
- **Los competidores nunca son leads** (`icp.competitorTerms`: lo que vende el competidor, con las palabras de una
  bio): el código bloquea, por la bio, el nombre, la categoría y el link, a quien se presenta como producto (app de
  teleprompter, guion o subtítulos con IA, herramienta de creación de video), y no por lo que la persona dice en los
  textos de sus posts: la creadora que cuenta qué app usa sigue siendo un lead.

### Descubrimiento por los comentarios de videos virales

Cada búsqueda por hashtag o palabra es una cuadrícula de posts. El navegador ya visitaba cada post para saber quién
es el autor; ahora también lee cuántos comentarios tiene. Un post con `VIRAL_MIN_COMMENTS` comentarios o más (30, en
el `.env`) se trata como viral: de los `VIRAL_POSTS_PER_QUERY` más comentados de la búsqueda (3), el navegador lee
quién comentó (`COMMENTERS_PER_VIRAL_POST` por post, 8) y registra a cada autor como lead con el origen `comments`,
el link del post y el conteo. Quien comenta en un video sobre el tema ya mostró interés; desde ahí pasa por los
mismos filtros y por la misma fila que todos. Con el envío real encendido, el comentario de la persona recibe un
**like** en el momento de la lectura: es el primer toque, antes del follow y del mensaje directo. El autor del post y
tu propia cuenta quedan fuera. `VIRAL_POSTS_PER_QUERY=0` lo apaga. También puedes pegar el link de un post o reel
directamente en "Conversas" › "Adicionar ou buscar perfis agora" ("Agregar o buscar perfiles ahora"), para leer los
comentarios de un video elegido a mano.
