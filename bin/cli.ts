import { constants } from 'node:fs';
import { link, lstat, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import packageInfo from '../package.json' with { type: 'json' };
import { MAX_RULE_BYTES } from '../lib/core/input.ts';
import { check } from '../lib/core/report.ts';
import { LEAN_VERSION, runLean } from '../lib/core/runner.ts';

type Verification = Extract<Awaited<ReturnType<typeof check>>, { candidate: object }>;
type Variant = Verification['candidate'];

const usage = 'Usage: prooflens init <file> | prooflens check <file> [--json]';
const example = new URL('../examples/feature.json', import.meta.url);

class InputError extends Error {}

async function readRule(path: string) {
  const regularFile = 'file: expected a regular file';
  const tooLarge = 'file: exceeds 64 KiB';
  const metadata = await lstat(path);
  if (!metadata.isFile()) throw new InputError(regularFile);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const metadata = await file.stat();
    if (!metadata.isFile()) throw new InputError(regularFile);
    if (metadata.size > MAX_RULE_BYTES) throw new InputError(tooLarge);
    const buffer = Buffer.alloc(MAX_RULE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > MAX_RULE_BYTES) throw new InputError(tooLarge);
    return buffer.subarray(0, length);
  } finally {
    await file.close();
  }
}

async function init(path: string) {
  try {
    const content = await readFile(example);
    const directory = await mkdtemp(join(dirname(path), '.prooflens-'));
    try {
      const staged = join(directory, 'example.json');
      await writeFile(staged, content, { flag: 'wx' });
      await link(staged, path);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    console.log('Created the invite-only rule example.');
    return 0;
  } catch (error) {
    const reason = error instanceof Error && 'code' in error && error.code === 'EEXIST'
      ? 'The destination already exists.'
      : 'Could not create the rule file. Check that the destination directory exists and is writable.';
    console.error(reason);
    return 2;
  }
}

function describeVariant(label: string, variant: Variant, inputs: Verification['inputs']) {
  const { summary, rows, theorems } = variant;
  const match = `${summary.rate} agreement, ${summary.comparable}/${summary.total} compared`;
  console.log(`${label}: ${match}${summary.partial ? ' (partial comparison)' : ''}`);
  console.log(`  ${summary.matched} matched, ${summary.mismatched} mismatched, ${summary.undetermined} undetermined, ${summary.failed} failed`);
  for (const row of rows) {
    const values = inputs.map((name, index) => `${name}=${row.values[index]}`).join(' ');
    console.log(`  ${row.id} ${values} | expected=${row.expected ?? 'undetermined'} actual=${row.value ?? 'unavailable'} | ${row.status}${row.direction ? ' (' + row.direction + ')' : ''}`);
  }
  for (const theorem of theorems) {
    const witnesses = theorem.counterexamples.length ? ' (' + theorem.counterexamples.join(', ') + ')' : '';
    console.log(`  ${theorem.id}: ${theorem.status}${witnesses}${theorem.unconstrained ? ' (unconstrained)' : ''}`);
  }
}

function printReport(report: Awaited<ReturnType<typeof check>>, json: boolean, diagnostics: Set<string>) {
  if (json) {
    console.log(JSON.stringify(report));
  } else if ('candidate' in report) {
    if (report.baseline) {
      const compared = report.changedCompared;
      const total = report.candidate.summary.total;
      const count = compared === total ? '' : ' (' + compared + '/' + total + ' compared)';
      const changes = report.changed.join(', ') || (compared === 0 ? 'unavailable' : 'none');
      console.log('Changed: ' + changes + count);
      describeVariant('Baseline', report.baseline, report.inputs);
    }
    describeVariant('Candidate', report.candidate, report.inputs);
  }
  if (report.error) {
    const message = 'reason' in report ? report.reason : report.error === 'inconsistent'
      ? 'Lean evaluation and verification produced inconsistent results.'
      : 'Lean could not complete the evaluation or proof.';
    console.error(message);
    for (const diagnostic of diagnostics) console.error(diagnostic);
  }
  return report.exitCode;
}

function inputFailure(reason: string, json: boolean) {
  console.error(reason);
  if (json) {
    console.log(JSON.stringify({
      reportVersion: 1, toolVersion: packageInfo.version, leanVersion: LEAN_VERSION,
      exitCode: 2, error: 'invalid-input', reason,
    }));
  }
  return 2;
}

async function checkFile(path: string, json: boolean) {
  let bytes: Uint8Array;
  try {
    bytes = await readRule(path);
  } catch (error) {
    const reason = error instanceof InputError ? error.message : 'file: could not read the rule';
    return inputFailure(reason, json);
  }
  const diagnostics = new Set<string>();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const report = await check(bytes, async (sources, signal) => {
      const runs = await runLean(sources, signal);
      for (const run of runs) {
        if (run.kind === 'error') diagnostics.add(run.error);
      }
      return runs;
    }, controller.signal);
    return printReport(report, json, diagnostics);
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

export async function main(args: string[]) {
  const [command, ...rest] = args;
  if (args.length === 1 && (command === '--help' || command === '-h')) {
    console.log(usage);
    return 0;
  }
  const jsonOption = command === 'check';
  try {
    const { values, positionals } = parseArgs({
      args: rest,
      options: jsonOption ? { json: { type: 'boolean' } } : {},
      allowPositionals: true,
    });
    if (positionals.length === 1) {
      if (command === 'init') return init(positionals[0]);
      if (command === 'check') return checkFile(positionals[0], values.json === true);
    }
  } catch {
  }
  const optionEnd = rest.indexOf('--');
  const options = optionEnd === -1 ? rest : rest.slice(0, optionEnd);
  return inputFailure(usage, jsonOption && options.includes('--json'));
}
