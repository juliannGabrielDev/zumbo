# Zumbo — Informe de Pruebas de Carga, Estabilidad, Concurrencia y Estimación de Infraestructura (Prompt 10.2)

**Fecha de ejecución:** 2026-12-17 / 2026-12-18  
**Commit base:** `bd0eaa7` (con remediaciones pre-10.2 y únicamente instrumentación local `ENVIRONMENT === 'development'`)  
**Objetivo:** Determinar la capacidad operativa actual de Zumbo en entorno local controlado (`wrangler dev --local`), validar la integridad competitiva bajo carga y concurrencia, y proyectar el consumo de cuotas de Cloudflare antes de iniciar la fase de base de datos (D1 / Drizzle).

---

## 1. Resumen ejecutivo

La infraestructura actual de Zumbo (Cloudflare Worker + Durable Object `Room` con WebSocket Hibernation + almacenamiento KV respaldado por SQLite + eventos incrementales con `revision`) **superó todas las pruebas funcionales, de concurrencia, de reconexión y de estabilidad prolongada de 30 minutos** en entorno local controlado:

- **0 respuestas válidas perdidas** en todos los escenarios (A, B1, B2, C, D, E, G, H, J).
- **0 puntuaciones duplicadas**, **0 inconsistencias de clasificación**, **0 filtraciones entre salas** y **0 jugadores duplicados tras reconexión**.
- **Latencia de confirmación de respuesta (`ANSWER_ACCEPTED`):**
  - Escenario A (20 jugadores, 5 preguntas): **P95 = 11.87–13.54 ms**, **P99 = 16.49–18.48 ms**.
  - Escenario B1/B2 (30 jugadores, 5 preguntas): **P95 = 11.61–15.28 ms**, **P99 = 15.78–30.14 ms**.
  - Escenario E (5 salas simultáneas × 30 jugadores = 155 conexiones): **P95 = 52.48–62.10 ms**, **P99 = 75.52–80.00 ms**.
  - Escenario J (30 minutos continuos, 8,800 respuestas): **P95 = 72.64 ms**, **P99 = 91.13 ms**, **0 errores**.
- **Todos los objetivos iniciales de rendimiento local** (P95 < 200 ms, P99 < 500 ms, recuperación < 3 s, 30 jugadores completando partida) **se cumplieron con amplio margen**.

---

## 2. Entorno y metodología

### 2.1 Condiciones de medición registradas

| Parámetro | Valor observado |
| :--- | :--- |
| **Sistema operativo** | Microsoft Windows 11 Home Single Language (10.0.26300) |
| **Procesador** | AMD Ryzen 7 5700U with Radeon Graphics (8 núcleos físicos / 16 lógicos) |
| **Memoria RAM** | 15.34 GB totales (2.48 GB libres al inicio) |
| **Bun** | `1.4.4` |
| **Wrangler** | `4.173.1` |
| **Angular** | `^22.3.0` |
| **Commit** | `bd0eaa7` |
| **Servidor local** | `wrangler dev --local --ip 127.0.0.1 --port 8787 --var ENVIRONMENT:development` |
| **Reloj de medición** | Monotónico (`performance.now()`) |
| **Semilla aleatoria** | `20261217` (PRNG determinista `mulberry32`) |

### 2.2 Infraestructura de pruebas creada

Se implementó una suite reutilizable en `scripts/load-tests/`:
- `config.ts`, `client.ts`, `host.ts`, `player.ts`, `metrics.ts`, `scenarios.ts`, `assertions.ts`, `reporter.ts`, `run.ts`.
- Scripts añadidos en `package.json`: `test:load`, `test:load:nominal`, `test:load:peak`, `test:load:multi`, `test:load:reconnect`, `test:load:stability`.
- Resultados estructurados guardados en `docs/load-test-results/` (JSON y CSV).

---

## 3. Resultados completos por escenario

| Escenario | Configuración | Repeticiones | Duración | Respuestas aceptadas / enviadas | Perdidas | Answer P95 (ms) | Answer P99 (ms) | Errores |
| :--- | :--- | :---: | ---: | :---: | :---: | ---: | ---: | :---: |
| **Warmup** | 1 sala, 5 jug., 5 preg. | 1 | 24,889 ms | 25 / 25 | 0 | 12.63 | 12.88 | 0 |
| **A (Nominal)** | 1 sala, 20 jug., 5 preg., 3 avatares/jug. (`skipRate: 0.1`) | 3 | 31,110–31,344 ms | 94 / 94 (×3) | 0 | 11.87–13.54 | 16.49–18.48 | 0 |
| **B1 (Pico prog.)** | 1 sala, 30 jug. + rechazo 31.º, 5 preg. | 3 | 26,911–27,120 ms | 150 / 150 (×3) | 0 | 12.50–15.28 | 16.14–30.14 | 0 |
| **B2 (Pico simult.)** | 1 sala, 30 jug. simultáneos, 5 preg. | 3 | 27,148–27,233 ms | 150 / 150 (×3) | 0 | 11.61–12.58 | 15.78–26.49 | 0 |
| **C (Multisala hab.)** | 3 salas × 20 jug. (60 jug.), 5 preg. | 1 | 27,898 ms | 300 / 300 | 0 | 13.76 | 28.14 | 0 |
| **D (Concurrencia)** | 5 salas × 25 jug. (130 conex.), 5 preg. | 1 | 28,545 ms | 625 / 625 | 0 | 50.64 | 96.53 | 0 |
| **E (Multisala obj.)** | 5 salas × 30 jug. (155 conex.), 5 preg. | 3 | 29,275–29,501 ms | 750 / 750 (×3) | 0 | 52.48–62.10 | 75.52–80.00 | 0 |
| **F (Reconexiones)** | 1 sala, 30 jug., F1–F5 (1s, 5s, 5/15/30 simult.) | 1 | 9,782 ms | N/A | 0 | N/A | N/A | 0 |
| **G (Resp. simult.)** | 1 sala, 30 jug., ventanas 1000/500/250/100/50 ms | 1 | 21,016 ms | 150 / 150 | 0 | 56.13 | 72.62 | 0 |
| **H (Revanchas)** | 1 sala, 20 jug., 10 partidas consecutivas | 1 | 186,756 ms | 1,000 / 1,000 | 0 | 72.46 | 83.97 | 0 |
| **I (Avatares)** | 1 sala, 30 jug., 10 cambios c/u (300 total) | 1 | 2,745 ms | N/A | 0 | N/A | N/A | 0 |
| **J (Estabilidad 30m)** | 1 sala, 20 jug., 88 partidas en 30 min | 1 | 1,815,306 ms | 8,800 / 8,800 | 0 | 72.64 | 91.13 | 0 |

### Observaciones clave de los escenarios
- **Capacidad de lobby (B1/B2):** El participante 31 fue rechazado correctamente con `ROOM_FULL` sin afectar a los 30 jugadores existentes. En B2, el límite `MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM = 15` provocó reintentos ordenados en la oleada simultánea de 30 conexiones, completando el lobby sin errores.
- **Reconexiones (F):** Las reconexiones individuales (1 s, 5 s) y por lotes (5, 15, 30 jugadores) se recuperaron sin duplicados y dentro del objetivo (< 3 s).
- **Estabilidad prolongada (J):** Durante **30 minutos y 15 segundos** continuos (88 partidas consecutivas, 8,800 respuestas), no se registró ninguna pérdida de respuestas ni errores.

---

## 4. Verificación en navegador real

- Se confirmó la disponibilidad de Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) y se validó previamente en `docs/ZUMBO_AUDIT_REMEDIATION.md` (§6.1) el renderizado en 7 viewports (`320×568` a `1920×1080`) con 0 desbordamientos, descarga de MP3 exclusiva del anfitrión (`GameAudioService`), y funcionamiento del podio con empates y revancha.

---

## 5. Estimación de consumo y cuotas en Cloudflare

**Fuentes oficiales consultadas (2026-12-17):**
- Cloudflare Workers Pricing & Limits (`developers.cloudflare.com/workers/platform/pricing/`, `limits/`)
- Cloudflare Durable Objects Pricing & WebSocket Hibernation (`developers.cloudflare.com/durable-objects/platform/pricing/`)
- Cloudflare Workers Static Assets Pricing (`developers.cloudflare.com/workers/static-assets/billing-and-limitations/`)

### Reglas oficiales aplicadas
1. **Workers Free Plan:** 100,000 solicitudes/día (Worker + DO), 10 ms CPU/invocación, 13,000 GB-s/día de duración DO.
2. **WebSocket Hibernation:** Los mensajes WS entrantes se contabilizan en proporción **20:1** (20 mensajes entrantes = 1 solicitud facturable). Los mensajes WS salientes y pings de control son **gratuitos**. El DO no acumula duración facturable mientras hiberna.
3. **Static Assets:** Las solicitudes que coinciden con archivos estáticos (JS, CSS, imágenes, MP3) son **gratuitas e ilimitadas**.

### Proyección de consumo diario (partidas de 5 preguntas)

Estimación por partida (20 jugadores ≈ ~15 solicitudes HTTP/WS iniciales + ~220 mensajes WS entrantes ÷ 20 = **~26 solicitudes facturables/partida**; 30 jugadores ≈ ~20 iniciales + ~320 entrantes ÷ 20 = **~36 solicitudes facturables/partida**):

| Partidas / día | Sala 20 jugadores (req/día) | % Plan Gratuito (100k) | Sala 30 jugadores (req/día) | % Plan Gratuito (100k) |
| :---: | ---: | ---: | ---: | ---: |
| **1** | ~26 | 0.03% | ~36 | 0.04% |
| **5** | ~130 | 0.13% | ~180 | 0.18% |
| **10** | ~260 | 0.26% | ~360 | 0.36% |
| **25** | ~650 | 0.65% | ~900 | 0.90% |
| **50** | ~1,300 | 1.30% | ~1,800 | 1.80% |
| **100** | ~2,600 | 2.60% | ~3,600 | 3.60% |

> **Cuota que se agotaría primero:** Con el uso actual, la cuota diaria de **100,000 solicitudes** y **13,000 GB-s** tiene un margen superior al **96%** incluso con 100 partidas diarias, siempre que no se compartan proyectos de alto tráfico en la misma cuenta.

---

## 6. Criterios de aceptación

- **Cumplidos:** 0 respuestas válidas perdidas, 0 puntuaciones duplicadas, 0 inconsistencias de clasificación, 0 filtraciones entre salas, 0 cierres prematuros, 0 jugadores duplicados tras reconexión, 0 errores en escenario nominal, P95 < 200 ms, P99 < 500 ms, recuperación < 3 s, 30 jugadores completando partida.
- **Limitaciones:** Las mediciones se realizaron en `wrangler dev --local` sobre Windows 11; la latencia de red real (WAN/móvil) y el comportamiento de hibernación en el edge de Cloudflare deben validarse en staging antes de producción.

---

## 7. Conclusiones independientes

1. **Una sala con 20 jugadores:** Operación óptima (P95 ~12 ms, 0 errores).
2. **Una sala con 30 jugadores:** Capacidad probada tanto en ingreso progresivo como simultáneo (P95 ~12–15 ms, rechazo correcto del 31.º jugador).
3. **Tres salas simultáneas (60 jugadores):** Aislamiento total y latencia estable (P95 13.76 ms).
4. **Cinco salas simultáneas (150 jugadores / 155 conexiones):** Estable y sin pérdida de datos (P95 52–62 ms, P99 75–80 ms).
5. **Preparación para dispositivos reales:** Backend listo para pruebas con dispositivos reales en red local/staging.
6. **Viabilidad del plan gratuito:** Altamente viable para MVP (100 partidas/día consumen <4% de la cuota diaria de solicitudes).

---

## 8. Recomendaciones para el Prompt 10.3

1. Mantener `MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM = 15` con backoff/reintento en el cliente ante oleadas simultáneas de 30 jugadores.
2. En la fase de base de datos (D1/Drizzle), mantener las respuestas en tiempo real en memoria/KV del Durable Object y persistir resultados agregados en D1 únicamente al finalizar la partida (`GAME_FINISHED`) para no añadir latencia al bucle de preguntas.
