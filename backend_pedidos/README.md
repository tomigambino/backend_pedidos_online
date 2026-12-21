# Backend de pedidos online

API de NestJS 11 con TypeORM y PostgreSQL. Atiende a varios locales desde una sola instalación.

## Requisitos

- Node.js 22
- Docker, para PostgreSQL

## Puesta en marcha

1. Instalar las dependencias:

   ```bash
   npm install
   ```

2. Copiar `.env.example` como `.env` y completar los valores. Los de Cloudinary hacen falta para subir imágenes.

3. Encender la base de datos. En la PC de desarrollo es el contenedor `pedidos-online`:

   ```bash
   docker start pedidos-online
   ```

4. Iniciar la API en `http://localhost:3000`:

   ```bash
   npm run start:dev
   ```

Las tablas se crean y se actualizan solas al arrancar (`synchronize: true`). Es solo para desarrollo: antes de publicar hay que pasar a migraciones.

Los datos de ejemplo están en `../database/seed.sql`.

## Tests

Los tests e2e usan una base aparte, en el puerto 5434:

```bash
npm run test:e2e:up
npm run test:e2e
npm run test:e2e:down   # borra los datos de esa base
```

`test/app.e2e-spec.ts` necesita además la base de desarrollo encendida.

Las pruebas de carga se explican en [`perf-testing/README.md`](./perf-testing/README.md).

## Documentación

- [Endpoints](../documentation/API_REFERENCE.md)
- [Reglas de negocio y casos de uso](../documentation/documentation_sistema_pedidos_online_V3.md)
- [Diagramas](../documentation/diagrams.md)
- [Pendientes](../context/PENDING.md) y [roadmap](../documentation/ROADMAP.md)
