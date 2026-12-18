# Auditoría Técnica Integral — Zumbo (MVP v1)

**Fecha de auditoría:** 16 de diciembre de 2026  
**Alcance:** Revisión arquitectónica, frontend Angular 22, Cloudflare Workers / Durable Objects, seguridad defensiva, integridad del juego, sistema de audio, recursos/rendimiento, diseño responsivo/accesibilidad, cobertura de pruebas, consumo en Cloudflare y preparación para Fase 4 (D1, Drizzle ORM, autenticación y editor de cuestionarios).  
**Restricción cumplida:** Auditoría de solo lectura sobre el código de producción; no se modificó código fuente de aplicación, configuraciones ni dependencias.

---

## 1. Resumen ejecutivo

Zumbo cuenta con una primera versión jugable sólida, visualmente cuidada y funcional de extremo a extremo. La separación fundamental de autoridad en el servidor (Durable Object `Room` con `ctx.acceptWebSocket` para WebSocket Hibernation, almacenamiento KV respaldado por SQLite, cálculo autoritativo de tiempos/puntuaciones/rachas y exclusión de `correctOptionId` en `PublicQuestion`) está bien encaminada para un juego multijugador en tiempo real de 20 a 30 jugadores por sala.

Durante la auditoría se ejecutaron las **78 pruebas automatizadas existentes** (66 en Angular/Vitest, 8 en Worker/Vitest y 4 en `shared/utils/scoring.spec.ts`), la **compilación de producción (`ng build`)**, una inspección mediante **`wrangler deploy --dry-run`**, pruebas defensivas y de casos límite locales en Bun, y un recorrido completo de 5 preguntas en **Chrome headless** sobre `wrangler dev --local` en los 7 tamaños de pantalla solicitados.

### Conclusión rápida

- **No se detectaron hallazgos P0** que corrompan partidas completas en flujo normal.
- Se confirmaron **5 hallazgos P1**, **7 hallazgos P2** y **8 hallazgos P3**, destacando:
  1. `allowedHosts: ['localhost', '127.0.0.1', '*']` en `src/server.ts` (advertencia de seguridad SSR).
  2. Falta de límites de tamaño de mensaje WebSocket, rate limiting, límite total de conexiones y validación de `Origin` en `worker/room.ts`.
  3. Cierre prematuro de la pregunta (`ALL_ANSWERED`) cuando el último jugador conectado pendiente sufre una microdesconexión (`handleDisconnect` -> `checkAutoEndQuestion`).
  4. Ausencia de `public/_headers` (todos los estáticos, incluidos 11.36 MB de MP3, se sirven con `max-age=0, must-revalidate`) y difusión cuadrática $O(N^2)$ de `ROOM_STATE` completo en cambios del lobby.
  5. Condición de carrera en `GameAudioService` al recargar la página como anfitrión en lobby (`lobby.mp3` no arranca).
  6. Recorte de `-68 px` en el popover de audio (`#audio-settings-popover`) en vista móvil de anfitrión (`320×568`), y exclusión de `shared/utils/scoring.spec.ts` de los scripts de `package.json`.

---

## 2. Estado actual del proyecto

### Tecnologías y versiones confirmadas (`package.json`, `wrangler.jsonc`, `angular.json`)

| Capa | Tecnología | Versión / Configuración observada |
| --- | --- | --- |
| Frontend framework | Angular + Angular SSR | `@angular/core`, `@angular/ssr`, `@angular/build` `^22.3.0` (`outputMode: "server"`, `platform: "neutral"`) |
| Lenguaje | TypeScript | `~6.0.2` (strict checks, `noImplicitOverride`, `noImplicitReturns`, `noPropertyAccessFromIndexSignature`) |
| Estado reactivo | Angular Signals | `signal()`, `computed()`, `effect()`, `linkedSignal()` |
| Gráficos 3D y animación | Three.js + GSAP | `three` `^0.187.0`, `gsap` `^3.15.1` |
| Tipografías | Fontsource | `@fontsource-variable/atkinson-hyperlegible-next` `^5.3.1`, `bricolage-grotesque` `^5.3.2`, `instrument-serif` `^5.3.1` |
| Códigos QR | `qrcode-generator` | `^2.0.4` |
| Backend / Edge | Cloudflare Workers + Durable Objects | `wrangler` `^4.173.1`, `compatibility_date: "2026-12-08"`, `new_sqlite_classes: ["Room"]` |
| Runtime y pruebas | Bun + Vitest + JSDOM | `bun@1.4.4`, `vitest` `^5.0.0`, `jsdom` `^31.0.0`, Node `v26.13.1` |
| Audio | Web Audio API + HTMLAudioElement | 23 SFX sintetizados, 4 composiciones procedurales, 6 pistas MP3 |

### Capacidades operativas implementadas

- Creación de salas con PIN numérico de 6 dígitos (`crypto.getRandomValues`) y `hostToken` UUID v4.
- Comunicación en tiempo real por WebSocket con WebSocket Hibernation API (`this.ctx.acceptWebSocket`), adjuntos serializados (`serializeAttachment`) y reconexión automática en cliente con backoff exponencial (`1s..15s` + jitter dentro de ventana de 60 s).
- Ciclo completo de partida: `WAITING` -> `GAME_COUNTDOWN` (3 s) -> `QUESTION_PREVIEW` (3 s) -> `QUESTION_ACTIVE` (5–120 s) -> `QUESTION_RESULTS` -> `FINISHED` (podio + expiración a 15 min).
- Avatares personalizables (6 personajes × 6 accesorios) con vista previa 3D WebGL2 en editor/podio/ronda y respaldo 2D SVG (`z-pixel-buddy`).
- Sistema de audio diferenciado entre anfitrión (música + procedural + SFX) y participante (solo SFX), con ducking, tensión dinámica en últimos 5 s, deduplicación y preferencias en `localStorage`.

---

## 3. Arquitectura detectada

### Organización de directorios

- `shared/`: Contratos compartidos entre frontend y Worker (`constants/game.ts`, `constants/room.ts`, `constants/scoring.ts`, `types/*.ts`, `utils/scoring.ts`). Excelente reutilización: `Avatar`, `RoomState`, `ServerEvent`, `ClientEvent`, `resolveQuestionDurationMs`, `computeLeaderboard`, `resolveComebackBadge`, `MAX_PLAYERS` y timeouts se comparten sin duplicación.
- `worker/`: Punto de entrada HTTP/WS (`index.ts`), Durable Object de sala (`room.ts`), repositorio de cuestionarios (`quizzes/quiz-repository.ts`) y generador de PIN (`utils/generate-pin.ts`).
- `src/app/`:
  - `core/services/`: `RoomService`, `GameTimerService`, `SessionStorageService`.
  - `core/guards/`: `leaveRoomGuard`.
  - `core/audio/`: `AudioService`, `AudioSettingsService`, `AudioMusicService`, `AudioEffectsService`, `AudioProceduralService`, `GameAudioService`, `audio-music-selection.ts`, `audio.constants.ts`, `audio-music.manifest.ts`.
  - `landing/`: `Landing`, `Arcade`, `console-scene.ts`, `console-model.ts`.
  - `room/`: `RoomPage`, `Invite`, `AvatarEditor`, `LobbyMotion`.
  - `game/`: `GamePreview`, `GameCountdown`, `GameHost`, `GamePlayer`, `Leaderboard`, `VoteChart`, `Podium`, `podium-scene.ts`, `RoundArt`, `round-scene.ts`, `Crown`, `crown-scene.ts`, `StreakFlame`, `flame-scene.ts`.
  - `ui/`: `Topbar`, `Glass`, `PixelBuddy`, `avatar-parts.ts`, `avatar-scene.ts`, `Qr`, `motion.ts`, `sounds.ts` (código muerto).
  - `dev/`: `DevAudioPage` (`/dev/audio`).

### Evaluación de cohesión, acoplamiento y componentes clave

- **Dependencias circulares:** No se detectaron dependencias circulares entre módulos ni en `shared/`, `worker/` o `src/app/`.
- **Cohesión vs tamaño:**
  - `worker/room.ts` (1,693 líneas) es el archivo más grande del proyecto, pero concentra el estado completo del Durable Object `Room` (autenticación de host/sesión, flujo de fases, puntuación, alarmas, limpieza). Su tamaño responde al modelo actor único de Durable Objects, aunque de cara a la Fase 4 conviene extraer en módulos puros la validación de eventos/entradas, la lógica de cálculo de resultados de pregunta y el gestor de tareas de alarma.
  - `src/app/core/services/room.service.ts` (1,224 líneas) mezcla transporte WebSocket/HTTP, reconexión, parser/validador manual de `ServerEvent`, diccionario de traducción de errores y 23 signals de estado de sala + partida. Funciona correctamente, pero se beneficiará de separar `RoomTransportService` (WS/HTTP/reconexión) y un módulo `room-event-parser.ts`.
  - `GameTimerService` (`src/app/core/services/game-timer.service.ts`, 145 líneas) es pequeño, cohesivo y desacoplado de la red; sin embargo, `recordTimeSync()` actualiza `clockOffsetMs` sin recalcular `monotonicDeadline`, y `startPhase()` usa directamente `event.serverTime` del paquete entrante.
  - `AudioService`, `AudioEffectsService`, `AudioProceduralService`, `AudioMusicService`, `AudioSettingsService` y `GameAudioService` muestran una separación de responsabilidades muy limpia (motor principal, preferencias, sintetizador SFX, secuenciador procedural, reproductor MP3 y coordinador reactivo).
  - `Podium` (`src/app/game/podium.ts`, 63 líneas + `podium-scene.ts`, 177 líneas) y la gestión de avatares (`shared/types/avatar.ts`, `avatar-parts.ts`, `avatar-scene.ts`, `pixel-buddy.ts`, `avatar-editor.ts`) presentan una arquitectura muy limpia que reutiliza exactamente la misma geometría en SVG 2D y Three.js 3D.
- **Código muerto confirmado:** `src/app/ui/sounds.ts` (`export class Sounds`, 13 líneas) no tiene ninguna referencia en todo el repositorio.

---

## 4. Métricas obtenidas

### Compilación de producción (`bun run build`)

- **Duración de compilación:** `8.517 s` (Angular Application Builder + `scripts/generate-audio-manifest.mjs`).
- **Bundle inicial del navegador:**
  - JavaScript inicial (`main-EXGFOZPQ.js`): **332.96 kB** raw (**89.92 kB** transferencia estimada; `103,023 bytes` transferidos en `wrangler dev --local`).
  - CSS inicial (`styles-HXK5NUQ6.css`): **4.98 kB** raw (**1.49 kB** transferencia estimada).
  - **Total inicial:** **337.94 kB** raw (**91.40 kB** transferencia estimada).
- **Chunks diferidos del navegador (15 archivos):**
  - `chunk-DT8nvm-U.js` (Three.js): **586.38 kB** raw (**120.94 kB** transferencia).
  - `chunk-Bre7DCnG.js` (`room-page` completo: lobby, juego, podio, editor): **118.13 kB** raw (**30.18 kB** transferencia).
  - `chunk-CsnTagPw.js` (GSAP): **71.57 kB** raw (**25.13 kB** transferencia).
  - `chunk-C6n6l0e8.js` (servicios de audio compartidos): **57.61 kB** raw (**13.17 kB** transferencia).
  - `chunk-DYkKk82p.js` (`dev-audio-page`): **23.98 kB** raw (**5.93 kB** transferencia) — *incluido en `dist/browser` pese a `canMatch: [() => isDevMode()]`*.
  - `chunk-B79_dC_h.js` (`landing`): **15.63 kB** raw (**5.13 kB** transferencia).
  - `console-scene` (`6.35 kB`), `round-scene` (`4.05 kB`), `podium-scene` (`3.13 kB`), `flame-scene` (`1.50 kB`), `crown-scene` (`718 B`), `avatar-scene` (`172 B`) + 3 chunks auxiliares (`2.80 kB`, `1.70 kB`, `584 B`).
- **Bundle del servidor SSR (`dist/server/`):** **1,553,801 bytes** (`1.55 MB`), incluyendo `chunk-G7GZ62SN.mjs` (Three.js, `585.34 kB`) y `chunk-EZFKLVD3.mjs` (`dev-audio-page`, `23.67 kB`).
- **Bundle del Worker (`wrangler deploy --dry-run`):** `index.js` = **2,315,026 bytes** (`2,260.77 KiB` raw / **524.85 KiB** gzip).

### Recursos estáticos y banda sonora (`public/` y `dist/browser/`)

| Categoría | Archivo(s) | Tamaño exacto | Duración / Tasa de bits / Notas |
| --- | --- | --- | --- |
| Música | `lobby.mp3` | 2,381,382 B (2.38 MB) | `02:00`, `128 kbps` |
| Música | `question-01.mp3` | 1,655,282 B (1.66 MB) | `00:57`, `128 kbps` |
| Música | `question-02.mp3` | 1,921,612 B (1.92 MB) | `01:00`, `128 kbps` |
| Música | `question-03.mp3` | 1,842,157 B (1.84 MB) | `01:00`, `128 kbps` |
| Música | `leaderboard.mp3` | 1,463,877 B (1.46 MB) | `00:59`, `128 kbps` |
| Música | `victory.mp3` | 2,093,190 B (2.09 MB) | `01:27`, `128 kbps` |
| **Total música** | **6 archivos MP3** | **11,357,500 B (11.36 MB)** | **~07:23 total** |
| Imagen | `console.webp` | 231,214 B (231.21 kB) | `1774×887 px` |
| Iconos | `favicon.ico` / `zumbo.svg` | 15,086 B / 269 B | — |
| Fuentes | 6 `.woff2` + 1 `.woff` | 162,972 B (162.97 kB) | Incluye `vietnamese` (`8,528 B`), `latin-ext` (`37,808 B`) y `.woff` (`19,264 B`) |
| **Total `dist/browser/`** | **37 archivos** | **13,001,010 B (13.00 MB)** | — |
| **Total `dist/` completo** | `browser` + `server` + `3rdpartylicenses` | **14,601,213 B (14.60 MB)** | — |

### Descarga de recursos: Anfitrión vs. Jugador

- **Anfitrión:** Descarga los MP3 bajo demanda mediante `GameAudioService` (`lobby.mp3` al entrar en lobby, precarga `question-01.mp3`, luego las pistas de pregunta según el índice, `leaderboard.mp3` en pregunta activa y `victory.mp3` al final) — hasta **11.36 MB** de música si reproduce todas las pistas en una partida larga.
- **Jugador:** Confirmado por inspección de código (`game-audio.service.ts:102, 121, 182, 209, 242, 269, 410, 438`) y pruebas unitarias (`game-audio.service.spec.ts:183-203`) que **no reproduce ni precarga ningún archivo MP3** ni composición procedural musical; solo sintetiza efectos locales con Web Audio API (0 bytes adicionales de MP3).

### Mediciones de rendimiento en Chrome Headless (`wrangler dev --local`, `1366×768`)

*Nota: `lighthouse` CLI no está instalado en el entorno y no se instalaron dependencias nuevas; por ello no se reportan puntuaciones Lighthouse ni TBT de Lighthouse, sino métricas directas vía PerformanceObserver / Navigation Timing en Chrome headless (`1366×768`, sin throttling de red/CPU):*

- **TTFB (`responseStart`):** `323 ms`
- **DOMContentLoaded:** `551 ms`
- **Load Event:** `554 ms`
- **LCP (`largest-contentful-paint`):** `2,516 ms` (asociado a la carga de fuentes / render inicial con consola WebGL)
- **CLS (`layout-shift`):** `0.0004`
- **Errores de consola / página:** `0` errores durante todo el recorrido de aterrizaje, lobby, editor de avatar, juego y podio.
- **Ruta `/dev/audio` en producción:** Responde HTTP `302` y redirige a `/` (verificado tanto vía `Invoke-WebRequest` como en navegación de Chrome headless).

---

## 5. Resultados de pruebas

| Suite / Comando | Archivos | Casos | Aprobados | Fallidos | Omitidos | Naturaleza / Observación |
| --- | --- | --- | --- | --- | --- | --- |
| `bun run test -- --watch=false` (`ng test`) | 12 | 66 | 66 | 0 | 0 | Unitarias en JSDOM; WebSocket y Web Audio simulados (`MockAudioContext`, `TestOfflineAudioContext`, `mockAudioService`). |
| `bun run test:worker` (`vitest run worker/room.spec.ts`) | 1 | 8 | 8 | 0 | 0 | Unitarias con `MockDoWebSocket`, KV en memoria y reloj simulado (`vi.useFakeTimers()`). |
| `bunx vitest run shared/utils/scoring.spec.ts` | 1 | 4 | 4 | 0 | 0 | Unitarias puras. **No ejecutado por ningún script de `package.json`** (`tsconfig.spec.json` solo incluye `src/**/*.spec.ts`). |
| Verificación defensiva y casos límite (scratch Bun) | 1 | 2 | 2 | 0 | 0 | Prueba local sobre `Room` (separación de roles, 30 jugadores + rechazo 31.º, 5 s/120 s, empates en 0, caracteres de control y desconexión durante pregunta). |
| **Total inventario existente** | **14** | **78** | **78** | **0** | **0** | **Sin cobertura medida** (paquete `@vitest/coverage-*` no instalado) y **sin pruebas de integración reales E2E en CI**. |

### Funcionalidades importantes sin cobertura automatizada

1. **Integración real HTTP + WebSocket + Durable Object SQLite** (solo existe prueba unitaria con KV en memoria).
2. **`worker/index.ts`** (colisiones de PIN, respuestas 404/503, cabeceras HTTP, enrutamiento `/api/rooms`).
3. **Componentes Angular de juego y 3D:** `GamePreview`, `GameHost`, `GamePlayer`, `VoteChart`, `Podium`, `AvatarEditor`, `Invite`, `Landing`, `Topbar` (no tienen archivos `.spec.ts` propios).
4. **Web Audio API real en navegador** (todas las pruebas actuales simulan `AudioContext` y `OfflineAudioContext`).
5. **Concurrencia real de `submitAnswer` + `alarm()`** y saturación de 30 WebSockets simultáneos.

---

## 6. Hallazgos ordenados por severidad

### P0 — Crítico
*No se identificaron hallazgos P0 confirmados en la versión actual.*

---

### P1 — Alto

#### `AUD-001` — `allowedHosts` con comodín `'*'` en el motor SSR
- **Categoría:** Seguridad / SSR  
- **Archivo y líneas:** `src/server.ts:3-5`  
- **Descripción:** `AngularAppEngine` se inicializa con `allowedHosts: ['localhost', '127.0.0.1', '*']`.  
- **Evidencia:** Durante `ng build`, Angular emite explícitamente la advertencia: *«Allowing all hosts via "*" is a security risk»*.  
- **Impacto:** Expone el renderizado SSR a riesgos de SSRF o envenenamiento de enlaces/caché mediante manipulación de cabeceras `Host` / `X-Forwarded-Host` si el proxy frontal no las normaliza estrictamente.  
- **Condiciones en que aparece:** En cualquier petición SSR en producción donde el cliente o un intermediario envíe una cabecera `Host` / `X-Forwarded-Host` arbitraria.  
- **Recomendación:** Restringir `allowedHosts` a los dominios reales de despliegue (p. ej. `*.workers.dev` y dominio propio) y validar/normalizar el host en `worker/index.ts`.  
- **Esfuerzo estimado:** Bajo (< 1 hora).  
- **Dependencias:** Ninguna.

#### `AUD-002` — Ausencia de límites de tamaño de mensaje, límite de sockets, validación de `Origin` y rate limiting
- **Categoría:** Seguridad / Estabilidad / Consumo Cloudflare  
- **Archivo y líneas:** `worker/index.ts:16-51`, `worker/room.ts:1507-1570`  
- **Descripción:** El endpoint WebSocket (`fetch` en `worker/room.ts:1507`) acepta cualquier conexión sin comprobar `Origin`, sin limitar cuántos WebSockets simultáneos (autenticados o no) permanecen abiertos en una sala, sin limitar el tamaño de `message` en `webSocketMessage` (`L1541`) y sin ningún control de frecuencia por socket o IP.  
- **Evidencia:** Inspección directa de `worker/index.ts` y `worker/room.ts:1507-1671`. El único control existente es `room.players.length >= room.maxPlayers` (30 jugadores unidos), pero un cliente puede abrir cientos de WebSockets sin enviar `JOIN_ROOM` ni `AUTH_HOST`, o enviar ráfagas de `TIME_SYNC` / JSON gigantes.  
- **Impacto:** Riesgo de agotamiento de memoria del isolate/DO (128 MB) o agotamiento de la cuota diaria gratuita de Cloudflare (100,000 requests/día) mediante spam de `POST /api/rooms`, conexiones WS masivas o payloads grandes.  
- **Condiciones en que aparece:** En despliegues públicos sin WAF/Rate Limiting delante del Worker.  
- **Recomendación:** Rechazar mensajes `> 4 KB` (o `ArrayBuffer`) antes de `JSON.parse`; validar `Origin` permitido en el handshake WS; limitar conexiones no autenticadas por sala (p. ej. cerrar si no envían `JOIN_ROOM`/`AUTH_HOST`/`RESUME_SESSION` en 10 s o superar un tope razonable de sockets como 40); aplicar rate limiting por socket (p. ej. `TIME_SYNC`, `UPDATE_AVATAR`) y Cloudflare Rate Limiting rules para `POST /api/rooms`.  
- **Esfuerzo estimado:** Medio (3–5 horas).  
- **Dependencias:** Ninguna.

#### `AUD-003` — Microdesconexión de jugador pendiente cierra prematuramente la pregunta (`ALL_ANSWERED`)
- **Categoría:** Integridad del juego / Reconexión  
- **Archivo y líneas:** `worker/room.ts:768-780`, `worker/room.ts:1092-1133`, `worker/room.ts:1331-1333`  
- **Descripción:** En `handleDisconnect`, tras marcar `player.connected = false`, el servidor invoca inmediatamente `await this.checkAutoEndQuestion(room, game)`. Como `getEligiblePlayers(room)` filtra `player.connected === true`, si el resto de jugadores conectados ya respondió, la pregunta termina al instante con `ALL_ANSWERED`.  
- **Evidencia:** Verificado en código (`worker/room.ts:1111, 1131`) y confirmado en prueba local (`AUDIT_FACT disconnect_remaining_player_auto_ends_question=true`).  
- **Impacto:** Un jugador móvil que pierda señal 1 segundo (dentro de su ventana válida de reconexión de 60 s) pierde la pregunta automáticamente con `0` puntos si los demás ya habían respondido, afectando la equidad competitiva.  
- **Condiciones en que aparece:** Cualquier pregunta activa donde todos los jugadores conectados menos uno ya hayan respondido y ese jugador sufra una desconexión transitoria.  
- **Recomendación:** Definir elegibilidad para cierre anticipado considerando jugadores con sesión aún vigente (o aplicar un breve periodo de gracia de varios segundos antes de auto-cerrar tras un `handleDisconnect`), distinguiendo `LEAVE_ROOM` voluntario de caída de red.  
- **Esfuerzo estimado:** Bajo-Medio (2–3 horas).  
- **Dependencias:** Ninguna.

#### `AUD-004` — Difusión $O(N^2)$ de `ROOM_STATE` completo y ausencia de caché HTTP para activos estáticos
- **Categoría:** Consumo Cloudflare / Rendimiento  
- **Archivo y líneas:** `worker/room.ts:1446-1453`, `worker/room.ts:1571-1589`, carpeta `public/` (sin `_headers`)  
- **Descripción:** Cada mutación de sala (`UPDATE_AVATAR`, `JOIN_ROOM`, `RESUME_SESSION`, `handleDisconnect`) llama a `saveRoom(room)`, que escribe todo el objeto `room` en KV y transmite `ROOM_STATE` completo (los hasta 30 jugadores con sus métricas de juego) a todos los sockets conectados. Además, la ausencia de `public/_headers` provoca que Cloudflare Assets sirva todos los estáticos con `Cache-Control: public, max-age=0, must-revalidate`.  
- **Evidencia:** Confirmado en `wrangler dev --local`: `/console.webp` y `/audio/music/lobby.mp3` devolvieron `Cache-Control: public, max-age=0, must-revalidate`. En una sala de 30 jugadores donde cada uno prueba 5 avatares antes de empezar, se envían $150 \times 31 = 4,650$ mensajes salientes de `ROOM_STATE` completo.  
- **Impacto:** Incremento sustancial de ancho de banda/revalidaciones en activos estáticos (especialmente los 11.36 MB de MP3 y `console.webp`) y latencia/CPU por serialización repetida en el DO.  
- **Condiciones en que aparece:** Salas con 20–30 participantes personalizando avatares y cargas repetidas de navegadores.  
- **Recomendación:** Añadir `public/_headers` con `Cache-Control: public, max-age=31536000, immutable` para JS/CSS/media con hash, y `public, max-age=86400` (o versionado) para `/audio/music/*.mp3` y `/console.webp`; evaluar eventos delta ligeros (`PLAYER_AVATAR_UPDATED`, `PLAYER_CONNECTED`) o throttling en el lobby para no retransmitir los 30 perfiles completos en cada clic de avatar.  
- **Esfuerzo estimado:** Bajo para `_headers` (< 30 min); Medio para eventos delta (3–4 horas).  
- **Dependencias:** Ninguna.

#### `AUD-005` — Condición de carrera en `GameAudioService` impide música de lobby al recargar como anfitrión
- **Categoría:** Audio / Reconexión  
- **Archivo y líneas:** `src/app/core/audio/game-audio.service.ts:60-62`, `L105`, `L111-116`  
- **Descripción:** Durante una recarga de página en `/sala/:pin` como anfitrión, `RoomPage` instancia `GameAudioService` mientras `connectionStatus()` está en `'CONNECTING'`, lo que pone `this.wasReconnecting = true` (`L60-62`). Luego llega `ROOM_STATE` antes que `HOST_AUTHENTICATED`: la primera ejecución entra por `pinChanged` (`L86-105`) y retorna en `L105` porque `isHost` aún es `false`, dejando `wasReconnecting = true`. Al llegar `HOST_AUTHENTICATED` (`isHost` cambia a `true`), la ejecución cae en `if (this.wasReconnecting && status === 'CONNECTED')` (`L111`) y retorna temprano en `L115` sin llamar a `startLobbyMusicAndPreload()`.  
- **Evidencia:** Trazado directo en `game-audio.service.ts:60-123` y `room.service.ts:611-632, 703-720`.  
- **Impacto:** El anfitrión queda sin música de lobby ni precarga de `question-01.mp3` tras refrescar el navegador en sala de espera.  
- **Condiciones en que aparece:** Al recargar `/sala/:pin` como anfitrión mientras la sala está en `WAITING`.  
- **Recomendación:** No marcar `wasReconnecting = true` para `CONNECTING` inicial (solo para `RECONNECTING`), o permitir iniciar/asegurar `lobby.mp3` tras `HOST_AUTHENTICATED` cuando `room.status === 'WAITING'`.  
- **Esfuerzo estimado:** Bajo (1 hora).  
- **Dependencias:** Ninguna.

---

### P2 — Medio

#### `AUD-006` — Popover de configuración de audio recortado fuera de pantalla en móvil (vista anfitrión)
- **Categoría:** Diseño responsivo / Accesibilidad  
- **Archivo y líneas:** `src/app/ui/topbar.css:210-212`  
- **Descripción:** En `@media (max-width: 510px)`, `.audio-popover` usa `right: -46px` relativo a `.audio-wrap`. Cuando el anfitrión está dentro de `/sala/:pin`, `Cerrar sala` y `Salir` ocupan la derecha del header, desplazando `.audio-wrap` hacia el centro y empujando `#audio-settings-popover` fuera del borde izquierdo.  
- **Evidencia:** Medido en Chrome headless a `320×568`: `getBoundingClientRect()` reportó `left: -68, right: 224` (`iw: 320`), y confirmado visualmente en `audio-popover-320x568.png` (etiquetas y controles cortados a la izquierda).  
- **Impacto:** Impide leer etiquetas y operar cómodamente el popover de audio en móviles pequeños cuando se es anfitrión.  
- **Condiciones en que aparece:** Anfitrión en `/sala/:pin` con ancho `<= 510 px` al abrir el panel de sonido.  
- **Recomendación:** Posicionar `.audio-popover` en móvil respecto a `header` (`position: relative` en `header` en lugar de `.audio-wrap` bajo `<= 510 px`, o `position: fixed; right: 14px; top: 70px;`).  
- **Esfuerzo estimado:** Bajo (< 1 hora).  
- **Dependencias:** Ninguna.

#### `AUD-007` — Pruebas de puntuación `shared/utils/scoring.spec.ts` excluidas de los scripts del proyecto
- **Categoría:** Pruebas automatizadas / Calidad  
- **Archivo y líneas:** `tsconfig.spec.json:10-13`, `package.json:12-13`, `shared/utils/scoring.spec.ts`  
- **Descripción:** `tsconfig.spec.json` solo incluye `src/**/*.spec.ts`, y `package.json` define `"test": "bun run audio:manifest && ng test"` y `"test:worker": "vitest run worker/room.spec.ts"`. Ningún script ejecuta `shared/utils/scoring.spec.ts`.  
- **Evidencia:** Al ejecutar `bun run test -- --watch=false`, Vitest solo corrió 12 archivos (66 casos) en `src/`. Al correr `bunx vitest run shared/utils/scoring.spec.ts` manualmente, pasaron 4 casos adicionales.  
- **Impacto:** Regresiones en las fórmulas de velocidad, rachas, desempates o `resolveComebackBadge` podrían pasar desapercibidas en CI/scripts locales.  
- **Condiciones en que aparece:** Siempre que se ejecuten los scripts estándar `bun run test` o `bun run test:worker`.  
- **Recomendación:** Incluir `shared/**/*.spec.ts` en `test:worker` (o crear un script `test:shared` ejecutado dentro de `test` / CI).  
- **Esfuerzo estimado:** Bajo (< 15 min).  
- **Dependencias:** Ninguna.

#### `AUD-008` — Validación incompleta de caracteres en apodos, `TIME_SYNC`, `ERROR.code` y mensajes desalineados
- **Categoría:** Seguridad / Consistencia cliente-servidor  
- **Archivo y líneas:** `worker/room.ts:212-219`, `worker/room.ts:1561`, `worker/room.ts:1574-1584`, `src/app/core/services/room.service.ts:59-87, 1168-1172`  
- **Descripción:**  
  1. `joinRoom` permite apodos con caracteres de control ASCII (`\u0000`) o controles bidireccionales Unicode (`\u202e`).  
  2. `TIME_SYNC` no comprueba `Number.isFinite(event.clientTime)`.  
  3. `RoomService.parseServerEvent` omite `code` al parsear `ERROR`, y `SERVER_ERROR_MESSAGES` solo mapea textos en inglés mientras `UPDATE_AVATAR` emite mensajes en español y `startGame` puede emitir `'Quiz has no questions'`.  
- **Evidencia:** Confirmado en prueba local (`AUDIT_FACT control_chars_nickname_accepted=true`) y lectura de `room.ts` / `room.service.ts`.  
- **Impacto:** Posible distorsión visual de UI/ranking mediante caracteres invisibles o de control (aunque Angular escapa HTML/XSS por defecto), y errores en inglés/inconsistentes si ocurre algún caso borde.  
- **Condiciones en que aparece:** Entrada maliciosa de apodo o eventos borde del servidor.  
- **Recomendación:** Rechazar o filtrar caracteres de control (`\p{Cc}`, `\p{Cf}`) en `nickname`, validar `Number.isFinite` en `TIME_SYNC`, mapear errores por `GameErrorCode` en lugar de texto libre y conservar `code` en `parseServerEvent`.  
- **Esfuerzo estimado:** Bajo (1–2 horas).  
- **Dependencias:** Ninguna.

#### `AUD-009` — Gestión de listeners en `AudioMusicService` tras `preload()` y `crossfade()` sin cancelación de temporizador
- **Categoría:** Audio / Memoria y ciclo de vida  
- **Archivo y líneas:** `src/app/core/audio/audio-music.service.ts:115-131`, `L294-298`, `L323-326`, `L469-476`  
- **Descripción:** `preload(id)` registra listeners `loadedmetadata` y `error` sin `AbortController`; al reproducir ese elemento precargado (`createActiveTrack`), `teardownCurrent()` solo aborta `target.events`, dejando sin limpiar los listeners previos de `preload`. Adicionalmente, `ngOnDestroy()` limpia el `Map` `preloadedElements` sin descargar `src`, y `crossfade()` usa `setTimeout` sin cancelarlo al destruir el servicio.  
- **Evidencia:** Lectura directa de `src/app/core/audio/audio-music.service.ts`.  
- **Impacto:** Posible fuga menor de nodos `HTMLAudioElement` en sesiones largas o cambio de vista, y riesgo de estado inconsistente si falla un elemento desmontado.  
- **Condiciones en que aparece:** Múltiples partidas/cambios de pista o destrucción del servicio durante un `crossfade`.  
- **Recomendación:** Asociar un `AbortController` por elemento desde `preload()` y abortarlo/liberar `src` también en `ngOnDestroy()` y `teardownCurrent()`; registrar el `timeout` de `crossfade` para cancelarlo en `stop()`/`ngOnDestroy()`.  
- **Esfuerzo estimado:** Bajo (1–2 horas).  
- **Dependencias:** Ninguna.

#### `AUD-010` — Multiplicidad de contextos WebGL2, inclusión de `dev-audio-page` en build de producción y ausencia de `@defer` en `RoomPage`
- **Categoría:** Rendimiento / Recursos  
- **Archivo y líneas:** `src/app/game/leaderboard.html:34`, `src/app/game/streak-flame.ts`, `src/app/game/crown.ts`, `src/app/game/flame-scene.ts`, `src/app/app.routes.ts:18-22`, `src/app/room/room-page.ts:34-45`  
- **Descripción:**  
  1. En `QUESTION_RESULTS`, el anfitrión puede montar simultáneamente hasta **7 contextos WebGL2** (`1 z-round-art + 1 z-crown + hasta 5 z-streak-flame`), y `flame-scene.ts`/`crown-scene.ts` no invocan `renderer.forceContextLoss()` en `dispose()`. En dispositivos móviles/Safari (límite típico de ~8 contextos) puede provocar pérdida de contexto en partidas largas o revanchas.  
  2. Aunque `/dev/audio` redirige a `/` en producción, Angular compila y emite `dev-audio-page` (`23.98 kB` browser / `23.67 kB` server) en `dist/`.  
  3. `RoomPage` carga de forma ansiosa `AvatarEditor`, `Podium`, `GamePreview`, `GameHost` y `GamePlayer` (`118.13 kB`).  
- **Evidencia:** Salida de `ng build` (`chunk-DYkKk82p.js` y `chunk-EZFKLVD3.mjs`) y lectura de `leaderboard.html`, `flame-scene.ts`, `room-page.ts`.  
- **Impacto:** Riesgo de `webglcontextlost` en móviles/proyectores de gama baja y peso innecesario de ~24 kB en el despliegue.  
- **Condiciones en que aparece:** Top 5 con múltiples rachas activas simultáneas o navegadores con límite estricto de contextos WebGL.  
- **Recomendación:** Compartir un solo canvas/renderer o usar CSS/SVG animado para las llamas de la tabla (reservando WebGL2 para escenas principales), añadir `forceContextLoss()` al liberar renderers pequeños, usar `@defer` para `app-podium` y `app-avatar-editor`, y excluir rutas `/dev` mediante configuración/fileReplacements en producción.  
- **Esfuerzo estimado:** Medio (3–5 horas).  
- **Dependencias:** Ninguna.

#### `AUD-011` — Ausencia de flujo real de revancha con el mismo PIN y corte alfabético del podio en empates múltiples
- **Categoría:** Integridad del juego / Consistencia funcional  
- **Archivo y líneas:** `worker/room.ts:990-1016`, `src/app/core/audio/game-audio.service.ts:72-106`, `src/app/game/podium.ts:30-36`  
- **Descripción:** `GameAudioService` implementa lógica y pruebas específicas para «revancha con el mismo PIN» (`FINISHED -> WAITING`), pero ni el backend (`worker/room.ts`) ni la UI (`podium.html`, `room-page.html`) soportan reiniciar una sala `FINISHED` a `WAITING`. Asimismo, en el podio (`podium.ts:35`), `winners()` aplica `.slice(0, 3)` por orden alfabético si hay >3 jugadores en los puestos 1–3 por empate múltiple (los demás quedan en `<details>Clasificación completa</details>`).  
- **Evidencia:** Búsqueda global en `src/`, `shared/` y `worker/` confirma que no existe evento ni botón de revancha; lectura de `podium.ts:30-36`.  
- **Impacto:** Expectativa de producto/audio no cubierta en el juego real; en empates masivos (p. ej. todos con 0 puntos), el podio solo muestra a los 3 primeros alfabéticamente.  
- **Condiciones en que aparece:** Fin de partida (`FINISHED`) o empates múltiples dentro del Top 3.  
- **Recomendación:** Implementar explícitamente `PLAY_AGAIN` / revancha en `Room` (reseteando stats con `createDefaultPlayerStats()`, limpiando `game`, cancelando `FINISHED_ROOM_EXPIRE` y regresando a `WAITING`) o alinear el alcance si cada partida usará nuevo PIN; en podio con empate múltiple >3, indicar visualmente el empate o expandir el resumen.  
- **Esfuerzo estimado:** Medio (3–4 horas).  
- **Dependencias:** Ninguna.

#### `AUD-012` — Objetivos táctiles inferiores a 44×44 px en móvil
- **Categoría:** Accesibilidad / Usabilidad móvil  
- **Archivo y líneas:** `src/app/ui/topbar.css:206-209`, `src/app/app.css:67-71`, `src/app/lobby.css:95-103`, `src/app/room/avatar-editor.css:14-19, 122-132`  
- **Descripción:** La inspección de cajas delimitadoras en Chrome headless (`320×568` y `390×844`) detectó varios botones por debajo de `44×44 px` (si bien superan el mínimo `24×24 px` de WCAG 2.2 AA): botón de sonido (`39×46`), `Salir` (`41×39`), `Cerrar sala` (`77×39`), `.kick-button` (`36×36`), botones de selección en `AvatarEditor` (`36×36` a `320 px`) y `.edit` / `.close` (`42×42`).  
- **Evidencia:** Salida JSON de `audit-ui.mjs` en `320×568` y `390×844`.  
- **Impacto:** Menor comodidad táctil en teléfonos pequeños o usuarios con dificultades motoras (posibles fallos en auditorías estrictas de 44/48 px como Lighthouse Tap Targets).  
- **Condiciones en que aparece:** Pantallas `<= 760 px` (y en desktop para `.kick-button` `36×36`).  
- **Recomendación:** Elevar `min-height`/`min-width` (o área táctil mediante pseudo-elemento) a `>= 44×44 px` en botones de cabecera, `.kick-button`, `.edit` y grillas del editor (p. ej. 3×2 en `< 380 px`).  
- **Esfuerzo estimado:** Bajo (1–2 horas).  
- **Dependencias:** Ninguna.

---

### P3 — Bajo

#### `AUD-013` — Código muerto (`src/app/ui/sounds.ts`)
- **Categoría:** Mantenibilidad / Limpieza  
- **Archivo y líneas:** `src/app/ui/sounds.ts:1-13`  
- **Descripción:** El servicio `Sounds` ya fue reemplazado por `AudioService` y no tiene consumidores en el proyecto.  
- **Evidencia:** `Select-String` en `src/`, `shared/` y `worker/` solo encuentra la propia definición.  
- **Impacto:** Ruido mínimo en el repositorio.  
- **Recomendación:** Eliminar `src/app/ui/sounds.ts`.  
- **Esfuerzo estimado:** Trivial (< 5 min).

#### `AUD-014` — `GameTimerService.recordTimeSync()` calcula `clockOffsetMs` sin efecto en el temporizador activo
- **Categoría:** Mantenibilidad / Temporización  
- **Archivo y líneas:** `src/app/core/services/game-timer.service.ts:66-98`  
- **Descripción:** `recordTimeSync` actualiza `clockOffsetMs` y llama a `recalculate()`, pero `recalculate()` usa `monotonicDeadline` calculado únicamente a partir de `event.serverTime` en `startPhase()` (no usa `clockOffsetMs` cuando `serverTime > 0`, que siempre ocurre).  
- **Impacto:** Ninguno en funcionamiento normal (usar `phaseEndsAt - serverTime` evita problemas de reloj del cliente, aunque no compensa latencia de bajada en `QUESTION_STARTED`).  
- **Recomendación:** Aprovechar `rtt / 2` medido o simplificar `clockOffsetMs` si no se requiere compensación de latencia de red.  
- **Esfuerzo estimado:** Bajo (< 1 hora).

#### `AUD-015` — Tipos de Wrangler desactualizados y ausencia de `Cache-Control: no-store` en `GET /api/rooms/:pin`
- **Categoría:** Configuración / Seguridad defensiva  
- **Archivo y líneas:** `worker-configuration.d.ts`, `worker/index.ts:71`  
- **Descripción:** `wrangler dev` advierte *«Your types might be out of date. Re-run wrangler types»*; adicionalmente `GET /api/rooms/:pin` (`worker/index.ts:71`) responde JSON sin `Cache-Control: no-store` (presente en `POST /api/rooms` en línea 30).  
- **Impacto:** Riesgo de tipos desfasados al añadir D1 y posible cacheo intermedio del estado inicial de sala si un proxy cachea JSON GET.  
- **Recomendación:** Ejecutar `bun run cf-typegen` y añadir `headers: { 'Cache-Control': 'no-store' }` en `GET /api/rooms/:pin`.  
- **Esfuerzo estimado:** Trivial (< 15 min).

#### `AUD-016` — Definición de «% de aciertos» en `VoteChart` respecto a respondidos vs participantes
- **Categoría:** UX / Integridad de visualización  
- **Archivo y líneas:** `src/app/game/vote-chart.ts:61-66`  
- **Descripción:** `percent()` divide `correctCount` entre `correctCount + incorrectCount` (los que respondieron), excluyendo a quienes no respondieron (`unansweredCount`). En la captura de `Pregunta 2` con 0 correctas, 1 incorrecta y 2 sin responder muestra `0% de aciertos`; con 2 correctas, 1 incorrecta y 1 sin responder muestra `67% de aciertos` en lugar de `50%`.  
- **Impacto:** Posible ambigüedad interpretativa para el anfitrión.  
- **Recomendación:** Aclarar en etiqueta (p. ej. `67% de quienes respondieron`) o dividir entre `result.totalEligible` si se busca tasa global de acierto.  
- **Esfuerzo estimado:** Trivial (< 15 min).

#### `AUD-017` — Guard `WebGL2RenderingContext` omitido en `Crown`
- **Categoría:** Consistencia defensiva  
- **Archivo y líneas:** `src/app/game/crown.ts:42-50`  
- **Descripción:** A diferencia de `Arcade`, `RoundArt`, `StreakFlame`, `AvatarEditor` y `Podium`, `Crown` no comprueba `if (!window.WebGL2RenderingContext) return;` antes de importar `crown-scene`.  
- **Impacto:** En navegadores sin WebGL2, descarga `crown-scene.js` (718 B) antes de que `studio()` retorne `undefined`.  
- **Recomendación:** Añadir el mismo guard previo al `import('./crown-scene')`.  
- **Esfuerzo estimado:** Trivial (< 5 min).

#### `AUD-018` — Subconjuntos tipográficos no utilizados en español
- **Categoría:** Optimización de recursos  
- **Archivo y líneas:** `src/styles.css:1-3`, `dist/browser/media/`  
- **Descripción:** `@fontsource-variable/*` empaqueta subconjuntos `vietnamese` (`8,528 B`), `latin-ext` (`37,808 B` combinados) y `.woff` legado (`19,264 B`).  
- **Impacto:** Despreciable en transferencia inicial (los navegadores modernos solo descargan los subconjuntos `latin` declarados en `unicode-range`, comprobado en Chrome headless donde se descargaron 3 archivos `.woff2` por `97.4 kB`), pero suma ~65.6 kB a los artefactos desplegados.  
- **Recomendación:** Opcional: importar solo los CSS `latin` si se desea reducir el número de archivos estáticos.  
- **Esfuerzo estimado:** Trivial (< 15 min).

#### `AUD-019` — Modularización preventiva de `Room` DO y `RoomService`
- **Categoría:** Arquitectura / Mantenibilidad  
- **Archivo y líneas:** `worker/room.ts` (1,693 líneas), `src/app/core/services/room.service.ts` (1,224 líneas)  
- **Descripción:** Ambos archivos tienen buena cohesión interna para el MVP, pero concentran demasiadas áreas de cambio (protocolo, reconexión, alarmas, puntuación, juego, UI errors) como para seguir creciendo cómodamente en la Fase 4.  
- **Recomendación:** Extraer validadores de protocolo, lógica de cálculo de resultados de ronda y parser de eventos antes de sumar D1 y editor de quizzes.  
- **Esfuerzo estimado:** Medio (4–6 horas).

#### `AUD-020` — Cabeceras HTTP de seguridad en respuestas HTML/SSR
- **Categoría:** Seguridad defensiva  
- **Archivo y líneas:** `worker/index.ts:74-75`, `src/server.ts:7-23`  
- **Descripción:** Las respuestas SSR de `/`, `/sala/:pin` y `/api/health` no incluyen cabeceras de endurecimiento como `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` ni `Permissions-Policy`.  
- **Evidencia:** Comprobado en `wrangler dev --local` (`CSP=` y `XFO=` vacíos en todas las rutas).  
- **Impacto:** Menor defensa en profundidad frente a XSS (relevante porque `hostToken` y `sessionToken` se guardan en `sessionStorage`, como ya advierte el comentario de `SessionStorageService`).  
- **Recomendación:** Añadir cabeceras de seguridad estándar en `worker/index.ts` (cuidando compatibilidad con WebSockets, WebGL/blobs y estilos inline de Angular si se activa CSP).  
- **Esfuerzo estimado:** Medio (2–3 horas).

---

## 7. Riesgos potenciales (no confirmados como fallo activo)

1. **Intercalación asíncrona durante `endCurrentQuestion` / `submitAnswer`:** En `worker/room.ts:782-797`, `endCurrentQuestion` marca `isEndingQuestion = true` y hace `await this.removeAlarmTask(GAME_PHASE_TASK_KEY)` antes de fijar `game.phase = 'QUESTION_RESULTS'`. En `submitAnswer` (`L678-724`), si llegara un mensaje WebSocket mientras `removeAlarmTask` está suspendido, `submitAnswer` vería `game.phase === 'QUESTION_ACTIVE'`, emitiría `ANSWER_ACCEPTED` y escribiría en `game.answers` (aunque el bucle posterior de `endCurrentQuestion` leería `game.answers` del objeto compartido en memoria o almacenamiento). Conviene fijar `game.phase = 'QUESTION_RESULTS'` (o bloquear `isEndingQuestion` también en `submitAnswer`) antes de cualquier `await`.
2. **Crecimiento de `playedDedupeKeys` en sesiones prolongadas sin reinicio:** `AudioService.playedDedupeKeys` (`src/app/core/audio/audio.service.ts:55`) acumula claves si el usuario permanece en la app entre múltiples partidas sin pasar por `resetSession()` o cambio de PIN, aunque `GameAudioService` limpia el prefijo `${pin}:` al cambiar de sala o volver al lobby.
3. **Evaluación de `Invite` en SSR:** `Invite` (`src/app/room/invite.ts:45-50`) accede a `inject(DOCUMENT).location.origin`. Actualmente es seguro porque `Invite` solo se renderiza cuando `room()` no es `null` (únicamente en navegador tras conectar el WebSocket), pero fallaría en SSR si en el futuro se hidratara `room()` desde el servidor.
4. **Incompatibilidad de `allow-empty` en `ngClass` / prácticas Angular 22:** Se verificó que el código sigue correctamente las reglas de `AGENTS.md` (sin `@HostBinding`/`@HostListener`, sin `CommonModule`, sin `standalone: true` explícito, usando `@Service()`, `inject()`, `input()`, `output()`, `linkedSignal()`, `NgOptimizedImage` y `@if`/`@for`).

---

## 8. Revisión de consumo de Cloudflare

### Cuotas vigentes consultadas (fuente oficial: `developers.cloudflare.com`, consultado el 16/12/2026)

- **Workers Free Plan:** `100,000` solicitudes/día (reset 00:00 UTC), `10 ms` de tiempo CPU por invocación, `128 MB` RAM por isolate, límite de bundle descomprimido de `64 MiB` (el antiguo límite de 3 MB comprimidos fue retirado).
- **Workers Static Assets (Free):** Hasta `20,000` archivos por versión, `25 MiB` por archivo, **solicitudes a activos estáticos gratuitas e ilimitadas** (no consumen las 100,000 solicitudes/día del Worker ni pasan por el Worker salvo miss/SSR).
- **Durable Objects (Free Plan):** Solo disponible con backend **SQLite** (`new_sqlite_classes`, correctamente configurado en `wrangler.jsonc`); máximo `100` clases; `5 GB` almacenamiento total por cuenta (`10 GB` por DO, `8 MB` máx. por fila/KV); **cuota compartida de `100,000` requests/día y `13,000 GB-segundos/día`**.
- **WebSocket Hibernation y facturación:**
  - Los mensajes WebSocket **entrantes** se cuentan a razón **20:1** (`20` mensajes entrantes = `1` request facturable).
  - Los mensajes **salientes** y pings de protocolo **no se cobran como requests**.
  - Mientras el Durable Object hiberna (sockets abiertos mediante `ctx.acceptWebSocket` sin código ejecutándose), **no consume duración facturable (GB-s)**.
  - Cada invocación de `alarm()` y cada método RPC (`room.create`, `room.getState`) cuenta como 1 request.

### Estimación por partida (1 anfitrión + 30 jugadores, 10 preguntas)

*Separación explícita: los valores siguientes son **estimaciones analíticas** basadas en el flujo observado en `worker/index.ts` y `worker/room.ts` (pendientes de medición empírica en Prompt 10.2).*

| Concepto | Cálculo estimado por partida (30 jugadores, 10 preguntas) | Equivalente en cuota DO/Worker |
| --- | --- | --- |
| HTTP API (`POST /api/rooms`, 30× `GET /api/rooms/:pin`, 31× SSR `/`, `/sala/:pin`) | ~62–93 requests HTTP + 31 RPCs (`create` + `getState`) | ~124 requests |
| Conexiones WebSocket iniciales (handshake) | 31 upgrades WS | 31 requests |
| Mensajes WS entrantes (`TIME_SYNC`, `AUTH_HOST`, `JOIN_ROOM`, 3×`UPDATE_AVATAR`, `START_GAME`, 300×`SUBMIT_ANSWER`, 10×`END_QUESTION`, 10×`NEXT_QUESTION`) | ~440 mensajes entrantes | ~22 requests (ratio 20:1) |
| Invocaciones de `alarm()` (countdown + 10×preview + 10×timeout/cancel + 1×finished) | ~12–22 alarmas ejecutadas | ~22 requests |
| **Total estimado por sala completa** | — | **~200 requests/partida** (~0.2% de la cuota diaria gratuita) |
| Tráfico estático sin caché (`public/_headers` ausente) | 1 anfitrión (~12 MB MP3+JS+WebP) + 30 jugadores (~0.7 MB cada uno) | ~33 MB (gratis en Assets, pero genera revalidaciones innecesarias) |

**Cuellos de botella potenciales para Cloudflare Free:**
1. **`angular.fetch(request)` en SSR:** Cada visita a `/` o `/sala/:pin` ejecuta Angular SSR en el Worker (`index.js` de `2.31 MB` con `Three.js` en el bundle del servidor) dentro del límite estricto de **`10 ms` de CPU** del plan gratuito. Conviene medir `CPU time` real en `wrangler dev` / métricas de Cloudflare para confirmar que no supere los 10 ms bajo concurrencia.
2. **Escrituras KV redundantes:** `saveRoom()` y `saveGameState()` se invocan tras cada acción individual; con 30 jugadores respondiendo en ráfaga, son 30 escrituras completas del objeto `game` (incluyendo `results` crecientes) por pregunta. A 5–10 preguntas está muy por debajo de los límites, pero con quizzes largos de 50 preguntas + imágenes conviene almacenar respuestas/resultados de forma incremental por clave.

---

## 9. Preparación para la Fase 4 (D1, Drizzle ORM, autenticación y editor)

### Qué está listo

- **`QuizRepository` (`worker/quizzes/quiz-repository.ts`):** La interfaz `QuizRepository` (`getDefaultQuiz`, `getQuizById`) ya existe como frontera de abstracción en `Room`, lista para sustituirse por `D1QuizRepository`.
- **Contratos compartidos (`shared/types/quiz.ts`):** `Quiz`, `Question` y `PublicQuestion` ya separan los datos públicos de `correctOptionId`, y `ServerGameState` guarda `quizId` y `quizTitle`.

### Acoplamientos y bloqueantes a resolver antes de Fase 4

1. **Dependencia de `getDefaultQuiz()` único en `startGame()` (`worker/room.ts:509`):** `Room.create(pin, hostToken)` no recibe `quizId`, y `startGame()` siempre llama `getDefaultQuiz()`. Para soportar biblioteca y quizzes personalizados, `POST /api/rooms` y `Room.create` deberán aceptar `quizId` (y opcionalmente hacer *snapshot* del quiz en el estado del DO al crear/iniciar la partida para evitar que ediciones posteriores rompan partidas en curso).
2. **Consulta repetida en `nextQuestion()` (`worker/room.ts:968-970`):** Cada `NEXT_QUESTION` consulta `quizRepository.getQuizById(game.quizId)`! Con D1 eso supondría una lectura SQL en cada transición de pregunta. **Recomendación:** guardar las preguntas del quiz activo (o hacer snapshot en KV/SQLite del DO al iniciar la partida) para cero lecturas D1 durante la partida.
3. **Almacenamiento monolítico de `game` en KV:** `ServerGameState` serializa todas las respuestas y todos los `results` en una sola clave `'game'`. Al añadir historial de partidas hacia D1 o quizzes más largos, conviene separar la persistencia final de resultados para exportarla a D1 al finalizar la partida (`finishRoom`).
4. **Autenticación y roles de creador:** Hoy solo existe un `hostToken` efímero por sala. La Fase 4 necesitará middleware de sesión/JWT en `worker/index.ts`, separación de rutas públicas (`/api/rooms/:pin`, `/api/health`) vs autenticadas (`/api/quizzes`, `/api/history`), y validación de propiedad (`ownerId`) antes de permitir iniciar o editar un cuestionario.
5. **Cuestionarios con imágenes:** `Question` y `AnswerOption` en `shared/types/quiz.ts` no tienen `imageUrl` / `mediaKey`. Se requerirá almacenar imágenes en **Cloudflare R2** (o Cloudflare Images) con validación de tipo/tamaño, CSP actualizada y soporte en `PublicQuestion` / `GamePreview`.

---

## 10. Plan de pruebas de carga (Metodología para Prompt 10.2)

Sin ejecutar pruebas de carga todavía, se define la metodología reproducible para el siguiente hito:

### Variables a instrumentar y medir

1. **Solicitudes HTTP por partida:** Contabilizar `POST /api/rooms`, `GET /api/rooms/:pin`, SSR HTML y activos estáticos mediante logs de `wrangler dev` / Worker Analytics.
2. **Mensajes WebSocket por partida:** Contar mensajes entrantes vs salientes por tipo (`ROOM_STATE`, `UPDATE_AVATAR`, `SUBMIT_ANSWER`, `ANSWER_PROGRESS`, `QUESTION_ENDED`) con un cliente sintético en Bun (`30` WebSockets + `1` Host WS).
3. **Lecturas y escrituras en DO Storage:** Envolver `ctx.storage.kv.get/put/delete` en modo de telemetría de test para medir bytes leídos/escritos por ronda y por partida completa.
4. **Ejecuciones de alarmas:** Registrar cuántas veces dispara `alarm()` y cuántas veces se reprograma `setAlarm` / `deleteAlarm` por partida.
5. **Tiempo de actividad del Durable Object y CPU:** Medir duración activa entre mensajes y confirmar hibernación entre preguntas/en lobby, así como tiempo CPU de SSR (`< 10 ms`).
6. **Transferencia de recursos estáticos:** Medir transferencia total con caché fría vs caliente (antes y después de añadir `public/_headers`).

### Escenarios propuestos para Prompt 10.2

- **Escenario A (Nominal):** 1 sala con 20 jugadores, 10 preguntas, 3 cambios de avatar por jugador, respuesta escalonada.
- **Escenario B (Pico por sala):** 1 sala con 30 jugadores enviando `SUBMIT_ANSWER` en ráfaga dentro de los primeros 500 ms (validar colas de DO, `isEndingQuestion` y tamaño de `ROOM_STATE`).
- **Escenario C (Multisala simultánea):** 5 salas simultáneas × 25 jugadores (125 WebSockets concurrentes) en `wrangler dev --local` / entorno staging, verificando aislamiento por PIN, consumo de CPU por request y proyección diaria contra las `100,000 req/día` gratuitas.

---

## 11. Plan de correcciones priorizado

1. **Sprint corto de endurecimiento (antes de usuarios reales / despliegue público):**
   - `AUD-001`: Restringir `allowedHosts` en `src/server.ts`.
   - `AUD-002`: Limitar tamaño de mensajes WS (`4 KB`), conexiones no autenticadas por sala, validar `Origin` y añadir rate limiting básico.
   - `AUD-003`: Evitar cierre prematuro de pregunta al desconectarse temporalmente un jugador pendiente.
   - `AUD-004` + `AUD-015`: Añadir `public/_headers` para cacheo agresivo de estáticos/MP3 y `Cache-Control: no-store` en `GET /api/rooms/:pin`.
   - `AUD-005`: Corregir `wasReconnecting` en `GameAudioService` para recargas del anfitrión.
2. **Estabilización UI, pruebas y rendimiento (antes de Fase 4):**
   - `AUD-006` + `AUD-012`: Corregir posicionamiento móvil de `.audio-popover` y ajustar targets táctiles a `>= 44 px`.
   - `AUD-007`: Integrar `shared/utils/scoring.spec.ts` en los scripts de test (`package.json`).
   - `AUD-008`: Filtrar caracteres de control/bidi en apodos, `Number.isFinite` en `TIME_SYNC` y traducción por `GameErrorCode`.
   - `AUD-009` + `AUD-010`: Limpiar listeners `preload` en `AudioMusicService`, reducir contextos WebGL2 simultáneos en `Leaderboard`, excluir `dev-audio-page` del build de producción y aplicar `@defer` en `RoomPage`.
   - `AUD-011`: Definir e implementar (o retirar de `GameAudioService`) el flujo de revancha con mismo PIN.
3. **Limpieza y desacoplamiento previo a D1/Auth (`AUD-013`–`AUD-020`):**
   - Eliminar `src/app/ui/sounds.ts`, regenerar `cf-typegen`, añadir cabeceras de seguridad HTTP, hacer snapshot de quiz en el DO al crear/iniciar partida y modularizar `Room` / `RoomService`.

---

## 12. Limitaciones de la auditoría

- **Sin pruebas de carga reales:** Según lo indicado, las pruebas de estrés multisala y de 30 jugadores en ráfaga quedaron planificadas para el Prompt 10.2.
- **Audio verificado con mocks en test:** No existe un banco de pruebas automatizadas con `AudioContext` / `OfflineAudioContext` real del navegador (las pruebas existentes usan `MockAudioContext` y `TestOfflineAudioContext`).
- **Sin Lighthouse CLI instalado:** No se instaló `lighthouse` para respetar la regla de no añadir dependencias; se capturaron métricas equivalentes de rendimiento (`TTFB`, `DCL`, `LCP`, `CLS`) y layout/a11y directamente vía Chrome DevTools Protocol (`headless`) sobre `wrangler dev --local`.
- **Entorno local (`wrangler dev --local`):** Los tiempos de red, latencia WebSocket y límites de CPU de 10 ms en producción de Cloudflare Workers solo pueden validarse de forma definitiva en un entorno real desplegado (staging).

---

## 13. Recomendación argumentada

| Nivel de preparación | Veredicto | Justificación |
| --- | --- | --- |
| **Pruebas internas** | **Apto** | El ciclo completo de juego (creación, unión, avatares, countdown, preview, preguntas, puntuación, desempates, podio, reconexión básica y audio) funciona de extremo a extremo, las 78 pruebas automatizadas pasan y los defectos detectados no impiden jugar en entorno controlado. |
| **Pruebas con usuarios reales (beta cerrada)** | **Requiere correcciones previas menores (P1 recomendadas)** | Puede probarse tras corregir `AUD-003` (cierre prematuro en microdesconexión móvil), `AUD-005` (música de lobby al recargar como host), `AUD-006` (popover de audio recortado en móviles de 320 px) y añadir `public/_headers` (`AUD-004`) para no penalizar la recarga de los 11.36 MB de música. |
| **Despliegue público abierto** | **Requiere correcciones previas obligatorias** | No es recomendable abrirlo públicamente sin resolver antes `AUD-001` (`allowedHosts: ['*']`), `AUD-002` (tamaño máximo WS, tope de sockets no autenticados, validación de `Origin` y rate limiting para proteger memoria y cuota gratuita de Cloudflare), `AUD-008` (sanitización de apodos) y `AUD-020` (cabeceras de seguridad HTTP), además de ejecutar el plan de carga del Prompt 10.2. |
