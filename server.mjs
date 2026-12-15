import { createServer } from 'node:http';
import { createReadStream, mkdirSync } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt, timingSafeEqual, randomBytes, randomUUID, scryptSync, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MAX_SUBSCRIPTION_DAYS = 365;
const MAX_SUBSCRIPTION_MS = MAX_SUBSCRIPTION_DAYS * 86400000;
const ADMIN_TOKEN = process.env.NIGHTSWIFT_ADMIN_TOKEN || '';
if (ADMIN_TOKEN.length < 24) {
  console.error('Set NIGHTSWIFT_ADMIN_TOKEN to a random value of at least 24 characters.');
  process.exit(1);
}
const DATA_DIR = process.env.NIGHTSWIFT_DATA_DIR || path.join(ROOT, '.private-data');
mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'invites.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    used_by TEXT,
    used_at TEXT
  );
  CREATE TABLE IF NOT EXISTS users (
    username_key TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    email TEXT NOT NULL,
    hwid TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT '',
    dst INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT '',
    game TEXT,
    plan TEXT,
    expires_at TEXT,
    sub_granted_by TEXT,
    sub_granted_at TEXT,
    sub_redirect_pending INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    username_key TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY(username_key) REFERENCES users(username_key) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS subscription_requests (
    id TEXT PRIMARY KEY,
    username_key TEXT NOT NULL,
    game TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT '',
    days INTEGER NOT NULL DEFAULT 30,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    username_key TEXT NOT NULL,
    text TEXT NOT NULL,
    link TEXT NOT NULL DEFAULT '',
    time TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS gamble_events (
    id TEXT PRIMARY KEY,
    username_key TEXT NOT NULL,
    stake_days REAL NOT NULL,
    won INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS changelog (
    id TEXT PRIMARY KEY,
    version TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS site_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    forum_id TEXT NOT NULL,
    title TEXT NOT NULL,
    author_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'approved'
  );
  CREATE TABLE IF NOT EXISTS topic_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    author_key TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    edited_at TEXT,
    status TEXT NOT NULL DEFAULT 'approved'
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_key TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS content_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    reporter_key TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
  );
  CREATE TABLE IF NOT EXISTS post_votes (
    post_id INTEGER NOT NULL REFERENCES topic_posts(id) ON DELETE CASCADE,
    voter_key TEXT NOT NULL REFERENCES users(username_key) ON DELETE CASCADE,
    vote INTEGER NOT NULL CHECK(vote IN (-1,1)),
    created_at TEXT NOT NULL,
    PRIMARY KEY(post_id,voter_key)
  );
  CREATE TABLE IF NOT EXISTS invite_requests (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    invite_code TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS access_list (
    username_key TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('ban','allow')),
    reason TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);
function ensureColumn(table, column, definition) {
  const columns=db.prepare(`PRAGMA table_info(${table})`).all();
  if(!columns.some(function(c){return c.name===column;}))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
ensureColumn('users','hwid',"TEXT NOT NULL DEFAULT ''");
ensureColumn('users','uid',"TEXT NOT NULL DEFAULT ''");
ensureColumn('users','last_seen_at',"TEXT NOT NULL DEFAULT ''");
ensureColumn('users','sub_redirect_pending','INTEGER NOT NULL DEFAULT 0');
ensureColumn('topics','status',"TEXT NOT NULL DEFAULT 'approved'");
ensureColumn('topic_posts','status',"TEXT NOT NULL DEFAULT 'approved'");
ensureColumn('subscription_requests','plan',"TEXT NOT NULL DEFAULT ''");
ensureColumn('subscription_requests','days','INTEGER NOT NULL DEFAULT 30');
db.prepare("UPDATE users SET uid=lower(hex(randomblob(16))) WHERE uid='' OR uid IS NULL").run();
if (!db.prepare("SELECT 1 FROM site_metadata WHERE key='subscription_cap_migrated'").get()) {
  const subscriptionCap = new Date(Date.now() + MAX_SUBSCRIPTION_MS).toISOString();
  db.prepare("UPDATE users SET expires_at=?,plan='365 days' WHERE plan IS NOT NULL AND lower(plan)<>'lifetime' AND expires_at>? ").run(subscriptionCap,subscriptionCap);
  db.prepare("INSERT INTO site_metadata (key,value) VALUES ('subscription_cap_migrated','1')").run();
}
if (!db.prepare("SELECT 1 FROM site_metadata WHERE key='changelog_seeded'").get()) {
  if (!db.prepare('SELECT 1 FROM changelog LIMIT 1').get()) {
    const addDefault = db.prepare('INSERT INTO changelog (id, version, notes, created_at) VALUES (?, ?, ?, ?)');
    const now = Date.now();
    addDefault.run('seed-v1.0.4', 'v1.0.4', 'Stability improvements, HWID reset support', new Date(now).toISOString());
    addDefault.run('seed-v1.0.3', 'v1.0.3', 'Initial public release', new Date(now - 1).toISOString());
  }
  db.prepare("INSERT INTO site_metadata (key, value) VALUES ('changelog_seeded', '1')").run();
}

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};
const json = (res, status, payload) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
};
async function body(req) {
  let raw = '';
  for await (const part of req) {
    raw += part;
    if (raw.length > 16_384) throw Object.assign(new Error('Request is too large.'), { status: 413 });
  }
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}
function isAdmin(req) {
  const value = req.headers.authorization || '';
  const supplied = value.startsWith('Bearer ') ? Buffer.from(value.slice(7)) : Buffer.alloc(0);
  const expected = Buffer.from(ADMIN_TOKEN);
  if (supplied.length === expected.length && expected.length && timingSafeEqual(supplied, expected)) return true;
  const account = sessionAccount(req);
  return !!(account && ['admin','owner'].includes(String(account.role).toLowerCase()));
}
function requireAdmin(req, res) {
  if (isAdmin(req)) return true;
  json(res, 401, { error: 'Admin API key is missing or incorrect.' });
  return false;
}
function accessDecision(usernameKey) {
  const entry = db.prepare('SELECT mode FROM access_list WHERE username_key=?').get(usernameKey);
  if (entry?.mode === 'ban') return { allowed:false, reason:'This account is blocked by the site administrators.' };
  const strict = db.prepare("SELECT value FROM site_metadata WHERE key='whitelist_enabled'").get()?.value === '1';
  const account=db.prepare('SELECT role FROM users WHERE username_key=?').get(usernameKey);
  if(strict&&['admin','owner'].includes(String(account?.role||'').toLowerCase()))return {allowed:true};
  if (strict && entry?.mode !== 'allow') return { allowed:false, reason:'This account is not on the site whitelist.' };
  return { allowed:true };
}
function newCode() {
  let result = '';
  for (let i = 0; i < 16; i++) result += String(randomInt(0, 10));
  return result;
}
function tokenDigest(token) { return createHash('sha256').update(token).digest('hex'); }
function sessionAccount(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const row = db.prepare(`SELECT u.username_key AS usernameKey, u.uid, u.username, u.email, u.timezone, u.dst,
    u.role, u.created_at AS createdAt, u.game, u.plan, u.expires_at AS expiresAt,
    u.sub_redirect_pending AS subRedirectPending,
    s.expires_at AS sessionExpires FROM sessions s JOIN users u ON u.username_key=s.username_key
    WHERE s.token_hash=?`).get(tokenDigest(auth.slice(7)));
  if (!row || new Date(row.sessionExpires).getTime() < Date.now()) return null;
  if (!accessDecision(row.usernameKey).allowed) return null;
  row.lastSeen=new Date().toISOString();
  db.prepare('UPDATE users SET last_seen_at=? WHERE username_key=?').run(row.lastSeen,row.usernameKey);
  return row;
}
function createSession(usernameKey) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, username_key, expires_at) VALUES (?, ?, ?)').run(tokenDigest(token), usernameKey, expires);
  return token;
}
function publicAccount(row) {
  return { username:row.username, email:row.email, timezone:row.timezone, dst:!!row.dst, role:row.role,
    createdAt:row.createdAt, game:row.game||'', plan:row.plan||'', expireTime:row.expiresAt||'',
    subRedirectPending:!!row.subRedirectPending };
}
function adminAccount(row) {
  const lastSeen=row.last_seen_at||row.lastSeen||'';
  return { ...publicAccount(row), uid:row.uid||'', hwid:row.hwid||'',lastSeen,isOnline:!!lastSeen&&Date.now()-new Date(lastSeen).getTime()<90000 };
}
function loadTopic(id, viewer) {
  const topic = db.prepare(`SELECT t.id, t.forum_id AS forum, t.title, u.username AS author,
    t.created_at AS date, t.updated_at AS updatedAt,t.status AS moderationStatus FROM topics t
    JOIN users u ON u.username_key=t.author_key WHERE t.id=?`).get(id);
  if (!topic) return null;
  const elevated=viewer&&['admin','owner'].includes(String(viewer.role||'').toLowerCase());
  topic.posts = elevated
    ? db.prepare(`SELECT p.id AS postId, u.username AS author,p.author_key AS authorKey, p.body, p.created_at AS date,p.status AS moderationStatus,
        p.edited_at AS editedAt,(SELECT COUNT(*) FROM post_votes v WHERE v.post_id=p.id AND v.vote=1) AS upvotes,
        (SELECT COUNT(*) FROM post_votes v WHERE v.post_id=p.id AND v.vote=-1) AS downvotes,
        (SELECT v.vote FROM post_votes v WHERE v.post_id=p.id AND v.voter_key=?) AS myVote
        FROM topic_posts p JOIN users u ON u.username_key=p.author_key WHERE p.topic_id=? ORDER BY p.id`).all(viewer?.usernameKey||'',id)
    : db.prepare(`SELECT p.id AS postId, u.username AS author,p.author_key AS authorKey, p.body, p.created_at AS date,p.status AS moderationStatus,
        p.edited_at AS editedAt,(SELECT COUNT(*) FROM post_votes v WHERE v.post_id=p.id AND v.vote=1) AS upvotes,
        (SELECT COUNT(*) FROM post_votes v WHERE v.post_id=p.id AND v.vote=-1) AS downvotes,
        (SELECT v.vote FROM post_votes v WHERE v.post_id=p.id AND v.voter_key=?) AS myVote
        FROM topic_posts p JOIN users u ON u.username_key=p.author_key
        WHERE p.topic_id=? AND (p.status='approved' OR p.author_key=?) ORDER BY p.id`).all(viewer?.usernameKey||'',id,viewer?.usernameKey||'');
  return topic;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  try {
    if (url.pathname === '/api/register' && req.method === 'POST') {
      const input = await body(req);
      const username = String(input.username || '').trim();
      const usernameKey = username.toLowerCase();
      const password = String(input.password || '');
      const email = String(input.email || '').trim();
      const inviteCode = String(input.inviteCode || '').trim();
      const hwid = String(input.hwid || '').trim().slice(0, 100);
      if (!/^[a-zA-Z0-9]{3,25}$/.test(username)) return json(res, 400, { error: 'Username must be 3–25 letters or numbers.' });
      if (password.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json(res, 400, { error: 'Enter a valid email address.' });
      const access = accessDecision(usernameKey);
      if (!access.allowed) return json(res, 403, { error:access.reason });
      if (!/^\d{16}$/.test(inviteCode)) return json(res, 400, { error: 'Invitation code must be 16 digits.' });
      const opts = db.prepare('SELECT role FROM invites WHERE code=? AND used_at IS NULL').get(inviteCode);
      if (!opts) return json(res, 400, { error: 'Invalid or already used invitation code.' });
      const salt = randomBytes(16).toString('hex');
      const passwordHash = scryptSync(password, salt, 64).toString('hex');
      const createdAt = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        if (db.prepare('SELECT 1 FROM users WHERE username_key=?').get(usernameKey)) {
          db.exec('ROLLBACK'); return json(res, 409, { error: 'That username is already taken.' });
        }
        if (db.prepare('SELECT 1 FROM users WHERE lower(email)=lower(?)').get(email)) {
          db.exec('ROLLBACK'); return json(res, 409, { error: 'That email is already registered.' });
        }
        const invite = db.prepare('SELECT role FROM invites WHERE code=? AND used_at IS NULL').get(inviteCode);
        if (!invite) { db.exec('ROLLBACK'); return json(res, 409, { error: 'This invitation code has already been used.' }); }
        db.prepare(`INSERT INTO users (username_key, uid, username, password_salt, password_hash, email, hwid, timezone, dst, role, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(usernameKey, randomUUID(), username, salt, passwordHash, email, hwid,
          String(input.timezone || '').slice(0, 8), input.dst ? 1 : 0, invite.role, createdAt);
        const usedAt = new Date().toISOString();
        const consumed = db.prepare('UPDATE invites SET used_by=?, used_at=? WHERE code=? AND used_at IS NULL').run(username, usedAt, inviteCode);
        if (!consumed.changes) { db.exec('ROLLBACK'); return json(res, 409, { error: 'This invitation code has already been used.' }); }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      const row = db.prepare(`SELECT username, email, timezone, dst, role, created_at AS createdAt, game, plan, expires_at AS expiresAt,
        sub_redirect_pending AS subRedirectPending
        FROM users WHERE username_key=?`).get(usernameKey);
      return json(res, 201, { account:publicAccount(row) });
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const input = await body(req);
      const usernameKey = String(input.username || '').trim().toLowerCase();
      const password = String(input.password || '');
      const row = db.prepare(`SELECT username_key AS usernameKey, uid, username, password_salt AS passwordSalt,
        password_hash AS passwordHash, email, hwid, timezone, dst, role, created_at AS createdAt, game, plan, expires_at AS expiresAt,
        sub_redirect_pending AS subRedirectPending
        FROM users WHERE username_key=?`).get(usernameKey);
      if (!row || !timingSafeEqual(scryptSync(password, row.passwordSalt, 64), Buffer.from(row.passwordHash, 'hex'))) {
        return json(res, 401, { error: 'Wrong username or password.' });
      }
      const access = accessDecision(usernameKey);
      if (!access.allowed) return json(res, 403, { error:access.reason });
      const clientHwid=String(input.hwid||'').trim().slice(0,100);
      if(row.hwid&&clientHwid&&row.hwid!==clientHwid&&row.role!=='owner')return json(res,403,{error:'HWID mismatch for this account. Request an HWID reset from the owner.'});
      if(!row.hwid&&clientHwid){row.hwid=clientHwid;db.prepare('UPDATE users SET hwid=? WHERE username_key=?').run(clientHwid,usernameKey);}
      const token = createSession(row.usernameKey);
      if (row.subRedirectPending) db.prepare('UPDATE users SET sub_redirect_pending=0 WHERE username_key=?').run(usernameKey);
      return json(res, 200, { account:publicAccount(row), token });
    }
    if (url.pathname === '/api/me' && req.method === 'GET') {
      const account = sessionAccount(req);
      if (!account) return json(res, 401, { error: 'Please sign in again.' });
      return json(res, 200, { account:publicAccount(account) });
    }
    if (url.pathname === '/api/community/topics' && req.method === 'GET') {
      const account = sessionAccount(req);
      if (!account) return json(res, 401, { error:'Sign in to view community topics.' });
      const elevated=['admin','owner'].includes(String(account.role).toLowerCase());
      const topicRows=elevated
        ? db.prepare('SELECT id FROM topics ORDER BY updated_at DESC LIMIT 500').all()
        : db.prepare("SELECT id FROM topics WHERE status='approved' OR (status='pending' AND author_key=?) ORDER BY updated_at DESC LIMIT 500").all(account.usernameKey);
      const topics = topicRows.map(row=>loadTopic(row.id,account)).filter(Boolean);
      return json(res, 200, { topics });
    }
    if (url.pathname === '/api/invite-requests' && req.method === 'POST') {
      const input=await body(req),username=String(input.username||'').trim(),email=String(input.email||'').trim().slice(0,254),message=String(input.message||'').trim().slice(0,1000);
      if(!/^[a-zA-Z0-9]{3,25}$/.test(username))return json(res,400,{error:'Enter a username with 3–25 letters or numbers.'});
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json(res,400,{error:'Enter a valid email address.'});
      if(db.prepare("SELECT 1 FROM invite_requests WHERE lower(email)=lower(?) AND status='pending'").get(email))return json(res,409,{error:'There is already a pending request for this email.'});
      db.prepare('INSERT INTO invite_requests (id,username,email,message,created_at) VALUES (?,?,?,?,?)').run(randomBytes(12).toString('hex'),username,email,message,new Date().toISOString());
      return json(res,201,{ok:true,message:'Request sent for owner/admin review.'});
    }
    if(url.pathname==='/api/admin/invite-requests'&&req.method==='GET'){
      if(!requireAdmin(req,res))return;
      return json(res,200,{requests:db.prepare('SELECT id,username,email,message,created_at AS createdAt,status,invite_code AS inviteCode,reviewed_by AS reviewedBy,reviewed_at AS reviewedAt FROM invite_requests ORDER BY created_at DESC LIMIT 300').all()});
    }
    const inviteRequestMatch=url.pathname.match(/^\/api\/admin\/invite-requests\/([a-f0-9]+)$/);
    if(inviteRequestMatch&&req.method==='POST'){
      if(!requireAdmin(req,res))return;
      const input=await body(req),decision=input.decision,id=inviteRequestMatch[1];
      const item=db.prepare("SELECT * FROM invite_requests WHERE id=? AND status='pending'").get(id);
      if(!item)return json(res,404,{error:'Pending invite request not found.'});
      if(decision==='reject'){
        db.prepare("UPDATE invite_requests SET status='rejected',reviewed_by=?,reviewed_at=? WHERE id=?").run(sessionAccount(req)?.username||'Server admin',new Date().toISOString(),id);
        return json(res,200,{ok:true,decision});
      }
      if(decision!=='approve')return json(res,400,{error:'Choose approve or reject.'});
      let code;do{code=newCode();}while(db.prepare('SELECT 1 FROM invites WHERE code=?').get(code));
      const reviewer=sessionAccount(req)?.username||'Server admin',now=new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('INSERT INTO invites (code,role,created_by,created_at) VALUES (?,?,?,?)').run(code,'member',reviewer,now);
        db.prepare("UPDATE invite_requests SET status='approved',invite_code=?,reviewed_by=?,reviewed_at=? WHERE id=? AND status='pending'").run(code,reviewer,now,id);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
      return json(res,200,{ok:true,decision,inviteCode:code,email:item.email,username:item.username});
    }
    if (url.pathname === '/api/community/users' && req.method === 'GET') {
      const account=sessionAccount(req);
      if(!account)return json(res,401,{error:'Sign in to load community members.'});
      const users=db.prepare(`SELECT u.username,u.role,u.created_at AS createdAt,u.last_seen_at AS lastSeen,u.game,u.plan,u.expires_at AS expiresAt,
        (SELECT COUNT(*) FROM topic_posts p WHERE p.author_key=u.username_key AND p.status='approved') AS postCount
        FROM users u ORDER BY u.username COLLATE NOCASE`).all();
      return json(res,200,{users:users.map(u=>({...u,isOnline:!!u.lastSeen&&Date.now()-new Date(u.lastSeen).getTime()<90000}))});
    }
    if (url.pathname === '/api/community/topics' && req.method === 'POST') {
      const account = sessionAccount(req);
      if (!account) return json(res, 401, { error:'Sign in to post.' });
      const input = await body(req), forum = String(input.forum||'').trim().toLowerCase();
      const title = String(input.title||'').trim().slice(0,160), content = String(input.body||'').trim().slice(0,12000);
      if (!title || !content) return json(res, 400, { error:'Enter a title and message.' });
      if (!/^[a-z0-9_-]{1,60}$/.test(forum)) return json(res, 400, { error:'Choose a valid forum.' });
      if (!new Set(['general','support','showcase']).has(forum))
        return json(res, 403, { error:'Members can post in General, Support, and Showcase.' });
      const now = new Date().toISOString();
      const approved=['admin','owner'].includes(String(account.role).toLowerCase());
      const status=approved?'approved':'pending';
      const result = db.prepare('INSERT INTO topics (forum_id,title,author_key,created_at,updated_at,status) VALUES (?,?,?,?,?,?)').run(forum,title,account.usernameKey,now,now,status);
      const topicId = Number(result.lastInsertRowid);
      db.prepare('INSERT INTO topic_posts (topic_id,author_key,body,created_at,status) VALUES (?,?,?,?,?)').run(topicId,account.usernameKey,content,now,status);
      return json(res, 201, { topic:loadTopic(topicId,account), pendingApproval:!approved });
    }
    const communityTopicMatch = url.pathname.match(/^\/api\/community\/topics\/(\d+)$/);
    if (communityTopicMatch && req.method === 'GET') {
      const account = sessionAccount(req);
      if (!account) return json(res, 401, { error:'Sign in to view community topics.' });
      const topic = loadTopic(Number(communityTopicMatch[1]),account);
      if(topic&&topic.moderationStatus==='pending'&&topic.author!==account.username&&!['admin','owner'].includes(String(account.role).toLowerCase()))return json(res,404,{error:'Topic not found.'});
      return topic ? json(res,200,{topic}) : json(res,404,{error:'Topic not found.'});
    }
    if (communityTopicMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to manage topics.'});
      const topicId = Number(communityTopicMatch[1]);
      const topic = db.prepare('SELECT author_key AS authorKey FROM topics WHERE id=?').get(topicId);
      if (!topic) return json(res,404,{error:'Topic not found.'});
      const elevated = ['admin','owner'].includes(String(account.role).toLowerCase());
      if (!elevated && topic.authorKey !== account.usernameKey) return json(res,403,{error:'You can only manage your own topic.'});
      if (req.method === 'DELETE') { db.prepare('DELETE FROM topics WHERE id=?').run(topicId); return json(res,200,{ok:true}); }
      const input = await body(req), title = String(input.title||'').trim().slice(0,160);
      if (!title) return json(res,400,{error:'Enter a topic title.'});
      const status=elevated?'approved':'pending';
      db.prepare('UPDATE topics SET title=?,updated_at=?,status=? WHERE id=?').run(title,new Date().toISOString(),status,topicId);
      if(elevated)db.prepare("UPDATE topic_posts SET status='approved' WHERE topic_id=? AND id=(SELECT MIN(id) FROM topic_posts WHERE topic_id=?)").run(topicId,topicId);
      return json(res,200,{topic:loadTopic(topicId,account),pendingApproval:!elevated});
    }
    const topicPostsMatch = url.pathname.match(/^\/api\/community\/topics\/(\d+)\/posts$/);
    if (topicPostsMatch && req.method === 'POST') {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to comment.'});
      const topicId = Number(topicPostsMatch[1]);
      const topic=db.prepare('SELECT author_key AS authorKey,status FROM topics WHERE id=?').get(topicId);
      if (!topic) return json(res,404,{error:'Topic not found.'});
      const elevated=['admin','owner'].includes(String(account.role).toLowerCase());
      if(topic.status!=='approved'&&!elevated&&topic.authorKey!==account.usernameKey)return json(res,404,{error:'Topic not found.'});
      const input = await body(req), content = String(input.body||'').trim().slice(0,12000);
      if (!content) return json(res,400,{error:'Enter a message.'});
      const now = new Date().toISOString();
      db.prepare('INSERT INTO topic_posts (topic_id,author_key,body,created_at,status) VALUES (?,?,?,?,?)').run(topicId,account.usernameKey,content,now,elevated?'approved':'pending');
      db.prepare('UPDATE topics SET updated_at=? WHERE id=?').run(now,topicId);
      return json(res,201,{topic:loadTopic(topicId,account),pendingApproval:!elevated});
    }
    const voteMatch=url.pathname.match(/^\/api\/community\/posts\/(\d+)\/reputation$/);
    if(voteMatch&&req.method==='POST'){
      const account=sessionAccount(req);
      if(!account)return json(res,401,{error:'Sign in to vote.'});
      const postId=Number(voteMatch[1]),input=await body(req),vote=input.vote===null?null:Number(input.vote);
      if(vote!==null&&vote!==1&&vote!==-1)return json(res,400,{error:'Choose an upvote or downvote.'});
      const post=db.prepare(`SELECT p.id,p.author_key AS authorKey,p.status,t.status AS topicStatus FROM topic_posts p JOIN topics t ON t.id=p.topic_id WHERE p.id=?`).get(postId);
      if(!post||post.status!=='approved'||post.topicStatus!=='approved')return json(res,404,{error:'Approved post not found.'});
      if(post.authorKey===account.usernameKey)return json(res,403,{error:'You cannot vote on your own post.'});
      if(vote===null)db.prepare('DELETE FROM post_votes WHERE post_id=? AND voter_key=?').run(postId,account.usernameKey);
      else db.prepare(`INSERT INTO post_votes(post_id,voter_key,vote,created_at) VALUES(?,?,?,?) ON CONFLICT(post_id,voter_key) DO UPDATE SET vote=excluded.vote,created_at=excluded.created_at`).run(postId,account.usernameKey,vote,new Date().toISOString());
      return json(res,200,{ok:true,upvotes:db.prepare('SELECT COUNT(*) AS n FROM post_votes WHERE post_id=? AND vote=1').get(postId).n,downvotes:db.prepare('SELECT COUNT(*) AS n FROM post_votes WHERE post_id=? AND vote=-1').get(postId).n,myVote:vote});
    }
    const communityPostMatch = url.pathname.match(/^\/api\/community\/posts\/(\d+)$/);
    if (communityPostMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to manage posts.'});
      const postId = Number(communityPostMatch[1]);
      const post = db.prepare('SELECT id,topic_id AS topicId,author_key AS authorKey FROM topic_posts WHERE id=?').get(postId);
      if (!post) return json(res,404,{error:'Post not found.'});
      const elevated = ['admin','owner'].includes(String(account.role).toLowerCase());
      if (!elevated && post.authorKey !== account.usernameKey) return json(res,403,{error:'You can only manage your own post.'});
      if (req.method === 'DELETE') {
        const firstPost = db.prepare('SELECT id FROM topic_posts WHERE topic_id=? ORDER BY id LIMIT 1').get(post.topicId);
        if (firstPost?.id === postId) db.prepare('DELETE FROM topics WHERE id=?').run(post.topicId);
        else { db.prepare('DELETE FROM topic_posts WHERE id=?').run(postId); db.prepare('UPDATE topics SET updated_at=? WHERE id=?').run(new Date().toISOString(),post.topicId); }
        return json(res,200,{ok:true});
      }
      const input = await body(req), content = String(input.body||'').trim().slice(0,12000);
      if (!content) return json(res,400,{error:'Enter a message.'});
      const status=elevated?'approved':'pending';
      db.prepare('UPDATE topic_posts SET body=?,edited_at=?,status=? WHERE id=?').run(content,new Date().toISOString(),status,postId);
      db.prepare('UPDATE topics SET updated_at=? WHERE id=?').run(new Date().toISOString(),post.topicId);
      return json(res,200,{topic:loadTopic(post.topicId,account),pendingApproval:!elevated});
    }
    if (url.pathname === '/api/admin/community/pending' && req.method === 'GET') {
      if(!requireAdmin(req,res))return;
      const topics=db.prepare(`SELECT 'topic' AS kind,t.id AS itemId,t.id AS topicId,t.forum_id AS forum,t.title,
        u.username AS author,p.body,t.created_at AS createdAt FROM topics t JOIN users u ON u.username_key=t.author_key
        LEFT JOIN topic_posts p ON p.id=(SELECT MIN(p2.id) FROM topic_posts p2 WHERE p2.topic_id=t.id)
        WHERE t.status='pending'`).all();
      const posts=db.prepare(`SELECT 'post' AS kind,p.id AS itemId,t.id AS topicId,t.forum_id AS forum,t.title,
        u.username AS author,p.body,p.created_at AS createdAt FROM topic_posts p JOIN topics t ON t.id=p.topic_id
        JOIN users u ON u.username_key=p.author_key WHERE p.status='pending' AND t.status='approved'`).all();
      return json(res,200,{items:topics.concat(posts).sort((a,b)=>a.createdAt.localeCompare(b.createdAt))});
    }
    const moderationMatch=url.pathname.match(/^\/api\/admin\/community\/moderation\/(topic|post)\/(\d+)$/);
    if(moderationMatch&&req.method==='POST'){
      if(!requireAdmin(req,res))return;
      const kind=moderationMatch[1],id=Number(moderationMatch[2]),input=await body(req),approve=input.decision==='approve';
      if(!approve&&input.decision!=='reject')return json(res,400,{error:'Choose approve or reject.'});
      if(kind==='topic'){
        const topic=db.prepare('SELECT id FROM topics WHERE id=? AND status=\'pending\'').get(id);
        if(!topic)return json(res,404,{error:'Pending topic not found.'});
        if(approve){db.prepare("UPDATE topics SET status='approved' WHERE id=?").run(id);db.prepare("UPDATE topic_posts SET status='approved' WHERE id=(SELECT MIN(id) FROM topic_posts WHERE topic_id=?)").run(id);}
        else db.prepare('DELETE FROM topics WHERE id=?').run(id);
      }else{
        const post=db.prepare('SELECT id,topic_id AS topicId FROM topic_posts WHERE id=? AND status=\'pending\'').get(id);
        if(!post)return json(res,404,{error:'Pending comment not found.'});
        if(approve)db.prepare("UPDATE topic_posts SET status='approved' WHERE id=?").run(id);
        else {const first=db.prepare('SELECT MIN(id) AS id FROM topic_posts WHERE topic_id=?').get(post.topicId);if(first?.id===id)db.prepare('DELETE FROM topics WHERE id=?').run(post.topicId);else db.prepare('DELETE FROM topic_posts WHERE id=?').run(id);}
      }
      return json(res,200,{ok:true,decision:input.decision});
    }
    if (url.pathname === '/api/community/reports' && req.method === 'POST') {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to report a post.'});
      const input = await body(req), postId = Number(input.postId), reason = String(input.reason||'').trim().slice(0,500);
      if (!Number.isInteger(postId) || !reason) return json(res,400,{error:'Choose a post and enter a reason.'});
      if (!db.prepare('SELECT 1 FROM topic_posts WHERE id=?').get(postId)) return json(res,404,{error:'Post not found.'});
      db.prepare('INSERT INTO content_reports (post_id,reporter_key,reason,created_at) VALUES (?,?,?,?)').run(postId,account.usernameKey,reason,new Date().toISOString());
      return json(res,201,{ok:true});
    }
    if (url.pathname === '/api/admin/reports' && req.method === 'GET') {
      if (!requireAdmin(req,res)) return;
      const reports = db.prepare(`SELECT r.id,r.reason,r.created_at AS createdAt,reporter.username AS reporter,
        p.id AS postId,p.body,p.topic_id AS topicId,author.username AS author,t.title
        FROM content_reports r JOIN topic_posts p ON p.id=r.post_id JOIN topics t ON t.id=p.topic_id
        JOIN users reporter ON reporter.username_key=r.reporter_key JOIN users author ON author.username_key=p.author_key
        WHERE r.status='open' ORDER BY r.created_at`).all();
      return json(res,200,{reports});
    }
    const reportCloseMatch = url.pathname.match(/^\/api\/admin\/reports\/(\d+)$/);
    if (reportCloseMatch && req.method === 'DELETE') {
      if (!requireAdmin(req,res)) return;
      db.prepare("UPDATE content_reports SET status='closed' WHERE id=?").run(Number(reportCloseMatch[1]));
      return json(res,200,{ok:true});
    }
    if (url.pathname === '/api/chat' && req.method === 'GET') {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to use chat.'});
      const messages = db.prepare(`SELECT c.id,u.username AS author,c.body AS text,c.created_at AS time
        FROM chat_messages c JOIN users u ON u.username_key=c.author_key ORDER BY c.id DESC LIMIT 100`).all().reverse();
      return json(res,200,{messages});
    }
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to chat.'});
      const input = await body(req), content = String(input.text||'').trim().slice(0,500);
      if (!content) return json(res,400,{error:'Enter a chat message.'});
      const now = new Date().toISOString();
      const result = db.prepare('INSERT INTO chat_messages (author_key,body,created_at) VALUES (?,?,?)').run(account.usernameKey,content,now);
      db.prepare('DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY id DESC LIMIT 500)').run();
      return json(res,201,{message:{id:Number(result.lastInsertRowid),author:account.username,text:content,time:now}});
    }
    const chatMessageMatch = url.pathname.match(/^\/api\/chat\/(\d+)$/);
    if (chatMessageMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
      const account = sessionAccount(req);
      if (!account) return json(res,401,{error:'Sign in to manage chat messages.'});
      const id = Number(chatMessageMatch[1]), message = db.prepare('SELECT author_key AS authorKey FROM chat_messages WHERE id=?').get(id);
      if (!message) return json(res,404,{error:'Chat message not found.'});
      if (!['admin','owner'].includes(String(account.role).toLowerCase()) && message.authorKey !== account.usernameKey) return json(res,403,{error:'You can only manage your own chat message.'});
      if (req.method === 'DELETE') { db.prepare('DELETE FROM chat_messages WHERE id=?').run(id); return json(res,200,{ok:true}); }
      const input = await body(req), content = String(input.text||'').trim().slice(0,500);
      if (!content) return json(res,400,{error:'Enter a chat message.'});
      db.prepare('UPDATE chat_messages SET body=? WHERE id=?').run(content,id);
      return json(res,200,{ok:true});
    }
    if (url.pathname === '/api/admin/access-list' && req.method === 'GET') {
      if (!requireAdmin(req,res)) return;
      const entries = db.prepare(`SELECT a.username,a.mode,a.reason,a.created_by AS createdBy,a.created_at AS createdAt,
        u.uid,u.hwid FROM access_list a LEFT JOIN users u ON u.username_key=a.username_key ORDER BY a.mode,a.username`).all();
      const enabled = db.prepare("SELECT value FROM site_metadata WHERE key='whitelist_enabled'").get()?.value === '1';
      return json(res,200,{entries,whitelistEnabled:enabled});
    }
    if (url.pathname === '/api/admin/access-list/settings' && req.method === 'PUT') {
      if (!requireAdmin(req,res)) return;
      const input = await body(req), enabled = input.whitelistEnabled ? '1' : '0';
      db.prepare(`INSERT INTO site_metadata (key,value) VALUES ('whitelist_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(enabled);
      return json(res,200,{whitelistEnabled:enabled==='1'});
    }
    if (url.pathname === '/api/admin/access-list' && req.method === 'POST') {
      if (!requireAdmin(req,res)) return;
      const input = await body(req), username = String(input.username||'').trim(), key = username.toLowerCase();
      const mode = String(input.mode||'').toLowerCase(), reason = String(input.reason||'').trim().slice(0,300);
      if (!/^[a-zA-Z0-9]{3,25}$/.test(username) || !['ban','allow'].includes(mode)) return json(res,400,{error:'Enter a valid username and choose ban or allow.'});
      const actor = sessionAccount(req)?.username || 'server-admin', now = new Date().toISOString();
      db.prepare(`INSERT INTO access_list (username_key,username,mode,reason,created_by,created_at) VALUES (?,?,?,?,?,?)
        ON CONFLICT(username_key) DO UPDATE SET username=excluded.username,mode=excluded.mode,reason=excluded.reason,created_by=excluded.created_by,created_at=excluded.created_at`)
        .run(key,username,mode,reason,actor,now);
      if (mode==='ban') db.prepare('DELETE FROM sessions WHERE username_key=?').run(key);
      return json(res,200,{ok:true,username,mode});
    }
    const accessListMatch = url.pathname.match(/^\/api\/admin\/access-list\/([a-zA-Z0-9]{3,25})$/);
    if (accessListMatch && req.method === 'DELETE') {
      if (!requireAdmin(req,res)) return;
      const result = db.prepare('DELETE FROM access_list WHERE username_key=?').run(accessListMatch[1].toLowerCase());
      return json(res,result.changes?200:404,result.changes?{ok:true}:{error:'Access-list entry not found.'});
    }
    if (url.pathname === '/api/changelog' && req.method === 'GET') {
      const entries = db.prepare('SELECT id, version, notes, created_at AS createdAt FROM changelog ORDER BY created_at DESC LIMIT 100').all();
      return json(res, 200, { entries });
    }
    if (url.pathname === '/api/admin/changelog' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const input = await body(req);
      const version = String(input.version || '').trim().slice(0, 40);
      const notes = String(input.notes || '').trim().slice(0, 500);
      if (!version || !notes) return json(res, 400, { error:'Enter a version and a description.' });
      const id = randomBytes(12).toString('hex');
      const createdAt = new Date().toISOString();
      db.prepare('INSERT INTO changelog (id, version, notes, created_at) VALUES (?, ?, ?, ?)').run(id, version, notes, createdAt);
      return json(res, 201, { entry:{ id, version, notes, createdAt } });
    }
    const changelogDeleteMatch = url.pathname.match(/^\/api\/admin\/changelog\/([a-f0-9]{24}|seed-v[0-9.]+)$/i);
    if (changelogDeleteMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const result = db.prepare('DELETE FROM changelog WHERE id=?').run(changelogDeleteMatch[1]);
      return json(res, result.changes ? 200 : 404, result.changes ? { ok:true } : { error:'Changelog entry not found.' });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const auth=req.headers.authorization||'';
      if(auth.startsWith('Bearer '))db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenDigest(auth.slice(7)));
      return json(res,200,{ok:true});
    }
    if (url.pathname === '/api/admin/users' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const users = db.prepare(`SELECT username, uid, email, hwid, timezone, dst, role, created_at AS createdAt, last_seen_at, game, plan, expires_at AS expiresAt,
        sub_redirect_pending AS subRedirectPending
        FROM users ORDER BY created_at DESC`).all();
      return json(res, 200, { users:users.map(adminAccount) });
    }
    const hwidResetMatch=url.pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9]{3,25})\/hwid-reset$/);
    if(hwidResetMatch&&req.method==='POST'){
      if(!requireAdmin(req,res))return;
      const key=hwidResetMatch[1].toLowerCase();
      const result=db.prepare("UPDATE users SET hwid='' WHERE username_key=?").run(key);
      if(!result.changes)return json(res,404,{error:'Account not found or protected.'});
      return json(res,200,{ok:true});
    }
    const roleMatch=url.pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9]{3,25})\/role$/);
    if(roleMatch&&req.method==='POST'){
      if(!requireAdmin(req,res))return;
      const input=await body(req),role=String(input.role||'').trim().toLowerCase(),key=roleMatch[1].toLowerCase();
      if(!/^[a-z0-9][a-z0-9 _-]{0,29}$/.test(role))return json(res,400,{error:'Choose a valid role.'});
      const actor=sessionAccount(req);
      if(role==='owner'&&actor&&!['owner'].includes(actor.role))return json(res,403,{error:'Only the owner can assign the owner role.'});
      const target=db.prepare('SELECT username, role FROM users WHERE username_key=?').get(key);
      if(!target)return json(res,404,{error:'Account not found.'});
      if(target.role==='owner'&&role!=='owner'&&actor&&actor.role!=='owner')return json(res,403,{error:'Only the owner can change the owner role.'});
      db.prepare('UPDATE users SET role=? WHERE username_key=?').run(role,key);
      db.prepare('INSERT INTO notifications (id, username_key, text, link, time) VALUES (?, ?, ?, ?, ?)')
        .run(randomBytes(12).toString('hex'),key,'Your role was changed to '+role+'.','profile.html',new Date().toISOString());
      return json(res,200,{ok:true,username:target.username,role});
    }
    if (url.pathname === '/api/admin/subscriptions' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const input = await body(req);
      const username = String(input.username || '').trim();
      const key = username.toLowerCase();
      const game = String(input.game || '');
      const days = input.days === 'lifetime' ? 'lifetime' : Number(input.days);
      if (!['Minecraft','Counter-Strike 2'].includes(game)) return json(res, 400, { error:'Choose Minecraft or Counter-Strike 2.' });
      if (days !== 'lifetime' && (!Number.isInteger(days) || days < 1 || days > MAX_SUBSCRIPTION_DAYS)) return json(res, 400, { error:'Subscription duration must be between 1 and 365 days.' });
      const existing = db.prepare('SELECT username, role, plan, expires_at AS expiresAt FROM users WHERE username_key=?').get(key);
      if (!existing) return json(res, 404, { error:'Account not found.' });
      if(days!=='lifetime'&&String(existing.plan||'').toLowerCase()==='lifetime')return json(res,409,{error:'This account already has a lifetime subscription.'});
      let base = Date.now();
      if (existing.expiresAt) { const old = new Date(existing.expiresAt).getTime(); if (Number.isFinite(old) && old > base) base = old; }
      if(days!=='lifetime'&&base+days*86400000>Date.now()+MAX_SUBSCRIPTION_MS)return json(res,400,{error:'A subscription can have up to 365 days remaining. Choose a shorter duration.'});
      const expiresAt = days === 'lifetime' ? '2099-12-31T23:59:59.000Z' : new Date(base + days * 86400000).toISOString();
      const plan = days === 'lifetime' ? 'Lifetime' : days + ' days';
      const actor = sessionAccount(req)?.username || 'server-admin';
      db.prepare(`UPDATE users SET game=?, plan=?, expires_at=?, sub_granted_by=?, sub_granted_at=?, sub_redirect_pending=1,
        role=CASE WHEN role IN ('owner','admin') THEN role ELSE 'premium' END WHERE username_key=?`).run(game, plan, expiresAt, actor, new Date().toISOString(), key);
      db.prepare("UPDATE subscription_requests SET status='granted' WHERE username_key=? AND status='pending'").run(key);
      db.prepare('INSERT INTO notifications (id, username_key, text, link, time) VALUES (?, ?, ?, ?, ?)')
        .run(randomBytes(12).toString('hex'), key, 'Your '+game+' subscription is active ('+plan+').', 'download.html', new Date().toISOString());
      return json(res, 200, { ok:true, username:existing.username, game, plan, expiresAt });
    }
    const revokeSubscriptionMatch = url.pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9]{3,25})\/subscription$/);
    if (revokeSubscriptionMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const key = revokeSubscriptionMatch[1].toLowerCase();
      const existing = db.prepare('SELECT username, plan FROM users WHERE username_key=?').get(key);
      if (!existing) return json(res, 404, { error:'Account not found.' });
      if (!existing.plan) return json(res, 409, { error:'This account has no subscription to revoke.' });
      const now = new Date().toISOString();
      db.prepare(`UPDATE users SET game=NULL, plan=NULL, expires_at=NULL, sub_granted_by=NULL, sub_granted_at=NULL,
        sub_redirect_pending=0, role=CASE WHEN role='premium' THEN 'member' ELSE role END WHERE username_key=?`).run(key);
      db.prepare('INSERT INTO notifications (id, username_key, text, link, time) VALUES (?, ?, ?, ?, ?)')
        .run(randomBytes(12).toString('hex'), key, 'Your subscription was removed by an administrator.', 'profile.html#premium', now);
      return json(res, 200, { ok:true, username:existing.username });
    }
    const deductSubscriptionMatch = url.pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9]{3,25})\/subscription\/time$/);
    if (deductSubscriptionMatch && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const input = await body(req);
      const days = Number(input.days);
      if (!Number.isInteger(days) || days < 1 || days > MAX_SUBSCRIPTION_DAYS) return json(res, 400, { error:'Enter a whole number from 1 to 365 days to remove.' });
      const key = deductSubscriptionMatch[1].toLowerCase();
      let result;
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = db.prepare('SELECT username, role, plan, expires_at AS expiresAt FROM users WHERE username_key=?').get(key);
        if (!existing) { db.exec('ROLLBACK'); return json(res, 404, { error:'Account not found.' }); }
        if (!existing.plan || !existing.expiresAt) { db.exec('ROLLBACK'); return json(res, 409, { error:'This account has no subscription.' }); }
        if (String(existing.plan).toLowerCase() === 'lifetime' || new Date(existing.expiresAt).getTime() >= Date.parse('2099-01-01T00:00:00.000Z')) {
          db.exec('ROLLBACK'); return json(res, 400, { error:'Use Revoke subscription for a lifetime plan.' });
        }
        const expiry = new Date(existing.expiresAt).getTime();
        const nowMs = Date.now();
        if (!Number.isFinite(expiry) || expiry <= nowMs) { db.exec('ROLLBACK'); return json(res, 409, { error:'This subscription is not active.' }); }
        const amountMs = Math.round(days * 86400000);
        const remainingMs = expiry - nowMs;
        if (amountMs > remainingMs) { db.exec('ROLLBACK'); return json(res, 400, { error:'You cannot remove more time than the account has remaining.' }); }
        const newExpiry = expiry - amountMs;
        const ended = newExpiry <= nowMs;
        const now = new Date().toISOString();
        const update = ended
          ? db.prepare(`UPDATE users SET game=NULL, plan=NULL, expires_at=NULL, sub_granted_by=NULL, sub_granted_at=NULL,
              sub_redirect_pending=0, role=CASE WHEN role='premium' THEN 'member' ELSE role END WHERE username_key=? AND expires_at=?`).run(key, existing.expiresAt)
          : db.prepare('UPDATE users SET expires_at=? WHERE username_key=? AND expires_at=?').run(new Date(newExpiry).toISOString(), key, existing.expiresAt);
        if (!update.changes) { db.exec('ROLLBACK'); return json(res, 409, { error:'Subscription changed. Refresh and try again.' }); }
        const message = ended ? 'Your subscription ended after an administrator removed time.' : 'An administrator removed ' + days + ' day(s) from your subscription.';
        db.prepare('INSERT INTO notifications (id, username_key, text, link, time) VALUES (?, ?, ?, ?, ?)')
          .run(randomBytes(12).toString('hex'), key, message, 'profile.html#premium', now);
        result = { ok:true, username:existing.username, deductedDays:amountMs / 86400000, expiresAt:ended ? null : new Date(newExpiry).toISOString(), subscriptionEnded:ended };
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return json(res, 200, result);
    }
    if (url.pathname === '/api/gamble' && req.method === 'POST') {
      const account = sessionAccount(req);
      if (!account) return json(res, 401, { error:'Sign in to play.' });
      const input = await body(req);
      const days = Number(input.days);
      if (!Number.isInteger(days) || days < 1 || days > MAX_SUBSCRIPTION_DAYS) return json(res, 400, { error:'Choose a whole number from 1 to 365 days to bet.' });
      const dayMs = 86400000;
      let outcome;
      let updated;
      let ended = false;
      let actualDays;
      let addedDays = 0;
      let oddsDenominator = 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = db.prepare('SELECT username, game, plan, expires_at AS expiresAt FROM users WHERE username_key=?').get(account.usernameKey);
        const expiresAtMs = current?.expiresAt ? new Date(current.expiresAt).getTime() : 0;
        if (!current || !current.plan || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
          db.exec('ROLLBACK'); return json(res, 403, { error:'You need an active subscription to gamble.' });
        }
        if (String(current.plan).toLowerCase() === 'lifetime' || expiresAtMs >= Date.parse('2099-01-01T00:00:00.000Z')) {
          db.exec('ROLLBACK'); return json(res, 400, { error:'Lifetime subscriptions cannot be gambled.' });
        }
        const stakeMs = Math.round(days * dayMs);
        const remainingMs = expiresAtMs - Date.now();
        const maxBetDays=Math.min(MAX_SUBSCRIPTION_DAYS,Math.floor(remainingMs/dayMs));
        if (!Number.isSafeInteger(stakeMs) || stakeMs < dayMs || days > maxBetDays) {
          db.exec('ROLLBACK'); return json(res, 400, { error:'Choose at least 1 whole day, and no more than your remaining subscription time.' });
        }
        const remainingDays=Math.max(1,Math.ceil(remainingMs/dayMs));
        oddsDenominator=remainingDays+35;
        const won = randomInt(0, oddsDenominator) === 0;
        const proposedExpiryMs = expiresAtMs + (won ? stakeMs : -stakeMs);
        const newExpiryMs = proposedExpiryMs;
        addedDays=won?days:0;
        ended = !won && newExpiryMs <= Date.now();
        const newExpiresAt = new Date(newExpiryMs).toISOString();
        const changed = ended
          ? db.prepare(`UPDATE users SET game=NULL, plan=NULL, expires_at=NULL, sub_granted_by=NULL, sub_granted_at=NULL,
              sub_redirect_pending=0, role=CASE WHEN role='premium' THEN 'member' ELSE role END WHERE username_key=? AND expires_at=?`).run(account.usernameKey, current.expiresAt)
          : db.prepare('UPDATE users SET expires_at=? WHERE username_key=? AND expires_at=?').run(newExpiresAt, account.usernameKey, current.expiresAt);
        if (!changed.changes) { db.exec('ROLLBACK'); return json(res, 409, { error:'Subscription changed. Refresh and try again.' }); }
        const now = new Date().toISOString();
        db.prepare('INSERT INTO gamble_events (id, username_key, stake_days, won, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(randomBytes(12).toString('hex'), account.usernameKey, stakeMs / dayMs, won ? 1 : 0, newExpiresAt, now);
        db.prepare('INSERT INTO notifications (id, username_key, text, link, time) VALUES (?, ?, ?, ?, ?)')
          .run(randomBytes(12).toString('hex'), account.usernameKey, won ? 'Gamble result: you won ' + addedDays + ' subscription day(s).' : 'Gamble result: you lost ' + (stakeMs / dayMs) + ' subscription day(s).', 'gamble.html', now);
        outcome = won;
        updated = ended ? null : newExpiresAt;
        actualDays = stakeMs / dayMs;
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return json(res, 200, { ok:true, won:outcome, days:actualDays, addedDays, oddsDenominator, expiresAt:updated, subscriptionEnded:ended });
    }
    if (url.pathname === '/api/subscription-requests' && req.method === 'POST') {
      const account = sessionAccount(req);
      if (!account) return json(res, 401, { error:'Sign in to request subscription access.' });
      const input = await body(req);
      const game = String(input.game || '');
      if (!['Minecraft','Counter-Strike 2'].includes(game)) return json(res, 400, { error:'Choose a supported game.' });
      const days=Number(input.days);
      if(!Number.isInteger(days)||days<1||days>MAX_SUBSCRIPTION_DAYS)return json(res,400,{error:'Choose a whole number from 1 to 365 days.'});
      if(String(account.plan||'').toLowerCase()==='lifetime')return json(res,409,{error:'A lifetime subscription cannot be extended with another plan.'});
      const currentExpiry=account.expiresAt?new Date(account.expiresAt).getTime():Date.now();
      const currentRemaining=Number.isFinite(currentExpiry)?Math.max(0,currentExpiry-Date.now()):0;
      if(currentRemaining+days*86400000>MAX_SUBSCRIPTION_MS)return json(res,400,{error:'Your subscription may have up to 365 days remaining. Choose a shorter plan.'});
      const pending = db.prepare("SELECT 1 FROM subscription_requests WHERE username_key=? AND status='pending'").get(account.usernameKey);
      if (pending) return json(res, 409, { error:'You already have a pending access request.' });
      db.prepare('INSERT INTO subscription_requests (id, username_key, game, plan, days, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(randomBytes(12).toString('hex'), account.usernameKey, game, String(input.plan||'').slice(0,80), days, new Date().toISOString());
      const admins=db.prepare("SELECT username_key FROM users WHERE role IN ('admin','owner')").all();
      const message=account.username+' requested '+game+' subscription access. Review payment and grant access in Admin.';
      const insertNotice=db.prepare('INSERT INTO notifications (id, username_key, text, link, time) VALUES (?, ?, ?, ?, ?)');
      admins.forEach(function(admin){insertNotice.run(randomBytes(12).toString('hex'),admin.username_key,message,'admin.html#subscriptions',new Date().toISOString());});
      return json(res, 201, { ok:true, message:'Your request was sent to the administrators.' });
    }
    if (url.pathname === '/api/notifications' && req.method === 'GET') {
      const account=sessionAccount(req);
      if(!account)return json(res,401,{error:'Sign in again to load notifications.'});
      const notifications=db.prepare('SELECT id, text, link, time, read FROM notifications WHERE username_key=? ORDER BY time DESC LIMIT 100').all(account.usernameKey);
      return json(res,200,{notifications});
    }
    if (url.pathname === '/api/notifications/read' && req.method === 'POST') {
      const account=sessionAccount(req);
      if(!account)return json(res,401,{error:'Sign in again to update notifications.'});
      const input=await body(req);
      if(input.all)db.prepare('UPDATE notifications SET read=1 WHERE username_key=?').run(account.usernameKey);
      else if(input.id)db.prepare('UPDATE notifications SET read=1 WHERE username_key=? AND id=?').run(account.usernameKey,String(input.id));
      return json(res,200,{ok:true});
    }
    if (url.pathname === '/api/admin/subscription-requests' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const requests=db.prepare(`SELECT r.id, u.username, r.game, r.plan, r.days, r.created_at AS createdAt, r.status
        FROM subscription_requests r JOIN users u ON u.username_key=r.username_key WHERE r.status='pending' ORDER BY r.created_at`).all();
      return json(res, 200, { requests });
    }
    const downloadMatch=url.pathname.match(/^\/api\/download\/(minecraft|cs2)$/i);
    if(downloadMatch&&req.method==='GET'){
      const account=sessionAccount(req);
      if(!account)return json(res,401,{error:'Sign in to download.'});
      const expires=account.expiresAt?new Date(account.expiresAt).getTime():0;
      if(!account.plan||!expires||expires<Date.now())return json(res,403,{error:'An active subscription is required.'});
      const requestedGame=downloadMatch[1].toLowerCase()==='minecraft'?'Minecraft':'Counter-Strike 2';
      if(account.game!==requestedGame)return json(res,403,{error:'Your active subscription is for a different game.'});
      const filePath=process.env[requestedGame==='Minecraft'?'NIGHTSWIFT_MINECRAFT_LOADER':'NIGHTSWIFT_CS2_LOADER'];
      if(!filePath)return json(res,503,{error:'The loader package has not been installed on the server yet.'});
      const info=await stat(filePath).catch(()=>null);
      if(!info?.isFile())return json(res,503,{error:'The configured loader package is missing.'});
      res.writeHead(200,{'content-type':'application/octet-stream','content-length':info.size,'content-disposition':`attachment; filename="${requestedGame==='Minecraft'?'NightSwift-Minecraft':'NightSwift-CS2'}-Loader${path.extname(filePath)}"`,'x-content-type-options':'nosniff'});
      createReadStream(filePath).pipe(res);
      return;
    }
    if (url.pathname === '/api/invites' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const invites = db.prepare('SELECT code, role, created_by AS createdBy, created_at AS createdAt, used_by AS usedBy, used_at AS usedAt FROM invites ORDER BY created_at DESC').all();
      return json(res, 200, { invites });
    }
    if (url.pathname === '/api/invites' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const input = await body(req);
      const count = Number(input.count);
      const role = String(input.role || '').toLowerCase();
      const createdBy = String(input.createdBy || 'Admin').trim().slice(0, 25) || 'Admin';
      if (!Number.isInteger(count) || count < 1 || count > 20) return json(res, 400, { error: 'Choose between 1 and 20 invites.' });
      if (!/^[a-z0-9][a-z0-9 _-]{0,29}$/.test(role)) return json(res, 400, { error: 'Choose a valid invite role.' });
      const insert = db.prepare('INSERT INTO invites (code, role, created_by, created_at) VALUES (?, ?, ?, ?)');
      const created = [];
      db.exec('BEGIN IMMEDIATE');
      try {
        for (let i = 0; i < count; i++) {
          let code;
          do { code = newCode(); } while (db.prepare('SELECT 1 FROM invites WHERE code = ?').get(code));
          const createdAt = new Date().toISOString();
          insert.run(code, role, createdBy, createdAt);
          created.push({ code, role, createdBy, createdAt, usedBy: null, usedAt: null });
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return json(res, 201, { invites: created });
    }
    const deleteMatch = url.pathname.match(/^\/api\/invites\/(\d{16})$/);
    if (deleteMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const result = db.prepare('DELETE FROM invites WHERE code = ?').run(deleteMatch[1]);
      return json(res, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: 'Invite not found.' });
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'API route not found.' });

    const decoded = decodeURIComponent(url.pathname);
    const requested = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    if (requested.split(/[\\/]/).some(function(part){return part.startsWith('.');}) || ['server.mjs','package.json','server_setup.md'].includes(path.basename(requested).toLowerCase())) return json(res,404,{error:'File not found.'});
    const absolute = path.resolve(ROOT, requested);
    if (absolute !== ROOT && !absolute.startsWith(ROOT + path.sep)) return json(res, 403, { error: 'Forbidden.' });
    if (absolute.includes(`${path.sep}.private-data${path.sep}`)) return json(res, 404, { error: 'Not found.' });
    const info = await stat(absolute).catch(() => null);
    if (!info?.isFile()) return json(res, 404, { error: 'File not found.' });
    const verified = await realpath(absolute);
    if (verified !== ROOT && !verified.startsWith(ROOT + path.sep)) return json(res, 403, { error: 'Forbidden.' });
    res.writeHead(200, { 'content-type': mime[path.extname(absolute).toLowerCase()] || 'application/octet-stream', 'x-content-type-options': 'nosniff' });
    createReadStream(absolute).pipe(res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    json(res, error.status || 500, { error: error.status ? error.message : 'Server error.' });
    if (!error.status) console.error(error);
  }
});
server.listen(PORT, () => console.log(`NightSwift site listening on port ${PORT}`));
