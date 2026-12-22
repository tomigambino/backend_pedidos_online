# Backend: Sistema de Pedidos Online

API multi-tenant para locales de comida: cada local tiene su menú público, sus pedidos y su panel. NestJS 11, TypeORM y PostgreSQL.

- Código: `backend_pedidos/src/`. Los comandos se corren desde `backend_pedidos/`.
- Frontend: repositorio aparte, en la carpeta hermana `../frontend_pedidos_online`.

## Cómo trabajar

- Responder en español.
- **Plan previo solo en cambios grandes:** un módulo nuevo, un cambio del modelo de datos o algo que toque los dos repositorios. En ese caso, presentar los archivos y el enfoque, y esperar la aprobación. Lo que Tomás pide de forma directa se hace sin plan previo. No hay límite de archivos por iteración.
- No agregar funcionalidades, campos ni endpoints que nadie pidió. Si parecen útiles, proponerlos.
- Si la documentación y el código no coinciden, manda el código. Avisar y corregir la documentación.
- Al terminar un cambio, actualizar en el mismo trabajo lo que quede viejo: `documentation/API_REFERENCE.md`, `context/PENDING.md` y `documentation/ROADMAP.md`.

### Commits

- Formato: `tipo(alcance): descripción` en español. Ejemplo: `fix(whatsapp, horario): agregar código de país al enlace`.
- No agregar a Claude como coautor.
- Hacer push solo cuando Tomás lo pide.

## Comandos

```bash
npm run start:dev       # API en http://localhost:3000
npm run build
npm run perf -- up      # sistema completo en Docker, para pruebas de carga (perf-testing/README.md)
npm run password-link -- duenio@local.com   # enlace para que un dueño elija una clave nueva
npm run test:e2e:up     # levanta la base de los e2e (Docker, puerto 5434)
npm run test:e2e
npm run test:e2e:down   # apaga la base de los e2e y borra sus datos
```

- `npm run lint` corre con `--fix` y reescribe archivos ajenos a la tarea. Para revisar sin modificar: `npx eslint <archivo>`.
- Los tests son e2e y están en `test/*.e2e-spec.ts`. Usan `.env.test` y se niegan a correr contra otra base. Excepción: `app.e2e-spec.ts` es la plantilla de Nest y necesita la base de desarrollo encendida.

## Base de datos

- **Desarrollo:** contenedor de Docker `pedidos-online`, con datos de prueba. No se hacen migraciones: `synchronize: true` actualiza el esquema al arrancar.
- **Producción:** todavía no existe. Antes de publicar hay que pasar a migraciones (ver `context/PENDING.md`).

## Reglas de negocio

### Aislamiento entre locales
- Todas las rutas llevan `/:tenant`, salvo `GET /`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/change-password`, `POST /auth/reset-password` y `GET /auth/me`.
- Rutas públicas: el `tenantId` sale del slug, por `TenantMiddleware`. Una ruta pública nueva hay que registrarla en `app.module.ts`.
- Rutas privadas: llevan `JwtAuthGuard` y el `tenantId` sale solo del JWT.
- Se obtiene siempre con `@TenantId()`. Nunca se acepta en body, query params ni headers.
- `OrderItem`, `Customer` y `Delivery` no tienen `tenantId`: se llega a ellos por un `Order` ya filtrado.

### Pedidos
- Transiciones: `PENDIENTE → EN_PREPARACION → LISTO → ENTREGADO`. Se cancela solo desde `PENDIENTE` o `EN_PREPARACION`. `NO_RETIRADO` sale solo de `LISTO`.
- `ENTREGADO`, `CANCELADO` y `NO_RETIRADO` son terminales. Al llegar a uno se cierra el SSE.
- **Total = productos + envío + ajustes.** Se calcula en el servidor y nunca se acepta un precio del cliente.
- El nombre y el precio del producto, y el costo de envío, se copian al crear el pedido. Un pedido histórico no lee el producto ni el tenant en vivo.
- **Número de pedido** (`orderNumber`): correlativo por local, empieza en 100 y se reinicia en cada jornada.
- Con `tenant.isOpen = false` no se aceptan pedidos. Sin horario elegido, el cliente solo puede pedir dentro del turno.
- **Demora:** una para retiro y otra para envío. Se puede pedir hasta el cierre menos la demora, y programar hasta el cierre.
- Un pedido admite hasta 50 renglones y 100 unidades por renglón. Los productos se buscan en una sola consulta (`ProductsService.findForOrder()`).
- Las lecturas de pedidos están en `OrdersQueryService` y lo que los modifica, en `OrdersService`.

### Horarios
- **Se trabaja por jornada, no por día calendario.** Abrir el 22/10 a las 22:00 y cerrar el 23/10 a la 01:00 es una sola jornada. Usar `JornadaService.getCurrentJornadaWindow()`.
- `closingTime < openingTime` significa que cierra al día siguiente. Si son iguales, se rechaza. No se permiten turnos solapados ni contiguos.
- `dayOfWeek`: 1 = lunes, 7 = domingo. Un día sin filas está cerrado.
- Las fechas se resuelven con `Intl.DateTimeFormat` y `America/Argentina/Buenos_Aires`. No usar `getHours()`, `getDay()` ni restar 86.400.000 ms: el servidor corre en UTC.
- `desiredDeliveryTime` se valida contra el turno objetivo. Detalle en `documentation/horario.md`.

### Catálogo
- El borrado lógico existe solo en `Product` y `Category`. Ocultar (`isActive = false`) es otra cosa y se puede revertir.

## Convenciones de código

- Estructura: `src/modules/<modulo>/{entities,dto,*.controller.ts,*.service.ts,*.module.ts}`. Sin lógica de dominio en `common/` ni en `core/`.
- `Customer`, `Delivery`, `OrderItem`, `OrderAdjustment` y `OrderStatusHistory` viven dentro de `orders/`; los horarios y las excepciones, dentro de `tenants/`.
- Código, campos y endpoints en inglés. Los valores de los enums de pedidos, pagos y entrega, en español (`EN_PREPARACION`, `EFECTIVO`).
- Todos los DTO de entrada validan con `class-validator`.
- Las variables de entorno se leen con `ConfigService` al usarlas. Una constante de módulo se evalúa antes de que cargue el `.env`.

## Dónde buscar

| Archivo | Contenido |
|---|---|
| `documentation/API_REFERENCE.md` | Endpoints, DTO y respuestas. Es la única copia y también la usa el frontend |
| `documentation/documentation_sistema_pedidos_online_V3.md` | Reglas de negocio y casos de uso |
| `documentation/diagrams.md` | Clases, entidad-relación y estados |
| `documentation/horario.md` | Decisiones sobre horarios y cruce de medianoche |
| `context/PENDING.md` | Deuda técnica y errores conocidos |
| `context/SECURITY.md` | Análisis de seguridad: qué se resolvió y qué falta |
| `deploy/README.md` | Despliegue: compose de producción y nginx |
| `documentation/ROADMAP.md` | Funcionalidades por hacer |

Las skills están en `.claude/skills/`: `tenant-isolation`, `order-state-machine`, `snapshot-order-items` y `soft-delete`.
