import { renderLanding } from './landing.js';

const $ = (selector, root = document) => root.querySelector(selector);
const appScriptPath = new URL('app.js', document.baseURI).pathname;
const appRoot = appScriptPath.replace(/\/app\.js$/, '');
const esc = (value = '') => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
const urlPattern = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/g;
const normalizeUrl = raw => {
  const trailing = (raw.match(/[.,!?;:)\]]+$/) || [''])[0];
  const url = trailing ? raw.slice(0, -trailing.length) : raw;
  return { href: url.startsWith('www.') ? 'https://' + url : url, trailing };
};
const linkify = (value = '') => esc(value).replace(urlPattern, raw => {
  const { href, trailing } = normalizeUrl(raw);
  return '<a class="text-link" href="' + href + '" target="_blank" rel="noopener noreferrer">' + href + '</a>' + trailing;
});
const linkifyPreview = (value = '') => esc(value).replace(urlPattern, raw => {
  const { href, trailing } = normalizeUrl(raw);
  const display = href.length > 48 ? href.slice(0, 45) + '…' : href;
  return '<a class="text-link" href="' + href + '" target="_blank" rel="noopener noreferrer" title="' + href + '">' + display + '</a>' + trailing;
});
// A small Markdown subset for descriptions and comments. The text is escaped first, so the only
// tags in the output are the ones added here; links reuse the same safe http(s) pattern as linkify.
function renderMarkdownInline(escaped) {
  const tokens = [];
  const hold = html => '\u0000' + (tokens.push(html) - 1) + '\u0000';
  let out = escaped.replace(/`([^`\n]+)`/g, (match, code) => hold('<code>' + code + '</code>'));
  out = out.replace(urlPattern, raw => {
    const { href, trailing } = normalizeUrl(raw);
    return hold('<a class="text-link" href="' + href + '" target="_blank" rel="noopener noreferrer">' + href + '</a>') + trailing;
  });
  out = out.replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '<strong>$1</strong>').replace(/__(?=\S)([^_\n]*?\S)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g, '$1<em>$2</em>').replace(/(^|[^_\w])_(?=\S)([^_\n]*?\S)_(?![_\w])/g, '$1<em>$2</em>');
  out = out.replace(/~~(?=\S)([^~\n]*?\S)~~/g, '<del>$1</del>');
  return out.replace(/\u0000(\d+)\u0000/g, (match, index) => tokens[Number(index)]);
}
function renderMarkdown(value = '') {
  const lines = esc(String(value).replace(/\r\n?/g, '\n')).split('\n');
  const html = [];
  let paragraph = [];
  let list = null;
  const flushParagraph = () => { if (paragraph.length) { html.push('<p>' + paragraph.map(renderMarkdownInline).join('<br>') + '</p>'); paragraph = []; } };
  const flushList = () => { if (list) { html.push('<' + list.tag + '>' + list.items.map(item => '<li' + (item.task ? ' class="md-task' + (item.done ? ' done' : '') + '"' : '') + '>' + (item.task ? '<span class="md-check" aria-hidden="true">' + (item.done ? '✓' : '') + '</span>' : '') + renderMarkdownInline(item.text) + '</li>').join('') + '</' + list.tag + '>'); list = null; } };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      flushParagraph(); flushList();
      const code = [];
      for (index += 1; index < lines.length && !/^\s*```/.test(lines[index]); index += 1) code.push(lines[index]);
      html.push('<pre><code>' + code.join('\n') + '</code></pre>');
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const quote = line.match(/^&gt;\s?(.*)$/);
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    if (heading) { flushParagraph(); flushList(); html.push('<h' + (heading[1].length + 3) + '>' + renderMarkdownInline(heading[2]) + '</h' + (heading[1].length + 3) + '>'); continue; }
    if (bullet || numbered) {
      flushParagraph();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push(bullet ? { text: bullet[2], task: bullet[1] !== undefined, done: /x/i.test(bullet[1] || '') } : { text: numbered[1] });
      continue;
    }
    if (quote) { flushParagraph(); flushList(); html.push('<blockquote>' + renderMarkdownInline(quote[1]) + '</blockquote>'); continue; }
    flushList();
    paragraph.push(line);
  }
  flushParagraph(); flushList();
  return html.join('');
}
// Plain text for one-line previews: Markdown markers removed, links still clickable.
function markdownPreview(value = '') {
  const plain = String(value).replace(/```/g, '').replace(/^\s*#{1,3}\s+/gm, '').replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/gm, '• ').replace(/^&gt;\s?|^>\s?/gm, '').replace(/\*\*|__|~~|`/g, '').replace(/(^|[^\w*])\*(\S[^*\n]*?)\*(?!\w)/g, '$1$2');
  return linkifyPreview(plain);
}
const isImageData = value => typeof value === 'string' && value.startsWith('data:image/');
// Attachments, wallpapers and board backgrounds are files on the server, stored in the workspace as
// "file:<id>". A few small drawings stay inline as data URLs.
const maxAttachmentBytes = 1024 * 1024;
const maxImageBytes = 4_000_000;
const isFileRef = value => typeof value === 'string' && /^file:f_[a-f0-9]{32}$/.test(value);
const isImageValue = value => isImageData(value) || isFileRef(value);
const isImageAttachment = attachment => Boolean(attachment) && (isImageData(attachment.data) || (isFileRef(attachment.data) && /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(attachment.type || '')));
// Where a stored value can be loaded from. A public board's files come through the board's own link.
function fileSrc(value) {
  if (isFileRef(value)) {
    const token = publicShareToken();
    return appRoot + (token ? '/api/public-board/' + encodeURIComponent(token) + '/files/' : '/api/files/') + value.slice(5);
  }
  return typeof value === 'string' && value.startsWith('data:') ? value : '';
}
// Uploads a file and returns its reference. On a shared board it counts against the owner's storage.
async function uploadFile(blob, type, { kind = 'attachment', board = null } = {}) {
  const query = '?kind=' + kind + (board && board.accessRole && board.accessRole !== 'owner' ? '&board=' + encodeURIComponent(board.id) : '');
  return (await api('/api/files' + query, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-type': type || 'application/octet-stream' }, body: blob })).ref;
}
const uid = prefix => prefix + '_' + Math.random().toString(36).slice(2, 9);
const initials = name => String(name || '').split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase() || 'YO';
const formatDate = value => value ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value)) : '';
const isOverdue = value => value && new Date(value) < new Date();
const isDueSoon = value => {
  if (!value) return false;
  // Overdue cards stay in the "Due soon" filter until they are marked complete or the date is removed.
  return new Date(value).getTime() - Date.now() <= 7 * 86400000;
};
const cardDueSoon = card => Boolean(card.due) && !card.dueComplete && isDueSoon(card.due);
const startOfDay = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
// "Today", "Tomorrow", "In 3 days", "2 days ago", or a short date further out; with the time when one was set.
function formatDue(card) {
  const date = new Date(card.due);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.round((startOfDay(date) - startOfDay(new Date())) / 86400000);
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : days > 1 && days < 7 ? 'In ' + days + ' days' : days < -1 && days > -7 ? -days + ' days ago' : formatDate(card.due);
  return card.dueHasTime ? day + ', ' + new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date) : day;
}
function fullDueDate(card) {
  const date = new Date(card.due);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', ...(card.dueHasTime ? { hour: 'numeric', minute: '2-digit' } : {}) }).format(date);
}
function dueBadge(card, className = 'card-stat due') {
  if (!card.due) return '';
  const status = card.dueComplete ? 'complete' : isOverdue(card.due) ? 'overdue' : cardDueSoon(card) && new Date(card.due) - Date.now() < 86400000 ? 'soon' : '';
  const label = status === 'complete' ? 'Complete' : status === 'overdue' ? 'Overdue' : 'Due';
  return '<span class="' + className + ' ' + status + '" title="' + esc(label + ': ' + fullDueDate(card)) + '">' + (card.dueComplete ? '✓ ' : '◷ ') + esc(formatDue(card)) + '</span>';
}
const toLocalTimeInput = value => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
};
const toLocalDateInput = value => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
};
const searchableCard = card => [card.title, card.description, ...(card.labels || []).map(label => label.name), ...(card.checklist || []).map(item => item.text), ...(card.comments || []).map(comment => comment.text)].join(' ').toLowerCase();
const wallpaperMap = {
  aurora: '#14383a',
  night: '#1b2444',
  sand: '#58433a',
  forest: '#16352b',
  ocean: '#12344a',
  plum: '#3a2440',
  graphite: '#262b33'
};
const wallpaperOptions = [
  { id: 'aurora', name: 'Aurora' }, { id: 'night', name: 'Night sky' }, { id: 'sand', name: 'Warm sand' }, { id: 'forest', name: 'Forest' },
  { id: 'ocean', name: 'Ocean' }, { id: 'plum', name: 'Plum' }, { id: 'graphite', name: 'Graphite' }
];
const themeOptions = [
  { id: 'system', name: 'Match system', preview: 'system' },
  { id: 'dark', name: 'Midnight', preview: 'midnight' },
  { id: 'light', name: 'Daylight', preview: 'daylight' },
  { id: 'violet', name: 'Violet hour', preview: 'violet' },
  { id: 'ember', name: 'Ember', preview: 'ember' },
  { id: 'forest', name: 'Forest', preview: 'forest' },
  { id: 'contrast', name: 'High contrast', preview: 'contrast' },
  { id: 'paper', name: 'Paper', preview: 'paper' },
  { id: 'mint', name: 'Mint', preview: 'mint' }
];
const themeColors = { dark: '#0e1524', light: '#eef3f8', violet: '#18152f', ember: '#211512', forest: '#10221e', contrast: '#06080c', paper: '#f5f1e8', mint: '#edf7f3' };
const lightThemeBackgrounds = { light: '#eef3f8', paper: '#f5f1e8', mint: '#edf7f3' };
const boardColorOptions = [
  { color: '#17b897', name: 'Teal' },
  { color: '#8f7aea', name: 'Violet' },
  { color: '#5494f5', name: 'Blue' },
  { color: '#f0ba41', name: 'Amber' },
  { color: '#4ac67a', name: 'Green' },
  { color: '#ef8354', name: 'Coral' },
  { color: '#d05a9d', name: 'Pink' },
  { color: '#64748b', name: 'Slate' },
  { color: '#e85d4a', name: 'Red' },
  { color: '#22b8cf', name: 'Cyan' },
  { color: '#6366f1', name: 'Indigo' },
  { color: '#84cc16', name: 'Lime' }
];
const labelColors = [
  { id: 'teal', name: 'Teal' }, { id: 'green', name: 'Green' }, { id: 'blue', name: 'Blue' }, { id: 'violet', name: 'Violet' },
  { id: 'pink', name: 'Pink' }, { id: 'red', name: 'Red' }, { id: 'amber', name: 'Amber' }, { id: 'slate', name: 'Slate' }
];
const boardTemplates = [
  { id: 'basic', name: 'Simple', description: 'To do, In progress, Done', lists: ['To do', 'In progress', 'Done'] },
  { id: 'kanban', name: 'Kanban', description: 'Backlog through review to done', lists: ['Backlog', 'To do', 'Doing', 'Review', 'Done'] },
  { id: 'weekly', name: 'Weekly plan', description: 'One list per weekday', lists: ['This week', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Done'] },
  { id: 'bugs', name: 'Bug triage', description: 'New reports to fixed', lists: ['New', 'Confirmed', 'In progress', 'Fixed', 'Won’t fix'] },
  { id: 'blank', name: 'Blank', description: 'Start with no lists', lists: [] }
];
// Shortcut hints show ⌘ on Apple devices and Ctrl elsewhere; both keys work everywhere.
const isApplePlatform = /mac|iphone|ipad|ipod/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '');
const modKey = isApplePlatform ? '⌘' : 'Ctrl';
const backupFormat = 'boardy-backup';
const backupVersion = 1;
// A backup holds its files inline, so it can be much larger than the workspace itself.
const maxBackupBytes = 80_000_000;
let state = { user: null, boards: [], theme: 'dark', wallpaper: 'aurora', sidebarCollapsed: false, boardId: null, view: 'board', query: '', onlyDue: false, onlyStarred: false, onlyMine: false, labelFilter: [], memberFilter: [] };
let modal = null;
let cardSaveStatus = 'Saved';
let saveTimer;
let dragState = null;
let columnDragState = null;
let dialogModel = null;
// The inline "Add a card" composer: which list it is open in, its draft, and lines waiting for a paste choice.
let composer = null;
let dialogReturnFocus = null;
let pendingInvitation = null;
let pendingInvitationToken = '';
let serverFeatures = { registration: true, demo: false, mail: false };

function slugifyBoardTitle(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'board';
}
function ensureBoardSlugs(boards) {
  const used = new Set();
  let changed = false;
  boards.forEach(board => {
    const base = slugifyBoardTitle(board.slug || board.title);
    let slug = base;
    let suffix = 2;
    while (used.has(slug)) slug = base + '-' + suffix++;
    if (board.slug !== slug) { board.slug = slug; changed = true; }
    used.add(slug);
  });
  return changed;
}
function routeBoardSlug() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const rootSegment = appRoot.slice(1);
  const rootIndex = rootSegment ? segments.indexOf(rootSegment) : -1;
  const raw = segments[rootIndex + 1] || (appRoot ? '' : segments[0] || '');
  try { return decodeURIComponent(raw).toLowerCase(); } catch { return raw.toLowerCase(); }
}
function publicShareToken() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const rootSegment = appRoot.slice(1);
  const rootIndex = rootSegment ? segments.indexOf(rootSegment) : -1;
  const marker = segments[rootIndex + 1] || '';
  if (!marker.startsWith('public-')) return '';
  try { return decodeURIComponent(marker.slice('public-'.length)); } catch { return marker.slice('public-'.length); }
}
function routeMarkerToken(prefix) {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const rootSegment = appRoot.slice(1);
  const rootIndex = rootSegment ? segments.indexOf(rootSegment) : -1;
  const marker = segments[rootIndex + 1] || '';
  if (!marker.startsWith(prefix)) return '';
  try { return decodeURIComponent(marker.slice(prefix.length)); } catch { return marker.slice(prefix.length); }
}
function invitationToken() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const rootSegment = appRoot.slice(1);
  const rootIndex = rootSegment ? segments.indexOf(rootSegment) : -1;
  const marker = segments[rootIndex + 1] || '';
  if (!marker.startsWith('invite-')) return '';
  try { return decodeURIComponent(marker.slice('invite-'.length)); } catch { return marker.slice('invite-'.length); }
}
function boardSlug(board) { return board.slug || slugifyBoardTitle(board.title); }
function boardUrl(board) { return (appRoot || '') + '/' + encodeURIComponent(boardSlug(board)); }
function publicBoardUrl(board) { return (appRoot || '') + '/public-' + encodeURIComponent(board.publicShare.token); }
function workspaceUrl() { return appRoot || '/'; }
// An open card is reflected in the address as ?card=<id>, so it can be linked to and the Back
// button closes it. A query string keeps the page's relative asset URLs working.
function cardUrl(board, cardId) { return boardUrl(board) + '?card=' + encodeURIComponent(cardId); }
function routeCardId() { try { return new URLSearchParams(window.location.search).get('card') || ''; } catch { return ''; } }
let cardHistoryPushed = false;
let ignoreNextPopstate = false;
function openCardModal(modelOrNull) {
  for (let item = modelOrNull; item; item = item.previousModal) if (item.type === 'card') return item;
  return null;
}
function syncCardUrl() {
  if (!state.user) return;
  const open = openCardModal(modal);
  const board = currentBoard();
  const current = routeCardId();
  if (open && board) {
    if (current === open.cardId) return;
    window.history.pushState({ card: open.cardId }, '', cardUrl(board, open.cardId));
    cardHistoryPushed = true;
    return;
  }
  if (!current) return;
  if (cardHistoryPushed) { cardHistoryPushed = false; ignoreNextPopstate = true; window.history.back(); return; }
  window.history.replaceState({}, '', window.location.pathname);
}
// Opens the card named in the address, if it is on the current board.
function openRoutedCard() {
  const cardId = routeCardId();
  if (!cardId || !state.user) return;
  const board = currentBoard();
  const list = board && board.lists.find(item => (item.cards || []).some(card => card.id === cardId));
  if (!list) { window.history.replaceState({}, '', window.location.pathname); return notify('That card is no longer on this board'); }
  cardHistoryPushed = false;
  openCard(cardId, list.id);
}
function updateBoardUrl(board, replace = false) {
  const next = board ? boardUrl(board) : workspaceUrl();
  if (window.location.pathname !== next) window.history[replace ? 'replaceState' : 'pushState']({}, '', next);
}
function rememberBoard(board) {
  if (!board || !state.user) return;
  try { window.localStorage.setItem('boardy:last-board:' + state.user.id, board.id); } catch {}
}
// Collapsed columns are a personal view preference, so they live in this browser, not the board.
function collapsedLists() {
  try { return new Set(JSON.parse(window.localStorage.getItem('boardy:collapsed-lists:' + state.user?.id) || '[]')); } catch { return new Set(); }
}
function setListCollapsed(listId, collapsed) {
  const ids = collapsedLists();
  if (collapsed) ids.add(listId); else ids.delete(listId);
  try { window.localStorage.setItem('boardy:collapsed-lists:' + state.user?.id, JSON.stringify([...ids].slice(-500))); } catch {}
}
function rememberedBoardId(userId) {
  try { return window.localStorage.getItem('boardy:last-board:' + userId); } catch { return null; }
}

async function api(path, options = {}) {
  const response = await fetch(appRoot + path, { headers: { 'content-type': 'application/json', ...(options.headers || {}) }, ...options });
  const body = await response.json().catch(() => ({}));
  if (body && body.features && typeof body.features === 'object') serverFeatures = { ...serverFeatures, ...body.features };
  if (!response.ok) throw Object.assign(new Error(body.error || 'Something went wrong'), { status: response.status });
  return body;
}
// Toasts stack at the bottom of the page, outside #app so re-rendering the board keeps them.
// A new plain message replaces the previous plain one, while toasts with an action such as
// Undo stay until they expire, so a later message can't take the Undo away.
const maxToasts = 3;
function toastStack() {
  let stack = document.getElementById('toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toast-stack';
    stack.className = 'toast-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }
  return stack;
}
function dismissToast(toast) {
  if (!toast || toast.classList.contains('is-leaving')) return;
  clearTimeout(toast._timer);
  toast.classList.add('is-leaving');
  toast.classList.remove('show');
  setTimeout(() => toast.remove(), 250);
}
function scheduleToast(toast) {
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => dismissToast(toast), toast._duration);
}
function notify(message, options = {}) {
  const stack = toastStack();
  const hasAction = Boolean(options.actionLabel);
  if (!hasAction) stack.querySelectorAll('.toast:not(.has-action)').forEach(dismissToast);
  const toast = document.createElement('div');
  toast.className = 'toast' + (hasAction ? ' has-action' : '');
  toast.append(document.createTextNode(message));
  if (hasAction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = options.actionLabel;
    button.addEventListener('click', () => { dismissToast(toast); options.onAction(); });
    toast.append(' ', button);
  }
  toast._duration = hasAction ? 6000 : 2400;
  // Hovering or focusing a toast keeps it open.
  toast.addEventListener('mouseenter', () => clearTimeout(toast._timer));
  toast.addEventListener('mouseleave', () => scheduleToast(toast));
  toast.addEventListener('focusin', () => clearTimeout(toast._timer));
  toast.addEventListener('focusout', () => scheduleToast(toast));
  stack.appendChild(toast);
  const visible = [...stack.querySelectorAll('.toast:not(.is-leaving)')];
  visible.slice(0, Math.max(0, visible.length - maxToasts)).forEach(dismissToast);
  requestAnimationFrame(() => toast.classList.add('show'));
  scheduleToast(toast);
}
function setCardSaveStatus(status) {
  cardSaveStatus = status;
  const statusElement = $('.card-save-status');
  if (statusElement) {
    statusElement.textContent = status;
    statusElement.dataset.state = status === 'Saved' ? 'saved' : status === 'Not saved' ? 'error' : 'saving';
  }
}
function firstActiveBoard() { return state.boards.find(board => !board.archived); }
function currentBoard() { return state.boards.find(board => board.id === state.boardId && !board.archived) || firstActiveBoard(); }
function boardRole(board = currentBoard()) { return board?.accessRole || 'owner'; }
function canEditBoard(board = currentBoard()) { return boardRole(board) !== 'viewer'; }
function canManageBoard(board = currentBoard()) { return boardRole(board) === 'owner'; }
const liveCards = list => (list.cards || []).filter(card => !card.archived);
function allCards(board = currentBoard()) { return (board && board.lists || []).flatMap(list => liveCards(list).map(card => ({ card, list }))); }
// Seeded boards assign "member_you", which stands for the board owner.
function cardMemberIds(card, board) {
  const owner = (board?.members || []).find(member => member.role === 'owner');
  return (card.members || []).map(id => id === 'member_you' ? (owner?.id || board?.ownerId || state.user?.id) : id);
}
function isAssignedToMe(card, board) { return Boolean(state.user) && cardMemberIds(card, board).includes(state.user.id); }
function boardFilterCount() { return state.labelFilter.length + state.memberFilter.length; }
function cardMatchesBoardFilters(card, board) {
  if (state.onlyMine && !isAssignedToMe(card, board)) return false;
  if (state.labelFilter.length && !(card.labels || []).some(label => state.labelFilter.includes(String(label.name || '').trim().toLowerCase()))) return false;
  if (state.memberFilter.length && !cardMemberIds(card, board).some(id => state.memberFilter.includes(id))) return false;
  return true;
}
function boardLabels(board = currentBoard(), includeArchived = false) {
  const byName = new Map();
  (board?.lists || []).flatMap(list => includeArchived ? (list.cards || []) : liveCards(list)).flatMap(card => card.labels || []).forEach(label => {
    const key = String(label.name || '').trim().toLowerCase();
    if (!key) return;
    if (!byName.has(key)) byName.set(key, { key, name: String(label.name).trim(), color: label.color || 'teal', count: 0 });
    byName.get(key).count += 1;
  });
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
// A card's cover is its first image attachment unless the cover has been hidden.
function cardCover(card) {
  if (card.hideCover) return null;
  return (card.attachments || []).find(isImageAttachment) || null;
}
function archivedCards(board = currentBoard()) { return (board && board.lists || []).flatMap(list => (list.cards || []).filter(card => card.archived).map(card => ({ card, list }))); }
function moveCard(cardId, fromListId, toListId, targetCardId = null, placeAfter = false) {
  const board = currentBoard();
  if (!canEditBoard(board)) return false;
  const from = board.lists.find(list => list.id === fromListId);
  const to = board.lists.find(list => list.id === toListId);
  const index = from && from.cards.findIndex(card => card.id === cardId);
  if (!from || !to || index < 0) return false;
  const card = from.cards.splice(index, 1)[0];
  let targetIndex = targetCardId ? to.cards.findIndex(item => item.id === targetCardId) : -1;
  if (targetIndex < 0) to.cards.push(card);
  else to.cards.splice(targetIndex + (placeAfter ? 1 : 0), 0, card);
  persist();
  renderBoardOnly();
  return true;
}
function cardDropPosition(column, clientY) {
  const cards = [...column.querySelectorAll('.card[draggable="true"]')].filter(card => !dragState || card.dataset.id !== dragState.cardId);
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return { targetCardId: card.dataset.id, placeAfter: false };
  }
  return { targetCardId: cards.length ? cards[cards.length - 1].dataset.id : null, placeAfter: true };
}
function moveList(listId, targetListId, placeAfter = false) {
  const board = currentBoard();
  if (!canEditBoard(board)) return false;
  const sourceIndex = board.lists.findIndex(list => list.id === listId);
  if (sourceIndex < 0 || listId === targetListId) return false;
  const list = board.lists.splice(sourceIndex, 1)[0];
  const targetIndex = board.lists.findIndex(item => item.id === targetListId);
  if (targetIndex < 0) { board.lists.push(list); }
  else board.lists.splice(targetIndex + (placeAfter ? 1 : 0), 0, list);
  persist();
  renderBoardOnly();
  return true;
}
// "Match system" follows the operating system's light or dark preference.
const systemDarkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function effectiveTheme() { return state.theme === 'system' ? (systemDarkQuery && !systemDarkQuery.matches ? 'light' : 'dark') : state.theme; }
systemDarkQuery?.addEventListener?.('change', () => { if (state.theme === 'system') setPreferences(); });
function setPreferences() {
  const theme = effectiveTheme();
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=\"theme-color\"]')?.setAttribute('content', themeColors[theme] || themeColors.dark);
  const background = isImageValue(state.wallpaper) ? 'url(\"' + fileSrc(state.wallpaper) + '\")' : (lightThemeBackgrounds[theme] || wallpaperMap[state.wallpaper] || wallpaperMap.aurora);
  document.documentElement.style.setProperty('--wallpaper', background);
}
const maxBoardChars = 2_000_000; // the server's limit on the text of your own boards
const keepaliveLimitBytes = 60_000;
const saveRetryDelays = [1000, 3000, 10000];
let saveInFlight = false;
let saveQueued = false;
let saveRetry = 0;
let refreshInFlight = false;
const deletedBoardIds = new Set();

function workspacePayload() {
  return JSON.stringify({ boards: state.boards, deletedBoardIds: [...deletedBoardIds], theme: state.theme, wallpaper: state.wallpaper, sidebarCollapsed: state.sidebarCollapsed });
}
function workspaceFits() { return JSON.stringify(state.boards.filter(board => boardRole(board) === 'owner')).length <= maxBoardChars; }
function persist() {
  clearTimeout(saveTimer);
  const openCard = modal && openCardModal(modal);
  if (openCard && state.user) { const edited = findCardById(currentBoard()?.id, openCard.cardId); if (edited) edited.updatedAt = new Date().toISOString(); }
  if (modal?.type === 'card') setCardSaveStatus('Saving…');
  saveTimer = setTimeout(runSave, 350);
}
// Marks a reload the page does by itself, so it does not count as someone using Boardy.
const backgroundHeaders = { 'x-boardy-background': '1' };
// The last version of each board the server confirmed. When a save conflicts, the changes made
// since then are replayed on top of the newer server copy instead of being dropped.
const serverBoards = new Map();
function rememberServerBoards(boards, ids = null) {
  for (const board of boards || []) if (!ids || ids.has(board.id)) serverBoards.set(board.id, JSON.stringify(board));
}
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function itemKey(item) { return item && typeof item === 'object' && item.id ? 'id:' + item.id : 'json:' + JSON.stringify(item); }
// Three-way merge of an array: local additions and deletions are applied to the remote order,
// and items edited locally (matched by id) replace their remote copy.
function mergeItems(base = [], local = [], remote = []) {
  const baseKeys = new Map(base.map(item => [itemKey(item), item]));
  const localKeys = new Map(local.map(item => [itemKey(item), item]));
  const result = remote.filter(item => !(baseKeys.has(itemKey(item)) && !localKeys.has(itemKey(item)))).map(item => {
    const key = itemKey(item);
    const mine = localKeys.get(key);
    return mine && key.startsWith('id:') && !sameValue(mine, baseKeys.get(key)) ? mergeFields(baseKeys.get(key) || {}, mine, item) : item;
  });
  local.forEach((item, index) => {
    const key = itemKey(item);
    if (baseKeys.has(key) || result.some(entry => itemKey(entry) === key)) return;
    // Items added at the end (new comments, attachments) stay after everything added elsewhere.
    const trailing = local.slice(index + 1).every(entry => !baseKeys.has(itemKey(entry)));
    const before = index ? result.findIndex(entry => itemKey(entry) === itemKey(local[index - 1])) : -1;
    result.splice(trailing ? result.length : index === 0 ? 0 : before >= 0 ? before + 1 : result.length, 0, item);
  });
  return result;
}
function mergeFields(base, local, remote, skip = []) {
  const merged = { ...remote };
  for (const key of new Set([...Object.keys(base || {}), ...Object.keys(local || {})])) {
    if (skip.includes(key) || sameValue(local[key], base?.[key])) continue;
    if (local[key] === undefined) delete merged[key];
    else if (Array.isArray(local[key]) && local[key].every(item => item && typeof item === 'object')) merged[key] = mergeItems(base?.[key] || [], local[key], remote?.[key] || []);
    else merged[key] = local[key];
  }
  return merged;
}
function mergeBoard(base, local, remote) {
  const merged = mergeFields(base, local, remote, ['lists', 'rev', 'members', 'publicShare', 'id']);
  const lists = (remote.lists || []).map(list => ({ ...list, cards: [...(list.cards || [])] }));
  const baseLists = new Map((base.lists || []).map(list => [list.id, list]));
  const localLists = new Map((local.lists || []).map(list => [list.id, list]));
  // Lists: deletions, renames and limits, then lists added here.
  for (let index = lists.length - 1; index >= 0; index -= 1) {
    const list = lists[index];
    if (baseLists.has(list.id) && !localLists.has(list.id)) lists.splice(index, 1);
    else if (localLists.has(list.id) && baseLists.has(list.id)) lists[index] = { ...mergeFields(baseLists.get(list.id), localLists.get(list.id), list, ['cards']), cards: list.cards };
  }
  (local.lists || []).forEach((list, index) => {
    if (baseLists.has(list.id) || lists.some(entry => entry.id === list.id)) return;
    const before = index ? lists.findIndex(entry => entry.id === local.lists[index - 1].id) : -1;
    lists.splice(index === 0 ? 0 : before >= 0 ? before + 1 : lists.length, 0, { ...list, cards: [] });
  });
  // Cards are matched by id across lists, so moves made here are kept.
  const where = board => { const map = new Map(); (board.lists || []).forEach(list => (list.cards || []).forEach((card, index) => map.set(card.id, { card, listId: list.id, previous: index ? list.cards[index - 1].id : null }))); return map; };
  const baseCards = where(base), localCards = where(local);
  const find = id => { for (const list of lists) { const index = list.cards.findIndex(card => card.id === id); if (index >= 0) return { list, index }; } return null; };
  for (const [id] of baseCards) if (!localCards.has(id)) { const found = find(id); if (found) found.list.cards.splice(found.index, 1); }
  for (const list of local.lists || []) for (const card of list.cards || []) {
    const mine = localCards.get(card.id);
    const original = baseCards.get(card.id);
    const found = find(card.id);
    if (original && original.listId === mine.listId && original.previous === mine.previous && sameValue(original.card, card)) continue;
    let next = found ? found.list.cards[found.index] : null;
    if (original && !sameValue(original.card, card)) next = mergeFields(original.card, card, next || original.card);
    if (!next) next = card;
    const moved = !original || original.listId !== mine.listId || original.previous !== mine.previous || !found;
    if (!moved) { found.list.cards[found.index] = next; continue; }
    if (found) found.list.cards.splice(found.index, 1);
    const target = lists.find(entry => entry.id === mine.listId) || lists[0];
    if (!target) continue;
    const after = mine.previous ? target.cards.findIndex(entry => entry.id === mine.previous) : -1;
    target.cards.splice(mine.previous ? (after >= 0 ? after + 1 : target.cards.length) : 0, 0, next);
  }
  merged.lists = lists;
  merged.rev = remote.rev;
  return merged;
}
let conflictRetries = 0;
async function resolveConflicts(ids) {
  let session;
  try { session = await api('/api/session', { headers: backgroundHeaders }); } catch (error) { if (error.status === 401) return handleSessionExpired(); return refreshWorkspace({ force: true, message: 'Boardy loaded newer changes made elsewhere. Check that your last edit is still there.' }); }
  if (!session.user) return handleSessionExpired();
  conflictRetries += 1;
  if (conflictRetries > 3) { conflictRetries = 0; return refreshWorkspace({ force: true, message: 'Boardy loaded newer changes made elsewhere. Check that your last edit is still there.' }); }
  let merged = 0;
  for (const id of ids) {
    const remote = (session.data.boards || []).find(board => board.id === id);
    const index = state.boards.findIndex(board => board.id === id);
    if (!remote || index < 0) continue;
    const base = serverBoards.has(id) ? JSON.parse(serverBoards.get(id)) : remote;
    state.boards[index] = mergeBoard(base, state.boards[index], remote);
    serverBoards.set(id, JSON.stringify(remote));
    merged += 1;
  }
  ensureBoardSlugs(state.boards);
  const keptModal = modal;
  const restoreScroll = captureScroll();
  renderApp();
  modal = keptModal;
  if (modal && openCardModal(modal) && !findCardById(currentBoard()?.id, openCardModal(modal).cardId)) modal = null;
  renderModal();
  restoreScroll();
  if (merged) { persist(); notify('Your changes were combined with newer changes made elsewhere'); }
}
function applySavedRevisions(revs = {}) {
  state.boards.forEach(board => { if (Number.isInteger(revs[board.id])) board.rev = revs[board.id]; });
}
async function runSave(options = {}) {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!state.user) return;
  if (saveInFlight) { saveQueued = true; return; }
  saveInFlight = true;
  const sentDeletions = [...deletedBoardIds];
  const body = workspacePayload();
  const sentBoards = JSON.parse(body).boards;
  let result;
  let failure;
  try { result = await api('/api/data', { method: 'PUT', body, keepalive: Boolean(options.keepalive) && body.length < keepaliveLimitBytes }); }
  catch (error) { failure = error; }
  saveInFlight = false;
  if (result) {
    saveRetry = 0;
    sentDeletions.forEach(id => deletedBoardIds.delete(id));
    applySavedRevisions(result.revs);
    const conflicted = new Set(result.conflicts || []);
    sentBoards.forEach(board => { if (Number.isInteger(result.revs?.[board.id])) board.rev = result.revs[board.id]; });
    rememberServerBoards(sentBoards.filter(board => !conflicted.has(board.id)));
    if (conflicted.size) {
      saveQueued = false;
      return resolveConflicts([...conflicted]);
    }
    conflictRetries = 0;
    if (saveQueued) { saveQueued = false; return runSave(); }
    if (!saveTimer && modal?.type === 'card') setCardSaveStatus('Saved');
    return;
  }
  if (failure.status === 401) return handleSessionExpired();
  if (modal?.type === 'card') setCardSaveStatus('Not saved');
  if (saveQueued) { saveQueued = false; return runSave(); }
  if (failure.status !== 400 && failure.status !== 413 && saveRetry < saveRetryDelays.length) {
    if (!saveTimer) saveTimer = setTimeout(runSave, saveRetryDelays[saveRetry]);
    saveRetry += 1;
    notify('Could not save your changes. Retrying…');
  } else {
    saveRetry = 0;
    notify(failure.message);
  }
}
function flushPendingSave() {
  if (saveTimer && state.user) runSave({ keepalive: true });
}
// Reloads the workspace when another tab, a collaborator, or the browser extension changed it.
// Unless forced, it only fetches the full workspace when a board revision differs, and never
// while local edits are waiting to be saved.
const backgroundRefreshMs = 25_000;
const refreshKeptModals = ['card', 'settings', 'board-settings', 'archived-boards', 'share', 'shortcuts'];
// A background refresh re-renders the board, so it waits while someone is typing, dragging,
// adding cards or using a short-lived dialog.
function userIsBusy() {
  if (dragState || composer) return true;
  if (modal && !refreshKeptModals.includes(modal.type)) return true;
  const active = document.activeElement;
  if (active && (active.matches('input, textarea, select') || active.isContentEditable)) return true;
  return [...document.querySelectorAll('#comment-input, .comment-edit-input')].some(input => input.value.trim());
}
function captureScroll() {
  const positions = [];
  document.querySelectorAll('.board-scroll, .sidebar, .overview-scroll, .modal, [data-list] .column-cards').forEach(element => {
    if (element.scrollTop || element.scrollLeft) positions.push({ selector: element.closest('[data-list]') ? '[data-list="' + CSS.escape(element.closest('[data-list]').dataset.list) + '"] .column-cards' : '.' + [...element.classList][0], top: element.scrollTop, left: element.scrollLeft });
  });
  return () => positions.forEach(position => { const element = $(position.selector); if (element) { element.scrollTop = position.top; element.scrollLeft = position.left; } });
}
async function refreshWorkspace({ force = false, message = '', background = false } = {}) {
  if (!state.user || refreshInFlight) return;
  if (!force && (saveTimer || saveInFlight)) return;
  if (background && (document.visibilityState !== 'visible' || userIsBusy())) return;
  refreshInFlight = true;
  try {
    if (!force) {
      const { revs } = await api('/api/revisions');
      const local = Object.fromEntries(state.boards.map(board => [board.id, board.rev || 0]));
      const remoteIds = Object.keys(revs);
      if (remoteIds.length === Object.keys(local).length && remoteIds.every(id => local[id] === revs[id])) return;
    }
    const result = await api('/api/session', { headers: backgroundHeaders });
    if (!result.user) return handleSessionExpired();
    if (!force && (saveTimer || saveInFlight)) return;
    if (background && userIsBusy()) return;
    const keptModal = modal && refreshKeptModals.includes(modal.type) ? modal : null;
    const restoreScroll = captureScroll();
    applySession(result);
    modal = keptModal;
    dialogModel = null;
    if (modal) renderModal();
    restoreScroll();
    if (message) notify(message);
  } catch (error) {
    if (error.status === 401) handleSessionExpired();
  } finally {
    refreshInFlight = false;
  }
}
function resetClientState() {
  clearTimeout(saveTimer);
  saveTimer = null;
  saveQueued = false;
  saveRetry = 0;
  deletedBoardIds.clear();
  serverBoards.clear();
  modal = null;
  dialogModel = null;
  dialogReturnFocus = null;
  state = { user: null, boards: [], theme: state.theme, wallpaper: state.wallpaper, sidebarCollapsed: false, boardId: null, view: 'board', query: '', onlyDue: false, onlyStarred: false, onlyMine: false, labelFilter: [], memberFilter: [] };
}
function handleSessionExpired() {
  resetClientState();
  renderAuth('login', 'Your session expired. Sign in again to keep working. Your most recent change may not have been saved.');
}
async function logout() {
  if (saveTimer) await runSave();
  try { await api('/api/logout', { method: 'POST', body: '{}' }); } catch {}
  resetClientState();
  updateBoardUrl(null, true);
  renderAuth();
}
function applySession(result) {
  const boards = result.data.boards || [];
  const slugsChanged = ensureBoardSlugs(boards);
  const routeBoard = boards.find(board => !board.archived && boardSlug(board) === routeBoardSlug());
  const remembered = rememberedBoardId(result.user.id);
  const selected = routeBoard || boards.find(board => !board.archived && board.id === remembered) || boards.find(board => !board.archived) || boards[0];
  state = { ...state, ...result.data, boards, user: result.user, boardId: selected?.id || null };
  serverBoards.clear();
  rememberServerBoards(boards);
  if (selected && !selected.archived) rememberBoard(selected);
  if (selected && !selected.archived && !pendingInvitationToken && routeBoardSlug() !== boardSlug(selected)) updateBoardUrl(selected, true);
  setPreferences();
  renderApp();
  if (slugsChanged) persist();
}

async function finishAuthentication(result) {
  applySession(result);
  if (!pendingInvitationToken) return openRoutedCard();
  try {
    const accepted = await api('/api/invitations/' + encodeURIComponent(pendingInvitationToken), { method: 'POST', body: '{}' });
    const refreshed = await api('/api/session');
    pendingInvitation = null;
    pendingInvitationToken = '';
    applySession(refreshed);
    const invitedBoard = state.boards.find(board => board.id === accepted.boardId);
    if (invitedBoard) { state.boardId = invitedBoard.id; state.view = 'board'; rememberBoard(invitedBoard); updateBoardUrl(invitedBoard, true); renderApp(); }
    notify('You joined ' + (invitedBoard ? invitedBoard.title : 'the board'));
  } catch (error) { notify(error.message); }
}
const invitationNote = invitation => invitation ? '<div class="invite-auth-note"><strong>Board invitation</strong><span>' + esc(invitation.ownerName) + ' invited you to join “' + esc(invitation.boardTitle) + '”. Sign in as ' + esc(invitation.email) + ' to accept.</span></div>' : '';
const authBrand = '<div class="auth-brand"><span class="brand-mark"><span></span><span></span></span>Boardy</div>';
const demoButton = invitation => serverFeatures.demo && !invitation ? '<button class="demo-btn" id="demo-login" type="button">Open the demo workspace</button>' : '';

function signInCard(mode, error, invitation) {
  const register = mode === 'register';
  const nameField = register ? '<div class="field"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" placeholder="Alex Morgan" required /></div>' : '';
  return '<div class="auth-card">' + authBrand + '<h2>' + (register ? 'Create your workspace' : 'Welcome to Boardy') + '</h2><p>' + (register ? 'Your next clear step starts here.' : 'Sign in to your workspace or create an account to get started.') + '</p>'
    + invitationNote(invitation)
    + (error ? '<div class="form-error" role="alert">' + esc(error) + '</div>' : '')
    + '<form id="auth-form">' + nameField + '<div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" placeholder="you@company.com" required' + (invitation ? ' value="' + esc(invitation.email) + '" readonly' : '') + ' /></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="' + (register ? 'new-password' : 'current-password') + '" placeholder="At least 8 characters" required /></div>'
    + (register || !serverFeatures.mail ? '' : '<button type="button" class="auth-link forgot-link" id="forgot-password">Forgot your password?</button>')
    + '<button class="primary-btn auth-submit" type="submit">' + (register ? 'Create account' : 'Sign in') + '</button></form>'
    + '<div class="auth-switch">' + (!serverFeatures.registration && !invitation ? 'New here? Ask the person who runs this Boardy server for an invitation.' : (register ? 'Already have an account?' : 'New to Boardy?') + ' <button id="auth-toggle" type="button">' + (register ? 'Sign in' : 'Create an account') + '</button>') + '</div>'
    + demoButton(invitation) + '</div>';
}
// Signed-out visitors get the product page with the sign-in card on it.
function renderAuth(mode = 'login', error = '', invitation = pendingInvitation) {
  document.title = 'Boardy — Make space for good work';
  renderLanding($('#app'), signInCard(mode, error, invitation));
  // On a phone the card sits below the headline: bring an error into view.
  if (error) $('.auth-card .form-error')?.scrollIntoView({ block: 'nearest' });
  $('#demo-login')?.addEventListener('click', async () => {
    try { await finishAuthentication(await api('/api/demo', { method: 'POST', body: '{}' })); }
    catch (err) { renderAuth(mode, err.message, invitation); }
  });
  $('#auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const register = mode === 'register';
    if (register && pendingInvitationToken) values.inviteToken = pendingInvitationToken;
    try { await finishAuthentication(await api(register ? '/api/register' : '/api/login', { method: 'POST', body: JSON.stringify(values) })); }
    catch (err) { renderAuth(mode, err.message, invitation); }
  });
  $('#auth-toggle')?.addEventListener('click', () => renderAuth(mode === 'register' ? 'login' : 'register', '', invitation));
  $('#forgot-password')?.addEventListener('click', () => renderForgotPassword($('#email').value));
}

function renderAuthCard(heading, copy, inner) {
  document.title = 'Boardy';
  $('#app').innerHTML = '<div class="auth-shell auth-shell--single"><section class="auth-panel"><div class="auth-card"><div class="auth-brand"><span class="brand-mark"><span></span><span></span></span>Boardy</div><h2>' + esc(heading) + '</h2><p>' + esc(copy) + '</p>' + inner + '</div></section></div>';
}
function renderForgotPassword(email = '', sent = false, error = '') {
  if (sent) {
    renderAuthCard('Check your email', 'If an account uses ' + email + ', we sent it a link to reset the password. The link works for one hour.', '<button class="primary-btn auth-submit" id="back-to-login" type="button">Back to sign in</button><p class="auth-footnote">No email? Check spam, or ask whoever runs this Boardy server to confirm email delivery is set up.</p>');
    $('#back-to-login').addEventListener('click', () => renderAuth());
    return;
  }
  renderAuthCard('Reset your password', 'Enter the email address you use for Boardy and we’ll send you a reset link.', (error ? '<div class="form-error">' + esc(error) + '</div>' : '') + '<form id="forgot-form"><div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" placeholder="you@company.com" required value="' + esc(email) + '" /></div><button class="primary-btn auth-submit" type="submit">Send reset link</button></form><div class="auth-switch">Remembered it? <button id="auth-toggle" type="button">Sign in</button></div>');
  $('#auth-toggle').addEventListener('click', () => renderAuth());
  $('#forgot-form').addEventListener('submit', async event => {
    event.preventDefault();
    const value = $('#email').value.trim();
    event.currentTarget.querySelector('button[type="submit"]').disabled = true;
    try { await api('/api/password-reset', { method: 'POST', body: JSON.stringify({ email: value, appPath: appRoot }) }); renderForgotPassword(value, true); }
    catch (error) { renderForgotPassword(value, false, error.message); }
  });
  $('#email').focus();
}
async function bootPasswordReset(token) {
  let email = '';
  try { email = (await api('/api/password-reset/' + encodeURIComponent(token))).email; }
  catch (error) {
    renderAuthCard('This link can’t be used', error.message, '<button class="primary-btn auth-submit" id="request-new-link" type="button">Ask for a new link</button>');
    $('#request-new-link').addEventListener('click', () => { window.history.replaceState({}, '', workspaceUrl()); renderForgotPassword(); });
    return;
  }
  const render = (error = '') => {
    renderAuthCard('Choose a new password', 'For ' + email + '. You’ll be signed out everywhere else.', (error ? '<div class="form-error">' + esc(error) + '</div>' : '') + '<form id="reset-form"><input type="email" autocomplete="username" value="' + esc(email) + '" hidden readonly /><div class="field"><label for="password">New password</label><input id="password" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required /></div><div class="field"><label for="password-confirm">Confirm new password</label><input id="password-confirm" type="password" autocomplete="new-password" minlength="8" required /></div><button class="primary-btn auth-submit" type="submit">Save password and sign in</button></form>');
    $('#reset-form').addEventListener('submit', async event => {
      event.preventDefault();
      if ($('#password').value !== $('#password-confirm').value) return render('The passwords don’t match.');
      try {
        const result = await api('/api/password-reset/' + encodeURIComponent(token), { method: 'POST', body: JSON.stringify({ password: $('#password').value }) });
        window.history.replaceState({}, '', workspaceUrl());
        applySession(result);
        notify('Password updated');
      } catch (error) { render(error.message); }
    });
    $('#password').focus();
  };
  render();
}

function applyBoardBackground(board = currentBoard()) {
  const shell = $('.main-shell');
  if (!shell) return;
  const image = isImageValue(board && board.background) ? 'url("' + fileSrc(board.background) + '")' : '';
  shell.style.backgroundImage = image;
  shell.classList.toggle('has-board-background', Boolean(image));
}

function safePublicColor(value) { return /^#[0-9a-f]{3,8}$/i.test(String(value || '')) ? value : '#17b897'; }
function renderPublicCard(card) {
  const labels = (card.labels || []).map(label => '<span class="label ' + esc(label.color || '') + '">' + esc(label.name) + '</span>').join('');
  const checklist = card.checklist || [];
  const done = checklist.filter(item => item.done).length;
  const checklistMarkup = checklist.length ? '<div class="public-checklist"><div><strong>Checklist</strong><span>' + done + '/' + checklist.length + '</span></div>' + checklist.map(item => '<div class="public-check-item ' + (item.done ? 'done' : '') + '"><span>' + (item.done ? '✓' : '') + '</span>' + esc(item.text) + '</div>').join('') + '</div>' : '';
  const attachments = (card.attachments || []).filter(item => item.data || item.name).map(item => isImageAttachment(item) ? '<a class="public-attachment public-attachment-image" href="' + esc(fileSrc(item.data)) + '" target="_blank" rel="noopener noreferrer"><img src="' + esc(fileSrc(item.data)) + '" alt="' + esc(item.name) + '" /><span>' + esc(item.name) + '</span></a>' : '<div class="public-attachment"><span>⌕</span><span>' + esc(item.name) + '</span></div>').join('');
  const comments = (card.comments || []).map(comment => '<div class="public-comment"><div><strong>' + esc(comment.author) + '</strong><time>' + esc(formatDate(comment.time)) + '</time></div><div class="markdown">' + renderMarkdown(comment.text) + '</div></div>').join('');
  return '<article class="public-card"><div class="public-card-head"><h3>' + esc(card.title) + '</h3>' + dueBadge(card, 'public-card-due') + '</div>' + (labels ? '<div class="labels">' + labels + '</div>' : '') + (card.description ? '<div class="public-card-description markdown">' + renderMarkdown(card.description) + '</div>' : '') + (checklistMarkup || '') + (attachments ? '<div class="public-card-section"><strong>Attachments</strong><div class="public-attachments">' + attachments + '</div></div>' : '') + (comments ? '<div class="public-card-section"><strong>Activity</strong>' + comments + '</div>' : '') + '</article>';
}
function renderPublicBoard(board) {
  const lists = (board.lists || []).map(list => '<section class="public-column"><header><h2>' + esc(list.title) + '</h2><span>' + liveCards(list).length + '</span></header>' + (liveCards(list).length ? liveCards(list).map(renderPublicCard).join('') : '<div class="public-empty">Nothing here yet</div>') + '</section>').join('');
  const description = board.description ? '<div class="public-board-description markdown">' + renderMarkdown(board.description) + '</div>' : '';
  $('#app').innerHTML = '<div class="public-shell"><header class="public-topbar"><a class="public-brand" href="' + esc(workspaceUrl()) + '"><span class="brand-mark"><span></span><span></span></span><span>Boardy</span></a><span class="public-readonly">Read-only public board</span></header><main class="public-board"><section class="public-board-head"><div><div class="public-title-line"><span class="public-board-color" style="background:' + esc(safePublicColor(board.color)) + '"></span><h1>' + esc(board.title) + '</h1></div>' + description + '</div><span class="public-access-note">Anyone with this link can view this board</span></section><div class="public-columns">' + lists + '</div></main></div>';
  const shell = $('.public-shell');
  if (isImageValue(board.background)) {
    shell.style.backgroundImage = 'url("' + fileSrc(board.background) + '")';
    shell.classList.add('has-public-background');
  }
  document.title = board.title + ' · Boardy';
}

function syncBoardAccessUI(board) {
  const owner = canManageBoard(board);
  const editable = canEditBoard(board);
  document.querySelectorAll('#board-nav .board-nav[data-id]').forEach(item => {
    const itemBoard = state.boards.find(candidate => candidate.id === item.dataset.id);
    if (!itemBoard || itemBoard.accessRole === 'owner') return;
    const color = item.querySelector('.board-color-button');
    color?.removeAttribute('data-action');
    color?.removeAttribute('role');
    color?.removeAttribute('tabindex');
    if (!item.querySelector('.shared-board-mark')) item.insertAdjacentHTML('beforeend', '<span class="shared-board-mark" title="Shared with you" aria-label="Shared with you">↗</span>');
  });
  const memberNames = (board.members || []).map(member => member.name).filter(Boolean).slice(0, 5);
  const access = '<div class="board-access-summary"><div class="board-member-avatars">' + (board.members || []).slice(0, 5).map(member => '<span class="avatar" title="' + esc(member.name || 'Board member') + '">' + esc(member.initials || initials(member.name)) + '</span>').join('') + '</div><span>' + (memberNames.length ? memberNames.join(', ') : 'No other members yet') + '</span></div>';
  if (!owner || (board.members || []).length > 1) $('.board-subtitle')?.insertAdjacentHTML('afterend', access);
  if (owner) return;
  const colorButton = document.querySelector('.board-title-line [data-action="change-board-color"]');
  if (colorButton) { const colorSwatch = document.createElement('span'); colorSwatch.className = 'board-color board-color-header'; colorSwatch.style.background = safePublicColor(board.color); colorButton.replaceWith(colorSwatch); }
  document.querySelector('.top-actions [data-action="invite"]')?.remove();
  document.querySelector('.board-title-line [data-action="toggle-star"]')?.remove();
  document.querySelector('.board-title-line [data-action="rename-board"]')?.remove();
  document.querySelector('.board-subtitle')?.removeAttribute('data-action');
  document.querySelector('.board-actions [data-action="share"]')?.remove();
  if (!editable) document.querySelector('.board-actions [data-action="add-card-top"]')?.remove();
  const settings = $('.board-toolbar [data-action="board-settings"]');
  if (settings) settings.replaceWith(Object.assign(document.createElement('button'), { className: 'toolbar-btn board-access-note', title: 'People on this board', textContent: boardRole(board) === 'viewer' ? '◉ Read-only access' : '✎ Shared · Can edit', onclick: () => { dialogReturnFocus = document.activeElement; openShareModal(); } }));
}

function renderApp() {
  setPreferences();
  const board = currentBoard();
  if (!board) return renderEmptyWorkspace();
  const homeActive = state.view === 'home' ? ' active' : '';
  const starredActive = state.view === 'starred' ? ' active' : '';
  const boards = state.boards.map(item => '<button class=\"board-nav' + (state.view === 'board' && item.id === board.id ? ' active' : '') + '\" data-action=\"select-board\" data-id=\"' + esc(item.id) + '\" title=\"' + esc(item.title) + '\"><i class=\"board-color board-color-button\" data-action=\"change-board-color\" data-id=\"' + esc(item.id) + '\" role=\"button\" tabindex=\"0\" aria-label=\"Change color for ' + esc(item.title) + '\" title=\"Change board color\" style=\"background:' + safePublicColor(item.color) + '\"></i><span class=\"nav-label\">' + esc(item.title) + '</span>' + (item.starred ? '<span class=\"board-star\">★</span>' : '') + '</button>').join('');
  $('#app').innerHTML = '<div class=\"app-shell ' + (state.sidebarCollapsed ? 'sidebar-collapsed' : '') + '\"><aside class=\"sidebar\" id=\"sidebar\"><div class=\"brand-row\"><div class=\"brand\"><span class=\"brand-mark\"><span></span><span></span></span><span class=\"brand-name\">Boardy</span></div><button class=\"icon-btn sidebar-collapse\" data-action=\"toggle-sidebar-collapse\" title=\"' + (state.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar') + '\" aria-label=\"' + (state.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar') + '\">' + (state.sidebarCollapsed ? '›' : '‹') + '</button></div><div class=\"workspace-label\">Workspace</div><div class=\"workspace\"><span class=\"workspace-avatar\">' + esc(initials(state.user.name)) + '</span><div><b>' + esc(state.user.name) + '\'s space</b><small>Personal workspace</small></div></div><div class=\"side-section\"><div class=\"side-heading\">Your boards</div><div id=\"board-nav\">' + boards + '</div><button class=\"board-nav add-board\" data-action=\"add-board\" title=\"Create a board\"><span style=\"font-size:18px\">＋</span> Create a board</button></div><div class=\"side-section\"><div class=\"side-heading\">Views</div><button class=\"nav-item' + homeActive + '\" data-action=\"home\" title=\"All cards\"><span>◈</span> All cards</button><button class=\"nav-item' + starredActive + '\" data-action=\"starred\" title=\"Starred cards\"><span>☆</span> Starred cards</button></div><div class=\"sidebar-bottom\"><button class=\"nav-item\" data-action=\"settings\" title=\"Settings\"><span>⚙</span> Settings</button><div class=\"profile\"><span class=\"avatar\">' + esc(state.user.avatar || initials(state.user.name)) + '</span><button class=\"profile-info\" data-action=\"account\" title=\"Account settings\"><b>' + esc(state.user.name) + '</b><span>' + esc(state.user.email) + '</span></button><button class=\"icon-btn\" data-action=\"logout\" aria-label=\"Log out\" title=\"Log out\">↪</button></div></div></aside><main class=\"main-shell\"><header class=\"topbar\"><button class=\"icon-btn mobile-menu\" data-action=\"toggle-sidebar\" aria-label=\"Open navigation\">☰</button><label class=\"search\"><span>⌕</span><input id=\"search\" value=\"' + esc(state.query) + '\" placeholder=\"Search cards in this board\" /><button id=\"search-clear\" class=\"search-clear ' + (state.query ? '' : 'hidden') + '\" data-action=\"clear-search\" aria-label=\"Clear search\">×</button><kbd>' + modKey + ' K</kbd></label><div class=\"top-actions\"><button class=\"icon-btn\" data-action=\"shortcuts\" title=\"Keyboard shortcuts (?)\" aria-label=\"Keyboard shortcuts\">?</button><span class=\"avatar\">' + esc(state.user.avatar || initials(state.user.name)) + '</span></div></header><section class=\"board-head\"><div class=\"board-head-main\"><div class=\"board-title-line\"><button class=\"board-color board-color-button board-color-header\" data-action=\"change-board-color\" aria-label=\"Change board color\" title=\"Change board color\" style=\"background:' + safePublicColor(board.color) + '\"></button><h1 class=\"board-title\">' + esc(board.title) + '</h1><button class=\"icon-btn star-btn ' + (board.starred ? 'active' : '') + '\" data-action=\"toggle-star\" title=\"Star board\" aria-label=\"Star board\">★</button><button class=\"icon-btn\" data-action=\"rename-board\" title=\"Rename board\" aria-label=\"Rename board\">✎</button></div><button class=\"board-subtitle board-description-button\" data-action=\"edit-board-description\">' + esc(board.description || 'Add a board description') + '</button></div><div class=\"board-actions\"><button class=\"secondary-btn\" data-action=\"share\">♧ Share</button><button class=\"primary-btn\" data-action=\"add-card-top\">＋ Add card</button></div></section><section class=\"board-content\"><div class=\"board-toolbar\"><button class=\"toolbar-btn ' + (state.onlyDue ? 'active' : '') + '\" data-action=\"due-filter\">◷ Due soon</button><button class=\"toolbar-btn ' + (state.onlyStarred ? 'active' : '') + '\" data-action=\"starred-filter\">☆ Starred</button><button class=\"toolbar-btn ' + (state.onlyMine ? 'active' : '') + '\" data-action=\"mine-filter\" aria-pressed=\"' + state.onlyMine + '\">♙ Assigned to me</button><button class=\"toolbar-btn ' + (boardFilterCount() ? 'active' : '') + '\" data-action=\"board-filters\">⚲ Filter' + (boardFilterCount() ? ' · ' + boardFilterCount() : '') + '</button><button class=\"toolbar-btn\" data-action=\"settings\">⚙ Board Settings</button><span class=\"board-meta\">' + allCards(board).length + ' cards · Drag to reorder</span></div><div class=\"board-scroll\"><div class=\"columns\">' + renderColumns(board) + '<button class=\"add-list\" data-action=\"add-list\">＋ Add another list</button></div></div></section></main></div><div id=\"modal-root\"></div>';
  $('.board-meta').textContent = allCards(board).length + ' cards';
  const mobileMenu = $('[data-action="toggle-sidebar"]');
  mobileMenu?.setAttribute('aria-controls', 'sidebar');
  mobileMenu?.setAttribute('aria-expanded', 'false');
  $('.sidebar-collapse')?.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
  document.querySelectorAll('#board-nav .board-nav[data-id]').forEach(item => { if (state.boards.find(boardItem => boardItem.id === item.dataset.id)?.archived) item.remove(); });
  const archivedCount = state.boards.filter(item => item.archived).length;
  if (archivedCount) $('#board-nav')?.insertAdjacentHTML('afterend', '<button class="nav-item archived-nav" data-action="archived-boards" title="Archived boards"><span>▣</span> Archived boards <small class="archived-count">' + archivedCount + '</small></button>');
  applyBoardBackground(board);
  $('.board-toolbar [data-action="settings"]')?.setAttribute('data-action', 'board-settings');
  $('.board-toolbar .board-meta')?.insertAdjacentHTML('beforebegin', '<button class="toolbar-btn" data-action="board-activity">◴ Activity</button>');
  const archivedCardCount = archivedCards(board).length;
  if (archivedCardCount) $('.board-toolbar .board-meta')?.insertAdjacentHTML('beforebegin', '<button class="toolbar-btn" data-action="archived-cards">▣ Archived cards <small class="archived-count">' + archivedCardCount + '</small></button>');
  syncBoardAccessUI(board);
  if (isOverview()) renderOverviewShell();
  document.title = (state.view === 'home' ? 'All cards' : state.view === 'starred' ? 'Starred cards' : board.title) + ' · Boardy';
  $('#search').addEventListener('input', event => { state.query = event.target.value; $('#search-clear').classList.toggle('hidden', !state.query); renderBoardOnly(); });
  wireDragAndDrop();
  wireColumnDragAndDrop();
  wireComposer();
  markTruncatedDescriptions();
}
function isOverview() { return state.view === 'home' || state.view === 'starred'; }
function overviewCards() {
  const search = state.query.toLowerCase().trim();
  return state.boards.filter(board => !board.archived).map(board => ({
    board,
    items: (board.lists || []).flatMap(list => liveCards(list).map(card => ({ card, list })))
      .filter(({ card }) => (state.view !== 'starred' || card.starred) && (!state.onlyDue || cardDueSoon(card)) && (!state.onlyMine || isAssignedToMe(card, board)) && (!search || searchableCard(card).includes(search)))
  })).filter(group => group.items.length);
}
function renderOverviewRow(board, list, card) {
  const total = (card.checklist || []).length;
  const done = (card.checklist || []).filter(item => item.done).length;
  const labels = (card.labels || []).map(label => '<span class="label ' + esc(label.color || '') + '">' + esc(label.name) + '</span>').join('');
  const meta = [
    '<span class="overview-list-name">' + esc(list.title) + '</span>',
    dueBadge(card),
    total ? '<span class="card-stat">☑ ' + done + '/' + total + '</span>' : '',
    card.starred ? '<span class="card-stat overview-star" aria-label="Starred">★</span>' : ''
  ].join('');
  return '<button class="overview-card" data-action="open-overview-card" data-board="' + esc(board.id) + '" data-list="' + esc(list.id) + '" data-id="' + esc(card.id) + '"><span class="overview-card-title">' + esc(card.title) + '</span>' + (labels ? '<span class="labels overview-labels">' + labels + '</span>' : '') + '<span class="overview-card-meta">' + meta + '</span></button>';
}
function renderOverviewList() {
  const container = $('#overview-list');
  if (!container) return;
  const groups = overviewCards();
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  const filtering = Boolean(state.query.trim() || state.onlyDue || state.onlyMine);
  const emptyTitle = filtering ? 'No matching cards' : state.view === 'starred' ? 'No starred cards yet' : 'No cards yet';
  const emptyHint = filtering ? 'Try another search or filter.' : state.view === 'starred' ? 'Star a card on any board to keep it here.' : 'Cards from all your boards will appear here.';
  container.innerHTML = groups.length ? groups.map(group => '<section class="overview-group"><header><i class="board-color" style="background:' + safePublicColor(group.board.color) + '"></i><button class="overview-board-link" data-action="select-board" data-id="' + esc(group.board.id) + '">' + esc(group.board.title) + '</button><span class="count">' + group.items.length + '</span></header><div class="overview-rows">' + group.items.map(item => renderOverviewRow(group.board, item.list, item.card)).join('') + '</div></section>').join('') : '<div class="empty"><strong>' + emptyTitle + '</strong><span>' + emptyHint + '</span></div>';
  const meta = $('.board-meta');
  if (meta) meta.textContent = count + (count === 1 ? ' card' : ' cards');
}
function renderOverviewShell() {
  const starred = state.view === 'starred';
  $('.board-head')?.remove();
  const content = $('.board-content');
  if (!content) return;
  content.classList.add('overview');
  content.innerHTML = '<section class="board-head overview-head"><div class="board-head-main"><h1 class="board-title">' + (starred ? 'Starred cards' : 'All cards') + '</h1><p class="board-subtitle">' + (starred ? 'Starred cards from every board you can open.' : 'Every card across your active boards.') + '</p></div></section><div class="board-toolbar"><button class="toolbar-btn ' + (state.onlyDue ? 'active' : '') + '" data-action="overview-due-filter">◷ Due soon</button><button class="toolbar-btn ' + (state.onlyMine ? 'active' : '') + '" data-action="mine-filter" aria-pressed="' + state.onlyMine + '">♙ Assigned to me</button><span class="board-meta"></span></div><div class="board-scroll overview-scroll"><div id="overview-list" class="overview-list"></div></div>';
  const search = $('#search');
  if (search) search.placeholder = 'Search cards in all boards';
  renderOverviewList();
}
function renderEmptyWorkspace() { document.title = 'Boardy'; const hasArchived = state.boards.some(board => board.archived); $('#app').innerHTML = '<div class=\"empty\" style=\"min-height:100vh;display:grid;place-items:center\"><div><strong>' + (hasArchived ? 'Your active boards are clear.' : 'Your workspace is ready.') + '</strong><span>' + (hasArchived ? 'Restore an archived board or create a new one.' : 'Create your first board to get started.') + '</span><div class=\"empty-actions\"><button class=\"primary-btn\" data-action=\"add-board\">Create a board</button>' + (hasArchived ? '<button class=\"secondary-btn\" data-action=\"archived-boards\">View archived boards</button>' : '') + '</div></div></div><div id=\"modal-root\"></div>'; }
function renderColumns(board) {
  const search = state.query.toLowerCase().trim();
  const filtering = Boolean(search || state.onlyDue || state.onlyStarred || state.onlyMine || boardFilterCount());
  const editable = canEditBoard(board);
  const collapsed = collapsedLists();
  return (board.lists || []).map((list, listIndex) => {
    const liveCount = liveCards(list).length;
    const limit = Number.isInteger(list.wipLimit) && list.wipLimit > 0 ? list.wipLimit : 0;
    const overLimit = limit && liveCount > limit;
    const limitClass = overLimit ? ' over-limit' : limit && liveCount === limit ? ' at-limit' : '';
    const limitTitle = limit ? ' title="' + liveCount + ' of ' + limit + ' cards allowed"' : '';
    if (collapsed.has(list.id)) {
      return '<section class="column column--collapsed' + (overLimit ? ' is-over-limit' : '') + '" data-list="' + esc(list.id) + '"><button class="column-expand" data-action="expand-list" data-id="' + esc(list.id) + '" title="Expand ' + esc(list.title) + '" aria-label="Expand ' + esc(list.title) + ', ' + liveCount + (liveCount === 1 ? ' card' : ' cards') + '"><span class="count' + limitClass + '"' + limitTitle + '>' + (limit ? liveCount + '/' + limit : liveCount) + '</span><span class="collapsed-title">' + esc(list.title) + '</span></button></section>';
    }
    const cards = liveCards(list).filter(card => (!search || searchableCard(card).includes(search)) && (!state.onlyDue || cardDueSoon(card)) && (!state.onlyStarred || card.starred) && cardMatchesBoardFilters(card, board));
    const title = editable ? '<button class="column-title" data-action="rename-list" data-id="' + esc(list.id) + '" title="Rename list" aria-label="Rename ' + esc(list.title) + '">' + esc(list.title) + '</button>' : '<span class="column-title-text">' + esc(list.title) + '</span>';
    const controls = editable
      ? [
          '<div class="column-move-controls">',
          '<button data-action="move-list-left" data-id="' + esc(list.id) + '" aria-label="Move ' + esc(list.title) + ' left" title="Move list left" ' + (listIndex === 0 ? 'disabled' : '') + '>←</button>',
          '<button data-action="move-list-right" data-id="' + esc(list.id) + '" aria-label="Move ' + esc(list.title) + ' right" title="Move list right" ' + (listIndex === board.lists.length - 1 ? 'disabled' : '') + '>→</button>',
          '</div>',
          '<button class="column-drag" draggable="true" data-list="' + esc(list.id) + '" title="Drag to reorder list. When focused, use Left or Right Arrow to move it." aria-label="Reorder ' + esc(list.title) + '" aria-keyshortcuts="ArrowLeft ArrowRight">⠿</button>',
          '<button class="icon-btn column-menu" data-action="list-menu" data-id="' + esc(list.id) + '" title="List actions" aria-label="Actions for ' + esc(list.title) + '">···</button>'
        ].join('')
      : '';
    const emptyContent = [
      '<div class="empty">',
      '<strong>' + (filtering ? 'No matching cards' : 'Nothing here yet') + '</strong>',
      '<span>' + (filtering ? 'Try another filter.' : (editable ? 'Add a card to get moving.' : 'No cards in this list yet.')) + '</span>',
      '</div>'
    ].join('');
    const cardContent = cards.length
      ? cards.map(card => renderCard(card, list)).join('')
      : emptyContent;
    const addCardButton = !editable ? '' : composer && composer.listId === list.id && composer.boardId === board.id
      ? renderComposer(list)
      : '<button class="add-card" data-action="add-card" data-id="' + esc(list.id) + '">＋ Add a card</button>';

    return [
      '<section class="column' + (overLimit ? ' is-over-limit' : '') + '" data-list="' + esc(list.id) + '">',
      '<div class="column-header"><h3>' + title + '</h3>' + '<span class="count' + limitClass + '"' + limitTitle + '>' + (limit ? (cards.length === liveCount ? '' : cards.length + ' of ') + liveCount + '/' + limit : cards.length) + '</span>' + controls + '</div>',
      '<div class="column-cards" role="region" tabindex="0" aria-label="Cards in ' + esc(list.title) + '">' + cardContent + '</div>',
      addCardButton,
      '</section>'
    ].join('');
  }).join('');
}
function renderCard(card, list) {
  const editable = canEditBoard();
  const visibleCards = liveCards(list);
  const cardIndex = visibleCards.findIndex(item => item.id === card.id);
  const listIndex = currentBoard().lists.findIndex(item => item.id === list.id);
  const done = (card.checklist || []).filter(item => item.done).length;
  const total = (card.checklist || []).length;
  const boardMembers = currentBoard().members || [];
  const assigned = (card.members || []).map(memberId => {
    // Seeded boards assign "member_you", which the server maps to the board owner.
    if (memberId === 'member_you') return boardMembers.find(member => member.role === 'owner') || { name: state.user.name, initials: state.user.avatar };
    return boardMembers.find(member => member.id === memberId);
  }).filter(Boolean);
  const people = assigned.slice(0, 3).map(member => '<span class="avatar" title="' + esc(member.name || 'Board member') + '">' + esc(member.initials || initials(member.name)) + '</span>').join('')
    + (assigned.length > 3 ? '<span class="avatar avatar-more" title="' + (assigned.length - 3) + ' more">+' + (assigned.length - 3) + '</span>' : '');
  const labels = card.labels && card.labels.length
    ? '<div class="labels">' + card.labels.map(label =>
      '<span class="label ' + esc(label.color || '') + '">' + esc(label.name) + '</span>'
    ).join('') + '</div>'
    : '';
  const dueDate = card.due
    ? dueBadge(card)
    : '';
  const checklistProgress = total
    ? '<span class="card-stat progress"><span class="progress-bar"><i style="width:' + Math.round(done / total * 100) + '%"></i></span>' + done + '/' + total + '</span>'
    : '';
  const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
  const attachmentCount = card.attachments && card.attachments.length
    ? '<span class="card-stat" title="' + plural(card.attachments.length, 'attachment') + '" aria-label="' + plural(card.attachments.length, 'attachment') + '">⎙ ' + card.attachments.length + '</span>'
    : '';
  const commentCount = (card.comments || []).length
    ? '<span class="card-stat card-comments" title="' + plural(card.comments.length, 'comment') + '" aria-label="' + plural(card.comments.length, 'comment') + '">❝ ' + card.comments.length + '</span>'
    : '';
  const footer = [
    dueDate,
    checklistProgress,
    commentCount,
    attachmentCount,
    '<div class="avatars">' + people + '</div>'
  ].join('');
  const cardStar = editable
    ? '<button class="card-star ' + (card.starred ? 'active' : '') + '" data-action="toggle-card-star" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '" title="Star card" aria-label="' + (card.starred ? 'Unstar card' : 'Star card') + '">★</button>'
    : '';
  const cardMoves = editable
    ? [
        '<div class="card-move-controls" aria-label="Move card">',
        '<button data-action="move-card-left" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '" aria-label="Move card to previous list" title="Previous list" ' + (listIndex === 0 ? 'disabled' : '') + '>←</button>',
        '<button data-action="move-card-up" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '" aria-label="Move card up" title="Move up" ' + (cardIndex === 0 ? 'disabled' : '') + '>↑</button>',
        '<button data-action="move-card-down" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '" aria-label="Move card down" title="Move down" ' + (cardIndex === visibleCards.length - 1 ? 'disabled' : '') + '>↓</button>',
        '<button data-action="move-card-right" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '" aria-label="Move card to next list" title="Next list" ' + (listIndex === currentBoard().lists.length - 1 ? 'disabled' : '') + '>→</button>',
        '</div>'
      ].join('')
    : '';
  const description = card.description
    ? '<div class="card-description">' + markdownPreview(card.description) + '</div>'
    : '';

  const cover = cardCover(card);
  return [
    '<article class="card ' + (editable ? '' : 'card-read-only') + (cover ? ' has-cover' : '') + '" ' + (editable ? 'draggable="true" tabindex="0"' : 'tabindex="0"') + ' data-action="open-card" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '">',
    cover ? '<div class="card-cover"><img src="' + esc(fileSrc(cover.data)) + '" alt="" loading="lazy" draggable="false" /></div>' : '',
    labels,
    '<div class="card-topline"><div class="card-title">' + esc(card.title) + '</div>' + cardStar + '</div>',
    description,
    '<div class="card-footer">' + footer + cardMoves + '</div>',
    '</article>'
  ].join('');
}
function renderComposer(list) {
  const lines = composer.pastedLines;
  const pasteChoice = lines ? '<div class="composer-paste"><span>Create ' + lines.length + ' cards, one per line?</span><button type="button" class="primary-btn" data-action="composer-paste-split">Create ' + lines.length + ' cards</button><button type="button" class="ghost-btn" data-action="composer-paste-join">Keep as one card</button></div>' : '';
  return '<div class="card-composer" data-list="' + esc(list.id) + '"><textarea id="composer-input" rows="2" placeholder="Enter a card title… Paste several lines to add several cards." aria-label="New card title in ' + esc(list.title) + '">' + esc(composer.draft || '') + '</textarea>' + pasteChoice + '<div class="composer-actions"><button type="button" class="primary-btn" data-action="composer-submit">Add card</button><button type="button" class="icon-btn" data-action="composer-cancel" aria-label="Close" title="Close (Esc)">×</button><span class="composer-hint">Enter to add · Esc to close</span></div></div>';
}
function newCard(title) { return { id: uid('card'), title, description: '', labels: [], due: '', checklist: [], attachments: [], members: [], comments: [], createdAt: new Date().toISOString() }; }
// "just now", "5 minutes ago", "3 days ago", or a date for anything older than a month.
function timeAgo(value) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 60) return 'just now';
  const units = [[60, 'minute'], [24, 'hour'], [30, 'day']];
  let amount = Math.floor(seconds / 60);
  for (const [size, unit] of units) {
    if (amount < size) return amount + ' ' + unit + (amount === 1 ? '' : 's') + ' ago';
    amount = Math.floor(amount / size);
  }
  return 'on ' + new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(time));
}
function openComposer(listId) {
  composer = { boardId: currentBoard().id, listId, draft: '' };
  renderBoardOnly();
  focusComposer();
}
function focusComposer() {
  requestAnimationFrame(() => {
    const input = $('#composer-input');
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    const cards = input.closest('.column')?.querySelector('.column-cards');
    if (cards) cards.scrollTop = cards.scrollHeight;
    input.scrollIntoView({ block: 'nearest' });
  });
}
function closeComposer() {
  if (!composer) return;
  composer = null;
  renderBoardOnly();
}
function composerList() {
  const board = currentBoard();
  return composer && board && board.id === composer.boardId ? board.lists.find(item => item.id === composer.listId) : null;
}
function addComposerCards(titles) {
  const list = composerList();
  const clean = titles.map(title => String(title).replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean);
  if (!list || !clean.length) return;
  list.cards.push(...clean.map(newCard));
  composer.draft = '';
  composer.pastedLines = null;
  persist();
  renderBoardOnly();
  focusComposer();
  if (clean.length > 1) notify(clean.length + ' cards added to ' + list.title);
}
function wireComposer() {
  const input = $('#composer-input');
  if (!input) return;
  input.addEventListener('input', () => { composer.draft = input.value; });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (composer.pastedLines) return; addComposerCards([input.value]); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); const listId = composer.listId; closeComposer(); $('.column[data-list="' + CSS.escape(listId) + '"] .add-card')?.focus(); }
  });
  input.addEventListener('paste', event => {
    const text = event.clipboardData?.getData('text/plain') || '';
    const lines = text.split(/\r?\n/).map(line => line.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s+/, '').trim()).filter(Boolean);
    if (lines.length < 2) return;
    event.preventDefault();
    composer.draft = input.value;
    composer.pastedLines = lines.slice(0, 100);
    renderBoardOnly();
    requestAnimationFrame(() => $('[data-action="composer-paste-split"]')?.focus());
  });
}
function markTruncatedDescriptions(root = document) {
  root.querySelectorAll('.card-description').forEach(description => {
    description.classList.toggle('is-truncated', description.scrollHeight > description.clientHeight + 1);
  });
}
function renderBoardOnly() {
  if (isOverview()) return renderOverviewList();
  const board = currentBoard();
  const columns = $('.columns');
  if (!columns) return;

  const addListButton = canEditBoard(board)
    ? '<button class="add-list" data-action="add-list">＋ Add another list</button>'
    : '';
  columns.innerHTML = renderColumns(board) + addListButton;
  $('.board-meta').textContent = allCards(board).length + ' cards';
  wireComposer();
  wireDragAndDrop();
  wireColumnDragAndDrop();
  markTruncatedDescriptions();
}

function openInputModal(config) { modal = { type: 'input', previousModal: modal, ...config }; renderModal(); }
function openLabelModal() {
  const cardModal = modal;
  modal = { type: 'label', previousModal: cardModal, card: selectedCard().card };
  renderModal();
}
function openCardCreateModal() { modal = { type: 'create-card' }; renderModal(); }
function openShareModal() { modal = { type: 'share' }; renderModal(); }
function openConfirmModal(config) { modal = { type: 'confirm', previousModal: modal, ...config }; renderModal(); }
function dismissModal() {
  const wasCard = modal?.type === 'card';
  if (wasCard) restoreEmptyCardTitle();
  modal = modal && modal.previousModal ? modal.previousModal : null;
  renderModal();
  if (wasCard && !modal) renderBoardOnly();
}
function renderInputModal() {
  const inputType = modal.inputType || 'text';
  $('#modal-root').innerHTML = '<div class=\"modal-layer\" data-action=\"close-modal\"><div class=\"modal modal--small\" data-stop><div class=\"modal-head\"><h2>' + esc(modal.heading) + '</h2><button class=\"icon-btn close\" data-action=\"close-modal\">×</button></div><form class=\"modal-form\" id=\"input-modal-form\"><div class=\"modal-body\"><div class=\"field\"><label for=\"input-modal-value\">' + esc(modal.label || 'Name') + '</label><input class=\"inline-input\" id=\"input-modal-value\" type=\"' + inputType + '\" value=\"' + esc(modal.value || '') + '\" placeholder=\"' + esc(modal.placeholder || '') + '\" autocomplete=\"off\" required /></div>' + (modal.hint ? '<p class=\"modal-hint\">' + esc(modal.hint) + '</p>' : '') + '</div><div class=\"modal-form-footer\"><button type=\"button\" class=\"ghost-btn close\" data-action=\"close-modal\">Cancel</button><button type=\"submit\" class=\"' + (modal.danger ? 'danger-btn' : 'primary-btn') + '\">' + esc(modal.submitLabel || 'Save') + '</button></div></form></div></div>';
  const form = $('#input-modal-form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = $('#input-modal-value').value.trim();
    if (!value) return;
    const submit = modal.onSubmit;
    modal = modal.previousModal || null;
    submit(value);
    renderModal();
  });
}
function renderLabelModal() {
  const board = currentBoard();
  const card = modal.card;
  const usedOnCard = new Set((card.labels || []).map(label => label.name.toLowerCase()));
  const labelsByName = new Map();
  board.lists.flatMap(list => list.cards).flatMap(item => item.labels || []).forEach(label => {
    const key = String(label.name || '').trim().toLowerCase();
    if (key && !labelsByName.has(key)) labelsByName.set(key, { name: String(label.name).trim(), color: label.color || 'teal' });
  });
  const existingLabels = [...labelsByName.values()];
  const colors = ['teal', 'violet', 'blue', 'amber', 'green'];
  const applyLabel = (name, color = '') => {
    if (!color && modal.labelColor && !existingLabels.some(label => label.name.toLowerCase() === String(name || '').trim().toLowerCase())) color = modal.labelColor;
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    if ((card.labels || []).some(label => label.name.toLowerCase() === trimmed.toLowerCase())) return notify('That label is already on this card');
    card.labels = (card.labels || []).concat([{ name: trimmed, color: color || (existingLabels.find(label => label.name.toLowerCase() === trimmed.toLowerCase()) || {}).color || colors[(card.labels || []).length % colors.length] }]);
    modal = modal.previousModal;
    persist(); renderModal(); renderBoardOnly(); notify('Label added');
  };
  const renderSuggestions = query => {
    const normalized = query.trim().toLowerCase();
    const matches = existingLabels.filter(label => !usedOnCard.has(label.name.toLowerCase()) && (!normalized || label.name.toLowerCase().includes(normalized))).slice(0, 6);
    $('#label-suggestions').innerHTML = matches.length ? '<div class="label-suggestions-title">Existing labels</div>' + matches.map(label => '<button type="button" class="label-suggestion" data-label-name="' + esc(label.name) + '" data-label-color="' + esc(label.color) + '"><span class="label-dot ' + esc(label.color) + '"></span><span>' + esc(label.name) + '</span><span class="label-suggestion-hint">Use</span></button>').join('') : '<div class="label-suggestions-empty">' + (normalized ? 'No matching labels. Press Add label to create it.' : 'No other labels on this board yet.') + '</div>';
    $('#label-suggestions').querySelectorAll('[data-label-name]').forEach(button => button.addEventListener('click', () => applyLabel(button.dataset.labelName, button.dataset.labelColor)));
  };
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Add a label</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><form class="modal-form" id="label-modal-form"><div class="modal-body"><div class="field"><label for="label-modal-value">Label name</label><input class="inline-input" id="label-modal-value" placeholder="e.g. Priority" autocomplete="off" required /></div><div class="field label-color-field"><span class="label-color-heading">Color for a new label</span><div class="label-color-picker" role="radiogroup" aria-label="Label color">' + labelColors.map(color => '<button type="button" class="label-color-swatch ' + color.id + (modal.labelColor === color.id ? ' selected' : '') + '" data-label-color-pick="' + color.id + '" role="radio" aria-checked="' + (modal.labelColor === color.id) + '" aria-label="' + color.name + '" title="' + color.name + '"></button>').join('') + '</div></div><div id="label-suggestions"></div></div><div class="modal-form-footer"><button type="button" class="ghost-btn manage-labels" data-action="manage-labels">Manage labels</button><button type="button" class="ghost-btn close" data-action="close-modal">Cancel</button><button type="submit" class="primary-btn">Add label</button></div></form></div></div>';
  $('#modal-root').querySelectorAll('[data-label-color-pick]').forEach(button => button.addEventListener('click', () => {
    modal.labelColor = modal.labelColor === button.dataset.labelColorPick ? '' : button.dataset.labelColorPick;
    const typed = $('#label-modal-value').value;
    renderLabelModal();
    $('#label-modal-value').value = typed;
    renderSuggestions(typed);
    $('[data-label-color-pick="' + button.dataset.labelColorPick + '"]')?.focus();
  }));
  $('#label-modal-value').addEventListener('input', event => renderSuggestions(event.target.value));
  $('#label-modal-form').addEventListener('submit', event => { event.preventDefault(); applyLabel($('#label-modal-value').value); });
  renderSuggestions('');
}
function openBoardColorModal(board = currentBoard()) {
  modal = { type: 'board-color', previousModal: modal, board };
  renderModal();
}
function renderBoardColorModal() {
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Board color</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Choose the color used beside this board in the sidebar.</p><div class="board-color-grid">' + boardColorOptions.map(option => '<button class="board-color-choice ' + (modal.board.color === option.color ? 'selected' : '') + '" data-color="' + option.color + '" aria-label="' + option.name + '" aria-pressed="' + (modal.board.color === option.color) + '"><span style="background:' + option.color + '"></span><b>' + option.name + '</b>' + (modal.board.color === option.color ? '<i>✓</i>' : '') + '</button>').join('') + '</div></div></div></div>';
  $('#modal-root').querySelectorAll('[data-color]').forEach(button => button.addEventListener('click', () => {
    modal.board.color = button.dataset.color;
    const previousModal = modal.previousModal;
    modal = previousModal;
    persist(); renderApp(); notify('Board color updated');
  }));
}
function renderCardCreateModal() {
  const board = currentBoard();
  const options = board.lists.map(list => '<option value=\"' + esc(list.id) + '\">' + esc(list.title) + '</option>').join('');
  $('#modal-root').innerHTML = '<div class=\"modal-layer\" data-action=\"close-modal\"><div class=\"modal modal--small\" data-stop><div class=\"modal-head\"><h2>Add a card</h2><button class=\"icon-btn close\" data-action=\"close-modal\" aria-label=\"Close\">×</button></div><form class=\"modal-form\" id=\"create-card-form\"><div class=\"modal-body\"><div class=\"field\"><label for=\"create-card-title\">Card title</label><input class=\"inline-input\" id=\"create-card-title\" placeholder=\"What needs to happen?\" autocomplete=\"off\" required /></div><div class=\"field\" style=\"margin-top:16px\"><label for=\"create-card-list\">Add to list</label><select class=\"inline-input\" id=\"create-card-list\">' + options + '</select></div></div><div class=\"modal-form-footer\"><button type=\"button\" class=\"ghost-btn close\" data-action=\"close-modal\">Cancel</button><button type=\"submit\" class=\"primary-btn\">Create card</button></div></form></div></div>';
  $('#create-card-form').addEventListener('submit', event => {
    event.preventDefault();
    const title = $('#create-card-title').value.trim();
    const list = board.lists.find(item => item.id === $('#create-card-list').value);
    if (!title || !list) return;
    list.cards.push(newCard(title));
    modal = null;
    persist();
    renderModal();
    renderBoardOnly();
    notify('Card added to ' + list.title);
  });
  $('#create-card-title').focus();
}
function renderConfirmModal() {
  $('#modal-root').innerHTML = '<div class=\"modal-layer\" data-action=\"close-modal\"><div class=\"modal modal--small\" data-stop><div class=\"modal-head\"><h2>' + esc(modal.heading) + '</h2><button class=\"icon-btn close\" data-action=\"close-modal\" aria-label=\"Close\">×</button></div><div class=\"modal-body\"><p class=\"confirm-copy\">' + esc(modal.message) + '</p></div><div class=\"modal-form-footer\"><button type=\"button\" class=\"ghost-btn close\" data-action=\"close-modal\">Cancel</button><button type=\"button\" class=\"danger-btn\" id=\"confirm-action\">' + esc(modal.confirmLabel || 'Continue') + '</button></div></div></div>';
  $('#confirm-action').addEventListener('click', () => {
    const confirm = modal.onConfirm;
    modal = null;
    confirm();
  });
}
function renderShareModal() {
  const board = currentBoard();
  if (!canManageBoard(board)) {
    const role = boardRole(board) === 'viewer' ? 'Read-only' : 'Can edit';
    $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Shared board</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><div class="share-status is-public"><span>' + esc(role) + '</span><p>You were invited to this board. Only the owner can manage access.</p></div><div class="shared-members-list"><div class="modal-label" style="margin-top:0">People on this board</div>' + (board.members || []).map(member => '<div class="shared-member-row"><span class="avatar">' + esc(member.initials || initials(member.name)) + '</span><span>' + esc(member.name) + '</span>' + (member.role ? '<small>' + esc(member.role === 'editor' ? 'Can edit' : member.role === 'owner' ? 'Owner' : 'Read-only') + '</small>' : '') + '</div>').join('') + '</div></div><div class="modal-form-footer"><button class="ghost-btn leave-board" data-action="leave-board">Leave board</button><button class="primary-btn close" data-action="close-modal">Done</button></div></div></div>';
    return;
  }
  // Keep what the owner is typing when the dialog re-renders (for example once invitations load).
  const draftEmail = $('#invite-email')?.value || '';
  const draftRole = $('#invite-role')?.value || '';
  const emailFocused = document.activeElement?.id === 'invite-email';
  const isPublic = Boolean(board.publicShare?.enabled && board.publicShare?.token);
  const publicLink = isPublic ? window.location.origin + publicBoardUrl(board) : '';
  const invitations = (modal.invitations || []).filter(invitation => invitation.status === 'pending' || invitation.status === 'accepted');
  const members = (board.members || []).map(member => '<div class="shared-member-row"><span class="avatar">' + esc(member.initials || initials(member.name)) + '</span><span>' + esc(member.name) + '</span><small>' + esc(member.role === 'owner' ? 'Owner' : member.role === 'editor' ? 'Can edit' : 'Read-only') + '</small></div>').join('');
  const inviteRows = invitations.map(invitation => '<div class="invitation-row"><div><strong>' + esc(invitation.email) + '</strong><small>' + (invitation.status === 'accepted' ? 'Joined' : (invitation.resentAt ? 'Invitation resent ' + esc(timeAgo(invitation.resentAt)) : 'Invited ' + esc(timeAgo(invitation.invitedAt))) + ' · <button class="invitation-link-btn" data-action="resend-invitation" data-invitation-id="' + esc(invitation.id) + '">Resend</button> · <button class="invitation-link-btn" data-action="new-invitation-link" data-invitation-id="' + esc(invitation.id) + '" title="Create a new link to copy; earlier links stop working">New link</button>') + '</small></div><select class="invite-role-select" data-invitation-id="' + esc(invitation.id) + '" aria-label="Role for ' + esc(invitation.email) + '"><option value="viewer" ' + (invitation.role === 'viewer' ? 'selected' : '') + '>Read-only</option><option value="editor" ' + (invitation.role === 'editor' ? 'selected' : '') + '>Can edit</option></select><button class="ghost-btn invitation-remove" data-action="revoke-invitation" data-invitation-id="' + esc(invitation.id) + '" title="Remove access">Remove</button></div>').join('');
  const fallbackLink = modal.invitationUrl ? '<div class="invite-fallback"><strong>' + (modal.invitationDelivered ? 'Invitation email sent' : 'Invitation link ready') + '</strong><p>' + esc(modal.invitationNote || (modal.invitationDelivered ? 'You can also copy the secure link if you need to share it another way.' : 'Copy this link and send it to the person you invited.')) + '</p><div class="share-link-row"><input class="inline-input" id="invitation-link" value="' + esc(modal.invitationUrl) + '" readonly /><button class="secondary-btn" data-action="copy-invitation-link">Copy</button></div></div>' : '';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small modal--share" data-stop><div class="modal-head"><h2>Share ' + esc(board.title) + '</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><div class="share-section"><div class="modal-label" style="margin-top:0">Invite people</div><form id="invite-form" class="invite-form"><input class="inline-input" id="invite-email" type="email" placeholder="name@example.com" aria-label="Email address" required /><select class="inline-input" id="invite-role" aria-label="Permission"><option value="viewer">Read-only</option><option value="editor">Can edit</option></select><button class="primary-btn" type="submit">Invite</button></form><p class="modal-hint">' + (serverFeatures.mail ? 'They will receive an email with a secure invitation link.' : 'You get an invitation link to copy and send to them.') + ' They must sign in with this email address to join.</p>' + fallbackLink + '</div><div class="share-section"><div class="modal-label" style="margin-top:0">People with access</div><div class="shared-members-list">' + members + inviteRows + (members || inviteRows ? '' : '<div class="empty">No one else has access yet.</div>') + '</div></div><div class="share-section"><div class="modal-label" style="margin-top:0">Public link</div><div class="share-status ' + (isPublic ? 'is-public' : '') + '"><span>' + (isPublic ? 'Public link enabled' : 'Private board') + '</span><p>' + (isPublic ? 'Anyone with the public link can view this board without an account. They cannot edit it or see your other boards.' : 'This board is private. Public links are read-only and separate from member invitations.') + '</p></div><label class="public-share-toggle"><input id="public-share-toggle" type="checkbox" ' + (isPublic ? 'checked' : '') + ' /><span><strong>Allow public viewing</strong><small>Anyone with the link can view this board without signing in.</small></span></label>' + (isPublic ? '<div class="field"><label for="public-share-link">Public board link</label><div class="share-link-row"><input class="inline-input" id="public-share-link" value="' + esc(publicLink) + '" readonly /><button class="secondary-btn" data-action="copy-public-board-link">Copy</button></div></div><div class="public-share-options"><label class="public-share-toggle"><input id="public-show-comments" type="checkbox" ' + (board.publicShare.hideComments ? '' : 'checked') + ' /><span><strong>Show comments</strong><small>Public viewers see comments and their authors’ names.</small></span></label><label class="public-share-toggle"><input id="public-show-attachments" type="checkbox" ' + (board.publicShare.hideAttachments ? '' : 'checked') + ' /><span><strong>Show attachments</strong><small>Public viewers see attached images, PDFs and card covers.</small></span></label></div><button class="ghost-btn revoke-public-share" data-action="revoke-public-share">Disable public link</button>' : '') + '</div></div><div class="modal-form-footer"><button class="primary-btn close" data-action="close-modal">Done</button></div></div></div>';
  $('#public-share-toggle').addEventListener('change', event => updatePublicShare(event.target.checked));
  $('#public-show-comments')?.addEventListener('change', event => updatePublicShare(true, { hideComments: !event.target.checked }));
  $('#public-show-attachments')?.addEventListener('change', event => updatePublicShare(true, { hideAttachments: !event.target.checked }));
  $('#invite-form').addEventListener('submit', submitBoardInvitation);
  if (draftEmail) $('#invite-email').value = draftEmail;
  if (draftRole) $('#invite-role').value = draftRole;
  if (emailFocused) $('#invite-email').focus();
  document.querySelectorAll('.invite-role-select').forEach(select => select.addEventListener('change', event => updateBoardInvitation(event.target.dataset.invitationId, event.target.value)));
  if (!modal.invitationsLoaded) loadBoardInvitations();
}
async function loadBoardInvitations() {
  if (modal?.type !== 'share' || !canManageBoard()) return;
  modal.invitationsLoaded = true;
  try { const result = await api('/api/board-invitations?boardId=' + encodeURIComponent(currentBoard().id)); if (modal?.type !== 'share') return; modal.invitations = result.invitations || []; renderShareModal(); } catch (error) { notify(error.message); }
}
async function submitBoardInvitation(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const email = $('#invite-email').value.trim();
  const role = $('#invite-role').value;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try { const result = await api('/api/board-invitations', { method: 'POST', body: JSON.stringify({ boardId: currentBoard().id, email, role, appPath: appRoot }) }); if (modal?.type !== 'share') return; modal.invitationUrl = result.invitationUrl; modal.invitationDelivered = result.emailDelivered; modal.invitationNote = ''; modal.invitationsLoaded = false; $('#invite-email').value = ''; renderShareModal(); notify(result.emailDelivered ? 'Invitation email sent' : 'Invitation created'); } catch (error) { button.disabled = false; notify(error.message); }
}
async function resendBoardInvitation(invitationId, sendEmail) {
  try {
    const result = await api('/api/board-invitations/' + encodeURIComponent(invitationId) + '/resend', { method: 'POST', body: JSON.stringify({ appPath: appRoot, email: sendEmail }) });
    if (modal?.type !== 'share') return;
    modal.invitationUrl = result.invitationUrl;
    modal.invitationDelivered = result.emailDelivered;
    modal.invitationNote = (result.emailDelivered ? 'A new invitation email was sent to ' + result.invitation.email + '.' : 'Send this link to ' + result.invitation.email + '.') + ' Earlier links for this invitation no longer work.';
    modal.invitationsLoaded = false;
    renderShareModal();
    let copied = false;
    if (!sendEmail) { try { await navigator.clipboard.writeText(result.invitationUrl); copied = true; } catch {} }
    notify(result.emailDelivered ? 'Invitation sent again' : copied ? 'New invitation link copied' : 'New invitation link ready');
  } catch (error) { notify(error.message); }
}
async function updateBoardInvitation(invitationId, role) {
  try { const result = await api('/api/board-invitations/' + encodeURIComponent(invitationId), { method: 'PATCH', body: JSON.stringify({ role }) }); const member = currentBoard().members?.find(item => item.id === result.memberId); if (member) member.role = role; if (modal?.type !== 'share') return; modal.invitationsLoaded = false; renderShareModal(); notify('Permission updated'); } catch (error) { notify(error.message); }
}
async function revokeBoardInvitation(invitationId) {
  try { const result = await api('/api/board-invitations/' + encodeURIComponent(invitationId), { method: 'PATCH', body: JSON.stringify({ revoked: true }) }); if (result.memberId) currentBoard().members = (currentBoard().members || []).filter(member => member.id !== result.memberId); if (modal?.type !== 'share') return; modal.invitationsLoaded = false; renderShareModal(); notify('Board access removed'); } catch (error) { notify(error.message); }
}
async function updatePublicShare(enabled, options = {}) {
  const board = currentBoard();
  const changingOptions = Object.keys(options).length > 0;
  const toggles = [...document.querySelectorAll('#public-share-toggle, #public-show-comments, #public-show-attachments')];
  toggles.forEach(toggle => { toggle.disabled = true; });
  try {
    const result = await api('/api/board-public-share', { method: 'POST', body: JSON.stringify({ boardId: board.id, enabled, ...options }) });
    board.publicShare = result.publicShare;
    if (modal?.type === 'share') { modal.invitationsLoaded = false; renderShareModal(); }
    notify(changingOptions ? 'Public link updated' : enabled ? 'Public link enabled' : 'Public link disabled');
  } catch (error) {
    if (modal?.type === 'share') renderShareModal();
    notify(error.message);
  }
}
function renderArchivedCardsModal() {
  const board = currentBoard();
  const editable = canEditBoard(board);
  const items = archivedCards(board);
  const rows = items.length ? items.map(({ card, list }) => '<div class="archived-board-row"><div><strong>' + esc(card.title) + '</strong><span>From ' + esc(list.title) + '</span></div><div class="archived-board-actions"><button class="ghost-btn" data-action="open-card" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '">Open</button>' + (editable ? '<button class="secondary-btn" data-action="restore-card" data-id="' + esc(card.id) + '" data-list="' + esc(list.id) + '">Restore</button>' : '') + '</div></div>').join('') : '<div class="empty"><strong>No archived cards</strong><span>Archived cards will appear here.</span></div>';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Archived cards</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Archived cards are hidden from the board, search and filters. Restore a card to return it to its list.</p><div class="archived-board-list">' + rows + '</div></div></div></div>';
}
function setCardArchived(boardId, listId, cardId, archived) {
  const liveBoard = state.boards.find(item => item.id === boardId);
  const liveList = liveBoard?.lists.find(item => item.id === listId);
  const liveCard = liveList?.cards.find(item => item.id === cardId);
  if (!liveCard) { notify('That card no longer exists'); return false; }
  if (archived) liveCard.archived = true; else delete liveCard.archived;
  persist();
  if (state.view === 'board' && liveBoard.id === currentBoard()?.id) renderApp(); else renderBoardOnly();
  if (modal) renderModal();
  return true;
}
function renderAccountModal() {
  const user = state.user;
  const isDemo = user.email === 'demo@boardy.local';
  const megabytes = bytes => (bytes / 1048576).toFixed(bytes && bytes < 10485760 ? 1 : 0) + ' MB';
  const storage = modal.storage ? megabytes(modal.storage.used) + ' of ' + megabytes(modal.storage.limit) + ' used by attachments and images.' : 'Checking storage…';
  const sessionsCopy = modal.otherSessions === undefined ? 'Checking other sessions…' : modal.otherSessions ? 'You are signed in on ' + modal.otherSessions + (modal.otherSessions === 1 ? ' other browser or device.' : ' other browsers or devices.') : 'This is your only active session.';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Account</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body account-body">'
    + (isDemo ? '<p class="modal-hint">The shared demo account can’t be changed. Create your own account to manage these settings.</p>' : '')
    + ('<form id="account-profile-form" class="account-form"><div class="modal-label" style="margin-top:0">Profile</div><div class="field"><label for="account-name">Name</label><input id="account-name" autocomplete="name" value="' + esc(user.name) + '" required minlength="2" /></div><div class="field"><label for="account-email">Email address</label><input id="account-email" type="email" autocomplete="email" value="' + esc(user.email) + '" required /></div><div class="field account-email-password" hidden><label for="account-email-password">Current password</label><input id="account-email-password" type="password" autocomplete="current-password" /><small class="modal-hint">Required to change your email address.</small></div><button class="primary-btn" type="submit">Save profile</button></form>'
    + '<form id="account-password-form" class="account-form"><div class="modal-label">Password</div><div class="field"><label for="account-current-password">Current password</label><input id="account-current-password" type="password" autocomplete="current-password" required /></div><div class="field"><label for="account-new-password">New password</label><input id="account-new-password" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required /></div><div class="field"><label for="account-confirm-password">Confirm new password</label><input id="account-confirm-password" type="password" autocomplete="new-password" minlength="8" required /></div><button class="secondary-btn" type="submit">Change password</button><small class="modal-hint">Changing your password signs you out everywhere else.</small></form>')
    + '<div class="modal-label">Sessions</div><div class="account-sessions"><span id="account-sessions-copy">' + esc(sessionsCopy) + '</span><button class="secondary-btn" data-action="sign-out-others" ' + (modal.otherSessions ? '' : 'disabled') + '>Sign out other sessions</button></div>'
    + '<div class="modal-label">Storage</div><div class="account-sessions"><span>' + esc(storage) + '</span></div>'
    + '<div class="modal-label">Your data</div><div class="account-sessions"><span>Download your profile, boards, settings and files as one JSON file.</span><a class="secondary-btn" href="' + esc(appRoot + '/api/account/export') + '" download>↓ Export my data</a></div>'
    + (isDemo ? '' : '<div class="modal-label">Delete account</div><div class="account-sessions account-danger"><span>Permanently delete your account and every board you own. People you shared boards with lose access.</span><button class="danger-btn" data-action="delete-account">Delete account</button></div>')
    + '</div></div></div>';
  if (isDemo) $('#modal-root').querySelectorAll('.account-form input, .account-form button').forEach(element => { element.disabled = true; });
  const emailInput = $('#account-email');
  emailInput?.addEventListener('input', () => { $('.account-email-password').hidden = emailInput.value.trim().toLowerCase() === user.email; });
  $('#account-profile-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/api/account', { method: 'PATCH', body: JSON.stringify({ name: $('#account-name').value, email: emailInput.value, currentPassword: $('#account-email-password').value }) });
      applyAccountUser(result.user);
      notify('Profile updated');
    } catch (error) { button.disabled = false; notify(error.message); }
  });
  $('#account-password-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    if ($('#account-new-password').value !== $('#account-confirm-password').value) return notify('The new passwords don’t match');
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api('/api/account/password', { method: 'POST', body: JSON.stringify({ currentPassword: $('#account-current-password').value, newPassword: $('#account-new-password').value }) });
      modal.otherSessions = 0;
      renderModal();
      notify('Password changed. Other sessions were signed out.');
    } catch (error) { button.disabled = false; notify(error.message); }
  });
  if (modal.otherSessions === undefined) loadAccountSessions();
}
async function loadAccountSessions() {
  try {
    const result = await api('/api/account');
    if (modal?.type !== 'account') return;
    modal.otherSessions = result.otherSessions;
    modal.storage = result.storage;
    renderModal();
  } catch (error) { if (error.status === 401) handleSessionExpired(); }
}
// Updates the signed-in user everywhere their name appears without losing the open dialog.
function applyAccountUser(user) {
  state.user = { ...state.user, ...user };
  state.boards.forEach(board => (board.members || []).forEach(member => { if (member.id === user.id) { member.name = user.name; member.initials = user.avatar; } }));
  const keep = modal;
  renderApp();
  modal = keep;
  renderModal();
}
function renderBoardFiltersModal() {
  const board = currentBoard();
  const labels = boardLabels(board);
  const members = (board.members || []).filter(member => member && member.id);
  const labelRows = labels.length ? labels.map(label => { const on = state.labelFilter.includes(label.key); return '<button class="filter-option ' + (on ? 'selected' : '') + '" data-action="toggle-label-filter" data-key="' + esc(label.key) + '" aria-pressed="' + on + '"><span class="label-dot ' + esc(label.color) + '"></span><span>' + esc(label.name) + '</span><span class="member-check">' + (on ? '✓' : '') + '</span></button>'; }).join('') : '<p class="modal-hint">No labels on this board yet.</p>';
  const memberRows = members.length ? members.map(member => { const on = state.memberFilter.includes(member.id); return '<button class="filter-option ' + (on ? 'selected' : '') + '" data-action="toggle-member-filter" data-member-id="' + esc(member.id) + '" aria-pressed="' + on + '"><span class="member-avatar" style="background:' + safePublicColor(member.color) + '">' + esc(member.initials || initials(member.name)) + '</span><span>' + esc(member.name) + '</span><span class="member-check">' + (on ? '✓' : '') + '</span></button>'; }).join('') : '<p class="modal-hint">No members on this board yet.</p>';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Filter cards</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Show cards that have at least one of the selected labels. When you also pick members, cards must be assigned to at least one of them.</p><div class="modal-label">Labels</div><div class="filter-options">' + labelRows + '</div><div class="modal-label">Members</div><div class="filter-options">' + memberRows + '</div></div><div class="modal-form-footer"><button class="ghost-btn" data-action="clear-board-filters" ' + (boardFilterCount() ? '' : 'disabled') + '>Clear filters</button>' + (canEditBoard(board) ? '<button class="ghost-btn" data-action="manage-labels">Manage labels</button>' : '') + '<button class="primary-btn close" data-action="close-modal">Done</button></div></div></div>';
}
function renderDueModal() {
  const cardModal = modal.previousModal;
  const card = currentBoard().lists.find(list => list.id === cardModal?.listId)?.cards.find(item => item.id === cardModal?.cardId);
  if (!card) { modal = null; return renderModal(); }
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Due date</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><form class="modal-form" id="due-form"><div class="modal-body"><div class="due-fields"><div class="field"><label for="due-date">Date</label><input class="inline-input" id="due-date" type="date" required value="' + esc(card.due ? toLocalDateInput(card.due) : '') + '" /></div><div class="field"><label for="due-time">Time <span class="optional">(optional)</span></label><input class="inline-input" id="due-time" type="time" value="' + esc(card.due && card.dueHasTime ? toLocalTimeInput(card.due) : '') + '" /></div></div><div class="due-quick"><button type="button" class="ghost-btn" data-due-offset="0">Today</button><button type="button" class="ghost-btn" data-due-offset="1">Tomorrow</button><button type="button" class="ghost-btn" data-due-offset="7">In a week</button></div></div><div class="modal-form-footer">' + (card.due ? '<button type="button" class="ghost-btn due-remove" id="due-remove">Remove</button>' : '') + '<button type="button" class="ghost-btn close" data-action="close-modal">Cancel</button><button type="submit" class="primary-btn">Save</button></div></form></div></div>';
  $('#modal-root').querySelectorAll('[data-due-offset]').forEach(button => button.addEventListener('click', () => {
    const date = new Date();
    date.setDate(date.getDate() + Number(button.dataset.dueOffset));
    $('#due-date').value = toLocalDateInput(date);
  }));
  $('#due-remove')?.addEventListener('click', () => {
    card.due = '';
    delete card.dueHasTime;
    delete card.dueComplete;
    modal = modal.previousModal;
    persist(); renderModal(); renderBoardOnly(); notify('Due date removed');
  });
  $('#due-form').addEventListener('submit', event => {
    event.preventDefault();
    const date = $('#due-date').value;
    if (!date) return;
    const time = $('#due-time').value;
    const value = new Date(date + 'T' + (time || '17:00') + ':00');
    if (Number.isNaN(value.getTime())) return notify('Choose a valid date');
    card.due = value.toISOString();
    if (time) card.dueHasTime = true; else delete card.dueHasTime;
    modal = modal.previousModal;
    persist(); renderModal(); renderBoardOnly(); notify('Due date saved');
  });
}
function renderMoveCardModal() {
  const cardModal = modal.previousModal;
  const sourceBoard = currentBoard();
  const sourceList = sourceBoard.lists.find(list => list.id === cardModal?.listId);
  const card = sourceList?.cards.find(item => item.id === cardModal?.cardId);
  if (!card) { modal = null; return renderModal(); }
  const boards = state.boards.filter(board => !board.archived && canEditBoard(board) && (board.lists || []).length);
  const targetBoard = boards.find(board => board.id === modal.targetBoardId) || sourceBoard;
  const lists = targetBoard.lists || [];
  const targetListId = lists.some(list => list.id === modal.targetListId) ? modal.targetListId : (targetBoard.id === sourceBoard.id ? sourceList.id : lists[0]?.id);
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Move or copy card</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint transfer-card-title">' + esc(card.title) + '</p><div class="field"><label for="transfer-board">Board</label><select class="inline-input" id="transfer-board">' + boards.map(board => '<option value="' + esc(board.id) + '" ' + (board.id === targetBoard.id ? 'selected' : '') + '>' + esc(board.title) + (board.id === sourceBoard.id ? ' (current)' : '') + '</option>').join('') + '</select></div><div class="field" style="margin-top:12px"><label for="transfer-list">List</label><select class="inline-input" id="transfer-list">' + lists.map(list => '<option value="' + esc(list.id) + '" ' + (list.id === targetListId ? 'selected' : '') + '>' + esc(list.title) + (list.id === sourceList.id ? ' (current)' : '') + '</option>').join('') + '</select></div><p class="modal-hint move-card-note">Copies start without comments. Card members who aren’t on the destination board are no longer shown.</p></div><div class="modal-form-footer"><button type="button" class="ghost-btn close" data-action="close-modal">Cancel</button><button type="button" class="secondary-btn" id="transfer-copy">Copy</button><button type="button" class="primary-btn" id="transfer-confirm">Move</button></div></div></div>';
  $('#transfer-board').addEventListener('change', event => { modal.targetBoardId = event.target.value; modal.targetListId = null; renderModal(); $('#transfer-board')?.focus(); });
  $('#transfer-list').addEventListener('change', event => { modal.targetListId = event.target.value; });
  const destination = () => {
    const board = state.boards.find(item => item.id === $('#transfer-board').value);
    return { board, list: board?.lists.find(item => item.id === $('#transfer-list').value) };
  };
  $('#transfer-confirm').addEventListener('click', () => {
    const { board, list } = destination();
    if (!board || !list) return;
    if (list.id === sourceList.id) { modal = cardModal; return renderModal(); }
    const index = sourceList.cards.findIndex(item => item.id === card.id);
    sourceList.cards.splice(index, 1);
    list.cards.push(card);
    modal = null;
    persist(); renderModal(); renderBoardOnly();
    const where = (board.id === sourceBoard.id ? '' : board.title + ' › ') + list.title;
    notify('Card moved to ' + where, { actionLabel: 'Undo', onAction: () => {
      const liveSource = state.boards.find(item => item.id === sourceBoard.id)?.lists.find(item => item.id === sourceList.id);
      const at = list.cards.findIndex(item => item.id === card.id);
      if (!liveSource || at < 0) return notify('The card couldn’t be moved back');
      list.cards.splice(at, 1);
      liveSource.cards.splice(Math.min(index, liveSource.cards.length), 0, card);
      persist(); renderBoardOnly(); notify('Card moved back');
    } });
  });
  $('#transfer-copy').addEventListener('click', () => {
    const { board, list } = destination();
    if (!board || !list) return;
    const copy = JSON.parse(JSON.stringify(card));
    copy.id = uid('card');
    copy.comments = [];
    copy.createdAt = new Date().toISOString();
    delete copy.updatedAt;
    delete copy.archived;
    list.cards.push(copy);
    if (!workspaceFits()) { list.cards = list.cards.filter(item => item.id !== copy.id); return notify(workspaceFullMessage); }
    modal = cardModal;
    persist(); renderModal(); renderBoardOnly();
    notify('Copy added to ' + (board.id === sourceBoard.id ? '' : board.title + ' › ') + list.title);
  });
}
function eachBoardLabel(board, key, apply) {
  (board.lists || []).forEach(list => (list.cards || []).forEach(card => {
    if (!(card.labels || []).some(label => String(label.name || '').trim().toLowerCase() === key)) return;
    apply(card);
  }));
}
function renderBoardLabelsModal() {
  const board = currentBoard();
  const labels = boardLabels(board, true);
  const rows = labels.length ? labels.map(label => '<div class="board-label-row"><span class="label ' + esc(label.color) + '">' + esc(label.name) + '</span><span class="board-label-count">' + label.count + (label.count === 1 ? ' card' : ' cards') + '</span><div class="label-color-picker">' + labelColors.map(color => '<button type="button" class="label-color-swatch ' + color.id + (label.color === color.id ? ' selected' : '') + '" data-action="recolor-label" data-key="' + esc(label.key) + '" data-color="' + color.id + '" aria-pressed="' + (label.color === color.id) + '" aria-label="' + color.name + ' for ' + esc(label.name) + '" title="' + color.name + '"></button>').join('') + '</div><button class="ghost-btn" data-action="rename-label" data-key="' + esc(label.key) + '">Rename</button><button class="ghost-btn board-label-delete" data-action="delete-label" data-key="' + esc(label.key) + '">Delete</button></div>').join('') : '<div class="empty"><strong>No labels yet</strong><span>Add a label from any card to see it here.</span></div>';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small modal--labels" data-stop><div class="modal-head"><h2>Board labels</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Changes apply to every card on this board, including archived cards.</p><div class="board-label-list">' + rows + '</div></div><div class="modal-form-footer"><button class="primary-btn close" data-action="close-modal">Done</button></div></div></div>';
}
function ownerMemberProfile() { return { id: state.user.id, name: state.user.name, initials: state.user.avatar || initials(state.user.name), color: '#17b897', role: 'owner' }; }
function addBoardToWorkspace(newBoard) {
  state.boards.push(newBoard);
  ensureBoardSlugs(state.boards);
  state.boardId = newBoard.id;
  state.view = 'board';
  state.labelFilter = []; state.memberFilter = [];
  rememberBoard(newBoard);
  updateBoardUrl(newBoard);
  persist();
  modal = null;
  renderApp();
}
function renderCreateBoardModal() {
  const options = boardTemplates.map(template => '<label class="template-option ' + (modal.template === template.id ? 'selected' : '') + '"><input type="radio" name="board-template" value="' + template.id + '" ' + (modal.template === template.id ? 'checked' : '') + ' /><span><strong>' + esc(template.name) + '</strong><small>' + esc(template.description) + '</small></span></label>').join('');
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Create a board</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><form class="modal-form" id="create-board-form"><div class="modal-body"><div class="field"><label for="create-board-title">Board name</label><input class="inline-input" id="create-board-title" placeholder="e.g. Product launch" autocomplete="off" required value="' + esc(modal.title || '') + '" /></div><fieldset class="template-options"><legend class="modal-label">Start from</legend>' + options + '</fieldset></div><div class="modal-form-footer"><button type="button" class="ghost-btn close" data-action="close-modal">Cancel</button><button type="submit" class="primary-btn">Create board</button></div></form></div></div>';
  $('#create-board-title').addEventListener('input', event => { modal.title = event.target.value; });
  $('#modal-root').querySelectorAll('input[name="board-template"]').forEach(input => input.addEventListener('change', () => { modal.template = input.value; $('#modal-root').querySelectorAll('.template-option').forEach(option => option.classList.toggle('selected', option.contains(input))); }));
  $('#create-board-form').addEventListener('submit', event => {
    event.preventDefault();
    const title = $('#create-board-title').value.trim().slice(0, 160);
    if (!title) return;
    const template = boardTemplates.find(item => item.id === modal.template) || boardTemplates[0];
    addBoardToWorkspace({ id: uid('board'), title, description: '', color: '#8f7aea', background: 'aurora', starred: false, members: [ownerMemberProfile()], lists: template.lists.map(name => ({ id: uid('list'), title: name, cards: [] })) });
    notify('Board created');
  });
  $('#create-board-title').focus();
}
function renderDuplicateBoardModal() {
  const board = currentBoard();
  const cardCount = allCards(board).length;
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Duplicate board</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><form class="modal-form" id="duplicate-board-form"><div class="modal-body"><div class="field"><label for="duplicate-board-title">New board name</label><input class="inline-input" id="duplicate-board-title" autocomplete="off" required value="' + esc(board.title + ' (copy)') + '" /></div><label class="public-share-toggle duplicate-include-cards"><input id="duplicate-include-cards" type="checkbox" ' + (cardCount ? 'checked' : 'disabled') + ' /><span><strong>Include ' + cardCount + (cardCount === 1 ? ' card' : ' cards') + '</strong><small>Copies keep descriptions, labels, checklists, due dates and attachments. Comments, archived cards, members and sharing are not copied.</small></span></label></div><div class="modal-form-footer"><button type="button" class="ghost-btn close" data-action="close-modal">Cancel</button><button type="submit" class="primary-btn">Duplicate</button></div></form></div></div>';
  $('#duplicate-board-form').addEventListener('submit', event => {
    event.preventDefault();
    const title = $('#duplicate-board-title').value.trim().slice(0, 160);
    if (!title) return;
    const includeCards = $('#duplicate-include-cards').checked;
    const stamp = new Date().toISOString();
    const copy = {
      id: uid('board'), title, description: board.description || '', color: board.color, background: board.background, starred: false, members: [ownerMemberProfile()],
      lists: board.lists.map(list => ({ id: uid('list'), title: list.title, cards: includeCards ? liveCards(list).map(card => {
        const cloned = JSON.parse(JSON.stringify(card));
        return { ...cloned, id: uid('card'), comments: [], members: [], createdAt: stamp, updatedAt: undefined };
      }) : [] }))
    };
    copy.lists.forEach(list => list.cards.forEach(card => delete card.updatedAt));
    state.boards.push(copy);
    const fits = workspaceFits();
    state.boards.pop();
    if (!fits) return notify(workspaceFullMessage);
    addBoardToWorkspace(copy);
    notify('Board duplicated');
  });
  $('#duplicate-board-title').focus();
  $('#duplicate-board-title').select();
}
async function loadActivity(target) {
  try {
    const result = await api('/api/boards/' + encodeURIComponent(target.boardId) + '/activity' + (target.cardId ? '?card=' + encodeURIComponent(target.cardId) : ''));
    target.entries = result.activity || [];
  } catch (error) {
    target.entries = [];
    target.error = error.message || 'Activity could not be loaded.';
  }
  if (modal === target) renderModal();
}
function activityActor(entry, board) {
  if (entry.actorId === state.user?.id) return 'You';
  return (board.members || []).find(member => member.id === entry.actorId)?.name || entry.actorName || 'Someone';
}
function activitySentence(entry, board, forCard) {
  const strong = value => '<strong>' + esc(value) + '</strong>';
  const live = entry.cardId && allCards(board).some(item => item.card.id === entry.cardId);
  const cardName = forCard ? 'this card' : live ? '<button class="activity-card-link" data-action="open-activity-card" data-id="' + esc(entry.cardId) + '">' + esc(entry.cardTitle) + '</button>' : strong(entry.cardTitle);
  switch (entry.type) {
    case 'board-created': return 'created this board';
    case 'list-added': return 'added the list ' + strong(entry.listTitle);
    case 'list-renamed': return 'renamed the list ' + strong(entry.from) + ' to ' + strong(entry.to);
    case 'list-deleted': return 'deleted the list ' + strong(entry.listTitle);
    case 'card-created': return 'added ' + cardName + ' to ' + strong(entry.listTitle) + (entry.via === 'extension' ? ' from the browser extension' : '');
    case 'card-renamed': return 'renamed ' + strong(entry.from) + ' to ' + cardName;
    case 'card-moved': return 'moved ' + cardName + ' from ' + strong(entry.from) + ' to ' + strong(entry.listTitle);
    case 'card-archived': return 'archived ' + cardName;
    case 'card-restored': return 'restored ' + cardName;
    case 'card-completed': return 'marked ' + cardName + ' complete';
    case 'card-deleted': return 'deleted ' + cardName;
    case 'comment-added': return 'commented on ' + cardName + (entry.text ? '<span class="activity-quote">' + esc(entry.text) + '</span>' : '');
    case 'bulk-change': return 'made ' + Number(entry.count || 0) + ' more changes';
    default: return 'changed the board';
  }
}
function renderActivityModal() {
  const board = state.boards.find(item => item.id === modal.boardId) || currentBoard();
  const forCard = Boolean(modal.cardId);
  const title = forCard ? 'Card history' : 'Board activity';
  let body;
  if (!modal.entries) body = '<p class="modal-hint">Loading…</p>';
  else if (modal.error) body = '<p class="modal-hint">' + esc(modal.error) + '</p>';
  else if (!modal.entries.length) body = '<p class="modal-hint">' + (forCard ? 'No recorded changes to this card yet.' : 'No recorded activity yet. Changes appear here as people work on the board.') + '</p>';
  else body = '<ol class="activity-list">' + modal.entries.map(entry => '<li class="activity-entry"><span class="activity-text"><strong>' + esc(activityActor(entry, board)) + '</strong> ' + activitySentence(entry, board, forCard) + '</span><time datetime="' + esc(entry.at) + '" title="' + esc(new Date(entry.at).toLocaleString()) + '">' + esc(timeAgo(entry.at)) + '</time></li>').join('') + '</ol>';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small activity-modal" data-stop><div class="modal-head"><h2>' + title + '</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body">' + body + '</div></div></div>';
}
// j/k keyboard focus: moves within the focused card's list, or starts at the first card.
function focusAdjacentCard(current, step) {
  if (!current) return $('.columns .column:not(.column--collapsed) .card[data-id]')?.focus();
  const cards = [...(current.closest('.column')?.querySelectorAll('.card[data-id]') || [])];
  const next = cards[cards.indexOf(current) + step];
  if (next) next.focus();
}
function renderListMenuModal() {
  const board = currentBoard();
  const list = board.lists.find(item => item.id === modal.listId);
  if (!list) { modal = null; return renderModal(); }
  const others = board.lists.filter(item => item.id !== list.id);
  const count = liveCards(list).length;
  const moveSection = count && others.length
    ? '<div class="modal-label">Move all cards</div><form class="list-move-form" id="list-move-form"><select class="inline-input" id="list-move-target" aria-label="Destination list">' + others.map(item => '<option value="' + esc(item.id) + '">' + esc(item.title) + '</option>').join('') + '</select><button type="submit" class="secondary-btn">Move ' + count + (count === 1 ? ' card' : ' cards') + '</button></form>'
    : '';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>' + esc(list.title) + '</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">' + count + (count === 1 ? ' card' : ' cards') + ' in this list.</p><div class="list-menu-actions"><button class="side-action" data-action="rename-list" data-id="' + esc(list.id) + '">✎ Rename list</button><button class="side-action" data-action="collapse-list" data-id="' + esc(list.id) + '">⇤ Collapse list</button></div><div class="modal-label">Work-in-progress limit</div><form class="list-move-form" id="list-limit-form"><input class="inline-input" id="list-limit-value" type="number" min="0" max="999" inputmode="numeric" placeholder="No limit" value="' + (list.wipLimit > 0 ? list.wipLimit : '') + '" aria-label="Maximum cards in this list" /><button type="submit" class="secondary-btn">Save limit</button></form><p class="modal-hint list-limit-hint">The card count turns amber at the limit and red above it. Leave empty for no limit.</p>' + moveSection + (count > 1 ? '<div class="modal-label">Sort cards</div><div class="list-sort-options">' + [['due', 'Due date'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['title', 'Title A–Z']].map(([key, name]) => '<button class="secondary-btn" data-action="sort-list" data-id="' + esc(list.id) + '" data-sort="' + key + '">' + name + '</button>').join('') + '</div>' : '') + '<div class="modal-label">Danger zone</div><button class="danger-btn" data-action="delete-list" data-id="' + esc(list.id) + '">Delete list' + (count ? ' and its ' + count + (count === 1 ? ' card' : ' cards') : '') + '</button></div></div></div>';
  $('#list-limit-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const value = Math.floor(Number($('#list-limit-value').value));
    if (value > 0) list.wipLimit = Math.min(value, 999); else delete list.wipLimit;
    modal = null;
    persist(); renderModal(); renderBoardOnly();
    notify(list.wipLimit ? 'Limit set to ' + list.wipLimit + ' cards' : 'Limit removed');
  });
  $('#list-move-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const destination = board.lists.find(item => item.id === $('#list-move-target').value);
    if (!destination) return;
    const moving = liveCards(list);
    list.cards = list.cards.filter(card => card.archived);
    destination.cards.push(...moving);
    const moved = moving.length;
    modal = null;
    persist(); renderModal(); renderBoardOnly();
    notify(moved + (moved === 1 ? ' card' : ' cards') + ' moved to ' + destination.title);
  });
}
function renderShortcutsModal() {
  const rows = [['?', 'Show keyboard shortcuts'], [modKey + ' K', 'Focus card search'], ['/', 'Focus card search'], ['N', 'Create a card'], ['L', 'Create a list'], ['S', 'Open settings'], ['J / K', 'Focus the next or previous card'], ['E or Enter', 'Open the focused card'], ['[ / ]', 'Move the focused card to the previous or next list'], ['Esc', 'Close the current dialog'], [modKey + ' Enter', 'Post or save a comment']];
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Keyboard shortcuts</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Shortcuts stay out of the way while you are typing in a field.</p><div class="shortcut-list">' + rows.map(row => '<div class="shortcut-row"><span>' + esc(row[1]) + '</span><kbd>' + esc(row[0]) + '</kbd></div>').join('') + '</div></div><div class="modal-form-footer"><button class="primary-btn close" data-action="close-modal">Done</button></div></div></div>';
}
function wireDragAndDrop() {
  document.querySelectorAll('.card[draggable=\"true\"]').forEach(card => {
    card.addEventListener('dragstart', event => {
      dragState = { cardId: card.dataset.id, listId: card.dataset.list };
      card.classList.add('is-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', card.dataset.id);
    });
    card.addEventListener('dragend', () => { dragState = null; card.classList.remove('is-dragging'); document.querySelectorAll('.card').forEach(item => item.classList.remove('is-drop-before', 'is-drop-after')); document.querySelectorAll('.column').forEach(column => column.classList.remove('is-drag-target')); });
    card.addEventListener('dragover', event => {
      if (!dragState || dragState.cardId === card.dataset.id) return;
      event.preventDefault();
      event.stopPropagation();
      const placeAfter = event.clientY > card.getBoundingClientRect().top + card.offsetHeight / 2;
      document.querySelectorAll('.card').forEach(item => { if (item !== card) item.classList.remove('is-drop-before', 'is-drop-after'); });
      card.classList.toggle('is-drop-before', !placeAfter);
      card.classList.toggle('is-drop-after', placeAfter);
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-drop-before', 'is-drop-after'));
    card.addEventListener('drop', event => {
      if (!dragState || dragState.cardId === card.dataset.id) return;
      event.preventDefault();
      event.stopPropagation();
      const placeAfter = event.clientY > card.getBoundingClientRect().top + card.offsetHeight / 2;
      const moved = moveCard(dragState.cardId, dragState.listId, card.dataset.list, card.dataset.id, placeAfter);
      if (moved) notify('Card order updated');
      dragState = null;
    });
  });
  document.querySelectorAll('.column').forEach(column => {
    column.addEventListener('dragover', event => { if (columnDragState) return; event.preventDefault(); column.classList.add('is-drag-target'); });
    column.addEventListener('dragleave', event => { if (columnDragState) return; if (!column.contains(event.relatedTarget)) column.classList.remove('is-drag-target'); });
    column.addEventListener('drop', event => {
      if (columnDragState) return;
      event.preventDefault();
      column.classList.remove('is-drag-target');
      if (!dragState) return;
      const position = cardDropPosition(column, event.clientY);
      const moved = moveCard(dragState.cardId, dragState.listId, column.dataset.list, position.targetCardId, position.placeAfter);
      if (moved) notify('Card moved to ' + currentBoard().lists.find(list => list.id === column.dataset.list).title);
      dragState = null;
    });
  });
}
// Touch drag and drop. Mobile browsers don't start HTML drag and drop from a touch, so a long
// press on a card picks it up and pointer events move a floating copy until it is dropped.
const touchDragDelay = 350;
let touchDrag = null;
let suppressNextCardClick = false;
function clearDropIndicators() {
  document.querySelectorAll('.card').forEach(item => item.classList.remove('is-drop-before', 'is-drop-after'));
  document.querySelectorAll('.column').forEach(column => column.classList.remove('is-drag-target'));
}
function touchDropTarget(x, y) {
  const element = document.elementFromPoint(x, y);
  const column = element?.closest('.columns .column[data-list]:not(.column--collapsed)');
  if (!column) return null;
  const position = cardDropPosition(column, y);
  return { column, ...position };
}
function showTouchDropTarget(target) {
  clearDropIndicators();
  if (!target) return;
  const card = target.targetCardId && target.column.querySelector('.card[data-id="' + CSS.escape(target.targetCardId) + '"]');
  if (card) card.classList.add(target.placeAfter ? 'is-drop-after' : 'is-drop-before');
  else target.column.classList.add('is-drag-target');
}
function startTouchDrag() {
  const { card, x, y } = touchDrag;
  if (!card.isConnected) { touchDrag = null; return; }
  const rect = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add('touch-drag-ghost');
  ghost.removeAttribute('data-action');
  ghost.style.width = rect.width + 'px';
  document.body.appendChild(ghost);
  Object.assign(touchDrag, { active: true, ghost, offsetX: x - rect.left, offsetY: y - rect.top });
  dragState = { cardId: card.dataset.id, listId: card.dataset.list };
  card.classList.add('is-dragging');
  document.body.classList.add('is-touch-dragging');
  navigator.vibrate?.(10);
  moveTouchDrag(x, y);
  autoScrollTouchDrag();
}
function moveTouchDrag(x, y) {
  touchDrag.x = x; touchDrag.y = y;
  touchDrag.ghost.style.transform = 'translate(' + (x - touchDrag.offsetX) + 'px,' + (y - touchDrag.offsetY) + 'px) rotate(2deg)';
  touchDrag.target = touchDropTarget(x, y);
  showTouchDropTarget(touchDrag.target);
}
// Scrolls the board while the finger rests near an edge of it.
function autoScrollTouchDrag() {
  if (!touchDrag?.active) return;
  const scroller = $('.board-scroll');
  if (scroller) {
    const rect = scroller.getBoundingClientRect();
    const edge = 48;
    const dx = touchDrag.x < rect.left + edge ? -12 : touchDrag.x > rect.right - edge ? 12 : 0;
    const dy = touchDrag.y < rect.top + edge ? -10 : touchDrag.y > rect.bottom - edge ? 10 : 0;
    if (dx || dy) { scroller.scrollBy(dx, dy); moveTouchDrag(touchDrag.x, touchDrag.y); }
  }
  requestAnimationFrame(autoScrollTouchDrag);
}
function endTouchDrag(drop) {
  if (!touchDrag) return;
  clearTimeout(touchDrag.timer);
  const { active, card, target, ghost } = touchDrag;
  touchDrag = null;
  if (!active) return;
  ghost.remove();
  card.classList.remove('is-dragging');
  document.body.classList.remove('is-touch-dragging');
  clearDropIndicators();
  suppressNextCardClick = true;
  setTimeout(() => { suppressNextCardClick = false; }, 400);
  const source = dragState;
  dragState = null;
  if (!drop || !target || !source) return;
  const moved = moveCard(source.cardId, source.listId, target.column.dataset.list, target.targetCardId, target.placeAfter);
  if (moved) notify(source.listId === target.column.dataset.list ? 'Card order updated' : 'Card moved to ' + currentBoard().lists.find(list => list.id === target.column.dataset.list).title);
}
document.addEventListener('pointerdown', event => {
  if (event.pointerType === 'mouse' || touchDrag || modal) return;
  const card = event.target.closest?.('.columns .card[draggable="true"]');
  if (!card || event.target.closest('button, a, input, textarea')) return;
  touchDrag = { card, pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, active: false };
  touchDrag.timer = setTimeout(startTouchDrag, touchDragDelay);
});
document.addEventListener('pointermove', event => {
  if (!touchDrag || event.pointerId !== touchDrag.pointerId) return;
  if (touchDrag.active) { event.preventDefault(); return moveTouchDrag(event.clientX, event.clientY); }
  // Moving before the long press completes is a scroll, not a drag.
  if (Math.hypot(event.clientX - touchDrag.startX, event.clientY - touchDrag.startY) > 8) endTouchDrag(false);
});
document.addEventListener('pointerup', event => { if (touchDrag && event.pointerId === touchDrag.pointerId) endTouchDrag(true); });
document.addEventListener('pointercancel', event => { if (touchDrag && event.pointerId === touchDrag.pointerId) endTouchDrag(false); });
// While a card is held, the page must not scroll or show the long-press menu.
document.addEventListener('touchmove', event => { if (touchDrag?.active) event.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', event => { if (touchDrag) event.preventDefault(); });
document.addEventListener('click', event => {
  if (!suppressNextCardClick || !event.target.closest?.('.card')) return;
  suppressNextCardClick = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);
function wireColumnDragAndDrop() {
  const clearColumnDragStyles = () => document.querySelectorAll('.column').forEach(column => column.classList.remove('is-list-dragging', 'is-list-drop-before', 'is-list-drop-after'));
  document.querySelectorAll('.column-drag[draggable="true"]').forEach(handle => {
    handle.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const lists = currentBoard().lists;
      const index = lists.findIndex(list => list.id === handle.dataset.list);
      const offset = event.key === 'ArrowLeft' ? -1 : 1;
      const target = lists[index + offset];
      if (!target) return;
      event.preventDefault();
      const moved = moveList(handle.dataset.list, target.id, offset > 0);
      if (moved) {
        document.querySelectorAll('.column-drag').forEach(nextHandle => { if (nextHandle.dataset.list === handle.dataset.list) nextHandle.focus(); });
        notify('List moved ' + (offset < 0 ? 'left' : 'right'));
      }
    });
    handle.addEventListener('dragstart', event => {
      columnDragState = { listId: handle.dataset.list };
      handle.closest('.column').classList.add('is-list-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', 'boardy-list');
    });
    handle.addEventListener('dragend', () => { columnDragState = null; clearColumnDragStyles(); });
  });
  document.querySelectorAll('.column').forEach(column => {
    column.addEventListener('dragover', event => {
      if (!columnDragState || column.dataset.list === columnDragState.listId) return;
      event.preventDefault();
      const placeAfter = event.clientX > column.getBoundingClientRect().left + column.offsetWidth / 2;
      column.classList.toggle('is-list-drop-before', !placeAfter);
      column.classList.toggle('is-list-drop-after', placeAfter);
    });
    column.addEventListener('dragleave', event => {
      if (!column.contains(event.relatedTarget)) column.classList.remove('is-list-drop-before', 'is-list-drop-after');
    });
    column.addEventListener('drop', event => {
      if (!columnDragState || column.dataset.list === columnDragState.listId) return;
      event.preventDefault();
      event.stopPropagation();
      const placeAfter = event.clientX > column.getBoundingClientRect().left + column.offsetWidth / 2;
      const moved = moveList(columnDragState.listId, column.dataset.list, placeAfter);
      columnDragState = null;
      if (moved) notify('List order updated');
    });
  });
}
function openCard(cardId, listId) {
  const list = currentBoard()?.lists.find(item => item.id === listId);
  const card = list && list.cards.find(item => item.id === cardId);
  modal = { type: 'card', cardId, listId, originalTitle: card ? card.title : '' };
  setCardSaveStatus('Saved');
  renderModal();
}
// Card titles cannot be blank: an emptied title falls back to the title the card had when opened.
function restoreEmptyCardTitle() {
  if (modal?.type !== 'card') return false;
  const card = selectedCard().card;
  if (!card || String(card.title || '').trim()) return false;
  card.title = String(modal.originalTitle || '').trim() || 'Untitled card';
  persist();
  notify('Card titles can’t be empty, so the previous title was restored');
  return true;
}
function findCardById(boardId, cardId) {
  const board = state.boards.find(item => item.id === boardId);
  for (const list of board?.lists || []) {
    const card = list.cards.find(item => item.id === cardId);
    if (card) return card;
  }
  return null;
}
function selectedCard() { const board = currentBoard(); const list = board.lists.find(item => item.id === modal.listId); return { card: list && list.cards.find(item => item.id === modal.cardId), list }; }
function finishModalRender(previousModel, focusRef) {
  const dialog = $('#modal-root .modal');
  if (!dialog) return;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.tabIndex = -1;
  const heading = dialog.querySelector('.modal-head h2');
  if (heading) {
    if (!heading.id) heading.id = 'boardy-dialog-title';
    dialog.setAttribute('aria-labelledby', heading.id);
  } else if ($('#detail-title', dialog)) dialog.setAttribute('aria-label', 'Card details: ' + $('#detail-title', dialog).value);
  if (modal !== previousModel) dialog.focus({ preventScroll: true });
  else if (focusRef) {
    const restored = focusRef.id ? document.getElementById(focusRef.id) : [...dialog.querySelectorAll('[data-action]')].find(item => item.dataset.action === focusRef.action && item.dataset.id === focusRef.idValue && item.dataset.index === focusRef.index);
    restored?.focus({ preventScroll: true });
  }
  dialogModel = modal;
  syncCardUrl();
}
function renderModal() {
  const root = $('#modal-root');
  if (!modal) {
    if (root) root.innerHTML = '';
    dialogModel = null;
    syncCardUrl();
    const returnTarget = dialogReturnFocus;
    dialogReturnFocus = null;
    if (returnTarget) requestAnimationFrame(() => {
      let target = returnTarget;
      if (!target.isConnected && target.dataset?.action) target = [...document.querySelectorAll('[data-action]')].find(item => item.dataset.action === returnTarget.dataset.action && item.dataset.id === returnTarget.dataset.id && item.dataset.list === returnTarget.dataset.list) || null;
      target?.isConnected && target.focus({ preventScroll: true });
    });
    return;
  }
  if (!dialogModel && !dialogReturnFocus && document.activeElement !== document.body) dialogReturnFocus = document.activeElement;
  const previousModel = dialogModel;
  const active = document.activeElement;
  const focusRef = active && active.closest('#modal-root .modal') ? { id: active.id, action: active.dataset.action, idValue: active.dataset.id, index: active.dataset.index } : null;
  if (modal.type === 'settings') { renderSettings(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'activity') { renderActivityModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'board-settings') { renderBoardSettings(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'archived-boards') { renderArchivedBoards(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'input') { renderInputModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'label') { renderLabelModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'board-color') { renderBoardColorModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'create-card') { renderCardCreateModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'confirm') { renderConfirmModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'share') { renderShareModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'shortcuts') { renderShortcutsModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'archived-cards') { renderArchivedCardsModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'account') { renderAccountModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'board-filters') { renderBoardFiltersModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'due') { renderDueModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'transfer-card') { renderMoveCardModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'board-labels') { renderBoardLabelsModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'create-board') { renderCreateBoardModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'duplicate-board') { renderDuplicateBoardModal(); finishModalRender(previousModel, focusRef); return; }
  if (modal.type === 'list-menu') { renderListMenuModal(); finishModalRender(previousModel, focusRef); return; }
  const board = currentBoard();
  const selected = selectedCard(); const card = selected.card; const list = selected.list;
  if (!card) { modal = null; return renderModal(); }
  const done = (card.checklist || []).filter(item => item.done).length;
  const labels = (card.labels || []).map((label, index) => '<button class=\"label ' + esc(label.color || '') + '\" data-action=\"remove-label\" data-index=\"' + index + '\">' + esc(label.name) + ' ×</button>').join('');
  const checks = (card.checklist || []).map((item, index) => {
    if (card.hideCheckedItems && item.done && modal.editingCheckIndex !== index) return '';
    if (modal.editingCheckIndex === index) return '<div class=\"checklist-item checklist-item--editing\"><input class=\"inline-input checklist-edit-input\" id=\"check-edit-' + index + '\" value=\"' + esc(item.text) + '\" aria-label=\"Edit checklist item\"/><div class=\"checklist-item-actions\"><button class=\"checklist-action checklist-action--save\" data-action=\"save-check\" data-index=\"' + index + '\" title=\"Save checklist item\" aria-label=\"Save checklist item\">✓</button><button class=\"checklist-action\" data-action=\"cancel-check\" data-index=\"' + index + '\" title=\"Cancel editing\" aria-label=\"Cancel editing\">×</button></div></div>';
    return '<div class=\"checklist-item ' + (item.done ? 'done' : '') + '\"><label class=\"checklist-check\"><input type=\"checkbox\" data-action=\"toggle-check\" data-index=\"' + index + '\" ' + (item.done ? 'checked' : '') + '/><span>' + esc(item.text) + '</span></label><div class=\"checklist-item-actions\"><button class=\"checklist-action\" data-action=\"edit-check\" data-index=\"' + index + '\" title=\"Edit checklist item\" aria-label=\"Edit checklist item\">✎</button><button class=\"checklist-action\" data-action=\"move-check-up\" data-index=\"' + index + '\" title=\"Move item up\" aria-label=\"Move item up\" ' + (index === 0 ? 'disabled' : '') + '>↑</button><button class=\"checklist-action\" data-action=\"move-check-down\" data-index=\"' + index + '\" title=\"Move item down\" aria-label=\"Move item down\" ' + (index === card.checklist.length - 1 ? 'disabled' : '') + '>↓</button><button class=\"checklist-action\" data-action=\"check-to-card\" data-index=\"' + index + '\" title=\"Turn into a card\" aria-label=\"Turn item into a card\">⇱</button><button class=\"checklist-action checklist-action--delete\" data-action=\"remove-check\" data-index=\"' + index + '\" title=\"Delete checklist item\" aria-label=\"Delete checklist item\">×</button></div></div>';
  }).join('');
  const attachments = (card.attachments || []).map((attachment, index) => {
    const data = fileSrc(attachment.data);
    const name = attachment.name || 'Attachment';
    const preview = isImageAttachment(attachment) ? '<img src="' + esc(data) + '" alt="' + esc(name) + '"/>' : '<span class="attachment-icon" aria-hidden="true">⎙</span>';
    const content = preview + '<span>' + esc(name) + '</span>';
    const body = data ? '<a class="attachment-link" href="' + esc(data) + '" download="' + esc(name) + '" title="Download ' + esc(name) + '">' + content + '</a>' : content;
    const cover = cardCover(card);
    const isCover = Boolean(cover) && cover === attachment;
    const coverControl = !isImageAttachment(attachment) ? '' : isCover
      ? '<button class="attachment-cover-btn is-cover" data-action="hide-cover" title="Stop showing this image on the card">Cover · Hide</button>'
      : '<button class="attachment-cover-btn" data-action="make-cover" data-index="' + index + '" title="Show this image on the card">Make cover</button>';
    return '<div class="attachment' + (isCover ? ' is-cover' : '') + '">' + body + coverControl + '<button class="remove-attachment" data-action="remove-attachment" data-index="' + index + '" aria-label="Remove ' + esc(name) + '" title="Remove attachment">×</button></div>';
  }).join('');
  const comments = (card.comments || []).map((comment, index) => renderComment(comment, index, board)).join('');
  const availableMembers = board.members && board.members.length ? board.members : [{ id: 'member_you', name: state.user.name, initials: state.user.avatar || initials(state.user.name), color: '#17b897' }];
  const memberPicker = modal.memberPicker ? '<div class=\"member-picker\"><div class=\"member-picker-title\">People on this board</div>' + availableMembers.map(member => { const selected = (card.members || []).includes(member.id); return '<button class=\"member-option ' + (selected ? 'selected' : '') + '\" data-action=\"toggle-member\" data-member-id=\"' + esc(member.id) + '\" aria-pressed=\"' + selected + '\"><span class=\"member-avatar\" style=\"background:' + safePublicColor(member.color) + '\">' + esc(member.initials || initials(member.name)) + '</span><span>' + esc(member.name) + '</span><span class=\"member-check\">' + (selected ? '✓' : '') + '</span></button>'; }).join('') + '</div>' : '';
  root.innerHTML = '<div class=\"modal-layer\" data-action=\"close-modal\"><div class=\"modal modal--card\" data-stop><div class=\"modal-head\"><div style=\"flex:1\"><div class=\"modal-label card-dialog-meta\" style=\"margin-top:0\"><span>' + esc(list.title) + '</span>' + (card.createdAt ? '<span class=\"card-dates\" title=\"Created ' + esc(new Date(card.createdAt).toLocaleString()) + (card.updatedAt ? ' · Updated ' + esc(new Date(card.updatedAt).toLocaleString()) : '') + '\">Created ' + esc(timeAgo(card.createdAt)) + (card.updatedAt ? ' · Updated ' + esc(timeAgo(card.updatedAt)) : '') + '</span>' : (card.updatedAt ? '<span class=\"card-dates\">Updated ' + esc(timeAgo(card.updatedAt)) + '</span>' : '')) + '</div><input class=\"detail-input\" id=\"detail-title\" value=\"' + esc(card.title) + '\" /></div><button class=\"icon-btn close\" data-action=\"close-modal\" aria-label=\"Close\">×</button></div><div class=\"modal-body\"><div class=\"card-layout\"><div><div class=\"modal-label\">Description</div><textarea class=\"detail-input description-input\" id=\"detail-description\" placeholder=\"Add a description to your card...\">' + esc(card.description || '') + '</textarea><div class=\"modal-label\">Labels</div><div class=\"labels\" id=\"detail-labels\">' + labels + '<button class=\"ghost-btn\" style=\"padding:3px 5px;font-size:12px\" data-action=\"add-label\">＋ Add label</button></div><div class=\"modal-label checklist-head\"><span>Checklist</span><span class=\"checklist-head-meta\">' + (done ? '<button class=\"checklist-toggle-done\" data-action=\"toggle-hide-checked\">' + (card.hideCheckedItems ? 'Show ' + done + ' completed' : 'Hide completed') + '</button>' : '') + '<span style=\"color:var(--muted-2)\">' + done + '/' + (card.checklist || []).length + '</span></span></div><div>' + checks + '</div><div class=\"checklist-add\"><input class=\"inline-input\" id=\"check-item\" placeholder=\"Add an item\" /><button class=\"secondary-btn\" data-action=\"add-check\">Add</button></div><div class=\"modal-label\">Attachments</div><div class=\"attachment-grid\">' + attachments + '</div><label class=\"secondary-btn\" style=\"display:inline-flex;margin-top:10px;font-size:12px;cursor:pointer\">＋ Add attachment<input id=\"attachment-input\" type=\"file\" multiple hidden /></label><div class=\"comments\"><div class=\"modal-label activity-head\" style=\"margin-top:0\"><span>Activity</span>' + (state.user ? '<button class=\"checklist-toggle-done\" data-action=\"card-history\">History</button>' : '') + '</div>' + comments + '<div class=\"comment-compose\"><span class=\"avatar\">' + esc(state.user.avatar || initials(state.user.name)) + '</span><textarea class=\"field input\" id=\"comment-input\" placeholder=\"Write a comment... (' + modKey + ' Enter to post)\"></textarea><button class=\"primary-btn\" data-action=\"add-comment\">Post</button></div></div></div><aside class=\"detail-side\"><div class=\"modal-label\" style=\"margin-top:0\">Add to card</div><button class=\"side-action\" data-action=\"set-due\">◷ ' + (card.due ? 'Due ' + esc(formatDue(card).replace(/^(Today|Tomorrow|Yesterday|In )/, word => word.toLowerCase())) : 'Due date') + '</button>' + (card.due ? '<label class=\"side-action due-complete ' + (card.dueComplete ? 'is-complete' : '') + '\"><input type=\"checkbox\" data-action=\"toggle-due-complete\" ' + (card.dueComplete ? 'checked' : '') + ' /> ' + (card.dueComplete ? 'Completed' : 'Mark complete') + '</label>' : '') + '<button class=\"side-action\" data-action=\"add-label\">▰ Labels</button><button class=\"side-action\" data-action=\"add-member\">♙ Members</button>' + memberPicker + '<div class=\"modal-label\">Card actions</div><button class=\"side-action\" data-action=\"copy-card-link\">⧉ Copy link</button><button class=\"side-action\" data-action=\"transfer-card\">⇄ Move or copy</button><button class=\"side-action\" data-action=\"duplicate-card\">▣ Duplicate</button><button class=\"side-action\" data-action=\"' + (card.archived ? 'restore-card' : 'archive-card') + '\">' + (card.archived ? '↺ Restore card' : '⇩ Archive card') + '</button><button class=\"side-action\" data-action=\"delete-card\" style=\"color:#ff9e7a\">⌫ Delete card</button></aside></div></div></div></div>';
  if (!canEditBoard(board)) {
    root.classList.add('card-modal-read-only');
    $('#detail-title', root).readOnly = true;
    $('#detail-description', root).readOnly = true;
    root.querySelectorAll('input[type="checkbox"], .checklist-item-actions, .checklist-add, #detail-labels button, .remove-attachment, .attachment-cover-btn, .checklist-toggle-done, .detail-side .side-action, .comment-compose, label[for="attachment-input"]').forEach(element => element.remove());
    $('#attachment-input', root)?.closest('label')?.remove();
    const detailSide = $('.detail-side', root);
    if (detailSide) detailSide.innerHTML = '<div class="modal-label" style="margin-top:0">Access</div><p class="modal-hint">You have read-only access to this board.</p><button class="side-action" data-action="copy-card-link">⧉ Copy link</button>';
  }
  const closeButton = $('.modal-head .close', root);
  closeButton?.insertAdjacentHTML('beforebegin', '<span class="card-save-status" role="status" aria-live="polite">' + esc(cardSaveStatus) + '</span>');
  setCardSaveStatus(cardSaveStatus);
  if (card.archived) $('.modal-body', root)?.insertAdjacentHTML('afterbegin', '<div class="archived-card-banner"><span>This card is archived and hidden from the board.</span>' + (canEditBoard(board) ? '<button class="secondary-btn" data-action="restore-card">Restore</button>' : '') + '</div>');
  const commentComposer = $('.comment-compose', root);
  if (commentComposer) commentComposer.innerHTML = '<span class="avatar">' + esc(state.user.avatar || initials(state.user.name)) + '</span><div class="comment-editor"><textarea id="comment-input" placeholder="Write a comment..." aria-label="Write a comment"></textarea><div class="comment-editor-footer"><span class="comment-hint">' + modKey + ' Enter to post</span><button class="primary-btn comment-submit" data-action="add-comment">Post <kbd>' + (isApplePlatform ? '⌘↵' : 'Ctrl ↵') + '</kbd></button></div></div>';
  wireDescriptionEditor(root, card, canEditBoard(board));
  $('#detail-title').addEventListener('input', event => { selectedCard().card.title = event.target.value; persist(); });
  $('#detail-title').addEventListener('blur', event => { if (restoreEmptyCardTitle()) event.target.value = selectedCard().card?.title || ''; });
  $('#detail-description').addEventListener('input', event => { selectedCard().card.description = event.target.value; persist(); });
  $('#detail-description').addEventListener('keydown', event => { if (event.key === 'Escape' && selectedCard().card?.description) { event.preventDefault(); event.stopPropagation(); setDescriptionMode('preview'); } });
  $('#attachment-input')?.addEventListener('change', handleAttachments);
  finishModalRender(previousModel, focusRef);
}
// Descriptions are edited as Markdown in "Write" and read in "Preview", which also makes links clickable.
function setDescriptionMode(mode, focus = false) {
  if (modal?.type !== 'card') return;
  const card = selectedCard().card;
  const textarea = $('#detail-description');
  const preview = $('#description-preview');
  if (!card || !textarea || !preview) return;
  if (mode === 'preview' && !String(card.description || '').trim()) mode = 'write';
  modal.descriptionMode = mode;
  preview.innerHTML = renderMarkdown(card.description || '');
  textarea.hidden = mode !== 'write';
  preview.hidden = mode !== 'preview';
  document.querySelectorAll('[data-desc-tab]').forEach(tab => { const on = tab.dataset.descTab === mode; tab.classList.toggle('active', on); tab.setAttribute('aria-selected', String(on)); });
  if (focus && mode === 'write') { textarea.focus(); textarea.setSelectionRange(textarea.value.length, textarea.value.length); }
}
function wireDescriptionEditor(root, card, editable) {
  const textarea = $('#detail-description', root);
  if (!textarea) return;
  textarea.insertAdjacentHTML('afterend', '<div class="description-view markdown" id="description-preview" ' + (editable ? 'tabindex="0" title="Click to edit"' : '') + ' hidden></div>');
  if (editable) textarea.insertAdjacentHTML('beforebegin', '<div class="description-tabs" role="tablist" aria-label="Description"><button type="button" role="tab" data-desc-tab="write">Write</button><button type="button" role="tab" data-desc-tab="preview">Preview</button><span class="markdown-hint">Markdown: **bold**, *italic*, `code`, - lists, - [ ] tasks</span></div>');
  if (!editable) {
    textarea.hidden = true;
    const preview = $('#description-preview', root);
    preview.hidden = false;
    preview.innerHTML = String(card.description || '').trim() ? renderMarkdown(card.description) : '<p class="description-empty">No description.</p>';
    return;
  }
  setDescriptionMode(modal.descriptionMode || (String(card.description || '').trim() ? 'preview' : 'write'));
  root.querySelectorAll('[data-desc-tab]').forEach(tab => tab.addEventListener('click', () => setDescriptionMode(tab.dataset.descTab, true)));
  const preview = $('#description-preview', root);
  preview.addEventListener('click', event => { if (!event.target.closest('a')) setDescriptionMode('write', true); });
  preview.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('a')) { event.preventDefault(); setDescriptionMode('write', true); } });
}
// Comments store the author's id so they can be edited by their author, and so a renamed
// member's comments show their current name. Older comments only carry the name.
function commentAuthorName(comment, board) {
  const member = comment.authorId && (board.members || []).find(item => item.id === comment.authorId);
  return member?.name || (comment.authorId === state.user?.id ? state.user.name : comment.author) || 'A Boardy user';
}
function canEditComment(comment) { return Boolean(state.user) && comment.authorId === state.user.id; }
function canDeleteComment(comment, board) { return canEditComment(comment) || canManageBoard(board); }
function renderComment(comment, index, board) {
  const author = commentAuthorName(comment, board);
  const editable = canEditBoard(board);
  if (modal.editingCommentIndex === index && editable && canEditComment(comment)) {
    return '<div class="comment"><span class="avatar">' + esc(initials(author)) + '</span><div class="comment-body comment-body--editing"><b>' + esc(author) + '</b><textarea class="inline-input comment-edit-input" id="comment-edit-' + index + '" aria-label="Edit comment">' + esc(comment.text) + '</textarea><div class="comment-edit-actions"><button class="primary-btn" data-action="save-comment" data-index="' + index + '">Save</button><button class="ghost-btn" data-action="cancel-comment" data-index="' + index + '">Cancel</button></div></div></div>';
  }
  const actions = editable ? [
    canEditComment(comment) ? '<button class="comment-action" data-action="edit-comment" data-index="' + index + '">Edit</button>' : '',
    canDeleteComment(comment, board) ? '<button class="comment-action comment-action--delete" data-action="delete-comment" data-index="' + index + '">Delete</button>' : ''
  ].join('') : '';
  return '<div class="comment"><span class="avatar">' + esc(initials(author)) + '</span><div class="comment-body"><b>' + esc(author) + '</b><div class="markdown">' + renderMarkdown(comment.text) + '</div><div class="comment-meta"><time title="' + esc(comment.time ? new Date(comment.time).toLocaleString() : '') + '">' + esc(formatDate(comment.time)) + '</time>' + (comment.editedAt ? '<span class="comment-edited" title="Edited ' + esc(new Date(comment.editedAt).toLocaleString()) + '">· edited</span>' : '') + actions + '</div></div></div>';
}
const settingsSections = [['appearance', 'Appearance'], ['account', 'Account'], ['backup', 'Backup']];
function renderSettings() {
  const themes = themeOptions.map(theme => '<button class="theme-choice" id="theme-' + theme.id + '" data-action="set-theme" data-theme="' + theme.id + '"><strong>' + theme.name + '</strong><div class="theme-preview ' + theme.preview + '"></div></button>').join('');
  const wallpapers = wallpaperOptions.map(option => '<button class="wallpaper-choice" id="wallpaper-' + option.id + '" data-action="set-wallpaper" data-wallpaper="' + option.id + '"><div class="wallpaper-swatch wallpaper-' + option.id + '"></div><span>' + option.name + '</span></button>').join('')
    + '<button class="wallpaper-choice" id="wallpaper-upload" data-action="upload-wallpaper"><div class="wallpaper-swatch wallpaper-file"></div><span>Upload image</span></button>';
  const accountHint = 'Change your profile or password, see where you are signed in, check your storage, or delete your account.';
  const panels = {
    appearance: '<div class="modal-label">Theme</div><div class="settings-grid theme-grid">' + themes + '</div>'
      + '<div class="modal-label">Wallpaper</div><div class="settings-grid wallpaper-grid">' + wallpapers + '</div>'
      + '<input id="wallpaper-input" type="file" accept="image/*" hidden /><p class="modal-hint settings-note">Your own image can be up to 4 MB. It stays in your Boardy workspace.</p>',
    account: '<div class="modal-label">Signed in as</div><div class="settings-account-row"><span class="avatar">' + esc(state.user.avatar || initials(state.user.name)) + '</span><div><strong>' + esc(state.user.name) + '</strong><small>' + esc(state.user.email) + '</small></div><button class="secondary-btn" data-action="account">Manage account</button></div><p class="modal-hint settings-note">' + accountHint + '</p>',
    backup: '<div class="modal-label">Export and import</div><div class="backup-panel"><div><strong>Portable workspace backup</strong><p>Export every board, card, attachment, theme, wallpaper, and layout preference to one JSON file.</p></div><div class="backup-actions"><button class="secondary-btn" data-action="export-backup">↓ Export</button><label class="secondary-btn">↑ Import<input id="backup-input" type="file" accept="application/json,.json" hidden /></label></div></div>'
  };
  const tabs = settingsSections.map(([id, name]) => '<button class="settings-tab" role="tab" id="settings-tab-' + id + '" aria-controls="settings-panel-' + id + '" data-action="settings-section" data-section="' + id + '">' + name + '</button>').join('');
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--settings" data-stop><div class="modal-head"><h2>Settings</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body settings-layout"><div class="settings-nav" role="tablist" aria-label="Settings sections" aria-orientation="vertical">' + tabs + '</div><div class="settings-panels">'
    + settingsSections.map(([id]) => '<section class="settings-panel" role="tabpanel" id="settings-panel-' + id + '" aria-labelledby="settings-tab-' + id + '">' + panels[id] + '</section>').join('')
    + '</div></div></div></div>';
  $('#wallpaper-input').addEventListener('change', handleWallpaper);
  $('#backup-input').addEventListener('change', handleBackupImport);
  $('.settings-nav').addEventListener('keydown', event => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = settingsSections.findIndex(([id]) => id === event.target.dataset.section);
    const [next] = settingsSections[(index + step + settingsSections.length) % settingsSections.length];
    showSettingsSection(next);
    $('#settings-tab-' + next).focus();
  });
  showSettingsSection(modal.section || 'appearance');
  syncSettingsChoices();
}
// Switching sections and picking a theme or wallpaper update the open dialog in place, so
// keyboard focus and the scroll position stay where they are.
function showSettingsSection(section) {
  modal.section = section;
  for (const [id] of settingsSections) {
    const tab = $('#settings-tab-' + id);
    tab.setAttribute('aria-selected', String(id === section));
    tab.tabIndex = id === section ? 0 : -1;
    $('#settings-panel-' + id).hidden = id !== section;
  }
}
function syncSettingsChoices() {
  const mark = (button, active) => { button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); };
  document.querySelectorAll('#modal-root .theme-choice').forEach(button => mark(button, button.dataset.theme === state.theme));
  document.querySelectorAll('#modal-root .wallpaper-choice').forEach(button => mark(button, button.dataset.wallpaper ? button.dataset.wallpaper === state.wallpaper : isImageValue(state.wallpaper)));
}
function renderBoardSettings() {
  const board = currentBoard();
  const hasBackground = isImageValue(board.background);
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Customize board</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Choose a background image for this board. Columns and cards will stay layered above it.</p><div class="board-background-preview" id="board-background-preview"><span>' + (hasBackground ? 'Current board background' : 'No board background selected') + '</span></div><div class="board-background-actions"><label class="secondary-btn">＋ Choose image<input id="board-background-input" type="file" accept="image/*" hidden /></label><button class="ghost-btn" data-action="clear-board-background" ' + (hasBackground ? '' : 'disabled') + '>Remove image</button></div><p class="modal-hint board-background-note">Images are kept in this workspace and included in backups. Maximum size: 4 MB.</p></div></div></div>';
  $('#modal-root .modal-head h2').textContent = 'Board Settings';
  if (hasBackground) $('#board-background-preview').style.backgroundImage = 'url("' + fileSrc(board.background) + '")';
  $('#board-background-input').addEventListener('change', handleBoardBackground);
  $('#modal-root .modal-body').insertAdjacentHTML('beforeend', '<div class="modal-label">Board actions</div><div class="modal-label">Export</div><div class="board-export-actions"><button class="secondary-btn" data-action="export-board" data-format="md">Download Markdown</button><button class="secondary-btn" data-action="export-board" data-format="csv">Download CSV</button></div><div class="board-danger-actions"><button class="secondary-btn" data-action="duplicate-board">Duplicate board</button><button class="secondary-btn" data-action="archive-board">Archive board</button><button class="danger-btn" data-action="delete-board">Delete board</button></div>');
}
function renderArchivedBoards() {
  const archived = state.boards.filter(board => board.archived);
  const rows = archived.length ? archived.map(board => '<div class="archived-board-row"><div><strong>' + esc(board.title) + '</strong><span>' + allCards(board).length + ' cards</span></div><div class="archived-board-actions"><button class="secondary-btn" data-action="unarchive-board" data-id="' + esc(board.id) + '">Restore</button><button class="ghost-btn archived-delete" data-action="delete-board" data-id="' + esc(board.id) + '">Delete</button></div></div>').join('') : '<div class="empty"><strong>No archived boards</strong><span>Archived boards will appear here.</span></div>';
  $('#modal-root').innerHTML = '<div class="modal-layer" data-action="close-modal"><div class="modal modal--small" data-stop><div class="modal-head"><h2>Archived boards</h2><button class="icon-btn close" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body"><p class="modal-hint">Restore a board to return it to your workspace, or delete it permanently.</p><div class="archived-board-list">' + rows + '</div></div></div></div>';
}
const fileToDataUrl = file => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
const workspaceFullMessage = 'Your boards hold too much text to save. Delete some cards or boards first.';
async function handleAttachments(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  const board = currentBoard();
  const cardId = selectedCard().card?.id;
  if (!cardId) return;
  let added = 0;
  for (const file of files) {
    if (file.size > maxAttachmentBytes) { notify(file.name + ' is larger than 1 MB'); continue; }
    if (!file.size) { notify(file.name + ' is empty'); continue; }
    let ref;
    try { ref = await uploadFile(file, file.type, { board }); }
    catch (error) { notify(file.name + ' wasn’t added. ' + error.message); break; }
    // The board may have been reloaded during the upload, so the card is looked up again.
    const card = findCardById(board.id, cardId);
    if (!card) return;
    card.attachments = (card.attachments || []).concat([{ name: file.name, type: file.type, size: file.size, data: ref }]);
    added += 1;
    persist();
  }
  if (!added) return;
  renderModal(); renderBoardOnly();
}
async function uploadImage(file, label, board) {
  if (!file.type.startsWith('image/')) { notify('Choose an image file'); return ''; }
  if (file.size > maxImageBytes) { notify(label + ' must be smaller than 4 MB'); return ''; }
  try { return await uploadFile(file, file.type, { kind: 'image', board }); }
  catch (error) { notify(error.message); return ''; }
}
async function handleWallpaper(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const ref = await uploadImage(file, 'Wallpaper');
  if (!ref) return;
  state.wallpaper = ref;
  setPreferences(); persist();
  if (modal?.type === 'settings') syncSettingsChoices();
}
async function handleBoardBackground(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const boardId = currentBoard().id;
  const ref = await uploadImage(file, 'Board backgrounds', currentBoard());
  const board = state.boards.find(item => item.id === boardId);
  if (!ref || !board) return;
  board.background = ref;
  persist(); applyBoardBackground();
  if ($('#board-background-preview')) renderBoardSettings();
  notify('Board background updated');
}

// ---------- backups ----------

// Every place a workspace can point at a file.
function fileSlots(data) {
  const slots = [{ holder: data, key: 'wallpaper', type: '', limit: maxImageBytes }];
  for (const board of data.boards || []) {
    slots.push({ holder: board, key: 'background', type: '', limit: maxImageBytes });
    for (const list of board.lists || []) for (const card of list.cards || []) for (const attachment of card.attachments || []) {
      if (attachment) slots.push({ holder: attachment, key: 'data', type: attachment.type, limit: maxAttachmentBytes });
    }
  }
  return slots;
}
function dataUrlToBlob(value) {
  const match = value.match(/^data:([^;,]*)(?:;[^;,]*)*;base64,(.*)$/s);
  if (!match) return null;
  try { return new Blob([Uint8Array.from(atob(match[2]), char => char.charCodeAt(0))], { type: match[1] }); }
  catch { return null; }
}
// Backups are self-contained: each file is written into them as a data URL.
async function inlineBackupFiles(data) {
  const cache = new Map();
  for (const { holder, key, type } of fileSlots(data)) {
    const ref = holder[key];
    if (!isFileRef(ref)) continue;
    if (!cache.has(ref)) {
      const response = await fetch(fileSrc(ref));
      if (!response.ok) throw new Error('One of your files could not be read. Reload Boardy and try again.');
      const blob = await response.blob();
      cache.set(ref, await fileToDataUrl(type ? new Blob([blob], { type }) : blob));
    }
    holder[key] = cache.get(ref);
  }
}
// Uploads a backup's files before it is applied. Files over the limit are left out and counted;
// any other failure stops the import, so nothing is replaced by an incomplete copy.
async function uploadBackupFiles(data) {
  const cache = new Map();
  let skipped = 0;
  for (const { holder, key, limit } of fileSlots(data)) {
    const value = holder[key];
    if (typeof value !== 'string' || !value.startsWith('data:') || value.length <= 4096) continue;
    if (!cache.has(value)) {
      const blob = dataUrlToBlob(value);
      if (!blob || blob.size > limit) { holder[key] = key === 'wallpaper' ? 'aurora' : ''; skipped += 1; continue; }
      cache.set(value, await uploadFile(blob, blob.type, { kind: limit === maxImageBytes ? 'image' : 'attachment' }));
    }
    holder[key] = cache.get(value);
  }
  return skipped;
}
function workspaceBackup() {
  return { format: backupFormat, version: backupVersion, exportedAt: new Date().toISOString(), data: { boards: state.boards, theme: state.theme, wallpaper: state.wallpaper, sidebarCollapsed: state.sidebarCollapsed } };
}
function downloadText(filename, text, type) {
  const blob = new Blob([text], { type });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
async function exportWorkspaceBackup() {
  notify('Preparing your backup…');
  try {
    const backup = JSON.parse(JSON.stringify(workspaceBackup()));
    await inlineBackupFiles(backup.data);
    downloadText('boardy-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(backup, null, 2), 'application/json');
    notify('Backup downloaded');
  } catch (error) { notify(error.message || 'Could not create the backup'); }
}
function boardExportFilename(board, extension) {
  return (String(board.slug || board.title || 'board').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'board') + '-' + new Date().toISOString().slice(0, 10) + '.' + extension;
}
function exportCardMembers(card, board) {
  return cardMemberIds(card, board).map(memberId => (board.members || []).find(member => member.id === memberId)?.name).filter(Boolean);
}
// Date-only due dates (no dueHasTime) export as the local calendar date.
function localDateKey(value) { const date = new Date(value); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); }
function exportDue(card) { return card.due ? (card.dueHasTime ? new Date(card.due).toISOString() : localDateKey(card.due)) : ''; }
// Active cards only, in board order, as readable Markdown with GitHub-style task lists.
function boardToMarkdown(board) {
  const lines = ['# ' + board.title];
  if (board.description) lines.push('', board.description);
  for (const list of board.lists || []) {
    lines.push('', '## ' + list.title);
    const cards = liveCards(list);
    if (!cards.length) { lines.push('', '_No cards_'); continue; }
    for (const card of cards) {
      lines.push('', '### ' + (card.dueComplete ? '~~' + card.title + '~~' : card.title));
      const meta = [];
      if ((card.labels || []).length) meta.push('Labels: ' + card.labels.map(label => label.name).join(', '));
      if (card.due) meta.push('Due: ' + (card.dueHasTime ? new Date(card.due).toLocaleString() : localDateKey(card.due)) + (card.dueComplete ? ' (complete)' : ''));
      const members = exportCardMembers(card, board);
      if (members.length) meta.push('Members: ' + members.join(', '));
      if (meta.length) lines.push('', meta.map(item => '- ' + item).join('\n'));
      if (card.description) lines.push('', card.description.trim());
      if ((card.checklist || []).length) lines.push('', card.checklist.map(item => '- [' + (item.done ? 'x' : ' ') + '] ' + item.text).join('\n'));
    }
  }
  return lines.join('\n') + '\n';
}
function csvCell(value) {
  let text = String(value ?? '');
  // Keep spreadsheet apps from treating exported text as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
function boardToCsv(board) {
  const rows = [['List', 'Title', 'Description', 'Labels', 'Due', 'Due complete', 'Members', 'Checklist done', 'Checklist total', 'Comments', 'Created', 'Updated', 'Link']];
  for (const list of board.lists || []) for (const card of liveCards(list)) {
    const checklist = card.checklist || [];
    rows.push([list.title, card.title, card.description || '', (card.labels || []).map(label => label.name).join('; '), exportDue(card), card.dueComplete ? 'yes' : '', exportCardMembers(card, board).join('; '), checklist.filter(item => item.done).length, checklist.length, (card.comments || []).length, card.createdAt || '', card.updatedAt || '', cardUrl(board, card.id)]);
  }
  return '\ufeff' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
function parseWorkspaceBackup(raw) {
  if (!raw || raw.format !== backupFormat || raw.version !== backupVersion || !raw.data || !Array.isArray(raw.data.boards)) throw new Error('This is not a supported Boardy backup file.');
  if (!raw.data.boards.every(board => board && typeof board === 'object' && typeof board.title === 'string' && Array.isArray(board.lists) && board.lists.every(list => list && typeof list === 'object' && typeof list.title === 'string' && Array.isArray(list.cards)))) throw new Error('This backup has an invalid board structure.');
  if (typeof raw.data.wallpaper !== 'string' || raw.data.wallpaper.length > 6_000_000) throw new Error('This backup has an invalid wallpaper.');
  return { boards: raw.data.boards, theme: themeOptions.some(theme => theme.id === raw.data.theme) ? raw.data.theme : 'dark', wallpaper: raw.data.wallpaper, sidebarCollapsed: Boolean(raw.data.sidebarCollapsed) };
}
async function handleBackupImport(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > maxBackupBytes) return notify('Backup files must be smaller than 80 MB');
  try {
    const workspace = parseWorkspaceBackup(JSON.parse(await file.text()));
    openConfirmModal({ heading: 'Import this backup?', message: 'This replaces every board and workspace preference in your current account. This cannot be undone unless you export a backup first.', confirmLabel: 'Import backup', onConfirm: async () => { let skipped = 0; notify('Importing backup…'); try { skipped = await uploadBackupFiles(workspace); } catch (error) { return notify('Nothing was imported. ' + error.message); } const localRevs = new Map(state.boards.map(item => [item.id, item.rev])); const importedIds = new Set(workspace.boards.map(item => item.id)); state.boards.filter(item => !importedIds.has(item.id) && boardRole(item) === 'owner').forEach(item => deletedBoardIds.add(item.id)); workspace.boards.forEach(item => { if (localRevs.has(item.id)) item.rev = localRevs.get(item.id); else delete item.rev; }); ensureBoardSlugs(workspace.boards); const importedBoard = workspace.boards.find(item => !item.archived) || workspace.boards[0]; state = { ...state, ...workspace, boardId: importedBoard ? importedBoard.id : null, query: '', onlyDue: false, onlyStarred: false }; if (importedBoard && !importedBoard.archived) { rememberBoard(importedBoard); updateBoardUrl(importedBoard, true); } else updateBoardUrl(null, true); persist(); renderApp(); notify(skipped ? 'Backup imported. ' + skipped + (skipped === 1 ? ' file' : ' files') + ' over the size limit left out.' : 'Backup imported'); } });
  } catch (error) { notify(error.message || 'Could not import this backup'); }
}

function handleAction(action, target) {
  const board = currentBoard();
  // With no active board (an empty or fully archived workspace) only workspace-level actions apply.
  if (!board && !['add-board', 'archived-boards', 'unarchive-board', 'delete-board', 'close-modal', 'settings', 'account', 'logout', 'export-backup', 'set-theme', 'set-wallpaper', 'upload-wallpaper', 'settings-section', 'sign-out-others', 'delete-account', 'shortcuts'].includes(action)) return;
  if (!canManageBoard(board) && ['board-settings', 'change-board-color', 'rename-board', 'edit-board-description', 'toggle-star', 'archive-board', 'delete-board', 'duplicate-board', 'invite', 'clear-board-background'].includes(action)) return notify('Only the board owner can do that');
  if (!canEditBoard(board) && ['toggle-card-star', 'move-card-up', 'move-card-down', 'move-card-left', 'move-card-right', 'move-list-left', 'move-list-right', 'add-list', 'rename-list', 'list-menu', 'delete-list', 'sort-list', 'manage-labels', 'recolor-label', 'rename-label', 'delete-label', 'add-card-top', 'add-card', 'toggle-check', 'add-check', 'edit-check', 'cancel-check', 'save-check', 'move-check-up', 'move-check-down', 'remove-check', 'toggle-hide-checked', 'check-to-card', 'add-label', 'remove-label', 'composer-submit', 'composer-cancel', 'composer-paste-split', 'composer-paste-join', 'set-due', 'clear-due', 'toggle-due-complete', 'add-member', 'toggle-member', 'duplicate-card', 'transfer-card', 'delete-card', 'archive-card', 'restore-card', 'remove-attachment', 'make-cover', 'hide-cover', 'add-comment', 'edit-comment', 'save-comment', 'cancel-comment', 'delete-comment'].includes(action)) return;
  if (action === 'open-card') { const returnTo = modal?.type === 'archived-cards' ? modal : null; openCard(target.dataset.id, target.dataset.list); if (returnTo) modal.previousModal = returnTo; return; }
  if (action === 'archived-cards') { modal = { type: 'archived-cards' }; return renderModal(); }
  if (action === 'restore-card' && target.dataset.id) { if (setCardArchived(board.id, target.dataset.list, target.dataset.id, false)) notify('Card restored'); return; }
  if (action === 'open-overview-card') {
    const cardBoard = state.boards.find(item => item.id === target.dataset.board && !item.archived);
    if (!cardBoard) return;
    state.boardId = cardBoard.id;
    return openCard(target.dataset.id, target.dataset.list);
  }
  if (action === 'mine-filter') { state.onlyMine = !state.onlyMine; return renderApp(); }
  if (action === 'board-filters') { modal = { type: 'board-filters' }; return renderModal(); }
  if (action === 'toggle-label-filter' || action === 'toggle-member-filter') {
    const field = action === 'toggle-label-filter' ? 'labelFilter' : 'memberFilter';
    const value = action === 'toggle-label-filter' ? target.dataset.key : target.dataset.memberId;
    state[field] = state[field].includes(value) ? state[field].filter(item => item !== value) : state[field].concat(value);
    const keep = modal; renderApp(); modal = keep; return renderModal();
  }
  if (action === 'clear-board-filters') { state.labelFilter = []; state.memberFilter = []; const keep = modal; renderApp(); modal = keep; return renderModal(); }
  if (action === 'overview-due-filter') { state.onlyDue = !state.onlyDue; return renderApp(); }
  if (action.startsWith('move-card-')) {
    const listIndex = board.lists.findIndex(list => list.id === target.dataset.list);
    const list = board.lists[listIndex];
    const visibleCards = list ? liveCards(list) : [];
    const cardIndex = visibleCards.findIndex(card => card.id === target.dataset.id);
    if (cardIndex < 0) return;
    const direction = action.slice('move-card-'.length);
    if (direction === 'up' || direction === 'down') {
      const neighbor = visibleCards[cardIndex + (direction === 'up' ? -1 : 1)];
      if (neighbor && moveCard(target.dataset.id, list.id, list.id, neighbor.id, direction === 'down')) notify('Card order updated');
    } else {
      const destination = board.lists[listIndex + (direction === 'left' ? -1 : 1)];
      if (destination && moveCard(target.dataset.id, list.id, destination.id)) notify('Card moved to ' + destination.title);
    }
    return;
  }
  if (action === 'move-list-left' || action === 'move-list-right') {
    const index = board.lists.findIndex(list => list.id === target.dataset.id);
    const neighbor = board.lists[index + (action === 'move-list-left' ? -1 : 1)];
    if (neighbor && moveList(target.dataset.id, neighbor.id, action === 'move-list-right')) notify('List order updated');
    return;
  }
  if (action === 'toggle-card-star') {
    const item = board.lists.flatMap(list => list.cards).find(card => card.id === target.dataset.id);
    if (item) { item.starred = !item.starred; persist(); renderBoardOnly(); }
    return;
  }
  if (action === 'close-modal') return dismissModal();
  if (action === 'settings') { modal = { type: 'settings' }; return renderModal(); }
  if (action === 'board-settings') { modal = { type: 'board-settings' }; return renderModal(); }
  if (action === 'board-activity' || action === 'card-history') {
    const cardModal = action === 'card-history' ? openCardModal(modal) : null;
    modal = { type: 'activity', boardId: board.id, cardId: cardModal?.cardId || '', entries: null, previousModal: cardModal ? modal : null };
    renderModal();
    return loadActivity(modal);
  }
  if (action === 'open-activity-card') {
    const found = board.lists.find(list => (list.cards || []).some(item => item.id === target.dataset.id && !item.archived));
    if (!found) return notify('That card is no longer on this board');
    modal = null;
    return openCard(target.dataset.id, found.id);
  }
  if (action === 'archived-boards') { modal = { type: 'archived-boards' }; return renderModal(); }
  if (action === 'archive-board') {
    board.archived = true;
    const next = firstActiveBoard();
    state.boardId = next ? next.id : null;
    state.view = next ? 'board' : 'home';
    if (next) { rememberBoard(next); updateBoardUrl(next, true); } else updateBoardUrl(null, true);
    modal = null;
    persist(); renderApp(); notify('Board archived');
    return;
  }
  if (action === 'unarchive-board') {
    const restored = state.boards.find(item => item.id === target.dataset.id);
    if (!restored) return;
    restored.archived = false;
    state.boardId = restored.id;
    state.view = 'board';
    rememberBoard(restored); updateBoardUrl(restored, true);
    modal = null;
    persist(); renderApp(); notify('Board restored');
    return;
  }
  if (action === 'delete-board') {
    const candidate = target.dataset.id ? state.boards.find(item => item.id === target.dataset.id) : board;
    if (!candidate) return;
    return openConfirmModal({ heading: 'Delete this board permanently?', message: 'This removes the board, its lists, cards, attachments, and activity. This cannot be undone unless you have a backup.', confirmLabel: 'Delete board', onConfirm: () => {
      state.boards = state.boards.filter(item => item.id !== candidate.id);
      deletedBoardIds.add(candidate.id);
      if (state.boardId === candidate.id) {
        const next = firstActiveBoard();
        state.boardId = next ? next.id : null;
        state.view = next ? 'board' : 'home';
        if (next) { rememberBoard(next); updateBoardUrl(next, true); } else updateBoardUrl(null, true);
      }
      modal = null;
      persist(); renderApp(); notify('Board deleted');
    }});
  }
  if (action === 'clear-board-background') { board.background = ''; persist(); applyBoardBackground(board); return renderBoardSettings(); }
  if (action === 'export-backup') return exportWorkspaceBackup();
  if (action === 'export-board') {
    const csv = target.dataset.format === 'csv';
    downloadText(boardExportFilename(board, csv ? 'csv' : 'md'), csv ? boardToCsv(board) : boardToMarkdown(board), csv ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8');
    return notify(csv ? 'CSV downloaded' : 'Markdown downloaded');
  }
  if (action === 'shortcuts') { modal = { type: 'shortcuts' }; return renderModal(); }
  if (action === 'toggle-sidebar') { const sidebar = $('#sidebar'); const isOpen = sidebar.classList.toggle('open'); target.setAttribute('aria-expanded', isOpen); return; }
  if (action === 'toggle-sidebar-collapse') { state.sidebarCollapsed = !state.sidebarCollapsed; persist(); return renderApp(); }
  if (action === 'clear-search') { state.query = ''; renderApp(); $('#search').focus(); return; }
  if (action === 'select-board') { composer = null; const selectedBoard = state.boards.find(item => item.id === target.dataset.id && !item.archived); if (!selectedBoard) return; if (selectedBoard.id !== state.boardId) { state.labelFilter = []; state.memberFilter = []; } state.boardId = selectedBoard.id; state.view = 'board'; state.query = ''; rememberBoard(selectedBoard); updateBoardUrl(selectedBoard); $('#sidebar')?.classList.remove('open'); return renderApp(); }
  if (action === 'change-board-color') return openBoardColorModal(state.boards.find(item => item.id === target.dataset.id) || board);
  if (action === 'home' || action === 'starred') { $('#sidebar')?.classList.remove('open'); state.view = action; state.query = ''; state.onlyStarred = false; state.onlyDue = false; return renderApp(); }
  if (action === 'due-filter') { state.view = 'board'; state.onlyDue = !state.onlyDue; return renderApp(); }
  if (action === 'starred-filter') { state.view = 'board'; state.onlyStarred = !state.onlyStarred; return renderApp(); }
  if (action === 'add-board') { modal = { type: 'create-board', template: 'basic' }; return renderModal(); }
  if (action === 'duplicate-board') { modal = { type: 'duplicate-board', previousModal: modal, includeCards: true }; return renderModal(); }
  if (action === 'rename-board') return openInputModal({ heading: 'Rename board', label: 'Board name', value: board.title, submitLabel: 'Save changes', onSubmit: title => { board.title = title; persist(); renderApp(); }});
  if (action === 'edit-board-description') return openInputModal({ heading: 'Describe this board', label: 'Board description', value: board.description || '', placeholder: 'What is this board for?', submitLabel: 'Save description', onSubmit: description => { board.description = description; persist(); renderApp(); }});
  if (action === 'toggle-star') { board.starred = !board.starred; persist(); return renderApp(); }
  if (action === 'add-list') return openInputModal({ heading: 'Add a list', label: 'List name', placeholder: 'e.g. Ready for review', submitLabel: 'Add list', onSubmit: title => { board.lists.push({ id: uid('list'), title, cards: [] }); persist(); renderBoardOnly(); }});
  if (action === 'manage-labels') { modal = { type: 'board-labels', previousModal: modal }; return renderModal(); }
  if (action === 'recolor-label') {
    eachBoardLabel(board, target.dataset.key, card => card.labels.forEach(label => { if (String(label.name || '').trim().toLowerCase() === target.dataset.key) label.color = target.dataset.color; }));
    persist(); renderBoardOnly(); return renderModal();
  }
  if (action === 'rename-label') {
    const key = target.dataset.key;
    const current = boardLabels(board, true).find(label => label.key === key);
    if (!current) return;
    return openInputModal({ heading: 'Rename label', label: 'Label name', value: current.name, submitLabel: 'Rename', hint: 'Renaming to an existing label name merges the two.', onSubmit: name => {
      const trimmed = name.trim().slice(0, 80);
      const existing = boardLabels(board, true).find(label => label.key === trimmed.toLowerCase() && label.key !== key);
      eachBoardLabel(board, key, card => {
        card.labels = card.labels.map(label => String(label.name || '').trim().toLowerCase() === key ? { ...label, name: existing ? existing.name : trimmed, color: existing ? existing.color : label.color } : label)
          .filter((label, index, all) => all.findIndex(other => String(other.name).toLowerCase() === String(label.name).toLowerCase()) === index);
      });
      persist(); renderBoardOnly(); notify(existing ? 'Labels merged' : 'Label renamed');
    } });
  }
  if (action === 'delete-label') {
    const key = target.dataset.key;
    const before = new Map();
    eachBoardLabel(board, key, card => { before.set(card, card.labels); card.labels = card.labels.filter(label => String(label.name || '').trim().toLowerCase() !== key); });
    persist(); renderBoardOnly(); renderModal();
    return notify('Label removed from ' + before.size + (before.size === 1 ? ' card' : ' cards'), { actionLabel: 'Undo', onAction: () => {
      before.forEach((labels, card) => { card.labels = labels; });
      persist(); renderBoardOnly(); if (modal) renderModal(); notify('Label restored');
    } });
  }
  if (action === 'collapse-list' || action === 'expand-list') {
    setListCollapsed(target.dataset.id, action === 'collapse-list');
    if (modal?.type === 'list-menu') { modal = null; renderModal(); }
    renderBoardOnly();
    if (action === 'expand-list') requestAnimationFrame(() => $('.column[data-list="' + CSS.escape(target.dataset.id) + '"] .column-title, .column[data-list="' + CSS.escape(target.dataset.id) + '"] .column-cards')?.focus());
    else requestAnimationFrame(() => $('.column[data-list="' + CSS.escape(target.dataset.id) + '"] .column-expand')?.focus());
    return;
  }
  if (action === 'list-menu') { modal = { type: 'list-menu', listId: target.dataset.id }; return renderModal(); }
  if (action === 'sort-list') {
    const list = board.lists.find(item => item.id === target.dataset.id);
    if (!list) return;
    const previous = list.cards.slice();
    const created = card => new Date(card.createdAt || 0).getTime() || 0;
    const due = card => card.due && !card.dueComplete ? new Date(card.due).getTime() : Infinity;
    const sorters = {
      due: (a, b) => due(a) - due(b),
      newest: (a, b) => created(b) - created(a),
      oldest: (a, b) => created(a) - created(b),
      title: (a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base', numeric: true })
    };
    const sorter = sorters[target.dataset.sort];
    if (!sorter) return;
    list.cards = list.cards.map((card, index) => ({ card, index })).sort((a, b) => sorter(a.card, b.card) || a.index - b.index).map(item => item.card);
    modal = null;
    persist(); renderModal(); renderBoardOnly();
    return notify(list.title + ' sorted by ' + target.textContent.toLowerCase(), { actionLabel: 'Undo', onAction: () => { list.cards = previous; persist(); renderBoardOnly(); notify('Previous order restored'); } });
  }
  if (action === 'delete-list') {
    const index = board.lists.findIndex(item => item.id === target.dataset.id);
    if (index < 0) return;
    const [removed] = board.lists.splice(index, 1);
    const boardId = board.id;
    modal = null;
    persist(); renderModal(); renderBoardOnly();
    return notify('List deleted', { actionLabel: 'Undo', onAction: () => {
      const liveBoard = state.boards.find(item => item.id === boardId);
      if (!liveBoard) return notify('That board no longer exists, so the list couldn’t be restored');
      liveBoard.lists.splice(Math.min(index, liveBoard.lists.length), 0, removed);
      persist(); renderBoardOnly();
      notify('List restored');
    } });
  }
  if (action === 'rename-list') { const list = board.lists.find(item => item.id === target.dataset.id); if (!list) return; if (modal?.type === 'list-menu') modal = null; return openInputModal({ heading: 'Rename list', label: 'List name', value: list.title, submitLabel: 'Save changes', onSubmit: title => { list.title = title; persist(); renderBoardOnly(); }}); }
  if (action === 'add-card-top') return openCardCreateModal();
  if (action === 'add-card') { if (board.lists.some(item => item.id === target.dataset.id)) openComposer(target.dataset.id); return; }
  if (action === 'composer-submit') { if (composer?.pastedLines) return; return addComposerCards([$('#composer-input')?.value || '']); }
  if (action === 'composer-cancel') return closeComposer();
  if (action === 'composer-paste-split') return addComposerCards(composer?.pastedLines || []);
  if (action === 'composer-paste-join') {
    if (!composer?.pastedLines) return;
    composer.draft = (composer.draft ? composer.draft + ' ' : '') + composer.pastedLines.join(' ');
    composer.pastedLines = null;
    renderBoardOnly();
    return focusComposer();
  }
  if (action === 'invite' || action === 'share') return openShareModal();
  if (action === 'copy-public-board-link') {
    const link = $('#public-share-link').value;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(() => notify('Public link copied')).catch(() => notify('Select and copy the public link'));
    else { $('#public-share-link').select(); document.execCommand('copy'); notify('Public link copied'); }
    return;
  }
  if (action === 'revoke-public-share') return updatePublicShare(false);
  if (action === 'resend-invitation' || action === 'new-invitation-link') return resendBoardInvitation(target.dataset.invitationId, action === 'resend-invitation');
  if (action === 'copy-invitation-link') {
    const link = $('#invitation-link').value;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(() => notify('Invitation link copied')).catch(() => notify('Select and copy the invitation link'));
    else { $('#invitation-link').select(); document.execCommand('copy'); notify('Invitation link copied'); }
    return;
  }
  if (action === 'revoke-invitation') return revokeBoardInvitation(target.dataset.invitationId);
  if (action === 'logout') return logout();
  if (action === 'leave-board') {
    const leaving = board;
    if (canManageBoard(leaving)) return;
    return openConfirmModal({ heading: 'Leave ' + leaving.title + '?', message: 'You will lose access to this board. The owner can invite you again later.', confirmLabel: 'Leave board', onConfirm: async () => {
      try {
        await api('/api/board-membership/leave', { method: 'POST', body: JSON.stringify({ boardId: leaving.id }) });
        state.boards = state.boards.filter(item => item.id !== leaving.id);
        const next = firstActiveBoard();
        state.boardId = next ? next.id : null;
        state.view = 'board';
        if (next) { rememberBoard(next); updateBoardUrl(next, true); } else updateBoardUrl(null, true);
        modal = null;
        renderApp();
        notify('You left ' + leaving.title);
      } catch (error) { renderModal(); notify(error.message); }
    } });
  }
  if (action === 'account') { modal = { type: 'account', previousModal: modal?.type === 'settings' ? modal : null }; return renderModal(); }
  if (action === 'delete-account') {
    return openInputModal({ heading: 'Delete your account?', label: 'Enter your password to confirm', inputType: 'password', danger: true, hint: 'This permanently deletes your account, every board you own with its cards and attachments, and your access to boards shared with you. It cannot be undone. Export your data first if you want a copy.', submitLabel: 'Delete account permanently', onSubmit: async value => {
      try {
        await api('/api/account/delete', { method: 'POST', body: JSON.stringify({ password: value }) });
        try { window.localStorage.removeItem('boardy:last-board:' + state.user.id); } catch {}
        resetClientState();
        updateBoardUrl(null, true);
        renderAuth('login', '');
      } catch (error) { notify(error.message); }
    } });
  }
  if (action === 'sign-out-others') {
    target.disabled = true;
    api('/api/account/sign-out-others', { method: 'POST', body: '{}' }).then(result => {
      if (modal?.type === 'account') { modal.otherSessions = 0; renderModal(); }
      notify(result.removed === 1 ? 'Signed out 1 other session' : 'Signed out ' + result.removed + ' other sessions');
    }).catch(error => { target.disabled = false; notify(error.message); });
    return;
  }
  if (!modal || modal.type !== 'card') {
    if (action === 'set-theme') { state.theme = target.dataset.theme; setPreferences(); persist(); syncSettingsChoices(); }
    if (action === 'set-wallpaper') { state.wallpaper = target.dataset.wallpaper; setPreferences(); persist(); syncSettingsChoices(); }
    if (action === 'upload-wallpaper') $('#wallpaper-input')?.click();
    if (action === 'settings-section') showSettingsSection(target.dataset.section);
    return;
  }
  const selected = selectedCard(); const card = selected.card; const list = selected.list;
  if (!card) return;
  if (action === 'toggle-check') { card.checklist[Number(target.dataset.index)].done = target.checked; persist(); renderModal(); renderBoardOnly(); }
  if (action === 'add-check') { const input = $('#check-item'); if (input.value.trim()) { card.checklist.push({ text: input.value.trim(), done: false }); persist(); renderModal(); } }
  if (action === 'edit-check') { modal.editingCheckIndex = Number(target.dataset.index); renderModal(); requestAnimationFrame(() => $('#check-edit-' + target.dataset.index)?.focus()); }
  if (action === 'cancel-check') { modal.editingCheckIndex = null; renderModal(); }
  if (action === 'save-check') {
    const index = Number(target.dataset.index);
    const input = $('#check-edit-' + index);
    const text = input && input.value.trim();
    if (!text) return notify('Checklist items need a name');
    card.checklist[index].text = text;
    modal.editingCheckIndex = null;
    persist(); renderModal(); notify('Checklist item updated');
  }
  if (action === 'move-check-up' || action === 'move-check-down') {
    const index = Number(target.dataset.index);
    const nextIndex = action === 'move-check-up' ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= card.checklist.length) return;
    [card.checklist[index], card.checklist[nextIndex]] = [card.checklist[nextIndex], card.checklist[index]];
    persist(); renderModal();
  }
  if (action === 'toggle-hide-checked') { if (card.hideCheckedItems) delete card.hideCheckedItems; else card.hideCheckedItems = true; persist(); renderModal(); return; }
  if (action === 'check-to-card') {
    const index = Number(target.dataset.index);
    const item = card.checklist[index];
    if (!item) return;
    const created = newCard(item.text);
    list.cards.splice(list.cards.findIndex(entry => entry.id === card.id) + 1, 0, created);
    card.checklist.splice(index, 1);
    persist(); renderModal(); renderBoardOnly();
    return notify('Card created in ' + list.title, { actionLabel: 'Open', onAction: () => openCard(created.id, list.id) });
  }
  if (action === 'remove-check') {
    const index = Number(target.dataset.index);
    const [removed] = card.checklist.splice(index, 1);
    if (!removed) return;
    const boardId = board.id;
    const cardId = card.id;
    persist(); renderModal(); renderBoardOnly();
    return notify('Checklist item deleted', { actionLabel: 'Undo', onAction: () => {
      const liveCard = findCardById(boardId, cardId);
      if (!liveCard) return notify('That card no longer exists, so the item couldn’t be restored');
      liveCard.checklist = liveCard.checklist || [];
      liveCard.checklist.splice(Math.min(index, liveCard.checklist.length), 0, removed);
      persist(); if (modal?.type === 'card') renderModal(); renderBoardOnly();
      notify('Checklist item restored');
    } });
  }
  if (action === 'add-label') return openLabelModal();
  if (action === 'remove-label') { card.labels.splice(Number(target.dataset.index), 1); persist(); renderModal(); renderBoardOnly(); }
  if (action === 'set-due') { modal = { type: 'due', previousModal: modal }; return renderModal(); }
  if (action === 'toggle-due-complete') { if (target.checked) card.dueComplete = true; else delete card.dueComplete; persist(); renderModal(); renderBoardOnly(); notify(target.checked ? 'Marked complete' : 'Marked not complete'); return; }
  if (action === 'clear-due') { card.due = ''; delete card.dueHasTime; delete card.dueComplete; persist(); renderModal(); renderBoardOnly(); notify('Due date removed'); }
  if (action === 'add-member') { modal.memberPicker = !modal.memberPicker; return renderModal(); }
  if (action === 'toggle-member') {
    const memberId = target.dataset.memberId;
    card.members = card.members || [];
    card.members = card.members.includes(memberId) ? card.members.filter(id => id !== memberId) : card.members.concat(memberId);
    persist(); renderModal(); renderBoardOnly();
  }
  if (action === 'copy-card-link') {
    const link = window.location.origin + cardUrl(board, card.id);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(() => notify('Card link copied')).catch(() => notify(link));
    else notify(link);
    return;
  }
  if (action === 'transfer-card') { modal = { type: 'transfer-card', previousModal: modal }; return renderModal(); }
  if (action === 'duplicate-card') {
    // A copy keeps the card's content but starts with a fresh activity history.
    const copy = JSON.parse(JSON.stringify(card));
    copy.id = uid('card');
    copy.title += ' (copy)';
    copy.comments = [];
    copy.createdAt = new Date().toISOString();
    delete copy.updatedAt;
    delete copy.archived;
    list.cards.splice(list.cards.findIndex(item => item.id === card.id) + 1, 0, copy);
    const message = 'Card duplicated';
    if (!workspaceFits()) { list.cards = list.cards.filter(item => item.id !== copy.id); return notify(workspaceFullMessage); }
    persist(); modal.cardId = copy.id; modal.originalTitle = copy.title; renderModal(); renderBoardOnly(); notify(message);
  }
  if (action === 'delete-card') {
    const index = list.cards.findIndex(item => item.id === card.id);
    if (index < 0) return;
    list.cards.splice(index, 1);
    const boardId = board.id;
    const listId = list.id;
    modal = null;
    persist(); renderModal(); renderBoardOnly();
    return notify('Card deleted', { actionLabel: 'Undo', onAction: () => {
      const liveList = state.boards.find(item => item.id === boardId)?.lists.find(item => item.id === listId);
      if (!liveList) return notify('That list no longer exists, so the card couldn’t be restored');
      liveList.cards.splice(Math.min(index, liveList.cards.length), 0, card);
      persist(); renderBoardOnly();
      notify('Card restored');
    } });
  }
  if (action === 'archive-card' || action === 'restore-card') {
    const archiving = action === 'archive-card';
    const boardId = board.id;
    const listId = list.id;
    const cardId = card.id;
    if (archiving) modal = modal.previousModal || null;
    if (!setCardArchived(boardId, listId, cardId, archiving)) return;
    if (!archiving) return notify('Card restored');
    return notify('Card archived', { actionLabel: 'Undo', onAction: () => { if (setCardArchived(boardId, listId, cardId, false)) notify('Card restored'); } });
  }
  if (action === 'make-cover') {
    const index = Number(target.dataset.index);
    const [image] = card.attachments.splice(index, 1);
    if (!image) return;
    card.attachments.unshift(image);
    delete card.hideCover;
    persist(); renderModal(); renderBoardOnly(); notify('Cover updated');
    return;
  }
  if (action === 'hide-cover') { card.hideCover = true; persist(); renderModal(); renderBoardOnly(); notify('Cover hidden'); return; }
  if (action === 'remove-attachment') { card.attachments.splice(Number(target.dataset.index), 1); persist(); renderModal(); renderBoardOnly(); }
  if (action === 'add-comment') { const input = $('#comment-input'); if (input.value.trim()) { card.comments = (card.comments || []).concat([{ id: uid('comment'), authorId: state.user.id, author: state.user.name, text: input.value.trim(), time: new Date().toISOString() }]); persist(); renderModal(); renderBoardOnly(); } }
  if (action === 'edit-comment') {
    const index = Number(target.dataset.index);
    if (!card.comments?.[index] || !canEditComment(card.comments[index])) return;
    modal.editingCommentIndex = index;
    renderModal();
    requestAnimationFrame(() => { const input = $('#comment-edit-' + index); if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } });
  }
  if (action === 'cancel-comment') { modal.editingCommentIndex = null; renderModal(); }
  if (action === 'save-comment') {
    const index = Number(target.dataset.index);
    const comment = card.comments?.[index];
    const text = $('#comment-edit-' + index)?.value.trim();
    if (!comment || !canEditComment(comment)) return;
    if (!text) return notify('Comments can’t be empty. Delete the comment instead.');
    if (text !== comment.text) { comment.text = text; comment.editedAt = new Date().toISOString(); persist(); }
    modal.editingCommentIndex = null;
    renderModal();
  }
  if (action === 'delete-comment') {
    const index = Number(target.dataset.index);
    const comment = card.comments?.[index];
    if (!comment || !canDeleteComment(comment, board)) return;
    card.comments.splice(index, 1);
    modal.editingCommentIndex = null;
    const boardId = board.id;
    const cardId = card.id;
    persist(); renderModal(); renderBoardOnly();
    return notify('Comment deleted', { actionLabel: 'Undo', onAction: () => {
      const liveCard = findCardById(boardId, cardId);
      if (!liveCard) return notify('That card no longer exists, so the comment couldn’t be restored');
      liveCard.comments = liveCard.comments || [];
      liveCard.comments.splice(Math.min(index, liveCard.comments.length), 0, comment);
      persist(); if (modal?.type === 'card') renderModal(); renderBoardOnly();
      notify('Comment restored');
    } });
  }
}

document.addEventListener('click', event => {
  const sidebar = $('#sidebar');
  if (window.innerWidth <= 900 && sidebar?.classList.contains('open') && !event.target.closest('#sidebar') && !event.target.closest('[data-action="toggle-sidebar"]')) sidebar.classList.remove('open');
  if (event.target.closest('a.text-link')) return;
  const target = event.target.closest('[data-action]');
  if (!target) return;
  if (target.dataset.action === 'close-modal' && event.target.closest('[data-stop]') && !event.target.classList.contains('close')) return;
  if (window.innerWidth <= 900 && sidebar?.classList.contains('open') && target.closest('#sidebar') && target.dataset.action !== 'toggle-sidebar') { sidebar.classList.remove('open'); $('[data-action="toggle-sidebar"]')?.setAttribute('aria-expanded', 'false'); }
  if (!modal && ['open-card', 'open-overview-card', 'settings', 'board-settings', 'archived-boards', 'board-activity', 'add-board', 'change-board-color', 'rename-board', 'edit-board-description', 'add-list', 'rename-list', 'list-menu', 'archived-cards', 'account', 'board-filters', 'duplicate-board', 'add-card-top', 'share', 'invite', 'shortcuts', 'delete-board'].includes(target.dataset.action)) dialogReturnFocus = target;
  handleAction(target.dataset.action, target);
});
document.addEventListener('keydown', event => {
  if (modal && event.key === 'Tab') {
    const dialog = $('#modal-root .modal');
    const focusable = dialog ? [...dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(item => item.getClientRects().length) : [];
    if (!focusable.length) { event.preventDefault(); dialog?.focus(); return; }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!dialog?.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-action="change-board-color"]')) { event.preventDefault(); handleAction('change-board-color', event.target); return; }
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.card[data-action="open-card"]')) { event.preventDefault(); openCard(event.target.dataset.id, event.target.dataset.list); return; }
  if (event.key === 'Enter' && !event.isComposing && !event.shiftKey && modal && modal.type === 'card' && event.target.id === 'check-item') {
    event.preventDefault();
    handleAction('add-check', event.target);
    requestAnimationFrame(() => $('#check-item')?.focus());
    return;
  }
  if (modal?.type === 'card' && event.target.matches?.('.checklist-edit-input') && (event.key === 'Enter' || event.key === 'Escape') && !event.isComposing) {
    event.preventDefault();
    const index = event.target.id.slice('check-edit-'.length);
    handleAction(event.key === 'Enter' ? 'save-check' : 'cancel-check', { dataset: { index } });
    requestAnimationFrame(() => $('#modal-root [data-action="edit-check"][data-index="' + index + '"]')?.focus());
    return;
  }
  if (modal?.type === 'card' && event.target.matches?.('.comment-edit-input') && !event.isComposing && (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key === 'Enter'))) {
    event.preventDefault();
    const index = event.target.id.slice('comment-edit-'.length);
    handleAction(event.key === 'Escape' ? 'cancel-comment' : 'save-comment', { dataset: { index } });
    return;
  }
  if (event.key === 'Escape' && !modal && event.target.id === 'search') {
    event.preventDefault();
    if (state.query) handleAction('clear-search', event.target); else event.target.blur();
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#search') && $('#search').focus(); }
  if (event.key === 'Escape' && modal) dismissModal();
  else if (event.key === 'Escape' && $('#sidebar')?.classList.contains('open')) { $('#sidebar').classList.remove('open'); $('[data-action="toggle-sidebar"]')?.setAttribute('aria-expanded', 'false'); $('[data-action="toggle-sidebar"]')?.focus(); }
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && modal && modal.type === 'card' && document.activeElement === $('#comment-input')) {
    event.preventDefault();
    handleAction('add-comment', $('#comment-input'));
  }
  const typing = event.target && event.target.matches('input, textarea, select, [contenteditable="true"]');
  if (typing || event.metaKey || event.ctrlKey || event.altKey || modal) return;
  if (!state.user || !$('#modal-root')) return;
  const key = event.key.toLowerCase();
  const shortcutBoard = currentBoard();
  const canCreate = Boolean(shortcutBoard && canEditBoard(shortcutBoard) && !isOverview());
  if (key === '?' ) { event.preventDefault(); modal = { type: 'shortcuts' }; return renderModal(); }
  if (key === '/') { event.preventDefault(); return $('#search') && $('#search').focus(); }
  if (key === 'n' && canCreate) { event.preventDefault(); return openCardCreateModal(); }
  const focusedCard = event.target.closest?.('.columns .card[data-id]');
  if (key === 'j' || key === 'k') { event.preventDefault(); return focusAdjacentCard(focusedCard, key === 'j' ? 1 : -1); }
  if (key === 'e' && focusedCard) { event.preventDefault(); return openCard(focusedCard.dataset.id, focusedCard.dataset.list); }
  if ((event.key === '[' || event.key === ']') && focusedCard && canCreate) {
    event.preventDefault();
    const cardId = focusedCard.dataset.id;
    handleAction(event.key === '[' ? 'move-card-left' : 'move-card-right', focusedCard);
    return requestAnimationFrame(() => $('.columns .card[data-id="' + CSS.escape(cardId) + '"]')?.focus());
  }
  if (key === 'l' && canCreate) { event.preventDefault(); return openInputModal({ heading: 'Add a list', label: 'List name', placeholder: 'e.g. Ready for review', submitLabel: 'Add list', onSubmit: title => { currentBoard().lists.push({ id: uid('list'), title, cards: [] }); persist(); renderBoardOnly(); } }); }
  if (key === 's') { event.preventDefault(); modal = { type: 'settings' }; return renderModal(); }
});
// Save before the tab is hidden or closed, and pick up changes made elsewhere
// (other tabs, collaborators, the browser extension) when the tab comes back.
window.addEventListener('pagehide', flushPendingSave);
window.addEventListener('beforeunload', event => {
  flushPendingSave();
  if (saveInFlight && workspacePayload().length >= keepaliveLimitBytes) { event.preventDefault(); event.returnValue = ''; }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingSave();
  else refreshWorkspace();
});
window.addEventListener('focus', () => refreshWorkspace());
// Picks up collaborators' changes and cards added by the extension while the tab stays open.
setInterval(() => refreshWorkspace({ background: true }), backgroundRefreshMs);
window.addEventListener('popstate', () => {
  if (ignoreNextPopstate) { ignoreNextPopstate = false; return; }
  if (!state.user) return;
  if (openCardModal(modal)) restoreEmptyCardTitle();
  modal = null;
  dialogModel = null;
  cardHistoryPushed = false;
  const routedBoard = state.boards.find(board => !board.archived && boardSlug(board) === routeBoardSlug());
  const fallback = state.boards.find(board => !board.archived && board.id === rememberedBoardId(state.user.id)) || firstActiveBoard();
  const selected = routedBoard || fallback;
  if (selected) {
    state.boardId = selected.id;
    state.view = 'board';
    rememberBoard(selected);
  } else {
    state.boardId = null;
    state.view = 'home';
  }
  renderApp();
  openRoutedCard();
});
function renderPublicError(message) {
  $('#app').innerHTML = '<div class="public-error"><div><span class="brand-mark"><span></span><span></span></span><h1>Public board unavailable</h1><p>' + esc(message) + '</p><a class="primary-btn" href="' + esc(workspaceUrl()) + '">Open Boardy</a></div></div>';
}
async function bootPublicBoard(token) {
  try {
    const result = await api('/api/public-board/' + encodeURIComponent(token));
    renderPublicBoard(result.board);
  } catch (error) { renderPublicError(error.message || 'This link may have been disabled or copied incorrectly.'); }
}
async function bootInvitation(token) {
  try {
    // The session comes first: it also says whether sign-up is open here.
    const session = await api('/api/session');
    pendingInvitationToken = token;
    pendingInvitation = (await api('/api/invitations/' + encodeURIComponent(token))).invitation;
    if (session.user) await finishAuthentication(session);
    else renderAuth('login', '', pendingInvitation);
  } catch (error) { pendingInvitationToken = ''; renderAuth('login', error.message); }
}
async function bootWorkspace() {
  try {
    const result = await api('/api/session');
    if (!result.user) return renderAuth('login');
    applySession(result);
    openRoutedCard();
  } catch (error) { renderAuth('login', error.message); }
}
(async function boot() {
  const token = publicShareToken();
  if (token) return bootPublicBoard(token);
  const invite = invitationToken();
  if (invite) return bootInvitation(invite);
  const resetToken = routeMarkerToken('reset-');
  if (resetToken) return bootPasswordReset(resetToken);
  return bootWorkspace();
})();
