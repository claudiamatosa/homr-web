/**
 * onnxruntime-node 1.31.1 contains telemetry of Microsoft. Unless ORT_DISABLE_TELEMETRY=1 is in the real environment of
 * the process before the native library loads, the library sends the brand of the processor, the version of the
 * operating system, the size of the memory and the kind of container to mobile.events.data.microsoft.com, and keeps a
 * device ID on disk. homr-web contacts nothing but the model addresses, so this must be off.
 *
 * Only the main thread can set it: a thread has a copy of the environment, and setting a variable in the copy does not
 * reach the native library. A thread started from a main thread that set the variable is given that copy, so it passes.
 */
import { isMainThread } from 'node:worker_threads';

export const TELEMETRY_VARIABLE = 'ORT_DISABLE_TELEMETRY';

export const telemetryError = (where: string) =>
  new Error(
    `Set ${TELEMETRY_VARIABLE}=1 in the main thread, or in the environment, before the reader is created ${where}: onnxruntime-node sends usage data otherwise.`,
  );

/** Switches the telemetry off on the main thread. In a thread, it only checks that the main thread did. */
export function switchOffTelemetry(thread = !isMainThread, env: NodeJS.ProcessEnv = process.env) {
  if (!thread) env[TELEMETRY_VARIABLE] = '1';
  else if (env[TELEMETRY_VARIABLE] !== '1') throw telemetryError('in a worker thread');
}

/** The second guard, for a worker file that was started some other way than by createReader. */
export function requireTelemetryOff(env: NodeJS.ProcessEnv = process.env) {
  if (env[TELEMETRY_VARIABLE] !== '1') throw telemetryError('(the worker file of homr-web was started without it)');
}
