// The adapter process side of the runner: framing, faults and restarts (docs/34 section 10.2).
import { spawn } from 'node:child_process';

const HELLO = { hello: 'qv-conformance', format_version: 1, protocol_version: 'qv1' };
const MAX_RESTARTS = 5;

/** One adapter process: sends a line, returns the next line or a fault. Unsolicited output is itself a fault. */
function startAdapter(command, { timeoutMs, maxBytes, stderr }) {
  const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', stderr ? 'inherit' : 'ignore'], shell: false, detached: process.platform !== 'win32' });
  let buffer = Buffer.alloc(0);
  let fault;
  let waiting;
  let exited = false;
  const kill = () => {
    if (child.pid === undefined) return;
    try {
      // The whole process group, so a helper started by the implementation does not outlive it.
      if (process.platform === 'win32') child.kill('SIGKILL');
      else process.kill(-child.pid, 'SIGKILL');
    } catch { /* already gone */ }
  };
  const settle = () => {
    if (waiting === undefined) return;
    const nl = buffer.indexOf(10);
    let out;
    if (fault !== undefined) out = { fault };
    else if (nl > maxBytes || (nl === -1 && buffer.length > maxBytes)) out = { fault: 'response exceeds the size limit' };
    else if (nl !== -1) {
      out = { line: buffer.subarray(0, nl).toString('utf8') };
      buffer = buffer.subarray(nl + 1);
      if (buffer.length > 0) out = { fault: 'more than one response line' };
    } else if (exited) out = { fault: 'adapter exited without a response' };
    else return;
    const resolve = waiting;
    waiting = undefined;
    resolve(out);
  };
  child.stdout.on('data', (d) => {
    if (buffer.length <= maxBytes) buffer = Buffer.concat([buffer, d]);
    if (buffer.length > maxBytes) child.stdout.pause();
    settle();
  });
  child.stdin.on('error', () => {});
  child.on('error', () => { fault = 'adapter could not be started'; exited = true; settle(); });
  child.on('close', () => { exited = true; settle(); });
  return {
    kill,
    exchange(message) {
      if (buffer.length > 0) return Promise.resolve({ fault: 'unsolicited output before the request', unsolicited: true });
      return new Promise((resolve) => {
        const timer = setTimeout(() => { fault = 'timeout'; settle(); }, timeoutMs);
        waiting = (v) => { clearTimeout(timer); resolve(v); };
        if (!exited) child.stdin.write(`${JSON.stringify(message)}\n`);
        settle();
      });
    },
    /** Closes stdin and reports anything written after the last response. */
    async finish() {
      child.stdin.end();
      await new Promise((resolve) => {
        if (exited) return resolve();
        const timer = setTimeout(() => { kill(); resolve(); }, Math.min(timeoutMs, 10_000));
        child.once('close', () => { clearTimeout(timer); resolve(); });
      });
      kill();
      return buffer.length > 0;
    },
  };
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseObject(line) {
  try {
    const v = JSON.parse(line);
    return isObject(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

export async function handshake(command, limits) {
  const adapter = startAdapter(command, limits);
  const got = await adapter.exchange(HELLO);
  const v = got.fault === undefined ? parseObject(got.line) : undefined;
  const text = (s) => typeof s === 'string' && s.length > 0 && s.length <= 256;
  if (v === undefined || !text(v.impl) || !text(v.version) || !Array.isArray(v.protocol_versions) || !v.protocol_versions.includes('qv1')) {
    adapter.kill();
    return { error: got.fault ?? 'invalid handshake response' };
  }
  return { adapter, info: v };
}

/** Runs every case against the implementation; returns handshake info and one outcome per case. */
export async function execute(cases, command, limits) {
  const outcomes = [];
  let info;
  let current;
  let starts = 0;
  let served = 0;
  let down;
  for (const c of cases) {
    if (current === undefined && down === undefined) {
      const h = await handshake(command, limits);
      starts++;
      if (h.error !== undefined) down = `handshake failed: ${h.error}`;
      else {
        current = h.adapter;
        served = 0;
        info ??= h.info;
      }
    }
    if (current === undefined) {
      outcomes.push({ fault: down });
      continue;
    }
    const got = await current.exchange({ id: c.id, op: c.op, input: c.input });
    let fault = got.fault;
    let response;
    // Late extra output also condemns the exchange before this one, if this process served it.
    if (got.unsolicited && served > 0) outcomes[outcomes.length - 1] = { fault: 'extra output after the response' };
    served++;
    if (fault === undefined) {
      response = parseObject(got.line);
      if (response === undefined) fault = 'response is not a JSON object';
      else if (response.id !== c.id) fault = 'response id does not match the request';
    }
    if (fault === undefined) outcomes.push({ response });
    else {
      // The stream is no longer trustworthy: start a fresh process for the next case.
      current.kill();
      current = undefined;
      outcomes.push({ fault });
      if (starts > MAX_RESTARTS) down = 'adapter unavailable: restart limit reached';
    }
  }
  if (current !== undefined && (await current.finish())) outcomes[outcomes.length - 1] = { fault: 'extra output after the response' };
  return { info, outcomes };
}
