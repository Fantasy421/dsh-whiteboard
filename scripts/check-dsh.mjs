// Optional integration check using the running DSH distribution, not a registry copy.
// Run after building, with the runtime and installation anchor supplied by DSH.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dsh = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'));
const { evaluatePluginCompatibility } = dsh('@deepseek-ai/dsh-app-boot');
const { Context } = dsh('@deepseek-ai/cordis');
const { ConnectionAuthentication, HostConnectionService } = dsh('@deepseek-ai/dsh-client-connection');
const { installConnection } = dsh('@deepseek-ai/dsh-client-connection/client');
const pkg = createRequire(import.meta.url)('../package.json');
assert.equal(evaluatePluginCompatibility(pkg), undefined, 'DSH refused this build');

// Supply only the external Host peer that the profile loader normally resolves.
const toolsUrl = pathToFileURL(dsh.resolve('@deepseek-ai/dsh-tools')).href;
const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === '@deepseek-ai/dsh-tools' ? toolsUrl : specifier, context);
} });
const plugin = await import('../lib/index.js').finally(() => hooks.deregister());
const host = new Context(), client = new Context(), tools = new Map();
const prefix = join(tmpdir(), 'dsh-whiteboard-integration-');
const directory = await mkdtemp(prefix);
try {
  new ConnectionAuthentication(host);
  const connection = new HostConnectionService(host, []);
  const handler = connection.createSharedFetchHandler('/api');
  const send = (url, init) => handler.fetch(new Request(new URL(url, 'http://localhost/'), init), connection.browserPeer);
  installConnection(client, { transport: { fetch: send } });
  host.provide('tools', { register(tool) { tools.set(tool.name, tool); return () => { tools.delete(tool.name); }; } });
  await plugin.apply(host, { directory });

  const sessionId = 'whiteboard-smoke';
  const run = (name, args) => tools.get(`whiteboard_${name}`).execute(args, { agent: { id: sessionId } });
  const rpc = (method, payload) => client.connection.rpc.call('/api', 'dsh-whiteboard', { method, payload: { sessionId, ...payload } });
  assert.deepEqual(await rpc('list'), { ok: true, value: await run('list', {}) });
  const { activeBoardId: boardId } = await run('manage', { action: 'create', name: 'Test', baseRevision: 0 });
  const { revision } = await run('read', { boardId });
  const operations = [
    { op: 'add', type: 'rectangle', id: 'demo', x: 10, y: 10, width: 80, height: 60 },
    { op: 'add', type: 'rectangle', id: 'blocker', x: 200, y: 10, width: 80, height: 60 },
    { op: 'add', type: 'rectangle', id: 'end', x: 400, y: 10, width: 80, height: 60 },
    ...['first', 'second'].map(id => ({ op: 'add', type: 'arrow', id, startId: 'demo', endId: 'end' })),
  ];
  await run('patch', { boardId, baseRevision: revision, operations });
  const { value: board } = await rpc('get', { boardId });
  assert.equal(board.elements[0].id, 'demo');
  const lines = board.elements.filter(e => e.type === 'arrow');
  assert.equal(lines.length, 2);
  assert.ok(lines.every(e => e.points.length > 2 && Math.abs(e.points[1][1]) > 30));
  assert.notDeepEqual(lines[0].points, lines[1].points);
  // Excalidraw rerolls the seed when changing stroke roughness.
  const node = board.elements[0];
  node.roughness = 0; node.seed++; node.version++;
  const scene = { elements: board.elements, files: board.files, selectedIds: ['demo'] };
  assert.equal((await rpc('save', { boardId, baseRevision: board.revision, scene })).ok, true);
  assert.deepEqual((await run('read', { boardId })).selectedIds, ['demo']);
  assert.equal((await rpc('save', { boardId, baseRevision: board.revision, scene })).error.code, 'whiteboard/conflict');

  const [font] = JSON.parse(await readFile(new URL('../lib/assets-manifest.json', import.meta.url), 'utf8'));
  const url = new URL(`/api/dsh-whiteboard-assets/${font}`, 'http://localhost/');
  assert.equal(handler.requestBodyMode({ url, method: 'GET' }), 'buffered');
  const response = await send(url);
  assert.equal(response.headers.get('content-type'), 'font/woff2');
  assert.equal(Buffer.from(await response.arrayBuffer()).toString('ascii', 0, 4), 'wOF2');
  assert.equal((await handler.fetch(new Request(url), { principal: { kind: 'guest' } })).status, 403);
  console.log(`DSH ${dsh('./package.json').version}: ${pkg.name}@${pkg.version} tools, routing, native save, RPC, conflicts and fonts passed`);
} finally {
  await client.fiber.dispose();
  await host.fiber.dispose();
  assert.ok(directory.startsWith(prefix));
  await rm(directory, { recursive: true });
}
