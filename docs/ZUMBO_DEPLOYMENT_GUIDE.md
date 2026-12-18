# Guía de Despliegue a Staging — Zumbo

## 1. Requisitos previos

- **Bun** instalado (`bun --version`).
- Cuenta de **Cloudflare** con permisos para Workers y Durable Objects.
- **No** desplegar a producción desde esta guía; usar siempre `--env staging`.

---

## 2. Autenticación en Wrangler

Verificar si hay sesión activa:
```bash
bun x wrangler whoami
```

Si no estás autenticado, iniciar sesión:
```bash
bun x wrangler login
```
*(Alternativamente, en CI/CD, definir la variable de entorno `CLOUDFLARE_API_TOKEN` con permisos de Workers).*

---

## 3. Validación previa al despliegue

1. Ejecutar pruebas automatizadas:
   ```bash
   bun run test:all
   ```
2. Compilar y ejecutar dry-run de staging:
   ```bash
   bun run deploy:staging:dry-run
   ```

---

## 4. Despliegue a Staging

```bash
bun run deploy:staging
```

Al finalizar, Wrangler mostrará la URL asignada, por ejemplo:
`https://zumbo-staging.<tu-subdominio>.workers.dev`

---

## 5. Monitoreo y pruebas remotas progresivas

1. Abrir logs en tiempo real:
   ```bash
   bun run logs:staging
   ```
2. Ejecutar pruebas de carga progresivas contra la URL de staging (comenzando con 5 jugadores, luego 20, 30, reconexiones, respuestas simultáneas, 3×20 y 5×30), revisando métricas y cuotas en el dashboard de Cloudflare entre cada paso.
