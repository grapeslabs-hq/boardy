// Uploaded files (card attachments, wallpapers, board backgrounds) live under DATA_DIR/files, one
// file per upload, and the workspace JSON holds only a "file:<id>" reference to each. That keeps the
// store, which is held in memory and rewritten on every save, small.
//
// Rules:
// - A file counts against the storage of every account whose boards or wallpaper reference it.
// - A new upload is "pending" until a save references it, and counts against the account it is for.
// - A file nobody references any more is deleted after a grace period, so Undo and a late save from
//   another tab still find it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_ATTACHMENT_BYTES = 1024 * 1024;
export const MAX_IMAGE_BYTES = 4_000_000;
// Small inline data URLs (the welcome board's drawing) may stay inside the workspace JSON.
export const MAX_INLINE_CHARS = 4096;

const refPattern = /^file:(f_[a-f0-9]{32})$/;
// Only these are ever shown in the browser; everything else is sent as a download, so an uploaded
// HTML or SVG file can never run in Boardy's origin.
const inlineTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
const pendingMs = 60 * 60 * 1000;
const unusedMs = 24 * 60 * 60 * 1000;

export const fileIdOf = value => (typeof value === 'string' && value.match(refPattern)?.[1]) || '';
export const isInlineData = value => typeof value === 'string' && value.startsWith('data:');
export const cleanType = type => (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(String(type || '')) ? String(type).toLowerCase().slice(0, 100) : 'application/octet-stream');

// Every place a board can point at a file, as [holder, key, kind] so callers can read or replace it.
export function boardSlots(board) {
  const slots = [];
  if (!board || typeof board !== 'object') return slots;
  if (typeof board.background === 'string') slots.push([board, 'background', 'image']);
  for (const list of Array.isArray(board.lists) ? board.lists : []) {
    for (const card of Array.isArray(list?.cards) ? list.cards : []) {
      for (const attachment of Array.isArray(card?.attachments) ? card.attachments : []) {
        if (attachment && typeof attachment === 'object' && typeof attachment.data === 'string') slots.push([attachment, 'data', 'attachment']);
      }
    }
  }
  return slots;
}

export function boardRefs(board, into = new Set()) {
  for (const [holder, key] of boardSlots(board)) { const id = fileIdOf(holder[key]); if (id) into.add(id); }
  return into;
}

export function userRefs(user, into = new Set()) {
  for (const board of user?.data?.boards || []) boardRefs(board, into);
  const wallpaper = fileIdOf(user?.data?.wallpaper);
  if (wallpaper) into.add(wallpaper);
  return into;
}

export function createFileStore({ dataDir, store, quotaBytes }) {
  const filesDir = path.join(dataDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  store.files = store.files && typeof store.files === 'object' && !Array.isArray(store.files) ? store.files : {};

  const meta = id => (Object.hasOwn(store.files, id) ? store.files[id] : null);
  const pathOf = id => path.join(filesDir, id);
  const sizeOf = ids => [...ids].reduce((sum, id) => sum + (meta(id)?.size || 0), 0);
  const usage = user => sizeOf(userRefs(user));
  const pendingBytes = ownerId => Object.values(store.files).reduce((sum, file) => sum + (file.pendingFor === ownerId ? file.size : 0), 0);
  const allRefs = () => store.users.reduce((into, user) => userRefs(user, into), new Set());

  function write(buffer, { type, uploadedBy, pendingFor }) {
    const id = `f_${crypto.randomBytes(16).toString('hex')}`;
    const temp = `${pathOf(id)}.tmp`;
    fs.writeFileSync(temp, buffer, { mode: 0o600 });
    fs.renameSync(temp, pathOf(id));
    store.files[id] = { type: cleanType(type), size: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex'), uploadedBy, createdAt: Date.now(), ...(pendingFor ? { pendingFor } : {}) };
    return id;
  }

  // Stores an upload for `owner`, reusing an identical file the uploader can already see (so
  // importing a backup of your own workspace doesn't use up the storage twice).
  function add(buffer, { type, uploader, owner, visible }) {
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const wanted = cleanType(type);
    const same = Object.entries(store.files).find(([id, file]) => file.sha256 === sha256 && file.type === wanted && (file.uploadedBy === uploader.id || visible.has(id)) && fs.existsSync(pathOf(id)));
    if (same) {
      const [id, file] = same;
      delete file.unusedSince;
      if (userRefs(owner).has(id)) return { id, size: file.size };
      if (usage(owner) + pendingBytes(owner.id) + (file.pendingFor === owner.id ? 0 : file.size) > quotaBytes) return null;
      file.pendingFor = owner.id;
      file.createdAt = Date.now();
      return { id, size: file.size };
    }
    if (usage(owner) + pendingBytes(owner.id) + buffer.length > quotaBytes) return null;
    return { id: write(buffer, { type: wanted, uploadedBy: uploader.id, pendingFor: owner.id }), size: buffer.length };
  }

  function markUsed(ids) {
    for (const id of ids) { const file = meta(id); if (file) { delete file.pendingFor; delete file.unusedSince; delete file.releasedBy; delete file.releasedAttachment; } }
  }

  function remove(id) {
    fs.rmSync(pathOf(id), { force: true });
    delete store.files[id];
  }

  // Returns true when the metadata changed and the store should be written.
  function sweep(nowMs = Date.now()) {
    const referenced = allRefs();
    let changed = false;
    for (const [id, file] of Object.entries(store.files)) {
      if (referenced.has(id)) {
        if (file.pendingFor || file.unusedSince) { markUsed([id]); changed = true; }
        continue;
      }
      if (file.pendingFor && nowMs - file.createdAt < pendingMs) continue;
      if (file.pendingFor) { delete file.pendingFor; changed = true; }
      if (!file.unusedSince) { file.unusedSince = nowMs; changed = true; continue; }
      if (nowMs - file.unusedSince >= unusedMs) { remove(id); changed = true; }
    }
    return changed;
  }

  // Deletes the given files right away if nothing references them (account deletion).
  function removeUnreferenced(ids) {
    const referenced = allRefs();
    for (const id of ids) if (meta(id) && !referenced.has(id)) remove(id);
  }

  function dataUrl(id) {
    const file = meta(id);
    if (!file) return '';
    try { return `data:${file.type};base64,${fs.readFileSync(pathOf(id)).toString('base64')}`; }
    catch { return ''; }
  }

  function send(res, id) {
    const file = meta(id);
    if (!file || !fs.existsSync(pathOf(id))) return false;
    const inline = inlineTypes.has(file.type);
    res.writeHead(200, {
      'content-type': inline ? file.type : 'application/octet-stream',
      'content-length': fs.statSync(pathOf(id)).size,
      'content-disposition': inline ? 'inline' : 'attachment',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, max-age=3600'
    });
    fs.createReadStream(pathOf(id)).pipe(res);
    return true;
  }

  // Moves large data URLs that are still inside the workspace JSON (data written before files were
  // stored separately) into files. Existing files are kept whatever their size. Returns the count.
  function adoptInlineData(beforeFirstChange) {
    let moved = 0;
    const adopt = (holder, key, user) => {
      const value = holder[key];
      if (!isInlineData(value) || value.length <= MAX_INLINE_CHARS) return;
      const match = value.match(/^data:([^;,]*)(?:;[^;,]*)*;base64,(.*)$/s);
      if (!match) return;
      if (!moved) beforeFirstChange();
      holder[key] = `file:${write(Buffer.from(match[2], 'base64'), { type: match[1], uploadedBy: user.id })}`;
      moved += 1;
    };
    for (const user of store.users) {
      for (const board of user.data?.boards || []) for (const [holder, key] of boardSlots(board)) adopt(holder, key, user);
      if (user.data) adopt(user.data, 'wallpaper', user);
    }
    return moved;
  }

  return { quotaBytes, meta, add, markUsed, sweep, removeUnreferenced, usage, dataUrl, send, adoptInlineData };
}
