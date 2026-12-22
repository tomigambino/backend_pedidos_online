// Comandos del entorno de prueba: npm run perf -- <comando> [opciones]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const deploy = resolve(here, '../../deploy');

const COMPOSE = [
  'compose',
  ...['-p', 'pedilo-perf', '--env-file', resolve(here, 'perf.env')],
  ...['-f', resolve(deploy, 'docker-compose.yml')],
  ...['-f', resolve(here, 'docker-compose.yml')],
];

function compose(args, options = {}) {
  const { status } = spawnSync('docker', [...COMPOSE, ...args], {
    stdio: 'inherit',
    ...options,
  });
  if (status !== 0) process.exit(status ?? 1);
}

const [command, ...args] = process.argv.slice(2);
const commands = {
  up: () => compose(['up', '-d', '--build', '--wait', ...args]),
  seed: () =>
    compose(
      ['exec', '-T', 'postgres', 'psql', '-U', 'pedilo', '-d', 'pedilo_perf', '-q', '-v', 'ON_ERROR_STOP=1'],
      { input: readFileSync(resolve(here, 'seed.sql')), stdio: ['pipe', 'inherit', 'inherit'] },
    ),
  carga: () => compose(['run', '--rm', 'k6', 'run', ...args, 'k6/noche.js']),
  seguimiento: () => compose(['run', '--rm', 'seguimiento', 'seguimiento.mjs', ...args]),
  compose: () => compose(args),
  down: () => compose(['--profile', 'carga', 'down', '-v']),
};

if (!commands[command]) {
  console.error(`Comandos: ${Object.keys(commands).join(', ')}. Detalle en perf-testing/README.md`);
  process.exit(1);
}
commands[command]();
