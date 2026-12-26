#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { readWorkflows } from '../src/workflow.mjs';
import { loadLibrary } from '../src/incidents.mjs';
import { plan, check, checkMake } from '../src/check.mjs';
import { RULES } from '../src/make.mjs';
import { openEngine } from '../src/engine.mjs';
import { discover, queries } from '../src/exa.mjs';
import { toHtml, toText, summary } from '../src/report.mjs';

const HELP = `secondhand-bugs: tests your n8n workflow or Make scenario against failures other people already reported.

  secondhand-bugs workflow.json              use the incidents that come with secondhand-bugs
  secondhand-bugs workflow.json --search     also search the web with Exa (needs EXA_API_KEY)
  secondhand-bugs workflow.json --show-search  print what would be sent to Exa, and send nothing

n8n steps run in a real n8n. Make cannot run on your computer, so Make steps are
worked out from Make's documentation. The report says which one it is.

  --n8n <path>      the n8n program to test with (default: n8n)
  --html <file>     also save the report as a web page
  --searches <n>    most Exa searches in one run (default: 6)
  --verbose         show why Exa results were not used

Exit code: 0 no failure found, 1 a failure was found, 2 secondhand-bugs could not run.`;

async function main() {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: { search: { type: 'boolean' }, 'show-search': { type: 'boolean' }, n8n: { type: 'string', default: 'n8n' }, html: { type: 'string' }, searches: { type: 'string', default: '6' }, verbose: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (o.help || positionals.length !== 1) { console.log(HELP); return o.help ? 0 : 2; }
  const limit = Number(o.searches);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('--searches must be a whole number from 1 to 50');
  const workflows = readWorkflows(positionals[0]);
  if (o['show-search']) { for (const q of queries(workflows, limit)) console.log(q.query); return 0; }

  const incidents = loadLibrary();
  let reading = [];
  if (o.search) {
    if (!process.env.EXA_API_KEY) throw new Error('Set EXA_API_KEY first. You can get a key at https://dashboard.exa.ai');
    const found = await discover(workflows, { key: process.env.EXA_API_KEY, limit });
    const known = new Set(incidents.map((i) => i.source));
    found.incidents = found.incidents.filter((i) => !known.has(i.source));
    incidents.push(...found.incidents);
    reading = found.reading;
    console.error(`Exa: ${found.incidents.length} new tests, ${found.reading.length} reports to read, cost $${found.cost.toFixed(3)}`);
    if (o.verbose) for (const r of found.rejected) console.error(`  not used: ${r.url} (${r.why})`);
  }

  const { pairs, untested } = plan(workflows, incidents);
  const report = (engine, results) => {
    const data = { title: `secondhand-bugs: ${workflows.length === 1 ? workflows[0].name : basename(positionals[0])}`, engine, results, untested, reading };
    console.log(toText(data));
    if (o.html) { writeFileSync(o.html, toHtml(data)); console.log(`\nSaved ${o.html}`); }
    return summary(data).hits ? 1 : 0;
  };
  if (workflows[0].tool === 'make') return report(RULES, checkMake(pairs));
  const engine = openEngine(o.n8n);
  try {
    const version = await engine.version();
    return report(`n8n ${version}`, pairs.length ? await check(pairs, engine) : []);
  } finally {
    engine.close();
  }
}
main().then((code) => { process.exitCode = code; }, (error) => { console.error(`secondhand-bugs: ${error.message}`); process.exitCode = 2; });
