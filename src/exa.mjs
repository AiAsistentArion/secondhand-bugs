// Finds public reports with Exa. Only the names of built-in nodes leave this computer.
import { createHash } from 'node:crypto';
import { SHAPES } from './shapes.mjs';
import { checkIncident } from './incidents.mjs';

const LABELS = { httpRequest: 'HTTP Request', removeDuplicates: 'Remove Duplicates', googleSheets: 'Google Sheets', scheduleTrigger: 'Schedule Trigger', gmailTrigger: 'Gmail Trigger', formTrigger: 'Form Trigger', splitInBatches: 'Loop Over Items',
  // Make apps can carry a company's own name, so only the apps in this list are ever searched.
  'make:http': 'HTTP', 'make:google-sheets': 'Google Sheets', 'make:google-email': 'Gmail', 'make:google-drive': 'Google Drive', 'make:slack': 'Slack', 'make:airtable': 'Airtable', 'make:datastore': 'Data store', 'make:gateway': 'Webhooks', 'make:telegram': 'Telegram Bot', 'make:openai-gpt-3': 'OpenAI', 'make:email': 'Email', 'make:notion': 'Notion', 'make:shopify': 'Shopify' };
const isMake = (short) => short.startsWith('make:');
export const label = (short) => LABELS[short] ?? short.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

const step = (short) => (isMake(short) ? `Make ${label(short)} module` : `n8n ${label(short)} node`);

export const schemaFor = (short) => {
  const tool = isMake(short) ? 'Make' : 'n8n';
  const shapes = Object.entries(SHAPES).filter(([, s]) => (s.tool === 'make') === isMake(short));
  return {
    type: 'object',
    properties: {
      relevant: { type: 'boolean', description: `True only if the page describes a real failure of this ${tool} step or of the service behind it` },
      title: { type: 'string', description: 'What goes wrong, in at most 12 plain words' },
      shape: { type: 'string', enum: [...shapes.map(([k]) => k), 'none'], description: shapes.map(([k, s]) => `${k}: ${s.about}`).join(' ') + ' none: anything else.' },
      status: { type: 'integer', description: 'HTTP status that the API returned' },
      body: { type: 'string', description: `The JSON that the API really sent, before ${tool} changed it. If the page shows the right value and the wrong value, use the right one: for example the readable text, or the number with all its digits. Only valid JSON, no comments. Keep only the fields that go wrong. Leave empty if the page shows no data.` },
      values: { type: 'array', items: { type: 'string' }, description: 'Only for dedupe: the values going into Remove Duplicates. Write <missing> for a value that is not there.' },
    },
    required: ['relevant', 'title', 'shape'],
  };
};

// Exa only proposes the data that failed. The ordinary case is always made here, by a fixed rule.
function toIncident(found, page, title) {
  const shape = SHAPES[found.shape];
  // Exa does not accept null in a schema, so a missing value travels as a word.
  const trigger = found.shape === 'dedupe'
    ? { values: found.values?.map((v) => (v === '<missing>' ? null : v)) }
    : { status: found.status ?? 200, body: found.body && found.body.trim() !== '{}' ? found.body : undefined };
  if (['http-error-route', 'http-retry-batch'].includes(found.shape)) trigger.body ??= '{}';
  if (found.shape === 'make-http-error') trigger.body = '{}'; // only the status matters
  const control = trigger.body || trigger.values ? shape.ordinary(trigger) : undefined;
  return checkIncident({ id: `exa-${createHash('sha256').update(page.url).digest('hex').slice(0, 10)}`, title, source: page.url, reported: page.publishedDate, origin: 'exa', shape: found.shape, trigger, control });
}

export function queries(workflows, limit = 6) {
  const seen = new Map();
  for (const w of workflows) for (const n of w.nodes) {
    // Community nodes can carry a company's own name, so only built-in nodes are ever searched.
    if (isMake(n.short) ? !Object.hasOwn(LABELS, n.short) : !/^(n8n-nodes-base|@n8n\/n8n-nodes-langchain)\.\w+$/.test(n.type)) continue;
    seen.set(n.short, { short: n.short, uses: (seen.get(n.short)?.uses ?? 0) + 1 });
  }
  const nodes = [...seen.values()].sort((a, b) => b.uses - a.uses);
  const exact = nodes.flatMap(({ short }) => [...new Set(Object.values(SHAPES).filter((s) => s.node === short).map((s) => s.search))].map((query) => ({ short, query })));
  const general = nodes.filter((n) => !exact.some((e) => e.short === n.short)).map(({ short }) => ({ short, query: `${isMake(short) ? `Make.com ${label(short)} module: scenario` : `n8n ${label(short)} node: workflow`} shows success but data is wrong, duplicated or missing. Bug report or incident` }));
  return [...exact, ...general].slice(0, limit);
}

export async function discover(workflows, { key, limit = 6, since = new Date(Date.now() - 730 * 864e5), fetcher = fetch, endpoint = 'https://api.exa.ai/search' } = {}) {
  const incidents = []; const reading = []; const rejected = []; let cost = 0; const pages = new Set();
  for (const { short, query } of queries(workflows, limit)) {
    const response = await fetcher(endpoint, {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({ query, type: 'auto', numResults: 10, startPublishedDate: since.toISOString(), contents: { summary: { query: `Turn the reported failure of the ${step(short)} into test data. Copy the reported data exactly. Do not invent a failure or data.`, schema: schemaFor(short) } } }),
    });
    if (!response.ok) {
      const why = { 401: 'the key was not accepted', 402: 'the account is out of credits', 429: 'too many requests, try again later' }[response.status] ?? `status ${response.status}`;
      throw new Error(`Exa search failed: ${why}`);
    }
    const data = await response.json();
    cost += Number(data.costDollars?.total) || 0;
    for (const page of data.results ?? []) {
      if (typeof page.url !== 'string' || !page.url.startsWith('https://') || pages.has(page.url)) continue;
      pages.add(page.url);
      let found;
      try { found = JSON.parse(page.summary); } catch { rejected.push({ url: page.url, why: 'no structured answer' }); continue; }
      if (!found?.relevant) continue;
      const title = String(found.title || page.title || page.url).slice(0, 200);
      if (!Object.hasOwn(SHAPES, found.shape) || SHAPES[found.shape].node !== short) { reading.push({ title, url: page.url, node: short }); continue; }
      const { problems, incident } = toIncident(found, page, title);
      if (incident) incidents.push(incident);
      else { rejected.push({ url: page.url, why: problems.join('; ') }); reading.push({ title, url: page.url, node: short }); }
    }
  }
  return { incidents, reading, rejected, cost };
}
