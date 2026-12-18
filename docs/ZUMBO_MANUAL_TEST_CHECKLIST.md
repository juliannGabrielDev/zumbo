# Checklist de Validación Manual en Dispositivos Reales — Zumbo

**Estado:** Pendiente de ejecución humana. No marcar como completado hasta verificar en dispositivos reales contra `zumbo-staging`.

---

## 1. Compatibilidad de navegadores y dispositivos

- [ ] **Android (Chrome móvil):** Crear/unirse a sala, avatar, responder preguntas, leaderboard, podio.
- [ ] **iOS (Safari móvil):** Crear/unirse a sala, WebSocket estable, audio tras interacción del usuario, podio.
- [ ] **Chrome de escritorio:** Vista de anfitrión y jugador, QR de invitación, animaciones 3D.
- [ ] **Firefox de escritorio:** Vista de anfitrión y jugador, WebSocket y renderizado sin errores en consola.
- [ ] **Safari de escritorio:** Vista de anfitrión y jugador, WebSocket, audio y layout.
- [ ] **Diferentes tamaños de pantalla:** Móvil pequeño (360px), móvil grande (430px), tablet (768px), escritorio (1280px+).

---

## 2. Conectividad, red y ciclo de vida móvil

- [ ] **WiFi estable:** Partida completa de 5 preguntas sin desconexiones.
- [ ] **Datos móviles (4G/5G):** Unirse por PIN/QR y completar partida.
- [ ] **Cambio de red durante una pregunta (WiFi ↔ Datos móviles):** El jugador reconecta automáticamente y conserva su estado/puntuación.
- [ ] **Bloqueo y desbloqueo del teléfono:** Al desbloquear, el cliente sincroniza la fase actual del juego sin duplicar jugador.
- [ ] **Aplicación en segundo plano (30–60 s):** Al volver al primer plano, el cliente recupera el estado actual de la sala.
- [ ] **Reconexión del anfitrión:** El anfitrión recarga o pierde conexión brevemente y recupera el control de la sala.

---

## 3. Audio, música y flujo de partida

- [ ] **Audio y música:** Música de lobby, preguntas, leaderboard y victoria; efectos de sonido; botón de silencio/volumen en topbar.
- [ ] **Revancha y regreso al lobby:** Al finalizar el podio, iniciar revancha o volver al lobby funciona para anfitrión y jugadores.

---

## 4. Prueba de aceptación con 20–25 participantes reales

- [ ] **Sala con 20–25 personas reales** conectadas simultáneamente desde sus propios dispositivos.
- [ ] **0 caídas de sala** durante toda la partida.
- [ ] **Latencia percibida aceptable** al enviar respuestas y mostrar resultados.
- [ ] **Puntuaciones y podio consistentes** en todos los dispositivos al finalizar.
