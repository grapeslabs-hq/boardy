// Boardy server: the browser app, its JSON API and uploaded files. No npm dependencies.
// Configured with environment variables; .env.example lists them.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { lookup as dnsLookup } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { proxyTrust } from './net.js';
import { hashPassword, passwordMatches } from './passwords.js';
import { createFileStore, boardRefs, boardSlots, userRefs, fileIdOf, isInlineData, MAX_ATTACHMENT_BYTES, MAX_IMAGE_BYTES, MAX_INLINE_CHARS } from './files.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
const dataFile = path.join(dataDir, 'boardy.json');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '0.0.0.0';
const publicUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
const authAttempts = new Map();
const envFlag = (name, fallback) => { const value = String(process.env[name] ?? '').trim().toLowerCase(); return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback; };
// Open sign-up stays on by default. With it closed, only invited people can create an account, except the very
// first account, so that a new installation can be set up. The shared demo account is off in production.
const registrationSetting = envFlag('ALLOW_REGISTRATION', true);
const demoEnabled = envFlag('BOARDY_ENABLE_DEMO', process.env.NODE_ENV !== 'production');
const demoEmail = 'demo@boardy.local';
const maxAccounts = Math.max(1, Number(process.env.MAX_ACCOUNTS) || 100);
const storageQuotaBytes = Math.max(1, Number(process.env.STORAGE_LIMIT_MB) || 50) * 1024 * 1024;
// Board text is held in memory, so each account's boards have a ceiling. Files don't count here.
const maxBoardChars = 2_000_000;
const proxy = proxyTrust(process.env.TRUST_PROXY || 'loopback', { lookup: dnsLookup });
const sendmailPath = process.env.BOARDY_SENDMAIL_PATH || '/usr/sbin/sendmail';
const mailAvailable = () => { try { fs.accessSync(sendmailPath, fs.constants.X_OK); return true; } catch { return false; } };
const clientFeatures = () => ({ registration: registrationOpen(), demo: demoEnabled, mail: mailAvailable(), storageBytes: storageQuotaBytes });
const validThemes = new Set(['system', 'dark', 'light', 'violet', 'ember', 'forest', 'contrast', 'paper', 'mint']);

// Everything written under the data directory is private to the service user.
process.umask(0o077);
fs.mkdirSync(dataDir, { recursive: true });

const now = () => new Date().toISOString();
const id = (prefix = 'id') => `${prefix}_${crypto.randomBytes(7).toString('hex')}`;
const safeUser = (user) => ({ id: user.id, name: user.name, email: user.email, avatar: user.avatar });
const normalizeRole = role => role === 'editor' ? 'editor' : 'viewer';
const clone = value => JSON.parse(JSON.stringify(value));
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

function membershipsFor(user) {
  return Array.isArray(user.data?.memberships) ? user.data.memberships : [];
}

function findOwnedBoard(user, boardId) {
  return (user.data?.boards || []).find(board => board.id === boardId && !board.archived);
}

function findInvitation(store, token) {
  const hash = sha256(token || '');
  return (store.invitations || []).find(invitation => invitation.tokenHash === hash && invitation.status === 'pending' && (!invitation.expiresAt || invitation.expiresAt > Date.now())) || null;
}

function invitationView(store, invitation) {
  const owner = store.users.find(user => user.id === invitation.ownerId);
  const board = owner && findOwnedBoard(owner, invitation.boardId);
  if (!owner || !board) return null;
  return { id: invitation.id, email: invitation.email, role: normalizeRole(invitation.role), boardId: invitation.boardId, boardTitle: board.title, ownerName: owner.name, invitedAt: invitation.invitedAt, resentAt: invitation.resentAt || null, expiresAt: invitation.expiresAt, status: invitation.status };
}

function memberProfile(user, role) {
  return { id: user.id, name: user.name, initials: user.avatar || String(user.name || '').split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase(), color: '#17b897', role: role === 'owner' ? 'owner' : normalizeRole(role) };
}

function boardForClient(board, owner, role) {
  const copy = clone(board);
  copy.accessRole = role;
  copy.ownerId = owner.id;
  if (role !== 'owner') delete copy.publicShare;
  return copy;
}

function workspaceData(store, user) {
  const owned = (user.data?.boards || []).map(board => {
    const copy = boardForClient(board, user, 'owner');
    ensureBoardMember(copy, user, 'owner');
    return copy;
  });
  const shared = membershipsFor(user).flatMap(membership => {
    const owner = store.users.find(candidate => candidate.id === membership.ownerId);
    const board = owner && findOwnedBoard(owner, membership.boardId);
    if (!board) return [];
    const copy = boardForClient(board, owner, normalizeRole(membership.role));
    ensureBoardMember(copy, owner, 'owner');
    return [copy];
  });
  const { memberships, ...settings } = user.data || {};
  return { ...settings, boards: owned.concat(shared) };
}

function stripClientBoard(board) {
  const copy = clone(board);
  delete copy.accessRole;
  delete copy.ownerId;
  return copy;
}

function ensureBoardMember(board, user, role) {
  const members = Array.isArray(board.members) ? board.members.filter(member => member && member.id !== user.id && !(role === 'owner' && member.id === 'member_you')) : [];
  board.members = members.concat(memberProfile(user, role));
}

function publicOrigin(req) {
  if (publicUrl) return publicUrl;
  const protocol = isHttps(req) || process.env.NODE_ENV === 'production' ? 'https' : 'http';
  return `${protocol}://${req.headers.host || 'localhost:' + port}`;
}

// Sends a plain-text email through the configured sendmail-compatible program. `kind` only
// labels log lines; recipients are masked and message bodies (which hold tokens) are never logged.
function sendMail(kind, to, subject, lines) {
  const clean = value => String(value || '').replace(/[\r\n]+/g, ' ').trim();
  const maskEmail = value => {
    const email = clean(value);
    const at = email.indexOf('@');
    if (at < 1) return '[redacted email]';
    return `${email[0]}***${email.slice(at)}`;
  };
  try { fs.accessSync(sendmailPath, fs.constants.X_OK); } catch {
    console.warn(`Boardy ${kind} email not sent: ${sendmailPath} is missing or not executable. Configure a local sendmail service or BOARDY_SENDMAIL_PATH.`);
    return Promise.resolve(false);
  }
  const from = clean(process.env.BOARDY_MAIL_FROM || `Boardy <boardy@${reqHostName()}>`);
  const fromAddress = (from.match(/<([^<>@\s]+@[^<>@\s]+)>/) || from.match(/\b[^<>@\s]+@[^<>@\s]+\b/) || [])[1] || '';
  const sendmailArgs = ['-t', '-i'];
  if (fromAddress) sendmailArgs.push('-f', fromAddress);
  const message = [
    `From: ${from}`,
    `To: ${clean(to)}`,
    `Subject: ${clean(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    ...lines,
    ''
  ].join('\r\n');
  console.info(`Boardy ${kind} email: sending via ${sendmailPath} to ${maskEmail(to)}`);
  return new Promise(resolve => {
    const child = spawn(sendmailPath, sendmailArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
    let errorOutput = '';
    let settled = false;
    const timer = setTimeout(() => {
      console.warn(`Boardy ${kind} email timed out after 15 seconds via ${sendmailPath} to ${maskEmail(to)}`);
      child.kill();
      finish(false);
    }, 15_000);
    const finish = delivered => { if (!settled) { settled = true; clearTimeout(timer); resolve(delivered); } };
    child.stderr?.on('data', chunk => { errorOutput = (errorOutput + chunk.toString()).slice(-2_000); });
    child.on('error', error => {
      console.warn(`Boardy ${kind} email failed to start for ${maskEmail(to)}: ${error.message}`);
      finish(false);
    });
    child.on('close', (code, signal) => {
      if (code !== 0) {
        const detail = errorOutput.trim().replace(/[\r\n]+/g, ' ');
        console.warn(`Boardy ${kind} email was rejected by ${sendmailPath} for ${maskEmail(to)} (exit ${code ?? 'unknown'}${signal ? `, signal ${signal}` : ''})${detail ? `: ${detail}` : ''}`);
      } else {
        console.info(`Boardy ${kind} email accepted by ${sendmailPath} for ${maskEmail(to)}; check the mail service log for final delivery.`);
      }
      finish(code === 0);
    });
    child.stdin.on('error', error => {
      console.warn(`Boardy ${kind} email input failed for ${maskEmail(to)}: ${error.message}`);
      finish(false);
    });
    child.stdin.end(message);
  });
}

function sendInvitationEmail(to, ownerName, boardTitle, invitationUrl) {
  const clean = value => String(value || '').replace(/[\r\n]+/g, ' ').trim();
  return sendMail('invitation', to, `${clean(ownerName)} invited you to join ${clean(boardTitle)} on Boardy`, [
    `${clean(ownerName)} invited you to join the Boardy board "${clean(boardTitle)}".`,
    '',
    'Open this invitation to create an account or sign in:',
    invitationUrl,
    '',
    'You can view the board after accepting the invitation.'
  ]);
}

function sendPasswordResetEmail(to, resetUrl) {
  return sendMail('password reset', to, 'Reset your Boardy password', [
    'Someone asked to reset the password for your Boardy account.',
    '',
    'Open this link within one hour to choose a new password:',
    resetUrl,
    '',
    'If you did not ask for this, you can ignore this email. Your password stays the same.'
  ]);
}

// Builds the link in emails that carry a secret token (password resets, invitations). The origin is PUBLIC_URL, or
// else the request's own origin, never one taken from the request body, so a stranger cannot point the link elsewhere.
function trustedAppUrl(req, appPath = '') {
  if (publicUrl) return publicUrl;
  const cleanPath = typeof appPath === 'string' && /^\/[A-Za-z0-9._~\/-]*$/.test(appPath) && !appPath.startsWith('//') ? appPath.replace(/\/+$/, '') : '';
  return publicOrigin(req) + cleanPath;
}

const passwordResetTtl = 60 * 60 * 1000;
function findPasswordReset(store, token) {
  const hash = sha256(String(token || ''));
  return (store.passwordResets || []).find(reset => reset.tokenHash === hash && !reset.usedAt && reset.expiresAt > Date.now()) || null;
}

function reqHostName() {
  return process.env.BOARDY_MAIL_HOST || 'localhost';
}

function publicShareTokenExists(store, token) {
  return store.users.some(user => (user.data?.boards || []).some(board => board.publicShare?.token === token));
}

function publicBoardView(board) {
  const hideComments = Boolean(board.publicShare?.hideComments);
  const hideAttachments = Boolean(board.publicShare?.hideAttachments);
  return {
    id: board.id,
    title: String(board.title || '').slice(0, 160),
    description: String(board.description || '').slice(0, 2_000),
    color: String(board.color || '#17b897').slice(0, 20),
    background: fileIdOf(board.background) ? board.background : typeof board.background === 'string' && board.background.startsWith('data:image/') ? board.background.slice(0, 6_000_000) : '',
    lists: (Array.isArray(board.lists) ? board.lists : []).filter(list => list && typeof list === 'object').map(list => ({
      id: list.id,
      title: String(list.title || '').slice(0, 160),
      cards: (Array.isArray(list.cards) ? list.cards : []).filter(card => card && typeof card === 'object' && !card.archived).map(card => ({
        id: card.id,
        title: String(card.title || '').slice(0, 300),
        description: String(card.description || '').slice(0, 20_000),
        labels: Array.isArray(card.labels) ? card.labels.filter(label => label && typeof label === 'object').map(label => ({ name: String(label.name || '').slice(0, 80), color: String(label.color || '').slice(0, 20) })).slice(0, 30) : [],
        due: typeof card.due === 'string' ? card.due : '',
        dueHasTime: Boolean(card.dueHasTime),
        dueComplete: Boolean(card.dueComplete),
        checklist: Array.isArray(card.checklist) ? card.checklist.filter(item => item && typeof item === 'object').map(item => ({ text: String(item.text || '').slice(0, 300), done: Boolean(item.done) })).slice(0, 100) : [],
        attachments: !hideAttachments && Array.isArray(card.attachments) ? card.attachments.filter(attachment => attachment && typeof attachment === 'object').map(attachment => ({ name: String(attachment.name || 'Attachment').slice(0, 160), type: String(attachment.type || '').slice(0, 100), data: fileIdOf(attachment.data) ? attachment.data : typeof attachment.data === 'string' && (attachment.data.startsWith('data:image/') || attachment.data.startsWith('data:application/pdf')) ? attachment.data.slice(0, MAX_INLINE_CHARS) : '' })).slice(0, 30) : [],
        comments: !hideComments && Array.isArray(card.comments) ? card.comments.filter(comment => comment && typeof comment === 'object').map(comment => ({ author: String(comment.author || 'A Boardy user').slice(0, 100), text: String(comment.text || '').slice(0, 2_000), time: typeof comment.time === 'string' ? comment.time : '' })).slice(0, 100) : []
      }))
    }))
  };
}

function findPublicBoard(store, token) {
  if (!token || token.length < 20 || token.length > 100) return null;
  for (const user of store.users) {
    const board = (user.data?.boards || []).find(item => !item.archived && item.publicShare?.enabled && item.publicShare?.token === token);
    if (board) return board;
  }
  return null;
}

// A missing file means a new installation. Anything else that can't be read stops the server:
// starting empty would overwrite every account at the next save.
function readStore() {
  let raw;
  try { raw = fs.readFileSync(dataFile, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return { users: [], sessions: {} }; throw error; }
  let parsed;
  try { parsed = JSON.parse(raw); } catch {}
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.users)) throw new Error(`${dataFile} is not a readable Boardy data file. Boardy will not start, so that nothing is overwritten. Restore it from a backup.`);
  return parsed;
}
function writeStore(target = store) {
  const temp = `${dataFile}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(target));
  fs.renameSync(temp, dataFile);
}
// The store is read once and kept in memory. Handlers mutate it synchronously after their
// request body has been read, so overlapping requests no longer overwrite each other with
// stale snapshots taken before an await.
const store = readStore();
store.sessions = store.sessions && typeof store.sessions === 'object' ? store.sessions : {};
store.users = Array.isArray(store.users) ? store.users : [];
store.activity = store.activity && typeof store.activity === 'object' && !Array.isArray(store.activity) ? store.activity : {};
const files = createFileStore({ dataDir, store, quotaBytes: storageQuotaBytes });

// Board activity is recorded by the server from what each accepted save changed, so it can't
// be edited by clients. Each board keeps its most recent entries.
const activityLimit = 300;
const activityPerSave = 40;
function boardCardIndex(board) {
  const index = new Map();
  for (const list of board?.lists || []) for (const card of list.cards || []) index.set(card.id, { card, listId: list.id, listTitle: String(list.title || '') });
  return index;
}
function clip(value, length = 140) { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > length ? text.slice(0, length - 1) + '…' : text; }
function diffBoardActivity(before, after) {
  const events = [];
  const beforeLists = new Map((before.lists || []).map(list => [list.id, list]));
  const afterLists = new Map((after.lists || []).map(list => [list.id, list]));
  for (const [listId, list] of afterLists) {
    const old = beforeLists.get(listId);
    if (!old) events.push({ type: 'list-added', listTitle: clip(list.title) });
    else if (old.title !== list.title) events.push({ type: 'list-renamed', from: clip(old.title), to: clip(list.title) });
  }
  for (const [listId, list] of beforeLists) if (!afterLists.has(listId)) events.push({ type: 'list-deleted', listTitle: clip(list.title) });
  const beforeCards = boardCardIndex(before);
  const afterCards = boardCardIndex(after);
  for (const [cardId, entry] of afterCards) {
    const { card } = entry;
    const base = { cardId, cardTitle: clip(card.title), listTitle: clip(entry.listTitle) };
    const old = beforeCards.get(cardId);
    if (!old) { events.push({ type: 'card-created', ...base }); continue; }
    if (old.card.title !== card.title) events.push({ type: 'card-renamed', ...base, from: clip(old.card.title) });
    if (old.listId !== entry.listId) events.push({ type: 'card-moved', ...base, from: clip(old.listTitle) });
    if (Boolean(old.card.archived) !== Boolean(card.archived)) events.push({ type: card.archived ? 'card-archived' : 'card-restored', ...base });
    if (!old.card.dueComplete && card.dueComplete) events.push({ type: 'card-completed', ...base });
    const oldComments = new Set((old.card.comments || []).map(comment => comment.id || JSON.stringify(comment)));
    for (const comment of card.comments || []) if (!oldComments.has(comment.id || JSON.stringify(comment))) events.push({ type: 'comment-added', ...base, text: clip(comment.text) });
  }
  for (const [cardId, entry] of beforeCards) if (!afterCards.has(cardId)) events.push({ type: 'card-deleted', cardId, cardTitle: clip(entry.card.title), listTitle: clip(entry.listTitle) });
  return events;
}
function recordActivity(boardId, actor, events) {
  if (!events.length) return;
  const at = now();
  const kept = events.length > activityPerSave ? [...events.slice(0, activityPerSave - 1), { type: 'bulk-change', count: events.length - activityPerSave + 1 }] : events;
  const entries = kept.map(event => ({ id: id('activity'), at, actorId: actor.id, actorName: actor.name, ...event }));
  store.activity[boardId] = [...entries.reverse(), ...(store.activity[boardId] || [])].slice(0, activityLimit);
}
// Expired sessions and used or expired reset links have no further use; drop them so the store
// doesn't grow forever. Runs at startup and whenever a session is created.
function pruneExpired(target = store) {
  const nowMs = Date.now();
  let removed = 0;
  for (const [token, session] of Object.entries(target.sessions)) {
    if (!session || !(session.expires >= nowMs)) { delete target.sessions[token]; removed += 1; }
  }
  if (Array.isArray(target.passwordResets)) {
    const kept = target.passwordResets.filter(reset => !reset.usedAt && reset.expiresAt > nowMs);
    removed += target.passwordResets.length - kept.length;
    target.passwordResets = kept;
  }
  return removed;
}
{
  // Files that older versions kept inside boardy.json move out once, after a copy of the original.
  const moved = files.adoptInlineData(() => { try { fs.copyFileSync(dataFile, `${dataFile}.before-files`, fs.constants.COPYFILE_EXCL); } catch (error) { if (error.code !== 'EEXIST') throw error; } });
  if (moved) console.log(`Moved ${moved} files out of boardy.json (original kept as boardy.json.before-files).`);
  const pruned = pruneExpired();
  const swept = files.sweep();
  if (moved || pruned || swept) writeStore(store);
}
setInterval(() => { if (files.sweep()) writeStore(store); }, 60 * 60 * 1000).unref();

const boardRev = board => Number.isInteger(board?.rev) ? board.rev : 0;
function boardContent(board) {
  const { rev, ...content } = board;
  return JSON.stringify(content);
}
// Applies a client's copy of a board on top of the stored one. Public sharing and membership
// are server-owned, so they always come from the stored board. A client saving a board based
// on an older revision gets a conflict and the stored board is kept.
function mergeIncomingBoard(stored, incoming, conflicts) {
  const updated = stripClientBoard(incoming);
  delete updated.rev;
  if (stored.publicShare) updated.publicShare = stored.publicShare; else delete updated.publicShare;
  if (Array.isArray(stored.members)) updated.members = stored.members;
  if (JSON.stringify(updated) === boardContent(stored)) return stored;
  const incomingRev = Number.isInteger(incoming.rev) ? incoming.rev : 0;
  if (incomingRev < boardRev(stored)) { conflicts.push(stored.id); return stored; }
  return { ...updated, rev: boardRev(stored) + 1 };
}
function workspaceRevisions(user) {
  const revs = {};
  for (const board of user.data?.boards || []) revs[board.id] = boardRev(board);
  for (const membership of membershipsFor(user)) {
    const owner = store.users.find(candidate => candidate.id === membership.ownerId);
    const board = owner && findOwnedBoard(owner, membership.boardId);
    if (board) revs[board.id] = boardRev(board);
  }
  return revs;
}
function seedBoard(name = 'My workspace') {
  const board = seedBoardContent(name);
  for (const list of board.lists) for (const card of list.cards) card.createdAt = now();
  return board;
}
function seedBoardContent(name) {
  const due = new Date(Date.now() + 1000 * 60 * 60 * 24 * 4).toISOString();
  return {
    id: id('board'), title: name, description: 'A calm place to turn ideas into momentum.',
    color: '#17b897', background: 'aurora', starred: true,
    members: [{ id: 'member_you', name: 'You', initials: 'YO', color: '#ef8354' }],
    lists: [
      { id: id('list'), title: 'Inbox', cards: [
        { id: id('card'), title: 'Shape the next release', description: 'Capture the smallest useful version, then make it delightful.', labels: [{ name: 'Product', color: 'teal' }], due, checklist: [{ text: 'Define the happy path', done: true }, { text: 'Share a first pass', done: false }], attachments: [], members: ['member_you'], comments: [{ author: 'You', text: 'Let’s keep the scope sharp.', time: now() }] },
        { id: id('card'), title: 'Collect team feedback', description: '', labels: [{ name: 'Research', color: 'violet' }], checklist: [], attachments: [], members: [], comments: [] }
      ] },
      { id: id('list'), title: 'In progress', cards: [
        { id: id('card'), title: 'Design the board view', description: 'Give the workspace enough breathing room for focused work.', labels: [{ name: 'Design', color: 'blue' }], checklist: [{ text: 'Grid and spacing', done: true }, { text: 'Responsive behavior', done: true }, { text: 'Empty states', done: false }], attachments: [{ name: 'boardy-direction.png', type: 'image/png', data: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%22100%22%3E%3Crect width=%22160%22 height=%22100%22 rx=%2212%22 fill=%22%23131b2b%22/%3E%3Ccircle cx=%2250%22 cy=%2250%22 r=%2224%22 fill=%22%2317b897%22/%3E%3Cpath d=%22M90 32h42v8H90zm0 16h32v8H90zm0 16h22v8H90z%22 fill=%22white%22 opacity=%22.8%22/%3E%3C/svg%3E' }], members: ['member_you'], comments: [] }
      ] },
      { id: id('list'), title: 'Ready for review', cards: [
        { id: id('card'), title: 'Write the launch notes', description: '', labels: [{ name: 'Launch', color: 'amber' }], checklist: [], attachments: [], members: [], comments: [] }
      ] },
      { id: id('list'), title: 'Done', cards: [
        { id: id('card'), title: 'Choose a name', description: 'Boardy felt right from the start.', labels: [{ name: 'Shipped', color: 'green' }], checklist: [], attachments: [], members: [], comments: [] }
      ] }
    ]
  };
}

const validEmail = email => /^\S+@\S+\.\S+$/.test(email);
const initialsFor = name => String(name || '').split(/\s+/).filter(Boolean).map(part => part[0]).join('').slice(0, 2).toUpperCase();
function sessionTokenFor(req) { return parseCookies(req)[cookieName(req, 'boardy_session')] || ''; }
function sessionsOf(store, userId) { return Object.entries(store.sessions || {}).filter(([, session]) => session.userId === userId && session.expires >= Date.now()); }
// Keeps the copies of a user's profile stored on board member lists in step with their account.
function refreshMemberProfiles(store, user) {
  for (const owner of store.users) {
    for (const board of owner.data?.boards || []) {
      if (!Array.isArray(board.members)) continue;
      board.members = board.members.map(member => member && member.id === user.id ? { ...member, name: user.name, initials: user.avatar } : member);
    }
  }
}
function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map(part => {
    const [key, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    try { return [key, decodeURIComponent(value)]; } catch { return [key, value]; }
  }));
}
function currentUser(req, store) {
  const token = sessionTokenFor(req);
  const session = token && Object.hasOwn(store.sessions, token) && store.sessions[token];
  if (!session || session.expires < Date.now()) return null;
  return store.users.find(user => user.id === session.userId) || null;
}
function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders });
  res.end(payload);
}
const maxBodyBytes = 8_000_000;
function httpError(status, message) { return Object.assign(new Error(message), { status }); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(httpError(413, 'This workspace is too large to save. Remove some attachments or images and try again.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      try { const raw = Buffer.concat(chunks).toString('utf8'); resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(httpError(400, 'The request was not valid JSON.')); }
    });
    req.on('error', reject);
  });
}
// X-Forwarded-* headers count only when the request comes from the trusted proxy (TRUST_PROXY).
const fromProxy = req => proxy.trusts(req.socket.remoteAddress);
function clientAddress(req) {
  if (fromProxy(req)) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(part => part.trim()).filter(Boolean);
    // A proxy appends the address it saw, so only the last entry can be trusted.
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}
function isHttps(req) { return fromProxy(req) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'; }
// Over HTTPS cookies carry the __Host- prefix, so another site under the same parent domain
// can't plant one here.
function cookieName(req, base) { return isHttps(req) ? `__Host-${base}` : base; }
function cookie(req, base, value, maxAge) {
  return `${cookieName(req, base)}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`;
}
const sessionTtl = 60 * 60 * 24 * 14;
function sessionCookie(req, token, maxAge = sessionTtl) { return cookie(req, 'boardy_session', token, maxAge); }
function startSession(user, extra = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  pruneExpired();
  store.sessions[token] = { userId: user.id, expires: Date.now() + sessionTtl * 1000, ...extra };
  return token;
}
// Refuses writes another site could send with the visitor's cookie, including a sibling app on the
// same parent domain: the content type forces a preflight, and a browser's Origin must be ours.
function isSafeWrite(req, pathname) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== (pathname === '/api/files' ? 'application/octet-stream' : 'application/json')) return false;
  const origin = req.headers.origin;
  // The Quick Add extension's requests can carry the extension's own origin.
  if (!origin || /^(chrome|moz)-extension:\/\//.test(origin)) return true;
  try {
    const host = new URL(origin).host;
    return host === req.headers.host || Boolean(publicUrl && host === new URL(publicUrl).host);
  } catch { return false; }
}
function readUpload(req, limit, message) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => { size += chunk.length; if (size <= limit) chunks.push(chunk); });
    // Over the limit the rest is read and discarded, so the browser receives the answer.
    req.on('end', () => (size > limit ? reject(httpError(413, message)) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}
function authBlocked(address) {
  const entry = authAttempts.get(address);
  if (!entry) return false;
  if (Date.now() - entry.started > 15 * 60 * 1000) { authAttempts.delete(address); return false; }
  return entry.count >= 10;
}
function recordAuthFailure(address) {
  if (authAttempts.size > 5_000) for (const [key, entry] of authAttempts) if (Date.now() - entry.started > 15 * 60 * 1000) authAttempts.delete(key);
  const entry = authAttempts.get(address) || { started: Date.now(), count: 0 };
  if (Date.now() - entry.started > 15 * 60 * 1000) { entry.started = Date.now(); entry.count = 0; }
  entry.count += 1;
  authAttempts.set(address, entry);
}
function clearAuthFailures(address) {
  authAttempts.delete(address);
}
const accountCount = () => store.users.filter(user => user.email !== demoEmail).length;
const registrationOpen = () => registrationSetting || accountCount() === 0;
function newUser(name, email, extra) {
  return { id: id('user'), name, email, avatar: initialsFor(name), ...extra, data: { boards: [seedBoard(`${name.split(' ')[0]}'s workspace`)], theme: 'system', wallpaper: 'aurora', sidebarCollapsed: false }, createdAt: now() };
}

// ---------- files ----------

// The files a person can already see: through their own boards and wallpaper, and boards shared
// with them. `attachments` is the subset used as card attachments.
function visibleFiles(user) {
  const refs = userRefs(user);
  const boards = [...(user.data?.boards || [])];
  for (const membership of membershipsFor(user)) {
    const owner = store.users.find(candidate => candidate.id === membership.ownerId);
    const board = (owner?.data?.boards || []).find(item => item.id === membership.boardId);
    if (board) { boards.push(board); boardRefs(board, refs); }
  }
  const attachments = new Set();
  for (const board of boards) for (const [holder, key, kind] of boardSlots(board)) if (kind === 'attachment' && fileIdOf(holder[key])) attachments.add(fileIdOf(holder[key]));
  return { refs, attachments };
}
// A saved board may only gain a file the person can already see or has just uploaded, and a new
// attachment may not be over the limit. Other references are cleared. Large inline data is
// refused: files go through POST /api/files.
function checkBoardFiles(board, user, visible) {
  for (const [holder, key, kind] of boardSlots(board)) {
    const value = holder[key];
    if (isInlineData(value)) {
      if (value.length > MAX_INLINE_CHARS) throw httpError(400, 'Files must be uploaded before they are saved. Reload Boardy and try again.');
      continue;
    }
    if (!value.startsWith('file:')) continue;
    const fileId = fileIdOf(value);
    const file = fileId && files.meta(fileId);
    const seen = (kind === 'attachment' ? visible.attachments : visible.refs).has(fileId);
    const fresh = file && file.uploadedBy === user.id && (kind !== 'attachment' || file.size <= MAX_ATTACHMENT_BYTES);
    // Removed by this person and now put back (Undo).
    const restored = file && file.releasedBy === user.id && (kind !== 'attachment' || file.releasedAttachment);
    if (!file || !(seen || fresh || restored)) holder[key] = '';
  }
}
function checkWallpaper(value, user, visible) {
  const wallpaper = String(value || 'aurora');
  if (isInlineData(wallpaper)) {
    if (wallpaper.length > MAX_INLINE_CHARS) throw httpError(400, 'Files must be uploaded before they are saved. Reload Boardy and try again.');
    return wallpaper;
  }
  if (!wallpaper.startsWith('file:')) return wallpaper.slice(0, 40);
  const fileId = fileIdOf(wallpaper);
  const file = fileId && files.meta(fileId);
  return file && (file.uploadedBy === user.id || file.releasedBy === user.id || visible.refs.has(fileId)) ? wallpaper : 'aurora';
}
// What one account's boards take up, for the two limits.
const footprint = user => ({ text: JSON.stringify(user.data?.boards || []).length, bytes: files.usage(user) });
// A change over a limit is refused only if it made things bigger, so removing things always works.
function limitError(before, after) {
  if (after.text > maxBoardChars && after.text > before.text) return 'Your boards hold too much text to save. Delete some cards or boards first.';
  if (after.bytes > storageQuotaBytes && after.bytes > before.bytes) return `There isn't enough file storage left (${Math.round(storageQuotaBytes / 1048576)} MB per account). Remove some attachments or images first.`;
  return '';
}
const uploadedBytes = new Map(); // user id -> { started, bytes }
function uploadBlocked(userId, size) {
  const entry = uploadedBytes.get(userId);
  if (!entry || Date.now() - entry.started > 60 * 60 * 1000) { uploadedBytes.set(userId, { started: Date.now(), bytes: size }); return false; }
  entry.bytes += size;
  return entry.bytes > storageQuotaBytes * 3;
}

// Static files are revalidated on every load (no-cache plus an ETag), so browsers pick up a
// new deployment right away and get a cheap 304 when nothing changed.
function sendStatic(req, res, file, contentType) {
  const stat = fs.statSync(file);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = { 'content-type': contentType, 'cache-control': 'no-cache', etag, 'last-modified': stat.mtime.toUTCString() };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}
function respondApp(req, res) {
  sendStatic(req, res, path.join(publicDir, 'index.html'), 'text/html; charset=utf-8');
}

const securityHeaders = {
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()'
};
const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
  try {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { return sendJson(res, 400, { error: 'Bad request' }); }
    const address = clientAddress(req);
    if (url.pathname.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD' && !isSafeWrite(req, url.pathname)) return sendJson(res, 403, { error: 'This request was refused. Reload Boardy and try again.' });
    if (url.pathname === '/api/health' && req.method === 'GET') return sendJson(res, 200, { ok: true, service: 'boardy', time: now() });
    const publicFile = url.pathname.match(/^\/api\/public-board\/([^/]+)\/files\/(f_[a-f0-9]{32})$/);
    if (publicFile && req.method === 'GET') {
      const board = findPublicBoard(store, decodeURIComponent(publicFile[1]));
      // Only files the public view itself shows: hidden attachments and archived cards stay private.
      if (board && boardRefs(publicBoardView(board)).has(publicFile[2]) && files.send(res, publicFile[2])) return;
      return sendJson(res, 404, { error: 'File not found' });
    }
    if (url.pathname.startsWith('/api/public-board/') && req.method === 'GET') {
      const token = decodeURIComponent(url.pathname.slice('/api/public-board/'.length));
      const board = findPublicBoard(store, token);
      return board ? sendJson(res, 200, { board: publicBoardView(board) }) : sendJson(res, 404, { error: 'This public board link is no longer available.' });
    }
    if (url.pathname.startsWith('/api/invitations/') && req.method === 'GET') {
      const token = decodeURIComponent(url.pathname.slice('/api/invitations/'.length));
      const invitation = findInvitation(store, token);
      const view = invitation && invitationView(store, invitation);
      return view ? sendJson(res, 200, { invitation: view }) : sendJson(res, 404, { error: 'This invitation is no longer available.' });
    }
    if (url.pathname === '/api/session' && req.method === 'GET') {
      const user = currentUser(req, store);
      // The page marks the reloads it does by itself, which are not someone using Boardy.
      return sendJson(res, 200, user ? { user: safeUser(user), data: workspaceData(store, user), features: clientFeatures() } : { user: null, features: clientFeatures() });
    }
    if (url.pathname === '/api/files' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const image = url.searchParams.get('kind') === 'image';
      const boardId = url.searchParams.get('board') || '';
      // A file for someone else's board counts against that owner's storage.
      let owner = user;
      const membership = boardId && membershipsFor(user).find(item => item.boardId === boardId);
      if (membership) {
        if (normalizeRole(membership.role) !== 'editor') return sendJson(res, 403, { error: 'You have read-only access to this board.' });
        owner = store.users.find(candidate => candidate.id === membership.ownerId);
        if (!owner) return sendJson(res, 404, { error: 'Board not found or you do not have access.' });
      }
      const buffer = await readUpload(req, image ? MAX_IMAGE_BYTES : MAX_ATTACHMENT_BYTES, image ? 'Images must be smaller than 4 MB.' : 'Attachments can be at most 1 MB each.');
      if (!buffer.length) return sendJson(res, 400, { error: 'That file is empty.' });
      const type = String(req.headers['x-file-type'] || '');
      if (image && !type.startsWith('image/')) return sendJson(res, 400, { error: 'Choose an image file.' });
      if (uploadBlocked(user.id, buffer.length)) return sendJson(res, 429, { error: 'Too many uploads in a short time. Try again later.' });
      const seen = visibleFiles(user);
      const stored = files.add(buffer, { type, uploader: user, owner, visible: image ? seen.refs : seen.attachments });
      if (!stored) return sendJson(res, 413, { error: `There isn't enough file storage left (${Math.round(storageQuotaBytes / 1048576)} MB per account). Remove some attachments or images first.` });
      writeStore(store);
      return sendJson(res, 201, { ref: `file:${stored.id}`, size: stored.size });
    }
    const fileMatch = url.pathname.match(/^\/api\/files\/(f_[a-f0-9]{32})$/);
    if (fileMatch && req.method === 'GET') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const file = files.meta(fileMatch[1]);
      if (file && (file.uploadedBy === user.id || file.releasedBy === user.id || visibleFiles(user).refs.has(fileMatch[1])) && files.send(res, fileMatch[1])) return;
      return sendJson(res, 404, { error: 'File not found' });
    }
    if (url.pathname === '/api/register' && req.method === 'POST') {
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many authentication attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      const name = String(body.name || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
      const password = String(body.password || '');
      // With sign-up closed, only someone holding a pending invitation for this email can register.
      const open = registrationOpen();
      const invitation = !open && body.inviteToken ? findInvitation(store, String(body.inviteToken)) : null;
      if (!open && invitation?.email !== email) return sendJson(res, 403, { error: 'New accounts can only be created from an invitation on this server.' });
      if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 8) { recordAuthFailure(address); return sendJson(res, 400, { error: 'Use a name, a valid email, and a password of at least 8 characters.' }); }
      if (store.users.some(user => user.email === email)) { recordAuthFailure(address); return sendJson(res, 409, { error: 'That email is already registered.' }); }
      if (accountCount() >= maxAccounts) return sendJson(res, 403, { error: 'Boardy is not taking new accounts right now.' });
      const credentials = hashPassword(password);
      const user = newUser(name, email, { passwordSalt: credentials.salt, passwordHash: credentials.hash });
      store.users.push(user);
      const token = startSession(user);
      writeStore(store);
      clearAuthFailures(address);
      return sendJson(res, 201, { user: safeUser(user), data: workspaceData(store, user) }, { 'set-cookie': sessionCookie(req, token) });
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many authentication attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const user = store.users.find(item => item.email === email);
      if (!user || !user.passwordHash || !passwordMatches(String(body.password || ''), user)) { recordAuthFailure(address); return sendJson(res, 401, { error: 'Email or password is incorrect.' }); }
      const token = startSession(user);
      writeStore(store);
      clearAuthFailures(address);
      return sendJson(res, 200, { user: safeUser(user), data: workspaceData(store, user) }, { 'set-cookie': sessionCookie(req, token) });
    }
    if (url.pathname === '/api/demo' && req.method === 'POST') {
      if (!demoEnabled) return sendJson(res, 404, { error: 'The demo workspace is not available on this server.' });
      let user = store.users.find(item => item.email === demoEmail);
      if (!user) { const credentials = hashPassword('boardy-demo'); user = { id: id('user'), name: 'Alex Morgan', email: demoEmail, avatar: 'AM', passwordSalt: credentials.salt, passwordHash: credentials.hash, data: { boards: [seedBoard('Alex’s workspace')], theme: 'dark', wallpaper: 'aurora', sidebarCollapsed: false }, createdAt: now() }; store.users.push(user); }
      const token = startSession(user); writeStore(store);
      return sendJson(res, 200, { user: safeUser(user), data: workspaceData(store, user) }, { 'set-cookie': sessionCookie(req, token) });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const token = sessionTokenFor(req);
      const session = token && Object.hasOwn(store.sessions, token) ? store.sessions[token] : null;
      if (session) delete store.sessions[token];
      writeStore(store);
      return sendJson(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, '', 0) });
    }
    if (url.pathname === '/api/data' && req.method === 'PUT') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const body = await readBody(req); if (!body || !Array.isArray(body.boards)) return sendJson(res, 400, { error: 'Invalid workspace data.' });
      const existingOwned = user.data?.boards || [];
      const ownedIds = new Set(existingOwned.map(board => board.id));
      const memberships = membershipsFor(user);
      const membershipByBoard = new Map(memberships.map(membership => [membership.boardId, membership]));
      const knownBoardIds = new Set(store.users.flatMap(candidate => (candidate.data?.boards || []).map(board => board.id)));
      // Boards are only removed when the client says so explicitly. A board missing from a
      // stale tab's payload (for example one created in another tab) is kept.
      const deletedBoardIds = new Set(Array.isArray(body.deletedBoardIds) ? body.deletedBoardIds.map(String) : []);
      const nextOwned = [];
      const seenOwned = new Set();
      const revs = {};
      const conflicts = [];
      // Checked before anything changes, against what is stored now.
      const visible = visibleFiles(user);
      for (const incoming of body.boards) if (incoming && typeof incoming === 'object') checkBoardFiles(incoming, user, visible);
      const wallpaper = checkWallpaper(body.wallpaper, user, visible);
      const owners = [user, ...store.users.filter(candidate => candidate !== user && memberships.some(membership => membership.ownerId === candidate.id))];
      const previous = new Map(owners.map(owner => [owner, { data: { ...owner.data }, size: footprint(owner) }]));
      const activity = [];
      for (const incoming of body.boards) {
        if (!incoming || typeof incoming !== 'object' || typeof incoming.id !== 'string' || !incoming.id) continue;
        const membership = membershipByBoard.get(incoming.id);
        if (membership) {
          if (normalizeRole(membership.role) !== 'editor') continue;
          const owner = store.users.find(candidate => candidate.id === membership.ownerId);
          const ownerBoard = owner && (owner.data?.boards || []).find(board => board.id === membership.boardId);
          if (!ownerBoard) continue;
          const merged = mergeIncomingBoard(ownerBoard, incoming, conflicts);
          if (merged !== ownerBoard) { owner.data.boards = (owner.data.boards || []).map(board => board.id === ownerBoard.id ? merged : board); activity.push([merged.id, diffBoardActivity(ownerBoard, merged)]); }
          revs[merged.id] = boardRev(merged);
          continue;
        }
        if (!ownedIds.has(incoming.id) && knownBoardIds.has(incoming.id)) continue;
        if (seenOwned.has(incoming.id)) continue;
        seenOwned.add(incoming.id);
        const existing = existingOwned.find(board => board.id === incoming.id);
        const merged = existing ? mergeIncomingBoard(existing, incoming, conflicts) : { ...stripClientBoard(incoming), rev: 1 };
        if (!existing) activity.push([merged.id, [{ type: 'board-created', boardTitle: clip(merged.title) }]]);
        else if (merged !== existing) activity.push([merged.id, diffBoardActivity(existing, merged)]);
        nextOwned.push(merged);
        revs[merged.id] = boardRev(merged);
      }
      for (const existing of existingOwned) {
        if (seenOwned.has(existing.id) || deletedBoardIds.has(existing.id)) continue;
        nextOwned.push(existing);
        conflicts.push(existing.id);
      }
      user.data = { ...user.data, boards: nextOwned, memberships, theme: validThemes.has(body.theme) ? body.theme : 'dark', wallpaper, sidebarCollapsed: Boolean(body.sidebarCollapsed) };
      for (const [owner, state] of previous) {
        const refused = limitError(state.size, footprint(owner));
        if (!refused) continue;
        for (const [other, saved] of previous) other.data = saved.data;
        return sendJson(res, 413, { error: refused });
      }
      for (const [boardId, events] of activity) recordActivity(boardId, user, events);
      for (const existing of existingOwned) if (!nextOwned.some(board => board.id === existing.id)) delete store.activity[existing.id];
      for (const owner of owners) files.markUsed(userRefs(owner));
      // What this save took off a board stays within reach of the person who removed it, so Undo works.
      const remaining = visibleFiles(user).refs;
      for (const fileId of visible.refs) {
        const file = !remaining.has(fileId) && files.meta(fileId);
        if (file) Object.assign(file, { releasedBy: user.id, releasedAttachment: visible.attachments.has(fileId) });
      }
      writeStore(store);
      return sendJson(res, 200, { ok: true, revs, conflicts });
    }
    const activityMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/activity$/);
    if (activityMatch && req.method === 'GET') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const boardId = decodeURIComponent(activityMatch[1]);
      if (!findOwnedBoard(user, boardId) && !membershipsFor(user).some(membership => membership.boardId === boardId)) return sendJson(res, 404, { error: 'Board not found or you do not have access.' });
      const cardId = url.searchParams.get('card');
      const entries = (store.activity[boardId] || []).filter(entry => !cardId || entry.cardId === cardId);
      return sendJson(res, 200, { activity: entries.slice(0, 100) });
    }
    if (url.pathname === '/api/revisions' && req.method === 'GET') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      return sendJson(res, 200, { revs: workspaceRevisions(user) });
    }
    if (url.pathname === '/api/cards' && req.method === 'POST') {
      const user = currentUser(req, store);
      if (!user) return sendJson(res, 401, { error: 'Please sign in to Boardy in your browser first.' });
      const body = await readBody(req);
      const boardId = String(body.boardId || '');
      const listId = String(body.listId || '');
      const title = String(body.title || '').trim().slice(0, 300);
      const pageUrl = String(body.url || '').trim().slice(0, 4_000);
      if (!boardId || !listId || !title || !pageUrl) return sendJson(res, 400, { error: 'A board, column, card title, and page URL are required.' });
      let board = findOwnedBoard(user, boardId);
      let boardOwner = user;
      if (!board) {
        const membership = membershipsFor(user).find(item => item.boardId === boardId);
        if (!membership) return sendJson(res, 404, { error: 'Board not found or you do not have access.' });
        if (normalizeRole(membership.role) !== 'editor') return sendJson(res, 403, { error: 'You have read-only access to this board.' });
        const owner = store.users.find(candidate => candidate.id === membership.ownerId);
        board = owner && findOwnedBoard(owner, boardId);
        if (!board) return sendJson(res, 404, { error: 'Board not found or you do not have access.' });
        boardOwner = owner;
      }
      const list = (board.lists || []).find(item => item.id === listId);
      if (!list) return sendJson(res, 404, { error: 'Column not found on this board.' });
      let parsedUrl;
      try { parsedUrl = new URL(pageUrl); } catch {}
      if (!parsedUrl || !['http:', 'https:'].includes(parsedUrl.protocol)) return sendJson(res, 400, { error: 'Only http and https page URLs can be added.' });
      // Optional extras from the extension: selected page text, labels and a due date.
      const note = String(body.note || '').replace(/\r\n?/g, '\n').trim().slice(0, 5_000);
      const existingLabels = new Map((board.lists || []).flatMap(item => item.cards || []).flatMap(item => item.labels || []).filter(label => label && label.name).map(label => [String(label.name).trim().toLowerCase(), label]));
      const labels = [...new Set((Array.isArray(body.labels) ? body.labels : []).map(name => String(name || '').trim().slice(0, 40)).filter(Boolean))].slice(0, 5)
        .map(name => { const known = existingLabels.get(name.toLowerCase()); return { name: known?.name || name, color: String(known?.color || 'teal').slice(0, 20) }; });
      const dueTime = body.due ? Date.parse(String(body.due)) : NaN;
      const card = { id: id('card'), title, description: note ? `${pageUrl}\n\n${note}` : pageUrl, labels, due: Number.isNaN(dueTime) ? '' : new Date(dueTime).toISOString(), checklist: [], attachments: [], members: [], comments: [], createdAt: now() };
      if (card.due && body.dueHasTime === true) card.dueHasTime = true;
      if (!Array.isArray(list.cards)) list.cards = [];
      const sizeBefore = footprint(boardOwner);
      list.cards.push(card);
      const refused = limitError(sizeBefore, footprint(boardOwner));
      if (refused) { list.cards.pop(); return sendJson(res, 413, { error: refused }); }
      board.rev = boardRev(board) + 1;
      recordActivity(board.id, user, [{ type: 'card-created', cardId: card.id, cardTitle: clip(card.title), listTitle: clip(list.title), via: 'extension' }]);
      writeStore(store);
      return sendJson(res, 201, { card: { id: card.id, title: card.title } });
    }
    if (url.pathname === '/api/password-reset' && req.method === 'POST') {
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
      if (!validEmail(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
      // Every request counts toward the attempt limit so the endpoint can't be used to flood an inbox.
      recordAuthFailure(address);
      const user = store.users.find(item => item.email === email);
      if (user && user.email !== demoEmail) {
        const token = crypto.randomBytes(32).toString('base64url');
        store.passwordResets = (store.passwordResets || []).filter(reset => reset.userId !== user.id && reset.expiresAt > Date.now());
        store.passwordResets.push({ tokenHash: sha256(token), userId: user.id, createdAt: now(), expiresAt: Date.now() + passwordResetTtl });
        writeStore(store);
        sendPasswordResetEmail(user.email, `${trustedAppUrl(req, body.appPath)}/reset-${token}`);
      }
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname.startsWith('/api/password-reset/') && req.method === 'GET') {
      const reset = findPasswordReset(store, decodeURIComponent(url.pathname.slice('/api/password-reset/'.length)));
      const user = reset && store.users.find(item => item.id === reset.userId);
      return user ? sendJson(res, 200, { email: user.email }) : sendJson(res, 404, { error: 'This reset link has expired or was already used. Ask for a new one.' });
    }
    if (url.pathname.startsWith('/api/password-reset/') && req.method === 'POST') {
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      const reset = findPasswordReset(store, decodeURIComponent(url.pathname.slice('/api/password-reset/'.length)));
      const user = reset && store.users.find(item => item.id === reset.userId);
      if (!user) { recordAuthFailure(address); return sendJson(res, 404, { error: 'This reset link has expired or was already used. Ask for a new one.' }); }
      const password = String(body.password || '');
      if (password.length < 8) return sendJson(res, 400, { error: 'Use a password of at least 8 characters.' });
      const credentials = hashPassword(password);
      user.passwordSalt = credentials.salt;
      user.passwordHash = credentials.hash;
      reset.usedAt = now();
      for (const [token] of sessionsOf(store, user.id)) delete store.sessions[token];
      const token = startSession(user);
      writeStore(store);
      clearAuthFailures(address);
      return sendJson(res, 200, { user: safeUser(user), data: workspaceData(store, user) }, { 'set-cookie': sessionCookie(req, token) });
    }
    if (url.pathname === '/api/account' && req.method === 'GET') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      return sendJson(res, 200, { user: safeUser(user), otherSessions: sessionsOf(store, user.id).filter(([token]) => token !== sessionTokenFor(req)).length, storage: { used: files.usage(user), limit: storageQuotaBytes } });
    }
    if (url.pathname === '/api/account' && req.method === 'PATCH') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      if (user.email === demoEmail) return sendJson(res, 403, { error: 'The demo account can’t be changed.' });
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      const name = String(body.name ?? user.name).trim().slice(0, 80);
      const email = String(body.email ?? user.email).trim().toLowerCase().slice(0, 160);
      if (name.length < 2) return sendJson(res, 400, { error: 'Use a name with at least 2 characters.' });
      if (!validEmail(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
      if (email !== user.email) {
        if (!passwordMatches(String(body.currentPassword || ''), user)) { recordAuthFailure(address); return sendJson(res, 403, { error: 'Enter your current password to change your email.' }); }
        if (store.users.some(other => other.id !== user.id && other.email === email)) return sendJson(res, 409, { error: 'That email is already registered.' });
      }
      user.name = name;
      user.email = email;
      user.avatar = initialsFor(name);
      refreshMemberProfiles(store, user);
      writeStore(store);
      return sendJson(res, 200, { user: safeUser(user) });
    }
    if (url.pathname === '/api/account/password' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      if (user.email === demoEmail) return sendJson(res, 403, { error: 'The demo account can’t be changed.' });
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      if (!passwordMatches(String(body.currentPassword || ''), user)) { recordAuthFailure(address); return sendJson(res, 403, { error: 'Your current password is incorrect.' }); }
      const next = String(body.newPassword || '');
      if (next.length < 8) return sendJson(res, 400, { error: 'Use a new password of at least 8 characters.' });
      const credentials = hashPassword(next);
      user.passwordSalt = credentials.salt;
      user.passwordHash = credentials.hash;
      const current = sessionTokenFor(req);
      for (const [token] of sessionsOf(store, user.id)) if (token !== current) delete store.sessions[token];
      writeStore(store);
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/account/export' && req.method === 'GET') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const { memberships, ...settings } = user.data || {};
      const sharedWithMe = membershipsFor(user).map(membership => {
        const owner = store.users.find(candidate => candidate.id === membership.ownerId);
        const board = owner && findOwnedBoard(owner, membership.boardId);
        return board ? { boardId: board.id, boardTitle: board.title, ownerName: owner.name, role: normalizeRole(membership.role), acceptedAt: membership.acceptedAt } : null;
      }).filter(Boolean);
      const activity = Object.fromEntries((user.data?.boards || []).filter(board => store.activity[board.id]).map(board => [board.id, store.activity[board.id]]));
      // Files are written into the export, so it is complete on its own.
      const workspace = clone(settings);
      for (const board of workspace.boards || []) for (const [holder, key] of boardSlots(board)) if (fileIdOf(holder[key])) holder[key] = files.dataUrl(fileIdOf(holder[key]));
      if (fileIdOf(workspace.wallpaper)) workspace.wallpaper = files.dataUrl(fileIdOf(workspace.wallpaper));
      const body = { format: 'boardy-account-export', version: 1, exportedAt: now(), account: { ...safeUser(user), createdAt: user.createdAt }, workspace, sharedWithMe, activity };
      const filename = `boardy-account-${now().slice(0, 10)}.json`;
      return sendJson(res, 200, body, { 'content-disposition': `attachment; filename="${filename}"` });
    }
    if (url.pathname === '/api/account/delete' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      if (user.email === demoEmail) return sendJson(res, 403, { error: 'The demo account can’t be deleted.' });
      if (authBlocked(address)) return sendJson(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const body = await readBody(req);
      if (!user.passwordHash || !passwordMatches(String(body.password || ''), user)) { recordAuthFailure(address); return sendJson(res, 403, { error: 'Your password is incorrect.' }); }
      const ownedFiles = userRefs(user);
      for (const [fileId, file] of Object.entries(store.files)) if (file.uploadedBy === user.id) ownedFiles.add(fileId);
      const ownedBoardIds = new Set((user.data?.boards || []).map(board => board.id));
      for (const boardId of ownedBoardIds) delete store.activity[boardId];
      store.users = store.users.filter(candidate => candidate.id !== user.id);
      for (const other of store.users) {
        // Members lose access to the deleted owner's boards, and the deleted user leaves everyone else's.
        if (other.data && Array.isArray(other.data.memberships)) other.data.memberships = other.data.memberships.filter(membership => membership.ownerId !== user.id && !ownedBoardIds.has(membership.boardId));
        for (const board of other.data?.boards || []) if (Array.isArray(board.members)) board.members = board.members.filter(member => member.id !== user.id);
      }
      store.invitations = (store.invitations || []).filter(invitation => invitation.ownerId !== user.id && invitation.acceptedBy !== user.id);
      store.passwordResets = (store.passwordResets || []).filter(reset => reset.userId !== user.id);
      for (const [token, session] of Object.entries(store.sessions)) if (session.userId === user.id) delete store.sessions[token];
      files.removeUnreferenced(ownedFiles);
      writeStore(store);
      return sendJson(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, '', 0) });
    }
    if (url.pathname === '/api/account/sign-out-others' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const current = sessionTokenFor(req);
      let removed = 0;
      for (const [token] of sessionsOf(store, user.id)) if (token !== current) { delete store.sessions[token]; removed += 1; }
      writeStore(store);
      return sendJson(res, 200, { removed });
    }
    if (url.pathname === '/api/board-invitations' && req.method === 'GET') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const board = findOwnedBoard(user, url.searchParams.get('boardId') || '');
      if (!board) return sendJson(res, 403, { error: 'Only the board owner can manage invitations.' });
      const invitations = (store.invitations || []).filter(invitation => invitation.ownerId === user.id && invitation.boardId === board.id).map(invitation => invitationView(store, invitation)).filter(Boolean);
      return sendJson(res, 200, { invitations });
    }
    if (url.pathname === '/api/board-invitations' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const body = await readBody(req);
      const board = findOwnedBoard(user, String(body.boardId || ''));
      if (!board) return sendJson(res, 403, { error: 'Only the board owner can invite people to this board.' });
      const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
      const role = normalizeRole(body.role);
      if (!/^\S+@\S+\.\S+$/.test(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
      if (email === user.email) return sendJson(res, 400, { error: 'You already own this board.' });
      const existingMember = store.users.find(candidate => candidate.email === email && membershipsFor(candidate).some(membership => membership.ownerId === user.id && membership.boardId === board.id));
      if (existingMember) return sendJson(res, 409, { error: 'That person is already a member of this board.' });
      store.invitations = (store.invitations || []).map(invitation => invitation.ownerId === user.id && invitation.boardId === board.id && invitation.email === email && invitation.status === 'pending' ? { ...invitation, status: 'revoked', revokedAt: Date.now() } : invitation);
      const token = crypto.randomBytes(32).toString('base64url');
      const invitation = { id: id('invite'), tokenHash: sha256(token), ownerId: user.id, boardId: board.id, email, role, status: 'pending', invitedAt: now(), expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 30 };
      store.invitations.push(invitation);
      writeStore(store);
      const invitationUrl = `${trustedAppUrl(req, body.appPath)}/invite-${token}`;
      const emailDelivered = await sendInvitationEmail(email, user.name, board.title, invitationUrl);
      return sendJson(res, 201, { invitation: invitationView(store, invitation), invitationUrl, emailDelivered });
    }
    const resendMatch = url.pathname.match(/^\/api\/board-invitations\/([^/]+)\/resend$/);
    if (resendMatch && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const invitation = (store.invitations || []).find(item => item.id === decodeURIComponent(resendMatch[1]) && item.ownerId === user.id);
      if (!invitation || !findOwnedBoard(user, invitation.boardId)) return sendJson(res, 404, { error: 'Invitation not found.' });
      if (invitation.status !== 'pending') return sendJson(res, 409, { error: 'Only pending invitations can be sent again.' });
      const body = await readBody(req);
      // Only a hash of each invitation token is stored, so a fresh link replaces the old one.
      const token = crypto.randomBytes(32).toString('base64url');
      invitation.tokenHash = sha256(token);
      invitation.expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 30;
      invitation.resentAt = now();
      writeStore(store);
      const invitationUrl = `${trustedAppUrl(req, body.appPath)}/invite-${token}`;
      const board = findOwnedBoard(user, invitation.boardId);
      const emailDelivered = body.email === false ? false : await sendInvitationEmail(invitation.email, user.name, board.title, invitationUrl);
      return sendJson(res, 200, { invitation: invitationView(store, invitation), invitationUrl, emailDelivered });
    }
    if (url.pathname.startsWith('/api/board-invitations/') && req.method === 'PATCH') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const invitationId = decodeURIComponent(url.pathname.slice('/api/board-invitations/'.length));
      const invitation = (store.invitations || []).find(item => item.id === invitationId && item.ownerId === user.id);
      if (!invitation) return sendJson(res, 404, { error: 'Invitation not found.' });
      const board = findOwnedBoard(user, invitation.boardId);
      if (!board) return sendJson(res, 403, { error: 'Only the board owner can manage invitations.' });
      const body = await readBody(req);
      const member = invitation.acceptedBy && store.users.find(candidate => candidate.id === invitation.acceptedBy);
      const memberId = member?.id || null;
      if (body.revoked) {
        invitation.status = 'revoked'; invitation.revokedAt = Date.now();
        if (member) {
          member.data.memberships = membershipsFor(member).filter(membership => !(membership.ownerId === user.id && membership.boardId === board.id));
          board.members = (board.members || []).filter(item => item.id !== member.id);
        }
      } else {
        invitation.role = normalizeRole(body.role);
        if (member) {
          const membership = membershipsFor(member).find(item => item.ownerId === user.id && item.boardId === board.id);
          if (membership) membership.role = invitation.role;
          ensureBoardMember(board, member, invitation.role);
        }
      }
      writeStore(store);
      return sendJson(res, 200, { invitation: invitationView(store, invitation), memberId });
    }
    if (url.pathname.startsWith('/api/invitations/') && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in or create an account first.' });
      const token = decodeURIComponent(url.pathname.slice('/api/invitations/'.length));
      const invitation = findInvitation(store, token);
      if (!invitation) return sendJson(res, 404, { error: 'This invitation is no longer available.' });
      if (user.email !== invitation.email) return sendJson(res, 403, { error: 'Sign in with the email address that received this invitation.' });
      const owner = store.users.find(candidate => candidate.id === invitation.ownerId);
      const board = owner && findOwnedBoard(owner, invitation.boardId);
      if (!owner || !board || owner.id === user.id) return sendJson(res, 404, { error: 'This invitation is no longer available.' });
      user.data.memberships = membershipsFor(user).filter(membership => !(membership.ownerId === owner.id && membership.boardId === board.id)).concat({ ownerId: owner.id, boardId: board.id, role: normalizeRole(invitation.role), acceptedAt: now() });
      ensureBoardMember(board, user, invitation.role);
      invitation.status = 'accepted'; invitation.acceptedBy = user.id; invitation.acceptedAt = now();
      writeStore(store);
      return sendJson(res, 200, { boardId: board.id, role: normalizeRole(invitation.role) });
    }
    if (url.pathname === '/api/board-membership/leave' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const body = await readBody(req);
      const boardId = String(body.boardId || '');
      const membership = membershipsFor(user).find(item => item.boardId === boardId);
      if (!membership) return sendJson(res, 404, { error: 'You are not a member of that board.' });
      user.data.memberships = membershipsFor(user).filter(item => item !== membership);
      const owner = store.users.find(candidate => candidate.id === membership.ownerId);
      const board = owner && (owner.data?.boards || []).find(item => item.id === boardId);
      if (board) board.members = (board.members || []).filter(member => member.id !== user.id);
      for (const invitation of store.invitations || []) {
        if (invitation.boardId === boardId && invitation.acceptedBy === user.id && invitation.status === 'accepted') { invitation.status = 'left'; invitation.leftAt = Date.now(); }
      }
      writeStore(store);
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/board-public-share' && req.method === 'POST') {
      const user = currentUser(req, store); if (!user) return sendJson(res, 401, { error: 'Please sign in again.' });
      const body = await readBody(req);
      const board = (user.data?.boards || []).find(item => item.id === body.boardId && !item.archived);
      if (!board) return sendJson(res, 404, { error: 'Board not found.' });
      if (Boolean(body.enabled)) {
        if (!board.publicShare?.token) {
          let token;
          do { token = crypto.randomBytes(32).toString('base64url'); } while (publicShareTokenExists(store, token));
          board.publicShare = { token, enabled: true, createdAt: now() };
        } else board.publicShare = { ...board.publicShare, enabled: true };
      } else if (board.publicShare) board.publicShare = { ...board.publicShare, enabled: false };
      // What public viewers may see; kept when the link is turned off and on again.
      if (board.publicShare) for (const key of ['hideComments', 'hideAttachments']) if (typeof body[key] === 'boolean') { if (body[key]) board.publicShare[key] = true; else delete board.publicShare[key]; }
      writeStore(store);
      return sendJson(res, 200, { publicShare: board.publicShare || { enabled: false } });
    }
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    let requested;
    try { requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); }
    catch { return sendJson(res, 400, { error: 'Bad request' }); }
    const safePath = path.normalize(path.join(publicDir, requested));
    if (!safePath.startsWith(publicDir + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
    const ext = path.extname(safePath); const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
    if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) return sendStatic(req, res, safePath, types[ext] ? (/^(text\/|application\/json)/.test(types[ext]) ? `${types[ext]}; charset=utf-8` : types[ext]) : 'application/octet-stream');
    return respondApp(req, res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (error instanceof URIError) return sendJson(res, 400, { error: 'Bad request' });
    if (error.status === 400 || error.status === 413) return sendJson(res, error.status, { error: error.message }, error.status === 413 ? { connection: 'close' } : {});
    console.error(error);
    return sendJson(res, 500, { error: 'Something went wrong. Please try again.' });
  }
});

// Cut off slow or stalled clients.
server.requestTimeout = 60_000;
server.headersTimeout = 15_000;

await proxy.refresh(); // resolve the proxy's name, if TRUST_PROXY names one, before taking requests
setInterval(() => proxy.refresh().catch(() => {}), 60_000).unref();

// Stopping the container sends SIGTERM. Writes are synchronous, so nothing is half-saved.
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: shutting down`);
  setTimeout(() => process.exit(0), 5_000).unref();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(port, host, () => {
  console.log(`Boardy listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(`  data: ${dataDir} · accounts: ${accountCount()}/${maxAccounts} · sign-up ${registrationSetting ? 'open' : accountCount() === 0 ? 'open for the first account' : 'by invitation'} · files: ${Math.round(storageQuotaBytes / 1048576)} MB per account`);
  console.log(`  email: ${mailAvailable() ? `via ${sendmailPath}` : 'none (invitation links are copied by hand; reset passwords with server/reset-password.js)'} · demo: ${demoEnabled ? 'on' : 'off'}`);
});
