import { openCatalogAdmin } from './catalog-admin.js';
import { inlineReadingGroup, passageParagraphs, withoutAnswerMarkers, readingRowOptions } from './reading-layout.js';
import { bindReadingPractice } from './reading-practice.js';
import { listeningSections, openListeningExam } from './listening-exam.js';

const app = document.querySelector('#app');
const modal = document.querySelector('#modal');
const kinds = ['Listening', 'Reading', 'Writing', 'Speaking'];
const criteria = ['Task achievement / response', 'Coherence and cohesion', 'Lexical resource', 'Grammatical range and accuracy'];
const paths = {
  home: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  tasks: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 9h6m-6 4h6m-6 4h4"/>',
  students: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m2-14a3 3 0 0 1 0 6m1 2a4 4 0 0 1 3 4v2"/>',
  results: '<path d="M4 4v16h16M8 16v-3m5 3V9m5 7V6"/>',
  listening: '<path d="M3 14v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="12" width="5" height="8" rx="2"/><rect x="16" y="12" width="5" height="8" rx="2"/>',
  reading: '<path d="M12 6a9 9 0 0 0-9-2v15a9 9 0 0 1 9 2 9 9 0 0 1 9-2V4a9 9 0 0 0-9 2Zm0 0v15"/>',
  writing: '<path d="m3 21 4-1 13-13-3-3L4 17l-1 4Zm11-14 3 3"/>',
  speaking: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6"/>',
  library: '<path d="M4 5h4v14H4zm4 0h4v14H8zm6 1 4-1 4 13-4 1z"/>',
  billing: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18m-14 5h4"/>',
  mocks: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6m3 4 2-2"/>',
  pricing: '<path d="M3 12V4h8l10 10-8 8L3 12Z"/><circle cx="8" cy="9" r="1"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 3v6m8 0v6m-6 0v6"/>',
  logout: '<path d="M10 4H4v16h6m4-4 4-4-4-4m-6 4h10"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6l3 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>'
};
const icon = (name, size = 19) => '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const brand = '<img class="brand" src="/walker-logo.png" width="568" height="255" alt="Walker IELTS">';
const labels = { home: 'Dashboard', tasks: 'Assignments', students: 'Students', results: 'Results', library: 'Library', mocks: 'Mock Tests', pricing: 'Pricing', billing: 'Billing', settings: 'Settings' };
let user;
let demo;
let detailTrigger;
let previousWorkspacePage;
let resultFilters = {};
let rosterPending = false;
let confirmDialogClose;
let closeReadingTools;
const pathsByPage = { home: '/dashboard', tasks: '/assignments', students: '/students', results: '/results', library: '/library', mocks: '/mock-tests', pricing: '/pricing', billing: '/billing', settings: '/settings' };
const skillPath = kind => pathsByPage.tasks + (kind ? '/' + kind.toLowerCase() : '');

function readRoute(path = location.pathname) {
  const normalized = path.replace(/\/$/, '') || '/';
  if (normalized === '/') return { page: 'landing' };
  if (normalized === '/admin') return { page: 'admin' };
  if (normalized === '/login') return { page: 'login' };
  for (const [page, url] of Object.entries(pathsByPage)) {
    if (url === normalized) return { page };
  }
  const skill = kinds.find(kind => skillPath(kind) === normalized);
  if (skill) return { page: 'tasks', skill };
  const mock = /^\/mock-tests\/(\d+)$/.exec(normalized);
  if (mock) return { page: 'mocks', assignment: Number(mock[1]) };
  const library = /^\/library\/(\d+)$/.exec(normalized);
  if (library) return { page: 'library', assignment: Number(library[1]) };
  const assignment = /^\/assignments\/(\d+)$/.exec(normalized);
  if (assignment) return { page: 'tasks', assignment: Number(assignment[1]) };
  const student = /^\/students\/(\d+)$/.exec(normalized);
  if (student) return { page: 'students', student: Number(student[1]) };
  const result = /^\/results\/(\d+)\/(\d+)$/.exec(normalized);
  if (result) return { page: 'results', result: [Number(result[1]), Number(result[2])] };
  return { page: 'not-found' };
}

function navigate(path, { replace = false, detail = false } = {}) {
  if (location.pathname + location.search !== path) {
    history[replace ? 'replaceState' : 'pushState']({ detail }, '', path);
  }
  showRoute();
}

function showRoute() {
  const route = readRoute();
  confirmDialogClose = undefined;
  if (modal.open) modal.close();
  stopLandingScroll?.();
  stopLandingScroll = undefined;
  stopStudentMenu?.();
  stopStudentMenu = undefined;
  if (route.page === 'admin') {
    loadAdmin();
    return;
  }
  if (route.page === 'landing') {
    landing();
    return;
  }
  if (route.page === 'pricing' && (!user || teacher())) {
    void showPublicPricing();
    return;
  }
  if (!user && route.page === 'not-found') {
    document.title = 'Page not found | Walker IELTS';
    app.innerHTML = '<main class="content"><section class="workspace-panel connection-error">' +
      '<h1>Page not found</h1><p>Check the address or return to the Walker IELTS homepage.</p>' +
      link('/', 'Back to home', 'accent') + '</section></main>';
    return;
  }
  if (!user) {
    if (route.page !== 'login') {
      const next = location.pathname;
      history.replaceState(null, '', '/login' + (next === pathsByPage.home ? '' : '?next=' + encodeURIComponent(next)));
    }
    login();
    return;
  }
  if (route.page === 'login') {
    const next = new URLSearchParams(location.search).get('next');
    const validNext = next?.startsWith('/') && !next.startsWith('//') && !['admin', 'landing', 'login', 'not-found'].includes(readRoute(next).page);
    navigate(validNext ? next : pathsByPage.home, { replace: true });
    return;
  }
  if (!dashboard) return;
  render(route);
}
let dashboard;
let stopLandingScroll;
let stopStudentMenu;
let maxUpload = 10 * 1024 * 1024;

async function api(path, values) {
  const options = values === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) };
  const response = await fetch('/api/' + path, options);
  if (response.status === 413) throw new Error('The files exceed the upload size limit.');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || 'Unable to connect to the server.');
  return data;
}

async function refresh() {
  dashboard = await api('dashboard');
  showRoute();
}

function showError(error, target = app) {
  const alert = target.querySelector('[role=alert]');
  if (alert) alert.textContent = error.message;
}

function bindForm(container, handler) {
  const form = container.querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    container.querySelector('[role=alert]').textContent = '';
    try {
      await handler(new FormData(form));
    } catch (error) {
      showError(error, container);
    } finally {
      button.disabled = false;
    }
  });
}

const errorLine = '<p class="error" role="alert"></p>';
const teacher = () => user.role === 'teacher';
const empty = text => '<p class="empty">' + esc(text) + '</p>';
const tile = (key, color = key) => '<div class="tile-icon ' + color + '">' + icon(key) + '</div>';
const action = (name, text, style = 'light', glyph = '') => '<button type="button" class="btn ' + style + '" data-action="' + name + '">' + (glyph ? icon(glyph, 16) : '') + text + '</button>';
const link = (path, text, style = 'light', glyph = '') =>
  '<a class="btn ' + style + '" href="' + path + '" data-route>' + (glyph ? icon(glyph, 16) : '') + text + '</a>';
const initials = name => esc(name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase());

function landing() {
  const entry = user ? pathsByPage.home : '/login';
  const primary = user ? 'Open dashboard' : 'Sign in';
  const skills = [
    ['Listening', 'Listen to your assignment recording, then submit your answers.', 'Check your score after you submit.'],
    ['Reading', 'Read the passage and answer the questions your teacher assigned.', 'Check how many answers you got right.'],
    ['Writing', 'Respond to your prompt and get feedback on the four IELTS writing criteria.', 'Review your teacher’s comments alongside your band score.'],
    ['Speaking', 'Record your response and upload it for your teacher to review.', 'Return to Results to see your score and feedback.']
  ];
  document.title = 'Walker IELTS | Practice and progress';
  app.innerHTML = '<div class="landing"><picture class="landing-desk"><source media="(max-width:680px)" srcset="/landing-desk-mobile.webp"><img src="/landing-desk.webp" width="1448" height="1086" alt="" fetchpriority="high"></picture><header class="landing-header"><div class="landing-width landing-bar">' +
    '<a href="/" class="landing-brand" aria-label="Walker IELTS home">' + brand + '</a>' +
    '<nav aria-label="Main navigation"><a href="/pricing" data-route class="landing-price-link">Pricing</a><a href="#skills" class="landing-nav-link">Explore skills</a>' +
    link(entry, user ? 'Dashboard' : 'Sign in', 'accent', 'arrow') + '</nav></div></header>' +
    '<main><section class="landing-hero"><div class="landing-width landing-hero-grid"><div class="landing-intro">' +
    '<h1>Build your IELTS skills.<br><em><span class="hero-underline">With</span> your <mark class="hero-marker">teacher</mark>.</em></h1>' +
    '<p>Complete assignments, get teacher feedback, and track your progress.</p>' +
    '<div class="landing-actions">' + link(entry, primary, 'accent', 'arrow') +
    '<a class="landing-secondary" href="#skills">Explore skills ' + icon('next', 15) + '</a></div></div>' +
    '<div class="landing-preview">' +
    '<div class="landing-preview-card"><img class="landing-paper" src="/assignment-paper.webp" width="800" height="600" alt=""><div class="landing-preview-header">' +
    tile('tasks', 'blue-soft') + '<div><h2>Assignments</h2><p>Example workspace</p></div></div>' +
    '<div class="landing-preview-rows">' +
    [['listening', 'Campus tour', 'Listening', 'To do'], ['reading', 'Urban transport', 'Reading', '7.0 band'], ['writing', 'Education and technology', 'Writing', 'In review']].map(([key, title, kind, status]) =>
      '<div class="landing-preview-row">' + tile(key) + '<div class="grow"><strong>' + title + '</strong><small>' + kind + '</small></div>' +
      '<span class="pill' + (status === 'In review' ? ' pending' : status === '7.0 band' ? ' scored' : '') + '">' + status + '</span></div>').join('') +
    '</div></div></div>' +
    '</div></section><section class="landing-width landing-skills" id="skills"><h2>Practice all four skills</h2>' +
    '<div class="landing-notebook">' + skills.map(([kind, description, outcome]) =>
      '<article class="landing-note"><img class="landing-paper" src="/notebook-paper.webp" width="1200" height="300" alt="" loading="lazy">' +
      tile(kind.toLowerCase()) + '<div><h3>' + kind + '</h3><p>' + description + ' ' + outcome + '</p></div></article>').join('') +
    '</div></section></main><footer class="landing-footer"><div class="landing-width landing-bar">' +
    '<a href="/" class="landing-brand" aria-label="Walker IELTS home">' + brand + '</a>' +
    link(entry, user ? 'Dashboard' : 'Sign in', 'accent', 'arrow') + '</div></footer></div>';
  stopLandingScroll = animateLanding(app.querySelector('.landing'));
}

function animateLanding(landingPage) {
  const header = landingPage.querySelector('.landing-header');
  const notebook = landingPage.querySelector('.landing-notebook');
  const notes = [...notebook.children];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const edge = 10;
  let frame = 0;

  function updateScroll() {
    frame = 0;
    const scroll = window.scrollY;
    header.classList.toggle('landing-header-floating', scroll > 8);
    if (motion.matches || location.hash === '#skills') {
      notebook.classList.remove('notebook-stacked');
      return;
    }
    notebook.classList.add('notebook-stacked');
    const offsets = notes.map(note => note.offsetTop);
    const top = notebook.getBoundingClientRect().top + scroll;
    const end = document.documentElement.scrollHeight - innerHeight;
    const stages = notes.length - 1;
    const firstNoteCenter = top + offsets[0] + notes[0].offsetHeight / 2;
    const start = Math.max(0, firstNoteCenter - innerHeight / 2);
    const step = Math.max(1, Math.min(210, innerHeight * .25, (end - start) / stages));

    let position = offsets[0];
    for (let index = 0; index < notes.length; index++) {
      const progress = index === 0 ? 1 : Math.min(1, Math.max(0, (scroll - start) / step - (index - 1)));
      if (index > 0) {
        const distance = offsets[index] - offsets[index - 1];
        const eased = progress * progress * (3 - 2 * progress);
        position += edge + (distance - edge) * eased;
      }
      notes[index].style.setProperty('--note-offset', (position - offsets[index]) + 'px');
      notes[index].style.setProperty('--note-open', progress);
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(updateScroll);
  }

  updateScroll();
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  motion.addEventListener('change', schedule);
  window.addEventListener('hashchange', schedule);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    motion.removeEventListener('change', schedule);
    window.removeEventListener('hashchange', schedule);
  };
}

const providerNames = { google: 'Google', telegram: 'Telegram' };
const providerIcons = {
  google: '<svg aria-hidden="true" viewBox="0 0 48 48" width="21" height="21">' +
    '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
    '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.19 5.48-4.73 7.18l7.73 6C44.45 38.04 46.98 31.91 46.98 24.55z"/>' +
    '<path fill="#FBBC05" d="M10.54 28.59a14.41 14.41 0 0 1 0-9.18l-7.98-6.19a24 24 0 0 0 0 21.56l7.98-6.19z"/>' +
    '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.94-5.8l-7.73-6c-2.15 1.45-4.94 2.3-8.21 2.3-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  telegram: '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22">' +
    '<circle cx="12" cy="12" r="12" fill="#229ED9"/>' +
    '<path fill="#fff" d="M5.31 11.75c3.5-1.52 5.84-2.52 7.01-3 3.34-1.39 4.03-1.63 4.49-1.64.1 0 .33.02.48.15.13.11.16.25.17.36.02.1.04.32.02.49-.18 1.9-.95 6.52-1.34 8.65-.17.9-.5 1.2-.82 1.24-.7.06-1.23-.46-1.91-.9-1.07-.7-1.67-1.14-2.71-1.82-1.2-.79-.42-1.22.26-1.92.18-.18 3.28-3 3.34-3.25.01-.03.01-.16-.06-.22s-.18-.04-.26-.02c-.11.02-1.81 1.15-5.11 3.38-.48.33-.92.49-1.31.48-.43-.01-1.27-.24-1.89-.44-.76-.25-1.37-.38-1.32-.8.03-.22.33-.45.96-.69z"/></svg>'
};
let providers = [];
let oauthLink;

function providerOptions() {
  const next = new URLSearchParams(location.search).get('next') || '/dashboard';
  return '<div class="login-providers" role="group" aria-label="Other sign-in methods">' + Object.entries(providerNames).map(([provider, name]) => {
    const label = providers.includes(provider) ? 'Continue with ' + name : name + ' sign-in unavailable';
    const attributes = ' class="login-provider ' + provider + '" aria-label="' + label + '" title="' + label + '"';
    if (!providers.includes(provider)) return '<button' + attributes + ' type="button" disabled>' + providerIcons[provider] + '</button>';
    return '<a' + attributes + ' href="/api/oauth/' + provider + '/start?next=' + encodeURIComponent(next) + '">' + providerIcons[provider] + '</a>';
  }).join('') + '</div>' +
    (providers.length < 2 ? '<p class="help login-provider-status">If Google or Telegram is unavailable, sign in with your email and password.</p>' : '');
}

function login(email = '', message = '') {
  document.title = 'Sign in | Walker IELTS';
  const status = new URLSearchParams(location.search).get('oauth');
  const connecting = status === 'link' && Object.hasOwn(providerNames, oauthLink);
  const formTitle = connecting ? 'Link your ' + providerNames[oauthLink] + ' account' : 'Sign in';
  const statusMessage = status === 'failed' ? 'Provider sign-in could not be completed. Try again or sign in with your email.'
    : status === 'link' && !connecting ? 'This connection has expired. Start again with your sign-in provider.' : '';
  app.innerHTML = '<main class="login"><header class="login-header"><a href="/" data-route>' + brand + '</a>' +
    '<a href="/" data-route class="login-home">' + icon('arrow', 16) + ' Back to home</a></header>' +
    '<section class="login-main"><div class="login-box"><h1>' + formTitle + '</h1>' +
    (statusMessage ? '<p class="error" role="status">' + statusMessage + '</p>' : '') +
    (connecting ? '<p class="help">Sign in with your Walker IELTS email and password once to link your account.</p>' : '') + '<form>' +
    (message ? '<p class="help notice" role="status">' + esc(message) + '</p>' : '') +
    '<label>Email<input required type="email" name="email" autocomplete="username" value="' + esc(email) + '"></label>' +
    '<label>Password<input required type="password" name="password" autocomplete="current-password"></label>' +
    errorLine + '<button type="submit" class="btn accent">' + (connecting ? 'Link account and sign in' : 'Sign in') + '</button></form>' +
    (connecting ? '' : providerOptions()) +
    (connecting ? '' : '<button class="login-invite" type="button" data-action="signup">Create a student account</button>') +
    '<button class="login-invite" type="button" data-action="register">Use a class invitation</button>' +
    (demo ? '<div class="demo-buttons">' + action('demo-teacher', 'Teacher demo') + action('demo-student', 'Student demo') + '</div>' : '') +
    '</div></section></main>';
  bindForm(app, values => signIn({ ...Object.fromEntries(values), connectProvider: connecting }));
  app.querySelectorAll('[data-action^=demo-]').forEach(button => button.onclick = async () => {
    button.disabled = true;
    try {
      const email = button.dataset.action === 'demo-teacher' ? 'teacher@walker.test' : 'student@walker.test';
      await signIn({ email, password: 'WalkerDemo2026' });
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  });
}

function signup() {
  const previousEmail = modal.open ? modal.querySelector('[name=email]') : app.querySelector('[name=email]');
  const email = previousEmail?.value || '';
  openModal('Create a student account', '<form><label>Full name<input name="name" required maxlength="100" autocomplete="name"></label>' +
    '<label>Email<input name="email" required type="email" autocomplete="email"></label>' +
    '<label>Password<input name="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></label>' +
    '<p class="help">Use at least 12 characters. We’ll email you a verification code.</p>' +
    submitButton('Send verification code') + action('verify-email', 'I already have a verification code') + '</form>');
  modal.classList.add('invite-dialog');
  modal.querySelector('[name=email]').value = email;
  modal.querySelector('[name=name]').focus();
  bindForm(modal, async values => {
    const { email, demoCode } = await api('signup', Object.fromEntries(values));
    verifyEmail(email, demoCode);
  });
}

function verifyEmail(email, demoCode) {
  openModal('Verify your email', '<form>' +
    '<p class="help">Enter the six-digit code in the browser where you signed up. The code expires after 15 minutes.</p>' +
    (demoCode ? '<p class="notice" role="status">Demo verification code: ' + esc(demoCode) + '</p>' : '') +
    '<label>Email<input name="email" type="email" required autocomplete="email" value="' + esc(email) + '"></label>' +
    '<label>Verification code<input name="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"></label>' +
    submitButton('Verify and sign in') + action('signup', 'Request a new code') + '</form>');
  modal.classList.add('invite-dialog');
  modal.querySelector(email ? '[name=code]' : '[name=email]').focus();
  bindForm(modal, async values => {
    user = await api('verify-email', Object.fromEntries(values));
    await refresh();
  });
}

function register() {
  openModal('Create a student account', '<form><label>Email<input name="email" required type="email" autocomplete="username"></label>' +
    '<label>Invite code<input name="code" required autocomplete="off" spellcheck="false"></label>' +
    '<label>New password<input name="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></label>' +
    submitButton('Create account') + '</form>');
  modal.classList.add('invite-dialog');
  const emailInput = app.querySelector('[name=email]');
  if (emailInput) modal.querySelector('[name=email]').value = emailInput.value;
  bindForm(modal, async values => {
    await api('register', Object.fromEntries(values));
    modal.close();
    login(values.get('email'), 'Account created. Sign in with your new password.');
  });
}

async function signIn(values) {
  user = await api('login', values);
  await refresh();
}

const stat = (name, value, key, color) =>
  '<div class="stat">' + tile(key, color) + '<div><small>' + name + '</small><strong>' + value + '</strong></div></div>';

function score(result, assignment) {
  if (result.band !== null) return (assignment.questions ? 'Estimated ' : '') + result.band.toFixed(1) + ' band';
  if (result.raw !== null) return result.raw + ' / ' + assignment.questions;
  return 'Pending review';
}

function assignmentRow(a) {
  const result = dashboard.submissions.find(item => item.assignment === a.id);
  const status = teacher() ? '' : result ? score(result, a) : 'Not submitted';
  const date = a.due ? ' · ' + a.due : '';
  return '<div class="row">' + tile(a.kind.toLowerCase()) + '<div class="grow"><strong>' + esc(a.title) + '</strong><small>' + a.kind + date +
    '</small></div>' + (status ? '<span class="pill ' + (!result || status === 'Pending review' ? 'pending' : '') + '">' + status + '</span>' : '') +
    link('/assignments/' + a.id, 'Open', 'light', 'next') + '</div>';
}

function resultRow(row) {
  const assignment = dashboard.assignments.find(a => a.id === row.assignment);
  const student = dashboard.students.find(s => s.id === row.student);
  if (!assignment) return '';
  const status = score(row, assignment);
  return '<div class="row">' + tile(assignment.kind.toLowerCase()) + '<div class="grow"><strong>' + esc(assignment.title) +
    '</strong><small>' + esc(student?.name || assignment.kind) + ' · ' + esc(row.submitted.slice(0, 10)) + '</small></div><span class="pill ' +
    (status === 'Pending review' ? 'pending' : '') + '">' + status + '</span>' +
    link('/results/' + row.assignment + '/' + row.student, assignment.cd ? 'Review answers' : 'Open', 'light', 'next') + '</div>';
}

const assignmentDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
});

function studentDashboard() {
  const independent = user.teacher == null;
  const submitted = new Set(dashboard.submissions.map(row => row.assignment));
  const open = dashboard.assignments.filter(assignment => !submitted.has(assignment.id));
  const started = open.find(assignment => assignment.id === dashboard.startedAssignment);
  const mode = dashboard.readingAttempts?.find(attempt => attempt.assignment === started?.id)?.mode;
  const resumePath = mode === 'mock' ? pathsByPage.mocks : started?.catalog ? pathsByPage.library : pathsByPage.tasks;
  const startPath = user.teacher == null ? pathsByPage.library : pathsByPage.tasks;
  const due = open.filter(assignment => !assignment.catalog && assignment.due).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 3);
  const recent = dashboard.submissions.slice(0, 3);
  return '<div class="student-overview"><header class="student-dashboard-title"><h1>Dashboard</h1></header>' +
    '<section class="student-continue"><div>' + (started ? '<p class="eyebrow">Continue ' + (mode === 'mock' ? 'mock' : 'practice') + '</p>' : '') +
    '<h2>' + (started ? esc(started.title) : 'Start practising') + '</h2>' +
    (started ? '' : '<p>Choose a task and start practising.</p>') +
    (started ? link(resumePath + '/' + started.id, 'Resume', 'accent', 'arrow') :
      link(startPath, user.teacher == null ? 'Browse library' : 'View assignments', 'accent', 'arrow')) + '</div></section>' +
    (independent ? '' : '<section class="workspace-panel student-due"><div class="workspace-panel-heading"><h2>Due next</h2>' +
    link('/assignments', 'View assignments', 'light', 'next') + '</div>' +
    (due.length ? due.map(assignmentRow).join('') : empty('No upcoming assignments with a due date.')) + '</section>') +
    '<nav class="student-skill-grid" aria-label="Skills">' + kinds.map(kind =>
      '<a href="' + (independent ? pathsByPage.library + '?skill=' + kind.toLowerCase() : skillPath(kind)) + '" data-route>' + tile(kind.toLowerCase(), 'blue-soft') +
      '<strong>' + kind + '</strong>' + icon('next', 16) + '</a>').join('') + '</nav>' +
    '<section class="workspace-panel student-recent"><div class="workspace-panel-heading"><h2>Recent results</h2>' +
    (recent.length ? link('/results', 'View all', 'light', 'next') : '') + '</div>' +
    (recent.length ? recent.map(resultRow).join('') : empty('No submissions yet.')) + '</section></div>';
}

function teacherDashboardHeading(glyph, title) {
  return '<h2>' + icon(glyph, 32) + title + '</h2>';
}

function home() {
  if (!teacher()) return studentDashboard();
  const pending = dashboard.submissions.filter(s => s.raw === null && s.band === null);
  const assignments = dashboard.assignments.slice(0, 3);
  const recent = '<section class="workspace-panel"><div class="workspace-panel-heading">' + teacherDashboardHeading('reading', 'Recent assignments') + '</div>' +
    (assignments.length ? '<table class="workspace-table"><thead><tr><th scope="col">Assignment</th><th scope="col">Skill</th>' +
      '<th scope="col">Due date</th><th scope="col"><span class="workspace-visually-hidden">Action</span></th></tr></thead><tbody>' +
      assignments.map(a => '<tr><th scope="row"><span class="workspace-assignment-name">' + tile(a.kind.toLowerCase()) +
        '<span>' + esc(a.title) + '<small>' + esc(a.kind + (a.due ? ' · ' + a.due : '')) + '</small></span></span></th><td>' +
        esc(a.kind) + '</td><td>' +
        (a.due && Number.isFinite(Date.parse(a.due)) ? assignmentDate.format(new Date(a.due)) : '—') + '</td><td>' +
        link('/assignments/' + a.id, 'Open', 'light') + '</td></tr>').join('') + '</tbody></table>' :
      empty('No assignments yet.')) + '</section>';
  const review = '<section class="workspace-panel workspace-activity"><div class="workspace-panel-heading">' + teacherDashboardHeading('tasks', 'Review queue') +
    (pending.length ? link('/results', 'View all', 'light', 'arrow') : '') + '</div>' +
    (pending.length ? pending.slice(0, 3).map(resultRow).join('') :
      '<div class="workspace-empty">' + tile('check', 'red-soft') +
      '<div><strong>You’re all caught up</strong><p>No submissions to review.</p></div></div>') + '</section>';
  return teacherHero('Teacher workspace', '', link('/admin', 'Manage assignments', 'accent', 'arrow')) +
    '<div class="teacher-home-grid"><div class="workspace-column">' + review + recent + '</div>' +
    '<aside class="workspace-panel teacher-overview"><div class="workspace-panel-heading">' + teacherDashboardHeading('students', 'Class overview') + '</div>' +
    '<div class="stats workspace-stats">' + stat('Students', dashboard.students.length, 'students', 'blue-rich') +
    stat('Assignments', dashboard.assignments.length, 'tasks', 'blue-soft') +
    stat('Pending review', pending.length, 'clock', 'red-soft') + '</div>' +
    '<img class="teacher-overview-photo" src="/teacher-overview.webp" alt="" width="1280" height="640">' +
    '<div class="workspace-panel-heading">' + teacherDashboardHeading('reading', 'IELTS skills') + '</div><div class="workspace-skills">' + kinds.map(kind => {
      const count = dashboard.assignments.filter(a => a.kind === kind).length;
      return '<a href="' + skillPath(kind) + '" data-route>' + tile(kind.toLowerCase()) + '<span><strong>' +
        kind + '</strong></span><small aria-label="' + count + ' assignments">' + count + '</small>' + icon('next', 16) + '</a>';
    }).join('') + '</div></aside></div>';
}

function teacherHero(title, description, control = '') {
  return '<header class="teacher-page-heading"><div><h1>' + title + '</h1>' +
    (description ? '<p>' + description + '</p>' : '') + '</div>' + control + '</header>';
}

function teacherTable(caption, headers, rows) {
  return '<div class="teacher-table-wrap"><table class="workspace-table teacher-table" role="table"><caption class="workspace-visually-hidden">' +
    caption + '</caption><thead role="rowgroup"><tr role="row">' + headers.map(header => '<th scope="col" role="columnheader">' + header + '</th>').join('') +
    '<th scope="col" role="columnheader"><span class="workspace-visually-hidden">Action</span></th></tr></thead><tbody role="rowgroup">' + rows +
    '</tbody></table></div>';
}

function teacherCell(label, contents) {
  return '<td role="cell"><span class="teacher-cell-label" aria-hidden="true">' + label + '</span>' + contents + '</td>';
}

function teacherTasks(rows, filters, selected) {
  const tableRows = rows.map(a => '<tr role="row"' + (a.id === selected ? ' class="teacher-selected"' : '') +
    '><th scope="row" role="rowheader"><span class="workspace-assignment-name">' + tile(a.kind.toLowerCase()) + esc(a.title) +
    '</span></th>' + teacherCell('Skill', esc(a.kind)) + teacherCell('Due date', esc(a.due || 'None')) + '<td role="cell">' +
    link('/assignments/' + a.id, 'Open', 'light') + '</td></tr>').join('');
  return teacherHero('Assignments', 'Browse and manage IELTS assignments for your students.',
    link('/admin', 'Manage assignments', 'accent', 'arrow')) +
    '<section class="stats teacher-assignment-stats" aria-label="Assignment overview">' +
    stat('Assignments', dashboard.assignments.length, 'tasks', 'blue-soft') +
    stat('Students', dashboard.students.length, 'students', 'blue-rich') +
    stat('Submitted', dashboard.submissions.length, 'check', 'blue-soft') +
    stat('Pending review', dashboard.submissions.filter(row => row.raw === null && row.band === null).length, 'clock', 'red-soft') +
    '</section><section class="workspace-panel teacher-list assignment-register"><div class="workspace-panel-heading">' +
    teacherDashboardHeading('tasks', 'Teacher assignments') + '</div>' + filters +
    (tableRows ? teacherTable('Assignments', ['Assignment', 'Skill', 'Due date'], tableRows) :
      empty('No assignments for this skill.')) + '</section>';
}

function tasks({ skill: filter = '', assignment: selected }) {
  const rows = dashboard.assignments.filter(a => !a.catalog && (!filter || a.kind === filter));
  const filters = '<div class="filters" aria-label="Skills">' +
    ['', ...kinds].map(kind => '<a href="' + skillPath(kind) + '" data-route' +
      (kind === filter ? ' class="active" aria-current="page"' : '') + '>' + (kind || 'All skills') + '</a>').join('') + '</div>';
  if (teacher()) return teacherTasks(rows, filters, selected);
  return '<div class="headline"><div><h1>Assignments</h1><p class="subhead">Classroom homework by skill</p></div></div>' +
    (user.teacher == null ? '<p class="notice">Join a class to receive assignments from your teacher. ' +
      link(pathsByPage.settings, 'Open settings', 'light') + '</p>' : '') +
    filters + '<section class="panel">' + (rows.map(assignmentRow).join('') || empty('No class assignments for this skill.')) + '</section>';
}

function students({ student: selected }) {
  const rows = dashboard.students.map(student => {
    const submissions = dashboard.submissions.filter(row => row.student === student.id);
    const needsReview = submissions.some(row => row.raw === null && row.band === null);
    return '<tr role="row" data-needs-review="' + needsReview + '"' + (student.id === selected ? ' class="teacher-selected"' : '') +
      '><th scope="row" role="rowheader"><span class="workspace-assignment-name"><span class="avatar">' + initials(student.name) +
      '</span><span>' + esc(student.name) + '<span class="teacher-student-email">' + esc(student.email) + '</span></span></span></th>' +
      teacherCell('Submissions', submissions.length + ' / ' + dashboard.assignments.length) + '<td role="cell">' +
      link('/students/' + student.id, 'Progress', 'light', 'next') + '</td></tr>';
  }).join('');
  return teacherHero('Students', 'View your students and their assignment progress.',
    action('add-student', 'Invite a student', 'accent', 'plus')) +
    (rows ? '<div class="teacher-roster-filters" role="group" aria-label="Filter students"><button type="button" aria-pressed="true">Students</button>' +
      '<button type="button" aria-pressed="false" data-pending>Pending review</button></div>' : '') +
    '<section class="workspace-panel teacher-list"><h2>Student roster</h2>' +
    (rows ? teacherTable('Student roster', ['Student', 'Submissions'], rows) +
      '<p class="teacher-filter-empty" role="status" hidden>No students have submissions awaiting review.</p>' :
      empty('No student accounts yet.')) + '</section>';
}

function results({ result: selected }) {
  if (!teacher()) return '<div class="headline"><div><h1>Results</h1><p class="subhead">Submissions, band scores, and feedback</p></div></div>' +
    '<section class="panel">' + (dashboard.submissions.map(resultRow).join('') || empty('No submissions yet.')) + '</section>';
  const assignments = new Map(dashboard.assignments.map(a => [a.id, a]));
  const studentsById = new Map(dashboard.students.map(student => [student.id, student.name]));
  const rows = dashboard.submissions.map(row => {
    const a = assignments.get(row.assignment);
    if (!a) return '';
    const status = score(row, a);
    const pending = status === 'Pending review';
    return '<tr role="row" data-assignment="' + a.id + '" data-skill="' + esc(a.kind) + '" data-status="' +
      (pending ? 'pending' : 'scored') + '"' +
      (selected?.[0] === a.id && selected[1] === row.student ? ' class="teacher-selected"' : '') +
      '><th scope="row" role="rowheader"><span class="workspace-assignment-name">' + tile(a.kind.toLowerCase()) + '<span>' +
      esc(a.title) + '<span class="teacher-student-email">' + esc(a.kind) + '</span></span></span></th>' +
      teacherCell('Student', esc(studentsById.get(row.student) || 'Student')) +
      teacherCell('Submitted', esc(row.submitted.slice(0, 10))) +
      teacherCell('Result', '<span class="pill' + (pending ? ' pending' : '') + '">' + esc(status) + '</span>') + '<td role="cell">' +
      link('/results/' + a.id + '/' + row.student, a.questions ? 'Review answers' : 'Open', 'light') + '</td></tr>';
  }).join('');
  const filters = '<div class="teacher-result-filters"><label>Assignment<select name="assignment"><option value="">All assignments</option>' +
    [...assignments.values()].map(a => '<option value="' + a.id + '">' + esc(a.title) + '</option>').join('') +
    '</select></label><label>Skill<select name="skill"><option value="">All skills</option>' +
    kinds.map(kind => '<option>' + kind + '</option>').join('') +
    '</select></label><label>Result<select name="status"><option value="">All results</option><option value="pending">Pending review</option>' +
    '<option value="scored">Scored</option></select></label><label>Search<input type="search" name="query" placeholder="Student or assignment"></label></div>';
  return teacherHero('Results', 'Submissions, band scores, and feedback.') +
    '<section class="workspace-panel teacher-list">' + (rows ? filters +
      teacherTable('Results', ['Assignment', 'Student', 'Submitted', 'Result'], rows) +
      '<p class="teacher-filter-empty" role="status" hidden>No results match these filters.</p>' : empty('No submissions yet.')) + '</section>';
}

function bindTeacherResultFilters() {
  const filters = app.querySelector('.teacher-result-filters');
  if (!filters) return;
  const rows = [...app.querySelectorAll('.teacher-table tbody tr')];
  const controls = [...filters.querySelectorAll('input,select')];
  for (const field of controls) field.value = resultFilters[field.name] || '';
  function applyFilters() {
    const fields = Object.fromEntries(controls.map(field => [field.name, field.value]));
    resultFilters = fields;
    const query = fields.query.trim().toLowerCase();
    for (const row of rows) {
      const { assignment, skill, status } = row.dataset;
      const searchable = row.cells[0].textContent + ' ' + row.cells[1].lastChild.textContent;
      row.hidden = Boolean((fields.assignment && fields.assignment !== assignment) ||
        (fields.skill && fields.skill !== skill) || (fields.status && fields.status !== status) ||
        (query && !searchable.toLowerCase().includes(query)));
    }
    app.querySelector('.teacher-filter-empty').hidden = rows.some(row => !row.hidden);
  }
  filters.addEventListener('input', applyFilters);
  applyFilters();
}

function bindStudentMenu() {
  const shell = app.querySelector('.student-shell');
  const sidebar = shell.querySelector('.student-sidebar');
  const toggle = shell.querySelector('[aria-controls="student-sidebar"]');
  const scrim = shell.querySelector('.student-scrim');
  const close = sidebar.querySelector('.student-menu-close');
  const main = shell.querySelector('.workspace-body');
  const narrow = matchMedia('(max-width:800px)');
  function setOpen(open, restore = false) {
    shell.classList.toggle('student-menu-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close workspace menu' : 'Open workspace menu');
    main.inert = open;
    toggle.inert = open;
    sidebar.inert = narrow.matches && !open;
    if (open) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      (sidebar.querySelector('[aria-current]') || close).focus();
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      if (restore && narrow.matches) toggle.focus();
    }
  }
  toggle.onclick = () => setOpen(toggle.getAttribute('aria-expanded') !== 'true', true);
  close.onclick = scrim.onclick = () => setOpen(false, true);
  sidebar.addEventListener('keydown', event => {
    if (toggle.getAttribute('aria-expanded') !== 'true') return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false, true);
    }
    if (event.key === 'Tab') {
      const controls = sidebar.querySelectorAll('button, a');
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  });
  const sync = () => setOpen(false);
  narrow.addEventListener('change', sync);
  stopStudentMenu = () => narrow.removeEventListener('change', sync);
  sync();
}

function featurePage(title, description, content) {
  return '<div class="student-feature"><header class="student-feature-intro"><h1>' + title +
    '</h1><p>' + description + '</p></header>' + content + '</div>';
}

const accessLabels = { free: 'Free', paid: 'One-time purchase', pro: 'Pro Full Pack' };

function displayPrice(price, currency) {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 0
  }).format(price);
}

function pendingOrder(kind, itemId = null) {
  return dashboard.billing?.orders.some(order => order.kind === kind && order.itemId === itemId &&
    ['initiated', 'pending'].includes(order.status));
}

function libraryCards(items) {
  return items.map(item => {
    const result = dashboard.submissions.find(row => row.assignment === item.id);
    const available = item.available;
    const control = result ? link('/results/' + item.id + '/' + user.id, 'Review result', 'light', 'arrow') :
      available ? link(pathsByPage.library + '/' + item.id, 'Open practice', 'accent', 'arrow') :
      item.access === 'paid' ? (pendingOrder('item', item.id) ? link(pathsByPage.billing, 'View order', 'light') :
        action('buy-item:' + item.id, 'Request purchase', 'accent', 'arrow')) :
      item.access === 'pro' ? link(pathsByPage.pricing, 'View Pro plan', 'light', 'arrow') : '';
    return '<article class="workspace-panel student-feature-card">' + tile(item.kind.toLowerCase()) +
      '<h2>' + esc(item.title) + '</h2><p class="student-feature-meta">' + esc(item.kind) +
      (item.questions ? ' · ' + item.questions + ' questions' : '') + '</p>' +
      '<p class="student-feature-meta">' + esc(accessLabels[item.access]) +
      (item.access === 'paid' ? ' · ' + esc(displayPrice(item.price, item.currency)) : '') + '</p>' +
      (control ? '<div class="student-feature-actions">' + control + '</div>' : '') + '</article>';
  }).join('');
}

function library() {
  const items = dashboard.library || [];
  const filter = new URLSearchParams(location.search).get('skill');
  const initialSkill = kinds.find(kind => kind.toLowerCase() === filter);
  const visible = initialSkill ? items.filter(item => item.kind === initialSkill) : items;
  return featurePage('Library', 'Browse independent IELTS practice for all four skills.',
    (items.length ? '<div class="teacher-result-filters library-filters" role="group" aria-label="Filter library">' +
      '<label>Skill<select name="skill"><option value="">All skills</option>' +
      kinds.map(kind => '<option' + (kind === initialSkill ? ' selected' : '') + '>' + kind + '</option>').join('') + '</select></label>' +
      '<label>Access<select name="access"><option value="">All access types</option>' +
      Object.entries(accessLabels).map(([key, label]) => '<option value="' + key + '">' + label + '</option>').join('') +
      '</select></label></div>' : '') + '<div class="student-feature-grid" data-library-cards>' +
    (libraryCards(visible) || '<section class="workspace-panel">' + empty(initialSkill ? 'No ' + initialSkill.toLowerCase() + ' materials are available yet.' : 'No practice materials are available yet.') + '</section>') + '</div>');
}

function bindLibraryFilters() {
  const filters = app.querySelector('.library-filters');
  if (!filters) return;
  const skill = filters.querySelector('[name=skill]');
  const access = filters.querySelector('[name=access]');
  filters.addEventListener('input', () => {
    const items = dashboard.library.filter(item => (!skill.value || item.kind === skill.value) &&
      (!access.value || item.access === access.value));
    app.querySelector('[data-library-cards]').innerHTML = libraryCards(items) ||
      '<section class="workspace-panel" role="status">' + empty('No practice matches these filters.') + '</section>';
  });
}

function fullMockCards() {
  const packs = dashboard.packs || [];
  if (!packs.length) return '';
  return '<section class="workspace-panel student-feature-card"><h2>Pro Full Mock</h2><p>Four timed sections. The clock runs once you start each section.</p>' +
    '<div class="student-feature-grid">' + packs.map(pack => {
      const stage = pack.currentStage;
      const results = pack.stages.map(item => dashboard.submissions.find(row => row.assignment === item.assignmentId));
      const bands = results.map(row => row?.band);
      const overall = pack.completed && bands.every(band => typeof band === 'number')
        ? '<p>Estimated overall band ' + (Math.round(bands.reduce((sum, band) => sum + band, 0) / 2) / 2).toFixed(1) + '</p>' : '';
      return '<article class="workspace-panel student-feature-card"><h3>' + esc(pack.title) + '</h3><ol>' +
        pack.stages.map((section, index) => '<li>' + esc(section.kind) + ' · ' + section.durationMinutes + ' min' +
          (section.submitted && results[index] ? ' · ' + esc(score(results[index], dashboard.assignments.find(a => a.id === section.assignmentId))) : '') +
          '</li>').join('') + '</ol>' + overall + '<div class="student-feature-actions">' +
        (pack.completed ? link(pathsByPage.results, 'View results', 'light', 'arrow') :
          stage ? action('start-stage:' + pack.id + ':' + stage.assignmentId,
            (stage.deadline ? 'Open ' : 'Start ') + stage.kind, 'accent', 'arrow') :
            action('start-pack:' + pack.id, 'Prepare full mock', 'accent', 'arrow')) + '</div></article>';
    }).join('') + '</div></section>';
}

const hasExamMode = assignment => assignment && assignment.questions > 0 && ['Reading', 'Listening'].includes(assignment.kind);

function mocks() {
  const submissions = new Map(dashboard.submissions.map(row => [row.assignment, row]));
  const modes = new Map((dashboard.readingAttempts || []).map(attempt => [attempt.assignment, attempt.mode]));
  const availableCatalog = new Set((dashboard.library || []).filter(item => item.available).map(item => item.id));
  const cards = dashboard.assignments.filter(assignment => hasExamMode(assignment) && !assignment.fullMock &&
    (!assignment.catalog || availableCatalog.has(assignment.id))).map(assignment => {
    const result = submissions.get(assignment.id);
    const mode = modes.get(assignment.id);
    const control = result
      ? link('/results/' + assignment.id + '/' + user.id, 'Review answers', 'light', 'arrow')
      : mode === 'practice'
        ? link((assignment.catalog ? pathsByPage.library : pathsByPage.tasks) + '/' + assignment.id, 'Continue practice', 'light', 'arrow')
        : link('/mock-tests/' + assignment.id, mode === 'mock' ? 'Continue mock' : 'Open mock', 'accent', 'arrow');
    return '<article class="workspace-panel student-feature-card">' + tile(assignment.kind.toLowerCase(), 'blue-soft') +
      '<h2>' + esc(assignment.title) + '</h2><p class="student-feature-meta">' + assignment.kind + ' · ' +
      (assignment.kind === 'Listening' ? '32' : '60') + ' minutes · ' +
      assignment.questions + ' questions</p><div class="student-feature-actions">' + control + '</div></article>';
  }).join('');
  return featurePage('Mock Tests', 'Take a timed Reading or Listening test. The timer keeps running if you leave. Each assignment has one scored attempt.',
    fullMockCards() + (cards ? '<div class="student-feature-grid">' + cards + '</div>' : '<section class="workspace-panel">' +
    empty('Accessible Reading and Listening tests from your classroom and Library will appear here.') + '</section>'));
}

function pricing() {
  return pricingContent(dashboard.billing, true);
}

async function showPublicPricing() {
  document.title = 'Pricing | Walker IELTS';
  app.innerHTML = '<main class="content"><div class="workspace-panel connection-error">' +
    link('/', 'Back to home', 'light') + '<p role="status">Loading pricing…</p></div></main>';
  const view = app.firstElementChild;
  try {
    const billing = await api('pricing');
    if (!view.isConnected) return;
    view.innerHTML = '<p>' + link('/', 'Back to home', 'light') + '</p>' + pricingContent(billing, false);
  } catch (error) {
    if (!view.isConnected) return;
    view.querySelector('[role=status]').textContent = 'Pricing is temporarily unavailable. Please try again.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn light';
    retry.textContent = 'Retry';
    retry.onclick = showPublicPricing;
    view.append(retry);
  }
}

function pricingContent(billing, student) {
  const pro = billing?.pro;
  const proUntil = billing?.proUntil;
  const freeAction = student ? link(pathsByPage.library, 'Browse library', 'light', 'arrow') :
    link(user ? pathsByPage.home : '/login?next=%2Flibrary', user ? 'Open dashboard' : 'Get started', 'light', 'arrow');
  const active = proUntil && new Date(proUntil).getTime() > Date.now();
  const proAction = student
    ? (pro && !active && !pendingOrder('pro') ? action('buy-pro', 'Request Pro access', 'accent', 'arrow') : '') +
      link(pathsByPage.billing, 'View billing', 'light')
    : pro && !user ? link('/login?next=%2Fpricing', 'Sign in to get Pro', 'accent', 'arrow') : '';
  return featurePage('Pricing', 'Explore the practice options for your Walker IELTS account.',
    '<div class="student-feature-grid"><section class="workspace-panel student-feature-card">' + tile('check', 'blue-soft') +
    '<h2>Free practice</h2><p class="student-feature-meta">Included with your student account</p>' +
    '<ul><li>Free materials in the Library</li><li>Teacher assignments and feedback when you join a class</li>' +
    '<li>Scores and answer review</li></ul><div class="student-feature-actions">' +
    freeAction + '</div></section>' +
    '<section class="workspace-panel student-feature-card">' + tile('pricing', 'red-soft') +
    '<h2>Pro Full Pack</h2><p class="student-feature-meta">' + (pro
      ? esc(displayPrice(pro.price, pro.currency)) + ' · ' + pro.days + ' days'
      : 'Pricing to be announced') + '</p><p>Practice with materials marked Pro Full Pack in the Library.</p>' +
    (active ? '<p role="status">Active until ' + esc(assignmentDate.format(new Date(proUntil))) + '.</p>' : '') +
    (proAction ? '<div class="student-feature-actions">' + proAction + '</div>' : '') + '</section></div>');
}

const orderStatuses = {
  initiated: 'Payment reference needed',
  pending: 'Awaiting payment verification',
  approved: 'Approved',
  rejected: 'Rejected',
  refunded: 'Refunded'
};

function billing() {
  const orders = dashboard.billing?.orders || [];
  const cards = orders.map(order => {
    const created = new Date(order.createdAt);
    return '<article class="workspace-panel student-feature-card">' + tile('billing', 'blue-soft') +
      '<h2>' + esc(order.title) + '</h2><p class="student-feature-meta">' +
      esc(displayPrice(order.price, order.currency)) + ' · ' + esc(assignmentDate.format(created)) + '</p>' +
      '<p><span class="pill">' + esc(orderStatuses[order.status] || order.status) + '</span></p>' +
      (order.reference ? '<p class="student-feature-meta">Payment reference: ' + esc(order.reference) + '</p>' : '') +
      (order.status === 'initiated' ? '<div class="student-feature-actions">' +
        action('order-payment:' + order.id, 'View payment instructions', 'accent') + '</div>' : '') + '</article>';
  }).join('');
  return featurePage('Billing', 'Review orders and track manual payments. Access is granted after payment is confirmed.',
    cards ? '<div class="student-feature-grid">' + cards + '</div>' : '<section class="workspace-panel">' +
    empty('No orders yet.') + '</section>');
}

function purchase(itemId) {
  const isItem = itemId != null;
  const offer = isItem ? dashboard.library?.find(item => item.id === itemId && item.access === 'paid' && !item.available) :
    dashboard.billing?.pro;
  if (!offer) return openModal('Offer unavailable', '<p class="help">Return to the Library or Pricing to see current offers.</p>');
  const title = isItem ? offer.title : 'Pro Full Pack';
  const price = displayPrice(offer.price, offer.currency);
  openModal('Request access', '<form><p><strong>' + esc(title) + '</strong></p><p>' + esc(price) + '</p>' +
    '<p class="help">Create an order to get instructions for paying outside Walker IELTS. You’ll get access after the payment is verified.</p>' +
    submitButton('Create order') + '</form>');
  bindForm(modal, async () => {
    const order = await api('orders', {
      kind: isItem ? 'item' : 'pro', itemId, price: offer.price, currency: offer.currency
    });
    dashboard = await api('dashboard');
    showPayment(order);
  });
}

function showPayment(order) {
  const instructions = order.paymentInstructions || dashboard.billing?.paymentInstructions;
  openModal('Payment instructions', '<p><strong>' + esc(order.title) + '</strong> · ' +
    esc(displayPrice(order.price, order.currency)) + '</p>' +
    (instructions ? '<div class="prompt">' + esc(instructions) + '</div>' : '') +
    '<p class="help">After paying, enter your transaction reference for verification.</p><form>' +
    '<label>Payment reference<input required name="reference" maxlength="120" autocomplete="off"></label>' +
    submitButton('Submit payment reference') + '</form>' + link(pathsByPage.billing, 'View billing', 'light'));
  bindForm(modal, async values => {
    await api('orders/' + order.id + '/payment', { reference: values.get('reference') });
    dashboard = await api('dashboard');
    navigate(pathsByPage.billing);
  });
}

function readingTextSize() {
  try {
    return localStorage.getItem('walker-reading-size-' + user.id) === 'large' ? 'large' : 'standard';
  } catch {
    return 'standard';
  }
}

function settings() {
  const isTeacher = teacher();
  const role = isTeacher ? 'Teacher' : user.teacher == null ? 'Independent student' : 'Class student';
  const membership = isTeacher ? '' : '<div><dt>Study plan</dt><dd>' +
    (new Date(dashboard.billing?.proUntil).getTime() > Date.now() ? 'Pro Full Pack' : 'Free') +
    '</dd></div>';
  const identity = '<section class="workspace-panel account-identity"><div class="account-summary">' +
    '<span class="account-monogram" aria-hidden="true">' + initials(user.name) + '</span><div>' +
    '<h2>' + esc(user.name) + '</h2><dl><div><dt>Account type</dt><dd>' + role +
    '</dd></div>' + membership + '</dl></div></div>' + action('logout', 'Sign out', 'light', 'logout') + '</section>';
  if (isTeacher) {
    return '<div class="account-page">' + teacherHero('Profile &amp; settings', '') + identity +
      '<section class="workspace-panel account-classroom"><h2>Classroom</h2><div class="account-links">' +
      link(pathsByPage.students, 'Students (' + dashboard.students.length + ')', 'light', 'students') +
      link(pathsByPage.tasks, 'Assignments (' + dashboard.assignments.length + ')', 'light', 'tasks') +
      link(pathsByPage.results, 'Results', 'light', 'results') + '</div></section></div>';
  }
  return featurePage('Profile &amp; settings', 'Manage your classroom access and Reading preferences.',
    identity + '<div class="student-feature-grid">' +
    '<section class="workspace-panel student-feature-card">' + tile('students', 'blue-soft') + '<h2>Classroom</h2>' +
    (user.teacher == null ? '<p>Use an invitation code from your teacher to see class assignments here.</p>' +
      '<div class="student-feature-actions">' + action('join-class', 'Join a class', 'accent', 'plus') + '</div>' :
      '<p class="student-feature-meta">Classroom access is active.</p><div class="student-feature-actions">' +
      link(pathsByPage.tasks, 'View assignments', 'light', 'arrow') + '</div>') + '</section>' +
    '<section class="workspace-panel student-feature-card">' + tile('reading', 'blue-soft') +
    '<h2>Reading display</h2><form class="student-preferences"><label>Default text size<select name="reading-size">' +
    '<option value="standard">Standard</option><option value="large"' + (readingTextSize() === 'large' ? ' selected' : '') +
    '>Large</option></select></label><p class="help">Applies to CD Reading on this browser.</p>' +
    '<button class="btn accent" type="submit">Save changes</button><p class="help" role="status"></p>' + errorLine + '</form></section></div>');
}

function joinClass() {
  openModal('Join a class', '<form><label>Invitation code<input name="code" required autocomplete="off" spellcheck="false"></label>' +
    '<p class="help">Ask your teacher for an invitation sent to the email on this account.</p>' +
    submitButton('Join class') + '</form>');
  bindForm(modal, async values => {
    user = await api('join-class', Object.fromEntries(values));
    await refresh();
    app.querySelector('.student-feature-intro').insertAdjacentHTML('beforeend',
      '<p class="notice" role="status">Class joined. Your teacher’s assignments are now available.</p>');
  });
}

function render(route) {
  const { page } = route;
  if (page !== previousWorkspacePage) {
    resultFilters = {};
    rosterPending = false;
    previousWorkspacePage = page;
  }
  if (route.assignment && history.state?.detail) route.skill = detailTrigger?.skill;
  const role = teacher() ? 'Teacher' : 'Student';
  const navigation = teacher() ? ['home', 'tasks', 'students', 'results', 'settings'] : ['home', 'tasks', 'library', 'mocks', 'results', 'pricing', 'billing', 'settings'];
  const unavailable = page === 'not-found' || !navigation.includes(page);
  const title = unavailable ? 'Page not found' : labels[page];
  const view = unavailable ? () => '<div class="headline"><h1>Page not found</h1></div>' + link(pathsByPage.home, 'Back to dashboard')
    : { home, tasks, students, results, library, mocks, pricing, billing, settings }[page];
  document.title = title + ' | Walker IELTS';
  const nav = '<nav class="nav" aria-label="Workspace">' + navigation.map(item =>
    '<a href="' + pathsByPage[item] + '" data-route class="' + (item === page ? 'active' : '') + '"' +
    (item === page ? ' aria-current="page"' : '') + '>' + icon(item) + labels[item] + '</a>').join('') + '</nav>';
  const signOut = '<button class="logout" aria-label="Sign out" title="Sign out" data-action="logout">' + icon('logout') + '</button>';
  const roleBadge = '<span class="workspace-role">' + icon('students', 16) + role + '</span>';
  const dashboardBrand = '<a href="' + pathsByPage.home + '" data-route aria-label="Walker IELTS dashboard">' + brand + '</a>';
  const paperWorkspace = teacher() && ['home', 'tasks', 'settings'].includes(page);
  const teacherHomeBrand = '<a class="teacher-home-brand" href="/dashboard" data-route aria-label="Walker IELTS dashboard">' +
    '<span class="teacher-crest" aria-hidden="true">' + brand + '</span><span aria-hidden="true">WALKER<br>IELTS</span></a>';
  const profileLink = '<a href="/settings" data-route class="account-link" aria-label="Open profile and settings">' +
    '<span class="avatar" aria-hidden="true">' + initials(user.name) + '</span><span><strong>' +
    esc(user.name) + '</strong><small>View profile</small></span></a>';
  const teacherSidebar = paperWorkspace ? '<aside class="sidebar">' + teacherHomeBrand + nav +
    '<div class="sidebar-bottom"><div class="profile">' + profileLink + '</div>' +
    '<button type="button" class="logout" data-action="logout">' + icon('logout', 24) + 'Sign out</button></div></aside>' :
    '<aside class="sidebar">' + dashboardBrand + roleBadge + '<div class="label">WORKSPACE</div>' + nav +
    '<div class="sidebar-bottom"><div class="profile">' + profileLink + signOut + '</div></div></aside>';
  const studentSidebar = '<header class="student-mobile-bar">' + dashboardBrand +
    '<button type="button" class="btn light student-menu-toggle" aria-controls="student-sidebar" aria-expanded="false" aria-label="Open workspace menu">' +
    '<span aria-hidden="true">☰</span></button></header>' +
    '<button type="button" class="student-scrim" aria-label="Close workspace menu backdrop" tabindex="-1"></button>' +
    '<aside class="student-sidebar" id="student-sidebar" aria-label="Workspace menu"><div class="student-sidebar-head">' + dashboardBrand +
    '<button type="button" class="btn student-menu-close" aria-label="Close workspace menu">' + icon('close', 18) + '</button></div>' + nav +
    '<div class="student-account">' + profileLink + signOut + '</div></aside>';
  const breadcrumb = '<header class="top"><div class="crumb">Workspace ' + icon('next', 13) + '<strong>' + title +
    '</strong></div></header>';
  app.innerHTML = '<div class="shell workspace workspace-' + role.toLowerCase() + (paperWorkspace ? ' teacher-dashboard-exact' : teacher() ? '' : ' student-shell') + '">' +
    (teacher() ? teacherSidebar : studentSidebar) + '<div class="workspace-body">' +
    (page === 'home' || (teacher() && !unavailable) ? '' : breadcrumb) + '<main class="content' + (page === 'home' || (teacher() && !unavailable) ? ' workspace-dashboard' : '') +
    '">' + view(route) + errorLine + '</main></div></div>';
  if (!teacher()) bindStudentMenu();
  if (unavailable) return;
  if (page === 'results' && teacher()) bindTeacherResultFilters();
  if (page === 'library') bindLibraryFilters();
  if (page === 'settings' && !teacher()) bindForm(app, values => {
    localStorage.setItem('walker-reading-size-' + user.id, values.get('reading-size'));
    app.querySelector('.student-preferences [role=status]').textContent = 'Preferences saved.';
  });
  const rosterFilters = app.querySelector('.teacher-roster-filters');
  function applyRosterFilter(pendingOnly) {
    rosterPending = pendingOnly;
    for (const button of rosterFilters.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.hasAttribute('data-pending') === pendingOnly));
    }
    const rows = [...app.querySelectorAll('[data-needs-review]')];
    for (const row of rows) row.hidden = pendingOnly && row.dataset.needsReview !== 'true';
    app.querySelector('.teacher-filter-empty').hidden = rows.some(row => !row.hidden);
  }
  if (rosterFilters) applyRosterFilter(rosterPending);
  rosterFilters?.addEventListener('click', event => {
    const selected = event.target.closest('button');
    if (!selected) return;
    applyRosterFilter(selected.hasAttribute('data-pending'));
  });
  if (route.assignment) {
    const assignment = dashboard.assignments.find(item => item.id === route.assignment);
    if (page === 'mocks' && hasExamMode(assignment)) {
      const result = dashboard.submissions.find(row => row.assignment === assignment.id);
      if (result && !assignment.cd) viewAssignment(assignment);
      else if (assignment.cd) openCdReading(assignment, result, 'mock');
      else openObjectiveExam(assignment, 'mock');
    } else if (page === 'library' && assignment?.catalog && (assignment.fullMock || dashboard.library?.some(item => item.id === assignment.id && item.available))) {
      viewAssignment(assignment);
    } else if (page === 'tasks' && assignment) viewAssignment(assignment);
    else openModal('Assignment not found', '');
  }
  if (route.student) studentProgress(route.student);
  if (route.result) viewResult(...route.result);
  if (!modal.open && detailTrigger && detailTrigger.from === location.pathname) {
    [...app.querySelectorAll('a[data-route]')].find(link => link.pathname === detailTrigger.path && link.getClientRects().length)?.focus();
    detailTrigger = undefined;
  }
}

function openModal(title, contents, wide = false) {
  confirmDialogClose = undefined;
  closeReadingTools?.();
  closeReadingTools = undefined;
  modal.classList.remove('admin-cd-editor', 'invite-dialog', 'cd-exam');
  modal.classList.toggle('cd-dialog', wide);
  const route = readRoute();
  modal.classList.toggle('teacher-drawer', Boolean(user && teacher() && !wide &&
    (route.assignment || route.student || route.result)));
  modal.innerHTML = '<div class="modal-inner"><div class="headline"><h2 id="modal-title">' + esc(title) +
    '</h2><button type="button" class="modal-close" data-action="close" aria-label="Close">' + icon('close', 18) + '</button></div>' + contents + '</div>';
  modal.setAttribute('aria-labelledby', 'modal-title');
  if (!modal.open) modal.showModal();
}

function upload(file, limit = maxUpload) {
  if (!file?.size) return Promise.resolve(null);
  if (file.size > limit) throw new Error('Each file must be at most ' + (limit / 1048576) + ' MB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ data: reader.result.split(',')[1], type: file.type });
    reader.onerror = () => reject(new Error('Unable to read the file.'));
    reader.readAsDataURL(file);
  });
}

const submitButton = label => errorLine + '<button type="submit" class="btn">' + label + '</button>';

let adminAssignments = [];
let adminUploadLimit = 0;
let adminListeningAudioLimit = 0;

async function uploadListeningAudio(file, progress, draft) {
  if (file.size > adminListeningAudioLimit) throw new Error('Listening audio must be at most ' + adminListeningAudioLimit / 1048576 + ' MB.');
  if (draft.file !== file || Date.now() - draft.started > 100 * 60000) {
    progress.textContent = 'Preparing audio upload…';
    const { id, chunkSize } = await api('admin/listening-audio/start', { size: file.size, mime: file.type });
    Object.assign(draft, { file, id, chunkSize, next: 0, started: Date.now() });
  }
  while (draft.next * draft.chunkSize < file.size) {
    const offset = draft.next * draft.chunkSize;
    const chunk = file.slice(offset, offset + draft.chunkSize, file.type);
    progress.textContent = 'Uploading audio… ' + Math.floor(offset * 100 / file.size) + '%';
    try {
      await api('admin/listening-audio/part', { id:draft.id, part:draft.next, data:(await upload(chunk, draft.chunkSize)).data });
    } catch (error) {
      if (/expired|upload changed/i.test(error.message)) draft.file = null;
      throw error;
    }
    draft.next++;
  }
  progress.textContent = 'Audio uploaded. Saving assignment…';
  return draft.id;
}

async function loadAdmin() {
  document.title = 'Admin | Walker IELTS';
  try {
    const state = await api('admin/session');
    if (readRoute().page !== 'admin') return;
    adminUploadLimit = state.maxUpload;
    adminListeningAudioLimit = state.maxListeningAudio || 0;
    if (state.signedIn) await showAdminAssignments();
    else adminLogin();
  } catch (error) {
    if (readRoute().page !== 'admin') return;
    adminLogin();
    showError(error);
  }
}

function adminLogin() {
  app.innerHTML = '<main class="admin-login"><div class="admin-login-brand">' + brand + '</div>' +
    '<section class="admin-login-box"><h1>Admin sign in</h1><form>' +
    '<label>Username<input name="username" required autocomplete="username" maxlength="100" autocapitalize="none"></label>' +
    '<label>Password<input name="password" type="password" required autocomplete="current-password" maxlength="200"></label>' +
    submitButton('Sign in') + '</form><a href="/dashboard">Back to dashboard</a> <a href="/">Back to home</a></section></main>';
  bindForm(app, async values => {
    await api('admin/login', Object.fromEntries(values));
    await loadAdmin();
  });
}

async function showAdminAssignments(message = '') {
  const assignments = await api('admin/assignments');
  if (readRoute().page !== 'admin') return;
  adminAssignments = assignments;
  app.innerHTML = '<div class="admin-page"><header class="admin-bar"><a href="/" aria-label="Walker IELTS home">' + brand + '</a>' +
    '<span>Admin</span><details class="admin-tools"><summary>Admin tools</summary><div class="admin-tool-list">' +
    action('admin-catalog', 'Test catalog and payments', 'light') + action('admin-import-reading', 'Import CD Reading', 'light') + action('admin-demo-student', 'Demo student', 'light') +
    '<a class="btn light" href="/dashboard">Teacher dashboard</a>' + action('admin-password', 'Change password') +
    action('admin-logout', 'Sign out', 'light', 'logout') + '</div></details></header>' +
    '<main class="admin-content"><div class="headline"><div><h1>Manage assignments</h1>' +
    '<p class="subhead">Publish and manage IELTS tests for your class.</p></div>' +
    action('admin-create', 'New assignment', 'accent', 'plus') + '</div>' +
    (message ? '<p class="notice" role="status">' + esc(message) + '</p>' : '') + errorLine +
    (assignments.length ? '<div class="teacher-result-filters admin-filters"><label>Search assignments<input type="search"></label>' +
      '<label>Skill<select><option value="">All skills</option>' + kinds.map(kind => '<option>' + kind + '</option>').join('') +
      '</select></label></div>' : '') +
    '<section class="panel" aria-label="Assignments">' + (assignments.map(assignment =>
      '<article class="row admin-assignment" data-skill="' + esc(assignment.kind) + '">' + tile(assignment.kind.toLowerCase()) +
      '<div class="grow"><strong>' + esc(assignment.title) + '</strong><small>' + assignment.kind + ' · ' +
      assignment.submissionCount + (assignment.submissionCount === 1 ? ' submission' : ' submissions') + '</small></div>' +
      '<div class="admin-actions">' + action('admin-edit:' + assignment.id, 'Edit', 'light', 'writing') +
      action('admin-delete:' + assignment.id, 'Delete', 'light admin-delete') + '</div></article>'
    ).join('') || empty('No assignments yet.')) + '<p class="teacher-filter-empty" role="status" hidden>No matching assignments.</p></section></main></div>';
  const toolsMenu = app.querySelector('.admin-tools');
  toolsMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && toolsMenu.open) {
      toolsMenu.open = false;
      toolsMenu.querySelector('summary').focus();
    }
  });
  const rows = [...app.querySelectorAll('.admin-assignment')];
  for (const row of rows) {
    const title = row.querySelector('strong').textContent;
    for (const button of row.querySelectorAll('button')) {
      button.setAttribute('aria-label', button.textContent.trim() + ' ' + title);
    }
  }
  const filters = app.querySelector('.admin-filters');
  filters?.addEventListener('input', () => {
    const query = filters.querySelector('input').value.trim().toLowerCase();
    const skill = filters.querySelector('select').value;
    for (const row of rows) row.hidden = Boolean((skill && row.dataset.skill !== skill) ||
      !row.querySelector('strong').textContent.toLowerCase().includes(query));
    app.querySelector('.teacher-filter-empty').hidden = rows.some(row => !row.hidden);
  });
}

function editAssignment(existing) {
  if (existing?.cd) return editCdReading(existing);
  const locked = Boolean(existing?.gradingLocked || existing?.submissionCount);
  openModal(existing ? 'Edit assignment' : 'New assignment', '<form><label>Skill<select name="kind"' + (locked ? ' disabled' : '') + '>' +
    kinds.map(kind => '<option' + (kind === existing?.kind ? ' selected' : '') + '>' + kind + '</option>').join('') +
    '</select></label><label>Title<input name="title" required maxlength="180" value="' + esc(existing?.title) +
    '"></label><label>Due date<input type="date" name="due" value="' + esc(existing?.due) + '"></label><div id="kind-fields"></div>' +
    (locked ? '<p class="help">The skill, reading type, and answer key are locked because a student has started or submitted this assignment.</p>' : '') +
    submitButton(existing ? 'Save changes' : 'Publish assignment') + '</form>');
  const selector = modal.querySelector('[name=kind]');
  const fields = modal.querySelector('#kind-fields');
  const drafts = new Map();
  let previousKind;
  let dirty = false;
  selector.form.addEventListener('input', () => { dirty = true; });
  confirmDialogClose = () => !dirty || window.confirm('Discard unsaved changes to this assignment?');
  const publish = selector.form.querySelector('[type=submit]');
  let saving = false;
  const listeningDraft = {};
  function updatePublish() {
    const source = fields.querySelector('[data-source]')?.value;
    const importing = source === 'html';
    const preview = fields.querySelector('[data-html-preview]');
    const answers = [...fields.querySelectorAll('[data-html-answer]:enabled')];
    publish.disabled = saving || (source === 'pdf' && Boolean(fields.querySelector('[name=pdf]')?.parsing)) ||
      (importing && (!preview?.value.trim() || !answers.length ||
      answers.some(input => !input.value.split('|').some(value => value.trim()))));
  }
  function bindSource(kind) {
    const source = fields.querySelector('[data-source]');
    if (!source) return;
    const pdf = fields.querySelector('[name=pdf]');
    const file = fields.querySelector('[data-html-file]');
    const html = fields.querySelector('[data-html-section]');
    const preview = html.querySelector('[data-html-preview]');
    const answerList = html.querySelector('[data-html-answers]');
    const status = html.querySelector('[role=status]');
    const countInput = html.querySelector('[data-html-count]');
    const review = html.querySelector('[data-html-review]');
    let parsed = false;
    const manual = fields.querySelector('[name=keys]');
    const pdfStatus = fields.querySelector('[data-pdf-reading-status]');
    const pdfPicker = fields.querySelector('[data-pdf-reading-test]');
    let version = 0;
    function showSource() {
      const importing = source.value === 'html';
      pdf.disabled = source.value !== 'pdf';
      pdf.parentElement.parentElement.hidden = pdf.disabled;
      html.hidden = !importing;
      file.disabled = !importing;
      manual.disabled = importing;
      manual.parentElement.parentElement.hidden = importing;
      countInput.disabled = !importing || !parsed;
      preview.disabled = !importing || !parsed;
      answerList.querySelectorAll('input').forEach(input => { input.disabled = !importing || input.parentElement.hidden; });
      updatePublish();
    }
    source.onchange = showSource;
    function resizeAnswers() {
      const count = countInput.validity.valid ? countInput.valueAsNumber : 0;
      for (let i = answerList.children.length; i < count; i++) {
        const label = document.createElement('label');
        label.textContent = 'Answer ' + (i + 1);
        const input = document.createElement('input');
        input.required = true;
        input.maxLength = 500;
        input.readOnly = locked;
        input.dataset.htmlAnswer = '';
        label.append(input);
        answerList.append(label);
      }
      [...answerList.children].forEach((label, i) => {
        label.hidden = i >= count;
        label.style.display = i >= count ? 'none' : '';
      });
      showSource();
    }
    countInput.oninput = resizeAnswers;
    preview.oninput = updatePublish;
    answerList.oninput = updatePublish;
    file.onchange = async () => {
      const current = ++version;
      parsed = false;
      review.hidden = true;
      html.cdSections = null;
      preview.readOnly = false;
      preview.value = '';
      answerList.replaceChildren();
      status.textContent = '';
      updatePublish();
      const selected = file.files[0];
      if (!selected) return;
      status.textContent = 'Reading HTML…';
      try {
        if (selected.size > 2 * 1024 * 1024) throw new Error('Choose an HTML file up to 2 MB.');
        const { parseHtmlTest } = await import('./html-test.js');
        const test = await parseHtmlTest(await selected.text());
        if (version !== current) return;
        if (locked && test.keys.length && existing.keys.length !== test.keys.length) {
          throw new Error('This test is locked. Choose a file with the same number of questions.');
        }
        html.cdSections = kind === 'Reading' ? test.sections ?? null : null;
        preview.readOnly = Boolean(html.cdSections);
        parsed = true;
        review.hidden = false;
        const answers = locked ? existing.keys : test.keys;
        preview.value = test.prompt;
        countInput.value = answers.length || '';
        countInput.readOnly = locked || Boolean(html.cdSections);
        countInput.disabled = false;
        resizeAnswers();
        answers.forEach((answer, index) => { answerList.children[index].querySelector('input').value = answer; });
        const missing = answers.filter(answer => !answer.trim()).length;
        status.textContent = !answers.length ? 'Enter the question count and answer key below.' :
          answers.length + ' questions detected. ' + (missing ? 'Enter the ' + missing +
          ' missing answers below.' : 'Review the answer key before publishing.') +
          (html.cdSections ? ' Passages and question groups will open in the CD Reading view.' : '');
        if (source.isConnected && source.value === 'html' && selector.value === kind && !selector.form.elements.title.value.trim()) {
          selector.form.elements.title.value = test.title.slice(0, 180);
        }
      } catch (error) {
        if (version === current) status.textContent = error.message || 'Unable to read this HTML file.';
      } finally {
        if (version === current) showSource();
      }
    };
    if (kind === 'Reading' && !locked) {
      let request;
      let tests = [];
      let autoTitle = '';
      const selectTest = () => {
        const test = tests[Number(pdfPicker.value)];
        if (!test) return;
        pdf.cdSections = test.sections;
        manual.value = test.keys.join('\n');
        const titleField = selector.form.elements.title;
        if (!titleField.value.trim() || titleField.value === autoTitle) titleField.value = autoTitle = test.title;
        const missing = test.keys.filter(key => !key.trim()).length;
        pdfStatus.textContent = 'CD Reading · ' + test.keys.length + ' questions detected. ' +
          (missing ? 'Fill the ' + missing + ' missing answers and check the key before publishing.' :
            'Check the extracted answer key before publishing.');
      };
      pdfPicker.onchange = selectTest;
      pdf.onchange = async () => {
        request?.abort();
        const selected = pdf.files[0];
        const controller = new AbortController();
        request = controller;
        if (pdf.cdSections) manual.value = '';
        pdf.cdSections = null;
        pdf.parsing = Boolean(selected);
        pdfPicker.replaceChildren();
        pdfPicker.parentElement.hidden = true;
        pdfStatus.textContent = selected ? 'Checking PDF for passages and questions…' : '';
        updatePublish();
        if (!selected) return;
        try {
          const { extractReadingTests } = await import('./reading-pdf.js');
          tests = await extractReadingTests(selected, (done, total) => {
            if (!controller.signal.aborted) pdfStatus.textContent = 'Reading PDF: ' + done + ' of ' + total + ' pages…';
          }, controller.signal);
          if (controller.signal.aborted) return;
          tests.forEach((test, i) => pdfPicker.add(new Option(test.title, String(i))));
          pdfPicker.parentElement.hidden = tests.length < 2;
          selectTest();
        } catch (error) {
          if (!controller.signal.aborted) {
            pdfStatus.textContent = error.message + ' You can still publish this as a regular PDF assignment with a manual answer key.';
          }
        } finally {
          if (!controller.signal.aborted) {
            pdf.parsing = false;
            updatePublish();
          }
        }
      };
      modal.addEventListener('close', () => request?.abort(), { once: true });
    }
    showSource();
  }
  function renderFields() {
    const kind = selector.value;
    if (previousKind) drafts.set(previousKind, [...fields.childNodes]);
    previousKind = kind;
    if (drafts.has(kind)) {
      fields.replaceChildren(...drafts.get(kind));
      updatePublish();
      return;
    }
    const sameKind = existing?.kind === kind;
    const general = sameKind && existing.level === 'General';
    const hasAudio = sameKind && existing.hasAudio;
    fields.innerHTML = ['Listening', 'Reading'].includes(kind)
      ? '<label>Test material<select data-source>' + (sameKind ? '<option value="keep">Keep current material</option>' : '') +
        '<option value="pdf">PDF file</option><option value="html">HTML file</option></select></label>' +
        '<div><label>Assignment PDF<input name="pdf" type="file" accept=".pdf,application/pdf" required></label>' +
        (kind === 'Reading' ? '<p class="help" data-pdf-reading-status role="status"></p>' +
          '<label hidden>Reading test<select data-pdf-reading-test></select></label>' : '') + '</div>' +
        '<div data-html-section hidden><label>Test HTML<input type="file" data-html-file accept=".html,.htm,text/html" required></label>' +
        '<p class="help" role="status"></p><div data-html-review hidden><details><summary>Preview imported text</summary>' +
        '<textarea data-html-preview aria-label="Imported test text" rows="7" maxlength="40000"></textarea></details>' +
        '<label>Number of questions<input data-html-count type="number" min="1" max="40" step="1" required></label><div class="answer-grid" data-html-answers></div></div></div>' +
        (kind === 'Listening' ? '<label>' + (hasAudio ? 'Replace listening audio (optional)' : 'Listening audio') +
          '<input name="audio" type="file" accept="audio/*"' + (hasAudio ? '' : ' required') + '></label>' +
          '<p data-listening-upload-progress class="help" role="status"></p>' :
          '<label>Reading test type<select name="level"' + (locked ? ' disabled' : '') +
          '><option value="Academic">Academic</option><option value="General"' + (general ? ' selected' : '') +
          '>General Training</option></select></label>') +
        '<div><label>Answer key<textarea name="keys" required placeholder="One answer per line"' + (locked ? ' readonly' : '') + '>' +
        (sameKind ? esc(existing.keys.join('\n')) : '') + '</textarea></label></div>' +
        (kind === 'Listening' && adminListeningAudioLimit
          ? '<p class="help">Listening audio: up to ' + adminListeningAudioLimit / 1048576 +
            ' MB. Assignment PDF: up to ' + adminUploadLimit / 1048576 + ' MB.</p>'
          : adminUploadLimit < 10 * 1024 * 1024
            ? '<p class="help">Attachments must be at most ' + adminUploadLimit / 1048576 + ' MB.</p>' : '') +
        '<p class="help">Use one answer per line. Blank lines are ignored. Separate alternatives with / (with spaces, e.g. 8 / eight) or |. An estimated IELTS band is available for 40-question assignments.</p>'
      : '<label>Prompt and instructions<textarea name="prompt" required maxlength="40000">' +
        (sameKind ? esc(existing.prompt) : '') + '</textarea></label>';
    bindSource(kind);
    updatePublish();
  }
  selector.onchange = renderFields;
  renderFields();
  bindForm(modal, async values => {
    const form = Object.fromEntries(values);
    form.kind = selector.value;
    if (fields.querySelector('[data-source]')?.value === 'html') {
      const answers = [...fields.querySelectorAll('[data-html-answer]:enabled')].map(input => input.value.trim());
      const prompt = fields.querySelector('[data-html-preview]').value;
      if (!prompt || !answers.length || answers.some(answer => !answer.split('|').some(value => value.trim()))) {
        throw new Error('Review the HTML file and enter an answer for each question.');
      }
      form.keys = answers.join('\n');
      const sections = fields.querySelector('[data-html-section]').cdSections;
      if (sections) form.cd = sections;
      else { form.htmlPrompt = prompt; form.htmlQuestionCount = answers.length; }
    }
    if (form.kind === 'Reading' && fields.querySelector('[data-source]')?.value === 'pdf') {
      const pdf = fields.querySelector('[name=pdf]');
      if (pdf.parsing) throw new Error('Wait until the Reading PDF has been checked.');
      if (pdf.cdSections) {
        form.cd = pdf.cdSections;
        delete form.pdf;
      }
    }
    if (locked && existing.level) form.level = existing.level;
    const stageAudio = form.kind === 'Listening' && adminListeningAudioLimit > 0 && form.audio?.size > 0;
    if (!stageAudio && adminUploadLimit < 10 * 1024 * 1024 && (form.pdf?.size || 0) + (form.audio?.size || 0) > adminUploadLimit) {
      throw new Error('The PDF and audio together must be at most ' + (adminUploadLimit / 1048576) + ' MB.');
    }
    saving = true;
    updatePublish();
    try {
      form.pdf = await upload(form.pdf, adminUploadLimit);
      if (stageAudio) {
        form.audioUpload = await uploadListeningAudio(form.audio, fields.querySelector('[data-listening-upload-progress]'), listeningDraft);
        delete form.audio;
      } else form.audio = await upload(form.audio, adminUploadLimit);
      await api(existing ? 'admin/assignments/' + existing.id + '/edit' : 'admin/assignments', form);
      modal.close();
      await showAdminAssignments(existing ? 'Assignment updated.' : 'Assignment published.');
    } finally {
      saving = false;
      const progress = fields.querySelector('[data-listening-upload-progress]');
      if (progress) progress.textContent = '';
      updatePublish();
    }
  });
}

function importCdReading() {
  let tests = [];
  let filename = '';
  let selectedIndex = 0;
  let readRequest;
  const published = new Set();
  const progress = document.createElement('p');
  progress.className = 'help';
  progress.setAttribute('role', 'status');

  function showPicker(message = '') {
    openModal('Import CD Reading', '<form><label>' + (tests.length ? 'Replace Reading PDF' : 'Reading PDF') + '<input type="file" name="pdf" accept=".pdf,application/pdf" aria-describedby="pdf-import-help"></label>' +
      '<p class="help" id="pdf-import-help">Choose an IELTS Reading PDF with selectable text, up to 30 MB. Select a detected test and check the answers before publishing.</p>' +
      '<label>Test<select name="test" aria-label="Test" required></select></label>' + submitButton('Review test') + '</form>');
    const input = modal.querySelector('[name=pdf]');
    const picker = modal.querySelector('[name=test]');
    const review = modal.querySelector('[type=submit]');
    const alert = modal.querySelector('[role=alert]');
    input.closest('label').after(progress);
    progress.textContent = message || (tests.length ? tests.length + ' tests found in ' + filename + '.' : '');

    function listTests() {
      review.disabled = picker.disabled = !tests.length;
      picker.innerHTML = tests.length ? tests.map((test, index) =>
        '<option value="' + index + '"' + (published.has(index) ? ' disabled' : '') + '>' + esc(test.title) +
        (published.has(index) ? ' (published)' : '') + '</option>').join('') :
        '<option value="">Choose a Reading PDF first</option>';
      if (tests.length) picker.value = String(selectedIndex);
    }
    listTests();
    input.onchange = async () => {
      readRequest?.abort();
      const request = new AbortController();
      readRequest = request;
      tests = [];
      selectedIndex = 0;
      published.clear();
      listTests();
      alert.textContent = '';
      const file = input.files[0];
      progress.textContent = '';
      if (!file) return;
      filename = file.name;
      progress.textContent = 'Opening PDF…';
      try {
        const { extractReadingTests } = await import('./reading-pdf.js');
        const extracted = await extractReadingTests(file, (page, total) => {
          if (!request.signal.aborted && input.isConnected && modal.open) progress.textContent = 'Reading pages ' + page + ' / ' + total + '…';
        }, request.signal);
        if (request.signal.aborted || !input.isConnected || !modal.open) return;
        tests = extracted;
        progress.textContent = tests.length + (tests.length === 1 ? ' test found in ' : ' tests found in ') + filename + '.';
        listTests();
      } catch (error) {
        if (request.signal.aborted || !input.isConnected || !modal.open) return;
        progress.textContent = '';
        alert.textContent = error.name === 'PasswordException' ? 'Unlock the PDF and upload it again.' : error.message;
      }
    };
    bindForm(modal, values => {
      selectedIndex = Number(values.get('test'));
      const test = tests[selectedIndex];
      if (!test || published.has(selectedIndex)) return;
      editCdReading({ ...test, cd: test.sections }, showPicker, async () => {
        published.add(selectedIndex);
        try {
          await showAdminAssignments('Assignment published.');
        } catch (error) {
          showError(error, app);
        }
        if (readRoute().page !== 'admin' || !modal.open) return;
        const remaining = tests.findIndex((_, index) => !published.has(index));
        if (remaining !== -1) {
          selectedIndex = remaining;
          showPicker('Assignment published. Choose another test from ' + filename + ', or close this window.');
        } else modal.close();
      });
    });
  }

  showPicker();
  modal.addEventListener('close', () => readRequest?.abort(), { once: true });
}

function readingDiagram(group) {
  return group.diagram === 'fragrance-sampling'
    ? '<img class="cd-source-diagram" src="/fragrance-sampling.jpg" alt="Probe syringe above sample flowers inside a flask. Label 24 points to a space inside the flask. Air is pumped through 25 to collect fragrance. Label 26 points to a part made of silicone rubber.">'
    : '';
}

function editCdReading(test, backToTests, onPublish) {
  const locked = Boolean(test.gradingLocked || test.submissionCount);
  const notes = Array.isArray(test.review) ? test.review : [];
  let answerIndex = 0;
  const details = test.cd.map((section, sectionIndex) => '<details class="cd-editor"><summary>Passage ' +
    (sectionIndex + 1) + ' · ' + esc(section.title) + '</summary><label>Passage title<input name="title-' + sectionIndex + '" required maxlength="180" value="' +
    esc(section.title) + '"></label><label>Reading passage<textarea name="passage-' + sectionIndex + '" required maxlength="40000">' +
    esc(section.passage) + '</textarea></label>' + section.groups.map((group, groupIndex) => {
      const name = sectionIndex + '-' + groupIndex;
      return '<label>Questions ' + group.numbers.map(esc).join(', ') + '<textarea name="group-' + name + '" required maxlength="18000">' +
        esc(group.text) + '</textarea></label>' + readingDiagram(group) + '<label>Choices (separate with |)<input name="choices-' + name + '"' + (locked ? ' readonly' : '') + ' value="' +
        esc(Array.isArray(group.choices) ? group.choices.join(' | ') : '') + '"></label><div class="answer-grid">' + group.numbers.map(number => {
          const index = answerIndex++;
          return '<label>Answer ' + esc(number) + '<input name="key-' + index + '" required' + (locked ? ' readonly' : '') +
            ' value="' + esc(test.keys[index]) + '"></label>';
        }).join('') + '</div>';
    }).join('') + '</details>').join('');
  openModal(test.id ? 'Edit CD Reading' : 'Review CD Reading', '<form><label>Title<input name="title" required maxlength="180" value="' +
    esc(test.title) + '"></label><label>Due date<input name="due" type="date" value="' + esc(test.due) + '"></label>' +
    (locked ? '<p class="help">The answer key and choices are locked because a student has started or submitted this test.</p>' : '') +
    (notes.length ? '<div class="notice"><strong>Check the source before publishing</strong><ul>' + notes.map(note => '<li>' + esc(note) + '</li>').join('') + '</ul></div>' : '') +
    details + (!test.id ? '<label class="cd-confirm"><input type="checkbox" required> I have reviewed the passages, questions, and answer key.</label>' : '') +
    submitButton(test.id ? 'Save changes' : 'Publish assignment') + '</form>' +
    (backToTests ? '<button type="button" class="btn light cd-back-to-tests">Back to PDF tests</button>' : ''), true);
  modal.classList.add('admin-cd-editor');
  const back = modal.querySelector('.cd-back-to-tests');
  if (back) back.onclick = () => {
    if (!confirmDialogClose || confirmDialogClose()) backToTests();
  };
  let dirty = false;
  let saving = false;
  modal.querySelector('form').addEventListener('input', () => { dirty = true; });
  confirmDialogClose = () => !saving && (!dirty || window.confirm('Discard unsaved changes to this test?'));
  // Open a collapsed section if one of its required fields fails browser validation.
  modal.querySelector('form').addEventListener('invalid', event => {
    const section = event.target.closest('details');
    if (section) section.open = true;
  }, true);
  bindForm(modal, async values => {
    const cd = test.cd.map((section, sectionIndex) => ({
      title: values.get('title-' + sectionIndex), passage: values.get('passage-' + sectionIndex),
      groups: section.groups.map((group, groupIndex) => {
        const name = sectionIndex + '-' + groupIndex;
        return { ...group, text: values.get('group-' + name),
          choices: String(values.get('choices-' + name)).split('|').map(choice => choice.trim()).filter(Boolean) };
      })
    }));
    const keys = test.keys.map((_, index) => values.get('key-' + index)).join('\n');
    saving = true;
    if (back) back.disabled = true;
    try {
      await api(test.id ? 'admin/assignments/' + test.id + '/edit' : 'admin/assignments',
        { kind: 'Reading', level: test.level, title: values.get('title'), due: values.get('due'), keys, cd });
      if (onPublish) await onPublish();
      else {
        modal.close();
        await showAdminAssignments(test.id ? 'Assignment updated.' : 'Assignment published.');
      }
    } finally {
      saving = false;
      if (back) back.disabled = false;
    }
  });
}

function deleteAssignment(assignment) {
  openModal('Delete assignment', '<form><p>Delete <strong>' + esc(assignment.title) + '</strong> and all of its submissions? This is permanent.</p>' +
    '<div class="admin-actions">' + action('close', 'Cancel') +
    '<button type="submit" class="btn accent">Delete assignment</button></div>' + errorLine + '</form>');
  bindForm(modal, async () => {
    await api('admin/assignments/' + assignment.id + '/delete', {});
    modal.close();
    await showAdminAssignments('Assignment deleted.');
  });
}

async function manageDemoStudent() {
  const { email, exists } = await api('admin/demo-student');
  if (readRoute().page !== 'admin') return;
  const details = '<p>Email: <strong>' + esc(email) + '</strong></p>';
  if (exists) {
    openModal('Demo student ready', details + '<p class="help">Use this email and the password you chose on the regular sign-in page.</p>' +
      '<a class="btn" href="/login" target="_blank" rel="noopener">Open sign in</a>');
    return;
  }
  openModal('Create a demo student', details + '<form>' +
    '<label>Demo password<input name="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></label>' +
    submitButton('Create demo student') + '</form>');
  bindForm(modal, async values => {
    await api('admin/demo-student', { password: values.get('password') });
    await manageDemoStudent();
  });
}

function changeAdminPassword() {
  openModal('Change admin password', '<form><label>Current password<input name="current" type="password" required autocomplete="current-password" maxlength="200"></label>' +
    '<label>New password<input name="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></label>' +
    '<label>Confirm new password<input name="confirmation" type="password" required minlength="12" maxlength="200" autocomplete="new-password"></label>' +
    submitButton('Save password') + '</form>');
  bindForm(modal, async values => {
    const { current, password, confirmation } = Object.fromEntries(values);
    if (password !== confirmation) throw new Error('The new passwords do not match.');
    await api('admin/password', { current, password });
    modal.close();
    await showAdminAssignments('Password changed. Other admin sessions were signed out.');
  });
}

function addStudent() {
  openModal('Invite a student', '<form><label>Full name<input name="name" required maxlength="100"></label>' +
    '<label>Student email<input name="email" type="email" required autocomplete="off"></label>' +
    submitButton('Generate invite code') + '</form>');
  bindForm(modal, async values => {
    const { email, code } = await api('invitations', Object.fromEntries(values));
    openModal('Invite code ready', '<p class="help">Share this code with ' + esc(email) +
      ' directly. It expires in 7 days and can only be used once.</p>' +
      '<label class="invite-code">Invite code<input readonly value="' + esc(code) + '"></label>');
    const input = modal.querySelector('input');
    input.focus();
    input.select();
  });
}

function openObjectiveExam(assignment, mode, section = null) {
  if (assignment.cd) return openCdReading(assignment, null, mode === 'practice' ? 'private-practice' : mode, section);
  return openListeningExam(assignment, {
    mode, section, userId: user.id, openModal, modal,
    api: async (path, values) => {
      const data = await api(path, values);
      if (path === 'assignments/' + assignment.id + '/timer' && values?.action === 'start' && data.mode === 'mock') {
        dashboard.startedAssignment = assignment.id;
        dashboard.readingAttempts = (dashboard.readingAttempts || [])
          .filter(attempt => attempt.assignment !== assignment.id).concat({ assignment: assignment.id, mode: 'mock' });
      }
      return data;
    },
    setCloseGuard: guard => { confirmDialogClose = guard; },
    onPracticeComplete: (_, range, answers) => api('assignments/' + assignment.id + '/practice-score', {
      start: range?.start ?? 0, end: range?.end ?? assignment.questions, answers
    }),
    onSubmitted: async () => {
      dashboard = await api('dashboard');
      navigate(assignment.fullMock ? pathsByPage.mocks : '/results/' + assignment.id + '/' + user.id, { replace: true });
    }
  });
}

function chooseExamMode(assignment) {
  const parts = assignment.cd
    ? assignment.cd.map((part, i) => ({ title: 'Passage ' + (i + 1) + ' · ' + part.title }))
    : listeningSections(assignment);
  const audio = assignment.kind === 'Listening';
  const choices = parts.map((part, index) => '<option value="' + index + '">' + esc(part.title) + '</option>').join('');
  openModal('Choose test mode', '<div class="exam-mode-picker"><p class="exam-mode-assignment">' +
    esc(assignment.title) + ' · ' + assignment.kind + ' · ' + assignment.questions + ' questions</p>' +
    '<div class="exam-mode-grid"><section class="exam-mode-card"><h3>Practice</h3>' +
    '<p>Pause the timer and work on one ' + (audio ? 'section' : 'passage') +
    ' or the entire test. Your score is private and does not submit the assignment.</p>' +
    (parts.length > 1 ? '<label>' + (audio ? 'Section' : 'Passage') +
    '<select data-practice-section><option value="">Entire test</option>' + choices + '</select></label>' : '') +
    '<button type="button" class="btn light" data-exam-mode="practice">Choose Practice</button></section>' +
    '<section class="exam-mode-card exam-mode-mock"><h3>Mock</h3><p>Take all ' + assignment.questions +
    ' questions in one timed attempt. The clock keeps running if you leave.' +
    (audio ? ' Play the recording once, with no pause or rewind.' : '') + '</p>' +
    '<p class="exam-mode-duration">' + (audio ? '32 min' : '60 min') + ' · No pause</p>' +
    '<button type="button" class="btn" data-exam-mode="mock">Choose Mock</button></section></div></div>');
  modal.querySelectorAll('[data-exam-mode]').forEach(button => {
    button.onclick = () => {
      const selected = modal.querySelector('[data-practice-section]')?.value;
      openObjectiveExam(assignment, button.dataset.examMode,
        button.dataset.examMode === 'practice' && selected ? Number(selected) : null);
    };
  });
}

function viewAssignment(a) {
  const result = dashboard.submissions.find(row => row.assignment === a.id);
  if (!teacher() && !result && hasExamMode(a)) {
    const existing = dashboard.readingAttempts?.find(attempt => attempt.assignment === a.id);
    if (a.fullMock || existing?.mode === 'mock') return openObjectiveExam(a, 'mock');
    if (a.cd && existing?.mode === 'practice') return openCdReading(a, null, 'practice');
    return chooseExamMode(a);
  }
  if (a.cd && !teacher()) return openCdReading(a, result);
  const media = (a.hasPdf ? '<a href="/api/assignments/' + a.id + '/pdf" target="_blank" rel="noopener">Open PDF ↗</a>' : '') +
    (a.hasAudio ? '<audio controls preload="none" src="/api/assignments/' + a.id + '/audio"></audio>' : '');
  const questions = Array.from({ length: a.questions }, (_, i) => '<label>' + (i + 1) + '. Answer<input name="a' + i + '" maxlength="500"></label>').join('');
  const response = a.questions ? '<div class="answer-grid">' + questions + '</div>'
    : a.kind === 'Speaking' ? '<label>Audio response<input name="audio" type="file" accept="audio/mpeg,audio/mp4,audio/wav,audio/x-wav,audio/ogg,audio/webm,audio/aac,audio/flac" aria-describedby="audio-guidance" required></label>' +
      '<p class="help" id="audio-guidance">Choose an audio file such as MP3, M4A, or WAV. Maximum ' + maxUpload / 1048576 + ' MB.</p>'
    : '<label>Writing response<textarea name="response" required maxlength="40000" aria-describedby="word-count"></textarea></label>' +
      '<p class="help" id="word-count">0 words</p>';
  openModal(a.title, '<span class="pill">' + a.kind + (a.due ? ' · ' + esc(a.due) : '') + '</span>' +
    (a.cd ? '<p class="help">Computer-delivered Reading · ' + a.questions + ' questions</p>' : '') +
    (a.fullMock && !result ? '<p class="notice" data-mock-clock>Loading timed section…</p>' : '') +
    (a.prompt ? '<div class="prompt">' + esc(a.prompt) + '</div>' : '') + (media ? '<div class="media">' + media + '</div>' : '') +
    (teacher() ? (a.questions ? '<div class="notice"><strong>Answer key</strong><ol>' + a.keys.map(key => '<li>' + esc(key) + '</li>').join('') + '</ol></div>' : '') :
      result ? '<div class="notice">' + esc(score(result, a)) + '</div>' + link('/results/' + a.id + '/' + user.id, 'View result') :
        '<form>' + response + submitButton('Submit assignment') + '</form>'));
  const writing = modal.querySelector('textarea[name=response]');
  writing?.addEventListener('input', () => {
    const count = writing.value.trim().split(/\s+/).filter(Boolean).length;
    modal.querySelector('#word-count').textContent = count + (count === 1 ? ' word' : ' words');
  });
  if (!teacher() && !result) bindForm(modal, async values => {
    const form = a.questions ? { answers: Array.from({ length: a.questions }, (_, i) => values.get('a' + i)) }
      : a.kind === 'Speaking' ? { audio: await upload(values.get('audio')) } : { response: values.get('response') };
    if (form.answers && !confirmAnswers(form.answers)) return;
    await api('assignments/' + a.id + '/submit', form);
    if (a.fullMock) {
      dashboard = await api('dashboard');
      navigate(pathsByPage.mocks, { replace: true });
    } else await refresh();
  });
  if (a.fullMock && !result) void bindMockSection(a).catch(error => showError(error, modal));
}

async function bindMockSection(assignment) {
  const form = modal.querySelector('form');
  const clock = modal.querySelector('[data-mock-clock]');
  const endpoint = 'assignments/' + assignment.id;
  const fields = [...form.querySelectorAll('input,textarea')];
  form.inert = true;
  const state = await api(endpoint + '/mock-stage', { action: 'status' });
  if (!form.isConnected || !modal.open) return;
  if (assignment.questions) fields.forEach((field, index) => { field.value = state.draft.answers?.[index] || ''; });
  else if (assignment.kind === 'Writing') fields[0].value = state.draft.response || '';
  const deadline = performance.now() + state.remaining;
  let pending = false;
  let nextDraft;
  form.addEventListener('input', () => {
    if (assignment.kind === 'Speaking') return;
    nextDraft = assignment.questions ? { answers: fields.map(field => field.value) } : { response: fields[0].value };
    if (pending) return;
    pending = true;
    void (async () => {
      try {
        while (nextDraft) {
          const draft = nextDraft;
          nextDraft = undefined;
          await api(endpoint + '/mock-stage', { action: 'save', ...draft });
        }
      } catch (error) {
        if (form.isConnected && performance.now() < deadline) showError(error, modal);
      } finally {
        pending = false;
      }
    })();
  });
  form.inert = false;
  function tick() {
    if (!form.isConnected || !modal.open) return;
    const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    clock.textContent = 'Time remaining · ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (seconds) setTimeout(tick, 250);
    else {
      form.inert = true;
      clock.textContent = 'Time is up.';
      const finish = document.createElement('button');
      finish.type = 'button';
      finish.className = 'btn accent';
      finish.textContent = 'Finalize section';
      clock.after(finish);
      finish.onclick = async () => {
        finish.disabled = true;
        try {
          await api(endpoint + '/submit', {});
          dashboard = await api('dashboard');
          navigate(pathsByPage.mocks, { replace: true });
        } catch (error) {
          if (form.isConnected) showError(error, modal);
          finish.disabled = false;
        }
      };
      finish.click();
    }
  }
  tick();
}

function confirmAnswers(answers) {
  const answered = answers.filter(value => value?.trim()).length;
  return window.confirm('You answered ' + answered + ' of ' + answers.length +
    ' questions. Your answers and score will be final. Submit this attempt?');
}

function cdAnswerControl(group, number, field, options) {
  const name = 'cd-answer-' + field;
  const label = 'Answer ' + number;
  if (options) return '<fieldset class="cd-choice-set cd-long-options" aria-label="' + label + '">' +
    options.map(option => '<label><input type="radio" name="' + name + '" value="' + esc(option.value) +
      '"><span class="cd-option-letter">' + esc(option.value) + '</span><span>' + esc(option.text) + '</span></label>').join('') + '</fieldset>';
  if (group.choices.includes('NOT GIVEN')) {
    return '<fieldset class="cd-choice-set" aria-label="' + label + '">' + group.choices.map(choice =>
      '<label><input type="radio" name="' + name + '" value="' + esc(choice) + '"><span>' +
      esc(choice === 'NOT GIVEN' ? 'Not Given' : choice[0] + choice.slice(1).toLowerCase()) + '</span></label>'
    ).join('') + '</fieldset>';
  }
  if (group.choices.length) return '<select class="cd-answer-field" name="' + name + '" aria-label="' + label +
    '"><option value="">Select an answer</option>' + group.choices.map(choice => '<option>' + esc(choice) + '</option>').join('') + '</select>';
  return '<input class="cd-answer-field" name="' + name + '" aria-label="' + label +
    '" maxlength="500" autocomplete="off" placeholder="Type your answer">';
}

function cdAnswerReview(check) {
  if (!check) return '<p class="help">Answer details unavailable.</p>';
  const status = check.answer?.trim() ? (check.correct ? 'Correct' : 'Incorrect') : 'Unanswered';
  return '<div class="cd-answer-review"><span class="pill' + (check.correct ? '' : ' pending') + '">' + status + '</span>' +
    '<dl><div><dt>' + (teacher() ? 'Student answer' : 'Your answer') + '</dt><dd>' + esc(check.answer || '—') + '</dd></div>' +
    '<div><dt>Correct answer</dt><dd>' + esc(check.key) + '</dd></div></dl></div>';
}

function renderCdGroup(group, offset, checks) {
  const answer = (number, index, options) => checks
    ? cdAnswerReview(checks.get(number))
    : cdAnswerControl(group, number, offset + index, options);
  const layout = !checks && inlineReadingGroup(group);
  if (layout) {
    const inline = part => {
      const attrs = ' name="cd-answer-' + (offset + part.index) + '" aria-label="Answer ' + part.number + '"';
      return '<label class="cd-inline-answer" data-question="' + part.number + '"><span aria-hidden="true">' +
        part.number + '</span>' + (group.choices.length ? '<select' + attrs + '><option value="">Select</option>' +
          group.choices.map(choice => '<option>' + esc(choice) + '</option>').join('') + '</select>' :
          '<input' + attrs + ' maxlength="500" autocomplete="off">') + '</label>';
    };
    const lines = layout.rows.map(row => row.map(line => line.map(part => typeof part === 'string'
      ? esc(part) : inline(part)).join('')).join(layout.flow ? ' ' : '<br>'));
    const rows = layout.flow
      ? '<div class="cd-flow">' + lines.map(line => '<div class="cd-flow-step">' + line + '</div>').join('') + '</div>'
      : '<div class="cd-inline-copy">' + lines.map(line => '<div>' + line + '</div>').join('') + '</div>';
    return '<div class="cd-question-group cd-inline-group">' +
      (layout.label ? '<h3 class="cd-question-heading">' + esc(layout.label) + '</h3>' : '') +
      (layout.instructions.length ? '<div class="cd-inline-instructions">' +
        layout.instructions.map(line => '<p>' + esc(line) + '</p>').join('') + '</div>' : '') +
      (layout.title ? '<h4 class="cd-flow-title">' + esc(layout.title) + '</h4>' : '') +
      readingDiagram(group) + rows + '</div>';
  }
  const anchor = /(?:\[|\()?\b(\d{1,2})(?:\]|\))?[ \t]*(?:_{3,}|[.…]{3,})|^(\d{1,2})[.)]?[ \t]+(?=\S)/gm;
  const matches = [];
  let next = 0;
  if (!group.unordered) {
    for (const match of group.text.matchAll(anchor)) {
      const number = Number(match[1] || match[2]);
      const index = group.numbers.indexOf(number, next);
      if (index === -1) continue;
      matches.push({ match, number, index });
      next = index + 1;
    }
  }
  const prompt = (text, className) => {
    const copy = withoutAnswerMarkers(text, group.numbers).trimEnd().trimStart();
    return copy ? '<div class="' + className + '">' + esc(copy) + '</div>' : '';
  };
  const rows = matches.map(({ match, number, index }, i) => {
    const body = group.text.slice(match.index + match[0].length, matches[i + 1]?.match.index);
    const multiple = !checks && !match[1] && readingRowOptions(body, group.choices);
    return '<div class="cd-question-row" tabindex="-1" data-question="' + number + '"><span class="cd-question-number">' + number + '</span><div>' +
      (match[1] ? '<span class="cd-blank">Blank ' + number + '</span>' : prompt(multiple?.prompt ?? body, 'cd-question-text')) +
      answer(number, index, multiple?.options) + (match[1] ? prompt(body, 'cd-question-text cd-continuation') : '') + '</div></div>';
  });
  const remaining = group.numbers.flatMap((number, index) => matches.some(item => item.index === index) ? [] :
    ['<div class="cd-question-row" tabindex="-1" data-question="' + number + '"><span class="cd-question-number">' + number + '</span><div>' +
      answer(number, index) + '</div></div>']);
  return '<div class="cd-question-group">' +
    prompt(group.text.slice(0, matches.length ? matches[0].match.index : group.text.length), 'cd-group-instructions') +
    readingDiagram(group) + rows.join('') + remaining.join('') + '</div>';
}

const readingHighlights = ['Yellow', 'Light blue', 'Green', 'Red', 'Pink'];

function bindReadingHighlights(form) {
  const palette = form.querySelector('.cd-highlight-palette');
  let selectedRange;
  const events = new AbortController();
  const options = { signal: events.signal };
  const hide = () => {
    palette.hidden = true;
    selectedRange = undefined;
  };
  function show() {
    if (!modal.open || form.matches('.cd-timer-idle,.cd-timer-paused') || palette.contains(document.activeElement)) return;
    const copy = form.querySelector('.cd-part:not([hidden]) .cd-passage-copy');
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim() ||
        !copy?.contains(selection.anchorNode) || !copy.contains(selection.focusNode)) return hide();
    selectedRange = selection.getRangeAt(0).cloneRange();
    const bounds = selectedRange.getBoundingClientRect();
    const first = selectedRange.getClientRects()[0] || bounds;
    palette.hidden = false;
    const width = palette.offsetWidth;
    const height = palette.offsetHeight;
    palette.style.left = Math.max(8, Math.min(innerWidth - width - 8, first.left + first.width / 2 - width / 2)) + 'px';
    palette.style.top = Math.max(8, Math.min(innerHeight - height - 8,
      first.top >= height + 12 ? first.top - height - 8 : bounds.bottom + 8)) + 'px';
  }
  document.addEventListener('selectionchange', show, options);
  form.addEventListener('scroll', hide, { ...options, capture: true });
  window.addEventListener('resize', hide, options);
  palette.addEventListener('pointerdown', event => event.preventDefault());
  palette.addEventListener('click', event => {
    const button = event.target.closest('[data-highlight-color]');
    if (!button || !selectedRange || selectedRange.collapsed || !selectedRange.startContainer.isConnected) return;
    const mark = document.createElement('mark');
    mark.className = button.dataset.highlightColor;
    mark.append(selectedRange.extractContents());
    selectedRange.insertNode(mark);
    window.getSelection().removeAllRanges();
    if (event.detail === 0) mark.closest('.cd-passage').focus({ preventScroll: true });
    hide();
  });
  form.addEventListener('keydown', event => {
    if (palette.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (palette.contains(document.activeElement)) form.querySelector('.cd-part:not([hidden]) .cd-passage').focus();
      window.getSelection().removeAllRanges();
      hide();
    } else if (event.key === 'Tab' && !event.shiftKey && !palette.contains(document.activeElement)) {
      event.preventDefault();
      palette.querySelector('button').focus({ preventScroll: true });
    }
  });
  form.querySelector('[data-clear-highlight]').onclick = () => {
    const copy = form.querySelector('.cd-part:not([hidden]) .cd-passage-copy');
    copy.querySelectorAll('mark').forEach(mark => mark.replaceWith(...mark.childNodes));
    copy.normalize();
    window.getSelection().removeAllRanges();
    hide();
  };
  closeReadingTools = () => events.abort();
  return hide;
}

function openCdReading(assignment, result, mode = 'practice', scope = null) {
  const checks = result ? new Map((result.checks || []).map(check => [check.number, check])) : null;
  const summary = result ? '<div class="notice cd-score" role="status"><strong>Submitted score</strong><span>' +
    esc(score(result, assignment)) + (result.band === null ? '' : ' · ' + result.raw + ' / ' + assignment.questions) +
    '</span></div>' : '';
  let answerCount = 0;
  const partNumbers = [];
  const partIndices = mode === 'private-practice' && Number.isInteger(scope) && assignment.cd[scope]
    ? [scope] : assignment.cd.map((_, index) => index);
  const sections = partIndices.map((sourceIndex, index) => {
    const section = assignment.cd[sourceIndex];
    partNumbers.push(section.groups.flatMap(group => group.numbers));
    return '<section class="cd-part" ' + (index ? 'hidden' : '') + '>' +
      '<div class="cd-passage" tabindex="0" aria-label="Reading passage"><p class="cd-passage-number">Reading Passage ' +
      (sourceIndex + 1) + '</p><h3>' + esc(section.title) +
      '</h3><div class="cd-passage-copy">' + passageParagraphs(section.passage).map(paragraph =>
        '<p>' + esc(paragraph) + '</p>').join('') + '</div></div>' +
      '<div class="cd-questions" tabindex="0" aria-label="Questions">' + section.groups.map(group => {
        const markup = renderCdGroup(group, answerCount, checks);
        answerCount += group.numbers.length;
        return markup;
      }).join('') + '</div></section>';
  }).join('');
  let answerIndex = 0;
  const parts = partNumbers.map((numbers, index) => '<div class="cd-nav-part">' +
    '<button type="button" class="cd-part-link" data-cd-part="' + index + '">Part ' + (partIndices[index] + 1) +
    ' <span data-cd-count>0 of ' + numbers.length + '</span></button>' +
    '<div class="cd-number-strip" aria-label="Part ' + (partIndices[index] + 1) + ' questions">' +
    numbers.map(number => '<button type="button" class="cd-number" data-cd-number="' + number +
      '" data-answer-index="' + answerIndex++ + '" aria-label="Question ' + number + '">' + number + '</button>').join('') +
    '</div></div>').join('');
  const tag = result ? 'div' : 'form';
  const timer = result ? '' : '<div class="cd-timer"><span class="cd-time"><strong data-reading-time>—</strong><span>remaining</span></span>' +
    '<button type="button" class="btn light" data-reading-pause>Start or reopen test</button></div>';
  const readingStatus = result ? '' : '<div class="cd-reading-status" data-reading-status role="status"></div>';
  const jump = '<nav class="cd-jump" aria-label="Jump within passage">' +
    '<button type="button" class="btn light" data-cd-jump="passage">Read passage</button>' +
    '<button type="button" class="btn light" data-cd-jump="questions">Go to questions</button></nav>';
  const palette = '<div class="cd-highlight-palette" role="group" aria-label="Highlight color" hidden>' +
    readingHighlights.map((name, index) => '<button type="button" class="cd-color-' + index + '" data-highlight-color="cd-color-' +
      index + '" aria-label="Highlight ' + name.toLowerCase() + '" title="' + name + '"></button>').join('') + '</div>';
  openModal(assignment.title, '<' + tag + ' class="cd-test">' +
    '<header class="cd-test-bar"><div class="cd-exam-brand"><strong>Walker IELTS</strong><h2 class="cd-exam-title">' +
    esc(assignment.title) + '</h2></div>' + timer +
    '<div class="cd-header-actions"><details class="cd-settings cd-tools"><summary>Settings</summary>' +
    '<div class="cd-utility"><label>Text size<select name="text-size"><option value="standard">Standard</option><option value="large">Large</option></select></label>' +
    '<button type="button" class="btn light" data-clear-highlight>Clear highlights</button></div></details>' +
    '<button type="button" class="modal-close" data-action="close" aria-label="Close">' + icon('close', 18) +
    '</button></div></header>' + readingStatus + summary +
    '<div class="cd-part-strip"><strong data-active-reading-part></strong><span data-reading-range></span></div>' +
    jump + sections +
    '<footer class="cd-exam-footer"><div class="cd-navigation"><nav class="cd-parts" aria-label="Parts and questions">' + parts +
    '</nav><div class="cd-part-arrows"><button type="button" class="btn light" data-cd-step="-1" aria-label="Previous part" title="Previous part">' +
    icon('next', 16) + '</button><button type="button" class="btn light" data-cd-step="1" aria-label="Next part" title="Next part">' +
    icon('next', 16) + '</button></div></div>' +
    (result ? '' : '<div class="cd-submit"><span class="cd-progress" role="status">0 / ' + answerCount + ' answered</span>' +
      submitButton('Submit assignment') + '</div>') + '</footer>' + palette + '</' + tag + '>', true);
  modal.classList.add('cd-exam');
  const form = modal.querySelector('.cd-test');
  modal.querySelector('.headline').remove();
  form.querySelector('.cd-exam-title').id = 'modal-title';
  const panels = [...form.querySelectorAll('.cd-part')];
  const partLinks = [...form.querySelectorAll('[data-cd-part]')];
  const numberButtons = [...form.querySelectorAll('[data-cd-number]')];
  const steps = [...form.querySelectorAll('[data-cd-step]')];
  const hideHighlight = bindReadingHighlights(form);
  const settings = form.querySelector('.cd-settings');
  settings.querySelector('[data-clear-highlight]').addEventListener('click', () => settings.open = false);
  let activePart = 0;
  function select(part) {
    if (part < 0 || part >= panels.length) return;
    activePart = part;
    form.querySelector('[data-active-reading-part]').textContent = 'Part ' + (partIndices[part] + 1);
    const numbers = partNumbers[part];
    form.querySelector('[data-reading-range]').textContent = numbers.length === 1
      ? 'Read the passage and answer question ' + numbers[0] + '.'
      : 'Read the passage and answer questions ' + numbers[0] + '–' + numbers.at(-1) + '.';
    hideHighlight();
    window.getSelection().removeAllRanges();
    panels.forEach((panel, index) => { panel.hidden = index !== part; });
    partLinks.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === part));
      button.nextElementSibling.hidden = index !== part;
    });
    steps[0].disabled = part === 0;
    steps[1].disabled = part === panels.length - 1;
  }
  select(0);
  for (const button of partLinks) button.onclick = () => select(Number(button.dataset.cdPart));
  for (const button of steps) button.onclick = () => {
    select(activePart + Number(button.dataset.cdStep));
    if (button.disabled) partLinks[activePart].focus();
  };
  function jumpTo(target) {
    target.scrollIntoView({ block: 'start', inline: 'nearest' });
    target.focus({ preventScroll: true });
  }
  for (const button of form.querySelectorAll('[data-cd-jump]')) {
    button.onclick = () => jumpTo(panels[activePart].querySelector('.cd-' + button.dataset.cdJump));
  }
  function setCurrent(number) {
    for (const button of numberButtons) {
      if (button.dataset.cdNumber === number) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
  }
  for (const button of numberButtons) button.onclick = () => {
    const number = button.dataset.cdNumber;
    const target = panels[activePart].querySelector('[data-question="' + number + '"]');
    if (target) jumpTo(target.matches('.cd-inline-answer') ? target.querySelector('input,select') : target);
    setCurrent(number);
  };
  form.addEventListener('focusin', event => {
    const row = event.target.closest('[data-question]');
    if (row) setCurrent(row.dataset.question);
  });
  const size = form.querySelector('[name=text-size]');
  size.value = readingTextSize();
  form.classList.toggle('cd-large', size.value === 'large');
  size.onchange = () => form.classList.toggle('cd-large', size.value === 'large');

  function updateNumbers(answers) {
    const answered = button => result ? checks.get(Number(button.dataset.cdNumber))?.answer : answers[Number(button.dataset.answerIndex)];
    for (const button of numberButtons) {
      const done = Boolean(answered(button)?.trim());
      button.classList.toggle('cd-answered', done);
      button.setAttribute('aria-label', 'Question ' + button.dataset.cdNumber + (done ? ', answered' : ', unanswered'));
    }
    partLinks.forEach((button, index) => {
      const count = [...button.nextElementSibling.children].filter(item => item.classList.contains('cd-answered')).length;
      button.querySelector('[data-cd-count]').textContent = count + ' of ' + partNumbers[index].length;
    });
  }
  updateNumbers([]);
  if (!result && mode === 'private-practice') {
    const single = Number.isInteger(scope) && assignment.cd[scope];
    const start = single ? assignment.cd.slice(0, scope).reduce((n, part) =>
      n + part.groups.reduce((count, group) => count + group.numbers.length, 0), 0) : 0;
    const end = start + answerCount;
    bindReadingPractice({
      form, assignmentId: assignment.id, userId: user.id, scope: single ? 'part-' + scope : 'all',
      answerCount, updateNumbers,
      score: answers => api('assignments/' + assignment.id + '/practice-score', {
        start, end, answers: Array.from({ length: assignment.questions }, (_, i) =>
          i >= start && i < end ? answers[i - start] : '')
      }),
      onError: error => showError(error, modal),
      onCloseGuard: guard => { confirmDialogClose = guard; }
    });
  } else if (!result) startReadingTimer(form, assignment, answerCount, updateNumbers, mode);
}

function startReadingTimer(form, assignment, answerCount, updateNumbers, mode) {
  const endpoint = 'assignments/' + assignment.id;
  const pause = form.querySelector('[data-reading-pause]');
  const clock = form.querySelector('[data-reading-time]');
  const status = form.querySelector('[data-reading-status]');
  const progress = form.querySelector('.cd-progress');
  const submit = form.querySelector('[type=submit]');
  const protectedAreas = form.querySelectorAll('.cd-jump,.cd-tools,.cd-navigation,.cd-part,.cd-highlight-palette');
  let state;
  let deadline;
  let busy = true;
  let expiredSubmissionStarted = false;
  let saveQueue = Promise.resolve();
  const active = () => form.isConnected && modal.open;
  const answers = () => {
    const data = new FormData(form);
    return Array.from({ length: answerCount }, (_, index) => data.get('cd-answer-' + index) || '');
  };
  const updateProgress = () => {
    const values = answers();
    progress.textContent = values.filter(answer => answer.trim()).length + ' / ' + answerCount + ' answered';
    updateNumbers(values);
  };

  async function finish() {
    await api(endpoint + '/submit', { answers: answers() });
    dashboard = await api('dashboard');
    if (active()) navigate('/results/' + assignment.id + '/' + user.id, { replace: true });
  }

  function draw() {
    const remaining = state ? (state.paused ? state.remaining : Math.max(0, deadline - performance.now())) : 3600000;
    const seconds = Math.ceil(remaining / 1000);
    clock.textContent = state ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '—';
    form.classList.toggle('cd-timer-paused', Boolean(state?.paused));
    form.classList.toggle('cd-timer-idle', !state);
    for (const area of protectedAreas) area.inert = !state || busy || state.paused || remaining === 0;
    const mock = (state?.mode || mode) === 'mock';
    pause.hidden = Boolean(state && mock);
    pause.textContent = !state ? (mock ? 'Start mock' : 'Start or reopen test') : state.paused ? 'Resume' : 'Pause';
    pause.disabled = busy || remaining === 0;
    submit.disabled = busy || !state || Boolean(state.paused);
    const message = remaining === 0 ? 'Time is up.' : state?.paused ? 'Test paused. Resume to continue.'
      : mock ? 'Mock mode · The timer cannot be paused.' : !state ? 'The timer runs until you pause or submit.' : '';
    if (status.textContent !== message) status.textContent = message;
    submit.textContent = remaining === 0 ? 'Submit saved answers' : 'Submit assignment';
    if (remaining === 0 && !busy && !expiredSubmissionStarted) {
      expiredSubmissionStarted = true;
      busy = true;
      submit.disabled = true;
      saveQueue.then(finish).catch(error => {
        busy = false;
        if (active()) {
          showError(error, modal);
          draw();
        }
      });
    }
  }

  function useState(next) {
    state = next;
    deadline = performance.now() + next.remaining;
  }

  const interval = setInterval(() => {
    if (active()) draw();
    else clearInterval(interval);
  }, 250);
  draw();
  confirmDialogClose = () => !busy && (!state || state.paused || window.confirm(state.mode === 'mock'
    ? 'The mock timer will keep running. Leave the test?'
    : 'The timer will keep running. To stop it, cancel and select Pause. Leave the test?'));

  function restoreAnswers(next) {
    useState(next);
    next.answers.slice(0, answerCount).forEach((value, index) => {
      for (const field of form.querySelectorAll('[name=cd-answer-' + index + ']')) {
        if (field.type === 'radio') field.checked = field.value === value;
        else field.value = value;
      }
    });
    updateProgress();
  }

  async function loadAttempt() {
    try {
      const { attempt } = await api(endpoint + '/timer', { action: 'status' });
      if (active() && attempt) restoreAnswers(attempt);
    } catch (error) {
      if (active()) showError(error, modal);
    } finally {
      busy = false;
      if (active()) draw();
    }
  }

  async function start() {
    busy = true;
    draw();
    try {
      const next = await api(endpoint + '/timer', { action: 'start', mode });
      if (!active()) return;
      dashboard.startedAssignment = assignment.id;
      dashboard.readingAttempts = [...(dashboard.readingAttempts || []), { assignment: assignment.id, mode: next.mode }];
      restoreAnswers(next);
    } catch (error) {
      if (active()) showError(error, modal);
    } finally {
      busy = false;
      if (active()) draw();
    }
  }

  let saving = false;
  let queuedAnswers;
  form.addEventListener('input', event => {
    if (!event.target.name.startsWith('cd-answer-') || busy || state?.paused) return;
    updateProgress();
    queuedAnswers = answers();
    if (saving) return;
    saving = true;
    saveQueue = (async () => {
      while (queuedAnswers) {
        const snapshot = queuedAnswers;
        queuedAnswers = null;
        try {
          await api(endpoint + '/timer', { action: 'save', answers: snapshot });
        } catch (error) {
          if (active()) showError(error, modal);
        }
      }
      saving = false;
    })();
  });
  loadAttempt();
  pause.onclick = async () => {
    if (busy || state?.mode === 'mock') return;
    if (!state) return start();
    const next = state.paused ? { action: 'resume' } : { action: 'pause', answers: answers() };
    busy = true;
    draw();
    try {
      await saveQueue;
      useState(await api(endpoint + '/timer', next));
    } catch (error) {
      if (active()) showError(error, modal);
    } finally {
      busy = false;
      if (active()) draw();
    }
  };
  bindForm(modal, async () => {
    if (busy || !state || state.paused || !confirmAnswers(answers())) return;
    busy = true;
    draw();
    try {
      await saveQueue;
      await finish();
    } finally {
      busy = false;
      if (active()) draw();
    }
  });
}

function viewResult(assignmentId, studentId) {
  const a = dashboard.assignments.find(item => item.id === assignmentId);
  const row = dashboard.submissions.find(item => item.assignment === assignmentId && item.student === studentId);
  const student = dashboard.students.find(item => item.id === studentId);
  if (!a || !row) return openModal('Result not found', '');
  if (a.cd) return openCdReading(a, row);
  const passage = a.kind === 'Reading' && (a.hasPdf || a.prompt)
    ? '<details class="cd-editor"><summary>Read the passage again</summary>' +
      (a.hasPdf ? '<a href="/api/assignments/' + a.id + '/pdf" target="_blank" rel="noopener">Open PDF ↗</a>' : '') +
      (a.prompt ? '<div class="prompt">' + esc(a.prompt) + '</div>' : '') + '</details>' : '';
  const route = 'submissions/' + assignmentId + '/' + studentId;
  const breakdown = row.criteria ? JSON.parse(row.criteria) : [];
  const answer = a.questions ? '<div class="cd-review"><table><caption>Answers</caption><thead><tr><th scope="col">Question</th>' +
    '<th scope="col">Submitted answer</th><th scope="col">Answer key</th><th scope="col">Result</th></tr></thead><tbody>' +
    (row.checks || []).map(check => '<tr><th scope="row">' + check.number + '</th><td>' + esc(check.answer || '—') +
      '</td><td>' + esc(check.key) + '</td><td><span class="pill ' + (check.correct ? '' : 'pending') + '">' +
      (check.correct ? 'Correct' : 'Incorrect') + '</span></td></tr>').join('') + '</tbody></table></div>'
    : row.hasAudio ? '<div class="media"><audio controls preload="none" src="/api/' + route + '/audio"></audio></div>'
    : '<div class="prompt">' + esc(row.response) + '</div>';
  const input = (label, name, value) => '<label>' + label + '<input type="number" min="0" max="9" step="0.5" required name="' + name + '" value="' + esc(value) + '"></label>';
  const review = a.questions ? '' : teacher() ? '<form>' +
    (a.kind === 'Writing' ? criteria.map((label, i) => input(label, 'c' + i, breakdown[i])).join('') : input('Speaking band', 'band', row.band)) +
    '<label>Feedback<textarea name="feedback" maxlength="10000">' + esc(row.feedback) + '</textarea></label>' + submitButton('Save review') + '</form>' :
    (breakdown.length ? '<ul>' + criteria.map((label, i) => '<li>' + label + ' · ' + breakdown[i] + '</li>').join('') + '</ul>' : '') +
    (row.feedback ? '<div class="prompt">' + esc(row.feedback) + '</div>' : '');
  openModal(a.title, '<p class="subhead">' + esc(student?.name || a.kind) + '</p><div class="notice">' + esc(score(row, a)) + (a.questions && row.band !== null ? ' · ' + row.raw + ' / ' + a.questions : '') + '</div>' + passage + answer + review);
  if (teacher() && !a.questions) bindForm(modal, async values => {
    const payload = { feedback: values.get('feedback') };
    if (a.kind === 'Writing') payload.criteria = criteria.map((_, i) => Number(values.get('c' + i)));
    else payload.band = Number(values.get('band'));
    await api(route + '/review', payload);
    await refresh();
  });
}

function studentProgress(id) {
  const student = dashboard.students.find(item => item.id === id);
  if (!student) return openModal('Student not found', '');
  const rows = dashboard.submissions.filter(item => item.student === id);
  const byAssignment = new Map(rows.map(row => [row.assignment, row]));
  const assignments = dashboard.assignments.map(a => {
    const row = byAssignment.get(a.id);
    return '<tr role="row"><th scope="row" role="rowheader">' + esc(a.title) + '</th>' +
      teacherCell('Result', row ? esc(score(row, a)) : 'Not submitted') +
      '<td role="cell">' + (row ? link('/results/' + a.id + '/' + id, 'Open', 'light') : '') + '</td></tr>';
  }).join('');
  openModal('Student progress', '<div class="teacher-progress-profile"><span class="avatar">' + initials(student.name) +
    '</span><div><strong>' + esc(student.name) + '</strong><p>' + rows.length + ' / ' + dashboard.assignments.length +
    ' submissions</p></div></div><h3>Assignments</h3>' +
    (assignments ? teacherTable('Student assignments', ['Assignment', 'Result'], assignments) : empty('No assignments yet.')));
}

async function handleAction(event) {
  const toolsMenu = app.querySelector('.admin-tools[open]');
  if (toolsMenu) {
    const inside = toolsMenu.contains(event.target);
    if (!inside || event.target.closest('button, a')) {
      if (inside) toolsMenu.querySelector('summary').focus();
      toolsMenu.open = false;
    }
  }
  const anchor = event.target.closest('a[data-route]');
  if (anchor && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    const route = readRoute(anchor.pathname);
    if (user && !dashboard && !['admin', 'landing', 'login'].includes(route.page)) {
      try {
        dashboard = await api('dashboard');
      } catch (error) {
        location.assign(anchor.href);
        return;
      }
    }
    const detail = Boolean(route.assignment || route.student || route.result);
    if (detail) detailTrigger = { path: anchor.pathname, from: location.pathname, skill: readRoute().skill };
    navigate(anchor.pathname + anchor.search, { detail });
    return;
  }
  const key = event.target.closest('[data-action]')?.dataset.action;
  try {
    if (key === 'logout') {
      await api('logout', {});
      user = null;
      dashboard = null;
      navigate('/login', { replace: true });
    }
    if (key === 'close' && (!confirmDialogClose || confirmDialogClose())) modal.close();
    if (key === 'register') register();
    if (key === 'signup') signup();
    if (key === 'verify-email') verifyEmail(modal.querySelector('[name=email]').value);
    if (key === 'join-class') joinClass();
    if (key === 'buy-pro') purchase();
    if (key?.startsWith('buy-item:')) purchase(Number(key.split(':')[1]));
    if (key?.startsWith('order-payment:')) {
      const order = dashboard.billing?.orders.find(item => item.id === Number(key.split(':')[1]));
      if (order?.status === 'initiated') showPayment(order);
    }
    if (key === 'admin-catalog') await openCatalogAdmin({ api, openModal, assignments: adminAssignments });
    if (key?.startsWith('start-pack:')) {
      await api('full-mocks/' + Number(key.split(':')[1]) + '/start', {});
      await refresh();
    }
    if (key?.startsWith('start-stage:')) {
      const [, pack, assignment] = key.split(':');
      const stage = await api('full-mocks/' + pack + '/stage', { assignmentId: Number(assignment) });
      dashboard = await api('dashboard');
      navigate((stage.kind === 'Reading' ? pathsByPage.mocks : pathsByPage.library) + '/' + assignment, { detail: true });
    }
    if (key === 'admin-create') editAssignment();
    if (key === 'admin-demo-student') await manageDemoStudent();
    if (key === 'admin-import-reading') importCdReading();
    if (key === 'admin-password') changeAdminPassword();
    if (key === 'admin-logout') {
      await api('admin/logout', {});
      adminAssignments = [];
      adminLogin();
    }
    if (key?.startsWith('admin-edit:') || key?.startsWith('admin-delete:')) {
      const assignment = adminAssignments.find(item => item.id === Number(key.split(':')[1]));
      if (assignment) {
        if (key.startsWith('admin-edit:')) editAssignment(assignment);
        else deleteAssignment(assignment);
      }
    }
    if (key === 'add-student') addStudent();
  } catch (error) {
    showError(error, modal.open ? modal : app);
  }
}

document.addEventListener('click', handleAction);
window.addEventListener('popstate', showRoute);
modal.addEventListener('cancel', event => {
  if (confirmDialogClose && !confirmDialogClose()) event.preventDefault();
});
modal.addEventListener('close', () => {
  if (modal.open) return;
  closeReadingTools?.();
  closeReadingTools = undefined;
  confirmDialogClose = undefined;
  if (!user) return;
  const route = readRoute();
  if (!route.assignment && !route.student && !route.result) return;
  if (history.state?.detail) history.back();
  else navigate(pathsByPage[route.page], { replace: true });
});
if (readRoute().page === 'landing') landing();
try {
  if (readRoute().page === 'admin') await loadAdmin();
  else {
    ({ user, demo, maxUpload, providers, oauthLink } = await api('session'));
    if (user && readRoute().page !== 'landing') await refresh();
    else if (readRoute().page !== 'landing' || user) showRoute();
  }
} catch (error) {
  if (readRoute().page !== 'landing') {
    app.innerHTML = '<main class="content"><section class="workspace-panel connection-error"><h1>Could not load Walker IELTS</h1>' +
      '<p role="alert">Check your connection and try again.</p><button type="button" class="btn">Try again</button>' +
      '<a href="/">Back to home</a></section></main>';
    app.querySelector('button').onclick = () => location.reload();
  }
}
