import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const python = process.platform === 'win32'
  ? path.join(root, 'ranking-service', 'venv', 'Scripts', 'python.exe')
  : path.join(root, 'ranking-service', 'venv', 'bin', 'python');

if (!existsSync(python)) {
  console.error('Ranking test environment is missing. Create ranking-service/venv and install requirements-dev.txt first.');
  process.exit(1);
}

const result = spawnSync(python, ['-m', 'pytest', 'ranking-service/tests'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    NODE_ENV: 'test',
    PATH: process.env.PATH,
    SYSTEMROOT: process.env.SYSTEMROOT,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    NVIDIA_API_KEY: 'test-only-dummy-key',
    RANKING_SERVICE_SECRET: 'test-only-ranking-secret',
  },
  windowsHide: true,
});

process.exitCode = result.status ?? 1;
