// Turns results into plain text or a single HTML page. Neither ever says a workflow is safe.
const WORDS = {
  silent: ['WRONG, NO ERROR', 'n8n reports success, but the data is wrong.'],
  stops: ['STOPS', 'n8n stops with an error on data that should work.'],
  inconclusive: ['UNSURE', 'The ordinary case failed too, so this test proves nothing.'],
  clear: ['NOT REPRODUCED', 'This failure did not happen here.'],
};
export const LIMITS = 'This shows only what was tested. It does not mean that the workflow is safe.';

function group(results, status) {
  const groups = new Map();
  for (const r of results.filter((x) => x.status === status)) {
    if (!groups.has(r.incident.id)) groups.set(r.incident.id, { incident: r.incident, detail: r.detail, nodes: [] });
    groups.get(r.incident.id).nodes.push(r.node.name);
  }
  return [...groups.values()];
}
// A test made from a web page can miss the point of that page, so a pass is not proof that the report is wrong.
const caution = (g, status) => (status === 'clear' && g.incident.origin === 'exa' ? 'This test was made from a web page. The page may describe a different case.' : '');
const names = (list) => (list.length > 5 ? `${list.slice(0, 5).join(', ')} and ${list.length - 5} more` : list.join(', '));
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function summary({ results, untested }) {
  const hit = results.filter((r) => r.status === 'silent' || r.status === 'stops');
  const nodes = new Set(hit.map((r) => `${r.workflow}\n${r.node.name}`));
  return { hits: hit.length, line: `${count(nodes.size, 'step')} failed a test. ${count(results.length, 'test')} ran. ${count(untested.length, 'step')} not tested.` };
}

export function toText(data) {
  const lines = [`${data.title}`, `n8n ${data.n8n}`, '', summary(data).line, ''];
  for (const status of ['silent', 'stops', 'inconclusive', 'clear']) {
    for (const g of group(data.results, status)) {
      lines.push(`${WORDS[status][0]}: ${g.incident.title}`, `  Steps: ${names(g.nodes)}`);
      if (g.detail) lines.push(`  What happened: ${g.detail}`);
      if (caution(g, status)) lines.push(`  ${caution(g, status)}`);
      lines.push(`  Reported at: ${g.incident.source}`, '');
    }
  }
  if (data.untested.length) lines.push(`Not tested: ${names(data.untested.map((u) => u.node))}`, '');
  if (data.reading?.length) {
    lines.push('Found by Exa, not testable yet:');
    for (const r of data.reading) lines.push(`  ${r.title}`, `  ${r.url}`);
    lines.push('');
  }
  lines.push(LIMITS);
  return lines.join('\n');
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (url) => (/^https:\/\//.test(url) ? `<a href="${esc(url)}" rel="noreferrer">${esc(url)}</a>` : esc(url));

export function toHtml(data) {
  const section = (status) => group(data.results, status).map((g) => `<section class="${status}"><h2>${esc(g.incident.title)}</h2><p><b>${WORDS[status][0]}.</b> ${WORDS[status][1]}</p><p>Steps: ${esc(names(g.nodes))}</p>${g.detail ? `<p class="detail">${esc(g.detail)}</p>` : ''}${caution(g, status) ? `<p>${caution(g, status)}</p>` : ''}<p>Reported at: ${link(g.incident.source)}</p></section>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(data.title)}</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px}h1{font-size:26px;margin-bottom:4px}h2{font-size:18px;margin:0 0 6px}section{border-top:1px solid #8886;padding:18px 0}p{margin:4px 0;overflow-wrap:anywhere}.detail{font-family:ui-monospace,monospace;font-size:14px}.silent b{color:#c62828}.stops b{color:#b26a00}.clear b{color:#2e7d32}@media(prefers-color-scheme:dark){.silent b{color:#ff8a80}.stops b{color:#ffcc80}.clear b{color:#a5d6a7}}</style>
<h1>${esc(data.title)}</h1><p>n8n ${esc(data.n8n)}</p><p><strong>${esc(summary(data).line)}</strong></p>
${['silent', 'stops', 'inconclusive', 'clear'].map(section).join('')}
${data.untested.length ? `<section><h2>Not tested</h2><p>${esc(data.untested.map((u) => u.node).join(', '))}</p></section>` : ''}
${data.reading?.length ? `<section><h2>Found by Exa, not testable yet</h2>${data.reading.map((r) => `<p>${esc(r.title)}<br>${link(r.url)}</p>`).join('')}</section>` : ''}
<section><p>${LIMITS}</p></section></html>`;
}
