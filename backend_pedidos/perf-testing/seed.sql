-- Datos de la prueba de carga: 90 locales con 6 meses de pedidos cada uno. Los
-- primeros 80 son los de noche.js y los últimos 10, los de seguimiento.mjs.
-- Borra lo que haya, así que solo corre en la base de la prueba.
\set locales 90
\set dias 180

DO $$
BEGIN
  IF current_database() <> 'pedilo_perf' THEN
    RAISE EXCEPTION 'Este script solo corre en pedilo_perf';
  END IF;
END $$;

SET synchronous_commit = off;
SET work_mem = '128MB';
SET timezone = 'America/Argentina/Buenos_Aires';
SELECT setseed(0.42) \g /dev/null
CREATE EXTENSION IF NOT EXISTS pgcrypto;

\echo Locales, menús y horarios...
TRUNCATE tenants, users, password_reset_tokens, categories, products, orders,
  order_items, order_adjustments, order_status_history, customers, deliveries,
  regular_schedules, availability_exceptions CASCADE;

INSERT INTO tenants (slug, name, whatsapp, address, description, primary_color,
  delivery_cost_enabled, delivery_cost, pickup_delay_minutes, delivery_delay_minutes, alias)
SELECT 'local-' || n, 'Local ' || n, '1144445555', 'Calle ' || n, 'Pizzas y hamburguesas',
  '#e85d04', true, 1500, 20, 40, 'local.' || n
FROM generate_series(1, :locales) n;

-- Todos con la misma clave: perfpass123
INSERT INTO users (tenant_id, email, password)
SELECT t.id, t.slug || '@perf.test', h.hash
FROM tenants t, (SELECT crypt('perfpass123', gen_salt('bf', 10)) AS hash) h;

INSERT INTO regular_schedules (tenant_id, day_of_week, opening_time, closing_time)
SELECT id, d, '00:00', '23:59' FROM tenants, generate_series(1, 7) d;

INSERT INTO categories (tenant_id, name, position)
SELECT id, 'Categoría ' || c, c FROM tenants, generate_series(1, 8) c;

INSERT INTO products (tenant_id, category_id, name, description, price, position)
SELECT tenant_id, id, 'Producto ' || position || '-' || p,
  'Con muzzarella, tomate, lechuga, cebolla caramelizada y la salsa de la casa',
  5000 + 100 * (random() * 100)::int, p
FROM categories, generate_series(1, 8) p;

\echo Pedidos...
-- Entre 20 y 60 por día y por local, de 12 a 24, con más movimiento a la noche.
CREATE TEMP TABLE o AS
SELECT gen_random_uuid() AS id, gen_random_uuid() AS customer_id,
  CASE WHEN random() < 0.5 THEN gen_random_uuid() END AS delivery_id,
  t.id AS tenant_id, u.id AS user_id, d.day,
  d.day + interval '12 hours' + interval '11 hours 50 minutes' * sqrt(random()) AS created_at,
  random() AS luck
FROM tenants t
JOIN users u ON u.tenant_id = t.id
CROSS JOIN LATERAL (
  SELECT current_date - g AS day, 20 + (random() * 40 + 0 * length(t.slug))::int AS amount
  FROM generate_series(0, :dias - 1) g
) d
CROSS JOIN LATERAL generate_series(1, d.amount);
DELETE FROM o WHERE created_at > now() - interval '1 hour';

INSERT INTO customers (id, name, phone, address)
SELECT customer_id, 'Cliente de Prueba', '1155' || lpad((random() * 999999)::int::text, 6, '0'), NULL FROM o;
INSERT INTO deliveries (id, address, delivery_fee)
SELECT delivery_id, 'San Martín 123', 1500 FROM o WHERE delivery_id IS NOT NULL;

CREATE TEMP TABLE i AS
SELECT o.id AS order_id, p.id AS product_id, p.name, p.price, 1 + (random() * 2)::int AS quantity
FROM o
CROSS JOIN LATERAL generate_series(1, 1 + (o.luck * 1000)::int % 3) g
JOIN (
  SELECT *, row_number() OVER (PARTITION BY tenant_id ORDER BY id) AS n FROM products
) p ON p.tenant_id = o.tenant_id AND p.n = 1 + ((o.luck * 1000000)::int + g) % 64;

INSERT INTO orders (id, tenant_id, status, tracking_uuid, order_number, jornada_date, origin,
  subtotal, total, payment_method, paid_at, delivery_type, customer_id, delivery_id,
  estimated_ready_at, created_at, updated_at)
SELECT o.id, o.tenant_id,
  (CASE WHEN o.luck < 0.04 THEN 'CANCELADO' WHEN o.luck < 0.05 THEN 'NO_RETIRADO' ELSE 'ENTREGADO' END)::orders_status_enum,
  gen_random_uuid(),
  99 + row_number() OVER (PARTITION BY o.tenant_id, o.day ORDER BY o.created_at),
  o.day, 'WEB', s.subtotal, s.subtotal + CASE WHEN o.delivery_id IS NULL THEN 0 ELSE 1500 END,
  (CASE WHEN o.luck < 0.5 THEN 'EFECTIVO' ELSE 'TRANSFERENCIA' END)::orders_payment_method_enum,
  o.created_at, (CASE WHEN o.delivery_id IS NULL THEN 'RETIRO_LOCAL' ELSE 'ENVIO_DOMICILIO' END)::orders_delivery_type_enum,
  o.customer_id, o.delivery_id, o.created_at + interval '30 minutes', o.created_at, o.created_at
FROM o JOIN (SELECT order_id, sum(price * quantity) AS subtotal FROM i GROUP BY 1) s ON s.order_id = o.id;

\echo Renglones e historial...
INSERT INTO order_items (order_id, product_id, name, price, quantity) SELECT * FROM i;
INSERT INTO order_status_history (order_id, status, user_id, created_at)
SELECT o.id, s.status::order_status_history_status_enum, CASE WHEN s.n > 0 THEN o.user_id END,
  o.created_at + s.n * interval '12 minutes'
FROM o CROSS JOIN (VALUES (0, 'PENDIENTE'), (1, 'EN_PREPARACION'), (2, 'LISTO'), (3, 'ENTREGADO')) s(n, status)
WHERE o.luck >= 0.05;

\echo Estadísticas...
VACUUM ANALYZE;
SELECT (SELECT count(*) FROM tenants) AS locales, (SELECT count(*) FROM orders) AS pedidos,
  (SELECT count(*) FROM order_items) AS renglones, pg_size_pretty(pg_database_size(current_database())) AS base;
