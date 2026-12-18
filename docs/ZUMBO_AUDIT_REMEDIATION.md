# Zumbo — Informe de Remediación de Auditoría Técnica (Pre-10.2)

**Fecha:** 2026-12-17  
**Documento base:** [`docs/ZUMBO_TECHNICAL_AUDIT.md`](./ZUMBO_TECHNICAL_AUDIT.md) (conservado intacto)  
**Objetivo:** Estabilizar la primera versión jugable tras la auditoría técnica antes de ejecutar las pruebas de carga del Prompt 10.2, manteniendo intactos la arquitectura general, la identidad visual, las reglas competitivas, las animaciones y el sistema de audio.

---

## 1. Resumen ejecutivo

Se implementaron y verificaron las correcciones prioritarias para los hallazgos críticos, altos y medios (`AUD-001` a `AUD-012`, además de las cabeceras de seguridad y `no-store` asociadas a `AUD-015` y `AUD-020`).

Principales logros verificados tras los últimos cambios:

- **Seguridad SSR y WebSocket (`AUD-001`, `AUD-002`, `AUD-020`):** Eliminado el comodín `'*'` en `allowedHosts`; validación explícita por entorno (`development` vs `production`), rechazo comprobado de `Host` no autorizado (`HTTP 400`) y `Origin` inválido en WebSocket (`HTTP 403`), límites centralizados de tamaño (`4 KB`), sockets por sala (`45`), conexiones sin autenticar (`15`) y rate limiting diferenciado por rol/operación.
- **Integridad competitiva ante desconexiones (`AUD-003`):** Se conserva `eligiblePlayerIds` al iniciar `QUESTION_ACTIVE`, evitando el cierre prematuro de preguntas por microdesconexiones y permitiendo reconexión y respuesta única dentro del plazo original (10 escenarios obligatorios cubiertos en pruebas automatizadas + integración en vivo).
- **Tráfico WebSocket y caché HTTP (`AUD-004`, `AUD-015`):** Introducción de eventos incrementales de sala con revisión monotónica (`revision`) y resincronización (`REQUEST_ROOM_STATE`). El tráfico total saliente en la simulación determinista de 20 jugadores bajó de **11,968,780 bytes** a **1,613,984 bytes (-86.5%)** y los envíos completos de `ROOM_STATE` cayeron de **1,701** a **148 (-91.3%)**. Se configuró `public/_headers` y `Cache-Control: no-store` en endpoints dinámicos y respuestas SSR.
- **Audio, móvil, pruebas, revancha y empates (`AUD-005` a `AUD-012`):** Recuperación musical determinista para el anfitrión en `WAITING`, limpieza de listeners en `AudioMusicService` con `AbortController` y cancelación de `crossfade()`, ajuste responsive del popover de audio desde `320 px` y rejilla de avatar 3×2 en móviles estrechos, unificación de scripts `test:web`/`test:worker`/`test:shared`/`test:all`, flujos reales de `PLAY_AGAIN` y `RETURN_TO_LOBBY` exclusivos del anfitrión, y presentación completa de ganadores empatados en el podio sin truncamiento alfabético.

---

## 2. Tabla de remediación de hallazgos

| ID | Estado anterior | Corrección aplicada | Archivos modificados | Pruebas ejecutadas | Evidencia de resolución | Estado final | Riesgos pendientes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AUD-001** | `allowedHosts: ['*']` en `src/server.ts`. | `resolveAllowedHosts()` con separación dev/LAN vs prod (`ENVIRONMENT`, `ALLOWED_HOSTS`), caché de instancias `AngularAppEngine`, envío de `env` desde Worker y scripts `dev:api`/`preview`. | `src/app/core/ssr/allowed-hosts.ts`, `src/server.ts`, `worker/index.ts`, `worker/env.d.ts`, `wrangler.jsonc`, `package.json`, `.dev.vars.example` | `src/app/core/ssr/allowed-hosts.spec.ts` (4), `src/server.spec.ts` (3), sonda HTTP en `wrangler dev --local` | `ng build` sin warning de `allowedHosts`; `GET /` con `Host: evil.attacker.example` devolvió **HTTP 400**; `Host: 127.0.0.1:18791` devolvió **HTTP 200**. | **Resuelto** | En producción debe mantenerse configurado `ALLOWED_HOSTS` con los dominios reales en `wrangler.jsonc` / dashboard (actualmente `"*.workers.dev"`). |
| **AUD-002** | Sin límites de tamaño de mensaje, topes de conexiones por sala, validación de `Origin` WS ni rate limit por sesión/tipo. | Constantes centralizadas en `worker/constants/security.ts`; tope `4096 B` WS, `45` sockets/sala, `15` sin autenticar, rate limits diferenciados, bloqueo tras `8` mensajes inválidos y validación `isAllowedWebSocketOrigin()`. | `worker/constants/security.ts`, `worker/index.ts`, `worker/room.ts`, `src/app/core/ssr/allowed-hosts.ts` | `worker/room.spec.ts` (pruebas defensivas y de autorización), integración `wrangler dev --local` | WS con `Origin: https://evil.attacker.example` rechazado con **HTTP 403**; `START_GAME` desde jugador rechazado con `UNAUTHORIZED_ACTION`; avatar inválido rechazado con `INVALID_INPUT`. | **Resuelto** | Falta evaluar si un despliegue tras proxy corporativo/NAT compartido requiere ajustar el tope global de `45` sockets ante reconexiones masivas simultáneas (probar en 10.2). |
| **AUD-003** | Desconexión temporal de jugador pendiente podía cerrar `QUESTION_ACTIVE` anticipadamente por `ALL_ANSWERED`. | Congelamiento de `eligiblePlayerIds` al iniciar `QUESTION_ACTIVE`; solo cierre por todas las respuestas elegibles, `END_QUESTION` del anfitrión, expiración del plazo o abandono/expiración explícita; omisión registrada una sola vez al cerrar. | `shared/types/quiz.ts`, `worker/room.ts` | `worker/room.spec.ts` (10 casos obligatorios), integración E2E 20 jugadores (`remediation-e2e.ts`) | Los 10 casos unitarios en `worker/room.spec.ts` pasan; en E2E Q1 con P20 desconectado y 19 respuestas no cerró anticipadamente y aceptó la respuesta tras reconexión (~1 s). Match 2 Q2 bloqueó doble respuesta tras reconexión con `ANSWER_REJECTED`. | **Resuelto** | Dependiente de alarma DO en expiración real bajo carga elevada multi-sala (a medir en 10.2). |
| **AUD-004 (Comms)** | Difusión $O(N^2)$ de `ROOM_STATE` completo en cada ingreso, salida, avatar o cambio de conexión. | Eventos incrementales (`ROOM_PLAYER_JOINED`, `ROOM_PLAYER_LEFT`, `ROOM_PLAYER_AVATAR_UPDATED`, `ROOM_PLAYER_CONNECTION`, `ROOM_HOST_CONNECTION`), `revision` monotónica en `RoomState`, recuperación ante huecos vía `REQUEST_ROOM_STATE`, supresión de persistencia KV si el avatar no cambia. | `shared/types/events.ts`, `shared/types/room.ts`, `worker/room.ts`, `src/app/core/services/room.service.ts` | `src/app/core/services/room.service.spec.ts`, `comm-metrics.ts`, `remediation-e2e.ts` | Tráfico WS saliente reducido de **11,968,780 B** a **1,613,984 B (-86.5%)**; mensajes `ROOM_STATE` reducidos de **1,701** a **148 (-91.3%)**. Ver §3. | **Resuelto** | `kvWrites` pasó de 247 a 248 (+1) por la persistencia explícita de `eligiblePlayerIds`; reducir escrituras por respuesta requeriría batching o D1. |
| **AUD-004 (Caché) / AUD-015 / AUD-020** | Sin `public/_headers` para activos ni `Cache-Control: no-store` en API/SSR; `GET /api/rooms/:pin` sin cabeceras de seguridad. | Creación de `public/_headers` (1 año `immutable` para `/main-*.js`, `/chunk-*.js`, `/styles-*.css`, `/media/*`; 1 h `must-revalidate` para `/audio/music/*`; 1 día para imágenes raíz); `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` (y cabeceras de seguridad en SSR). | `public/_headers`, `src/server.ts`, `worker/index.ts` | `src/server.spec.ts`, `remediation-e2e.ts` contra `wrangler dev --local` | `main-*.js` y `styles-*.css`: `public, max-age=31536000, immutable`; `lobby.mp3`: `public, max-age=3600, must-revalidate`; `console.webp`: `public, max-age=86400, must-revalidate`; `/api/health`, `/api/rooms/:pin`, `/` y `/sala/:pin`: `no-store`. | **Resuelto** | Cloudflare Pages/Workers Assets aplica `_headers` en producción y `wrangler dev` local; los scripts `ng serve` de desarrollo local no procesan `_headers` (normal en Angular CLI dev server). |
| **AUD-005** | Condición de carrera en `GameAudioService` impedía reanudar música de lobby al recargar como anfitrión. | Corrección de `wasReconnecting` (solo en estado `RECONNECTING`, sin bloquear recargas desde `CONNECTING`), reintento con `lobbyPlayPending` al desbloquear autoplay y precarga garantizada de `question-01` solo para el anfitrión. | `src/app/core/audio/game-audio.service.ts` | `src/app/core/audio/game-audio.service.spec.ts` (12 tests) | Probados los órdenes `ROOM_STATE`→`HOST_AUTHENTICATED`, `HOST_AUTHENTICATED`→`ROOM_STATE`, desbloqueo diferido de autoplay y reconexión sin duplicar música ni descargar MP3 en jugadores. | **Resuelto** | Las pruebas usan mocks de Web Audio y `RoomService`; conviene validación auditiva manual en navegador real con autoplay bloqueado. |
| **AUD-006 y AUD-012** | `.audio-popover` recortado a la izquierda en móvil (`320 px`); objetivos táctiles pequeños en móvil; desbordamiento en `.choices` de avatar a `320 px` si botones crecían a `44 px`. | En `topbar.css`: `.audio-wrap { position: static; }` y `.audio-popover { right: 0; }` bajo `<= 510px`; `.sound` a `44×44`, `.mini-switch` con `min-width: 44px; height: 44px; flex: none`. En `avatar-editor.css`: rejilla `repeat(3, minmax(44px, 54px))` bajo `<= 380px` y botones `.choices` mínimo `44×44`. En `lobby.css`: `.kick-button` y `.edit` ajustados. | `src/app/ui/topbar.css`, `src/app/app.css`, `src/app/lobby.css`, `src/app/room/avatar-editor.css` | Verificación en Chrome headless (`audit-ui-remediation.mjs`) en 7 viewports (`320×568` a `1920×1080`) | `0` fallos de desbordamiento (`overflowFailures: []`); popover `320 px` con `left: 20, right: 300`; avatar 3×2 sin corte a `320 px`. | **Parcial (objetivos secundarios)** | Controles secundarios compactos siguen <44 px por estética: `.mini-switch` a `320 px` mide `42×44`, `.tie-btn` mide `36×36` (móvil) / `28×28` (escritorio), barras `<input type="range">` miden `6 px` de alto y `<summary>` `22 px`. |
| **AUD-007** | `shared/utils/scoring.spec.ts` excluido de los scripts de `package.json`. | Scripts dedicados `test:web`, `test:worker`, `test:shared` y `test:all` encadenados con `&&` (código distinto de cero ante fallos). | `package.json` | `bun run test:all` | Ejecuta 19 archivos / 114 tests (`16 web / 88`, `1 worker / 20`, `2 shared / 6`) en una sola orden con salida `0`. | **Resuelto** | Ninguno en alcance actual. |
| **AUD-008** | Apodos aceptaban caracteres de control/bidi y espacios múltiples; `TIME_SYNC` sin `Number.isFinite`; falta de preservación uniforme de `ERROR.code`. | Helper compartido `validateAndNormalizeNickname()` (permite acentos, Unicode y emojis; rechaza C0/C1/bidi; colapsa espacios; longitud `2..20`, crudo `<= 64`); `TIME_SYNC` valida finitud; `GameErrorCode` ampliado y traducido en `RoomService`. | `shared/constants/room.ts`, `shared/utils/nickname.ts`, `shared/types/events.ts`, `worker/room.ts`, `src/app/core/services/room.service.ts` | `shared/utils/nickname.spec.ts` (2), `worker/room.spec.ts`, `src/app/core/services/room.service.spec.ts` (14) | Validación idéntica en cliente y servidor comprobada (`'  María   José  🔥  '` -> `'María José 🔥'`); `ERROR.code` `NICKNAME_TAKEN` traducido aunque cambie el texto crudo. | **Resuelto** | Ninguno en alcance actual. |
| **AUD-009** | `AudioMusicService.preload()` sin liberación limpia de listeners y riesgo de timers obsoletos en `crossfade()`/`stop()`. | `AbortController` por elemento activo y precargado (`{ once: true, signal }`) abortado antes de limpiar `src` y llamar `load()`; limpieza de `fadeTimer` y `crossfadeTimer` con contador `loadGeneration`; disposición completa en `ngOnDestroy()`. | `src/app/core/audio/audio-music.service.ts` | `src/app/core/audio/audio-music.service.spec.ts` (5 tests) | Listeners abortados a `0` tras `ngOnDestroy()` y tras `error`; `crossfade()` reemplazado o detenido cancela temporizadores obsoletos. | **Resuelto** | Simulado mediante `MockAudioElement` en Vitest; validar comportamiento en Safari/iOS real si se soporta más adelante. |
| **AUD-011 (Revancha / Lobby)** | Acciones de fin de partida (`PLAY_AGAIN`, `RETURN_TO_LOBBY`) inexistentes en servidor/cliente. | Eventos `PLAY_AGAIN` y `RETURN_TO_LOBBY` (solo anfitrión desde `FINISHED`), cancelación de alarmas obsoletas, reinicio de puntuaciones/rachas/estadísticas/respuestas manteniendo PIN, cuestionario, jugadores y avatares, botones reales en `room-page.html` y reinicio de música en `GameAudioService`. | `shared/types/events.ts`, `worker/room.ts`, `src/app/core/services/room.service.ts`, `src/app/core/audio/game-audio.service.ts`, `src/app/room/room-page.html` | `worker/room.spec.ts`, `room.service.spec.ts`, `remediation-e2e.ts`, `audit-ui-remediation.mjs` | Comprobada revancha completa de 20 jugadores con mismo PIN, preservación de avatar (`cat`/`crown`), segunda partida completa, regreso al lobby con ingreso de jugador 21 y clic real de `"Volver al lobby"` en Chrome. | **Resuelto** | En `RoomState` público no se incluye `gameId` (solo en el estado interno de juego del DO). |
| **AUD-011 (Empates podio)** | Recorte arbitrario `.slice(0, 3)` por orden alfabético en empates del podio. | Agrupación por rango competitivo (`groupPodiumWinners()`) respetando posiciones `1, 2, 2, 4, 5`; todos los ganadores por puesto permanecen visibles con navegación de carrusel (`prevWinner`/`nextWinner`/`setFeatured`) y lista interactiva accesible. | `src/app/game/podium.ts`, `src/app/game/podium.html`, `src/app/game/podium.css`, `src/app/game/podium-scene.ts` | `src/app/game/podium.spec.ts` (4 tests), `audit-ui-remediation.mjs` | Tests unitarios cubren empates de 2, 3, 5 y 30 primeros lugares, empates en 2.º/3.º puesto y todos con `0` pts; Chrome confirmó visualización de 4 empatados en puesto 1 (`Empate · 4`) sin recortes. | **Resuelto** | `ng build` reporta aviso menor de presupuesto en `src/app/game/podium.css` (`4.09 kB` vs presupuesto `4.00 kB`, `+88 bytes`). |

> **Nota sobre hallazgos pospuestos por alcance:** Según las restricciones acordadas para esta etapa, quedan deliberadamente para la fase post-10.2 / Fase 4 los puntos `AUD-010` (consolidación WebGL2 y exclusión de `/dev/audio` en rutas prod fuera de `main`), `AUD-013` (limpieza de `src/app/ui/sounds.ts`), `AUD-014`, `AUD-016` a `AUD-019` (D1/Auth/modularización general).

---

## 3. Comparativa de tráfico WebSocket y escrituras en almacenamiento (`AUD-004`)

Escenario determinista reproducible (`comm-metrics.ts`, 1 sala, 1 anfitrión + 20 jugadores, 3 ediciones de avatar por jugador = 60 actualizaciones, 3 desconexiones/reconexiones en lobby y partida completa de 5 preguntas con simulación `MockWs`/KV en memoria):

| Métrica | Línea base (antes) | Post-remediación (después) | Variación |
| :--- | ---: | ---: | ---: |
| Mensajes WS salientes totales | 2,270 | 2,270 | 0.0% |
| **Bytes WS salientes totales** | **11,968,780 B** (~11.41 MiB) | **1,613,984 B** (~1.54 MiB) | **-86.5%** (-10.35 MB) |
| **Tamaño promedio por mensaje WS** | **5,273 B** | **711 B** | **-86.5%** |
| **Difusiones completas `ROOM_STATE`** | **1,701** | **148** | **-91.3%** |
| **Bytes totales en `ROOM_STATE`** | **11,730,619 B** | **1,095,257 B** | **-90.7%** |
| Tamaño promedio de `ROOM_STATE` | 6,896 B | 7,400 B | +7.3% (metadatos `revision`) |
| **Escrituras KV (`storage.kv.put`)** | **247** | **248** | +0.4% (+1 escritura) |
| **Bytes escritos en KV** | **1,672,992 B** | **1,739,555 B** | +4.0% (`eligiblePlayerIds` + `revision`) |

**Desglose post-remediación de mensajes WS salientes:** `ROOM_PLAYER_AVATAR_UPDATED`: 1,260 · `ROOM_PLAYER_JOINED`: 230 · `ROOM_STATE`: 148 · `QUESTION_PREVIEW_STARTED`: 105 · `QUESTION_STARTED`: 105 · `QUESTION_ENDED`: 90 · `ANSWER_ACCEPTED`: 85 · `ANSWER_PROGRESS`: 85 · `ROOM_PLAYER_CONNECTION`: 63 · `GAME_STARTED`: 21 · `GAME_COUNTDOWN_STARTED`: 21 · `GAME_FINISHED`: 21 · `ANSWER_REJECTED`: 15 · `PLAYER_JOINED`: 20 · `HOST_AUTHENTICATED`: 1.

*(Nota sobre escrituras KV: la escritura adicional y el +4.0% de volumen provienen de persistir `eligiblePlayerIds` al congelar cada pregunta para garantizar `AUD-003` tras reinicios del Durable Object, mientras que los cambios de avatar redundantes sin variación real ya no escriben en almacenamiento.)*

---

## 4. Cabeceras HTTP y verificación de activos (`wrangler dev --local`)

Comprobadas directamente mediante peticiones HTTP reales contra `wrangler dev --local` con `ENVIRONMENT=production` y `ALLOWED_HOSTS=127.0.0.1,localhost`:

| Recurso / Endpoint | Estado HTTP | `Cache-Control` observado | Otras cabeceras / Validación |
| :--- | :---: | :--- | :--- |
| `/main-2C3QA7HW.js` | `200` | `public, max-age=31536000, immutable` | Versionado por hash |
| `/styles-HXK5NUQ6.css` | `200` | `public, max-age=31536000, immutable` | Versionado por hash |
| `/audio/music/lobby.mp3` | `200` | `public, max-age=3600, must-revalidate` | Revalidación horaria sin bloqueo indefinido |
| `/console.webp` | `200` | `public, max-age=86400, must-revalidate` | Revalidación diaria |
| `/api/health` | `200` | `no-store` | `X-Content-Type-Options: nosniff` |
| `POST /api/rooms` & `GET /api/rooms/:pin` | `201` / `200` | `no-store` | `X-Content-Type-Options: nosniff` |
| `/` y `/sala/:pin` (SSR con Host permitido) | `200` | `no-store` | `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY` |
| `/` con `Host: evil.attacker.example` | `400` | — | Rechazo SSR (`AUD-001`) |
| `/api/rooms/:pin/ws` con `Origin: https://evil.attacker.example` | `403` | — | Rechazo WebSocket (`AUD-002`) |

---

## 5. Resultados de pruebas automatizadas y compilación

Ejecución limpia tras el último cambio de código (`bun run test:all` y verificaciones `tsc`):

- **`bun run test:all` (código de salida `0` — 19 archivos, 114 pruebas aprobadas, 0 fallidas, 0 omitidas):**
  - `test:web` (`ng test --watch=false`): **16 archivos, 88 tests aprobados**. Incluye suites nuevas/ampliadas: `audio-music.service.spec.ts` (5), `game-audio.service.spec.ts` (12), `room.service.spec.ts` (14), `podium.spec.ts` (4), `allowed-hosts.spec.ts` (4), `server.spec.ts` (3).
  - `test:worker` (`vitest run worker`): **1 archivo (`worker/room.spec.ts`), 20 tests aprobados** (cubre los 10 escenarios obligatorios de `AUD-003`, límites defensivos `AUD-002` y `PLAY_AGAIN`/`RETURN_TO_LOBBY` de `AUD-011`).
  - `test:shared` (`vitest run shared/utils/scoring.spec.ts shared/utils/nickname.spec.ts`): **2 archivos, 6 tests aprobados** (`scoring.spec.ts`: 4, `nickname.spec.ts`: 2).
- **Verificación TypeScript estricta (`tsc --noEmit`):** `tsconfig.app.json`, `tsconfig.spec.json` y `tsconfig.worker.json` finalizados con **código de salida `0` (0 errores)**.
- **Compilación de producción (`bun run build`):** Angular Browser + SSR generados en `dist/` (Browser inicial: `343.77 kB` raw / `92.67 kB` transfer estimado; aviso único de `+88 B` sobre presupuesto `4.00 kB` en `src/app/game/podium.css`).
- **Validación Wrangler (`wrangler deploy --dry-run`):** `38` archivos leídos desde `dist/browser`; tamaño total de carga **`2290.16 KiB`** (`531.69 KiB` gzip); bindings validados (`ROOMS`, `ASSETS`, `ENVIRONMENT`, `ALLOWED_HOSTS`).

---

## 6. Resultados de pruebas de navegador y de integración en vivo

### 6.1 Pruebas visuales y responsive en navegador real (`audit-ui-remediation.mjs`)

Ejecutadas en Chrome headless sobre `wrangler dev --local` con 1 anfitrión navegador, 1 jugador UI navegador y 3 jugadores WS simultáneos a través de **`320×568`**, **`375×667`**, **`390×844`**, **`412×915`**, **`768×1024`**, **`1366×768`** y **`1920×1080`**:

- **Total de inspecciones DOM:** `39` comprobaciones (`landing`, `audio-popover`, `lobby-host`, `lobby-player`, `avatar-editor`, `podium-tie-host`).
- **Desbordamientos horizontales (`scrollWidth > innerWidth`) o recortes del popover:** **`0`** (`overflowFailures: []`). En `320×568`, `.audio-popover` renderizó en `[20 px .. 300 px]` (`clippedLeft: false, clippedRight: false`).
- **Editor de avatar (`320×568`):** Rejilla `3×2` centrada con botones `>= 44×44 px` y cero desbordamiento.
- **Podio real con empate en `0 pts`:** Se avanzaron las 5 preguntas reales hasta `app-podium`; verificada la presentación de los 4 participantes empatados en puesto 1 (`"Empate · 4"`: `Ana_Empate`, `Beto_Empate`, `Carlos_Empate`, `JugadorUI`, `0 pts`) con botones de carrusel funcionales y botón `"Volver al lobby"` operativo que regresó al lobby mostrando `"Iniciar partida"`.

### 6.2 Partida de integración completa con 20 jugadores en vivo (`remediation-e2e.ts`)

Ejecutada contra `wrangler dev --local` (Durable Object y WebSockets reales):

- **Sala y lobby:** Creación de sala, autenticación de anfitrión, unión de 20 jugadores con verificación de eventos incrementales `ROOM_PLAYER_JOINED` en orden monotónico de `revision`, rechazo de `START_GAME` desde jugador (`UNAUTHORIZED_ACTION`) y rechazo de avatar malformado (`INVALID_INPUT`). Edición válida de avatar `{ character: 'cat', accessory: 'crown' }`.
- **Partida 1 (5 preguntas):**
  - **P1:** Desconexión intempestiva de `Jugador_20` antes de responder mientras los otros 19 contestan; la pregunta **no cerró anticipadamente**; tras reconexión (~1 s) y `RESUME_SESSION`, `Jugador_20` respondió y la pregunta cerró con `ALL_ANSWERED` (`20/20`).
  - **P2, P4, P5:** Respuestas completas de los 20 jugadores (`ALL_ANSWERED`, `20/20`).
  - **P3:** Finalización anticipada por el anfitrión (`END_QUESTION`) tras `15` respuestas; cerró con `HOST_ENDED` (`answered: 15`, `unanswered: 5`, `totalEligible: 20`).
  - **Fin Partida 1:** Estado `FINISHED`, `topScore: 1998`, coherencia exacta (`correct + incorrect + unanswered === 5` en los 20 jugadores).
- **Revancha (`PLAY_AGAIN`) con el mismo PIN:** Preservó el PIN, los `20` jugadores y sus avatares; reinició `score`, `streak` y `correctAnswers` a `0`.
- **Partida 2 (5 preguntas):** En P2, `Jugador_5` respondió, se desconectó, reconectó e intentó reenviar respuesta; el servidor la rechazó (`ANSWER_REJECTED`) conservando la puntuación original. Todos los 20 jugadores completaron las 5 preguntas (`ALL_ANSWERED`, `topScore: 1990`).
- **Regreso al lobby (`RETURN_TO_LOBBY`) y cierre (`CLOSE_ROOM`):** Volvió a `WAITING` con los `20` jugadores y avatares intactos en `0` pts; permitió el ingreso de un jugador adicional (`Nuevo_21`) mediante `ROOM_PLAYER_JOINED`; finalmente `CLOSE_ROOM` emitió `ROOM_CLOSED (HOST_CLOSED)` a todos y `GET /api/rooms/:pin` devolvió `HTTP 404`.
- **Errores inesperados:** `0` errores fuera de los dos rechazos defensivos provocados intencionadamente; `0` respuestas perdidas; `0` puntuaciones duplicadas.

---

## 7. Protocolo WebSocket actualizado y mecánica de revancha

### Nuevos eventos Cliente -> Servidor
- `PLAY_AGAIN`: Solo anfitrión autenticado cuando `room.status === 'FINISHED'`. Limpia respuestas/rondas/alarmas obsoletas, genera un nuevo juego, reinicia estadísticas competitivas conservando `pin`, `quiz`, jugadores y `avatar`, e inicia inmediatamente la cuenta regresiva (`GAME_COUNTDOWN`).
- `RETURN_TO_LOBBY`: Solo anfitrión autenticado cuando `room.status === 'FINISHED'`. Limpia estadísticas y estado de juego, pasa `status` a `'WAITING'`, emite `ROOM_STATE` y permite nuevas incorporaciones hasta el límite de `30` jugadores, restaurando la música del lobby en el anfitrión.
- `REQUEST_ROOM_STATE`: Enviado por cualquier cliente autenticado o jugador unido cuando detecta un salto en `revision` respecto a su instantánea local, solicitando un `ROOM_STATE` completo para resincronizarse sin pérdida de consistencia.

### Nuevos eventos Servidor -> Cliente
- `ROOM_PLAYER_JOINED` (`{ revision, player }`)
- `ROOM_PLAYER_LEFT` (`{ revision, playerId, removed }`)
- `ROOM_PLAYER_AVATAR_UPDATED` (`{ revision, playerId, avatar }`)
- `ROOM_PLAYER_CONNECTION` (`{ revision, playerId, connected }`)
- `ROOM_HOST_CONNECTION` (`{ revision, hostConnected, expiresAt }`)

Todas las instantáneas `ROOM_STATE` incluyen ahora `revision` (monotónica creciente) y los eventos incrementales incrementan en `+1`. Si un cliente recibe una revisión no consecutiva (`rev !== currentRevision + 1`), solicita `REQUEST_ROOM_STATE` e ignora deltas intermedios hasta recibir la instantánea íntegra.

---

## 8. Limitaciones conocidas

1. **Controles secundarios compactos:** Los botones de paginación de empate (`.tie-btn`: `28×28` en escritorio, `36×36` en móvil), el toggle `.mini-switch` a `320 px` (`42×44`), el `<summary>` de clasificación (`22 px` de altura) y la pista nativa de los sliders (`6 px`) permanecen por debajo de `44×44 px` para no distorsionar la composición visual compacta.
2. **Presupuesto CSS de podio:** `src/app/game/podium.css` excede el presupuesto de `4.00 kB` en `88 bytes` (`4.09 kB`).
3. **Pruebas unitarias de audio con mocks:** `AudioMusicService` y `GameAudioService` verifican lógica de ciclo de vida y reconexión con `MockAudioElement`/mocks de señales; no reemplazan pruebas auditivas en dispositivos móviles reales (especialmente Safari/iOS).
4. **Pendiente de medición multi-sala (Prompt 10.2):** El comportamiento de CPU/memoria, alarmas concurrentes y cuota gratuita de Cloudflare con múltiples salas simultáneas de 30 jugadores deberá comprobarse en la campaña de carga del Prompt 10.2.
