// Pairs every incident with every node it fits, runs both tests in n8n and decides.
import { randomUUID } from 'node:crypto';
import { BATCH, FAILING, SHAPES, dedupeItems, httpParameters } from './shapes.mjs';
import { startMock } from './mock.mjs';

export function plan(workflows, incidents) {
  const pairs = [];
  const untested = [];
  for (const workflow of workflows) {
    for (const node of workflow.nodes) {
      const fits = incidents.filter((i) => SHAPES[i.shape].applies(node));
      for (const incident of fits) pairs.push({ workflow: workflow.name, node, incident });
      if (!fits.length) untested.push({ workflow: workflow.name, node: node.name, type: node.short });
    }
  }
  return { pairs, untested };
}

const START = { id: randomUUID(), name: 'Start', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} };

export function buildWorkflow(pairs, mock) {
  const nodes = [START];
  const connections = { Start: { main: [[]] } };
  const add = (node, after) => {
    nodes.push({ id: randomUUID(), position: [nodes.length * 20, nodes.length * 20], ...node });
    (connections[after] ??= { main: [[]] }).main[0].push({ node: node.name, type: 'main', index: 0 });
  };
  pairs.forEach((pair, index) => {
    for (const side of ['trigger', 'control']) {
      const id = `${index}-${side}`;
      const given = pair.incident[side];
      const { node } = pair;
      if (pair.incident.shape === 'dedupe') {
        const url = mock.serve(id, { status: 200, body: JSON.stringify(dedupeItems(node, given.values)) });
        add({ name: `${id}-data`, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, parameters: { url, options: { response: { response: { responseFormat: 'json' } } } } }, 'Start');
        const { operation, compare, fieldsToCompare } = node.parameters;
        add({ name: id, type: node.type, typeVersion: node.version, parameters: { operation, compare, fieldsToCompare, options: {} }, onError: 'continueRegularOutput' }, `${id}-data`);
      } else if (pair.incident.shape === 'http-retry-batch') {
        const good = { status: 200, body: '{"ok":true}' };
        const urls = Array.from({ length: BATCH }, (_, i) => mock.serve(`${id}-${i}`, good, i === FAILING && given.status >= 400 ? given : undefined));
        add({ name: `${id}-data`, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, parameters: { url: mock.serve(`${id}-data`, { status: 200, body: JSON.stringify(urls.map((url) => ({ url }))) }), options: { response: { response: { responseFormat: 'json' } } } } }, 'Start');
        add({ name: id, type: node.type, typeVersion: node.version, parameters: httpParameters(node, '={{ $json.url }}'), onError: node.onError, retryOnFail: true, maxTries: node.maxTries ?? 3, waitBetweenTries: 10 }, `${id}-data`);
      } else {
        const keepRoute = pair.incident.shape === 'http-error-route';
        const retry = pair.incident.shape === 'http-retry';
        add({
          name: id, type: node.type, typeVersion: node.version,
          parameters: httpParameters(node, mock.serve(id, given)),
          // n8n never retries a step that is set to continue, so retry tests keep the step's own setting.
          onError: keepRoute ? 'continueErrorOutput' : retry ? node.onError : 'continueRegularOutput',
          ...(retry && { retryOnFail: true, maxTries: node.maxTries ?? 3, waitBetweenTries: 10 }),
        }, 'Start');
      }
    }
  });
  return { id: `shb${randomUUID().slice(0, 8)}`, name: 'secondhand-bugs', active: false, nodes, connections, settings: {} };
}

// The control decides whether the test itself can be trusted.
export function verdict(trigger, control) {
  if (trigger.result === 'unknown') return { status: 'inconclusive', detail: trigger.detail };
  if (control.result !== 'pass') return { status: 'inconclusive', detail: `the ordinary case failed too: ${control.detail}` };
  if (trigger.result === 'pass') return { status: 'clear' };
  return { status: trigger.result === 'silent' ? 'silent' : 'stops', detail: trigger.detail };
}

// Make cannot run on this computer, so these tests follow its documented rules instead.
export const checkMake = (pairs) => pairs.map((pair) => {
  const [trigger, control] = ['trigger', 'control'].map((side) => SHAPES[pair.incident.shape].judge(null, pair.incident[side], pair.node));
  return { ...pair, ...verdict(trigger, control) };
});

export async function check(pairs, engine, batch = 60) {
  const mock = await startMock();
  try {
    const results = [];
    for (let at = 0; at < pairs.length; at += batch) {
      const part = pairs.slice(at, at + batch);
      const runs = await engine.execute(buildWorkflow(part, mock));
      part.forEach((pair, index) => {
        const judge = (side) => {
          const id = `${index}-${side}`;
          if (!runs[id]) return { result: 'missing', detail: 'n8n did not run this test' };
          const requests = pair.incident.shape === 'http-retry-batch' ? Array.from({ length: BATCH }, (_, i) => mock.count(`${id}-${i}`)) : mock.count(id);
          return SHAPES[pair.incident.shape].judge(runs[id], pair.incident[side], pair.node, requests);
        };
        const [trigger, control] = [judge('trigger'), judge('control')];
        results.push({ ...pair, ...(trigger.result === 'missing' ? { status: 'inconclusive', detail: trigger.detail } : verdict(trigger, control)) });
      });
      mock.reset();
    }
    return results;
  } finally {
    await mock.stop();
  }
}
