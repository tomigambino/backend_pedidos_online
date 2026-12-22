# Diagramas — Sistema de Pedidos Online

> Este archivo es referencia técnica para los agentes.
> Fuente de verdad de negocio: `/documentation/documentation_sistema_pedidos_online_V3.md`

---

## Diagrama de Clases

```mermaid
classDiagram

    class Tenant {
        +uuid id
        +string slug UK
        +string name
        +string logo
        +string banner
        +string primary_color
        +string secondary_color
        +string description
        +bool is_open
        +string cbu
        +string alias
        +string account_holder
        +string bank
        +string whatsapp
        +string address
        +bool delivery_cost_enabled
        +decimal delivery_cost
        +int pickup_delay_minutes
        +int delivery_delay_minutes
        +timestamp created_at
        +timestamp updated_at

        +register()
        +updateTenant()
        +openTenant()
        +closeTenant()
    }

    class PasswordResetToken {
        +uuid id
        +uuid user_id FK
        +string token_hash UK
        +timestamp expires_at
        +timestamp used_at
        +timestamp created_at
        +User user
    }

    class User {
        +uuid id
        +uuid tenant_id FK
        +string email UK
        +string password
        +enum role
        +bool is_active
        +int token_version
        +timestamp created_at
        +timestamp updated_at
        +Tenant tenant

        +login()
        +register()
        +logout()
        +logoutAll()
    }

    class Category {
        +uuid id
        +uuid tenant_id FK
        +string name
        +int position
        +bool is_active
        +timestamp created_at
        +timestamp updated_at
        +timestamp deleted_at
        +Tenant tenant

        +createCategory()
        +updateCategory()
        +deleteCategory()
        +activateCategory()
        +hideCategory()
    }

    class Product {
        +uuid id
        +uuid tenant_id FK
        +uuid category_id FK
        +string name
        +string description
        +decimal price
        +string image_url
        +int position
        +bool is_active
        +timestamp created_at
        +timestamp updated_at
        +timestamp deleted_at
        +Category category
        +Tenant tenant

        +createProduct()
        +updateProduct()
        +deleteProduct()
        +activateProduct()
        +hideProduct()
        +removeImage()
    }

    class Order {
        +uuid id
        +uuid tenant_id FK
        +uuid customer_id FK
        +uuid delivery_id FK
        +enum status
        +string tracking_uuid UK
        +int order_number
        +date jornada_date
        +enum origin
        +string cancellation_reason
        +decimal subtotal
        +decimal total
        +enum payment_method
        +timestamp paid_at
        +decimal cash_amount
        +enum delivery_type
        +string notes
        +timestamp desired_delivery_time
        +timestamp estimated_ready_at
        +timestamp created_at
        +timestamp updated_at
        +Tenant tenant
        +Customer customer
        +OrderItem items
        +OrderAdjustment adjustments
        +Delivery delivery

        +createOrder()
        +confirmOrder()
        +readyOrder()
        +deliverOrder()
        +markAsNotPickedUp()
        +cancelOrder()
    }

    class Delivery {
        +uuid id
        +string address
        +string notes
        +decimal delivery_fee
    }

    class OrderItem {
        +uuid id
        +uuid order_id FK
        +uuid product_id FK
        +string name
        +decimal price
        +int quantity
        +Order order
        +Product product
    }

    class OrderAdjustment {
        +uuid id
        +uuid order_id FK
        +string reason
        +decimal amount
        +Order order
    }

    class OrderStatusHistory {
        +uuid id
        +uuid order_id FK
        +enum status
        +uuid user_id FK
        +timestamp created_at
        +Order order
        +User user
    }

    class Customer {
        +uuid id
        +string name
        +string phone
        +string address
    }

    class RegularSchedule {
        +uuid id
        +uuid tenant_id FK
        +smallint day_of_week
        +time opening_time
        +time closing_time
        +time max_order_time
        +Tenant tenant
    }

    class AvailabilityException {
        +uuid id
        +uuid tenant_id FK
        +date date
        +bool is_open
        +time opening_time
        +time closing_time
        +time max_order_time
        +string reason
        +timestamp created_at
        +Tenant tenant
    }

    %% Relaciones
    User --> "1" Tenant
    PasswordResetToken --> "1" User
    Category --> "1" Tenant

    Product --> "1" Tenant
    Product --> "1" Category

    Order --> "1" Tenant
    Order --> "1..*" OrderItem
    OrderItem --> "0..1" Product
    Order --> "0..*" OrderAdjustment
    OrderStatusHistory --> "1" Order
    OrderStatusHistory --> "0..1" User

    Order --> "1" Customer
    Order --> "0..1" Delivery

    RegularSchedule --> "1" Tenant
    AvailabilityException --> "1" Tenant
```

> **Todas las PK/FK son `UUID`** (`uuid PRIMARY KEY DEFAULT uuid_generate_v4()`). No hay ids incrementales: `order_number` es el número visible del pedido (correlativo por local y jornada, desde 100), no una clave.
> Los importes (`price`, `total`, `delivery_fee`, `delivery_cost`) son `decimal(10,2)`.

### Agregado `Order`

`Order` es la raíz de su agregado. `Customer`, `Delivery` y `OrderItem` son **entidades internas del agregado**: viven en `src/modules/orders/entities/` y **no tienen `tenant_id` propio**. Se aíslan a través de `order.tenant_id`.

`Customer` y `Delivery` son snapshots del momento del pedido (datos del cliente y datos de envío + `delivery_fee` copiado del tenant). `OrderItem` es el snapshot de `name` y `price` del producto.

---

## Diagrama Entidad-Relación

```mermaid
erDiagram
    Tenant {
        uuid id PK
        string slug UK
        string name
        string logo
        string banner
        string primary_color
        string secondary_color
        string description
        bool is_open
        string cbu
        string alias
        string account_holder
        string bank
        string whatsapp
        string address
        bool delivery_cost_enabled
        decimal delivery_cost
        int pickup_delay_minutes
        int delivery_delay_minutes
        timestamp created_at
        timestamp updated_at
    }

    User {
        uuid id PK
        string email UK
        string password
        enum role
        bool is_active
        int token_version
        timestamp created_at
        timestamp updated_at
        uuid tenant_id FK
    }

    Category {
        uuid id PK
        string name
        int position
        bool is_active
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
        uuid tenant_id FK
    }

    Product {
        uuid id PK
        string name
        string description
        decimal price
        string image_url
        int position
        bool is_active
        timestamp created_at
        timestamp updated_at
        timestamp deleted_at
        uuid category_id FK
        uuid tenant_id FK
    }

    Order {
        uuid id PK
        enum status
        string tracking_uuid UK
        int order_number
        date jornada_date
        enum origin
        string cancellation_reason
        decimal subtotal
        decimal total
        enum payment_method
        timestamp paid_at
        decimal cash_amount
        enum delivery_type
        string notes
        timestamp desired_delivery_time
        timestamp estimated_ready_at
        timestamp created_at
        timestamp updated_at
        uuid tenant_id FK
        uuid customer_id FK
        uuid delivery_id FK
    }

    Delivery {
        uuid id PK
        string address
        string notes
        decimal delivery_fee
    }

    OrderItem {
        uuid id PK
        string name
        decimal price
        int quantity
        uuid order_id FK
        uuid product_id FK
    }

    OrderAdjustment {
        uuid id PK
        string reason
        decimal amount
        uuid order_id FK
    }

    OrderStatusHistory {
        uuid id PK
        enum status
        timestamp created_at
        uuid order_id FK
        uuid user_id FK
    }

    PasswordResetToken {
        uuid id PK
        string token_hash UK
        timestamp expires_at
        timestamp used_at
        timestamp created_at
        uuid user_id FK
    }

    Customer {
        uuid id PK
        string name
        string phone
        string address
    }

    RegularSchedule {
        uuid id PK
        smallint day_of_week
        time opening_time
        time closing_time
        time max_order_time
        uuid tenant_id FK
    }

    AvailabilityException {
        uuid id PK
        date date
        bool is_open
        time opening_time
        time closing_time
        time max_order_time
        string reason
        timestamp created_at
        uuid tenant_id FK
    }

    Tenant ||--o{ User : "has"
    Tenant ||--o{ Category : "has"
    Tenant ||--o{ Product : "has"
    Tenant ||--o{ Order : "has"
    Tenant ||--o{ RegularSchedule : "has"
    Tenant ||--o{ AvailabilityException : "has"
    Category ||--o{ Product : "contains"
    Order ||--|{ OrderItem : "comprises"
    Order ||--o{ OrderAdjustment : "adjusted_by"
    Order ||--|{ OrderStatusHistory : "logs"
    User |o--o{ OrderStatusHistory : "changes"
    User ||--o{ PasswordResetToken : "resets_with"
    Product ||--o{ OrderItem : "ordered_in"
    Customer ||--o{ Order : "places"
    Order ||--o| Delivery : "requires"
```

> **Nombres reales de tabla:** `tenants`, `users`, `password_reset_tokens`, `categories`, `products`, `orders`, `order_items`, `order_adjustments`, `order_status_history`, `customers`, `deliveries`, `regular_schedules`, `availability_exceptions`.
> **Soft delete:** solo `products` y `categories` tienen `deleted_at`. `users` **no** tiene `deleted_at`.
> **Enums:** `orders.status` → `OrderStatus`; `orders.payment_method` → `PaymentMethod`; `orders.delivery_type` → `DeliveryType`; `orders.origin` → `OrderOrigin`; `users.role` → `UserRole`.
> `OrderItem`, `Customer` y `Delivery` **no** tienen `tenant_id`: se aíslan vía `orders.tenant_id`.

---

## Diagrama Máquina de Estados

```mermaid
stateDiagram-v2

    [*] --> Pendiente: Registrar pedido / createOrder()

    Pendiente --> EnPreparacion: Confirmar pedido / confirmOrder()
    EnPreparacion --> Listo: Completar preparación / readyOrder()

    Pendiente --> Cancelado: Cancelar pedido / cancelOrder()
    EnPreparacion --> Cancelado: Cancelar pedido / cancelOrder()

    Listo --> Entregado: Entregar pedido / deliverOrder()
    Listo --> NoRetirado: Marcar como no retirado / markAsNotPickedUp()

    Cancelado --> [*]
    Entregado --> [*]
    NoRetirado --> [*]
```

### Tabla de transiciones válidas (referencia para el agente)

| Estado actual | Acción del dueño | Estado destino | Método |
|---|---|---|---|
| `PENDIENTE` | Confirmar pedido | `EN_PREPARACION` | `confirmOrder()` |
| `PENDIENTE` | Cancelar pedido | `CANCELADO` | `cancelOrder()` |
| `EN_PREPARACION` | Completar preparación | `LISTO` | `readyOrder()` |
| `EN_PREPARACION` | Cancelar pedido | `CANCELADO` | `cancelOrder()` |
| `LISTO` | Entregar pedido | `ENTREGADO` | `deliverOrder()` |
| `LISTO` | Marcar como no retirado | `NO_RETIRADO` | `markAsNotPickedUp()` |
| `ENTREGADO` | — | — | Estado terminal |
| `CANCELADO` | — | — | Estado terminal |
| `NO_RETIRADO` | — | — | Estado terminal |

> **Nota de implementación:** Los nombres de estado en el enum de TypeScript usan UPPER_SNAKE_CASE: `PENDIENTE`, `EN_PREPARACION`, `LISTO`, `ENTREGADO`, `CANCELADO`, `NO_RETIRADO`.

---

## Diagrama de Casos de Uso

> No existe sintaxis Mermaid estándar para diagramas de casos de uso. Se representa como lista estructurada por actor.

### Actores

- **Cliente** — usuario final, no requiere registro ni login.
- **Owner** — dueño del negocio, requiere autenticación JWT.

> **Numeración unificada con documentación principal:** CU-01 Registrar pedido, CU-02 Registrar producto, CU-03 Ocultar producto, CU-04 Registrar apariencia de negocio, CU-05 Cierre temporal, CU-06 Cancelar pedido, CU-08 Consultar estado. Donde aparezca otra numeración (ej. "CU-06" en "Notificar cliente por WhatsApp"), ignorar el número.
---

### Cliente

| Caso de uso | Endpoints |
|---|---|
| Consultar menú | `GET /:tenant/categories` + `GET /:tenant/products` (cliente) |
| Registrar pedido | Armar carrito y completar checkout (CU-01) |
| Consultar estado de pedido | Ver stepper de estados vía SSE (CU-08) |

---

### Owner

**Sesión**

| Caso de uso | Endpoints |
|---|---|
| Iniciar sesión | Login con email y contraseña, recibe JWT con `userId` y `tenantId` |
| Registrarse | Registra negocio + usuario owner; el resto de la configuración se completa luego |
| Consultar perfil | `GET /auth/me` devuelve `email`, `tenantSlug`, `tenantName` |
| Cerrar sesión | `POST /auth/logout` en este dispositivo, `POST /auth/logout-all` en todos |
| Cambiar contraseña | `POST /auth/change-password`. Cierra las demás sesiones |
| Elegir una contraseña nueva con un enlace | `POST /auth/reset-password`, sin sesión |

**Pedidos**

| Caso de uso | Endpoints |
|---|---|
| Consultar pedidos recibidos | Lista paginada. El panel consulta cada 15 s si hay pedidos nuevos y avisa con sonido |
| Filtrar y contar pedidos | `GET /:tenant/orders` acepta `status`, `search`, `dateFrom`, `dateTo`, `page`, `limit` |
| Ver contadores por estado | `GET /:tenant/orders/admin/counts` |
| Registrar pedido manual | `POST /:tenant/orders/admin`, desde "Crear pedido" en el panel |
| Confirmar pedido | `PENDIENTE` → `EN_PREPARACION` |
| Completar preparación | `EN_PREPARACION` → `LISTO` |
| Entregar pedido | `LISTO` → `ENTREGADO` |
| Marcar como no retirado | `LISTO` → `NO_RETIRADO` |
| Cancelar pedido | `PENDIENTE` o `EN_PREPARACION` → `CANCELADO` |
| Marcar como cobrado | `PATCH /:tenant/orders/:id/payment` |
| Ajustar la hora estimada | `PATCH /:tenant/orders/:id/estimated-time` |
| Consultar detalle de pedido | `GET /:tenant/orders/:id` |
| Notificar cliente por WhatsApp | Genera link pre-armado al cambiar estado |

**Productos**

| Caso de uso | Endpoints |
|---|---|
| Consultar productos | `GET /:tenant/products/admin` |
| Crear producto | Con foto, descripción y precio (CU-02) |
| Modificar producto | Editar campos del producto y/o reemplazar la imagen |
| Eliminar producto | Soft delete — preserva historial de pedidos |
| Activar producto | Volver a mostrar un producto oculto |
| Ocultar producto | Quitar del menú público sin eliminar (CU-03) |
| Quitar imagen del producto | `DELETE /:tenant/products/:id/image` pone `imageUrl` en `null` y borra el archivo |

**Categorías**

| Caso de uso | Endpoints |
|---|---|
| Consultar categorías | `GET /:tenant/categories/admin` |
| Crear categoría | Agregar nueva categoría al menú |
| Modificar categoría | Editar nombre de categoría |
| Eliminar categoría | Soft delete de la categoría |
| Activar categoría | `PATCH /:tenant/categories/:id/activate` |
| Ocultar categoría | `PATCH /:tenant/categories/:id/hide` |
| Ordenar el menú | `PATCH /:tenant/categories/admin/order` y `PATCH /:tenant/products/admin/order` |

**Configuración del negocio**

| Caso de uso | Endpoints |
|---|---|
| Modificar datos de negocio | `PATCH /:tenant/admin/tenants` — nombre, colores, WhatsApp, dirección, datos bancarios, logo y banner (CU-04) |
| Quitar logo | `DELETE /:tenant/admin/tenants/logo` |
| Quitar banner | `DELETE /:tenant/admin/tenants/banner` |
| Registrar cierre temporal | `isOpen: false` rechaza pedidos nuevos sin bajar el sitio (CU-05) |
| Registrar apertura de local | `isOpen: true` reactiva el carrito |
| Consultar disponibilidad pública | `GET /:tenant/availability` (config + horarios + excepciones) |
| Gestionar horario semanal | `GET/POST /:tenant/admin/schedule`, `PATCH/DELETE /:tenant/admin/schedule/:id` |
| Gestionar excepciones de fecha | `GET/POST /:tenant/admin/exceptions`, `PATCH/DELETE /:tenant/admin/exceptions/:id` |
| Configurar costo de envío | `deliveryCostEnabled` + `deliveryCost` (se copia a `Delivery.deliveryFee` al crear el pedido) |
| Configurar demoras | `pickupDelayMinutes` + `deliveryDelayMinutes` |
| Consultar estadísticas básicas | `GET /:tenant/orders/admin/stats` — resumen del día: pedidos, facturado, pendientes |
