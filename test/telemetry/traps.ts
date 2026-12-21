/**
 * Preloaded with --import into a child process, and so into its worker threads: every path to the network that JavaScript
 * has throws, after writing a line to the file in TRAP_LOG. Native code does not go through any of these, which
 * is why the test that uses this file also looks for the files that the telemetry of onnxruntime-node leaves.
 */

import dgram from 'node:dgram';
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

const log = process.env.TRAP_LOG as string;

function trap<T extends object>(target: T, name: string, label: string) {
  Reflect.set(target, name, (...args: unknown[]) => {
    appendFileSync(log, `${JSON.stringify({ label, args: args.map((arg) => String(arg).slice(0, 100)) })}\n`);
    throw new Error(`Network use trapped: ${label}`);
  });
}

trap(globalThis, 'fetch', 'fetch');
trap(net.Socket.prototype, 'connect', 'net.Socket.connect');
trap(tls, 'connect', 'tls.connect');
trap(http, 'request', 'http.request');
trap(http, 'get', 'http.get');
trap(https, 'request', 'https.request');
trap(https, 'get', 'https.get');
trap(http2, 'connect', 'http2.connect');
trap(dns, 'lookup', 'dns.lookup');
trap(dns.promises, 'lookup', 'dns.promises.lookup');
trap(dgram.Socket.prototype, 'send', 'dgram.send');
