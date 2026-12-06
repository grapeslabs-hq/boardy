// Gives an account a new, random password and prints it, for when nobody can receive a reset email.
//
//   node server/reset-password.js person@example.com
//
// Stop Boardy first: the server keeps the data file in memory and would overwrite this change at its next save.
// The account is signed out everywhere; the person signs in with the printed password and changes it under
// Settings → Account. DATA_DIR selects the data directory, as for the server.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './passwords.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataFile = path.join(process.env.DATA_DIR || path.join(root, 'data'), 'boardy.json');
const email = String(process.argv[2] || '').trim().toLowerCase();

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!email) fail('Usage: node server/reset-password.js <email address>');
let store;
try { store = JSON.parse(fs.readFileSync(dataFile, 'utf8')); }
catch (error) { fail(`Cannot read ${dataFile}: ${error.code === 'ENOENT' ? 'there is no data file yet' : error.message}`); }
const user = Array.isArray(store?.users) && store.users.find(item => item.email === email);
if (!user) fail(`No account uses ${email}.`);

const password = crypto.randomBytes(12).toString('base64url');
const credentials = hashPassword(password);
user.passwordSalt = credentials.salt;
user.passwordHash = credentials.hash;
for (const [token, session] of Object.entries(store.sessions || {})) if (session?.userId === user.id) delete store.sessions[token];
if (Array.isArray(store.passwordResets)) store.passwordResets = store.passwordResets.filter(reset => reset.userId !== user.id);

process.umask(0o077);
const temp = `${dataFile}.tmp`;
fs.writeFileSync(temp, JSON.stringify(store));
fs.renameSync(temp, dataFile);
console.log(`New password for ${email}: ${password}`);
console.log('Start Boardy again, sign in with it, and change it under Settings → Account.');
