import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createCheckEvidence } from '../tests/support/check-evidence.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));

export function testArguments(argv, environment = process.env) {
  const separator = argv.indexOf('--');
  const options = separator < 0 ? argv : argv.slice(0, separator);
  const selected = separator < 0 ? [] : argv.slice(separator + 1);
  const forwarded = [];
  let all = false;
  // Measured 2026-10-27 on 20 CPUs: the full suite takes 18 s with 4 workers and 13 s with 8; more adds little.
  let jobs = environment.TEST_WORKERS ?? Math.min(8, availableParallelism());
  for (let index = 0; index < options.length; index++) {
    const option = options[index];
    if (option === '--all') all = true;
    else if (option === '--serial') jobs = 1;
    else if (option === '--jobs') jobs = options[++index];
    else if (option.startsWith('--jobs=')) jobs = option.slice(7);
    else forwarded.push(option);
  }
  if (!/^[1-9]\d*$/.test(String(jobs)) || !Number.isSafeInteger(Number(jobs))) {
    throw new Error('--jobs / TEST_WORKERS must be a positive integer');
  }
  if (!all && !selected.length) throw new Error('Select test files after --, or explicitly use --all for the full unit suite');
  if (all && selected.length) throw new Error('Choose --all or selected files, not both');
  // File isolation is intentional: globals, mocks and environment changes stay
  // inside one worker. Tests within each file retain their serial default.
  const files = selected.length ? selected : readdirSync(new URL('../tests/unit/', import.meta.url))
    .filter(name => name.endsWith('.test.mjs')).sort().map(name => `tests/unit/${name}`);
  return ['--test', `--test-concurrency=${jobs}`, ...forwarded, ...files];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--help')) {
    console.log('npm test -- [--jobs N | --serial] [Node test options] -- test files\nnpm test -- --all [--jobs N | --serial]\nTEST_WORKERS sets the worker count (default: up to 8 CPUs).\nAF_CHECK_LOG selects a new diagnostic JSONL file (default: system temp).\nCode checks are auxiliary; functional E2E and visual review remain unverified.');
  } else {
    try {
      const args = testArguments(process.argv.slice(2));
      const filename = process.env.AF_CHECK_LOG || join(tmpdir(), `af-code-check-${randomUUID()}.jsonl`);
      const evidence = createCheckEvidence(filename, 'extension.code-check', { node: process.version, cwd: root, args });
      console.error(`Auxiliary code check; functional E2E unverified. Log: ${filename}`);
      const child = spawn(process.execPath, args, { cwd: root, stdio: ['inherit', 'pipe', 'pipe'] });
      for (const stream of ['stdout', 'stderr']) child[stream].on('data', chunk => {
        process[stream].write(chunk);
        evidence.record('check.output', { stream, text: chunk.toString() });
      });
      const interrupt = () => child.kill('SIGINT');
      const terminate = () => child.kill('SIGTERM');
      process.on('SIGINT', interrupt);
      process.on('SIGTERM', terminate);
      child.on('error', error => {
        evidence.record('check.spawn-failed', { message: error.message });
        console.error(error.message); process.exitCode = 1;
      });
      child.on('close', (code, signal) => {
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', terminate);
        evidence.finish(code === 0 ? 'code-check-passed' : 'code-check-failed', { code, signal });
        if (signal) process.kill(process.pid, signal);
        else process.exitCode = code ?? 1;
      });
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    }
  }
}
