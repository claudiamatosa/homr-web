import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { describe, expect, test } from 'vitest';
import { requireTelemetryOff, switchOffTelemetry } from './telemetry.ts';

describe('switchOffTelemetry', () => {
  test('sets the variable on the main thread', () => {
    const env: NodeJS.ProcessEnv = {};
    switchOffTelemetry(false, env);
    expect(env.ORT_DISABLE_TELEMETRY).toBe('1');
  });

  test('throws in a thread where the variable is not set, with a message that names the fix', () => {
    const env: NodeJS.ProcessEnv = { ORT_DISABLE_TELEMETRY: '0' };
    expect(() => switchOffTelemetry(true, env)).toThrow(
      'Set ORT_DISABLE_TELEMETRY=1 in the main thread, or in the environment, before the reader is created in a worker thread: onnxruntime-node sends usage data otherwise.',
    );
    expect(env.ORT_DISABLE_TELEMETRY).toBe('0');
    expect(() => switchOffTelemetry(true, {})).toThrow(/ORT_DISABLE_TELEMETRY=1/);
  });

  test('passes in a thread where the variable is set', () => {
    expect(() => switchOffTelemetry(true, { ORT_DISABLE_TELEMETRY: '1' })).not.toThrow();
  });

  test('works on the real environment of the process', () => {
    const before = process.env.ORT_DISABLE_TELEMETRY;
    try {
      delete process.env.ORT_DISABLE_TELEMETRY;
      switchOffTelemetry();
      expect(process.env.ORT_DISABLE_TELEMETRY).toBe('1');
    } finally {
      if (before === undefined) delete process.env.ORT_DISABLE_TELEMETRY;
      else process.env.ORT_DISABLE_TELEMETRY = before;
    }
  });
});

test('the guard of the worker fails on an environment without the variable', () => {
  expect(() => requireTelemetryOff({})).toThrow(/ORT_DISABLE_TELEMETRY=1/);
  expect(() => requireTelemetryOff({ ORT_DISABLE_TELEMETRY: '1' })).not.toThrow();
});

// The sources use syntax that Node can't strip, so the built worker is started: `npm run build` makes it.
const built = new URL('../../dist/node/worker.js', import.meta.url);
describe.skipIf(!existsSync(built))('the worker file', () => {
  const start = (env: NodeJS.ProcessEnv) => new Worker(built, { env });

  test('fails before it loads onnxruntime-node when the variable is not set in the thread', async () => {
    const thread = start({});
    const error = await new Promise<Error>((resolve) => thread.once('error', resolve));
    expect(error.message).toMatch(/Set ORT_DISABLE_TELEMETRY=1/);
  });

  test('starts, and waits for messages, when the variable is set', async () => {
    const thread = start({ ORT_DISABLE_TELEMETRY: '1' });
    const outcome = await Promise.race([
      new Promise((resolve) => thread.once('error', resolve)),
      new Promise((resolve) => setTimeout(() => resolve('running'), 4000)),
    ]);
    await thread.terminate();
    expect(outcome).toBe('running');
  });
});
