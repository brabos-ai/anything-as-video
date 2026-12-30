import { AavError, VERSION } from './lib/util.mjs';
import { parseArgs } from './lib/args.mjs';
import * as install from './commands/install.mjs';
import * as update from './commands/update.mjs';
import * as uninstall from './commands/uninstall.mjs';
import * as validate from './commands/validate.mjs';
import * as doctor from './commands/doctor.mjs';
import * as config from './commands/config.mjs';
import * as setup from './commands/setup.mjs';
import * as plan from './commands/plan.mjs';
import * as spec from './commands/spec.mjs';
import * as compose from './commands/compose.mjs';
import * as render from './commands/render.mjs';
import * as qa from './commands/qa.mjs';
import * as review from './commands/review.mjs';
import * as diagram from './commands/diagram.mjs';
import * as formats from './commands/formats.mjs';
import * as capture from './commands/capture.mjs';
import * as ingest from './commands/ingest.mjs';
import * as source from './commands/source.mjs';
import * as fonts from './commands/fonts.mjs';

const COMMANDS = { install, update, uninstall, validate, doctor, config, setup, plan, spec, compose, render, qa, review, formats, fonts, diagram, capture, ingest, source };

const COMMON = { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } };

function help() {
  const rows = Object.entries(COMMANDS).map(([n, m]) => `  ${n.padEnd(10)} ${m.summary}`);
  return [
    `anything-as-video ${VERSION}: explains anything and delivers an MP4 rendered locally.`,
    '',
    'Usage: aav <command> [options]   (every command accepts --json)',
    '',
    ...rows,
    '',
    'Typical flow:',
    '  aav setup                       downloads and pins the render dependencies (once, needs network)',
    '  aav plan <anything>             creates the run with the materials (the agent uses /aav-explain)',
    '  aav render <run-folder>         validates, composes, renders and checks, offline',
    '  aav review <run-folder>         frames with what the narration says, for the final look before delivering',
    '',
    'Help for a command: aav <command> --help',
  ].join('\n');
}

export async function main(argv) {
  const [name, ...rest] = argv;
  const wantsJson = rest.includes('--json') || argv.includes('--json');
  if (!name || name === '--help' || name === '-h' || name === 'help') {
    process.stdout.write(help() + '\n');
    return 0;
  }
  if (name === '--version' || name === '-v' || name === 'version') {
    process.stdout.write(wantsJson ? JSON.stringify({ version: VERSION }) + '\n' : `${VERSION}\n`);
    return 0;
  }
  const cmd = COMMANDS[name];
  if (!cmd) {
    return fail(new AavError(`Unknown command: ${name}. See "aav --help".`), wantsJson);
  }
  try {
    const { values, positionals } = parseArgs(rest, { ...COMMON, ...cmd.options });
    if (values.help) {
      process.stdout.write(`${cmd.usage ?? `aav ${name}`}\n\n${cmd.summary}\n${cmd.details ? `\n${cmd.details}\n` : ''}`);
      return 0;
    }
    const out = await cmd.run(values, positionals);
    const code = out.exit ?? (['failed', 'stopped'].includes(out.result?.status) ? 1 : 0);
    if (values.json) process.stdout.write(JSON.stringify(out.result, null, 2) + '\n');
    else if (out.text) process.stdout.write(out.text.replace(/\n?$/, '\n'));
    return code;
  } catch (err) {
    return fail(err, wantsJson);
  }
}

function fail(err, json) {
  if (!(err instanceof AavError)) {
    if (json) process.stdout.write(JSON.stringify({ status: 'failed', error: String(err?.stack ?? err) }, null, 2) + '\n');
    else process.stderr.write(`aav: unexpected error: ${err?.stack ?? err}\n`);
    return 1;
  }
  if (json) process.stdout.write(JSON.stringify({ status: 'failed', error: err.message, hint: err.hint ?? null, code: err.code ?? null }, null, 2) + '\n');
  else process.stderr.write(`aav: ${err.message}${err.hint ? `\n  ${err.hint}` : ''}\n`);
  return err.exit ?? 1;
}
