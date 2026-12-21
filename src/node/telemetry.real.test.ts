import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { haveModels } from '../../test/models.ts';

const root = resolve(import.meta.dirname, '..', '..');
const ready = haveModels() && existsSync(join(root, 'dist', 'node', 'index.js'));

/** Every file or folder under a folder whose name has onnxruntime or Microsoft in it. */
function leftovers(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    const found = /onnxruntime|microsoft/i.test(entry.name) ? [path] : [];
    return entry.isDirectory() ? [...found, ...leftovers(path)] : found;
  });
}

/** Runs a read in a separate process, with an empty home, and every path to the network from JavaScript trapped. */
async function readWithTraps() {
  const temporary = join(root, '.tmp');
  mkdirSync(temporary, { recursive: true });
  const home = mkdtempSync(join(temporary, 'telemetry-home-'));
  let child: ChildProcess | undefined;
  const log = join(home, '..', `${home.split('/').pop()}.traps`);
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, TRAP_LOG: log };
    // The variable is not set here: the library must set it itself.
    delete env.ORT_DISABLE_TELEMETRY;
    for (const name of ['XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME']) delete env[name];
    child = spawn(
      process.execPath,
      ['--import', join(root, 'test', 'telemetry', 'traps.ts'), join(root, 'test', 'telemetry', 'read.ts')],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let err = '';
    child.stdout?.on('data', (chunk) => {
      out += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      err += chunk;
    });
    const code = await new Promise((done) => child?.on('exit', done));
    const trapped = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
    return { code, out, err, trapped, found: leftovers(home).map((path) => path.slice(home.length)) };
  } finally {
    // A timeout leaves the child running: it ends before the folder it writes in is removed.
    child?.kill('SIGKILL');
    rmSync(home, { recursive: true, force: true });
    rmSync(log, { force: true });
  }
}

describe.skipIf(!ready)('the Node entry and the telemetry of onnxruntime-node', { timeout: 900_000 }, () => {
  test('reads without any use of the network, and leaves no folder of onnxruntime or Microsoft in the home', async () => {
    const { code, out, err, trapped, found } = await readWithTraps();
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(JSON.parse(out.trim().split('\n').pop() as string)).toMatchObject({ pages: 2 });
    expect(trapped).toEqual([]);
    // Native code does not go through the traps above. The telemetry of onnxruntime-node keeps a device ID in a folder of
    // the home, in a place that depends on the system, so a folder that appears there proves that the telemetry ran.
    expect(found).toEqual([]);
  });
});
