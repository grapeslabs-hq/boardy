// Dependency-free API smoke test. Starts Boardy on a temporary data directory and port,
// exercises sessions, board revisions, conflicts, the extension card endpoint, explicit
// board deletion, body limits and the static path guard, then shuts the server down.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 4300 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boardy-test-'));
// A stand-in sendmail that appends each message to a file, so tests can read emailed links.
const mailbox = path.join(dataDir, 'mailbox.txt');
const fakeSendmail = path.join(dataDir, 'fake-sendmail.sh');
fs.writeFileSync(fakeSendmail, `#!/bin/sh\ncat >> "${mailbox}"\n`, { mode: 0o755 });
const readMailbox = () => { try { return fs.readFileSync(mailbox, 'utf8'); } catch { return ''; } };
const server = spawn(process.execPath, [path.join(root, 'server/index.js')], { env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, BOARDY_SENDMAIL_PATH: fakeSendmail, PUBLIC_URL: '', ALLOW_REGISTRATION: '', NODE_ENV: '', BOARDY_ENABLE_DEMO: '' }, stdio: 'ignore' });
let cookie = '';
let failures = 0;

async function call(route, method = 'GET', body) {
  const res = await fetch(base + route, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${!ok && detail ? ` — ${detail}` : ''}`);
}

try {
  for (let i = 0; i < 50; i += 1) { try { if ((await fetch(base + '/api/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  check('health', (await call('/api/health')).status === 200);
  {
    const script = await fetch(base + '/app.js');
    check('static files are revalidated on each load', script.status === 200 && script.headers.get('cache-control') === 'no-cache' && script.headers.get('etag'));
    check('unchanged static file returns 304', (await fetch(base + '/app.js', { headers: { 'if-none-match': script.headers.get('etag') } })).status === 304);
    const page = await fetch(base + '/some-board');
    check('app page is revalidated too', page.status === 200 && page.headers.get('cache-control') === 'no-cache');
  }
  const reg = await call('/api/register', 'POST', { name: 'Test User', email: 'test@example.com', password: 'password123' });
  check('register', reg.status === 201);
  const boards = reg.json.data.boards;
  const board = boards[0];
  board.title = 'Edited by A';
  let put = await call('/api/data', 'PUT', { boards, theme: 'dark', wallpaper: 'aurora' });
  check('first save bumps rev to 1', put.json.revs[board.id] === 1 && put.json.conflicts.length === 0, JSON.stringify(put.json));
  board.rev = 1;
  put = await call('/api/data', 'PUT', { boards, theme: 'dark', wallpaper: 'aurora' });
  check('unchanged save keeps rev', put.json.revs[board.id] === 1 && put.json.conflicts.length === 0);
  const clip = await call('/api/cards', 'POST', { boardId: board.id, listId: board.lists[0].id, title: 'From extension', url: 'https://example.com' });
  check('extension card added', clip.status === 201);
  check('extension card has a creation time', (await call('/api/session')).json.data.boards[0].lists[0].cards.find(card => card.id === clip.json.card.id)?.createdAt?.length > 0);
  check('seeded cards have creation times', reg.json.data.boards[0].lists.every(list => list.cards.every(card => card.createdAt)));
  check('revisions reflect extension card', (await call('/api/revisions')).json.revs[board.id] === 2);
  {
    const rich = await call('/api/cards', 'POST', { boardId: board.id, listId: board.lists[0].id, title: 'Rich clip', url: 'https://example.com/a', note: 'Quoted text\r\nline two', labels: ['research', 'New label', 'research'], due: '2027-01-15T17:00:00.000Z' });
    const richCard = (await call('/api/session')).json.data.boards[0].lists[0].cards.find(card => card.id === rich.json.card.id);
    check('extension note goes in the description', rich.status === 201 && richCard.description === 'https://example.com/a\n\nQuoted text\nline two', JSON.stringify(richCard?.description));
    check('extension labels reuse board label names and colors', richCard.labels.length === 2 && richCard.labels[0].name === 'Research' && richCard.labels[0].color === 'violet' && richCard.labels[1].color === 'teal' && richCard.labels[1].name === 'New label', JSON.stringify(richCard.labels));
    check('extension due date', richCard.due === '2027-01-15T17:00:00.000Z' && !richCard.dueHasTime);
    const bad = await call('/api/cards', 'POST', { boardId: board.id, listId: board.lists[0].id, title: 'Bad due', url: 'https://example.com/b', due: 'not a date' });
    check('invalid extension due date is ignored', bad.status === 201 && (await call('/api/session')).json.data.boards[0].lists[0].cards.find(card => card.id === bad.json.card.id).due === '');
  }
  board.description = 'stale edit';
  put = await call('/api/data', 'PUT', { boards, theme: 'dark', wallpaper: 'aurora' });
  check('stale save reports conflict', put.json.conflicts.includes(board.id));
  let session = await call('/api/session');
  const stored = session.json.data.boards.find(item => item.id === board.id);
  check('extension card survived stale save', stored.lists[0].cards.some(card => card.title === 'From extension'));
  {
    const copy = JSON.parse(JSON.stringify(stored));
    const moving = copy.lists[0].cards.find(card => card.title === 'From extension');
    copy.lists[0].cards = copy.lists[0].cards.filter(card => card !== moving);
    copy.lists[1].cards.push({ ...moving, title: 'Clipped page', comments: [{ id: 'comment_api', text: 'Looks good', author: 'Test User' }] });
    const activityPut = await call('/api/data', 'PUT', { boards: [copy], theme: 'dark', wallpaper: 'aurora' });
    check('activity save accepted', activityPut.json.conflicts.length === 0);
    const activity = (await call(`/api/boards/${board.id}/activity`)).json.activity;
    const types = activity.map(entry => entry.type);
    check('activity records extension card, move, rename and comment', ['card-created', 'card-moved', 'card-renamed', 'comment-added'].every(type => types.includes(type)), types.join());
    check('activity names the actor', activity.every(entry => entry.actorName === 'Test User' && entry.at));
    check('extension card marked', activity.some(entry => entry.type === 'card-created' && entry.via === 'extension'));
    const cardOnly = (await call(`/api/boards/${board.id}/activity?card=${moving.id}`)).json.activity;
    check('card history filter', cardOnly.length >= 4 && cardOnly.every(entry => entry.cardId === moving.id));
    check('activity of an unknown board is not found', (await call('/api/boards/board_nope/activity')).status === 404);
    session = await call('/api/session');
    Object.assign(stored, session.json.data.boards.find(item => item.id === board.id));
  }
  put = await call('/api/data', 'PUT', { boards: [stored, { id: 'board_new1', title: 'New', lists: [] }], theme: 'dark', wallpaper: 'aurora' });
  check('new board saved at rev 1', put.json.revs.board_new1 === 1);
  put = await call('/api/data', 'PUT', { boards: [stored], theme: 'dark', wallpaper: 'aurora' });
  session = await call('/api/session');
  check('omitted board is kept and flagged', session.json.data.boards.some(item => item.id === 'board_new1') && put.json.conflicts.includes('board_new1'));
  put = await call('/api/data', 'PUT', { boards: [stored], deletedBoardIds: ['board_new1'], theme: 'dark', wallpaper: 'aurora' });
  session = await call('/api/session');
  check('explicit deletion removes the board', !session.json.data.boards.some(item => item.id === 'board_new1') && put.json.conflicts.length === 0);
  {
    const shareBoard = (await call('/api/session')).json.data.boards[0];
    shareBoard.lists[0].cards.push({ id: 'card_archived', title: 'Hidden archived card', archived: true });
    await call('/api/data', 'PUT', { boards: [shareBoard], theme: 'dark', wallpaper: 'aurora' });
    const share = await call('/api/board-public-share', 'POST', { boardId: shareBoard.id, enabled: true });
    const pub = await call('/api/public-board/' + share.json.publicShare.token);
    check('public board hides archived cards', pub.status === 200 && !pub.json.board.lists.some(list => list.cards.some(card => card.id === 'card_archived')));
    const cardsOf = view => view.json.board.lists.flatMap(list => list.cards);
    check('public board shows comments and attachments by default', cardsOf(pub).some(card => card.comments.length) && cardsOf(pub).some(card => card.attachments.length));
    const hidden = await call('/api/board-public-share', 'POST', { boardId: shareBoard.id, enabled: true, hideComments: true, hideAttachments: true });
    check('public visibility options saved', hidden.json.publicShare.hideComments === true && hidden.json.publicShare.hideAttachments === true);
    let limited = await call('/api/public-board/' + share.json.publicShare.token);
    check('public board hides comments and attachments', cardsOf(limited).every(card => card.comments.length === 0 && card.attachments.length === 0));
    await call('/api/board-public-share', 'POST', { boardId: shareBoard.id, enabled: false });
    const again = await call('/api/board-public-share', 'POST', { boardId: shareBoard.id, enabled: true });
    check('visibility options survive turning the link off and on', again.json.publicShare.hideComments === true && again.json.publicShare.token === share.json.publicShare.token);
    await call('/api/board-public-share', 'POST', { boardId: shareBoard.id, enabled: true, hideComments: false });
    limited = await call('/api/public-board/' + share.json.publicShare.token);
    check('comments can be shown again', cardsOf(limited).some(card => card.comments.length) && cardsOf(limited).every(card => card.attachments.length === 0));
  }
  {
    // Account settings: a second session, profile and password changes, signing out other sessions.
    const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'password123' }) });
    const otherCookie = login.headers.get('set-cookie').split(';')[0];
    const asOther = route => fetch(base + route, { headers: { cookie: otherCookie } });
    check('account reports the other session', (await call('/api/account')).json.otherSessions === 1);
    check('email change needs the current password', (await call('/api/account', 'PATCH', { name: 'Test User', email: 'new@example.com' })).status === 403);
    const renamed = await call('/api/account', 'PATCH', { name: 'Renamed Person', email: 'new@example.com', currentPassword: 'password123' });
    check('profile update', renamed.status === 200 && renamed.json.user.email === 'new@example.com' && renamed.json.user.avatar === 'RP');
    check('wrong current password is rejected', (await call('/api/account/password', 'POST', { currentPassword: 'nope', newPassword: 'another-password' })).status === 403);
    check('password change', (await call('/api/account/password', 'POST', { currentPassword: 'password123', newPassword: 'another-password' })).status === 200);
    check('password change signs out other sessions', (await asOther('/api/revisions')).status === 401);
    check('current session survives password change', (await call('/api/revisions')).status === 200);
    const relogin = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'new@example.com', password: 'another-password' }) });
    check('new password works', relogin.status === 200);
    const third = relogin.headers.get('set-cookie').split(';')[0];
    check('sign out other sessions', (await call('/api/account/sign-out-others', 'POST', {})).json.removed === 1 && (await fetch(base + '/api/revisions', { headers: { cookie: third } })).status === 401);
  }
  {
    // Password reset by email.
    const before = readMailbox().length;
    const request = await call('/api/password-reset', 'POST', { email: 'new@example.com', appPath: '/boardy', appUrl: 'https://evil.example' });
    check('reset request is accepted', request.status === 200);
    check('unknown email gets the same answer', (await call('/api/password-reset', 'POST', { email: 'nobody@example.com' })).status === 200);
    for (let i = 0; i < 40 && !readMailbox().slice(before).includes('/reset-'); i += 1) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 200));
    const mail = readMailbox().slice(before);
    const link = (mail.match(/https?:\/\/\S+\/reset-([A-Za-z0-9_-]+)/) || []);
    check('reset email sent once with a same-origin link', link.length === 2 && link[0].startsWith(`http://127.0.0.1:${port}/boardy/reset-`) && !mail.includes('evil.example') && (mail.match(/Subject:/g) || []).length === 1, mail.slice(0, 300));
    const token = link[1];
    check('reset link is valid', (await call('/api/password-reset/' + token)).json?.email === 'new@example.com');
    check('short password rejected', (await call('/api/password-reset/' + token, 'POST', { password: 'short' })).status === 400);
    const otherCookie = cookie;
    const reset = await call('/api/password-reset/' + token, 'POST', { password: 'reset-password-1' });
    check('reset signs in', reset.status === 200 && reset.json.user.email === 'new@example.com');
    check('reset ends old sessions', (await fetch(base + '/api/revisions', { headers: { cookie: otherCookie } })).status === 401);
    check('reset link cannot be reused', (await call('/api/password-reset/' + token, 'POST', { password: 'reset-password-2' })).status === 404);
    check('login with reset password', (await call('/api/login', 'POST', { email: 'new@example.com', password: 'reset-password-1' })).status === 200);
  }
  check('oversized body returns 413', (await call('/api/data', 'PUT', JSON.stringify({ boards: [], pad: 'x'.repeat(8_100_000) }))).status === 413);
  check('invalid JSON returns 400', (await call('/api/data', 'PUT', '{not json')).status === 400);
  check('malformed path returns 400', (await fetch(base + '/%E0%A4%A')).status === 400);
  check('app.js is served', (await fetch(base + '/app.js')).status === 200);
} catch (error) {
  failures += 1;
  console.log('FAIL unexpected error —', error.message);
} finally {
  server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
// Closed sign-up and a disabled demo, on a second server.
{
  const port2 = port + 1000;
  const base2 = `http://127.0.0.1:${port2}`;
  const dataDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'boardy-test-'));
  const mailbox2 = path.join(dataDir2, 'mailbox.txt');
  const sendmail2 = path.join(dataDir2, 'fake-sendmail.sh');
  fs.writeFileSync(sendmail2, `#!/bin/sh\ncat >> "${mailbox2}"\n`, { mode: 0o755 });
  const closed = spawn(process.execPath, [path.join(root, 'server/index.js')], { env: { ...process.env, PORT: String(port2), DATA_DIR: dataDir2, BOARDY_SENDMAIL_PATH: sendmail2, ALLOW_REGISTRATION: '0', NODE_ENV: 'production', BOARDY_ENABLE_DEMO: '', PUBLIC_URL: '' }, stdio: 'ignore' });
  const post = (route, body, cookieValue = '') => fetch(base2 + route, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieValue }, body: JSON.stringify(body) });
  try {
    for (let i = 0; i < 50; i += 1) { try { if ((await fetch(base2 + '/api/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
    const before = (await (await fetch(base2 + '/api/session')).json()).features;
    check('with no accounts yet, the first one may sign up', before.registration === true && (await post('/api/register', { name: 'First Person', email: 'first@example.com', password: 'password123' })).status === 201);
    const features = (await (await fetch(base2 + '/api/session')).json()).features;
    check('session reports closed sign-up and no demo', features.registration === false && features.demo === false);
    check('demo is off by default in production', (await post('/api/demo', {})).status === 404);
    check('open registration is refused', (await post('/api/register', { name: 'Stranger', email: 'stranger@example.com', password: 'password123' })).status === 403);
  } finally { closed.kill(); }
  // Restart with an owner seeded on disk, then invite someone and let them register with the token.
  const ownerSalt = 'aa'.repeat(16);
  const { scryptSync } = await import('node:crypto');
  fs.writeFileSync(path.join(dataDir2, 'boardy.json'), JSON.stringify({ users: [{ id: 'user_owner', name: 'Owner Person', email: 'owner@example.com', avatar: 'OP', passwordSalt: ownerSalt, passwordHash: scryptSync('password123', ownerSalt, 64).toString('hex'), data: { boards: [{ id: 'board_closed', title: 'Closed', lists: [] }] } }], sessions: { expired_session_token: { userId: 'user_owner', expires: 1 }, live_session_token: { userId: 'user_owner', expires: Date.now() + 60_000 } }, passwordResets: [{ tokenHash: 'x', userId: 'user_owner', expiresAt: 1 }] }));
  const reopened = spawn(process.execPath, [path.join(root, 'server/index.js')], { env: { ...process.env, PORT: String(port2), DATA_DIR: dataDir2, BOARDY_SENDMAIL_PATH: sendmail2, ALLOW_REGISTRATION: 'false', PUBLIC_URL: '' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i += 1) { try { if ((await fetch(base2 + '/api/health')).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
    const storedOnStart = JSON.parse(fs.readFileSync(path.join(dataDir2, 'boardy.json'), 'utf8'));
    check('expired sessions and reset links are pruned at startup', !storedOnStart.sessions.expired_session_token && storedOnStart.sessions.live_session_token && storedOnStart.passwordResets.length === 0);
    const login = await post('/api/login', { email: 'owner@example.com', password: 'password123' });
    const ownerCookie = login.headers.get('set-cookie').split(';')[0];
    const firstInvite = await (await post('/api/board-invitations', { boardId: 'board_closed', email: 'guest@example.com', role: 'viewer', appUrl: 'https://evil.example', appPath: '/boardy' }, ownerCookie)).json();
    check('invitation link ignores a requested origin', firstInvite.invitationUrl.startsWith(base2 + '/boardy/invite-'), firstInvite.invitationUrl);
    const invite = await (await post(`/api/board-invitations/${firstInvite.invitation.id}/resend`, { email: false }, ownerCookie)).json();
    const token = invite.invitationUrl.split('/invite-')[1];
    check('new invitation link replaces the old one', token && token !== firstInvite.invitationUrl.split('/invite-')[1] && invite.invitation.resentAt && invite.emailDelivered === false);
    check('old invitation link stops working', (await fetch(base2 + '/api/invitations/' + firstInvite.invitationUrl.split('/invite-')[1])).status === 404);
    check('invitation token cannot register another email', (await post('/api/register', { name: 'Someone Else', email: 'else@example.com', password: 'password123', inviteToken: token })).status === 403);
    const guestRegistration = await post('/api/register', { name: 'Guest Person', email: 'guest@example.com', password: 'password123', inviteToken: token });
    check('invited email can register while sign-up is closed', guestRegistration.status === 201);
    const guestCookie = guestRegistration.headers.get('set-cookie').split(';')[0];
    check('invitation accepted', (await post('/api/invitations/' + token, {}, guestCookie)).status === 200);
    check('accepted invitations cannot be resent', (await post(`/api/board-invitations/${firstInvite.invitation.id}/resend`, {}, ownerCookie)).status === 409);
    check('member can leave a shared board', (await post('/api/board-membership/leave', { boardId: 'board_closed' }, guestCookie)).status === 200);
    const guestSession = await (await fetch(base2 + '/api/session', { headers: { cookie: guestCookie } })).json();
    check('left board is gone for the member', !guestSession.data.boards.some(board => board.id === 'board_closed'));
    const exported = await fetch(base2 + '/api/account/export', { headers: { cookie: ownerCookie } });
    const exportBody = await exported.json();
    check('account export', exported.headers.get('content-disposition')?.includes('attachment') && exportBody.account.email === 'owner@example.com' && exportBody.workspace.boards[0].id === 'board_closed' && !JSON.stringify(exportBody).includes('passwordHash'));
    check('rejoin for deletion test', (await post('/api/invitations/' + (await (await post('/api/board-invitations', { boardId: 'board_closed', email: 'guest@example.com', role: 'viewer' }, ownerCookie)).json()).invitationUrl.split('/invite-')[1], {}, guestCookie)).status === 200);
    check('delete needs the password', (await post('/api/account/delete', { password: 'wrong' }, ownerCookie)).status === 403);
    check('delete account', (await post('/api/account/delete', { password: 'password123' }, ownerCookie)).status === 200);
    check('deleted session is gone', (await fetch(base2 + '/api/revisions', { headers: { cookie: ownerCookie } })).status === 401);
    const afterDelete = await (await fetch(base2 + '/api/session', { headers: { cookie: guestCookie } })).json();
    check('members lose access to deleted owner boards', !afterDelete.data.boards.some(board => board.id === 'board_closed'));
    check('deleted email can no longer sign in', (await post('/api/login', { email: 'owner@example.com', password: 'password123' })).status === 401);
    check('leaving twice is refused', (await post('/api/board-membership/leave', { boardId: 'board_closed' }, guestCookie)).status === 404);
  } finally { reopened.kill(); fs.rmSync(dataDir2, { recursive: true, force: true }); }
}
process.exit(failures ? 1 : 0);
