# Prueba de carga

Enciende en la PC el mismo sistema que iría al servidor ([`deploy/`](../../deploy/README.md)), con los cuatro servicios compartiendo 2 hilos de CPU, y simula una noche de mucho trabajo. Usa una base propia: no toca la de desarrollo.

Necesita Docker y el repositorio del frontend al lado de este. Los comandos se corren desde `backend_pedidos/`.

```bash
npm run perf -- up            # construye y enciende todo en http://localhost:8080
npm run perf -- seed          # 90 locales con 6 meses de pedidos (borra lo anterior, tarda 2 minutos)
npm run perf -- carga         # clientes y dueños de 80 locales, 75 segundos
npm run perf -- seguimiento   # 1.000 clientes siguiendo su pedido en vivo
npm run perf -- compose stop  # apaga sin borrar los datos
npm run perf -- down          # apaga y borra los datos
```

Se entra al panel con `local-1@perf.test` (hasta `local-90`) y la clave `perfpass123`.

`carga` acepta opciones: `npm run perf -- carga -e PEDIDOS=150 -e LOCALES=80 -e DURACION=60s`. `PEDIDOS` son los pedidos por hora de cada local. `seguimiento` acepta la cantidad de conexiones y los segundos: `npm run perf -- seguimiento 1000 60`. Se pueden correr los dos a la vez, en dos terminales.

## Qué simula

- **Clientes:** cada uno con su IP. Abren el inicio con sus archivos, miran el menú y 1 de cada 5 pide y abre el seguimiento.
- **Dueños:** el panel abierto en Pedidos, que consulta cada 15 segundos, y el avance de los pedidos hasta entregarlos.

La prueba falla si se pierde un pedido, si hay errores o si el 95 % de las respuestas de alguna pantalla tarda más de 1 segundo.

## Resultados del 2026-12-22

Ryzen 5 5500, 2 hilos para todo el sistema, 80 locales y 643.537 pedidos en la base (1,1 GB). Tiempos del 95 % de las respuestas:

| Pedidos por hora y por local | Visitas por minuto | Menú | Crear pedido | Aviso del panel | Resultado |
|---|---|---|---|---|---|
| 30, con 1.000 seguimientos | 200 | 52 ms | 83 ms | 17 ms | Bien |
| 150 | 1.000 | 201 ms | 109 ms | 38 ms | Bien |
| 300 | 2.000 | 15 s | 251 ms | 114 ms | Se satura el frontend |
| 600 | 4.000 | 4,3 s | 200 ms | 84 ms | Errores en 1,9 % de las respuestas |

- Los 1.000 seguimientos recibieron el cambio de estado, con una demora de 99 ms (p95).
- **Lo primero que se satura es el frontend**, que arma cada página en un solo hilo. La API y la base siguieron respondiendo rápido.
- La memoria no fue un problema: entre los cuatro servicios usaron menos de 2 GB.

## Qué no mide

- **Los núcleos de un VPS suelen ser más lentos** que los de esta PC, y a veces son compartidos. Hay que repetir la prueba en el servidor.
- **Las fotos.** Los productos de prueba no tienen. Next las achica en el frontend, justo lo que se satura primero, aunque cada una se procesa una vez y queda guardada.
- HTTPS, la red real y la pestaña de un cliente navegando sin recargar.
