// Una noche de mucho trabajo: clientes que miran el menú y piden, y dueños con
// el panel abierto que atienden los pedidos. Todo pasa por nginx.
//
//   LOCALES   locales con el panel abierto (80)
//   PEDIDOS   pedidos por hora de cada local (30)
//   DURACION  duración de la parte estable (60s)
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE || 'http://nginx';
const LOCALES = Number(__ENV.LOCALES || 80);
const PEDIDOS = Number(__ENV.PEDIDOS || 30);
const DURACION = __ENV.DURACION || '60s';

// De cada 5 visitas, 1 termina en pedido.
const VISITAS_POR_PEDIDO = 5;
const visitasPorMinuto = Math.ceil((LOCALES * PEDIDOS * VISITAS_POR_PEDIDO) / 60);

const creados = new Counter('pedidos_creados');
const perdidos = new Counter('pedidos_perdidos');
const PANTALLAS = ['inicio', 'menu', 'crear_pedido', 'seguimiento', 'panel_aviso', 'panel_lista', 'panel_contadores', 'panel_estado', 'panel_dashboard'];

export const options = {
  discardResponseBodies: false,
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    clientes: {
      executor: 'ramping-arrival-rate',
      exec: 'cliente',
      startRate: 0,
      timeUnit: '1m',
      preAllocatedVUs: Math.min(400, 40 + visitasPorMinuto),
      maxVUs: 600,
      stages: [
        { duration: '15s', target: visitasPorMinuto },
        { duration: DURACION, target: visitasPorMinuto },
      ],
    },
    duenios: {
      executor: 'ramping-vus',
      exec: 'duenio',
      startVUs: 0,
      stages: [
        { duration: '15s', target: LOCALES },
        { duration: DURACION, target: LOCALES },
      ],
      gracefulStop: '5s',
    },
  },
  thresholds: Object.assign(
    {
      http_req_failed: ['rate<0.001'],
      pedidos_perdidos: ['count==0'],
      dropped_iterations: ['count==0'],
    },
    Object.fromEntries(PANTALLAS.map((p) => [`http_req_duration{name:${p}}`, ['p(95)<1000']])),
  ),
};

const azar = (n) => Math.floor(Math.random() * n);
const ip = () => `10.${azar(256)}.${azar(256)}.${1 + azar(254)}`;
const uno = (lista) => lista[azar(lista.length)];

function pedir(metodo, ruta, nombre, cuerpo, headers) {
  const res = http.request(metodo, `${BASE}${ruta}`, cuerpo ? JSON.stringify(cuerpo) : null, {
    headers: Object.assign({ 'Accept-Encoding': 'gzip' }, cuerpo && { 'Content-Type': 'application/json' }, headers),
    tags: { name: nombre },
  });
  check(res, { [`${nombre} responde bien`]: (r) => r.status >= 200 && r.status < 300 });
  return res;
}

/** Los archivos de la página, que el navegador pide la primera vez. */
function archivos(html, headers) {
  const rutas = new Set(html.match(/\/_next\/static\/[^"'\\ )]+\.(?:js|css|woff2)/g) || []);
  http.batch([...rutas].map((ruta) => ['GET', `${BASE}${ruta}`, null, { headers, tags: { name: 'archivos' }, responseType: 'none' }]));
}

export function cliente() {
  const slug = `local-${1 + azar(LOCALES)}`;
  const headers = { 'X-Test-IP': ip() };

  const inicio = pedir('GET', `/${slug}`, 'inicio', null, headers);
  archivos(inicio.body || '', headers);
  sleep(1 + Math.random() * 2);
  pedir('GET', `/${slug}/menu`, 'menu', null, headers);
  if (azar(VISITAS_POR_PEDIDO) !== 0) return;

  const productos = http.get(`${BASE}/api/${slug}/products?page=1&limit=100`, { headers, tags: { name: 'productos' } }).json('data');
  sleep(3 + Math.random() * 4);
  const envio = Math.random() < 0.5;
  const res = pedir('POST', `/api/${slug}/orders`, 'crear_pedido', {
    items: Array.from({ length: 1 + azar(3) }, () => ({ productId: uno(productos).id, quantity: 1 + azar(2) })),
    customer: { name: 'Cliente de Prueba', phone: '1155551234' },
    paymentMethod: 'EFECTIVO',
    deliveryType: envio ? 'ENVIO_DOMICILIO' : 'RETIRO_LOCAL',
    address: envio ? 'San Martín 123' : undefined,
  }, headers);
  if (res.status !== 201) {
    perdidos.add(1);
    console.error(`Pedido rechazado: ${res.status} ${res.body}`);
    return;
  }
  creados.add(1);
  pedir('GET', `/${slug}/pedido/${res.json('trackingUuid')}`, 'seguimiento', null, headers);
}

export function setup() {
  // La cookie es Secure y acá no hay https, así que se copia a mano.
  const sesiones = [];
  for (let desde = 1; desde <= LOCALES; desde += 10) {
    const lote = [];
    for (let n = desde; n < desde + 10 && n <= LOCALES; n++) {
      lote.push(['POST', `${BASE}/api/auth/login`, JSON.stringify({ email: `local-${n}@perf.test`, password: 'perfpass123' }), {
        headers: { 'Content-Type': 'application/json', 'X-Test-IP': ip() },
        tags: { name: 'login' },
      }]);
    }
    http.batch(lote).forEach((res) => {
      if (res.status !== 201) throw new Error(`Login: ${res.status} ${res.body}`);
      sesiones.push(`access_token=${res.cookies.access_token[0].value}`);
    });
  }
  return { sesiones };
}

const SIGUIENTE = { PENDIENTE: 'EN_PREPARACION', EN_PREPARACION: 'LISTO', LISTO: 'ENTREGADO' };

/** Cada vuelta son 15 segundos: el ritmo con el que el panel busca pedidos nuevos. */
export function duenio({ sesiones }) {
  const n = ((__VU - 1) % LOCALES);
  const slug = `local-${n + 1}`;
  const headers = { Cookie: sesiones[n], 'X-Test-IP': `10.200.0.${n + 1}` };
  if (__ITER === 0) {
    sleep(Math.random() * 15);
    pedir('GET', '/admin/dashboard', 'panel_dashboard', null, headers);
  }

  const [avisos, lista] = [
    pedir('GET', `/api/${slug}/orders?status=PENDIENTE&limit=100`, 'panel_aviso', null, headers),
    pedir('GET', `/api/${slug}/orders?jornada=actual&page=1&limit=30`, 'panel_lista', null, headers),
  ];
  pedir('GET', `/api/${slug}/orders/admin/counts?jornada=actual`, 'panel_contadores', null, headers);

  if (avisos.status === 200 && lista.status === 200) {
    const activos = lista.json('data').filter((o) => SIGUIENTE[o.status]).reverse().slice(0, 3);
    for (const pedido of activos) {
      const status = SIGUIENTE[pedido.status];
      const cuerpo = status === 'EN_PREPARACION' ? { status, estimatedMinutes: 30 } : { status };
      pedir('PATCH', `/api/${slug}/orders/${pedido.id}/status`, 'panel_estado', cuerpo, headers);
      sleep(0.5);
    }
  }
  sleep(13 + Math.random() * 2);
}
