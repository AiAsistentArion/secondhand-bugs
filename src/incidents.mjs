// Loads incidents and refuses anything that is not plain test data.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './shapes.mjs';

const LIMIT = 10_000;
const FAILS = ['http-error-route', 'http-retry-batch', 'make-http-error'];
// Pages sometimes show a real key. It must not end up in a report or in the library.
const SECRET = /(token|secret|passw|api_?-?key|authorization|cookie)\w*\\*"\s*:\s*\\*"[^"\\]{8,}|\b(bearer\s+|eyJ[\w-]+\.eyJ|sk-|ghp_|xox[bp]-)[\w.-]{8,}/i;
const text = (v, max = 500) => typeof v === 'string' && v.length > 0 && v.length <= max;

export function checkIncident(raw) {
  const problems = [];
  const need = (condition, message) => condition || problems.push(message);
  need(raw && typeof raw === 'object', 'not an object');
  if (problems.length) return { problems };
  need(text(raw.id, 100) && /^[\w.-]+$/.test(raw.id), 'id must be short and use letters, digits, dot, dash or underscore');
  need(text(raw.title), 'title is missing');
  need(text(raw.source, 1000) && /^https:\/\//.test(raw.source), 'source must be an https link');
  need(Object.hasOwn(SHAPES, raw.shape), `shape must be one of: ${Object.keys(SHAPES).join(', ')}`);
  for (const side of ['trigger', 'control']) {
    const given = raw[side];
    need(given && typeof given === 'object', `${side} is missing`);
    if (!given || typeof given !== 'object') continue;
    if (raw.shape === 'dedupe') {
      need(Array.isArray(given.values) && given.values.length >= 2 && given.values.length <= 100 && JSON.stringify(given.values).length <= LIMIT, `${side}.values must list 2 to 100 values`);
    } else {
      need(Number.isInteger(given.status) && given.status >= 200 && given.status <= 599 && ![204, 304].includes(given.status), `${side}.status must be 200 to 599`);
      need(typeof given.body === 'string' && given.body.length <= LIMIT, `${side}.body must be text`);
      if (given.body) {
        try { JSON.parse(given.body); } catch { problems.push(`${side}.body must be valid JSON or empty`); }
      }
      if (!FAILS.includes(raw.shape)) need(given.status < 300, `${side}.status must be 2xx for ${raw.shape}`);
    }
  }
  if (SECRET.test(`${raw.trigger?.body}\n${raw.control?.body}`)) problems.push('the data seems to contain a key or a password');
  if (!problems.length && JSON.stringify(raw.trigger) === JSON.stringify(raw.control)) problems.push('trigger and control are the same');
  if (!problems.length && FAILS.includes(raw.shape) && !(raw.trigger.status >= 400 && raw.control.status < 300)) problems.push('trigger must fail and control must succeed');
  if (problems.length) return { problems };
  const side = (s) => (raw.shape === 'dedupe' ? { values: s.values } : { status: s.status, body: s.body });
  return { problems, incident: { id: raw.id, title: raw.title, source: raw.source, shape: raw.shape, reported: text(raw.reported, 40) ? raw.reported : undefined, origin: raw.origin === 'exa' ? 'exa' : 'library', trigger: side(raw.trigger), control: side(raw.control) } };
}

export function loadLibrary(folder = fileURLToPath(new URL('../incidents', import.meta.url))) {
  return readdirSync(folder).filter((f) => f.endsWith('.json')).sort().map((file) => {
    const { problems, incident } = checkIncident(JSON.parse(readFileSync(`${folder}/${file}`, 'utf8')));
    if (problems.length) throw new Error(`incidents/${file}: ${problems.join('; ')}`);
    return incident;
  });
}
