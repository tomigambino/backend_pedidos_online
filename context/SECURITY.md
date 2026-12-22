# Análisis de seguridad

Hecho el 2026-12-22 sobre el backend y el frontend. Los puntos marcados con **(probado)** se comprobaron contra una copia de la API con una base descartable. El resto sale de leer el código.

Al resolver un punto, tildarlo acá y anotar cómo quedó.

## Resuelto

- [x] **[Alta] Pedidos con renglones ilimitados (probado).** Cada renglón hacía una consulta a la base, sin tope. Con 10 pedidos de 1.400 renglones desde una sola IP, el menú de todos los locales pasaba de 6 ms a 3,3 s.
  - Ahora hay un máximo de 50 renglones (`MAX_ORDER_ITEMS`) y 100 unidades por renglón (`MAX_ITEM_QUANTITY`), y los productos se buscan en una sola consulta (`ProductsService.findForOrder()`).
  - Repetida la prueba: los pedidos de 1.400 renglones dan `400` y el menú tardó como mucho 95 ms. Con 10 pedidos de 50 renglones, 54 ms.
- [x] **[Alta] No se podía cambiar la contraseña.** Se cambia desde el menú de la cuenta (`POST /auth/change-password`), que pide la actual y cierra las demás sesiones. Falta recuperarla cuando se olvida: está en "Antes de publicar".
- [x] **[Media] Cambio de teléfono con el enlace de seguimiento (probado).** `PATCH /:tenant/orders/:uuid/customer/phone` era público y funcionaba incluso con el pedido entregado. Se eliminó: ninguna pantalla lo usaba.

## Pendiente de una decisión de Tomás

- [ ] **[Alta] Registro abierto (probado).** Tomás todavía no decidió si implementa el registro público o lo elimina. **No tocarlo hasta que lo defina.** Si queda abierto, hay que resolver:
  - No se verifica el email: se puede usar el de otra persona.
  - Una cuenta puede subir imágenes a Cloudinary casi sin límite (solo rige el global de 100.000 por minuto). No se probó.
  - Acepta `admin`, `register` y `auth` como slug, que chocan con rutas del sistema. Hace falta una lista de nombres reservados.
  - Revela si un email ya tiene cuenta (`Email ya registrado`).

## Antes de publicar (servidor)

- [ ] **[Alta] Recuperar la contraseña olvidada.** Plan aprobado por Tomás el 2026-12-22. El dueño tiene que poder hacerlo solo.
  - **Etapa 2, el enlace: hecha el 2026-12-22.** `POST /auth/reset-password`, la pantalla `/admin/restablecer` y `npm run password-link -- <email>`, que genera el enlace a mano. Mandarlo solo al número que ya se tiene del dueño, nunca a uno desconocido que lo pida.
  - **Etapa 3, el email:** falta. `POST /auth/forgot-password` (el enlace ya lo arma `PasswordResetService.createLink()`) y la pantalla `/admin/recuperar`, a la que tiene que llevar "¿Olvidaste la clave?" del login. Se manda con Resend (plan gratis). Hacen falta el dominio, sus registros DNS y la cuenta de Resend. En desarrollo, el enlace se muestra en la consola.
  - **Reglas:** el enlace vence a los 30 minutos, sirve una sola vez y lleva el código después del `#`. Hasta 3 emails por hora por cuenta, además del límite por IP. La respuesta es la misma, y tarda lo mismo, exista o no el email. Al usarlo se aumenta `tokenVersion` y se anulan los demás enlaces. No sirve para usuarios desactivados.
  - El email del dueño tiene que ser correcto: hay que confirmarlo al dar de alta el local.
- [ ] **[Alta] El puerto de la API no tiene que quedar accesible desde internet**, solo a través de nginx. Entrando directo se puede falsear `X-Forwarded-For` y saltear los límites: 30 intentos de login seguidos sin bloqueo **(probado)**.
- [ ] **[Alta] `X-Forwarded-For` en nginx.** Detalle en [PENDING.md](PENDING.md).
- [ ] **[Alta] `synchronize: true`** → migraciones. Puede borrar datos al cambiar el esquema.
- [ ] **[Alta] Variables de producción:** `NODE_ENV=production` (sin eso la cookie viaja sin `Secure`), un `JWT_SECRET` nuevo y largo, `CORS_ORIGIN`, y un usuario de base propio en lugar de `postgres`.
- [ ] **[Alta] Mismo dominio para la API y el panel.** La cookie de sesión no lleva `Domain`: con subdominios distintos, el servidor de Next no la recibe y el panel no funciona.
- [ ] **[Alta] No correr `database/seed.sql` en producción:** crea un usuario cuya contraseña está escrita en el repositorio.
- [ ] **[Media] Límite de conexiones al seguimiento en vivo.** Aceptó 300 simultáneas desde una IP **(probado)**. Se resuelve con `limit_conn` en nginx.
- [ ] **[Baja] Limitar las imágenes a la cuenta propia de Cloudinary.** `next.config.ts` (frontend) acepta cualquier cuenta de `res.cloudinary.com`, así que un tercero podría usar `/_next/image` para procesar imágenes suyas con nuestro servidor. Agregar `pathname: '/<cuenta>/**'` al `remotePatterns`, con la cuenta que se use en producción (`CLOUDINARY_CLOUD_NAME`). Antes, revisar que no haya imágenes guardadas de otra cuenta: dejarían de verse.

## Mejoras del código

- [ ] **[Media] Datos personales en el seguimiento (probado).** El enlace muestra nombre, teléfono y dirección para siempre. Conviene ocultarlos un tiempo después de la entrega. También devuelve ids internos (`tenantId`, `customer.id`) que la página no necesita.
- [ ] **[Media] Login limitado solo por IP.** Falta un límite por cuenta.
- [ ] **[Baja] Entradas que dan 500 en vez de 400 (probado):** un pedido sin `customer` (a `@ValidateNested()` le falta `@IsDefined()`) y un `page` gigante (a `PaginationDto` y a `FindOrdersQueryDto` les falta un máximo). Las cantidades enormes ya se resolvieron con el tope de unidades.
- [ ] **[Baja] Textos y colores sin validar (probado).** `UpdateTenantDto` acepta cualquier largo y contenido, por ejemplo un nombre de 50.000 caracteres. Falta `@MaxLength` y exigir formato hexadecimal en los colores. Pasa lo mismo con el nombre y la descripción de productos.
- [ ] **[Baja] Tipo de imagen falseable.** Se resuelve con `allowed_formats` en `CloudinaryService.uploadImage()`, sin agregar dependencias.
- [ ] **[Baja] Cerrar sesión en un dispositivo no anula el token (probado):** solo borra la cookie, y una copia sigue sirviendo hasta 7 días. "Cerrar sesión en todos los dispositivos" sí lo anula.
- [ ] **[Baja] `npm audit` del backend:** 3 avisos moderados, todos por TypeORM 0.3. No se vio forma de explotarlos desde afuera. El frontend no tiene ninguno.

## Comprobado que está bien

- **Aislamiento entre locales (probado):** un local no pudo leer un pedido ni modificar un producto de otro. Tampoco se saltea el filtro con mayúsculas, barras finales, rutas codificadas ni `HEAD`.
- **Permisos (probado):** las rutas privadas probadas dan `401` sin sesión, y un token sin firma (`alg: none`) se rechaza.
- **Precios:** se calculan siempre en el servidor.
- **Sesión:** cookie `HttpOnly` y `SameSite=Lax`, y contraseñas con bcrypt.
- **Inyección:** las consultas a la base van parametrizadas, y el frontend no inserta HTML sin escapar.
- **Secretos:** la clave de sesión y la de Cloudinary no aparecen en el historial de git.

## Qué no cubrió

- La subida real de imágenes a Cloudinary.
- Un servidor de producción, que todavía no existe. Conviene repetir las pruebas de límites y de cookies cuando esté.
- Parte del código de horarios.
