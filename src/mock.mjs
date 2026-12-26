// A stand-in API that listens on this computer only. It serves test data and counts requests.
import { createServer } from 'node:http';

export async function startMock() {
  const answers = new Map();
  const first = new Map();
  const counts = new Map();
  const server = createServer((request, response) => {
    const id = request.url.slice(1);
    const seen = counts.get(id) ?? 0;
    counts.set(id, seen + 1);
    request.resume();
    const answer = (seen === 0 && first.get(id)) || answers.get(id) || { status: 404, body: '{"error":"unknown test"}' };
    response.writeHead(answer.status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(answer.body) });
    response.end(request.method === 'HEAD' ? undefined : answer.body);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  return {
    serve(id, answer, firstAnswer) { answers.set(id, answer); if (firstAnswer) first.set(id, firstAnswer); return base + id; },
    count: (id) => counts.get(id) ?? 0,
    reset() { answers.clear(); first.clear(); counts.clear(); },
    stop: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
