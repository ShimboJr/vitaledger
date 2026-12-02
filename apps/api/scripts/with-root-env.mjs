import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, '..');
const apiEnvPath = path.join(apiRoot, '.env');

const initialEnv = { ...process.env };
if (fs.existsSync(apiEnvPath)) {
  dotenv.config({ path: apiEnvPath });
}
// Preserve explicit caller shell environment overrides
Object.assign(process.env, initialEnv);

const [, , command, ...args] = process.argv;
if (!command) {
  console.error('Usage: node scripts/with-root-env.mjs <command> [...args]');
  process.exit(1);
}

const result = spawnSync(command, args, {
  cwd: apiRoot,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});

process.exit(result.status ?? 1);
