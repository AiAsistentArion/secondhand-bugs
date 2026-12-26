// Runs test workflows in the real n8n, in a throwaway folder, without the user's settings, database or keys.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KEEP = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'APPDATA', 'LOCALAPPDATA'];

export function openEngine(command = 'n8n', timeoutMs = 180_000) {
  const folder = mkdtempSync(join(tmpdir(), 'secondhand-bugs-'));
  const env = {
    ...Object.fromEntries(KEEP.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])),
    N8N_USER_FOLDER: folder,
    N8N_DIAGNOSTICS_ENABLED: 'false',
    N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
    N8N_TEMPLATES_ENABLED: 'false',
    N8N_PERSONALIZATION_ENABLED: 'false',
    NO_PROXY: '127.0.0.1,localhost',
  };
  const windows = process.platform === 'win32';
  const run = (args) => new Promise((resolve, reject) => {
    const child = windows
      ? spawn(`"${command}" ${args.map((a) => `"${a}"`).join(' ')}`, { env, cwd: folder, shell: true })
      : spawn(command, args, { env, cwd: folder });
    const out = []; const err = [];
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`n8n did not finish in ${timeoutMs / 1000} seconds`)); }, timeoutMs);
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error(`Cannot find n8n at "${command}". Install it with: npm install -g n8n`) : e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }); });
  });
  return {
    async version() {
      const { out, err } = await run(['--version']);
      const found = out.match(/\d+\.\d+\.\d+\S*/)?.[0];
      if (!found) throw new Error(`"${command}" did not answer like n8n. ${err.trim().slice(0, 300)}`);
      return found;
    },
    async execute(workflow) {
      const file = join(folder, 'workflow.json');
      writeFileSync(file, JSON.stringify([workflow]));
      const imported = await run(['import:workflow', `--input=${file}`]);
      if (imported.code !== 0) throw new Error(`n8n refused the test workflow: ${(imported.err || imported.out).trim().slice(-500)}`);
      const { out, err } = await run(['execute', `--id=${workflow.id}`, '--rawOutput']);
      return parseRun(out, err);
    },
    close: () => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }),
  };
}

export function parseRun(out, err = '') {
  const start = out.search(/^\{\s*$/m);
  const end = out.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(`n8n gave no result: ${(err || out).trim().slice(-500)}`);
  const result = JSON.parse(out.slice(start, end + 1)).data?.resultData;
  if (!result) throw new Error('n8n gave a result in a form this version of secondhand-bugs does not know.');
  const nodes = {};
  for (const [name, runs] of Object.entries(result.runData ?? {})) {
    const last = runs.at(-1);
    nodes[name] = {
      status: last.executionStatus,
      error: last.error ? last.error.message ?? 'unknown error' : null,
      outputs: (last.data?.main ?? []).map((list) => (list ?? []).map((i) => i.json)),
    };
  }
  return nodes;
}
