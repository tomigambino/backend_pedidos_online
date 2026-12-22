// Clientes que siguen su pedido en vivo. Abre las conexiones, cambia el estado de
// algunos pedidos y mide cuánto tarda en llegar el aviso.
//
//   node seguimiento.mjs [conexiones=1000] [segundos=60]
import http from 'node:http';

const BASE = process.env.BASE ?? 'http://nginx';
const CONEXIONES = Number(process.argv[2] ?? 1000);
const SEGUNDOS = Number(process.argv[3] ?? 60);
const PEDIDOS = 80; // a cada uno lo sigue más de una conexión
// Locales aparte, para que los dueños de noche.js no atiendan estos pedidos.
const LOCALES = Array.from({ length: 10 }, (_, i) => `local-${81 + i}`);

const ip = (n) => `10.${100 + (n >> 16)}.${(n >> 8) & 255}.${n & 255}`;
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function api(ruta, { ip: testIp, cookie, ...init } = {}) {
  const res = await fetch(`${BASE}/api${ruta}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Test-IP': testIp, ...(cookie && { Cookie: cookie }) },
  });
  if (!res.ok) throw new Error(`${ruta}: ${res.status} ${await res.text()}`);
  return res;
}

const cookies = Object.fromEntries(
  await Promise.all(
    LOCALES.map(async (slug, i) => {
      const login = await api('/auth/login', {
        ip: ip(61_000 + i),
        method: 'POST',
        body: JSON.stringify({ email: `${slug}@perf.test`, password: 'perfpass123' }),
      });
      return [slug, login.headers.getSetCookie()[0].split(';')[0]];
    }),
  ),
);

const pedidos = await Promise.all(
  Array.from({ length: PEDIDOS }, async (_, i) => {
    const slug = LOCALES[i % LOCALES.length];
    const testIp = ip(60_000 + i);
    const { data } = await (await api(`/${slug}/products?limit=1`, { ip: testIp })).json();
    const pedido = await (
      await api(`/${slug}/orders`, {
        ip: testIp,
        method: 'POST',
        body: JSON.stringify({
          items: [{ productId: data[0].id, quantity: 1 }],
          customer: { name: 'Cliente de Prueba', phone: '1155551234' },
          paymentMethod: 'EFECTIVO',
          deliveryType: 'RETIRO_LOCAL',
        }),
      })
    ).json();
    return { slug, testIp, cookie: cookies[slug], id: pedido.id, uuid: pedido.trackingUuid, cambiadoEn: 0 };
  }),
);

let abiertas = 0;
let cortadas = 0;
let rechazadas = 0;
let terminando = false;
const demoras = [];
const agente = new http.Agent({ keepAlive: false, maxSockets: Infinity });

function seguir(n) {
  const pedido = pedidos[n % PEDIDOS];
  const req = http.get(
    `${BASE}/api/${pedido.slug}/orders/${pedido.uuid}/status-stream`,
    { agent: agente, headers: { 'X-Test-IP': ip(n) } },
    (res) => {
      if (res.statusCode !== 200) {
        rechazadas += 1;
        res.resume();
        return;
      }
      abiertas += 1;
      res.on('data', (chunk) => {
        if (pedido.cambiadoEn && String(chunk).includes('EN_PREPARACION')) {
          demoras.push(performance.now() - pedido.cambiadoEn);
        }
      });
      res.on('close', () => {
        if (!terminando) cortadas += 1;
      });
    },
  );
  req.on('error', () => {
    if (!terminando) rechazadas += 1;
  });
}

for (let n = 0; n < CONEXIONES; n++) {
  seguir(n);
  if (n % 50 === 49) await espera(100);
}
await espera(3000);
console.log(`Conexiones abiertas: ${abiertas} de ${CONEXIONES}`);

// Los cambios de estado se reparten en el tiempo de la prueba.
for (const pedido of pedidos) {
  pedido.cambiadoEn = performance.now();
  await api(`/${pedido.slug}/orders/${pedido.id}/status`, {
    ip: pedido.testIp,
    cookie: pedido.cookie,
    method: 'PATCH',
    body: JSON.stringify({ status: 'EN_PREPARACION' }),
  });
  await espera((SEGUNDOS * 1000) / PEDIDOS);
}
await espera(2000);

demoras.sort((a, b) => a - b);
const percentil = (p) => demoras[Math.min(demoras.length - 1, Math.floor(demoras.length * p))]?.toFixed(0);
console.log(`Avisos recibidos: ${demoras.length} de ${abiertas}`);
console.log(`Demora del aviso: mediana ${percentil(0.5)} ms, p95 ${percentil(0.95)} ms, máximo ${percentil(1)} ms`);
console.log(`Rechazadas: ${rechazadas}. Cortadas: ${cortadas}`);
terminando = true;
process.exit(demoras.length === abiertas && !rechazadas && !cortadas ? 0 : 1);
