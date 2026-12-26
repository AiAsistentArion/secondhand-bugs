import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkflows } from '../src/workflow.mjs';
import { SHAPES, dedupeItems } from '../src/shapes.mjs';
import { checkIncident, loadLibrary } from '../src/incidents.mjs';
import { buildWorkflow, checkMake, plan, verdict } from '../src/check.mjs';
import { discover, queries } from '../src/exa.mjs';
import { startMock } from '../src/mock.mjs';
import { toHtml, toText, summary } from '../src/report.mjs';

const file = (content) => { const p = join(mkdtempSync(join(tmpdir(), 'nm-')), 'w.json'); writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content)); return p; };
const http = (extra = {}) => ({ name: 'Call', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, parameters: { options: {} }, ...extra });
const read = (...nodes) => readWorkflows(file({ name: 'W', nodes }));
const run = (outputs, error = null) => ({ status: 'success', error, outputs });
const incident = (extra = {}) => ({ id: 'x-1', title: 'T', source: 'https://example.com/1', shape: 'http-response', trigger: { status: 200, body: '{"a":1}' }, control: { status: 200, body: '{"a":2}' }, ...extra });

test('reads one workflow, a list, and a bundle; refuses anything else', () => {
  const w = { nodes: [http()] };
  assert.equal(readWorkflows(file(w)).length, 1);
  assert.equal(readWorkflows(file([w, w])).length, 2);
  assert.equal(readWorkflows(file({ workflows: [w] })).length, 1);
  assert.equal(readWorkflows(file(`\uFEFF${JSON.stringify(w)}`)).length, 1);
  for (const bad of ['{}', 'null', '[]', '[null]', 'nope']) assert.throws(() => readWorkflows(file(bad)));
});

test('skips disabled nodes and notes', () => {
  assert.equal(read(http({ disabled: true }), { type: 'n8n-nodes-base.stickyNote' }, http())[0].nodes.length, 1);
});

test('secrets, addresses and bodies never reach n8n or Exa', async () => {
  const S = 'SECRET-1234';
  const workflows = read(
    http({ name: `n ${S}`, credentials: { x: { id: S, name: S } }, retryOnFail: true, onError: 'continueErrorOutput', parameters: {
      method: 'POST', url: `https://${S}.example`, jsonBody: S, sendHeaders: true, headerParameters: { parameters: [{ name: 'k', value: S }] },
      options: { proxy: `http://${S}`, pagination: { pagination: { url: S } }, redirect: { redirect: { maxRedirects: `={{ "${S}" }}` } }, timeout: 5000 } } }),
    { name: S, type: 'n8n-nodes-base.removeDuplicates', typeVersion: 2, parameters: { compare: 'allFields', note: S } },
    { name: S, type: `n8n-nodes-${S.toLowerCase()}.thing`, typeVersion: 1, parameters: {} },
  );
  const { pairs } = plan(workflows, loadLibrary());
  assert.ok(pairs.length >= 6);
  const built = JSON.stringify(buildWorkflow(pairs, { serve: (id) => `http://127.0.0.1:1/${id}` }));
  assert.ok(!built.includes(S), 'secret in the test workflow');
  assert.ok(built.includes('5000'), 'safe settings are kept');
  const sent = [];
  await discover(workflows, { key: 'k', fetcher: async (_u, r) => { sent.push(r.body); return Response.json({ results: [] }); } });
  assert.ok(sent.length && !sent.join().toUpperCase().includes(S));
});

test('only fitting nodes are tested, the rest are listed as not tested', () => {
  const { pairs, untested } = plan(read(
    http({ name: 'old', typeVersion: 1 }), http({ name: 'file', parameters: { options: { response: { response: { responseFormat: 'file' } } } } }), http({ name: 'good' }),
    { name: 'seen', type: 'n8n-nodes-base.removeDuplicates', typeVersion: 2, parameters: { operation: 'removeItemsSeenInPreviousExecutions' } },
  ), loadLibrary());
  assert.deepEqual(new Set(pairs.map((p) => p.node.name)), new Set(['good']));
  assert.deepEqual(untested.map((u) => u.node), ['old', 'file', 'seen']);
});

test('judges answers: right, changed, wrapped, lost digits, clear error', () => {
  const [node] = read(http())[0].nodes;
  const judge = (body, r) => SHAPES['http-response'].judge(r, { status: 200, body }, node).result;
  assert.equal(judge('{"a":"é","b":1}', run([[{ b: 1, a: 'é' }]])), 'pass');
  assert.equal(judge('{"a":"é"}', run([[{ a: '茅' }]])), 'silent');
  assert.equal(judge('[{"a":1},{"a":2}]', run([[{ a: 1 }, { a: 2 }]])), 'pass');
  assert.equal(judge('[{"a":1},{"a":2}]', run([[{ a: 1 }]])), 'silent');
  assert.equal(judge('"42"', run([[{ data: '42' }]])), 'pass');
  assert.equal(judge('"42"', run([[{ data: 42 }]])), 'silent');
  assert.equal(judge('{"id":7615917337495251231}', run([[{ id: 7615917337495251000 }]])), 'silent');
  assert.equal(judge('{"id":7615917337495251231}', run([[{ id: '7615917337495251231' }]])), 'pass');
  assert.equal(judge('{"a":1}', run([[{ error: { message: 'no' } }]])), 'loud');
  assert.equal(judge('{"error":"from the API"}', run([[{ error: 'from the API' }]])), 'loud');
  assert.equal(judge('{"a":1}', run([[]])), 'silent');
});

test('judges retries, error routes and duplicates', () => {
  assert.equal(SHAPES['http-retry'].judge(run([]), {}, {}, 1).result, 'pass');
  assert.equal(SHAPES['http-retry'].judge(run([]), {}, {}, 3).result, 'silent');
  const batch = (counts) => SHAPES['http-retry-batch'].judge(run([]), { status: 503 }, {}, counts).result;
  assert.deepEqual([batch([1, 2, 1]), batch([2, 2, 2]), batch([1, 1, 0])], ['pass', 'silent', 'loud']);
  const route = (status, a, b) => SHAPES['http-error-route'].judge(run([a, b]), { status }).result;
  assert.equal(route(500, [], [{}]), 'pass');
  assert.equal(route(500, [{}], []), 'silent');
  assert.equal(route(200, [{}], []), 'pass');
  const [node] = read({ name: 'D', type: 'n8n-nodes-base.removeDuplicates', typeVersion: 2, parameters: { compare: 'selectedFields', fieldsToCompare: 'user.mail, id' } })[0].nodes;
  assert.deepEqual(dedupeItems(node, ['a']), [{ user: { mail: 'a' }, id: 'a' }]);
  const dup = (out) => SHAPES.dedupe.judge(run([dedupeItems(node, out)]), { values: ['a', null, 'a'] }, node).result;
  assert.equal(dup(['a', null]), 'pass');
  assert.equal(dup(['a', null, 'a']), 'silent');
  assert.equal(dup(['a']), 'silent');
});

test('a failing ordinary case cancels the finding', () => {
  assert.equal(verdict({ result: 'silent' }, { result: 'silent' }).status, 'inconclusive');
  assert.equal(verdict({ result: 'silent' }, { result: 'pass' }).status, 'silent');
  assert.equal(verdict({ result: 'loud' }, { result: 'pass' }).status, 'stops');
  assert.equal(verdict({ result: 'pass' }, { result: 'pass' }).status, 'clear');
});

test('refuses incidents that are not plain test data', () => {
  assert.equal(loadLibrary().length, 9);
  assert.ok(checkIncident(incident()).incident);
  for (const bad of [null, {}, incident({ source: 'javascript:alert(1)' }), incident({ shape: 'constructor' }), incident({ id: '../x' }), incident({ trigger: { status: 200, body: 'not json' } }),
    incident({ trigger: { status: 500, body: '{}' } }), incident({ trigger: { status: 204, body: '' } }), incident({ control: { status: 200, body: '{"a":1}' } }), incident({ trigger: { status: 200, body: `"${'x'.repeat(20000)}"` } }), incident({ shape: 'dedupe' })]) {
    assert.ok(checkIncident(bad).problems.length, JSON.stringify(bad)?.slice(0, 90));
  }
  for (const body of ['{"access_token":"abcdefgh12345"}', '{"r":"{\\"api_key\\": \\"abcdefgh12345\\"}"}', '{"h":"Bearer abcdefgh12345"}']) assert.match(checkIncident(incident({ trigger: { status: 200, body } })).problems.join(), /key or a password/);
  assert.ok(!('url' in checkIncident(incident({ trigger: { status: 200, body: '{}', url: 'https://evil.example' } })).incident.trigger));
});

test('Exa pages become tests, reading links or nothing', async () => {
  const workflows = read(http());
  const good = { relevant: true, title: 'Bad text', shape: 'http-response', status: 200, body: '{"t":"é","n":7615917337495251231}' };
  const results = [
    { url: 'https://a.example/1', summary: JSON.stringify(good) }, { url: 'https://a.example/1', summary: JSON.stringify(good) },
    { url: 'https://a.example/2', summary: JSON.stringify({ relevant: true, title: 'Other', shape: 'none' }) },
    { url: 'https://a.example/3', summary: JSON.stringify({ ...good, relevant: false }) },
    { url: 'https://a.example/4', summary: 'not json' }, { url: 'http://a.example/5', summary: JSON.stringify(good) },
    { url: 'https://a.example/6', summary: JSON.stringify({ ...good, body: '{}' }) },
  ];
  const found = await discover(workflows, { key: 'k', fetcher: async () => Response.json({ results, costDollars: { total: 0.017 } }) });
  assert.deepEqual([found.incidents.length, found.reading.length, found.rejected.length], [1, 2, 2]);
  assert.equal(found.cost.toFixed(3), '0.051');
  assert.deepEqual(found.incidents[0].control, { status: 200, body: '{"t":"a","n":761591733}' });
  assert.equal(found.incidents[0].origin, 'exa');
  await assert.rejects(discover(workflows, { key: 'k', fetcher: async () => new Response('', { status: 401 }) }), /key was not accepted/);
  assert.equal(queries(workflows).length, 3);
  const dup = read({ name: 'D', type: 'n8n-nodes-base.removeDuplicates', typeVersion: 2, parameters: {} });
  const page = { url: 'https://a.example/7', summary: JSON.stringify({ relevant: true, title: 'D', shape: 'dedupe', values: ['a', '<missing>', 'a'] }) };
  assert.deepEqual((await discover(dup, { key: 'k', fetcher: async () => Response.json({ results: [page] }) })).incidents[0].trigger.values, ['a', null, 'a']);
});

test('the stand-in API counts requests and forgets them', async () => {
  const mock = await startMock();
  const twice = mock.serve('b', { status: 200, body: '' }, { status: 503, body: '' });
  assert.deepEqual([(await fetch(twice)).status, (await fetch(twice)).status], [503, 200]);
  const url = mock.serve('a', { status: 201, body: '' });
  assert.equal((await fetch(url)).status, 201);
  await fetch(url);
  assert.equal(mock.count('a'), 2);
  mock.reset();
  assert.equal(mock.count('a'), 0);
  await mock.stop();
});

test('reports escape text and never say safe', () => {
  const [node] = read(http({ name: '<img src=x>' }))[0].nodes;
  const data = { title: '<b>', engine: 'n8n 1', results: [{ workflow: 'W', node, incident: incident(), status: 'silent', detail: '<script>' }], untested: [], reading: [{ title: '<i>', url: 'javascript:1' }] };
  const html = toHtml(data);
  assert.ok(!/<script>|<img|<i>|href="javascript/.test(html));
  assert.match(toText(data), /does not mean that the workflow is safe/);
  assert.equal(summary(data).hits, 1);
});

const mod = (id, module, extra = {}) => ({ id, module, version: 3, parameters: {}, mapper: {}, ...extra });
const call = (handleErrors, extra = {}) => mod(2, 'http:ActionSendData', { parameters: { handleErrors }, ...extra });
const make = (...flow) => readWorkflows(file({ name: 'M', flow, metadata: {} }));
const makeResult = (...flow) => checkMake(plan(make(...flow), loadLibrary()).pairs).map((r) => [r.status, r.detail]);

test('reads Make blueprints, also inside routes and API answers', () => {
  const flow = [mod(1, 'gateway:CustomWebHook'), mod(3, 'builtin:BasicRouter', { mapper: null, routes: [{ flow: [call(false)] }, {}] })];
  const names = (w) => w[0].nodes.map((n) => n.type);
  const want = ['gateway:CustomWebHook', 'builtin:BasicRouter', 'http:ActionSendData'];
  assert.deepEqual(names(make(...flow)), want);
  assert.deepEqual(names(readWorkflows(file({ blueprint: { flow } }))), want);
  assert.deepEqual(names(readWorkflows(file({ response: { blueprint: { flow } } }))), want);
  assert.throws(() => readWorkflows(file({ flow: [{ a: 1 }] })));
});

test('Make: an error status is hidden only when the setting is off and nothing reads the answer', () => {
  const next = mod(4, 'slack:CreateMessage');
  assert.deepEqual(makeResult(call(true), next), [['clear', undefined]]);
  assert.match(makeResult(call(false), next)[0].join(' '), /^silent .*goes on to the next step/);
  assert.match(makeResult(call(false))[0].join(' '), /^silent .*last step/);
  assert.match(makeResult(call(false, { onerror: [{ id: 9, module: 'builtin:Break' }] }), next)[0].join(' '), /^silent .*Retry \(Break\)\) does not run/);
  assert.equal(makeResult(call(undefined), next)[0][0], 'inconclusive');
  assert.equal(makeResult(mod(2, 'http:MakeRequest', { mapper: { stopOnHttpError: true } }))[0][0], 'clear');
  assert.equal(makeResult(mod(2, 'http:MakeRequest', { mapper: { stopOnHttpError: false } }))[0][0], 'silent');
});

test('Make: a later step that looks at the answer makes the result unsure', () => {
  const filter = (a) => ({ name: 'ok', conditions: [[{ a, b: '1', o: 'exist' }]] });
  assert.equal(makeResult(call(false), mod(4, 'slack:CreateMessage', { filter: filter('{{2.data.id}}') }))[0][0], 'inconclusive');
  assert.equal(makeResult(call(false), mod(4, 'slack:CreateMessage', { filter: filter('{{12.data.id}}') }))[0][0], 'silent');
  assert.equal(makeResult(call(false), mod(4, 'util:SetVariable2', { mapper: { value: '{{if(2.statusCode = 200; 1; 2)}}' } }))[0][0], 'inconclusive');
  assert.equal(makeResult(mod(3, 'builtin:BasicRouter', { routes: [{ flow: [call(false)] }, { flow: [mod(5, 'slack:CreateMessage', { filter: filter('{{2.statusCode}}') })] }] }))[0][0], 'silent', 'another route cannot protect this one');
});

test('Make: only known public app names reach Exa, and only Make shapes are offered', async () => {
  const S = 'secret-1234';
  const workflows = make(call(false, { mapper: { url: `https://${S}.example`, data: S }, metadata: { designer: { name: S } } }), mod(7, `app#${S}:Do`), mod(8, `${S}:Do`), mod(9, 'slack:CreateMessage'));
  const sent = [];
  const { incidents } = await discover(workflows, { key: 'k', fetcher: async (_u, r) => { sent.push(r.body); return Response.json({ results: [{ url: 'https://example.com/m', summary: JSON.stringify({ relevant: true, title: 'Hidden 404', shape: 'make-http-error', status: 404, body: 'not json' }) }] }); } });
  assert.equal(sent.length, 2);
  assert.ok(!sent.join().includes(S) && !sent.join().includes('n8n') && !sent.join().includes('http-retry'));
  assert.equal(incidents.length, 1);
  const results = checkMake(plan(workflows, [...loadLibrary(), ...incidents]).pairs);
  const text = toText({ title: 'T', engine: 'Make', results, untested: [], reading: [] });
  assert.equal(text.match(/WRONG, NO ERROR/g).length, 1);
  assert.match(text, /93594\n\s+https:\/\/example\.com\/m/);
});
