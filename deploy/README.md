# Despliegue

Todo el sistema en un servidor con Docker: nginx, frontend, backend y PostgreSQL, en un solo dominio.

```
internet → nginx :80 ─┬─ /api/…  → backend:3000 → postgres:5432
                      └─ el resto → frontend:3000 → backend:3000
```

Solo nginx publica un puerto. La API y la base quedan en la red interna.

## Puesta en marcha

1. Clonar los dos repositorios, uno al lado del otro. Si el frontend está en otro lugar, definir `FRONTEND_DIR`.
2. Copiar `.env.example` como `.env` y completar los valores.
3. Desde esta carpeta:

   ```bash
   docker compose up -d --build --wait
   ```

`APP_URL` queda escrita en el frontend al construirlo: si cambia, hay que volver a correr el comando con `--build`.

## Qué falta para publicar

- **HTTPS.** La cookie de sesión es `Secure`: sin https, el panel solo funciona en `localhost`.
- **Migraciones.** Todavía se usa `synchronize: true`, que puede borrar datos al cambiar el esquema.
- **Respaldo** diario fuera del servidor, con una restauración probada.
- **Monitoreo:** aviso si se cae el sitio y registro de errores.

## Decisiones

- nginx le informa a la API la IP real de la conexión y descarta la que mande el cliente. Si algún día hay un CDN adelante, hay que configurar `set_real_ip_from`; si no, todos los clientes compartirían los límites.
- El seguimiento en vivo acepta 50 conexiones por IP. Es amplio porque muchos celulares comparten la IP de su operador.
- Los límites de memoria y los valores de PostgreSQL son para un servidor de 8 GB.

Para probarlo en una PC, con datos y carga: [`perf-testing`](../backend_pedidos/perf-testing/README.md).
