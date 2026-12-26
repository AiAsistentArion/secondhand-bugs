// Reads a Make blueprint and works out what Make does with a failed answer.
// Nothing runs in Make. The rules come from Make's own documentation:
//   https://apps.make.com/http-legacy  "Evaluate all states as errors"
//   https://apps.make.com/http         "Return error if HTTP request fails"
//   https://help.make.com/Overview-of-error-handling
export const RULES = 'Make: worked out from Make\'s documentation, not run in Make';

export const findBlueprint = (data) =>
  [data, data?.blueprint, data?.response?.blueprint].find((b) => Array.isArray(b?.flow) && b.flow.every((m) => typeof m?.module === 'string'));

// The error setting has one name in the old HTTP modules and another in the new one.
function errorSetting(module) {
  const value = module.parameters?.handleErrors ?? module.mapper?.stopOnHttpError ?? module.parameters?.stopOnHttpError;
  return typeof value === 'boolean' ? value : undefined;
}

function* walk(flow, after = []) {
  for (let i = 0; i < flow.length; i += 1) {
    const module = flow[i];
    if (typeof module?.module !== 'string') continue;
    const rest = [...flow.slice(i + 1), ...after];
    const routes = (module.routes ?? []).filter((r) => Array.isArray(r?.flow));
    yield { module, next: [...routes.flatMap((r) => r.flow), ...rest] };
    for (const route of routes) yield* walk(route.flow, rest);
  }
}

const nameOf = (m) => `${m.metadata?.designer?.name || m.module} [${m.id}]`;
// Every module after this one, including those inside routes and on error routes.
const inside = (modules) => modules.flatMap((m) => [m, ...inside(m?.onerror ?? []), ...inside((m?.routes ?? []).flatMap((r) => r?.flow ?? []))]);

export function readBlueprint(blueprint, fallback) {
  return {
    name: blueprint.name || fallback,
    tool: 'make',
    nodes: [...walk(blueprint.flow)].map(({ module, next }) => {
      const app = module.module.split(':')[0];
      const answer = new RegExp(`(?<![\\w.])${Number(module.id)}\\.`);
      const later = inside(next);
      return {
        name: nameOf(module),
        type: module.module,
        short: `make:${app}`,
        version: Number(module.version ?? 1),
        errors: errorSetting(module),
        handlers: (module.onerror ?? []).map((h) => String(h?.module ?? '')),
        next: next[0] ? nameOf(next[0]) : undefined,
        // Filters and formulas are not evaluated here, so a scenario that looks at the answer itself is never called wrong.
        checksAnswer: later.some((m) => (m?.filter && answer.test(JSON.stringify(m.filter))) || (/^builtin:.*(If|Switch)/i.test(m?.module ?? '') && answer.test(JSON.stringify(m))))
          || new RegExp(`(?<![\\w.])${Number(module.id)}\\.\`?statusCode`).test(JSON.stringify(later)),
      };
    }),
  };
}

const HANDLERS = { 'builtin:Break': 'Retry (Break)', 'builtin:Ignore': 'Skip (Ignore)', 'builtin:Resume': 'Resume', 'builtin:Commit': 'Commit', 'builtin:Rollback': 'Rollback' };

export function answerIn(node, status) {
  if (status < 400) return { result: 'pass' };
  if (node.errors === true) return { result: 'pass' };
  if (node.errors === undefined) return { result: 'unknown', detail: 'the file does not say whether an HTTP error counts as an error' };
  if (node.checksAnswer) return { result: 'unknown', detail: 'an HTTP error counts as success here, but a later step looks at the answer; check that it stops a failed one' };
  const handler = node.handlers.length ? `the error route on this step (${node.handlers.map((h) => HANDLERS[h] ?? h).join(', ')}) does not run, and ` : '';
  return { result: 'silent', detail: `an error status counts as success: ${handler}${node.next ? 'the failed answer goes on to the next step' : 'this last step is marked as done'}` };
}
