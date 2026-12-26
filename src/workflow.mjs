// Reads an n8n or Make export and keeps only what a test needs. Everything here stays on this computer.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { findBlueprint, readBlueprint } from './make.mjs';

export const shortType = (type) => String(type).split('.').pop();
const LAYOUT = new Set(['stickyNote', 'noOp', 'manualTrigger']);

export function readWorkflows(path) {
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Cannot read ${path} as an n8n or Make export: ${error.message}`);
  }
  const blueprint = findBlueprint(data);
  if (blueprint) return [readBlueprint(blueprint, basename(path))];
  const list = Array.isArray(data) ? data : Array.isArray(data?.workflows) ? data.workflows : [data];
  if (!list.length || list.some((w) => !Array.isArray(w?.nodes))) {
    throw new Error(`${path} is not an n8n or Make export: it has no "nodes" or "flow" list.`);
  }
  return list.map((w, i) => ({
    name: w.name || `workflow ${i + 1}`,
    nodes: w.nodes
      .filter((n) => n && typeof n.type === 'string' && !n.disabled && !LAYOUT.has(shortType(n.type)))
      .map((n) => ({
        name: String(n.name ?? shortType(n.type)),
        type: n.type,
        short: shortType(n.type),
        version: Number(n.typeVersion ?? 1),
        parameters: n.parameters ?? {},
        retryOnFail: n.retryOnFail === true,
        maxTries: Number(n.maxTries) || undefined,
        onError: n.onError ?? (n.continueOnFail ? 'continueRegularOutput' : 'stopWorkflow'),
      })),
  }));
}

// True when a setting holds an n8n expression. Those depend on other nodes, so a test cannot reuse them.
export const hasExpression = (value) =>
  typeof value === 'string'
    ? value.startsWith('=') || value.includes('{{')
    : value !== null && typeof value === 'object' && Object.values(value).some(hasExpression);
