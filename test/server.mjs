// Tests for how Boardy runs on a server: uploaded files and their limits, accounts and sign-in, the password reset
// command, request checks, startup and shutdown.
// Each part starts its own server on a temporary data directory.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Nothing from the surrounding shell may configure the servers under test.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(BOARDY_|ALLOW_REGISTRATION$|PUBLIC_URL$|DATA_DIR$|TRUST_PROXY$|MAX_ACCOUNTS$|STORAGE_LIMIT_MB$|NODE_ENV$|HOST$|PORT$)/.test(name)));
const temporary = [];
const running = new Set();
let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${!ok && detail ? ` — ${detail}` : ''}`);
}
const tempDir = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boardy-server-')); temporary.push(dir); return dir; };
// A port the system has just handed out, so two servers (or a fake service) never collide on a random pick.
const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

async function startServer(env = {}, dataDir = tempDir()) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(root, 'server/index.js')], { env: { ...cleanEnv, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, BOARDY_SENDMAIL_PATH: path.join(dataDir, 'no-sendmail'), ...(typeof env === 'function' ? env(base) : env) } });
  const server = { base, child, dataDir, log: '' };
  child.stdout.on('data', chunk => { server.log += chunk; });
  child.stderr.on('data', chunk => { server.log += chunk; });
  server.exited = new Promise(resolve => child.on('exit', (code, signal) => { running.delete(child); resolve({ code, signal }); }));
  running.add(child);
  let healthy = false;
  for (let i = 0; i < 150 && child.exitCode === null && !healthy; i += 1) {
    try { healthy = (await fetch(base + '/api/health')).ok; } catch {}
    if (!healthy) await new Promise(resolve => setTimeout(resolve, 100));
  }
  // A server that exited is returned (some checks expect it to refuse to start); one still running that never answered
  // is a broken test run, reported here with its log rather than later as a bare "fetch failed".
  if (!healthy && child.exitCode === null) {
    child.kill('SIGKILL');
    throw new Error(`server on ${base} did not answer /api/health within 15 s. Its log:\n${server.log}`);
  }
  return server;
}
async function stop(server) { server.child.kill('SIGTERM'); return server.exited; }

// A browser-like client: keeps cookies and never follows redirects by itself.
function client(server, defaults = {}) {
  const jar = new Map();
  const call = async (route, { method = 'GET', body, headers = {} } = {}) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(route.startsWith('http') ? route : server.base + route, {
      method,
      redirect: 'manual',
      headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...defaults, ...headers },
      body: body === undefined ? undefined : raw || typeof body === 'string' ? body : JSON.stringify(body)
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const [key, value] = pair.split('=');
      if (value) jar.set(key, value); else jar.delete(key);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    let json = null;
    try { json = JSON.parse(bytes.toString()); } catch {}
    return { status: res.status, headers: res.headers, cookies: res.headers.getSetCookie(), json, bytes };
  };
  call.jar = jar;
  return call;
}
const register = (call, name, email) => call('/api/register', { method: 'POST', body: { name, email, password: 'password123' } });
const upload = (call, bytes, type = 'application/pdf', query = '') => call('/api/files' + query, { method: 'POST', body: bytes, headers: { 'x-file-type': type } });
const save = (call, boards, extra = {}) => call('/api/data', { method: 'PUT', body: { boards, theme: 'dark', wallpaper: 'aurora', ...extra } });
const ownBoards = async call => (await call('/api/session')).json.data.boards;
const attach = (board, name, ref, type = 'application/pdf') => { board.lists[0].cards[0].attachments = [...(board.lists[0].cards[0].attachments || []), { name, type, data: ref }]; };
const attachmentsOf = board => board.lists[0].cards[0].attachments;
const storedFiles = server => { try { return fs.readdirSync(path.join(server.dataDir, 'files')); } catch { return []; } };
const MB = 1024 * 1024;

async function filesAndRequests() {
  const server = await startServer({ STORAGE_LIMIT_MB: '3' });
  const owner = client(server);
  const stranger = client(server);
  await register(owner, 'Owner', 'owner@example.com');
  await register(stranger, 'Stranger', 'stranger@example.com');

  const exact = await upload(owner, Buffer.alloc(MB, 1));
  check('an attachment of exactly 1 MB is accepted', exact.status === 201 && /^file:f_[a-f0-9]{32}$/.test(exact.json.ref), JSON.stringify(exact.json));
  const over = await upload(owner, Buffer.alloc(MB + 1, 1));
  check('an attachment over 1 MB is refused', over.status === 413 && over.json.error.includes('1 MB'), JSON.stringify(over.json));
  check('uploads need a session', (await upload(client(server), Buffer.from('x'))).status === 401);
  check('an image upload must be an image', (await upload(owner, Buffer.from('x'), 'text/html', '?kind=image')).status === 400);

  const boards = await ownBoards(owner);
  const page = await upload(owner, Buffer.from('<script>alert(1)</script>'), 'text/html');
  attach(boards[0], 'big.pdf', exact.json.ref);
  attach(boards[0], 'page.html', page.json.ref, 'text/html');
  check('a board keeps its uploaded files', (await save(owner, boards)).status === 200 && attachmentsOf((await ownBoards(owner))[0]).at(-2).data === exact.json.ref);
  const fileRoute = ref => '/api/files/' + ref.slice(5);
  const got = await owner(fileRoute(exact.json.ref));
  check('the owner downloads the same bytes', got.status === 200 && got.bytes.equals(Buffer.alloc(MB, 1)));
  const html = await owner(fileRoute(page.json.ref));
  check('an uploaded page is only ever downloaded', html.headers.get('content-type') === 'application/octet-stream' && html.headers.get('content-disposition') === 'attachment' && html.headers.get('content-security-policy').includes('sandbox'));
  check('another account cannot read the file', (await stranger(fileRoute(exact.json.ref))).status === 404);
  check('a signed-out visitor cannot read the file', (await client(server)(fileRoute(exact.json.ref))).status === 401);
  const theirs = await ownBoards(stranger);
  attach(theirs[0], 'borrowed.pdf', exact.json.ref);
  await save(stranger, theirs);
  check('naming someone else’s file on a board gives no access', attachmentsOf((await ownBoards(stranger))[0]).at(-1).data === '' && (await stranger(fileRoute(exact.json.ref))).status === 404);

  const image = await upload(owner, Buffer.alloc(MB + MB / 2, 2), 'image/png', '?kind=image');
  const asAttachment = await ownBoards(owner);
  attach(asAttachment[0], 'sneaky.png', image.json.ref, 'image/png');
  await save(owner, asAttachment);
  check('a large image upload cannot become an attachment', image.status === 201 && attachmentsOf((await ownBoards(owner))[0]).at(-1).data === '');
  const full = await upload(owner, Buffer.alloc(MB, 3));
  check('uploads stop at the account’s storage limit', full.status === 413 && full.json.error.includes('3 MB'), JSON.stringify(full.json));
  check('storage use is reported', (await owner('/api/account')).json.storage.limit === 3 * MB);
  const inline = await ownBoards(owner);
  attach(inline[0], 'inline.pdf', 'data:application/pdf;base64,' + 'A'.repeat(8000));
  check('large inline data is refused', (await save(owner, inline)).status === 400);
  const wordy = await ownBoards(owner);
  wordy[0].lists[0].cards[0].description = 'x'.repeat(2_100_000);
  check('board text has a ceiling', (await save(owner, wordy)).status === 413 && (await ownBoards(owner))[0].lists[0].cards[0].description.length < 1000);

  const share = await owner('/api/board-public-share', { method: 'POST', body: { boardId: boards[0].id, enabled: true } });
  const publicRoute = `/api/public-board/${share.json.publicShare.token}/files/${exact.json.ref.slice(5)}`;
  const visitor = client(server);
  check('a public board serves its attachments', (await visitor(publicRoute)).status === 200);
  check('a public link serves nothing outside the board', (await visitor(publicRoute.replace(exact.json.ref.slice(5), image.json.ref.slice(5)))).status === 404);
  await owner('/api/board-public-share', { method: 'POST', body: { boardId: boards[0].id, enabled: true, hideAttachments: true } });
  check('hidden attachments are not served publicly', (await visitor(publicRoute)).status === 404);

  const exported = (await owner('/api/account/export')).json;
  check('the account export contains the files', JSON.stringify(exported.workspace).includes('data:application/pdf;base64,') && !JSON.stringify(exported.workspace).includes('"file:f_'));

  const write = headers => owner('/api/data', { method: 'PUT', body: { boards: [] }, headers });
  check('a form post from another site is refused', (await write({ 'content-type': 'text/plain' })).status === 403);
  check('a write from a sibling domain is refused', (await write({ origin: 'https://other.example.com' })).status === 403);
  check('a write from Boardy’s own origin is accepted', (await write({ origin: server.base })).status === 200);
  check('the extension’s origin is accepted', (await write({ origin: 'chrome-extension://abcdefgh' })).status === 200);
  const app = await client(server)('/');
  check('pages carry a content security policy', app.headers.get('content-security-policy')?.includes("script-src 'self'"));
  check('landing assets are served', (await client(server)('/landing/board.webp')).headers.get('content-type') === 'image/webp');

  const deleted = await owner('/api/account/delete', { method: 'POST', body: { password: 'password123' } });
  check('deleting an account removes its files', deleted.status === 200 && storedFiles(server).length === 0, storedFiles(server).join());
  check('SIGTERM stops the server cleanly', (await stop(server)).code === 0);
}

async function sharedBoardFiles() {
  const server = await startServer();
  const owner = client(server);
  const editor = client(server);
  await register(owner, 'Owner', 'owner@example.com');
  await register(editor, 'Editor', 'editor@example.com');
  const board = (await ownBoards(owner))[0];
  const invited = await owner('/api/board-invitations', { method: 'POST', body: { boardId: board.id, email: 'editor@example.com', role: 'editor', appPath: '' } });
  await editor('/api/invitations/' + invited.json.invitationUrl.split('invite-')[1], { method: 'POST', body: {} });
  const shared = async call => (await ownBoards(call)).find(item => item.id === board.id);

  const added = await upload(editor, Buffer.from('from the editor'), 'application/pdf', `?board=${board.id}`);
  let copy = await shared(editor);
  attach(copy, 'notes.pdf', added.json.ref);
  await save(editor, [copy]);
  check('an editor’s attachment reaches the owner', attachmentsOf(await shared(owner)).at(-1)?.data === added.json.ref && (await owner('/api/files/' + added.json.ref.slice(5))).status === 200);
  check('and counts against the owner’s storage', (await owner('/api/account')).json.storage.used > 0 && (await editor('/api/account')).json.storage.used === 0);

  // The owner removes it, then undoes.
  copy = await shared(owner);
  const kept = attachmentsOf(copy);
  copy.lists[0].cards[0].attachments = [];
  await save(owner, [copy]);
  copy = await shared(owner);
  copy.lists[0].cards[0].attachments = kept;
  await save(owner, [copy]);
  check('Undo brings back a file someone else uploaded', attachmentsOf(await shared(owner)).at(-1)?.data === added.json.ref && attachmentsOf(await shared(editor)).at(-1)?.data === added.json.ref);

  // The same bytes as a wallpaper must not stand in for a new attachment.
  const bytes = Buffer.from('same bytes, two uses');
  const wallpaper = await upload(owner, bytes, 'image/png', '?kind=image');
  copy = await shared(owner);
  copy.background = wallpaper.json.ref;
  await save(owner, [copy]);
  const asAttachment = await upload(editor, bytes, 'image/png', `?board=${board.id}`);
  copy = await shared(editor);
  attach(copy, 'picture.png', asAttachment.json.ref, 'image/png');
  await save(editor, [copy]);
  check('an attachment with the same bytes as a background is kept', attachmentsOf(await shared(owner)).at(-1)?.data === asAttachment.json.ref, asAttachment.json.ref);
  await stop(server);
}

async function startupSafety() {
  const broken = tempDir();
  fs.writeFileSync(path.join(broken, 'boardy.json'), '{"users": [');
  const refused = await startServer({}, broken);
  const { code } = await refused.exited;
  check('an unreadable data file stops the start', code !== 0 && refused.log.includes('will not start'), refused.log.slice(0, 200));
  check('and is left as it was', fs.readFileSync(path.join(broken, 'boardy.json'), 'utf8') === '{"users": [');

  // Data from an older version, with a file inline.
  const old = tempDir();
  const pdf = crypto.randomBytes(6000);
  const salt = crypto.randomBytes(16).toString('hex');
  const store = { sessions: {}, users: [{ id: 'user_old', name: 'Old User', email: 'old@example.com', passwordSalt: salt, passwordHash: crypto.scryptSync('password123', salt, 64).toString('hex'), data: { boards: [{ id: 'board_old', title: 'Old', lists: [{ id: 'l', title: 'L', cards: [{ id: 'c', title: 'C', attachments: [{ name: 'a.pdf', type: 'application/pdf', data: 'data:application/pdf;base64,' + pdf.toString('base64') }] }] }] }] } }] };
  fs.writeFileSync(path.join(old, 'boardy.json'), JSON.stringify(store));
  const server = await startServer({}, old);
  const call = client(server);
  await call('/api/login', { method: 'POST', body: { email: 'old@example.com', password: 'password123' } });
  const ref = (await ownBoards(call))[0].lists[0].cards[0].attachments[0].data;
  check('inline files move to the files directory', ref.startsWith('file:f_') && (await call('/api/files/' + ref.slice(5))).bytes.equals(pdf), ref.slice(0, 40));
  check('after a copy of the original is kept', fs.readFileSync(path.join(old, 'boardy.json.before-files'), 'utf8') === JSON.stringify(store));
  await stop(server);

  const capped = await startServer({ MAX_ACCOUNTS: '1' });
  await register(client(capped), 'One', 'one@example.com');
  check('no account is created past the limit', (await register(client(capped), 'Two', 'two@example.com')).status === 403);
  await stop(capped);

}

// Boardy's own accounts: sign-in, HTTPS cookies, the demo switch, the password reset command, and no outgoing calls.
async function accounts() {
  const server = await startServer({ NODE_ENV: 'production' });
  const visitor = client(server);
  const { features } = (await visitor('/api/session')).json;
  check('sign-up is open by default, without a demo in production', features.registration === true && features.demo === false && features.mail === false, JSON.stringify(features));
  check('the session reports nothing but these settings', Object.keys(features).sort().join() === 'demo,mail,registration,storageBytes', Object.keys(features).join());
  check('the demo workspace is off in production', (await visitor('/api/demo', { method: 'POST', body: {} })).status === 404);
  const ada = client(server);
  check('an account can be created', (await register(ada, 'Ada Lovelace', 'ada@example.com')).status === 201);
  check('an email address is used once', (await register(client(server), 'Other', 'ADA@example.com')).status === 409);
  const login = (call, password) => call('/api/login', { method: 'POST', body: { email: 'ada@example.com', password } });
  check('a wrong password is refused', (await login(client(server), 'wrong-password')).status === 401);
  const second = client(server);
  check('the right one signs in', (await login(second, 'password123')).status === 200 && (await second('/api/session')).json.user?.email === 'ada@example.com');
  check('signing out ends the session', (await second('/api/logout', { method: 'POST', body: {} })).json.ok === true && (await second('/api/session')).json.user === null);

  const secure = client(server, { 'x-forwarded-proto': 'https' });
  const created = await register(secure, 'Grace Hopper', 'grace@example.com');
  check('over HTTPS (from a trusted proxy) the session cookie is __Host- and Secure', created.cookies.some(line => line.startsWith('__Host-boardy_session=') && line.includes('Secure') && line.includes('HttpOnly')), created.cookies.join());
  await stop(server);
  const untrusted = await startServer({ NODE_ENV: 'production', TRUST_PROXY: 'never' });
  const plain = await register(client(untrusted, { 'x-forwarded-proto': 'https' }), 'Plain', 'plain@example.com');
  check('X-Forwarded-Proto is ignored from an untrusted peer', plain.cookies.some(line => line.startsWith('boardy_session=') && !line.includes('Secure')), plain.cookies.join());
  await stop(untrusted);

  const demo = await startServer({ NODE_ENV: '', BOARDY_ENABLE_DEMO: '1' });
  check('the demo workspace can be switched on', (await client(demo)('/api/demo', { method: 'POST', body: {} })).status === 200);
  await stop(demo);

  // The reset command, with the server stopped.
  const reset = (...args) => new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(root, 'server/reset-password.js'), ...args], { env: { ...cleanEnv, DATA_DIR: server.dataDir } });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('exit', code => resolve({ code, out }));
  });
  check('the reset command refuses an unknown email', (await reset('nobody@example.com')).code === 1);
  const result = await reset('Ada@Example.com');
  const password = result.out.match(/New password for ada@example\.com: (\S+)/)?.[1];
  check('the reset command prints a new password', result.code === 0 && password?.length >= 12, result.out);
  const restarted = await startServer({ NODE_ENV: 'production' }, server.dataDir);
  check('the old password no longer works', (await login(client(restarted), 'password123')).status === 401);
  check('the new one does', (await login(client(restarted), password)).status === 200);
  check('earlier sessions were signed out', (await ada(restarted.base + '/api/session')).json?.user === null);
  await stop(restarted);

  // Boardy calls no outside service: the server code has no way to open an outgoing connection. (Email, when set up,
  // goes to a local sendmail program.)
  const serverCode = fs.readdirSync(path.join(root, 'server')).map(name => fs.readFileSync(path.join(root, 'server', name), 'utf8')).join('\n');
  const outgoing = [/\bfetch\(/, /\bhttps?\.(request|get)\(/, /from 'node:(https|net|tls|dgram|http2)'/, /\bWebSocket\b/, /\bXMLHttpRequest\b/].filter(pattern => pattern.test(serverCode));
  check('the server makes no outgoing requests', outgoing.length === 0, outgoing.join());
}

try {
  await filesAndRequests();
  await sharedBoardFiles();
  await startupSafety();
  await accounts();
} catch (error) {
  failures += 1;
  console.log('FAIL unexpected error —', error.stack);
} finally {
  for (const child of running) child.kill('SIGKILL');
  for (const dir of temporary) fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `${failures} server check(s) failed` : 'Server checks passed');
process.exit(failures ? 1 : 0);
