# PENDING.md

> El análisis de seguridad del 2026-12-22 y su estado están en [SECURITY.md](SECURITY.md).

## Seguridad / infraestructura
- [x] **[Alta]** IP real del cliente detrás de nginx — **Resuelto** en `deploy/nginx/nginx.conf`: informa la IP de la conexión y descarta la que mande el cliente.
- [ ] Revisar `trust proxy` si se agrega CDN/LB delante de nginx (pasaría a 2+ hops)
- [ ] `synchronize: true` → pasar a migraciones antes de deploy
- [ ] [Baja] products.controller.ts:55,66; tenants.controller.ts:35-40 — El `fileFilter` de las
      subidas valida el MIME declarado por el cliente (`Content-Type`), que es falseable: un archivo
      no-imagen con `Content-Type: image/png` pasa el filtro (Cloudinary lo rechaza o transforma
      después, pero el buffer ya llegó al servidor). Validación real requiere inspección por magic
      bytes (p. ej. paquete `file-type`), decisión descartada para el MVP por no agregar dependencias.

## Code quality (deferred)
- [x] `APP_URL` del enlace de WhatsApp — **Resuelto** (commit `600d270`): se lee con `ConfigService` al armar el enlace.
- [x] Separar `orders.service.ts` — **Resuelto**: las lecturas pasaron a `orders-query.service.ts` y el mensaje de WhatsApp a `utils/whatsapp-message.util.ts`.
- [ ] `@Exclude()` en `password` de User depende de `ClassSerializerInterceptor` — no está registrado global. Hoy no se filtra nada pero es frágil.
- [ ] Cloudinary `deleteImage` fire-and-forget puede dejar imágenes huérfanas (bajo impacto)
- [x] Índices faltantes — **Resuelto**: `orders (tenant_id, created_at)` y las claves foráneas que se consultan.
- [x] Ruta `/menu` muerta en TenantMiddleware — **Resuelto**: se quitó.
- [ ] Lookup de slug redundante en rutas `/admin/*` (JWT ya trae tenantId)
- [ ] [Baja] Frontend: 7 renders con `next/image` usan un ternario por truthiness sobre URLs de la API, sin validar. El backend ya sanea `imageUrl`, `logo` y `banner` (commit `509400f`), así que el riesgo residual es bajo: queda sobre todo **carritos viejos guardados en `localStorage`** (que no pasan por el backend al renderizar) y **hosts distintos de Cloudinary**. Mitigación: el helper `isValidImageUrl` de `frontend_pedidos/lib/utils/image.ts` ya existe y se usa en el menú, el pedido manual y la impresión. Falta aplicarlo en: `app/(public)/[tenant]/checkout/CheckoutContent.tsx:382`, `app/(public)/[tenant]/page.tsx:36,52`, `app/(public)/[tenant]/info/InfoNegocioContent.tsx:45`, `app/(admin)/admin/(protected)/menu/menu-manager.tsx:418`, `app/(admin)/admin/(protected)/configuracion/config-manager.tsx:608,642`, `components/admin/ProductFormModal.tsx:164`. Nota: `next.config.ts` solo permite `https://res.cloudinary.com`, así que cualquier otro host falla igual en `next/image`, con o sin URL válida.
- [ ] [Baja] Backend (`backend_pedidos/package.json`): separar el script `lint` en `lint` (solo lectura, `eslint` sin `--fix`) y `lint:fix` (`eslint --fix`). Hoy `npm run lint` **reescribe archivos fuera del alcance de la tarea**: al correrlo se reformatearon `orders.service.ts`, `orders.controller.ts`, `orders-sse.service.ts` y `app.module.ts` sin que fueran parte del trabajo.
- [x] ESLint no revisaba `test/` — **Resuelto**: `test/tsconfig.json` incluye las pruebas y el lint queda en cero. `test/scratch/` está excluido.
- [ ] [Baja] Agregar `.gitattributes` (`* text=auto eol=lf`) para normalizar fin de línea. El repo no tiene `.gitattributes` y en Windows git reporta "LF will be replaced by CRLF"; ya manusearon archivos que figuraban modificados sin diferencia de contenido (solo EOL), lo que hace ruido en `git status` y riesgo de conflictos. La normalización requiere `git add --renormalize .` y **va en un commit aparte**, sin mezclarlo con cambios funcionales.

## Auditoría backend — en curso
- [x] Menú público con soft-deleted (Iteración 1)
- [x] TOCTOU en updateStatus (Iteración 2)
- [x] Rate limiting real (Iteración 3)
- [x] trust proxy (Iteración 4)
- [x] Leak de Subjects en SSE (Iteración 5) — commit `50c27ea`: `OrdersSseService` cuenta las conexiones y cierra el stream con la última.

## Hallazgos de auditoría de documentación (2026-09)
- [x] [Alta] orders.service.ts — **Resuelto**: `create()` guarda `total = subtotal + deliveryFee`, igual que lo que muestra el checkout.
- [x] [Alta] products.service.ts:155-166 — **Resuelto**: `ProductsService.findForOrder()` (antes `findOneForOrder()`) ahora Inner JOINea a `category` con `isActive = true AND deletedAt IS NULL`, la misma regla que el catálogo público (`findAll()`). Un pedido de un producto con categoría oculta o borrada devuelve 400. QA verificada: los tres casos (categoría oculta, categoría borrada, producto de otro tenant) dan 400.
- [x] [Alta] orders.controller.ts:35, app.module.ts:29-35 — **Resuelto**: `POST /:tenant/orders`
      ahora tiene `@Throttle({ default: { limit: 10, ttl: 60000 } })` (`ttl` en ms) y cuenta por
      `req.ip`; el límite global de 100k/min se mantiene intencional. QA verificada: 10×201 y el
      11º en 429, con `Retry-After` en el 429 y `X-RateLimit-*` en el 201. Queda pendiente el
      bloqueante de X-Forwarded-For de arriba, sin el cual el contador es compartido por proxy.
- [x] [Media] auth.controller.ts:19 — **Resuelto**: `AuthController` tenía `@UseGuards(ThrottlerGuard)`
      además del `ThrottlerGuard` global de `app.module.ts`, así que cada request de esas rutas
      se contaba **dos veces** contra el mismo key y el límite efectivo era la mitad
      (`POST /auth/register` cortaba en el 3º request en vez del 6º; `login` en el 6º en vez del 11º).
      Se quitó el `@UseGuards` de clase: el guard global ya cubre. QA verificada con
      `backend_pedidos/test/scratch/qa-orders-throttle.ts`.
- [x] [Alta] products.controller.ts:55,66; tenants.controller.ts:35-40 — **Resuelto**: multipart con
      `limits.fileSize` y `fileFilter` en productos y tenant. `src/common/utils/upload-limits.util.ts`
      expone `imageUploadLimits(maxFiles)` (5 MB por archivo → `413`) e `imageFileFilter()` (solo
      `image/jpeg`, `image/png`, `image/webp` → `400` con el tipo recibido en el mensaje), aplicados en
      `products.controller.ts` (`FileInterceptor('image')`, `files: 1`) y `tenants.controller.ts`
      (`FileFieldsInterceptor`, `files: 2` para logo + banner). El filtro corre en multer, antes del
      service: un archivo rechazado no llega a Cloudinary. El límite es 5 MB exactos (busboy corta en
      `fileSize === limit`, por eso el `+1` en el helper). QA: `test/scratch/qa-upload-limits.ts` y
      `test/scratch/qa-tenant-upload-limits.ts`. Queda el residuo [Baja] de MIME falseable de arriba.
- [ ] [Media] tenant.middleware.ts:14-24 — No se valida que el slug de la URL coincida con el tenantId del JWT en rutas protegidas (no hay fuga porque manda el JWT, pero falta 403 como defensa en profundidad). Enlazar con ítem existente "Lookup de slug redundante en rutas /admin/*" sin duplicarlo. El comportamiento actual quedó congelado en `backend_pedidos/test/tenant-isolation.e2e-spec.ts` (casos "cookie de A contra slug de B devuelve los datos de A" y "cookie de A contra slug de B escribe en A"), así que un cambio a 403 se ve al instante en la suite.
- [x] [Media] La sesión no comprobaba al usuario — **Resuelto**: `JwtStrategy.validate()` busca al usuario activo, de ese local y con la misma versión de sesión.
- [x] [Media] categories.service.ts:62 — **Resuelto**: `CategoriesService.runFindAll()` pasa el mismo filtro al count (`{ tenantId, ...(onlyActive && { isActive: true }) }`), así que en el listado público `total` y `totalPages` coinciden con las filas listadas. La rama admin queda igual (ya excluía los borrados por `@DeleteDateColumn`).
- [x] [Baja] `getRawMany()` sin tipar en `categories.service.ts` — **Resuelto**.
- [ ] [Baja] app.module.ts:63-81 — GET /:tenant/orders/:id, PATCH /:tenant/orders/:id/status y GET /:tenant/orders/:id/whatsapp-link no pasan por el TenantMiddleware (no es fuga, solo registrarlo).
- [ ] [Baja] categories.service.ts:102-114,116-123 — PATCH categories/:id/activate y /hide devuelven productCount siempre 0; GET/POST/PATCH categories/:id devuelven la entidad cruda sin productCount.
- [ ] [Baja] categories.controller.ts:68-70; products.controller.ts:78-80; tenants.controller.ts — Los DELETE devuelven 200 con cuerpo vacío en vez de 204 (decidir si se agrega @HttpCode(204) o se deja).
- [ ] [Baja] categories.service.ts, products.service.ts — Restore/recover de Category y Product no implementado en el MVP.
- [X] [Media] lib/context/CartContext.tsx:21 — Frontend: CartContext usa la clave única 'cart' en localStorage, compartida entre tenants; al navegar a otro negocio en el mismo navegador se mezclan carritos.
- [x] [Baja] `CORS_ORIGIN` sin definir caía a `*` — **Resuelto**: en producción la API no arranca si falta `CORS_ORIGIN`, `APP_URL` o `JWT_SECRET` (`core/config/check-production-env.ts`).
- [x] [Media] orders.service.ts — **Resuelto en el backend**: `create()` rechaza con `400` los pedidos con el local cerrado. El bloqueo en el frontend también está (ítem aparte).
- [x] [Media] `is_open` es un interruptor manual y los horarios no abren ni cierran el local — **Resuelto en el frontend**: sigue siendo manual y `ShopStatusCard` aclara en el panel si entran pedidos, combinándolo con los horarios.
- [x] [Baja] CU-07 (botón "Recibir actualizaciones por WhatsApp") — **Resuelto**: se eliminó `PATCH /:tenant/orders/:uuid/customer/phone`. Ninguna pantalla lo usaba y dejaba cambiar el teléfono a cualquiera con el enlace.
- [x] [Media] Frontend: con el local cerrado (`isOpen = false`) el carrito y el checkout no se bloqueaban — **Resuelto**: `ClosedNotice` avisa en el menú, el carrito y el checkout, y los botones para agregar, continuar y enviar quedan deshabilitados. El carrito guardado se conserva y se puede editar.
- [x] [Baja] Ruta `/registro` duplicada en el frontend — **Resuelto**: se borró. El registro está en `/register`.
- [x] [Baja] Copia vieja de la documentación en la carpeta principal — **Resuelto**: pasó a la carpeta `archivo/`.
- [x] [Baja] Frontend: la tarjeta del pedido en el panel no mostraba las instrucciones de entrega (`delivery.notes`) — **Resuelto**.
- [ ] [Baja] Frontend: falta la UI para configurar `maxOrderTime` (hora tope de pedidos) en horarios y excepciones. Mientras tanto se calcula como el cierre menos la demora.
- [x] [Media] El menú público y el panel mostraban hasta 100 productos — **Resuelto** en el frontend: `fetchAllPages` trae todas las páginas.
- [x] [Baja] La tarjeta del pedido en el panel no mostraba la dirección ni el teléfono — **Resuelto**.
- [x] [Media] Frontend: abrir un local o un pedido que no existe daba error 500 — **Resuelto**: responden 404 con una página que lo explica (`lib/api/or-not-found.ts`).
- [ ] [Media] Frontend: la portada (`/`) todavía es la plantilla de Next, en inglés ("To get started, edit the page.tsx file"). Definir qué mostrar antes de publicar.
- [ ] [Baja] Frontend: los tamaños de los íconos (`text-xl`, `text-5xl`…) no se aplican y salen todos de 24 px, porque los estilos de Google le ganan a los de Tailwind. Con `!` (`text-6xl!`) sí se aplican. Corregirlo cambia el aspecto de muchas pantallas: revisarlas.
- [ ] [Baja] El frontend arma las páginas en un solo hilo y es lo primero que se satura (ver `backend_pedidos/perf-testing/README.md`). Para más adelante, con bastantes clientes: guardar unos 10 segundos el inicio y el menú en nginx (un cambio de precio o el cierre del local tardaría eso en verse) y, si no alcanza, correr dos copias.
- [x] [Media] Frontend: la tipografía de íconos pesaba 1,1 MB — **Resuelto**: se piden solo los 82 usados (`lib/icons.ts`, 30 KB) y una prueba avisa si falta uno.
- [ ] [Baja] Frontend: medir la carga con las fotos de un menú real. Next las achica en el servidor; Cloudinary puede entregarlas ya achicadas.
- [ ] [Baja] `order_adjustments` y `order_status_history` se guardan, pero ninguna pantalla los usa todavía.
- [ ] [Baja] `npm audit` del backend: quedan 2 avisos moderados que dependen de pasar a TypeORM 1.
- [ ] [Media] Frontend: Normalizar el diseño y layout de las cards (productos/pedidos) para garantizar uniformidad visual y evitar variaciones de altura o desalineaciones según el contenido o la cantidad de información de cada una.
- [ ] [Baja] Evaluar e implementar una vista de tabla alternativa para el listado de pedidos en el panel admin, permitiendo al dueño alternar mediante un toggle entre vista de cards y vista de tabla según su preferencia de gestión.

### TODO/FIXME encontrados en el código
- Ningún comentario `// TODO` o `// FIXME` hallado en backend (src/) ni frontend (app/, components/, lib/, hooks/).
