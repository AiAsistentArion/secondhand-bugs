// A "shape" is one kind of failure we know how to reproduce safely.
// Incidents only supply data for a shape. They can never supply code, addresses or settings.
import { hasExpression } from './workflow.mjs';
import { answerIn } from './make.mjs';

const isHttp = (n) => n.type === 'n8n-nodes-base.httpRequest' && n.version >= 3;
const responseOptions = (n) => n.parameters.options?.response?.response ?? {};
const readsJson = (n) => ['autodetect', 'json'].includes(responseOptions(n).responseFormat ?? 'autodetect');

// Only these options reach the test. A proxy or pagination setting could send traffic elsewhere or never end.
const SAFE_HTTP_OPTIONS = ['response', 'redirect', 'timeout', 'lowercaseHeaders'];

export function httpParameters(node, url) {
  const options = {};
  for (const key of SAFE_HTTP_OPTIONS) {
    const value = node.parameters.options?.[key];
    if (value !== undefined && !hasExpression(value)) options[key] = value;
  }
  const method = node.parameters.method;
  return { method: method && !hasExpression(method) ? method : 'GET', url, options };
}

// Large whole numbers lose digits in JavaScript, so compare them as text.
const exact = (text) =>
  JSON.parse(text, (_key, value, context) =>
    typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source ?? '') ? context.source : value);
const normal = (value) =>
  JSON.stringify(value, (_key, v) =>
    typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) ? String(BigInt(v))
      : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
        : v);

const items = (run, output = 0) => run.outputs[output] ?? [];
const errorOf = (run) => {
  if (run.error) return run.error;
  const first = items(run)[0];
  const keys = first ? Object.keys(first) : [];
  if (run.status === 'success' && keys.length === 1 && keys[0] === 'error') {
    const e = first.error;
    return typeof e === 'string' ? e : e?.message ?? 'unknown error';
  }
  return null;
};
const ok = () => ({ result: 'pass' });
const silent = (detail) => ({ result: 'silent', detail });
const loud = (detail) => ({ result: 'loud', detail });
const show = (value) => String(typeof value === 'string' ? value : JSON.stringify(value)).slice(0, 160);

// The same data with plain letters and short numbers: if this fails too, the unusual data is not the cause.
export function plain(body) {
  const simple = body.replace(/[^\x00-\x7f]/g, 'a').replace(/\d{16,}/g, (n) => n.slice(0, 9));
  return simple === body ? '{"text":"ordinary"}' : simple;
}

// The batch test sends three items, and the second one fails the first time.
export const BATCH = 3;
export const FAILING = 1;

export const SHAPES = {
  'http-response': {
    node: 'httpRequest',
    about: 'The API answers correctly. The node must hand on the same data.',
    search: 'n8n HTTP Request node returns wrong data without an error: garbled characters, wrong encoding, lost digits, changed type, missing items',
    ordinary: (given) => ({ status: 200, body: plain(given.body) }),
    applies: (n) => isHttp(n) && readsJson(n),
    judge(run, given, node) {
      const error = errorOf(run);
      if (error) return loud(`stopped with: ${error}`);
      if (given.body === '') return ok();
      let got = items(run).map((i) => i);
      if (responseOptions(node).fullResponse) got = got.map((i) => i.body);
      const want = exact(given.body);
      const candidates = [got, got[0], got[0]?.data];
      if (candidates.some((c) => c !== undefined && normal(c) === normal(want))) return ok();
      return silent(`sent ${show(given.body)}, the workflow received ${show(got[0])}`);
    },
  },
  'http-retry': {
    node: 'httpRequest',
    about: 'The API accepts the request the first time. It must not be sent again.',
    search: 'n8n HTTP Request Retry On Fail repeats a request that already succeeded',
    ordinary: () => ({ status: 200, body: '{"ok":true}' }),
    applies: (n) => isHttp(n) && n.retryOnFail && !responseOptions(n).neverError,
    judge(run, _given, _node, requests) {
      if (requests === 1) return ok();
      return silent(`one step sent the same request ${requests} times`);
    },
  },
  'http-retry-batch': {
    node: 'httpRequest',
    about: 'Several items go in. One request fails and is retried. Items that already succeeded must not be sent again.',
    search: 'n8n HTTP Request Retry On Fail repeats a request that already succeeded',
    ordinary: () => ({ status: 200, body: '{"ok":true}' }),
    applies: (n) => isHttp(n) && n.retryOnFail && !responseOptions(n).neverError,
    judge(_run, given, _node, requests) {
      const again = requests.filter((n, i) => i !== FAILING && n > 1).length;
      if (requests.some((n) => n === 0)) return loud(`requests for each item: ${requests.join(', ')}`);
      if (!again) return ok();
      return silent(`item ${FAILING + 1} got status ${given.status} once, and ${again} items that had succeeded were sent again`);
    },
  },
  'http-error-route': {
    node: 'httpRequest',
    about: 'The API fails. The item must leave by the error output, not the success output.',
    search: 'n8n HTTP Request node sends a failed request to the success output instead of the error output',
    ordinary: () => ({ status: 200, body: '{"ok":true}' }),
    applies: (n) => isHttp(n) && n.onError === 'continueErrorOutput' && !responseOptions(n).neverError,
    judge(run, given) {
      const [good, bad] = [items(run, 0).length, items(run, 1).length];
      const failed = given.status >= 400;
      if (failed ? good === 0 && bad === 1 : good >= 1 && bad === 0) return ok();
      return silent(`status ${given.status}: ${good} item(s) on the success output, ${bad} on the error output`);
    },
  },
  dedupe: {
    node: 'removeDuplicates',
    about: 'Repeated values go in. Each value must come out once.',
    search: 'n8n Remove Duplicates node keeps duplicates or removes the wrong items',
    ordinary: () => ({ values: ['a', 'b', 'a'] }),
    applies: (n) =>
      n.type === 'n8n-nodes-base.removeDuplicates' &&
      (n.parameters.operation ?? 'removeDuplicateInputItems') === 'removeDuplicateInputItems' &&
      ['allFields', 'selectedFields'].includes(n.parameters.compare ?? 'allFields') &&
      !hasExpression(n.parameters.fieldsToCompare ?? '') &&
      (n.parameters.compare !== 'selectedFields' || dedupeFields(n).length > 0),
    judge(run, given, node) {
      const error = errorOf(run);
      if (error) return loud(`stopped with: ${error}`);
      const field = dedupeFields(node)[0];
      const got = items(run).map((i) => normal(field.split('.').reduce((o, k) => o?.[k], i)) ?? 'null');
      const want = new Set(given.values.map((v) => normal(v)));
      if (got.length === want.size && got.every((v) => want.has(v)) && new Set(got).size === got.length) return ok();
      return silent(`${given.values.length} items in, ${want.size} different, ${got.length} came out`);
    },
  },
  'make-http-error': {
    tool: 'make',
    node: 'make:http',
    about: 'The service answers with an error status. Make must treat it as an error.',
    search: 'Make.com HTTP module returned an error status but the scenario continued as success, error handler not triggered',
    ordinary: () => ({ status: 200, body: '{"ok":true}' }),
    applies: (n) => n.short === 'make:http',
    judge: (_run, given, node) => answerIn(node, given.status),
  },
};

export function dedupeFields(node) {
  if ((node.parameters.compare ?? 'allFields') !== 'selectedFields') return ['value'];
  const fields = node.parameters.fieldsToCompare ?? '';
  const list = typeof fields === 'string' ? fields.split(',') : (fields.fields ?? []).map((f) => f.fieldName);
  return list.map((f) => String(f ?? '').trim()).filter(Boolean);
}

export function dedupeItems(node, values) {
  return values.map((value) => {
    const item = {};
    for (const field of dedupeFields(node)) {
      const path = field.split('.');
      let at = item;
      for (const key of path.slice(0, -1)) at = at[key] ??= {};
      at[path.at(-1)] = value;
    }
    return item;
  });
}
