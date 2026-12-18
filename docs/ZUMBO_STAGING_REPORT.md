# Informe de Entorno Staging — Zumbo

**Fecha:** 2026-12-17  
**Estado de despliegue remoto:** **PENDIENTE DE AUTENTICACIÓN EN CLOUDFLARE** (`wrangler whoami` reportó sesión no autenticada).  
**URL de staging:** Pendiente hasta ejecutar `bun x wrangler login` y `bun run deploy:staging`.

---

## 1. Configuración aplicada

Se configuraron tres entornos independientes en `wrangler.jsonc`:
- **`development`** (`zumbo-dev`): `ENVIRONMENT = "development"`, `ALLOWED_HOSTS = "localhost,127.0.0.1,[::1]"`, Durable Object `ROOMS` (`Room`), observabilidad habilitada.
- **`staging`** (`zumbo-staging`): `ENVIRONMENT = "staging"`, `ALLOWED_HOSTS = "zumbo-staging.*.workers.dev"`, Durable Object `ROOMS` (`Room`) aislado de producción, observabilidad habilitada, `upload_source_maps: true`.
- **`production`** (raíz `zumbo`): `ENVIRONMENT = "production"`, `ALLOWED_HOSTS = "*.workers.dev"`, Durable Object `ROOMS` (`Room`), observabilidad habilitada.

Scripts añadidos en `package.json`:
- `build:staging`
- `deploy:staging:dry-run`
- `deploy:staging`
- `logs:staging`
- `test:load:staging`

---

## 2. Verificación de seguridad y build

- **`ALLOWED_HOSTS`:** Restringido en staging a `zumbo-staging.*.workers.dev`.
- **Validación de `Origin` en WebSocket:** Activa en `worker/index.ts` mediante `isAllowedHost` / `ALLOWED_HOSTS`.
- **Límites de conexiones y rate limiting:** Conservados sin cambios (`MAX_PLAYERS = 30`, límites de mensajes y tasa por segundo).
- **Cabeceras HTTP:** Configuradas en `public/_headers` y respuestas del Worker.
- **Herramientas de desarrollo:** La ruta `/dev/audio` en `src/app/app.routes.ts` está protegida con `canMatch: [() => isDevMode()]`, por lo que no es accesible en el build de staging/producción.
- **Pruebas automatizadas:**
  - `bun run test:worker`: 20/20 tests pasando (`worker/room.spec.ts`).
  - `bun run test:shared`: 6/6 tests pasando (`nickname.spec.ts`, `scoring.spec.ts`).

---

## 3. Auditoría de discrepancias del informe 10.2 (`docs/ZUMBO_LOAD_TEST_REPORT.md`)

Se verificó el código fuente de `worker/quizzes/quiz-repository.ts` y `scripts/load-tests/scenarios.ts`:
- El cuestionario por defecto (`default-general-es`) contiene **5 preguntas** (`q-1` a `q-5`), no 10 como indicaba erróneamente la tabla del informe 10.2.
- Desglose exacto corregido:

| Escenario | Preguntas ejecutadas | Respuestas posibles | Omitidas intencionalmente | Enviadas | Aceptadas | Rechazadas | Perdidas |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **A (Nominal, 20 jug.)** | 5 | 100 | 6 (`skipRate: 0.1`) | 94 | 94 | 0 | 0 |
| **B1 (Pico prog., 30 jug.)** | 5 | 150 | 0 (`skipRate: 0`) | 150 | 150 | 0 | 0 |
| **B2 (Pico simult., 30 jug.)** | 5 | 150 | 0 (`skipRate: 0`) | 150 | 150 | 0 | 0 |

El informe `docs/ZUMBO_LOAD_TEST_REPORT.md` fue actualizado para corregir la referencia de 10 preguntas a 5 preguntas.

---

## 4. Comparativa Local vs. Staging y Consumo de Infraestructura

- **Métricas observadas en local (Prompt 10.2):** P95 = 11.61–15.28 ms (1 sala, 20–30 jug.), P95 = 52.48–62.10 ms (5 salas × 30 jug.), 0 errores.
- **Métricas observadas en staging remoto:** *No disponibles aún* (requiere autenticación del propietario con `bun x wrangler login` y ejecución progresiva desde 5 jugadores hasta 5 salas × 30 jugadores).
- **Estimación de consumo diario (partidas de 5 preguntas, ~20–30 jugadores/partida, sin activar servicios de pago):**
  - **1 partida/día:** ~35 req. Worker, ~150–200 msgs WS.
  - **5 partidas/día:** ~175 req. Worker, ~750–1,000 msgs WS.
  - **10 partidas/día:** ~350 req. Worker, ~1,500–2,000 msgs WS.
  - **25 partidas/día:** ~875 req. Worker, ~3,750–5,000 msgs WS.
  - **50 partidas/día:** ~1,750 req. Worker, ~7,500–10,000 msgs WS.
  - **100 partidas/día:** ~3,500 req. Worker, ~15,000–20,000 msgs WS.
  *(Nota: bajo plan gratuito de Cloudflare Workers / Durable Objects, estas cifras sirven como referencia preliminar hasta medir el consumo real en el dashboard de Cloudflare tras desplegar staging).*

---

## 5. Limitaciones, riesgos y recomendaciones

- **Limitación actual:** No se pudo completar el despliegue remoto ni la validación progresiva contra `zumbo-staging` porque Wrangler no tiene sesión autenticada en este entorno.
- **Recomendaciones:**
  1. Ejecutar `bun x wrangler login` con la cuenta del propietario.
  2. Ejecutar `bun run deploy:staging` y anotar la URL `https://zumbo-staging.<subdominio>.workers.dev`.
  3. Ejecutar la validación remota progresiva (5 → 20 → 30 jugadores → reconexiones → respuestas simultáneas → 3×20 → 5×30) monitoreando `bun run logs:staging` y las cuotas en el panel de Cloudflare.
  4. Completar `docs/ZUMBO_MANUAL_TEST_CHECKLIST.md` con dispositivos reales antes de abrir la beta cerrada.

---

## 6. Conclusión: ¿Está preparado para beta cerrada y Fase 4?

- **Preparación técnica (código y configuración):** **Sí**, el código, la seguridad, los tests unitarios y la configuración de entornos están listos.
- **Preparación operativa (despliegue y validación en red real):** **Pendiente** de autenticación en Cloudflare, despliegue de `zumbo-staging`, pruebas de carga remotas progresivas y checklist en dispositivos reales. Una vez completados estos pasos sin errores críticos, Zumbo estará listo para la beta cerrada y para iniciar la Fase 4.
