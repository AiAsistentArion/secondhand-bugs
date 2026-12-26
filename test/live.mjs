// Runs the example in a real n8n. Usage: N8N=/path/to/n8n npm run test:live
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readWorkflows } from '../src/workflow.mjs';
import { loadLibrary } from '../src/incidents.mjs';
import { check, plan } from '../src/check.mjs';
import { openEngine } from '../src/engine.mjs';

test('every incident gets a clear answer from a real n8n', { timeout: 300_000 }, async (t) => {
  const engine = openEngine(process.env.N8N || 'n8n');
  try {
    t.diagnostic(`n8n ${await engine.version()}`);
    const workflows = readWorkflows(fileURLToPath(new URL('../examples/orders.json', import.meta.url)));
    const results = await check(plan(workflows, loadLibrary().filter((i) => !i.shape.startsWith('make-'))).pairs, engine);
    for (const r of results) t.diagnostic(`${r.incident.id} on "${r.node.name}": ${r.status}`);
    assert.equal(results.length, 12);
    assert.equal(new Set(results.map((r) => r.incident.id)).size, loadLibrary().filter((i) => !i.shape.startsWith('make-')).length, 'an incident was never tried');
    assert.ok(results.every((r) => r.status !== 'inconclusive'), 'an ordinary case failed');
  } finally {
    engine.close();
  }
});
