import http from 'node:http';
import { pipeline } from 'node:stream/promises';
import { catalogSchema, createCatalog } from './catalog.js';
import { mockPackSchema, createMockPacks } from './mock-packs.js';
import { gradeAnswers, questionGroups, readCdPrompt, readingFormat, validatedReading } from './reading.js';
import { listeningSections } from './public/listening-exam.js';
import { authorizationUrl, oauthDigest, oauthToken, providerConfig, verifiedIdentity, workspacePath } from './oauth.js';
import { createClient } from '@libsql/client';
import { extractText, getDocumentProxy } from 'unpdf';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';

const vercel = process.env.VERCEL === '1';
const demo = !vercel && process.env.WALKER_DEMO === '1';
const fileLimit = (vercel ? 3 : 10) * 1024 * 1024;
const listeningAudioLimit = 20 * 1024 * 1024;
const listeningChunkSize = 1024 * 1024;
const listeningAudioType = /^audio\/(mpeg|mp4|wav|x-wav|ogg|webm|aac|flac)$/;
const uploadIdPattern = /^[a-f0-9]{48}$/;
let db;
let initialization;

function openDatabase() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (vercel && (!/^libsql:\/\/|^https:\/\//.test(url || '') || !authToken)) {
    fail(503, 'Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to the Vercel project settings.');
  }
  if (url) return createClient({ url, authToken, intMode: 'number' });
  const directory = process.env.WALKER_DATA || (demo ? 'data/demo' : 'data/live');
  mkdirSync(directory, { recursive: true });
  return createClient({ url: pathToFileURL(resolve(directory, 'walker.sqlite')).href, intMode: 'number' });
}

const schema = `
  CREATE TABLE IF NOT EXISTS listening_audio_uploads (
    id TEXT PRIMARY KEY, admin_key TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS listening_audio_parts (
    upload TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL,
    PRIMARY KEY(upload,part)
  );
  CREATE INDEX IF NOT EXISTS listening_audio_expiry ON listening_audio_uploads(expires);

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL, teacher INTEGER REFERENCES users(id),
    role TEXT CHECK(role IN ('teacher','student'))
  );
  CREATE TABLE IF NOT EXISTS pending_signups (
    email TEXT PRIMARY KEY, name TEXT NOT NULL, password TEXT NOT NULL,
    proof TEXT NOT NULL, code_hash TEXT NOT NULL, expires INTEGER NOT NULL,
    retry_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user INTEGER REFERENCES users(id), expires INTEGER
  );
  CREATE TABLE IF NOT EXISTS demo_students (
    teacher INTEGER PRIMARY KEY REFERENCES users(id),
    student INTEGER NOT NULL UNIQUE REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS admin_account (
    id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL, password TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    key TEXT PRIMARY KEY, password_version TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_attempts (
    key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS admin_attempts_expiry ON admin_attempts(expires);
  CREATE TABLE IF NOT EXISTS oauth_states (
    key TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT NOT NULL, next TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_links_pending (
    key TEXT PRIMARY KEY, provider TEXT NOT NULL, subject TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_identities (
    provider TEXT NOT NULL, subject TEXT NOT NULL, user INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY(provider, subject), UNIQUE(provider, user)
  );
  CREATE TABLE IF NOT EXISTS invitations (
    email TEXT PRIMARY KEY, name TEXT NOT NULL, teacher INTEGER NOT NULL REFERENCES users(id),
    code_hash TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY, teacher INTEGER REFERENCES users(id), kind TEXT NOT NULL,
    title TEXT NOT NULL, prompt TEXT NOT NULL, due TEXT, level TEXT NOT NULL,
    keys TEXT NOT NULL, pdf BLOB, audio BLOB, audio_type TEXT
  );
  CREATE TABLE IF NOT EXISTS reading_attempts (
    assignment INTEGER NOT NULL REFERENCES assignments(id), student INTEGER NOT NULL REFERENCES users(id),
    deadline INTEGER, remaining INTEGER NOT NULL, answers TEXT NOT NULL,
    PRIMARY KEY(assignment, student)
  );
  CREATE TABLE IF NOT EXISTS reading_mock_attempts (
    assignment INTEGER NOT NULL, student INTEGER NOT NULL,
    PRIMARY KEY(assignment, student),
    FOREIGN KEY(assignment, student) REFERENCES reading_attempts(assignment, student) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS practice_score_limits (
    assignment INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    student INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    next_at INTEGER NOT NULL,
    PRIMARY KEY(assignment,student)
  );
  CREATE TABLE IF NOT EXISTS mock_stage_drafts (
    assignment INTEGER NOT NULL REFERENCES assignments(id), student INTEGER NOT NULL REFERENCES users(id),
    response TEXT NOT NULL, PRIMARY KEY(assignment,student)
  );
  CREATE TABLE IF NOT EXISTS submissions (
    assignment INTEGER REFERENCES assignments(id), student INTEGER REFERENCES users(id),
    response TEXT NOT NULL, audio BLOB, audio_type TEXT, raw INTEGER, band REAL,
    criteria TEXT, feedback TEXT, submitted TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(assignment, student)
  );
`;

const run = (sql, ...args) => db.execute({ sql, args });
const all = async (sql, ...args) => (await run(sql, ...args)).rows;
const get = async (sql, ...args) => (await all(sql, ...args))[0];

const derivePassword = promisify(scrypt);

async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + (await derivePassword(password, salt, 64)).toString('hex');
}

const emailAddress = value => String(value ?? '').trim().toLowerCase();
const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 200;
const teacherEmail = emailAddress(process.env.WALKER_TEACHER_EMAIL);
const invitationHash = code => createHash('sha256').update(code).digest('hex');
async function initializeDatabase() {
  db ??= openDatabase();
  await db.batch((schema + catalogSchema + mockPackSchema).split(';').map(sql => sql.trim()).filter(Boolean), 'write');
  if (!(await all('PRAGMA table_info(users)')).some(column => column.name === 'role')) {
    try {
      await run("ALTER TABLE users ADD COLUMN role TEXT CHECK(role IN ('teacher','student'))");
    } catch (error) {
      if (!(await all('PRAGMA table_info(users)')).some(column => column.name === 'role')) throw error;
    }
  }
  await run("UPDATE users SET role=CASE WHEN teacher IS NULL THEN 'teacher' ELSE 'student' END WHERE role IS NULL");
  if (!demo && teacherEmail && !validEmail(teacherEmail)) fail(503, 'Set WALKER_TEACHER_EMAIL to a valid email address.');
  if (!await get('SELECT 1 FROM users LIMIT 1')) {
    const password = demo ? 'WalkerDemo2026' : process.env.WALKER_TEACHER_PASSWORD;
    if (!demo && (!teacherEmail || !validPassword(password))) {
      fail(503, 'Set WALKER_TEACHER_EMAIL and a WALKER_TEACHER_PASSWORD of 12–200 characters.');
    }
    const email = demo ? 'teacher@walker.test' : teacherEmail;
    await run("INSERT OR IGNORE INTO users(name,email,password,role) VALUES (?,?,?,'teacher')", 'Walker Teacher', email, await passwordHash(password));
    if (demo) {
      const { id: teacher } = await get('SELECT id FROM users WHERE email=?', email);
      const addUser = "INSERT INTO users(name,email,password,teacher,role) VALUES (?,?,?,?,'student')";
      const addAssignment = 'INSERT INTO assignments(teacher,kind,title,prompt,level,keys) VALUES (?,?,?,?,?,?)';
      await db.batch([
        { sql: addUser, args: ['Madina Karimova', 'student@walker.test', await passwordHash(password), teacher] },
        { sql: addUser, args: ['Aziz Rahimov', 'aziz@walker.test', await passwordHash(password), teacher] },
        { sql: addUser, args: ['Sevara Aliyeva', 'sevara@walker.test', await passwordHash(password), teacher] },
        { sql: addAssignment, args: [teacher, 'Reading', 'The future of urban transport', 'The city of Oslo has expanded its cycling network. In the first year, the number of cyclists increased by twenty percent.\n\n1. Which city expanded its cycling network?\n2. Did the number of cyclists increase? (Yes/No)', 'Academic', '["Oslo","Yes"]'] },
        { sql: addAssignment, args: [teacher, 'Writing', 'Education and technology', 'Some people believe technology makes learning more effective. To what extent do you agree or disagree? Write at least 250 words.', 'Academic', '[]'] },
        { sql: addAssignment, args: [teacher, 'Speaking', 'A place you enjoy visiting', 'Describe a place you enjoy visiting. Say where it is, what you do there, and why you enjoy visiting it.', 'Academic', '[]'] },
        { sql: 'INSERT INTO submissions(assignment,student,response,raw) VALUES(1,2,?,2)', args: ['["Oslo","Yes"]'] }
      ], 'write');
    }
  }
  if (!demo && teacherEmail) {
    await run("UPDATE users SET email=? WHERE role='teacher' AND email='teacher@walker.local'", teacherEmail);
  }
}

function databaseReady() {
  initialization ??= initializeDatabase().catch(error => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}

const kinds = ['Listening', 'Reading', 'Writing', 'Speaking'];
const criteriaKeys = ['Task achievement / response', 'Coherence and cohesion', 'Lexical resource', 'Grammatical range and accuracy'];
const benchmarks = {
  Listening: [[39,9],[37,8.5],[35,8],[32,7.5],[30,7],[26,6.5],[23,6],[18,5.5],[16,5],[13,4.5],[10,4],[8,3.5],[6,3],[4,2.5],[3,2],[2,1.5],[1,1],[0,0]],
  Academic: [[39,9],[37,8.5],[35,8],[33,7.5],[30,7],[27,6.5],[23,6],[19,5.5],[15,5],[13,4.5],[10,4],[8,3.5],[6,3],[4,2.5],[3,2],[2,1.5],[1,1],[0,0]],
  General: [[40,9],[39,8.5],[37,8],[36,7.5],[34,7],[32,6.5],[30,6],[27,5.5],[23,5],[19,4.5],[15,4],[12,3.5],[9,3],[6,2.5],[4,2],[3,1.5],[1,1],[0,0]]
};
const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const catalog = createCatalog({ database: () => db, run, all, get, fail });
const mockPacks = createMockPacks({ database: () => db, run, all, get, fail });

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32 * 1024 * 1024) fail(413, 'The upload is too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { fail(400, 'Invalid request data.'); }
}

function file(value, type) {
  if (!value) return null;
  if (typeof value.data !== 'string') fail(400, 'Invalid file format.');
  const buffer = Buffer.from(value.data, 'base64');
  if (!buffer.length || buffer.length > fileLimit) fail(413, 'The file must be at most ' + (fileLimit / 1048576) + ' MB.');
  if (type === 'pdf' && buffer.subarray(0, 5).toString() !== '%PDF-') fail(400, 'Select a PDF file.');
  if (type === 'audio' && !listeningAudioType.test(value.type || '')) fail(400, 'Select an audio file.');
  return buffer;
}

async function extractPDF(pdf) {
  let document;
  try {
    document = await getDocumentProxy(new Uint8Array(pdf));
    if (document.numPages > 100) return '';
    const { text } = await extractText(document, { mergePages: false });
    return text.join('\n\n').trim().slice(0, 150000);
  } catch {
    return '';
  } finally {
    if (document) await document.loadingTask.destroy();
  }
}

const publicFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/catalog-admin.js': ['catalog-admin.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/walker-logo.png': ['walker-logo.png', 'image/png'],
  '/landing-desk.webp': ['landing-desk.webp', 'image/webp'],
  '/landing-desk-top.webp': ['landing-desk-top.webp', 'image/webp'],
  '/landing-leather.webp': ['landing-leather.webp', 'image/webp'],
  '/landing-desk-mobile.webp': ['landing-desk-mobile.webp', 'image/webp'],
  '/login-desk.webp': ['login-desk.webp', 'image/webp'],
  '/html-test.js': ['html-test.js', 'text/javascript; charset=utf-8'],
  '/reading-pdf.js': ['reading-pdf.js', 'text/javascript; charset=utf-8'],
  '/reading-layout.js': ['reading-layout.js', 'text/javascript; charset=utf-8'],
  '/reading-practice.js': ['reading-practice.js', 'text/javascript; charset=utf-8'],
  '/listening-exam.js': ['listening-exam.js', 'text/javascript; charset=utf-8'],
  '/listening-exam.css': ['listening-exam.css', 'text/css; charset=utf-8'],
  '/vendor/pdfjs.mjs': ['vendor/pdfjs.mjs', 'text/javascript; charset=utf-8'],
  '/vendor/LICENSE_PDFJS.txt': ['vendor/LICENSE_PDFJS.txt', 'text/plain; charset=utf-8'],
  '/teacher-desk.webp': ['teacher-desk.webp', 'image/webp'],
  '/teacher-overview.webp': ['teacher-overview.webp', 'image/webp'],
  '/fragrance-sampling.jpg': ['fragrance-sampling.jpg', 'image/jpeg'],
  '/teacher-assignments.webp': ['teacher-assignments.webp', 'image/webp'],
  '/teacher-students.webp': ['teacher-students.webp', 'image/webp'],
  '/teacher-results.webp': ['teacher-results.webp', 'image/webp'],
  '/student-desk.webp': ['student-desk.webp', 'image/webp'],
  '/assignment-paper.webp': ['assignment-paper.webp', 'image/webp'],
  '/notebook-paper.webp': ['notebook-paper.webp', 'image/webp']
};
const assignmentColumns = 'id,teacher,kind,title,prompt,due,level,keys,(pdf IS NOT NULL) AS hasPdf,(audio IS NOT NULL) AS hasAudio';
const submissionColumns = 'assignment,student,response,raw,band,criteria,feedback,submitted,(audio IS NOT NULL) AS hasAudio';

function cookie(req) {
  return /(?:^|;\s*)walker=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

async function scopedAssignment(user, id, columns = assignmentColumns) {
  let assignment;
  const owner = assignmentOwner(user);
  if (owner !== null) assignment = await get('SELECT ' + columns + ' FROM assignments WHERE id=? AND teacher=?', id, owner);
  if (!assignment && user.role === 'student' && (await catalog.access(user.id, id) || await mockPacks.stageAccess(user.id, id))) {
    assignment = await get('SELECT ' + columns + ' FROM assignments WHERE id=? AND teacher IS NULL', id);
  }
  if (!assignment) fail(404, 'Assignment not found.');
  return assignment;
}

const assignmentOwner = user => user.role === 'teacher' ? user.id : user.teacher;

function requireTeacher(user) {
  if (user.role !== 'teacher') fail(403, 'Only teachers can perform this action.');
}

function send(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

const cookieSecure = vercel || process.env.WALKER_SECURE_COOKIE === '1' ? '; Secure' : '';
const cookieOptions = '; Path=/; HttpOnly; SameSite=Lax' + cookieSecure;
const oauthLifetime = 600;
const sessionAge = 604800;
const publicUser = user => ({ id: user.id, name: user.name, teacher: user.teacher, role: user.role });

const signupAge = 15 * 60;
const signupRetry = 60 * 1000;
const signupCookie = 'walker_signup';
const signupDigest = (proof, code) => oauthDigest(proof + ':' + code);

async function handleSignup(req, res) {
  const { name, email, password, role } = await body(req);
  const address = emailAddress(email);
  if (typeof name !== 'string' || !name.trim() || name.length > 100 || !validEmail(address) ||
      !validPassword(password) || (role !== undefined && role !== 'student')) {
    fail(400, 'Enter your name, email, and a password of 12–200 characters.');
  }
  const apiKey = process.env.RESEND_API_KEY;
  const sender = process.env.WALKER_FROM_EMAIL;
  if (!demo && (!apiKey || !sender)) fail(503, 'Email registration is temporarily unavailable.');

  if (await get('SELECT 1 FROM users WHERE email=?', address)) fail(409, 'An account already exists. Sign in instead.');
  const now = Date.now();
  const proof = oauthToken();
  const proofHash = oauthDigest(proof);
  const code = String(randomInt(1000000)).padStart(6, '0');
  await run('DELETE FROM pending_signups WHERE expires<=?', now);
  const pending = await run(`
    INSERT INTO pending_signups(email,name,password,proof,code_hash,expires,retry_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET name=excluded.name,password=excluded.password,
      proof=excluded.proof,code_hash=excluded.code_hash,expires=excluded.expires,retry_at=excluded.retry_at,attempts=0
    WHERE pending_signups.retry_at<=?
  `, address, name.trim(), await passwordHash(password), proofHash, signupDigest(proof, code),
    now + signupAge * 1000, now + signupRetry, now);
  if (!pending.rowsAffected) fail(429, 'Wait one minute before requesting a new code.');

  if (!demo) {
    try {
      const result = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: sender, to: [address], subject: 'Verify your Walker IELTS email',
          text: `Your code is ${code}. Enter it in the browser where you registered within 15 minutes.`
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (!result.ok) throw new Error('Email provider rejected the request.');
    } catch {
      await run('DELETE FROM pending_signups WHERE email=? AND proof=?', address, proofHash);
      fail(503, 'We could not send the verification email. Try again later.');
    }
  }
  setCookie(res, signupCookie, proof, signupAge);
  return send(res, { email: address, verificationRequired: true, ...(demo ? { demoCode: code } : {}) }, 201);
}

async function handleEmailVerification(req, res, token) {
  const { email, code } = await body(req);
  const address = emailAddress(email);
  const proof = oauthCookie(req, signupCookie);
  if (!validEmail(address) || typeof code !== 'string' || !/^\d{6}$/.test(code.trim()) || !proof) {
    fail(400, 'Enter the six-digit code in the browser where you signed up.');
  }
  const now = Date.now();
  const proofHash = oauthDigest(proof);
  const results = await db.batch([
    { sql: `UPDATE pending_signups SET attempts=attempts+1
            WHERE email=? AND proof=? AND expires>? AND attempts<5`, args: [address, proofHash, now] },
    { sql: `INSERT OR IGNORE INTO users(name,email,password,role)
            SELECT name,email,password,'student' FROM pending_signups
            WHERE email=? AND proof=? AND code_hash=? AND changes()=1`,
      args: [address, proofHash, signupDigest(proof, code.trim())] },
    { sql: 'DELETE FROM pending_signups WHERE email=? AND proof=? AND changes()=1', args: [address, proofHash] }
  ], 'write');
  if (!results[1].rowsAffected) fail(400, 'The verification code is invalid or has expired. Request a new code if needed.');
  const user = await get('SELECT id,name,teacher,role FROM users WHERE email=?', address);
  await createSession(res, user, token);
  setCookie(res, signupCookie, '', 0);
  return send(res, publicUser(user));
}

async function joinClass(req, res, user) {
  if (user.role !== 'student') fail(403, 'Only students can join a class.');
  if (user.teacher !== null) fail(409, 'You already belong to a class.');
  const { code } = await body(req);
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(code.trim())) fail(400, 'Enter a valid invite code.');
  const hash = invitationHash(code.trim());
  const now = Date.now();
  const results = await db.batch([
    { sql: `UPDATE users SET teacher=(
              SELECT invitation.teacher FROM invitations invitation
              JOIN users owner ON owner.id=invitation.teacher AND owner.role='teacher'
              WHERE invitation.email=users.email AND invitation.code_hash=? AND invitation.expires>?
            ) WHERE id=? AND role='student' AND teacher IS NULL
              AND EXISTS (SELECT 1 FROM invitations invitation
                JOIN users owner ON owner.id=invitation.teacher AND owner.role='teacher'
                WHERE invitation.email=users.email AND invitation.code_hash=? AND invitation.expires>?)`,
      args: [hash, now, user.id, hash, now] },
    { sql: 'DELETE FROM invitations WHERE email=? AND code_hash=? AND changes()=1', args: [user.email, hash] }
  ], 'write');
  if (!results[0].rowsAffected) fail(400, 'The invite code is invalid or has expired.');
  return send(res, publicUser(await get('SELECT id,name,teacher,role FROM users WHERE id=?', user.id)));
}

function oauthCookie(req, name) {
  return new RegExp('(?:^|;\\s*)' + name + '=([A-Za-z0-9_-]{43})(?:;|$)').exec(req.headers.cookie || '')?.[1];
}

function setCookie(res, name, value, age) {
  const previous = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...previous, name + '=' + value + cookieOptions + '; Max-Age=' + age]);
}

async function createSession(res, user, token) {
  const next = randomBytes(32).toString('hex');
  if (token) await run('DELETE FROM sessions WHERE token=?', token);
  await run('DELETE FROM sessions WHERE expires<=?', Date.now());
  await run('INSERT INTO sessions VALUES (?,?,?)', next, user.id, Date.now() + sessionAge * 1000);
  setCookie(res, 'walker', next, sessionAge);
}

function redirect(res, path) {
  res.writeHead(303, { Location: path }).end();
}

function oauthLoginPath(next, status) {
  return '/login?' + new URLSearchParams({next, oauth: status});
}

async function handleOAuth(req, res, url, providerName, phase, token) {
  const provider = providerConfig(providerName);
  if (!provider) fail(503, 'This sign-in provider is not configured.');
  if (req.method !== 'GET') fail(405, 'Use GET for this endpoint.');
  const now = Date.now();
  if (phase === 'start') {
    const state = oauthToken();
    const verifier = oauthToken();
    await run('DELETE FROM oauth_states WHERE expires<=?', now);
    await run('DELETE FROM oauth_links_pending WHERE expires<=?', now);
    await run('INSERT INTO oauth_states VALUES (?,?,?,?,?)',
      oauthDigest(state), providerName, verifier, workspacePath(url.searchParams.get('next')), now + oauthLifetime * 1000);
    setCookie(res, 'walker_oauth', state, oauthLifetime);
    setCookie(res, 'walker_link', '', 0);
    return redirect(res, authorizationUrl(provider, state, verifier));
  }

  const state = url.searchParams.get('state');
  if (url.searchParams.getAll('state').length !== 1 || !state || state !== oauthCookie(req, 'walker_oauth')) return redirect(res, oauthLoginPath('/dashboard', 'failed'));
  const flow = await get('DELETE FROM oauth_states WHERE key=? AND provider=? AND expires>? RETURNING verifier,next',
    oauthDigest(state), providerName, now);
  setCookie(res, 'walker_oauth', '', 0);
  const code = url.searchParams.get('code');
  if (!flow || !code || url.searchParams.getAll('code').length !== 1) return redirect(res, oauthLoginPath(flow?.next || '/dashboard', 'failed'));

  let identity;
  try {
    identity = await verifiedIdentity(provider, code, state, flow.verifier);
  } catch {
    return redirect(res, oauthLoginPath(flow.next, 'failed'));
  }

  const findLinked = () => get('SELECT u.id FROM oauth_identities i JOIN users u ON u.id=i.user WHERE i.provider=? AND i.subject=?',
    providerName, identity.subject);
  let user = await findLinked();
  if (!user && identity.email) {
    const candidate = await get('SELECT id FROM users WHERE email=?', identity.email);
    if (candidate) {
      await run('INSERT OR IGNORE INTO oauth_identities VALUES (?,?,?)', providerName, identity.subject, candidate.id);
      user = await findLinked();
    } else if (providerName === 'google' && validEmail(identity.email)) {
      // verifiedIdentity returns an email only for Google-authoritative addresses.
      // Create an independent student, never a teacher or a class member.
      const name = identity.email.split('@')[0].slice(0, 100);
      const password = await passwordHash(oauthToken());
      await db.batch([
        { sql: `INSERT OR IGNORE INTO users(name,email,password,role)
                SELECT ?,?,?,'student'
                WHERE NOT EXISTS (SELECT 1 FROM oauth_identities WHERE provider=? AND subject=?)`,
          args: [name, identity.email, password, providerName, identity.subject] },
        { sql: `INSERT OR IGNORE INTO oauth_identities(provider,subject,user)
                SELECT ?,?,id FROM users WHERE email=? AND role='student'`,
          args: [providerName, identity.subject, identity.email] }
      ], 'write');
      user = await findLinked();
    }
  }
  if (user) {
    await createSession(res, user, token);
    return redirect(res, flow.next);
  }

  const ticket = oauthToken();
  await run('INSERT INTO oauth_links_pending VALUES (?,?,?,?)',
    oauthDigest(ticket), providerName, identity.subject, Date.now() + oauthLifetime * 1000);
  setCookie(res, 'walker_link', ticket, oauthLifetime);
  return redirect(res, oauthLoginPath(flow.next, 'link'));
}

const adminAge = 8 * 60 * 60;

async function passwordMatches(hash, password) {
  if (typeof password !== 'string' || password.length > 200) return false;
  const computed = await passwordHash(password, hash?.split(':')[0] || 'invalid-user');
  return Boolean(hash && timingSafeEqual(Buffer.from(computed), Buffer.from(hash)));
}

async function adminSession(res, hash) {
  const token = oauthToken();
  const version = oauthDigest(hash);
  await run('DELETE FROM admin_sessions WHERE expires<=?', Date.now());
  const result = await run('INSERT INTO admin_sessions SELECT ?,?,? FROM admin_account WHERE id=1 AND password=?',
    oauthDigest(token), version, Date.now() + adminAge * 1000, hash);
  if (!result.rowsAffected) fail(409, 'The password changed. Sign in again.');
  setCookie(res, 'walker_admin', token, adminAge);
}

async function listeningUpload(req, res, path, adminKey) {
  const form = await body(req);
  if (path === '/api/admin/listening-audio/start') {
    const { size, mime } = form;
    if (!Number.isInteger(size) || size < 1 || size > listeningAudioLimit) fail(413, 'Listening audio must be at most 20 MB.');
    if (!listeningAudioType.test(mime || '')) fail(400, 'Select an audio file.');
    const now = Date.now();
    const expired = 'SELECT id FROM listening_audio_uploads WHERE expires<? AND NOT EXISTS (SELECT 1 FROM assignments WHERE audio=listening_audio_uploads.id)';
    await db.batch([
      { sql:'DELETE FROM listening_audio_parts WHERE upload IN (' + expired + ')', args:[now] },
      { sql:'DELETE FROM listening_audio_uploads WHERE id IN (' + expired + ')', args:[now] }
    ], 'write');
    const id = randomBytes(24).toString('hex');
    const created = await run(`INSERT INTO listening_audio_uploads
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM listening_audio_uploads u WHERE admin_key=? AND expires>?
      AND NOT EXISTS (SELECT 1 FROM assignments WHERE audio=u.id))<4`,
      id, adminKey, size, mime, now + 2 * 60 * 60 * 1000, adminKey, now);
    if (!created.rowsAffected) fail(429, 'Too many unfinished audio uploads. Try again later.');
    return send(res, { id, chunkSize: listeningChunkSize }, 201);
  }
  if (typeof form.id !== 'string' || !uploadIdPattern.test(form.id)) fail(400, 'Invalid audio upload.');
  const upload = await get('SELECT size FROM listening_audio_uploads WHERE id=? AND admin_key=? AND expires>?', form.id, adminKey, Date.now());
  if (!upload) fail(404, 'Audio upload expired. Select the audio again.');
  const { part, data } = form;
  const expected = Math.min(listeningChunkSize, upload.size - part * listeningChunkSize);
  if (!Number.isInteger(part) || part < 0 || expected <= 0 || typeof data !== 'string' ||
      data.length !== Math.ceil(expected / 3) * 4) fail(400, 'Invalid audio chunk.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length !== expected) fail(400, 'Invalid audio chunk.');
  const result = await run(`INSERT OR IGNORE INTO listening_audio_parts
    SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM listening_audio_uploads WHERE id=? AND admin_key=? AND expires>?)
    AND NOT EXISTS (SELECT 1 FROM assignments WHERE audio=?)`, form.id, part, bytes, form.id, adminKey, Date.now(), form.id);
  if (!result.rowsAffected) {
    const old = await get('SELECT bytes FROM listening_audio_parts WHERE upload=? AND part=?', form.id, part);
    if (!old || !Buffer.from(old.bytes).equals(bytes)) fail(409, 'Audio upload changed. Select the audio again.');
  }
  return send(res, {});
}

async function validateListeningUpload(id, adminKey) {
  if (typeof id !== 'string' || !uploadIdPattern.test(id)) fail(400, 'Invalid audio upload.');
  const audio = await get(`SELECT u.mime,u.size,COUNT(p.part) AS parts,SUM(LENGTH(p.bytes)) AS total
    FROM listening_audio_uploads u LEFT JOIN listening_audio_parts p ON p.upload=u.id
    WHERE u.id=? AND u.admin_key=? AND u.expires>? GROUP BY u.id`, id, adminKey, Date.now());
  if (!audio || audio.parts !== Math.ceil(audio.size / listeningChunkSize) || audio.total !== audio.size) {
    fail(400, 'Finish uploading the listening audio before publishing.');
  }
  return audio.mime;
}

async function saveAssignment(form, owner, existing, adminKey) {
  const objective = ['Reading', 'Listening'].includes(form.kind);
  const cd = form.kind === 'Reading' && form.cd !== undefined;
  const html = form.htmlPrompt !== undefined;
  if (html && (!objective || form.cd !== undefined || form.pdf != null)) {
    fail(400, 'Import one Reading or Listening source at a time.');
  }
  if (html && (typeof form.htmlPrompt !== 'string' || !form.htmlPrompt.trim() || form.htmlPrompt.length > 40000 ||
      form.htmlPrompt.trimStart().startsWith('{"format":"' + readingFormat + '"'))) {
    fail(400, 'Provide a plain-text test prompt of up to 40,000 characters.');
  }
  if (!html && form.htmlQuestionCount !== undefined) fail(400, 'The HTML question count needs an imported test.');
  const title = String(form.title || '').trim();
  const due = String(form.due || '');
  const level = form.kind === 'Reading' && form.level === 'General' ? 'General' : 'Academic';
  if (!kinds.includes(form.kind) || !title || title.length > 180 || (due && !/^\d{4}-\d{2}-\d{2}$/.test(due))) fail(400, 'Check the assignment details.');
  const preserveFiles = existing?.kind === form.kind;
  const newPdf = objective && !cd ? file(form.pdf, 'pdf') : null;
  const pdf = objective && !cd && !html ? newPdf || (preserveFiles ? existing.pdf : null) : null;
  const newAudio = form.kind === 'Listening' ? file(form.audio, 'audio') : null;
  const audioId = form.audioUpload;
  if (audioId !== undefined && (form.kind !== 'Listening' || newAudio)) fail(400, 'Provide one listening audio file.');
  const stagedMime = audioId === undefined ? null : await validateListeningUpload(audioId, adminKey);
  const audio = form.kind === 'Listening' ? audioId || newAudio || (preserveFiles ? existing.audio : null) : null;
  const audioType = stagedMime || (newAudio ? form.audio.type : audio ? existing.audio_type : null);
  if (vercel && (pdf?.byteLength || 0) + (audio?.byteLength || 0) > fileLimit) fail(413, 'The PDF and inline audio together must be at most 3 MB.');
  // Older demo and imported assignments can contain an inline text passage.
  if (objective && !cd && !html && !pdf && !preserveFiles) fail(400, 'Upload a PDF or import an HTML test.');
  if (form.kind === 'Listening' && !audio) fail(400, 'Upload the listening audio file.');
  const keyLines = objective && typeof form.keys === 'string' ? form.keys.split(/\r?\n/).map(line => line.trim()) : [];
  const keys = keyLines.filter(Boolean);
  if (html && (!Number.isInteger(form.htmlQuestionCount) || form.htmlQuestionCount < 1 || form.htmlQuestionCount > 40 ||
      keys.length !== form.htmlQuestionCount || keyLines.length !== keys.length || keys.some(key => key.length > 500))) {
    fail(400, 'Enter an answer for every imported question, in order (1–40 questions, up to 500 characters per key).');
  }
  if (objective && (!keys.length || keys.length > 40 || keys.some(line => !line.split('|').some(normalize)))) fail(400, 'Enter 1–40 answers in the answer key, one per line.');
  const encodedKeys = JSON.stringify(keys);
  const prompt = html ? form.htmlPrompt.trim() : cd ? validatedReading(form.cd, keys) : objective
    ? (newPdf ? await extractPDF(newPdf) : existing.prompt) : String(form.prompt || '').trim();
  if (!objective && (!prompt || prompt.length > 40000)) fail(400, 'Enter the assignment prompt.');
  const values = [form.kind, title, prompt, due || null, level, encodedKeys, pdf, audio, audioType];
  if (!existing) {
    const result = await run('INSERT INTO assignments(teacher,kind,title,prompt,due,level,keys,pdf,audio,audio_type) VALUES (?,?,?,?,?,?,?,?,?,?)', owner.id, ...values);
    return Number(result.lastInsertRowid);
  }
  const oldSections = readCdPrompt(existing.prompt);
  const sectionGrading = sections => sections && questionGroups(sections).map(group => [group.numbers, group.unordered, group.choices]);
  const gradingChanged = existing.kind !== form.kind || existing.keys !== encodedKeys || existing.level !== level ||
    JSON.stringify(sectionGrading(oldSections)) !== JSON.stringify(sectionGrading(readCdPrompt(prompt)));
  const result = await run(`UPDATE assignments SET kind=?,title=?,prompt=?,due=?,level=?,keys=?,pdf=?,audio=?,audio_type=?
    WHERE id=? AND teacher=? AND kind=? AND level=? AND keys=? AND prompt=? AND
      (?=0 OR (NOT EXISTS (SELECT 1 FROM submissions WHERE assignment=assignments.id)
               AND NOT EXISTS (SELECT 1 FROM reading_attempts WHERE assignment=assignments.id)))`,
    ...values, existing.id, owner.id, existing.kind, existing.level, existing.keys, existing.prompt, Number(gradingChanged));
  if (!result.rowsAffected) {
    if (gradingChanged && await get('SELECT 1 FROM reading_attempts WHERE assignment=? LIMIT 1', existing.id)) {
      fail(409, 'Students have started this reading test. Its scoring settings and answer key are locked.');
    }
    fail(409, 'The assignment changed, was removed, or its scoring settings are locked by submissions. Refresh and try again.');
  }
  return existing.id;
}

function answerReview(submission, assignment) {
  if (!assignment?.questions) return submission;
  const answers = JSON.parse(submission.response);
  const correct = gradeAnswers(answers, assignment.keys, assignment.cd, normalize, submission.raw);
  const groups = assignment.cd ? questionGroups(assignment.cd) : [{ numbers: answers.map((_, index) => index + 1) }];
  let offset = 0;
  const checks = groups.flatMap(group => {
    const groupedKey = group.unordered
      ? assignment.keys.slice(offset, offset + group.numbers.length).join(', ') + ' (any order)' : '';
    return group.numbers.map(number => {
      const index = offset++;
      return { number, answer: answers[index], correct: correct[index], key: groupedKey || assignment.keys[index] };
    });
  });
  return { ...submission, checks };
}

const databaseNow = "ROUND((julianday('now') - 2440587.5) * 86400000)";
const readingDuration = 60 * 60 * 1000;
const listeningDuration = 32 * 60 * 1000;
const objectiveExam = assignment => ['Reading', 'Listening'].includes(assignment.kind);
const isMockAttemptSql = `EXISTS (SELECT 1 FROM reading_mock_attempts mock
  WHERE mock.assignment=reading_attempts.assignment AND mock.student=reading_attempts.student)`;

function readingAttemptState(attempt) {
  return {
    mode: attempt.mock ? 'mock' : 'practice',
    paused: attempt.deadline === null,
    remaining: Math.max(0, attempt.deadline === null ? attempt.remaining : attempt.deadline - Date.now())
  };
}

const getReadingAttempt = (id, student) => get('SELECT *, ' + isMockAttemptSql + ' AS mock FROM reading_attempts WHERE assignment=? AND student=?', id, student);

function readingAttemptPayload(attempt, count, duration) {
  const answers = JSON.parse(attempt.answers);
  if (answers.length !== count) fail(409, 'Your saved attempt no longer matches this test. Ask your teacher for help.');
  return { ...readingAttemptState(attempt), answers, duration };
}

function validateAnswers(answers, count) {
  if (!Array.isArray(answers) || answers.length !== count ||
      answers.some(value => typeof value !== 'string' || value.length > 500)) {
    fail(400, 'Check the number and length of your answers.');
  }
}

async function streamListeningUpload(req, res, id, type) {
  const row = await get('SELECT size FROM listening_audio_uploads WHERE id=?', id);
  if (!row) fail(404, 'File not found.');
  async function* chunks(start, end) {
    for (let part = Math.floor(start / listeningChunkSize); part <= Math.floor(end / listeningChunkSize); part++) {
      const segment = await get('SELECT bytes FROM listening_audio_parts WHERE upload=? AND part=?', id, part);
      if (!segment) throw new Error('Missing listening audio chunk.');
      const offset = part * listeningChunkSize;
      yield Buffer.from(segment.bytes).subarray(Math.max(0, start - offset), end - offset + 1);
    }
  }
  return sendExamAudio(req, res, row.size, type, async (start, end) => {
    try { await pipeline(chunks(start, end), res); }
    catch (error) { if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; }
  });
}

function sendExamAudio(req, res, size, type, sendBytes) {
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' };
  const requested = typeof req.headers.range === 'string' && !req.headers['if-range'] ? req.headers.range : '';
  const match = /^bytes=(\d*)-(\d*)$/.exec(requested);
  if (match && (match[1] || match[2])) {
    const suffix = match[1] === '';
    const start = suffix ? Math.max(0, size - Number(match[2])) : Number(match[1]);
    const end = Math.min(size - 1, suffix || !match[2] ? size - 1 : Number(match[2]));
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
      return res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + size }).end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Content-Length': end - start + 1 });
    return req.method === 'HEAD' ? res.end() : sendBytes(start, end);
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  return req.method === 'HEAD' ? res.end() : sendBytes(0, size - 1);
}

async function readingTimer(user, assignment, form) {
  if (user.role !== 'student' || !objectiveExam(assignment)) fail(403, 'This test has no student timer.');
  const id = assignment.id;
  const student = user.id;
  const now = Date.now();
  const count = JSON.parse(assignment.keys).length;
  const stage = await mockPacks.stageState(user.id, id);
  const duration = stage?.durationMinutes > 0 ? stage.durationMinutes * 60_000
    : assignment.kind === 'Listening' ? listeningDuration : readingDuration;
  if (await get('SELECT 1 FROM submissions WHERE assignment=? AND student=?', id, student)) fail(409, 'This assignment is already submitted.');
  if (form.action === 'status') {
    const attempt = await getReadingAttempt(id, student);
    return { attempt: attempt ? readingAttemptPayload(attempt, count, duration) : null };
  }
  if (form.action === 'start') {
    if (form.mode !== undefined && !['practice', 'mock'].includes(form.mode)) fail(400, 'Choose Practice or Mock mode.');
    if (!readCdPrompt(assignment.prompt) && form.mode !== 'mock') fail(400, 'Start Practice from the assignment page.');
    if (stage && (!stage.deadline || form.mode !== 'mock')) fail(409, 'Start this section from Full Mock.');
    const deadline = stage?.deadline ?? now + duration;
    const start = {
      sql: `INSERT OR IGNORE INTO reading_attempts (assignment,student,deadline,remaining,answers)
        SELECT id,?,?,?,? FROM assignments WHERE id=? AND teacher IS ? AND kind=? AND level=? AND keys=? AND prompt=?
        AND NOT EXISTS (SELECT 1 FROM submissions WHERE assignment=assignments.id AND student=?)`,
      args: [student, deadline, Math.max(0, deadline - now), JSON.stringify(Array(count).fill('')),
        id, assignment.teacher, assignment.kind, assignment.level, assignment.keys, assignment.prompt, student]
    };
    if (form.mode === 'mock') {
      // The second statement creates a marker only if this transaction created the attempt.
      await db.batch([
        start,
        { sql: 'INSERT INTO reading_mock_attempts (assignment,student) SELECT ?,? WHERE changes()=1', args: [id, student] }
      ], 'write');
    } else await db.execute(start);
  } else if (form.action === 'resume') {
    await run('UPDATE reading_attempts SET deadline=?+remaining WHERE assignment=? AND student=? AND deadline IS NULL AND remaining>0 AND NOT ' + isMockAttemptSql,
      now, id, student);
  } else if (form.action === 'save' || form.action === 'pause') {
    validateAnswers(form.answers, count);
    const answers = JSON.stringify(form.answers);
    if (form.action === 'pause') {
      await run('UPDATE reading_attempts SET remaining=deadline-?,deadline=NULL,answers=? WHERE assignment=? AND student=? AND deadline>? AND NOT ' + isMockAttemptSql,
        now, answers, id, student, now);
    } else {
      const saved = await run(`UPDATE reading_attempts SET answers=?
        WHERE assignment=? AND student=? AND deadline>${databaseNow}
          AND NOT EXISTS (SELECT 1 FROM submissions WHERE assignment=? AND student=?)`, answers, id, student, id, student);
      if (!saved.rowsAffected) fail(409, 'This test is paused, ended, or already submitted.');
    }
  } else fail(400, 'Unknown timer action.');
  const attempt = await getReadingAttempt(id, student);
  if (!attempt) fail(409, form.action === 'start' ? 'The test changed or was submitted. Refresh and try again.' : 'Open the test to start the timer.');
  const result = readingAttemptPayload(attempt, count, duration);
  if (form.action === 'start' && form.mode !== undefined && form.mode !== result.mode) {
    fail(409, 'This attempt is already in ' + result.mode + ' mode.');
  }
  if (attempt.mock && ['pause', 'resume'].includes(form.action)) fail(409, 'Mock tests cannot be paused or resumed.');
  return result;
}

async function scorePractice(user, assignment, form) {
  if (user.role !== 'student' || !objectiveExam(assignment)) fail(403, 'Practice is not available for this assignment.');
  if (await mockPacks.stageState(user.id, assignment.id)) fail(409, 'Practice is not available inside a full mock.');
  const mock = await getReadingAttempt(assignment.id, user.id);
  if (mock?.mock && mock.deadline > Date.now() && !await get(
    'SELECT 1 FROM submissions WHERE assignment=? AND student=?', assignment.id, user.id)) {
    fail(409, 'Finish your active mock before checking a practice score.');
  }
  const keys = JSON.parse(assignment.keys);
  const sections = assignment.kind === 'Reading' ? readCdPrompt(assignment.prompt) : null;
  const { start, end, answers } = form;
  validateAnswers(answers, keys.length);
  let allowed = start === 0 && end === keys.length;
  if (!allowed && sections) {
    let offset = 0;
    allowed = sections.some(section => {
      const from = offset;
      offset += section.groups.reduce((total, group) => total + group.numbers.length, 0);
      return start === from && end === offset;
    });
  } else if (!allowed) {
    allowed = listeningSections({ ...assignment, questions: keys.length }).some(part => part.start === start && part.end === end);
  }
  if (!allowed || end <= start) fail(400, 'Select a complete practice section.');
  const now = Date.now();
  const gate = await run(`INSERT INTO practice_score_limits (assignment,student,next_at) VALUES (?,?,?)
    ON CONFLICT(assignment,student) DO UPDATE SET next_at=excluded.next_at
    WHERE practice_score_limits.next_at<=?`, assignment.id, user.id, now + 2500, now);
  if (!gate.rowsAffected) fail(429, 'Wait a moment before checking another practice score.');
  const selection = answers.map((value, i) => i >= start && i < end ? value : '');
  const correct = gradeAnswers(selection, keys, sections, normalize);
  return { raw: correct.slice(start, end).filter(Boolean).length, total: end - start };
}

function gradeResponse(assignment, answers, keys) {
  validateAnswers(answers, keys.length);
  const raw = gradeAnswers(answers, keys, readCdPrompt(assignment.prompt), normalize).filter(Boolean).length;
  const scale = benchmarks[assignment.kind === 'Listening' ? 'Listening' : assignment.level];
  const band = keys.length === 40 ? (scale?.find(([minimum]) => raw >= minimum)?.[1] ?? null) : null;
  return { raw, band };
}

function insertSubmission(assignment, student, { response, audio = null, audioType = null, raw, band }, deadline = null) {
  return run(`INSERT OR IGNORE INTO submissions(assignment,student,response,audio,audio_type,raw,band)
    SELECT id,?,?,?,?,?,? FROM assignments WHERE id=? AND kind=? AND level=? AND keys=? AND prompt=?
      AND (? IS NULL OR ?>${databaseNow})`,
  student, response, audio, audioType, raw, band, assignment.id, assignment.kind,
  assignment.level, assignment.keys, assignment.prompt, deadline, deadline);
}

async function finalizeMock(assignment, student, readingAnswers, draftResponse) {
  const keys = JSON.parse(assignment.keys);
  const draft = draftResponse ? JSON.parse(draftResponse) : {};
  let response = '';
  let raw = null;
  let band = null;
  if (keys.length) {
    const answers = readingAnswers ? JSON.parse(readingAnswers) : draft.answers ?? Array(keys.length).fill('');
    ({ raw, band } = gradeResponse(assignment, answers, keys));
    response = JSON.stringify(answers);
  } else if (assignment.kind !== 'Speaking') {
    response = String(draft.response ?? '').trim();
  }
  return insertSubmission(assignment, student, { response, raw, band });
}

async function reconcileExpiredMocks({ student = null, assignment = null, limit = 25 } = {}) {
  const now = Date.now();
  const expired = await all(`
    WITH pending AS (
      SELECT t.assignment,t.student,t.deadline FROM mock_pack_stage_timers t
      WHERE t.deadline<=?1 AND (?2 IS NULL OR t.student=?2) AND (?3 IS NULL OR t.assignment=?3)
      UNION ALL
      SELECT r.assignment,r.student,r.deadline FROM reading_attempts r
      JOIN reading_mock_attempts marker ON marker.assignment=r.assignment AND marker.student=r.student
      WHERE r.deadline<=?1 AND (?2 IS NULL OR r.student=?2) AND (?3 IS NULL OR r.assignment=?3)
        AND NOT EXISTS (SELECT 1 FROM mock_pack_stage_timers t WHERE t.assignment=r.assignment AND t.student=r.student)
    ), batch AS (
      SELECT * FROM pending p
      WHERE NOT EXISTS (SELECT 1 FROM submissions s WHERE s.assignment=p.assignment AND s.student=p.student)
      ORDER BY deadline,assignment,student LIMIT ?4
    )
    SELECT a.id,a.kind,a.level,a.keys,a.prompt,b.student,r.answers AS readingAnswers,d.response AS draftResponse
    FROM batch b JOIN assignments a ON a.id=b.assignment
    LEFT JOIN reading_attempts r ON r.assignment=b.assignment AND r.student=b.student
    LEFT JOIN mock_stage_drafts d ON d.assignment=b.assignment AND d.student=b.student
  `, now, student, assignment, limit);
  let finalized = 0;
  let failed = 0;
  for (const row of expired) {
    try {
      const result = await finalizeMock(row, row.student, row.readingAnswers, row.draftResponse);
      if (result.rowsAffected) finalized++;
    } catch (error) {
      failed++;
      console.error('Could not finalize mock assignment %s for student %s', row.id, row.student, error);
    }
  }
  return { checked: expired.length, finalized, failed };
}

const publicPlan = plan => plan ? { price: plan.price, currency: plan.currency, days: plan.durationDays } : null;

async function saveReview(assignment, student, form) {
  if (!['Writing', 'Speaking'].includes(assignment.kind)) fail(400, 'This assignment is graded automatically.');
  const validBand = value => typeof value === 'number' && value >= 0 && value <= 9 && Number.isInteger(value * 2);
  const criteria = form.criteria;
  let band = form.band;
  if (assignment.kind === 'Writing') {
    if (!Array.isArray(criteria) || criteria.length !== criteriaKeys.length || !criteria.every(validBand)) fail(400, 'Enter a band score from 0 to 9 for each criterion.');
    band = Math.round(criteria.reduce((sum, value) => sum + value, 0) / criteriaKeys.length * 2) / 2;
  }
  if (!validBand(band)) fail(400, 'Enter a band score from 0 to 9.');
  await run('UPDATE submissions SET band=?,criteria=?,feedback=? WHERE assignment=? AND student=?', band, assignment.kind === 'Writing' ? JSON.stringify(criteria) : null, String(form.feedback || '').slice(0, 10000), assignment.id, student);
  return { band };
}

async function checkLoginRate(req, email = null) {
  const now = Date.now();
  const address = vercel ? req.headers['x-vercel-forwarded-for'] : req.socket.remoteAddress;
  const client = String(address || 'unknown');
  // Classmates often share a school IP. Count workspace attempts per account and IP.
  const key = oauthDigest(email === null ? client : JSON.stringify(['workspace', client, email]));
  await run('DELETE FROM admin_attempts WHERE expires<=?', now);
  const attempt = await get(`INSERT INTO admin_attempts VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING count,expires`,
    key, now + 15 * 60 * 1000, now, now);
  if (attempt.count > 10) fail(429, 'Too many attempts. Try again in 15 minutes.');
  return key;
}

async function handleAdmin(req, res, path) {
  const password = process.env.WALKER_ADMIN_PASSWORD;
  let account = await get('SELECT username,password FROM admin_account WHERE id=1');
  if (!account && !validPassword(password)) fail(503, 'Set WALKER_ADMIN_PASSWORD to enable admin sign-in.');
  const token = oauthCookie(req, 'walker_admin');
  const key = token ? oauthDigest(token) : '';
  const admin = account && key && await get('SELECT key FROM admin_sessions WHERE key=? AND password_version=? AND expires>?',
    key, oauthDigest(account.password), Date.now());
  if (path === '/api/admin/session' && req.method === 'GET') return send(res, { signedIn: Boolean(admin), maxUpload: fileLimit, maxListeningAudio: listeningAudioLimit });
  if (path === '/api/admin/login' && req.method === 'POST') {
    const form = await body(req);
    const rateKey = await checkLoginRate(req);
    if (!account) {
      await run('INSERT OR IGNORE INTO admin_account VALUES (1,?,?)',
        process.env.WALKER_ADMIN_USERNAME || 'walkerielts', await passwordHash(password));
      account = await get('SELECT username,password FROM admin_account WHERE id=1');
    }
    if (!await passwordMatches(account.password, form.password) || form.username !== account.username) fail(401, 'Incorrect username or password.');
    await run('DELETE FROM admin_attempts WHERE key=?', rateKey);
    if (key) await run('DELETE FROM admin_sessions WHERE key=?', key);
    await adminSession(res, account.password);
    return send(res, {});
  }
  if (!admin) fail(401, 'Sign in to the admin panel.');
  if (req.method === 'POST' && ['/api/admin/listening-audio/start', '/api/admin/listening-audio/part'].includes(path)) {
    return listeningUpload(req, res, path, key);
  }
  if (path === '/api/admin/logout' && req.method === 'POST') {
    await run('DELETE FROM admin_sessions WHERE key=?', key);
    setCookie(res, 'walker_admin', '', 0);
    return send(res, {});
  }
  if (path === '/api/admin/password' && req.method === 'POST') {
    const form = await body(req);
    if (!await passwordMatches(account.password, form.current)) fail(400, 'Incorrect current password.');
    if (!validPassword(form.password) || form.password === form.current) fail(400, 'Choose a different password with 12–200 characters.');
    const hash = await passwordHash(form.password);
    if (!(await run('UPDATE admin_account SET password=? WHERE id=1 AND password=?', hash, account.password)).rowsAffected) {
      fail(409, 'The password changed. Sign in again.');
    }
    await adminSession(res, hash);
    return send(res, {});
  }

  const owner = teacherEmail
    ? await get("SELECT id FROM users WHERE email=? AND role='teacher'", teacherEmail)
    : await get("SELECT id FROM users WHERE role='teacher' ORDER BY id LIMIT 1");
  if (!owner) fail(503, 'The teacher workspace is unavailable.');
  if (path === '/api/admin/demo-student' && ['GET', 'POST'].includes(req.method)) {
    const email = 'demo.student@walker.test';
    const existing = await get('SELECT u.email FROM demo_students d JOIN users u ON u.id=d.student WHERE d.teacher=?', owner.id);
    if (req.method === 'GET') return send(res, { email: existing?.email || email, exists: Boolean(existing) });
    if (existing) return send(res, { email: existing.email, exists: true });
    const { password } = await body(req);
    if (!validPassword(password)) fail(400, 'Choose a password with 12–200 characters.');
    const result = await db.batch([
      { sql: "INSERT OR IGNORE INTO users(name,email,password,teacher,role) VALUES (?,?,?,?,'student')",
        args: ['Demo Student', email, await passwordHash(password), owner.id] },
      { sql: 'INSERT INTO demo_students (teacher,student) SELECT ?,id FROM users WHERE email=? AND changes()=1',
        args: [owner.id, email] }
    ], 'write');
    if (!result[1].rowsAffected) {
      const created = await get('SELECT student FROM demo_students WHERE teacher=?', owner.id);
      if (!created) fail(409, 'The demo email is already in use.');
      return send(res, { email, exists: true });
    }
    return send(res, { email, exists: true }, 201);
  }
  if (path === '/api/admin/catalog') {
    if (req.method === 'GET') return send(res, { items: await catalog.adminItems(), plan: await catalog.plan(),
      orders: await catalog.adminOrders(), packs: await mockPacks.adminList(), reviews: await all(`SELECT s.assignment,s.student,u.name AS studentName,
        a.title,a.kind,s.response,(s.audio IS NOT NULL) AS hasAudio,s.band,s.criteria,s.feedback
        FROM submissions s JOIN assignments a ON a.id=s.assignment JOIN users u ON u.id=s.student
        WHERE a.teacher IS NULL AND a.kind IN ('Writing','Speaking') ORDER BY s.submitted DESC LIMIT 100`) });
    if (req.method === 'POST') {
      const form = await body(req);
      return send(res, await catalog.publish(owner.id, form.sourceId, form), 201);
    }
  }
  const review = /^\/api\/admin\/catalog\/(\d+)\/reviews\/(\d+)(\/audio)?$/.exec(path);
  if (review) {
    const assignment = await get('SELECT id,kind FROM assignments WHERE id=? AND teacher IS NULL', Number(review[1]));
    if (!assignment) fail(404, 'Catalog test not found.');
    const student = Number(review[2]);
    const submission = await get('SELECT audio,audio_type FROM submissions WHERE assignment=? AND student=?', assignment.id, student);
    if (!submission) fail(404, 'Submission not found.');
    if (review[3] && req.method === 'GET' && submission.audio) {
      return res.writeHead(200, { 'Content-Type': submission.audio_type }).end(Buffer.from(submission.audio));
    }
    if (!review[3] && req.method === 'POST') return send(res, await saveReview(assignment, student, await body(req)));
  }
  const unpublish = /^\/api\/admin\/catalog\/(\d+)\/unpublish$/.exec(path);
  if (unpublish && req.method === 'POST') return send(res, await catalog.unpublish(Number(unpublish[1])) || {});
  if (path === '/api/admin/mock-packs' && req.method === 'POST') {
    return send(res, await mockPacks.create(await body(req)), 201);
  }
  if (path === '/api/admin/pro-plan' && req.method === 'POST') return send(res, await catalog.configurePlan(await body(req)) || {});
  const orderDecision = /^\/api\/admin\/orders\/(\d+)$/.exec(path);
  if (orderDecision && req.method === 'POST') {
    return send(res, await catalog.decideOrder(Number(orderDecision[1]), await body(req)) || {});
  }
  if (path === '/api/admin/assignments') {
    if (req.method === 'GET') {
      const assignments = await all('SELECT ' + assignmentColumns +
        ', (SELECT COUNT(*) FROM submissions WHERE assignment=assignments.id) AS submissionCount' +
        ', EXISTS (SELECT 1 FROM reading_attempts WHERE assignment=assignments.id) AS hasAttempt' +
        ' FROM assignments WHERE teacher=? ORDER BY id DESC', owner.id);
      return send(res, assignments.map(assignment => {
        const cd = assignment.kind === 'Reading' ? readCdPrompt(assignment.prompt) : null;
        const { hasAttempt, ...row } = assignment;
        return { ...row, gradingLocked: Boolean(hasAttempt || row.submissionCount), prompt: cd ? '' : row.prompt,
          cd, keys: JSON.parse(row.keys) };
      }));
    }
    if (req.method === 'POST') return send(res, { id: await saveAssignment(await body(req), owner, null, key) }, 201);
  }
  const change = /^\/api\/admin\/assignments\/(\d+)\/(edit|delete)$/.exec(path);
  if (change && req.method === 'POST') {
    const id = Number(change[1]);
    if (change[2] === 'edit') {
      const existing = await get('SELECT * FROM assignments WHERE id=? AND teacher=?', id, owner.id);
      if (!existing) fail(404, 'Assignment not found.');
      return send(res, { id: await saveAssignment(await body(req), owner, existing, key) });
    }
    const results = await db.batch([
      { sql: 'DELETE FROM submissions WHERE assignment IN (SELECT id FROM assignments WHERE id=? AND teacher=?)', args: [id, owner.id] },
      { sql: 'DELETE FROM reading_mock_attempts WHERE assignment IN (SELECT id FROM assignments WHERE id=? AND teacher=?)', args: [id, owner.id] },
      { sql: 'DELETE FROM reading_attempts WHERE assignment IN (SELECT id FROM assignments WHERE id=? AND teacher=?)', args: [id, owner.id] },
      { sql: 'DELETE FROM assignments WHERE id=? AND teacher=?', args: [id, owner.id] }
    ], 'write');
    if (!results.at(-1).rowsAffected) fail(404, 'Assignment not found.');
    return send(res, {});
  }
  fail(404, 'Page not found.');
}

export async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname === '/api/walker' && url.searchParams.has('route')
      ? '/api/' + url.searchParams.get('route')
      : url.pathname;
    const post = req.method === 'POST';
    if (post && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) fail(415, 'Send a JSON request.');
    const pageRoute = /^\/(?:admin|login|dashboard|pricing|settings|mock-tests(?:\/\d+)?|library(?:\/\d+)?|billing|assignments(?:\/(?:listening|reading|writing|speaking|\d+))?|students(?:\/\d+)?|results(?:\/\d+\/\d+)?)\/?$/.test(path);
    const asset = publicFiles[pageRoute ? '/' : path];
    if (req.method === 'GET' && Array.isArray(asset)) {
      const [name, contentType] = asset;
      res.writeHead(200, { 'Content-Type': contentType }).end(readFileSync(new URL('./public/' + name, import.meta.url)));
      return;
    }
    if (path !== '/api' && !path.startsWith('/api/')) {
      if (req.method === 'GET') {
        return res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
          .end(readFileSync(new URL('./public/404.html', import.meta.url)));
      }
      fail(404, 'Page not found.');
    }
    if (path === '/api/cron/finalize-mocks' && req.method === 'GET') {
      const secret = process.env.CRON_SECRET;
      const authorization = req.headers.authorization;
      if (!secret || typeof authorization !== 'string' ||
          !timingSafeEqual(Buffer.from(oauthDigest(authorization)), Buffer.from(oauthDigest('Bearer ' + secret)))) {
        fail(401, 'Unauthorized.');
      }
      await databaseReady();
      const result = await reconcileExpiredMocks();
      return send(res, result, result.failed ? 500 : 200);
    }
    await databaseReady();
    if (path === '/api/pricing' && req.method === 'GET') return send(res, { pro: publicPlan(await catalog.plan()) });
    if (path.startsWith('/api/admin/')) return await handleAdmin(req, res, path);
    const token = cookie(req);
    const oauthRoute = /^\/api\/oauth\/(google|telegram)\/(start|callback)$/.exec(path);
    if (oauthRoute) return await handleOAuth(req, res, url, oauthRoute[1], oauthRoute[2], token);
    if (path === '/api/session' && !post) {
      const user = token && await get('SELECT u.id,u.name,u.email,u.teacher,u.role FROM sessions s JOIN users u ON u.id=s.user WHERE s.token=? AND s.expires>?', token, Date.now());
      const ticket = oauthCookie(req, 'walker_link');
      const pending = ticket && await get('SELECT provider FROM oauth_links_pending WHERE key=? AND expires>?', oauthDigest(ticket), Date.now());
      return send(res, { user: user ? publicUser(user) : null, demo, maxUpload: fileLimit,
        providers: ['google', 'telegram'].filter(name => providerConfig(name)), oauthLink: pending?.provider || null });
    }
    if (path === '/api/login' && post) {
      const { email, password, connectProvider } = await body(req);
      const address = emailAddress(email);
      if (!validEmail(address)) fail(401, 'Incorrect email or password.');
      if (typeof password !== 'string' || password.length > 200) fail(400, 'Invalid password format.');
      const rateKey = await checkLoginRate(req, address);
      const user = await get('SELECT * FROM users WHERE email=?', address);
      if (!await passwordMatches(user?.password, password)) fail(401, 'Incorrect email or password.');
      await run('DELETE FROM admin_attempts WHERE key=?', rateKey);
      if (connectProvider) {
        const ticket = oauthCookie(req, 'walker_link');
        if (!ticket) fail(400, 'This connection has expired. Start again with your sign-in provider.');
        const pending = await get('DELETE FROM oauth_links_pending WHERE key=? AND expires>? RETURNING provider,subject', oauthDigest(ticket), Date.now());
        setCookie(res, 'walker_link', '', 0);
        if (!pending) fail(400, 'This connection has expired. Start again with your sign-in provider.');
        const result = await run('INSERT OR IGNORE INTO oauth_identities VALUES (?,?,?)', pending.provider, pending.subject, user.id);
        if (!result.rowsAffected) fail(409, 'This provider or Walker account is already linked. Sign in with your email or try your linked provider.');
      }
      await createSession(res, user, token);
      return send(res, publicUser(user));
    }
    if (path === '/api/signup' && post) return await handleSignup(req, res);
    if (path === '/api/verify-email' && post) return await handleEmailVerification(req, res, token);
    if (path === '/api/register' && post) {
      const { email, code, password } = await body(req);
      const address = emailAddress(email);
      if (!validEmail(address) || typeof code !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(code.trim()) || !validPassword(password)) {
        fail(400, 'Enter your email, invite code, and a password of 12–200 characters.');
      }
      const hash = invitationHash(code.trim());
      const results = await db.batch([
        { sql: `INSERT OR IGNORE INTO users(name,email,password,teacher,role)
                SELECT name,email,?,teacher,'student' FROM invitations
                WHERE email=? AND code_hash=? AND expires>?
                  AND teacher IN (SELECT id FROM users WHERE role='teacher')`,
          args: [await passwordHash(password), address, hash, Date.now()] },
        { sql: 'DELETE FROM invitations WHERE email=? AND code_hash=? AND changes() > 0', args: [address, hash] }
      ], 'write');
      if (!results[0].rowsAffected) fail(400, 'The invite code is invalid or has expired.');
      return send(res, {}, 201);
    }
    if (path === '/api/logout' && post) {
      if (token) await run('DELETE FROM sessions WHERE token=?', token);
      setCookie(res, 'walker', '', 0);
      setCookie(res, 'walker_link', '', 0);
      return send(res, {});
    }
    const user = token && await get('SELECT u.id,u.name,u.email,u.teacher,u.role FROM sessions s JOIN users u ON u.id=s.user WHERE s.token=? AND s.expires>?', token, Date.now());
    if (!user) fail(401, 'Sign in to continue.');
    if (path === '/api/join-class' && post) return await joinClass(req, res, user);
    const isTeacher = user.role === 'teacher';
    if (path === '/api/dashboard' && !post) {
      if (!isTeacher) await reconcileExpiredMocks({ student: user.id });
      const owner = isTeacher ? user.id : user.teacher;
      const library = isTeacher ? [] : (await catalog.list(user.id)).map(({ visibility, access, ...row }) =>
        ({ ...row, access: visibility, available: Boolean(access) }));
      const pro = isTeacher ? null : await catalog.proAccess(user.id);
      const packs = isTeacher ? [] : await mockPacks.list(user.id, pro.active);
      const packSlots = new Set(packs.flatMap(pack => pack.stages.filter(stage => stage.deadline !== null || stage.submitted)
        .map(stage => stage.assignmentId)));
      const published = isTeacher ? [] : await catalog.assignmentIds(user.id);
      const catalogIds = new Set(published);
      const classroom = owner === null ? [] : await all('SELECT ' + assignmentColumns + ' FROM assignments WHERE teacher=? ORDER BY id DESC', owner);
      const accessible = [...new Set([...published, ...packSlots])];
      const catalogAssignments = accessible.length ? await all('SELECT ' + assignmentColumns + ' FROM assignments WHERE id IN (' +
        accessible.map(() => '?').join(',') + ') ORDER BY id DESC', ...accessible) : [];
      const assignments = [...classroom, ...catalogAssignments]
        .map(({ keys, ...row }) => {
          const cd = row.kind === 'Reading' ? readCdPrompt(row.prompt) : null;
          const keyList = JSON.parse(keys);
          return { ...row, catalog: catalogIds.has(row.id) || packSlots.has(row.id), fullMock: packSlots.has(row.id), prompt: cd ? '' : row.prompt, cd, questions: keyList.length, keys: keyList };
        });
      const students = isTeacher ? await all('SELECT id,name,email FROM users WHERE teacher=? ORDER BY name', user.id) : [];
      const submissions = isTeacher
        ? await all('SELECT ' + submissionColumns + ' FROM submissions WHERE assignment IN (SELECT id FROM assignments WHERE teacher=?) ORDER BY submitted DESC', user.id)
        : await all('SELECT ' + submissionColumns + ' FROM submissions WHERE student=? ORDER BY submitted DESC', user.id);
      const byAssignment = new Map(assignments.map(assignment => [assignment.id, assignment]));
      const results = submissions.map(submission => answerReview(submission, byAssignment.get(submission.assignment)));
      const readingAttempts = (isTeacher ? [] : await all(`SELECT attempt.assignment, attempt.deadline, attempt.remaining,
          EXISTS (SELECT 1 FROM reading_mock_attempts mock
                  WHERE mock.assignment=attempt.assignment AND mock.student=attempt.student) AS mock
        FROM reading_attempts attempt JOIN assignments a ON a.id=attempt.assignment
        WHERE attempt.student=?
          AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.student=attempt.student AND s.assignment=attempt.assignment)
        ORDER BY attempt.deadline DESC, attempt.assignment DESC`, user.id))
        .filter(attempt => byAssignment.has(attempt.assignment))
        .map(attempt => ({ assignment: attempt.assignment, ...readingAttemptState(attempt) }));
      const started = readingAttempts.find(attempt => attempt.paused || attempt.remaining > 0);
      const plan = isTeacher ? null : await catalog.plan();
      const billing = isTeacher ? null : {
        pro: publicPlan(plan),
        proUntil: pro.expiresAt ?? null,
        orders: await catalog.studentOrders(user.id),
        paymentInstructions: await catalog.paymentInstructions()
      };
      return send(res, { library, billing, packs, assignments: isTeacher ? assignments : assignments.map(({ keys, ...assignment }) => assignment),
        students, submissions: results, startedAssignment: started?.assignment ?? null, readingAttempts });
    }
    if (path === '/api/invitations' && post) {
      requireTeacher(user);
      const { name, email } = await body(req);
      const address = emailAddress(email);
      if (typeof name !== 'string' || !name.trim() || name.length > 100 || !validEmail(address)) fail(400, 'Check the name and email address.');
      const account = await get('SELECT role,teacher FROM users WHERE email=?', address);
      if (account && (account.role !== 'student' || account.teacher !== null)) {
        fail(409, 'This email belongs to a teacher or a student already enrolled in a class.');
      }
      const existing = await get('SELECT teacher,expires FROM invitations WHERE email=?', address);
      if (existing && existing.teacher !== user.id && existing.expires > Date.now()) fail(409, 'An invitation already exists for this email.');
      const code = randomBytes(18).toString('base64url');
      const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
      const result = await run(`
        INSERT INTO invitations(email,name,teacher,code_hash,expires)
        SELECT ?,?,?,?,? WHERE NOT EXISTS (
          SELECT 1 FROM users WHERE email=? AND (role!='student' OR teacher IS NOT NULL)
        )
        ON CONFLICT(email) DO UPDATE SET name=excluded.name,teacher=excluded.teacher,code_hash=excluded.code_hash,expires=excluded.expires
        WHERE invitations.teacher=excluded.teacher OR invitations.expires<=?
      `, address, name.trim(), user.id, invitationHash(code), expires, address, Date.now());
      if (!result.rowsAffected) fail(409, 'This email is already enrolled or has an active invitation.');
      return send(res, { email: address, code }, 201);
    }
    if (!isTeacher && path === '/api/orders' && post) {
      return send(res, await catalog.createOrder(user.id, await body(req)), 201);
    }
    const payment = /^\/api\/orders\/(\d+)\/payment$/.exec(path);
    if (!isTeacher && payment && post) {
      return send(res, await catalog.submitPayment(user.id, Number(payment[1]), await body(req)) || {});
    }
    const packAction = /^\/api\/full-mocks\/(\d+)\/(start|stage)$/.exec(path);
    if (packAction && post && !isTeacher) {
      const id = Number(packAction[1]);
      if (packAction[2] === 'start') {
        return send(res, await mockPacks.start(user.id, id, (await catalog.proAccess(user.id)).active));
      }
      const { assignmentId } = await body(req);
      const packs = await mockPacks.list(user.id, (await catalog.proAccess(user.id)).active);
      const pack = packs.find(item => item.id === id);
      if (!pack?.started || !pack.stages.some(stage => stage.assignmentId === assignmentId)) fail(404, 'Mock section not found.');
      const stage = await mockPacks.beginStage(user.id, assignmentId);
      if (stage.kind === 'Reading') {
        await readingTimer(user, await scopedAssignment(user, assignmentId), { action: 'start', mode: 'mock' });
      }
      return send(res, stage);
    }
    const mockStage = /^\/api\/assignments\/(\d+)\/mock-stage$/.exec(path);
    if (mockStage && post && !isTeacher) {
      const assignment = await scopedAssignment(user, Number(mockStage[1]));
      const stage = await mockPacks.stageState(user.id, assignment.id);
      if (!stage?.deadline || stage.kind === 'Reading') fail(404, 'Mock section not found.');
      const form = await body(req);
      if (form.action === 'save') {
        if (stage.deadline <= Date.now() || stage.submitted) fail(409, 'This section has ended.');
        let draft;
        if (assignment.kind === 'Listening') {
          validateAnswers(form.answers, JSON.parse(assignment.keys).length);
          draft = { answers: form.answers };
        } else if (assignment.kind === 'Writing') {
          if (typeof form.response !== 'string' || form.response.length > 40000) fail(400, 'Check your response length.');
          draft = { response: form.response };
        } else fail(400, 'Speaking recordings are uploaded when submitted.');
        const saved = await run(`INSERT INTO mock_stage_drafts(assignment,student,response)
          SELECT assignment,student,? FROM mock_pack_stage_timers
          WHERE assignment=? AND student=? AND deadline>${databaseNow}
            AND NOT EXISTS (SELECT 1 FROM submissions WHERE assignment=? AND student=?)
          ON CONFLICT(assignment,student) DO UPDATE SET response=excluded.response`,
          JSON.stringify(draft), assignment.id, user.id, assignment.id, user.id);
        if (!saved.rowsAffected) fail(409, 'This section has ended.');
        return send(res, {});
      }
      if (form.action !== 'status') fail(400, 'Unknown mock stage action.');
      const draft = await get('SELECT response FROM mock_stage_drafts WHERE assignment=? AND student=?', assignment.id, user.id);
      return send(res, { ...stage, remaining: Math.max(0, stage.deadline - Date.now()), draft: draft ? JSON.parse(draft.response) : {} });
    }
    if (path === '/api/assignments' && post) fail(403, 'Manage assignments in the admin panel.');
    const attachment = /^\/api\/assignments\/(\d+)\/(pdf|audio)$/.exec(path);
    if (attachment && !post) {
      const column = attachment[2];
      const row = await scopedAssignment(user, Number(attachment[1]), column + ',audio_type');
      if (!row[column]) fail(404, 'File not found.');
      if (column === 'audio' && typeof row.audio === 'string') return await streamListeningUpload(req, res, row.audio, row.audio_type);
      const bytes = Buffer.from(row[column]);
      if (column === 'audio') return sendExamAudio(req, res, bytes.length, row.audio_type,
        (start, end) => res.end(bytes.subarray(start, end + 1)));
      return res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(bytes);
    }
    const timer = /^\/api\/assignments\/(\d+)\/timer$/.exec(path);
    if (timer && post) {
      const form = await body(req);
      return send(res, await readingTimer(user, await scopedAssignment(user, Number(timer[1])), form));
    }
    const practice = /^\/api\/assignments\/(\d+)\/practice-score$/.exec(path);
    if (practice && post) {
      const form = await body(req);
      return send(res, await scorePractice(user, await scopedAssignment(user, Number(practice[1])), form));
    }
    const submit = /^\/api\/assignments\/(\d+)\/submit$/.exec(path);
    if (submit && post) {
      if (isTeacher) fail(403, 'Only students can submit assignments.');
      const assignment = await scopedAssignment(user, Number(submit[1]));
      const form = await body(req);
      const keys = JSON.parse(assignment.keys);
      const stage = await mockPacks.stageState(user.id, assignment.id);
      const cd = readCdPrompt(assignment.prompt);
      const attempt = objectiveExam(assignment) ? await getReadingAttempt(assignment.id, user.id) : null;
      const deadline = stage?.deadline ?? (attempt?.mock ? attempt.deadline : null);
      const expiredMockScore = async () => {
        if (deadline === null || deadline > Date.now()) return null;
        await reconcileExpiredMocks({ student: user.id, assignment: assignment.id, limit: 1 });
        return await get('SELECT raw,band FROM submissions WHERE assignment=? AND student=?', assignment.id, user.id);
      };

      if (stage && !stage.deadline) fail(409, 'Start this mock section first.');
      if (!stage && objectiveExam(assignment) && !attempt) fail(409, 'Start Mock mode before submitting a scored attempt.');
      if (deadline !== null && deadline <= Date.now()) {
        const score = await expiredMockScore();
        if (!score) fail(409, 'The mock section ended and its result is being finalized.');
        return send(res, score);
      }
      let raw = null;
      let band = null;
      let audio = null;
      let response = '';
      if (keys.length) {
        let answers = form.answers;
        if (cd) {
          if (!attempt || attempt.deadline === null) fail(409, 'Resume the test before submitting.');
          if (attempt.deadline <= Date.now() && deadline === null) answers = JSON.parse(attempt.answers);
        }
        ({ raw, band } = gradeResponse(assignment, answers, keys));
        response = JSON.stringify(answers);
      } else if (assignment.kind === 'Speaking') {
        audio = file(form.audio, 'audio');
        if (!audio) fail(400, 'Upload your audio response.');
      } else {
        response = String(form.response || '').trim();
        if (!response || response.length > 40000) fail(400, 'Enter your writing response.');
      }
      const result = await insertSubmission(assignment, user.id, {
        response, audio, audioType: audio ? form.audio.type : null, raw, band
      }, deadline);
      if (!result.rowsAffected) {
        const score = await expiredMockScore();
        if (score) return send(res, score);
        fail(409, 'You already submitted this assignment, or it changed. Refresh and try again.');
      }
      return send(res, { raw, band }, 201);
    }
    const submission = /^\/api\/submissions\/(\d+)\/(\d+)\/(audio|review)$/.exec(path);
    if (submission) {
      const [, assignmentId, studentId, action] = submission;
      const assignment = await scopedAssignment(user, Number(assignmentId));
      if (!isTeacher && user.id !== Number(studentId)) fail(403, 'You do not have access to this submission.');
      const row = await get('SELECT * FROM submissions WHERE assignment=? AND student=?', assignment.id, Number(studentId));
      if (!row) fail(404, 'Submission not found.');
      if (action === 'audio' && !post && row.audio) return res.writeHead(200, { 'Content-Type': row.audio_type }).end(Buffer.from(row.audio));
      if (action === 'review' && post) {
        requireTeacher(user);
        return send(res, await saveReview(assignment, Number(studentId), await body(req)));
      }
    }
    fail(404, 'Page not found.');
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) send(res, { error: error.status ? error.message : 'An unexpected server error occurred.' }, error.status || 500);
  }
}

if (!vercel && process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  http.createServer(handler).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Walker IELTS is ready.'));
}
