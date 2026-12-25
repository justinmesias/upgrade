/* KlasMate — class portal. © 2026 John Justin C. Mesias. All rights reserved. */
(function () {
  'use strict';

  const APP_VERSION = '__APP_VERSION__';   // filled in by build.mjs from config.js (source copy only)
  const CFG = window.UPGRADE_CONFIG;
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const $app = document.getElementById('app');
  const $topbar = document.getElementById('topbar');
  const $topRight = document.getElementById('topbar-right');
  const state = { session: null, profile: null, authError: null, access: null, preview: null };
  // Student view: a teacher previews a class the way a student sees it (read-only; nothing new is fetched
  // that the teacher can't already see). state.preview = { classId, rosterId (or null = new student), name }
  // Help line for students (My grades and returned work). Set MESSENGER to your m.me link.
  const CONTACT = { messenger: 'https://m.me/ijustinjoylife', booking: 'https://cv.justinmesias.com/book.html' };
  function contactHtml() {
    const m = /^https:\/\//.test(CONTACT.messenger) ? `<a href="${esc(CONTACT.messenger)}" target="_blank" rel="noopener">message me on Messenger</a>` : 'message me on Messenger';
    return `<div class="card contact-card small">💬 <strong>Got questions or concerns with your scores or grade?</strong><br>
      Feel free to ${m} or <a href="${esc(CONTACT.booking)}" target="_blank" rel="noopener">book a consultation here</a>.</div>`;
  }
  const asTeacher = () => !!(state.profile && state.profile.is_teacher && !state.preview);

  // ---------- small helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (html) => {
    $app.innerHTML = html; hideSplash();
    if (state.profile && state.profile.is_teacher) {
      if (dbCheck) showDbBanner();
      else if (!dbCheckStarted) {   // check once, after the screen has loaded, so it never slows it down
        dbCheckStarted = true;
        setTimeout(() => checkDatabase().then((r) => { if (!r) dbCheckStarted = false; showDbBanner(); }), 2500);
      }
    }
  };
  function hideSplash() {
    const sp = document.getElementById('splash'); if (!sp || sp.classList.contains('gone')) return;
    sp.classList.add('gone'); setTimeout(() => sp.remove(), 300);
  }
  function toast(msg, ms = 2800) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
  }
  const OFFLINE_MSG = "You're offline or the connection dropped. Check your internet, then try again.";
  const isNetErr = (m) => /failed to fetch|networkerror|load failed|network request failed|fetch failed|err_internet|timed? ?out/i.test(m);
  function friendlyError(e) {
    const m = (e && (e.message || e.error_description || e)) + '';
    if (!navigator.onLine || isNetErr(m)) return OFFLINE_MSG;
    if (/only @up\.edu\.ph|Database error saving new user/i.test(m))
      return 'KlasMate only accepts UP accounts. Please sign in with your @up.edu.ph email.';
    if (/join code is not valid/i.test(m)) return 'That join code is not valid, or joining is closed for that class.';
    if (/JWT|session/i.test(m)) return 'Your session expired. Please sign in again.';
    return m.replace(/^.*?:\s*/, '') || 'Something went wrong. Please try again.';
  }
  // Error message with a "Try again" button (reloads the current screen).
  function errorBox(e) {
    const offline = friendlyError(e) === OFFLINE_MSG;
    return `<div class="alert ${offline ? 'info' : 'bad'} errbox"><div>${offline ? '📡 ' : ''}${esc(friendlyError(e))}</div>
      <button class="btn small" data-retry>Try again</button></div>`;
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) route(); });

  // Offline banner: appears when the connection drops, disappears (and reloads) when it returns.
  function offlineBanner(show) {
    let b = document.getElementById('offline-bar');
    if (show && !b) {
      b = document.createElement('div'); b.id = 'offline-bar'; b.className = 'offline-bar'; b.setAttribute('role', 'status');
      b.innerHTML = "📡 You're offline. KlasMate needs the internet to load classes and save work.";
      document.body.prepend(b);
    } else if (!show && b) b.remove();
  }
  window.addEventListener('offline', () => offlineBanner(true));
  window.addEventListener('online', () => { offlineBanner(false); toast('Back online'); route(); });
  if (!navigator.onLine) offlineBanner(true);

  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = label || 'Please wait…'; }
    else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  }
  const initials = (name) => (name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  function avatarHtml(p) {
    if (p && p.photo_url) return `<img class="avatar" src="${esc(p.photo_url)}" alt="" referrerpolicy="no-referrer">`;
    return `<span class="avatar" style="display:inline-grid;place-items:center;color:#fff;font-weight:700">${esc(initials(p && p.full_name))}</span>`;
  }

  // ---------- sign-in errors coming back from Google/Supabase ----------
  (function readAuthError() {
    const q = new URLSearchParams(location.search);
    const hq = new URLSearchParams(location.hash.replace(/^#\/?/, '').split('?').pop());
    const err = q.get('error_description') || hq.get('error_description');
    if (err) {
      state.authError = friendlyError(decodeURIComponent(err.replace(/\+/g, ' ')));
      history.replaceState(null, '', location.pathname);
    }
  })();

  // ---------- top bar ----------
  function renderTopbar() {
    if (!state.profile) { $topbar.hidden = true; return; }
    $topbar.hidden = false;
    $topRight.innerHTML = `
      ${state.profile.is_teacher ? '<span class="pill" style="background:#ffffff26;color:#fff">Teacher</span>' : ''}
      <button class="avatar-btn" id="me-btn" aria-label="Account menu">${avatarHtml(state.profile)}${pendingCount() ? `<span class="badge-dot">${pendingCount()}</span>` : ''}</button>`;
    document.getElementById('me-btn').onclick = toggleMenu;
  }
  function toggleMenu() {
    const open = document.getElementById('me-menu');
    if (open) { open.remove(); return; }
    const m = document.createElement('div');
    m.className = 'menu'; m.id = 'me-menu';
    m.innerHTML = `
      <div class="who"><strong>${esc(state.profile.full_name || '')}</strong><br><span class="muted small">${esc(state.profile.email)}</span></div>
      <a href="#/">My classes</a>
      ${isAdmin() ? `<a href="#/admin">Teachers and storage${pendingCount() ? ` <span class="pill bad">${pendingCount()} waiting</span>` : ''}</a>` : ''}
      <a href="#/settings">Settings${state.profile.is_teacher ? ', storage and backup' : ''}</a>
      <a href="#/help/${state.profile.is_teacher ? 'teacher' : 'student'}">Help</a>
      <button id="install-btn" ${deferredInstall ? '' : 'hidden'}>Install KlasMate on this device</button>
      <button id="signout-btn">Sign out</button>
      <div class="muted tiny" style="padding:6px 10px">Version ${esc(APP_VERSION)}</div>`;
    document.body.appendChild(m);
    document.getElementById('signout-btn').onclick = signOut;
    const ib = document.getElementById('install-btn');
    if (ib) ib.onclick = async () => { m.remove(); deferredInstall.prompt(); deferredInstall = null; };
    setTimeout(() => document.addEventListener('click', function close(e) {
      if (!m.contains(e.target) && e.target.closest('#me-btn') === null) { m.remove(); document.removeEventListener('click', close); }
    }), 0);
  }

  // ---------- auth ----------
  async function signIn() {
    if (!navigator.onLine) return toast(OFFLINE_MSG);
    const btn = document.getElementById('google-btn');
    busy(btn, true, 'Opening Google…');
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: location.origin + location.pathname,
        queryParams: { hd: CFG.allowedDomain, prompt: 'select_account' }
      }
    });
    if (error) { busy(btn, false); toast(friendlyError(error)); }
  }
  async function signOut() {
    dbCheck = null; dbCheckStarted = false;
    try { localStorage.removeItem(PKEY); } catch (e) { /* ignore */ }
    await sb.auth.signOut();
    state.session = null; state.profile = null; state.access = null;
    document.getElementById('me-menu')?.remove();
    location.hash = '#/';
    route();
  }
  const PKEY = 'upgrade.profile';
  async function loadProfile() {
    const { data, error } = await sb.from('profiles').select('*').eq('id', state.session.user.id).maybeSingle();
    if (error) throw error;
    state.profile = data;
    try { data ? localStorage.setItem(PKEY, JSON.stringify(data)) : localStorage.removeItem(PKEY); } catch (e) { /* private mode */ }
  }
  // ---------- teacher approval (08_teacher_approval.sql) ----------
  // Before that SQL is run, km_my_access doesn't exist: KlasMate then works exactly as before
  // (teacher = profiles.is_teacher, no request button, no admin page), so nobody is locked out.
  async function loadAccess() {
    const { data, error } = await sb.rpc('km_my_access');
    state.access = error || !data ? { legacy: true } : data;
    return state.access;
  }
  const isAdmin = () => !!(state.access && state.access.is_admin);
  const pendingCount = () => (isAdmin() && +state.access.pending) || 0;
  function cachedProfile() {
    try { const p = JSON.parse(localStorage.getItem(PKEY) || 'null'); return p && state.session && p.id === state.session.user.id ? p : null; }
    catch (e) { return null; }
  }

  function viewSignIn() {
    renderTopbar();
    const g = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    h(`
      <section class="landing">
        <div class="hero">
          <img class="logo" src="icons/icon-192.png?v=10" alt="">
          <h1><span style="color:var(--maroon)">Klas</span>Mate</h1>
          <p class="tag">Your UP class portal for grades, announcements, decks and assignments, all in one place.</p>
          ${state.authError ? `<div class="alert bad">${esc(state.authError)}</div>` : ''}
          <button class="btn gbtn block big" id="google-btn">${g} Sign in with your UP Google account</button>
          <p class="muted small">Only <strong>@up.edu.ph</strong> accounts can sign in. <a href="privacy.html">Privacy</a></p>
        </div>
        <div class="features">
          <div class="feat"><span>📣</span><div><strong>Announcements</strong><br><span class="muted small">Class news from your teacher, pinned and in one feed.</span></div></div>
          <div class="feat"><span>📚</span><div><strong>Decks and materials</strong><br><span class="muted small">Slides and handouts, sorted by week or topic.</span></div></div>
          <div class="feat"><span>📝</span><div><strong>Assignments</strong><br><span class="muted small">See what's due, turn in photos, PDFs or typed answers, and get feedback.</span></div></div>
          <div class="feat"><span>📊</span><div><strong>My grades</strong><br><span class="muted small">Your released scores and class standing, transmuted to the UP scale.</span></div></div>
        </div>
        <div class="card privacy"><strong>🔒 Your grades are private.</strong>
          <p class="small" style="margin:6px 0 0">Each student sees only their own scores and submissions. This is enforced by the database itself, in line with the Data Privacy Act of 2012.</p></div>
        ${installed ? '' : `<div class="card"><strong>📲 Put KlasMate on your phone</strong>
          <p class="small" style="margin:6px 0 0">${isIOS
            ? 'In <strong>Safari</strong>, tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>.'
            : 'In <strong>Chrome</strong> (or Brave), tap <strong>⋮</strong>, then <strong>Add to Home screen</strong> or <strong>Install app</strong>.'} It opens like an app, without the browser bars.</p></div>`}
        <p class="muted small center-text">Made for UP Manila classes by John Justin C. Mesias, DPSM.</p>
      </section>`);
    document.getElementById('google-btn').onclick = signIn;
  }

  // ---------- dashboards ----------
  async function viewHome() {
    myClassesCache = null;
    h('<div class="center muted">Loading your classes…</div>');
    return state.profile.is_teacher ? teacherHome() : studentHome();
  }

  async function teacherHome() {
    const { data: classes, error } = await sb.from('classes')
      .select('id, course, section, archived, created_at, terms(name)')
      .order('created_at', { ascending: false });
    if (error) return h(`${errorBox(error)}`);
    const active = classes.filter((c) => !c.archived);
    const archived = classes.filter((c) => c.archived);
    const first = esc((state.profile.full_name || '').split(' ')[0]);
    h(`
      <div class="row spread home-head">
        <div><h1>Hi, ${first || 'Teacher'}</h1><div class="muted small">Your classes</div></div>
        <button class="btn primary" id="new-class">+ New class</button>
      </div>
      <div class="cgrid">
        ${active.length ? active.map((c) => `
          <a class="ccard" href="#/class/${c.id}">
            <div class="ccard-title">${esc(c.course)} – ${esc(c.section)}</div>
            <div class="ccard-sub">${esc(c.terms ? c.terms.name : 'No term set')}</div>
          </a>`).join('') : `<div class="empty span2">No classes yet. Tap <strong>+ New class</strong> to make your first one.</div>`}
      </div>
      ${archived.length ? `<details style="margin-top:12px"><summary class="muted small">Archived classes (${archived.length})</summary>
        <div class="cgrid" style="margin-top:8px">${archived.map((c) => `<a class="ccard" href="#/class/${c.id}/settings">
          <div class="ccard-title">${esc(c.course)} – ${esc(c.section)}</div><div class="ccard-sub">${esc(c.terms ? c.terms.name : '')}</div></a>`).join('')}</div>
      </details>` : ''}
      <dialog id="class-dlg">
        <form method="dialog" id="class-form">
          <h2 style="margin-top:0">New class</h2>
          <div class="grid2">
            <div class="field"><label for="f-course">Course</label><input id="f-course" type="text" value="Math 10" required></div>
            <div class="field"><label for="f-section">Section</label><input id="f-section" type="text" placeholder="e.g. TFC1" required></div>
          </div>
          <div class="field"><label for="f-desc">Short description (optional)</label><input id="f-desc" type="text" placeholder="e.g. Mathematics in the Modern World"></div>
          <div class="row" style="justify-content:flex-end">
            <button class="btn" value="cancel" formnovalidate>Cancel</button>
            <button class="btn primary" id="save-class" value="ok">Create class</button>
          </div>
        </form>
      </dialog>`);
    const dlg = document.getElementById('class-dlg');
    document.getElementById('new-class').onclick = () => dlg.showModal();
    document.getElementById('class-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const btn = document.getElementById('save-class');
      busy(btn, true, 'Creating…');
      const { data, error } = await sb.from('classes').insert({
        course: document.getElementById('f-course').value.trim(),
        section: document.getElementById('f-section').value.trim(),
        description: document.getElementById('f-desc').value.trim() || null
      }).select('id').single();
      busy(btn, false);
      if (error) return toast(friendlyError(error));
      dlg.close(); toast('Class created');
      location.hash = '#/class/' + data.id;
    });
  }

  async function studentHome() {
    const [{ data: rows, error }, , latest, dueSoon] = await Promise.all([
      sb.from('roster').select('status, class_no, classes(id, course, section, description)').neq('status', 'dropped'),
      state.access ? null : loadAccess().catch(() => null),
      latestAnnouncementsHtml().catch(() => ''),
      upcomingHtml().catch(() => '')
    ]);
    if (error) return h(`${errorBox(error)}`);
    const enrolled = rows.filter((r) => r.status === 'active' && r.classes);
    const pending = rows.filter((r) => r.status === 'pending' && r.classes);
    const first = esc((state.profile.full_name || '').split(' ')[0]);
    h(`
      <h1>Hi, ${first || 'there'}</h1>
      <div class="muted small">Your classes</div>
      <div class="cgrid">
        ${enrolled.length ? enrolled.map((r) => `
          <a class="ccard" href="#/class/${r.classes.id}">
            <div class="ccard-title">${esc(r.classes.course)} – ${esc(r.classes.section)}</div>
            <div class="ccard-sub">${r.class_no ? 'Class no. ' + esc(r.class_no) : esc(r.classes.description || '')}</div>
          </a>`).join('') : `<div class="empty span2">You're not in any class yet.<br>If your teacher uploaded the class list, it will appear here automatically. Otherwise, use a join code below.</div>`}
        ${pending.map((r) => `
          <div class="ccard pending">
            <div class="ccard-title">${esc(r.classes.course)} – ${esc(r.classes.section)}</div>
            <div class="ccard-sub"><span class="pill warn">Pending</span> Waiting for approval</div></div>`).join('')}
      </div>
      ${dueSoon}
      ${latest}
      <h2>Join a class</h2>
      <form class="card row" id="join-form">
        <input id="join-code" type="text" placeholder="Join code, e.g. 7F3K2A" autocomplete="off" autocapitalize="characters" style="flex:1;min-width:160px" required>
        <button class="btn primary" id="join-btn">Request to join</button>
      </form>
      ${teachAccessHtml()}`);
    wireTeachAccess();
    document.getElementById('join-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('join-btn');
      busy(btn, true, 'Sending…');
      const { data, error } = await sb.rpc('request_join', { p_code: document.getElementById('join-code').value });
      busy(btn, false);
      if (error) return toast(friendlyError(error));
      toast('Request sent to ' + data + '. Wait for your teacher to approve.');
      studentHome();
    });
  }

  function teachAccessHtml() {
    const a = state.access;
    if (!a || a.legacy || a.is_teacher) return '';
    if (a.request === 'pending') return `<div class="card small muted" style="margin-top:16px">Your request to teach on KlasMate is waiting for approval. You'll see <strong>+ New class</strong> here once it's approved.</div>`;
    if (a.request === 'declined' || a.request === 'removed') return `<div class="card small" style="margin-top:16px">Your teacher access isn't active. For questions, message the KlasMate admin.
      <div style="margin-top:8px"><button class="btn small" id="teach-req">Ask again</button></div></div>`;
    return `<details class="card teach-req" style="margin-top:16px"><summary class="small">Teaching a class? <strong>Request access to teach</strong></summary>
      <p class="small" style="margin:8px 0">Faculty can use KlasMate for their own classes. Send a request; you can create classes once it's approved.</p>
      <button class="btn small primary" id="teach-req">Request access to teach</button></details>`;
  }
  function wireTeachAccess() {
    const b = document.getElementById('teach-req'); if (!b) return;
    b.onclick = async () => {
      busy(b, true, 'Sending…');
      const { error } = await sb.rpc('km_request_teacher');
      if (error) { busy(b, false); return toast(friendlyError(error)); }
      toast('Request sent. You can create classes once it is approved.');
      await loadAccess(); viewHome();
    };
  }

  // ---------- class page (tabs fill in over the next stages) ----------
  async function viewClass(id, tab) {
    h('<div class="center muted">Loading class…</div>');
    const { data: c, error } = await sb.from('classes').select('*').eq('id', id).maybeSingle();
    if (error) return h(`${errorBox(error)}`);
    if (!c) return h(`<div class="empty">This class isn't available to you.<br><a href="#/">Back to my classes</a></div>`);
    const realTeacher = state.profile.is_teacher;
    const pv = state.preview;
    const teacher = asTeacher();
    const tabs = teacher
      ? [['stream', 'Stream'], ['materials', 'Materials'], ['work', 'Assignments'], ['grades', 'Gradebook'], ['people', 'People'], ['settings', 'Settings']]
      : [['stream', 'Stream'], ['materials', 'Materials'], ['work', 'Assignments'], ['grades', 'My grades']];
    const [tabKey, subId] = String(tab || 'stream').split('/');
    tab = tabKey;
    h(`
      <a href="#/" class="small">← My classes</a>
      ${pv ? `<div class="pv-bar" role="status"><span>👁 <strong>Student view</strong> · ${esc(pv.name)}</span>
        <span class="row" style="gap:6px"><button class="btn small" id="pv-change">Change</button><button class="btn small" id="pv-exit">Exit</button></span></div>` : ''}
      <div class="row spread" style="align-items:flex-start;gap:8px"><h1 style="flex:1;min-width:0">${esc(c.course)} – ${esc(c.section)}</h1>
        ${teacher ? '<button class="btn small ghost" id="pv-open" style="margin-top:14px;white-space:nowrap">👁 Student view</button>' : ''}</div>
      ${c.description ? `<div class="muted">${esc(c.description)}</div>` : ''}
      <nav class="tabs">${tabs.map(([k, label]) =>
        `<a class="tab ${k === tab ? 'active' : ''}" href="#/class/${c.id}/${k}">${label}</a>`).join('')}</nav>
      <div id="tab-body"></div>`);
    document.querySelector('.tab.active')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    const body = document.getElementById('tab-body');
    if (realTeacher) {
      const ob = document.getElementById('pv-open') || document.getElementById('pv-change');
      if (ob) ob.onclick = () => previewDialog(c, tab === 'settings' || tab === 'people' ? 'stream' : tab);
      const ex = document.getElementById('pv-exit');
      if (ex) ex.onclick = () => { state.preview = null; toast('Back to teacher view'); viewClass(c.id, tab === 'grades' ? 'grades' : tab + (subId ? '/' + subId : '')); };
      if (pv && (tab === 'settings' || tab === 'people')) { location.hash = `#/class/${c.id}/stream`; return; }
    }
    if (teacher && tab === 'settings') return classSettings(c, body);
    if (teacher && tab === 'people') return classPeople(c, body);
    if (tab === 'stream') return classStream(c, body);
    if (tab === 'materials') return classMaterials(c, body);
    if (tab === 'work') return subId ? viewAssignment(c, subId, body) : classWork(c, body);
    $app.classList.toggle('wide', teacher && tab === 'grades');
    if (tab === 'grades') return teacher ? classGradebook(c, body) : myGrades(c, body);
    body.innerHTML = '<div class="empty">Page not found.</div>';
  }

  // Pick whose view to preview: a student on the class list, or a new student with no scores.
  async function previewDialog(c, tab) {
    let dlg = document.getElementById('pv-dlg');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'pv-dlg'; document.body.appendChild(dlg); }
    dlg.innerHTML = '<div class="muted">Loading class list…</div>'; dlg.showModal();
    const { data, error } = await sb.from('roster').select('id, class_no, surname, first_name, email')
      .eq('class_id', c.id).eq('status', 'active').order('class_no', { nullsFirst: false }).order('surname');
    if (error) { dlg.innerHTML = errorBox(error) + '<div class="row" style="justify-content:flex-end"><button class="btn" id="pv-x">Close</button></div>'; document.getElementById('pv-x').onclick = () => dlg.close(); return; }
    const cur = state.preview ? state.preview.rosterId || '' : '';
    dlg.innerHTML = `<form method="dialog" id="pv-form">
      <h2 style="margin-top:0">👁 Student view</h2>
      <p class="small muted">See this class exactly as a student does: only published posts, materials and assignments, and only released scores. It's read-only, so nothing is turned in or changed, and the student isn't told.</p>
      <div class="field"><label for="pv-who">View as</label><select id="pv-who">
        <option value="">A new student (no scores yet)</option>
        ${(data || []).map((r) => `<option value="${r.id}" ${r.id === cur ? 'selected' : ''}>${r.class_no !== null && r.class_no !== undefined ? esc(r.class_no) + '. ' : ''}${esc(fullName(r))}</option>`).join('')}
      </select></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">View</button></div></form>`;
    document.getElementById('pv-form').addEventListener('submit', (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const id = document.getElementById('pv-who').value;
      const r = (data || []).find((x) => x.id === id);
      state.preview = { classId: c.id, rosterId: r ? r.id : null, name: r ? fullName(r) : 'A new student (no scores yet)' };
      dlg.close();
      const target = `#/class/${c.id}/${tab || 'stream'}`;
      if (location.hash === target) viewClass(c.id, tab || 'stream'); else location.hash = target;
    });
  }

  // =================================================================
  // CLASS LIST (People tab, teacher only)
  // =================================================================
  const UP_EMAIL = new RegExp('@' + CFG.allowedDomain.replace(/\./g, '\\.') + '$', 'i');
  const fullName = (r) => [r.surname, r.first_name].filter(Boolean).join(', ') || r.email;

  async function classPeople(c, body) {
    body.innerHTML = '<div class="muted loading">Loading class list…</div>';
    const { data: rows, error } = await sb.from('roster')
      .select('id, class_no, student_no, surname, first_name, email, user_id, status')
      .eq('class_id', c.id)
      .order('class_no', { ascending: true, nullsFirst: false })
      .order('surname', { ascending: true });
    if (!body.isConnected) return;   // user already moved to another screen
    if (error) { body.innerHTML = `${errorBox(error)}`; return; }
    const pending = rows.filter((r) => r.status === 'pending');
    const active = rows.filter((r) => r.status === 'active');
    const dropped = rows.filter((r) => r.status === 'dropped');
    const signedIn = active.filter((r) => r.user_id).length;

    body.innerHTML = `
      ${pending.length ? `
        <div class="card" style="border-color:#f0c98a">
          <div class="card-title">Join requests (${pending.length})</div>
          ${pending.map((r) => `
            <div class="row spread line" data-id="${r.id}">
              <div><strong>${esc(fullName(r))}</strong><div class="muted small">${esc(r.email)}</div></div>
              <div class="row">
                <button class="btn small primary" data-act="approve">Approve</button>
                <button class="btn small" data-act="decline">Decline</button>
              </div>
            </div>`).join('')}
        </div>` : ''}
      <div class="row spread" style="margin-bottom:10px">
        <div><strong>${active.length}</strong> student${active.length === 1 ? '' : 's'}
          <span class="muted small">· ${signedIn} signed in so far</span></div>
        <div class="row">
          <button class="btn small primary" id="upload-btn">Upload class list</button>
          <button class="btn small" id="add-btn">+ Add one</button>
          ${rows.length ? '<button class="btn small" id="export-btn">Download</button>' : ''}
        </div>
      </div>
      <input type="file" id="list-file" accept=".pdf,.csv,.xlsx,.xls,.txt,application/pdf,text/csv" hidden>
      <div id="import-area"></div>
      ${active.length ? `
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>No.</th><th>Name</th><th class="hide-sm">UP email</th><th>Status</th><th></th></tr></thead>
          <tbody>${active.map((r) => rosterRow(r)).join('')}</tbody>
        </table></div>` : `<div class="empty">No students yet.<br>Upload your class list (the ISKOLAR PDF, or CSV/Excel), add students one by one, or share the join code from Settings.</div>`}
      ${dropped.length ? `
        <details style="margin-top:16px"><summary class="muted">Dropped (${dropped.length})</summary>
          <div class="table-wrap"><table class="tbl"><tbody>${dropped.map((r) => rosterRow(r, true)).join('')}</tbody></table></div>
        </details>` : ''}
      <dialog id="stu-dlg"></dialog>`;

    // --- actions on rows ---
    body.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
      const id = b.closest('[data-id]').dataset.id;
      const r = rows.find((x) => x.id === id);
      const act = b.dataset.act;
      let res;
      if (act === 'approve') res = await sb.from('roster').update({ status: 'active' }).eq('id', id);
      else if (act === 'decline') {
        if (!confirm(`Decline ${fullName(r)}'s request?`)) return;
        res = await sb.from('roster').delete().eq('id', id);
      } else if (act === 'drop') {
        if (!confirm(`Drop ${fullName(r)}? They will lose access to this class. Their scores are kept and you can restore them later.`)) return;
        res = await sb.from('roster').update({ status: 'dropped' }).eq('id', id);
      } else if (act === 'restore') res = await sb.from('roster').update({ status: 'active' }).eq('id', id);
      else if (act === 'delete') {
        if (!confirm(`Permanently delete ${fullName(r)} from this class, including all their scores and submissions? This cannot be undone.`)) return;
        res = await sb.from('roster').delete().eq('id', id);
      } else if (act === 'edit') return studentDialog(c, r, () => classPeople(c, body));
      if (res && res.error) return toast(friendlyError(res.error));
      toast({ approve: 'Approved', decline: 'Request declined', drop: 'Student dropped', restore: 'Student restored', delete: 'Student deleted' }[act]);
      classPeople(c, body);
    });

    document.getElementById('add-btn').onclick = () => studentDialog(c, null, () => classPeople(c, body));
    const file = document.getElementById('list-file');
    document.getElementById('upload-btn').onclick = () => file.click();
    file.onchange = () => { if (file.files[0]) importPreview(c, file.files[0], rows, body); file.value = ''; };
    const ex = document.getElementById('export-btn');
    if (ex) ex.onclick = () => downloadCsv(`${c.course} ${c.section} class list.csv`,
      [['Class no.', 'Student no.', 'Surname', 'First name', 'UP email', 'Status', 'Signed in']]
        .concat(rows.map((r) => [r.class_no ?? '', r.student_no ?? '', r.surname, r.first_name, r.email, r.status, r.user_id ? 'yes' : 'no'])));
  }

  function rosterRow(r, dropped) {
    return `<tr data-id="${r.id}">
      <td>${esc(r.class_no ?? '')}</td>
      <td><strong>${esc(r.surname)}</strong>${r.first_name ? ', ' + esc(r.first_name) : ''}<div class="muted small show-sm">${esc(r.email)}</div></td>
      <td class="hide-sm small">${esc(r.email)}</td>
      <td>${dropped ? '<span class="pill">Dropped</span>' : r.user_id ? '<span class="pill ok">Signed in</span>' : '<span class="pill">Not yet</span>'}</td>
      <td class="actions">${dropped
        ? '<button class="btn small ghost" data-act="restore">Restore</button><button class="btn small ghost" data-act="delete" style="color:var(--bad)">Delete</button>'
        : '<button class="btn small ghost" data-act="edit">Edit</button><button class="btn small ghost" data-act="drop">Drop</button>'}</td>
    </tr>`;
  }

  function studentDialog(c, r, done) {
    const dlg = document.getElementById('stu-dlg');
    dlg.innerHTML = `
      <form method="dialog" id="stu-form">
        <h2 style="margin-top:0">${r ? 'Edit student' : 'Add a student'}</h2>
        <div class="grid2">
          <div class="field"><label for="s-no">Class no.</label><input id="s-no" type="text" inputmode="numeric" value="${esc(r ? r.class_no ?? '' : '')}"></div>
          <div class="field"><label for="s-email">UP email</label><input id="s-email" type="email" value="${esc(r ? r.email : '')}" placeholder="name@up.edu.ph" required></div>
          <div class="field"><label for="s-sur">Surname</label><input id="s-sur" type="text" value="${esc(r ? r.surname : '')}" required></div>
          <div class="field"><label for="s-first">First name</label><input id="s-first" type="text" value="${esc(r ? r.first_name : '')}"></div>
        </div>
        <div class="row" style="justify-content:flex-end">
          <button class="btn" value="cancel" formnovalidate>Cancel</button>
          <button class="btn primary" id="s-save" value="ok">${r ? 'Save' : 'Add student'}</button>
        </div>
      </form>`;
    dlg.showModal();
    document.getElementById('stu-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const email = document.getElementById('s-email').value.trim().toLowerCase();
      if (!UP_EMAIL.test(email)) return toast('Please use the student\'s @' + CFG.allowedDomain + ' email.');
      const noTxt = document.getElementById('s-no').value.trim();
      const rec = {
        class_no: noTxt === '' ? null : parseInt(noTxt, 10),
        surname: document.getElementById('s-sur').value.trim(),
        first_name: document.getElementById('s-first').value.trim(),
        email
      };
      const btn = document.getElementById('s-save'); busy(btn, true, 'Saving…');
      const { error } = r
        ? await sb.from('roster').update(rec).eq('id', r.id)
        : await sb.from('roster').insert({ ...rec, class_id: c.id, status: 'active' });
      busy(btn, false);
      if (error) return toast(/duplicate|unique/i.test(error.message) ? 'That email is already in this class.' : friendlyError(error));
      dlg.close(); toast(r ? 'Saved' : 'Student added'); done();
    });
  }

  // ---------- reading a class list file ----------
  function parseDelimited(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const counts = { ',': (first.match(/,/g) || []).length, '\t': (first.match(/\t/g) || []).length, ';': (first.match(/;/g) || []).length };
    const d = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === d) { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
  }

  let xlsxLoading = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve();
    xlsxLoading = xlsxLoading || new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.onload = res; s.onerror = () => rej(new Error('Could not load the Excel reader. Check your internet, or save the file as CSV.'));
      document.head.appendChild(s);
    });
    return xlsxLoading;
  }

  async function readTable(file) {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      await loadXlsx();
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      return window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' })
        .filter((r) => r.some((x) => String(x).trim() !== ''));
    }
    return parseDelimited(await file.text());
  }

  // Turn raw rows into students. Works with or without a header row.
  function rowsToStudents(rows) {
    const norm = (s) => String(s ?? '').trim();
    const isHeader = (r) => r.some((x) => /mail/i.test(x)) || r.some((x) => /surname|last\s*name/i.test(x));
    const hIdx = rows.slice(0, 6).findIndex(isHeader);
    let col = {}, data;
    if (hIdx >= 0) {
      const H = rows[hIdx].map((x) => norm(x).toLowerCase());
      const find = (re) => H.findIndex((x) => re.test(x));
      col = {
        no: find(/^(class\s*)?(no\.?|number|#)$|class\s*no|^cn$/),
        sur: find(/surname|last\s*name|family/),
        first: find(/first|given/),
        name: find(/^(full\s*)?name$|student\s*name/),
        email: find(/mail/),
        sn: find(/student\s*(no|num)|^id\s*(no|number)?$/)
      };
      data = rows.slice(hIdx + 1);
    } else {
      data = rows;
      const sample = rows.slice(0, 10);
      const width = Math.max(...sample.map((r) => r.length));
      const colOf = (test) => { for (let i = 0; i < width; i++) if (sample.filter((r) => test(norm(r[i]))).length >= sample.length / 2) return i; return -1; };
      col.email = colOf((v) => /@/.test(v));
      col.no = colOf((v) => /^\d{1,3}$/.test(v));
      const textCols = [...Array(width).keys()].filter((i) => i !== col.email && i !== col.no);
      col.sur = textCols[0] ?? -1; col.first = textCols[1] ?? -1; col.name = -1; col.sn = -1;
    }
    return validateStudents(data.map((r) => {
      let sur = col.sur >= 0 ? norm(r[col.sur]) : '';
      let first = col.first >= 0 ? norm(r[col.first]) : '';
      if (!sur && col.name >= 0) {
        const n = norm(r[col.name]);
        if (n.includes(',')) { [sur, first] = n.split(/,(.*)/s).map(norm); }
        else { const p = n.split(/\s+/); sur = p.pop() || ''; first = p.join(' '); }
      }
      const email = col.email >= 0 ? norm(r[col.email]).toLowerCase() : '';
      const noRaw = col.no >= 0 ? norm(r[col.no]) : '';
      const no = /^\d+$/.test(noRaw) ? parseInt(noRaw, 10) : null;
      const sn = col.sn >= 0 ? norm(r[col.sn]) : '';
      return { class_no: no, student_no: sn || null, surname: sur, first_name: first, email };
    }));
  }

  function validateStudents(list) {
    const seen = new Set();
    return list.map((s) => {
      let problem = '';
      if (!s.email) problem = 'No email';
      else if (!UP_EMAIL.test(s.email)) problem = 'Not a UP email';
      else if (seen.has(s.email)) problem = 'Listed twice';
      else if (!s.surname && !s.first_name) problem = 'No name';
      seen.add(s.email);
      return { ...s, problem };
    });
  }

  // ---------- ISKOLAR "Official Class Roster" PDF ----------
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
  let pdfjsLib = null;
  async function loadPdfjs() {
    if (pdfjsLib) return pdfjsLib;
    try { pdfjsLib = await import(PDFJS + 'pdf.min.mjs'); }
    catch (e) { throw new Error('Could not load the PDF reader. Check your internet connection and try again.'); }
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    return pdfjsLib;
  }

  // Reads the table by position: each row is anchored on its Count number;
  // wrapped names (two lines) are joined back together.
  async function readPdfRoster(file) {
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const meta = {}; const students = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      const items = tc.items.map((i) => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] })).filter((i) => i.s);
      for (const i of items) {
        const m = i.s.match(/^([A-Z]{2,})\s*-\s*(\d+[A-Z]?)\s*-.*-\s*([A-Za-z0-9]+)\s*$/);
        if (m && !meta.course) { meta.course = m[1] + ' ' + m[2]; meta.section = m[3]; }
        if (/semester|midyear|summer/i.test(i.s) && /\d{4}/.test(i.s) && !meta.term) meta.term = i.s.replace(/\s*-\s*/g, '–');
      }
      const head = items.find((i) => /^count$/i.test(i.s)) || items.find((i) => /^e-?mail/i.test(i.s));
      const body = head ? items.filter((i) => i.y < head.y - 2) : items;
      const emails = body.filter((i) => i.s.includes('@'));
      if (!emails.length) continue;
      const emailX = Math.min(...emails.map((i) => i.x));
      const anchors = body.filter((i) => /^\d{1,3}$/.test(i.s) && i.x < emailX - 1).sort((a, b) => b.y - a.y);
      if (!anchors.length) continue;
      const prog = body.filter((i) => /^(bachelor|master|doctor|associate|certificate|diploma|juris|\(area)/i.test(i.s));
      const progX = prog.length ? Math.min(...prog.map((i) => i.x)) : Infinity;
      const gaps = anchors.slice(1).map((a, k) => anchors[k].y - a.y).sort((a, b) => a - b);
      const reach = (gaps.length ? gaps[Math.floor(gaps.length / 2)] : 40) * 0.6;
      const rows = anchors.map((a) => ({ a, sn: '', email: [], name: [] }));
      for (const it of body) {
        if (anchors.includes(it)) continue;
        let best = null, d = Infinity;
        for (const r of rows) { const dd = Math.abs(r.a.y - it.y); if (dd < d) { d = dd; best = r; } }
        if (!best || d > reach) continue;
        if (/^\d{6,12}$/.test(it.s) && it.x < emailX) best.sn = it.s;
        else if (it.s.includes('@')) best.email.push(it);
        else if (it.x > emailX + 4 && it.x < progX - 1) best.name.push(it);
      }
      for (const r of rows) {
        const name = r.name.sort((a, b) => (b.y - a.y) || (a.x - b.x)).map((i) => i.s).join(' ').replace(/\s+/g, ' ').trim();
        const [sur, first] = name.includes(',') ? name.split(/,(.*)/s).map((t) => t.trim()) : [name, ''];
        students.push({
          class_no: parseInt(r.a.s, 10), student_no: r.sn || null,
          surname: sur || '', first_name: first || '',
          email: r.email.map((i) => i.s).join('').toLowerCase()
        });
      }
    }
    if (!students.length) throw new Error('No students found in this PDF. Is it the ISKOLAR "Official Class Roster"? You can also download the list as Excel or CSV.');
    return { students: validateStudents(students), meta };
  }

  async function importPreview(c, file, existing, body) {
    const area = document.getElementById('import-area');
    area.innerHTML = '<div class="card muted">Reading ' + esc(file.name) + '…</div>';
    let students, meta = {};
    try {
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') ({ students, meta } = await readPdfRoster(file));
      else students = rowsToStudents(await readTable(file));
    } catch (e) { area.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; return; }
    if (!body.isConnected) return;
    const squash = (t) => String(t || '').replace(/[\s–-]+/g, '').toUpperCase();
    const wrongSection = meta.section && squash(meta.section) !== squash(c.section);
    const ok = students.filter((s) => !s.problem);
    const bad = students.filter((s) => s.problem);
    const known = new Set(existing.map((r) => r.email));
    const updates = ok.filter((s) => known.has(s.email)).length;
    area.innerHTML = `
      <div class="card">
        <div class="card-title">Check before adding: ${esc(file.name)}</div>
        ${meta.course ? `<p class="small muted">From ISKOLAR: <strong>${esc(meta.course)} – ${esc(meta.section)}</strong>${meta.term ? ' · ' + esc(meta.term) : ''}</p>` : ''}
        ${wrongSection ? `<div class="alert bad">This list is for section <strong>${esc(meta.section)}</strong>, but you're adding it to <strong>${esc(c.section)}</strong>. Check that you picked the right class.</div>` : ''}
        <p class="small">${ok.length} ready (${ok.length - updates} new, ${updates} already in the class and will be updated)${bad.length ? ` · <span style="color:var(--bad)">${bad.length} will be skipped</span>` : ''}.</p>
        ${bad.some((x) => x.problem === 'Not a UP email') ? '<p class="small">Students listed with a non-UP email can\'t sign in to KlasMate. Ask them for their @up.edu.ph email, then add them with <strong>+ Add one</strong>.</p>' : ''}
        <div class="table-wrap" style="max-height:340px;overflow:auto"><table class="tbl">
          <thead><tr><th>No.</th><th>Surname</th><th>First name</th><th>UP email</th><th></th></tr></thead>
          <tbody>${students.map((s) => `<tr${s.problem ? ' class="bad-row"' : ''}>
            <td>${esc(s.class_no ?? '')}</td><td>${esc(s.surname)}</td><td>${esc(s.first_name)}</td><td class="small">${esc(s.email)}</td>
            <td class="small">${s.problem ? esc(s.problem) : known.has(s.email) ? 'Update' : 'New'}</td></tr>`).join('')}</tbody>
        </table></div>
        <p class="muted small">Works with the ISKOLAR class roster PDF, or a CSV/Excel file with columns for Class no., Surname, First name and UP email.</p>
        <div class="row" style="justify-content:flex-end">
          <button class="btn" id="imp-cancel">Cancel</button>
          <button class="btn primary" id="imp-go" ${ok.length ? '' : 'disabled'}>Add ${ok.length} student${ok.length === 1 ? '' : 's'}</button>
        </div>
      </div>`;
    document.getElementById('imp-cancel').onclick = () => { area.innerHTML = ''; };
    document.getElementById('imp-go').onclick = async (e) => {
      busy(e.target, true, 'Adding…');
      const { error } = await sb.from('roster').upsert(
        ok.map((s) => ({ class_id: c.id, class_no: s.class_no, student_no: s.student_no || null, surname: s.surname, first_name: s.first_name, email: s.email, status: 'active' })),
        { onConflict: 'class_id,email' });
      busy(e.target, false);
      if (error) return toast(friendlyError(error));
      toast(`${ok.length} student${ok.length === 1 ? '' : 's'} added or updated`);
      classPeople(c, body);
    };
  }

  function downloadCsv(name, rows) {
    const csv = rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // =================================================================
  // CLASS SETTINGS (teacher only)
  // =================================================================
  function newJoinCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const b = crypto.getRandomValues(new Uint8Array(6));
    return Array.from(b, (x) => A[x % A.length]).join('');
  }

  async function classSettings(c, body) {
    const { data: terms } = await sb.from('terms').select('id, name').eq('owner_id', state.profile.id).order('created_at', { ascending: false });
    if (!body.isConnected) return;
    body.innerHTML = `
      <form class="card" id="cls-form">
        <div class="card-title" style="margin-bottom:10px">Class details</div>
        <div class="grid2">
          <div class="field"><label for="e-course">Course</label><input id="e-course" type="text" value="${esc(c.course)}" required></div>
          <div class="field"><label for="e-section">Section</label><input id="e-section" type="text" value="${esc(c.section)}" required></div>
        </div>
        <div class="field"><label for="e-desc">Short description</label><input id="e-desc" type="text" value="${esc(c.description || '')}"></div>
        <div class="field"><label for="e-term">School term</label>
          <select id="e-term"><option value="">— None —</option>
            ${(Array.isArray(terms) ? terms : []).map((t) => `<option value="${t.id}" ${t.id === c.term_id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
            <option value="__new">+ Add a new term…</option></select></div>
        <div class="row" style="justify-content:flex-end"><button class="btn primary" id="e-save">Save details</button></div>
      </form>
      <div class="card stack">
        <div class="card-title">Join code</div>
        <div class="row spread"><span class="code" id="jc">${esc(c.join_code)}</span>
          <button class="btn small" id="jc-new">Make a new code</button></div>
        <label class="row" style="margin:0;font-weight:500"><input type="checkbox" id="join-open" ${c.join_open ? 'checked' : ''}> Accept join requests</label>
        <div class="muted small">Students type this code on their home screen. You approve each request under People. Turn this off once your class list is complete.</div>
      </div>
      <div class="card stack">
        <div class="card-title">Archive</div>
        <div class="muted small">Archived classes are hidden from your list and closed to join requests. Students keep read access. You can unarchive any time.</div>
        <div><button class="btn small" id="arch">${c.archived ? 'Unarchive this class' : 'Archive this class'}</button></div>
      </div>`;

    const termSel = document.getElementById('e-term');
    termSel.onchange = async () => {
      if (termSel.value !== '__new') return;
      const name = prompt('Name of the term, e.g. "2nd Sem AY 2026–2027"');
      if (!name || !name.trim()) { termSel.value = c.term_id || ''; return; }
      const { data, error } = await sb.from('terms').insert({ name: name.trim() }).select('id, name').single();
      if (error) { termSel.value = c.term_id || ''; return toast(friendlyError(error)); }
      const o = new Option(data.name, data.id, true, true);
      termSel.insertBefore(o, termSel.options[1]);
    };
    document.getElementById('cls-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('e-save'); busy(btn, true, 'Saving…');
      const upd = {
        course: document.getElementById('e-course').value.trim(),
        section: document.getElementById('e-section').value.trim(),
        description: document.getElementById('e-desc').value.trim() || null,
        term_id: termSel.value && termSel.value !== '__new' ? termSel.value : null
      };
      const { error } = await sb.from('classes').update(upd).eq('id', c.id);
      busy(btn, false);
      if (error) return toast(friendlyError(error));
      toast('Saved'); viewClass(c.id, 'settings');
    });
    document.getElementById('join-open').onchange = async (e) => {
      const { error } = await sb.from('classes').update({ join_open: e.target.checked }).eq('id', c.id);
      if (error) { e.target.checked = !e.target.checked; return toast(friendlyError(error)); }
      toast(e.target.checked ? 'Join requests are open' : 'Join requests are closed');
    };
    document.getElementById('jc-new').onclick = async () => {
      if (!confirm('Make a new join code? The old code will stop working.')) return;
      const code = newJoinCode();
      const { error } = await sb.from('classes').update({ join_code: code }).eq('id', c.id);
      if (error) return toast(friendlyError(error));
      document.getElementById('jc').textContent = code; toast('New join code ready');
    };
    document.getElementById('arch').onclick = async () => {
      const upd = c.archived ? { archived: false } : { archived: true, join_open: false };
      const { error } = await sb.from('classes').update(upd).eq('id', c.id);
      if (error) return toast(friendlyError(error));
      toast(c.archived ? 'Class unarchived' : 'Class archived');
      location.hash = c.archived ? '#/class/' + c.id + '/settings' : '#/';
    };
  }

  // =================================================================
  // SHARED: text, links, files, class picker
  // =================================================================
  // Plain text → safe HTML with clickable links and line breaks.
  function richText(t) {
    return esc(t).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g,
      (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/\n/g, '<br>');
  }
  const fmtDate = (d) => new Date(d).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const safeName = (n) => n.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').slice(-80);
  const isUrl = (u) => /^https?:\/\/\S+\.\S+/i.test(u);

  async function uploadTeacherFile(file) {
    if (file.size > 25 * 1048576) throw new Error(`${file.name} is larger than 25 MB. Please post it as a link (e.g. Google Drive) instead.`);
    const path = `${state.profile.id}/${crypto.randomUUID()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from('materials').upload(path, file, { contentType: file.type || 'application/octet-stream' });
    if (error) throw error;
    return { path, name: file.name, size: file.size };
  }
  async function openFile(bucket, path) {
    const w = window.open('', '_blank');
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 3600);
    if (error) { if (w) w.close(); return toast(friendlyError(error)); }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }
  function filesHtml(files) {
    return (files || []).map((f) => `<button class="chip" data-file="${esc(f.path)}">📎 ${esc(f.name)} <span class="muted">${f.size ? fmtSize(f.size) : ''}</span></button>`).join('');
  }
  function linksHtml(links) {
    return (links || []).map((l) => `<a class="chip" href="${esc(l.url)}" target="_blank" rel="noopener">🔗 ${esc(l.label || l.url)}</a>`).join('');
  }
  function wireFiles(root, bucket) {
    root.querySelectorAll('[data-file]').forEach((b) => b.onclick = () => openFile(bucket || 'materials', b.dataset.file));
  }

  let myClassesCache = null;
  async function myClasses() {
    if (myClassesCache) return myClassesCache;
    const { data } = await sb.from('class_teachers').select('classes(id, course, section, archived)').eq('teacher_id', state.profile.id);
    myClassesCache = (Array.isArray(data) ? data : []).map((r) => r.classes).filter((k) => k && !k.archived)
      .sort((a, b) => (a.course + a.section).localeCompare(b.course + b.section, undefined, { numeric: true }));
    return myClassesCache;
  }
  async function classPickerHtml(checkedIds) {
    const list = await myClasses();
    return `<div class="field"><label>Post to these classes</label>
      <div class="picker">
        <label class="pick-all"><input type="checkbox" data-all> All my classes</label>
        ${list.map((k) => `<label><input type="checkbox" name="cls" value="${k.id}" ${checkedIds.includes(k.id) ? 'checked' : ''}> ${esc(k.course)} – ${esc(k.section)}</label>`).join('')}
      </div></div>`;
  }
  function wirePicker(root) {
    const all = root.querySelector('[data-all]'); const boxes = [...root.querySelectorAll('input[name=cls]')];
    const sync = () => { all.checked = boxes.every((b) => b.checked); };
    all.onchange = () => { boxes.forEach((b) => { b.checked = all.checked; }); };
    boxes.forEach((b) => { b.onchange = sync; }); sync();
    return () => boxes.filter((b) => b.checked).map((b) => b.value);
  }
  // Editable list of links: [{url,label}]
  function linksEditorHtml(links) {
    return `<div class="field"><label>Links <span class="muted small">(Claude Slides, Google Slides, YouTube…)</span></label>
      <div class="links-ed">${(links.length ? links : [{ url: '', label: '' }]).map(linkRow).join('')}</div>
      <button type="button" class="btn small ghost" data-addlink>+ Another link</button></div>`;
  }
  function linkRow(l) {
    return `<div class="row link-row"><input type="url" placeholder="https://…" value="${esc(l.url)}" style="flex:2;min-width:150px">
      <input type="text" placeholder="Label (optional)" value="${esc(l.label || '')}" style="flex:1;min-width:110px"></div>`;
  }
  function wireLinks(root) {
    root.querySelector('[data-addlink]').onclick = () => root.querySelector('.links-ed').insertAdjacentHTML('beforeend', linkRow({ url: '' }));
    return () => {
      const out = [];
      for (const r of root.querySelectorAll('.link-row')) {
        const [u, l] = r.querySelectorAll('input');
        const url = u.value.trim(); if (!url) continue;
        if (!isUrl(url)) throw new Error('This doesn\'t look like a web link: ' + url);
        out.push({ url, label: l.value.trim() });
      }
      return out;
    };
  }

  // =================================================================
  // STREAM (announcements)
  // =================================================================
  async function classStream(c, body) {
    const teacher = asTeacher();
    body.innerHTML = '<div class="muted loading">Loading announcements…</div>';
    let { data: anns, error } = await sb.from('announcements')
      .select('id, author_id, title, body, links, files, pinned, published, created_at, updated_at, announcement_classes!inner(class_id)')
      .eq('announcement_classes.class_id', c.id)
      .order('pinned', { ascending: false }).order('created_at', { ascending: false });
    if (!body.isConnected) return;
    if (error) { body.innerHTML = `${errorBox(error)}`; return; }
    if (state.preview) anns = anns.filter((a) => a.published);
    let targets = {};
    if (teacher && anns.length) {
      const { data: links } = await sb.from('announcement_classes').select('announcement_id, classes(section)').in('announcement_id', anns.map((a) => a.id));
      (links || []).forEach((l) => { (targets[l.announcement_id] = targets[l.announcement_id] || []).push(l.classes ? l.classes.section : '?'); });
    }
    body.innerHTML = `
      ${teacher ? '<div class="row" style="justify-content:flex-end;margin-bottom:10px"><button class="btn primary" id="new-ann">+ New announcement</button></div>' : ''}
      ${anns.length ? anns.map((a) => `
        <article class="card ann" data-id="${a.id}">
          <div class="row spread">
            <div class="card-title">${a.pinned ? '<span class="pill maroon">📌 Pinned</span> ' : ''}${esc(a.title)}</div>
            ${teacher ? `<div class="row"><button class="btn small ghost" data-act="pin">${a.pinned ? 'Unpin' : 'Pin'}</button><button class="btn small ghost" data-act="edit">Edit</button><button class="btn small ghost" data-act="del" style="color:var(--bad)">Delete</button></div>` : ''}
          </div>
          <div class="muted small">${fmtDate(a.created_at)}${teacher && targets[a.id] ? ' · Posted to ' + esc(targets[a.id].sort().join(', ')) : ''}${!a.published ? ' · <strong>Draft (hidden)</strong>' : ''}</div>
          ${a.body ? `<div class="ann-body">${richText(a.body)}</div>` : ''}
          ${(a.links && a.links.length) || (a.files && a.files.length) ? `<div class="chips">${linksHtml(a.links)}${filesHtml(a.files)}</div>` : ''}
        </article>`).join('') : `<div class="empty">${teacher ? 'No announcements yet. Post one to this class (and any others) with <strong>+ New announcement</strong>.' : 'No announcements yet.'}</div>`}
      <dialog id="ann-dlg" class="wide"></dialog>`;
    wireFiles(body);
    if (!teacher) return;
    document.getElementById('new-ann').onclick = () => annDialog(c, null, () => classStream(c, body));
    body.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
      const a = anns.find((x) => x.id === b.closest('[data-id]').dataset.id);
      if (b.dataset.act === 'edit') return annDialog(c, a, () => classStream(c, body));
      if (b.dataset.act === 'pin') {
        const { error: e } = await sb.from('announcements').update({ pinned: !a.pinned }).eq('id', a.id);
        if (e) return toast(friendlyError(e));
        return classStream(c, body);
      }
      if (b.dataset.act === 'del') {
        const n = (targets[a.id] || []).length;
        if (!confirm(`Delete "${a.title}"${n > 1 ? ` from all ${n} classes it was posted to` : ''}? This cannot be undone.`)) return;
        const { error: e } = await sb.from('announcements').delete().eq('id', a.id);
        if (e) return toast(friendlyError(e));
        const paths = (a.files || []).map((f) => f.path);
        if (paths.length) await sb.storage.from('materials').remove(paths);
        toast('Announcement deleted'); classStream(c, body);
      }
    });
  }

  async function annDialog(c, a, done) {
    const dlg = document.getElementById('ann-dlg');
    let current = [c.id];
    if (a) {
      const { data } = await sb.from('announcement_classes').select('class_id').eq('announcement_id', a.id);
      current = (data || []).map((x) => x.class_id);
    }
    let files = a ? [...(a.files || [])] : [];
    dlg.innerHTML = `
      <form method="dialog" id="ann-form">
        <h2 style="margin-top:0">${a ? 'Edit announcement' : 'New announcement'}</h2>
        <div class="field"><label for="a-title">Title</label><input id="a-title" type="text" required value="${esc(a ? a.title : '')}" placeholder="e.g. No class on Friday"></div>
        <div class="field"><label for="a-body">Message</label><textarea id="a-body" rows="6" placeholder="Write your announcement. Web links become clickable.">${esc(a ? a.body : '')}</textarea></div>
        ${linksEditorHtml(a ? a.links || [] : [])}
        <div class="field"><label>Attachments <span class="muted small">(PDF, images, up to 25 MB each)</span></label>
          <div id="a-files" class="chips"></div>
          <input type="file" id="a-file" multiple hidden>
          <button type="button" class="btn small ghost" id="a-attach">+ Attach a file</button></div>
        ${await classPickerHtml(current)}
        <label class="row" style="font-weight:500"><input type="checkbox" id="a-pin" ${a && a.pinned ? 'checked' : ''}> Pin to the top</label>
        <div class="row" style="justify-content:flex-end;margin-top:12px">
          <button class="btn" value="cancel" formnovalidate>Cancel</button>
          <button class="btn primary" id="a-save" value="ok">${a ? 'Save' : 'Post'}</button>
        </div>
      </form>`;
    const getLinks = wireLinks(dlg); const getClasses = wirePicker(dlg);
    const drawFiles = () => {
      document.getElementById('a-files').innerHTML = files.map((f, i) =>
        `<span class="chip">📎 ${esc(f.name)} ${f.file ? '' : `<span class="muted">${fmtSize(f.size || 0)}</span>`}<button type="button" class="x" data-rm="${i}" aria-label="Remove">×</button></span>`).join('');
      dlg.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { files.splice(+b.dataset.rm, 1); drawFiles(); });
    };
    drawFiles();
    const fi = document.getElementById('a-file');
    document.getElementById('a-attach').onclick = () => fi.click();
    fi.onchange = () => { for (const f of fi.files) files.push({ name: f.name, size: f.size, file: f }); fi.value = ''; drawFiles(); };
    dlg.showModal();
    document.getElementById('ann-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const btn = document.getElementById('a-save');
      try {
        const links = getLinks(); const classIds = getClasses();
        if (!classIds.length) throw new Error('Tick at least one class.');
        busy(btn, true, files.some((f) => f.file) ? 'Uploading…' : 'Saving…');
        const finalFiles = [];
        for (const f of files) finalFiles.push(f.file ? await uploadTeacherFile(f.file) : f);
        const rec = { title: document.getElementById('a-title').value.trim(), body: document.getElementById('a-body').value.trim(),
          links, files: finalFiles, pinned: document.getElementById('a-pin').checked, updated_at: new Date().toISOString() };
        let id = a && a.id;
        if (a) {
          const { error } = await sb.from('announcements').update(rec).eq('id', id); if (error) throw error;
          const removed = (a.files || []).filter((f) => !finalFiles.some((g) => g.path === f.path)).map((f) => f.path);
          if (removed.length) await sb.storage.from('materials').remove(removed);
          const drop = current.filter((x) => !classIds.includes(x));
          if (drop.length) { const r = await sb.from('announcement_classes').delete().eq('announcement_id', id).in('class_id', drop); if (r.error) throw r.error; }
        } else {
          const { data, error } = await sb.from('announcements').insert(rec).select('id').single(); if (error) throw error;
          id = data.id;
        }
        const add = classIds.filter((x) => !a || !current.includes(x));
        if (add.length) { const r = await sb.from('announcement_classes').insert(add.map((k) => ({ announcement_id: id, class_id: k }))); if (r.error) throw r.error; }
        dlg.close(); toast(a ? 'Saved' : `Posted to ${classIds.length} class${classIds.length > 1 ? 'es' : ''}`); done();
      } catch (err) { toast(friendlyError(err)); } finally { busy(btn, false); }
    });
  }

  // =================================================================
  // MATERIALS (decks, files, links) grouped by week/topic
  // =================================================================
  async function classMaterials(c, body) {
    const teacher = asTeacher();
    body.innerHTML = '<div class="muted loading">Loading materials…</div>';
    let { data: mats, error } = await sb.from('materials').select('*').eq('class_id', c.id)
      .order('sort_order').order('created_at');
    if (!body.isConnected) return;
    if (error) { body.innerHTML = `${errorBox(error)}`; return; }
    if (state.preview) mats = mats.filter((m) => m.published);
    const topics = [];
    for (const m of mats) if (!topics.includes(m.topic)) topics.push(m.topic);
    body.innerHTML = `
      ${teacher ? '<div class="row" style="justify-content:flex-end;margin-bottom:10px"><button class="btn primary" id="new-mat">+ Add material</button></div>' : ''}
      ${topics.length ? topics.map((t) => `
        <section class="topic"><h2>${esc(t)}</h2>
          ${mats.filter((m) => m.topic === t).map((m) => `
            <div class="card mat" data-id="${m.id}">
              <div class="row spread">
                <div class="row" style="flex:1;min-width:0">
                  <span class="mat-ico">${m.kind === 'link' ? '🔗' : /\.pdf$/i.test(m.file_name || '') ? '📄' : '📎'}</span>
                  <div style="min-width:0">
                    ${m.kind === 'link'
                      ? `<a class="card-title" href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.title)}</a>`
                      : `<button class="linklike card-title" data-file="${esc(m.file_path)}">${esc(m.title)}</button>`}
                    ${m.notes ? `<div class="small">${richText(m.notes)}</div>` : ''}
                    ${!m.published ? '<div class="small"><strong>Hidden from students</strong></div>' : ''}
                  </div>
                </div>
                ${teacher ? `<div class="row mat-actions"><button class="btn small ghost" data-act="vis">${m.published ? 'Hide' : 'Show'}</button><button class="btn small ghost" data-act="edit">Edit</button><button class="btn small ghost" data-act="del" style="color:var(--bad)">Delete</button></div>` : ''}
              </div>
            </div>`).join('')}
        </section>`).join('') : `<div class="empty">${teacher ? 'No materials yet. Add decks (PDF) or links with <strong>+ Add material</strong>, grouped by week or topic.' : 'No materials posted yet.'}</div>`}
      <dialog id="mat-dlg" class="wide"></dialog>`;
    wireFiles(body);
    if (!teacher) return;
    document.getElementById('new-mat').onclick = () => matDialog(c, null, topics, () => classMaterials(c, body));
    body.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
      const m = mats.find((x) => x.id === b.closest('[data-id]').dataset.id);
      if (b.dataset.act === 'edit') return matDialog(c, m, topics, () => classMaterials(c, body));
      if (b.dataset.act === 'vis') {
        const { error: e } = await sb.from('materials').update({ published: !m.published }).eq('id', m.id);
        if (e) return toast(friendlyError(e));
        toast(m.published ? 'Hidden from students' : 'Visible to students'); return classMaterials(c, body);
      }
      if (b.dataset.act === 'del') {
        if (!confirm(`Delete "${m.title}" from ${c.course} – ${c.section}?`)) return;
        const { error: e } = await sb.from('materials').delete().eq('id', m.id);
        if (e) return toast(friendlyError(e));
        if (m.file_path) {   // remove the file only if no other class still uses it
          const { count } = await sb.from('materials').select('id', { count: 'exact', head: true }).eq('file_path', m.file_path);
          if (!count) await sb.storage.from('materials').remove([m.file_path]);
        }
        toast('Deleted'); classMaterials(c, body);
      }
    });
  }

  async function matDialog(c, m, topics, done) {
    const dlg = document.getElementById('mat-dlg');
    let file = null;
    dlg.innerHTML = `
      <form method="dialog" id="mat-form">
        <h2 style="margin-top:0">${m ? 'Edit material' : 'Add material'}</h2>
        <div class="field"><label for="m-title">Title</label><input id="m-title" type="text" required value="${esc(m ? m.title : '')}" placeholder="e.g. Module 6 deck: Statistics"></div>
        <div class="field"><label for="m-topic">Week or topic</label><input id="m-topic" type="text" list="m-topics" required value="${esc(m ? m.topic : (topics[topics.length - 1] || 'Week 1'))}">
          <datalist id="m-topics">${topics.map((t) => `<option value="${esc(t)}">`).join('')}</datalist></div>
        ${m ? '' : `<div class="field"><label>Type</label><div class="row">
          <label class="row" style="font-weight:500;margin:0"><input type="radio" name="kind" value="link" checked> Link</label>
          <label class="row" style="font-weight:500;margin:0"><input type="radio" name="kind" value="file"> Upload a file</label></div></div>`}
        <div class="field" id="m-url-f" ${m && m.kind === 'file' ? 'hidden' : ''}><label for="m-url">Link</label><input id="m-url" type="url" placeholder="https://…" value="${esc(m && m.url ? m.url : '')}"></div>
        <div class="field" id="m-file-f" hidden><label>File <span class="muted small">(PDF best; up to 25 MB, smaller is kinder to students' data)</span></label>
          <input type="file" id="m-file" accept=".pdf,.pptx,.docx,.xlsx,image/*"><div class="small muted" id="m-file-info"></div></div>
        ${m && m.kind === 'file' ? `<p class="small muted">File: ${esc(m.file_name || '')}. To replace it, delete this material and add it again.</p>` : ''}
        <div class="field"><label for="m-notes">Note for students <span class="muted small">(optional)</span></label><input id="m-notes" type="text" value="${esc(m ? m.notes || '' : '')}"></div>
        ${m ? '' : await classPickerHtml([c.id])}
        <label class="row" style="font-weight:500"><input type="checkbox" id="m-pub" ${!m || m.published ? 'checked' : ''}> Visible to students now</label>
        <div class="row" style="justify-content:flex-end;margin-top:12px">
          <button class="btn" value="cancel" formnovalidate>Cancel</button>
          <button class="btn primary" id="m-save" value="ok">${m ? 'Save' : 'Add'}</button>
        </div>
      </form>`;
    const getClasses = m ? () => [c.id] : wirePicker(dlg);
    const kind = () => m ? m.kind : dlg.querySelector('input[name=kind]:checked').value;
    dlg.querySelectorAll('input[name=kind]').forEach((r) => r.onchange = () => {
      document.getElementById('m-url-f').hidden = kind() !== 'link';
      document.getElementById('m-file-f').hidden = kind() !== 'file';
    });
    const fi = document.getElementById('m-file');
    fi.onchange = () => {
      file = fi.files[0] || null;
      const t = document.getElementById('m-title');
      if (file && !t.value) t.value = file.name.replace(/\.[^.]+$/, '');
      document.getElementById('m-file-info').innerHTML = file ? `${esc(file.name)} · ${fmtSize(file.size)}${file.size > 10 * 1048576 ? ' — large file; consider posting a Google Drive link instead' : ''}` : '';
    };
    dlg.showModal();
    document.getElementById('mat-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const btn = document.getElementById('m-save');
      try {
        const base = { title: document.getElementById('m-title').value.trim(), topic: document.getElementById('m-topic').value.trim() || 'General',
          notes: document.getElementById('m-notes').value.trim() || null, published: document.getElementById('m-pub').checked };
        if (kind() === 'link') {
          const url = document.getElementById('m-url').value.trim();
          if (!isUrl(url)) throw new Error('Please paste a full web link starting with https://');
          base.url = url;
        }
        if (m) {
          busy(btn, true, 'Saving…');
          const { error } = await sb.from('materials').update(base).eq('id', m.id); if (error) throw error;
        } else {
          const classIds = getClasses();
          if (!classIds.length) throw new Error('Tick at least one class.');
          if (kind() === 'file') {
            if (!file) throw new Error('Choose a file to upload.');
            busy(btn, true, 'Uploading…');
            const up = await uploadTeacherFile(file);
            Object.assign(base, { file_path: up.path, file_name: up.name });
          } else busy(btn, true, 'Saving…');
          const sort = Math.floor(Date.now() / 1000);
          const { error } = await sb.from('materials').insert(classIds.map((k) => ({ ...base, kind: kind(), class_id: k, sort_order: sort })));
          if (error) throw error;
        }
        dlg.close(); toast(m ? 'Saved' : 'Added'); done();
      } catch (err) { toast(friendlyError(err)); } finally { busy(btn, false); }
    });
  }

  // Student home: latest announcements from all classes
  async function latestAnnouncementsHtml() {
    const { data } = await sb.from('announcements')
      .select('id, title, body, pinned, created_at, announcement_classes(class_id, classes(id, course, section))')
      .order('created_at', { ascending: false }).limit(5);
    if (!Array.isArray(data) || !data.length) return '';
    return `<h2>Latest announcements</h2>${data.map((a) => {
      const k = (a.announcement_classes || []).map((x) => x.classes).filter(Boolean)[0];
      return `<a class="card link" href="${k ? '#/class/' + k.id + '/stream' : '#/'}">
        <div class="card-title">${a.pinned ? '📌 ' : ''}${esc(a.title)}</div>
        <div class="muted small">${k ? esc(k.course + ' – ' + k.section) + ' · ' : ''}${fmtDate(a.created_at)}</div>
        ${a.body ? `<div class="small clamp">${esc(a.body)}</div>` : ''}</a>`;
    }).join('')}`;
  }

  // =================================================================
  // ASSIGNMENTS AND SUBMISSIONS
  // =================================================================
  const fmtDue = (d) => d ? new Date(d).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No due date';
  const toLocalInput = (d) => { if (!d) return ''; const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const fromLocalInput = (v) => v ? new Date(v).toISOString() : null;
  const num = (v) => (v === null || v === undefined || v === '' ? '' : String(+(+v).toFixed(2)));

  // Status of one student's work on one assignment.
  function workStatus(a, s, d) {
    const now = Date.now();
    if (!(s && s.returned_at) && d && d.score !== null && d.score !== undefined)
      return { key: 'scored', label: `Scored ${num(d.score)}, not returned`, cls: '' };
    if (s && s.returned_at) return { key: 'graded', label: s.score !== null && s.score !== undefined ? `Graded ${num(s.score)}/${num(a.points)}` : 'Returned', cls: 'ok' };
    if (s && s.submitted_at) {
      const late = a.due_at && new Date(s.submitted_at) > new Date(a.due_at);
      return late ? { key: 'late', label: 'Turned in late', cls: 'warn' } : { key: 'submitted', label: 'Turned in', cls: 'maroon' };
    }
    if (a.due_at && now > new Date(a.due_at)) return { key: 'missing', label: 'Missing', cls: 'bad' };
    return { key: 'assigned', label: 'Not yet turned in', cls: '' };
  }
  const pill = (st) => `<span class="pill ${st.cls}">${esc(st.label)}</span>`;
  const latePolicyText = (a) => a.late_policy === 'none' ? 'No late work accepted'
    : a.late_policy === 'penalty' ? `Late work loses ${num(a.late_penalty_pct)}%` : 'Late work accepted';

  // ---------- photo shrinking (keeps phones' big photos small) ----------
  async function shrinkImage(file, maxSide = 1800, quality = 0.82) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) return file;
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', quality));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch (e) { return file; }   // browser can't read it: upload as is
  }
  const acceptFor = (a) => [a.allowed_types.includes('pdf') ? '.pdf,application/pdf' : '', a.allowed_types.includes('image') ? 'image/*' : ''].filter(Boolean).join(',');
  function allowedFile(a, f) {
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') return a.allowed_types.includes('pdf');
    if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) return a.allowed_types.includes('image');
    return false;
  }

  // Gradebook component picker for assignments. Categories are matched across classes by name,
  // so "Group Project" in one Math 10 section goes to "Group Project" in every ticked section.
  const catKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
  async function loadCatsFor(classIds) {
    const { data } = await sb.from('grade_categories').select('id, class_id, name, sort_order').in('class_id', classIds).order('sort_order');
    return Array.isArray(data) ? data : [];
  }
  function findCat(cats, classId, key) {
    const mine = cats.filter((g) => g.class_id === classId);
    return mine.find((g) => catKey(g.name) === key) || (key === 'assignments' ? mine.find((g) => /assign/i.test(g.name)) : null);
  }
  async function resolveCategory(cats, classId, key, label) {
    const hit = findCat(cats, classId, key);
    if (hit) return hit.id;
    const { data: g, error } = await sb.from('grade_categories').insert({ class_id: classId, name: label, weight: 0, sort_order: 90 }).select('id').single();
    if (error) throw error;
    cats.push({ id: g.id, class_id: classId, name: label, sort_order: 90 });
    return g.id;
  }
  function catOptions(cats, currentClassId, includeNone, selectedKey) {
    const seen = new Map();
    [...cats.filter((g) => g.class_id === currentClassId), ...cats.filter((g) => g.class_id !== currentClassId)]
      .forEach((g) => { const k = catKey(g.name); if (k && !seen.has(k)) seen.set(k, g.name.trim()); });
    if (![...seen.keys()].some((k) => /assign/.test(k))) seen.set('assignments', 'Assignments');
    const opts = [...seen].map(([k, n]) => `<option value="${esc(k)}" ${k === selectedKey ? 'selected' : ''}>${esc(n)}</option>`);
    if (includeNone) opts.push(`<option value="" ${selectedKey === '' ? 'selected' : ''}>Don't add to the gradebook</option>`);
    return { html: opts.join(''), names: seen };
  }

  // ---------- list ----------
  async function classWork(c, body) {
    const teacher = asTeacher();
    body.innerHTML = '<div class="muted loading">Loading assignments…</div>';
    const q = sb.from('assignments').select('*').eq('class_id', c.id).order('due_at', { ascending: true, nullsFirst: false }).order('created_at');
    const [{ data: list0, error }, subsRes, rosterRes] = await Promise.all([
      q,
      sb.from('submissions').select('assignment_id, roster_id, submitted_at, returned_at, score').eq('class_id', c.id),
      teacher ? sb.from('roster').select('id', { count: 'exact', head: true }).eq('class_id', c.id).eq('status', 'active') : Promise.resolve({ count: 0 })
    ]);
    if (!body.isConnected) return;
    if (error) { body.innerHTML = `${errorBox(error)}`; return; }
    let subs = Array.isArray(subsRes.data) ? subsRes.data : [];
    let list = list0;
    if (state.preview) { list = list.filter((a) => a.published); subs = subs.filter((s) => s.roster_id === state.preview.rosterId); }
    const n = rosterRes.count || 0;
    const now = Date.now();
    const card = (a) => {
      const mine = subs.filter((s) => s.assignment_id === a.id);
      let right;
      if (teacher) {
        const turned = mine.filter((s) => s.submitted_at).length;
        const toGrade = mine.filter((s) => s.submitted_at && !s.returned_at).length;   // includes scored-but-unreturned
        right = `<div class="small muted" style="text-align:right">${turned}/${n} turned in${toGrade ? `<br><strong style="color:var(--maroon)">${toGrade} to grade</strong>` : ''}</div>`;
      } else right = pill(workStatus(a, mine[0]));
      return `<a class="card link" href="#/class/${c.id}/work/${a.id}">
        <div class="row spread"><div style="min-width:0"><div class="card-title">${esc(a.title)}</div>
          <div class="muted small">Due ${esc(fmtDue(a.due_at))} · ${num(a.points)} pts${!a.published ? ' · <strong>Draft (hidden)</strong>' : ''}</div></div>${right}</div></a>`;
    };
    const upcoming = list.filter((a) => !a.due_at || new Date(a.due_at) >= now);
    const past = list.filter((a) => a.due_at && new Date(a.due_at) < now).reverse();
    body.innerHTML = `
      ${teacher ? '<div class="row" style="justify-content:flex-end;margin-bottom:10px"><button class="btn primary" id="new-asg">+ New assignment</button></div>' : ''}
      ${list.length ? `
        ${upcoming.length ? `<h2>Upcoming</h2>${upcoming.map(card).join('')}` : ''}
        ${past.length ? `<h2>Past due</h2>${past.map(card).join('')}` : ''}`
      : `<div class="empty">${teacher ? 'No assignments yet. Create one with <strong>+ New assignment</strong>.' : 'No assignments yet.'}</div>`}
      <dialog id="asg-dlg" class="wide"></dialog>`;
    if (teacher) document.getElementById('new-asg').onclick = () => asgDialog(c, null, (id) => { location.hash = `#/class/${c.id}/work/${id}`; });
  }

  // ---------- create / edit (teacher) ----------
  async function asgDialog(c, a, done) {
    const dlg = document.getElementById('asg-dlg');
    let files = a ? [...(a.files || [])] : [];
    const types = a ? a.allowed_types : ['pdf', 'image'];
    // gradebook component choices
    const allIds = a ? [c.id] : (await myClasses()).map((k) => k.id);
    const cats = await loadCatsFor(allIds.length ? allIds : [c.id]);
    let curKey = '';
    if (a && a.grade_item_id) {
      const { data: gi } = await sb.from('grade_items').select('category_id').eq('id', a.grade_item_id).maybeSingle();
      const g = gi && cats.find((x) => x.id === gi.category_id); curKey = g ? catKey(g.name) : '';
    } else if (!a) {
      const g = findCat(cats, c.id, 'assignments'); curKey = g ? catKey(g.name) : 'assignments';
    }
    const hasItem = !!(a && a.grade_item_id);
    const catSel = catOptions(cats, c.id, !hasItem, curKey);
    dlg.innerHTML = `
      <form method="dialog" id="asg-form">
        <h2 style="margin-top:0">${a ? 'Edit assignment' : 'New assignment'}</h2>
        <div class="field"><label for="g-title">Title</label><input id="g-title" type="text" required value="${esc(a ? a.title : '')}" placeholder="e.g. Problem Set 3"></div>
        <div class="field"><label for="g-ins">Instructions</label><textarea id="g-ins" rows="5" placeholder="What should students do? Web links become clickable.">${esc(a ? a.instructions : '')}</textarea></div>
        ${linksEditorHtml(a ? a.links || [] : [])}
        <div class="field"><label>Attach files for students <span class="muted small">(optional)</span></label>
          <div id="g-files" class="chips"></div><input type="file" id="g-file" multiple hidden>
          <button type="button" class="btn small ghost" id="g-attach">+ Attach a file</button></div>
        <div class="grid2">
          <div class="field"><label for="g-due">Due date and time</label><input id="g-due" type="datetime-local" value="${toLocalInput(a ? a.due_at : null)}"></div>
          <div class="field"><label for="g-pts">Points</label><input id="g-pts" type="text" inputmode="decimal" value="${a ? num(a.points) : '10'}" required></div>
        </div>
        <div class="field"><label>Students can</label>
          <label class="row" style="font-weight:500;margin:0 0 6px"><input type="checkbox" id="g-pdf" ${types.includes('pdf') && (!a || a.accept_files) ? 'checked' : ''}> Upload PDF files</label>
          <label class="row" style="font-weight:500;margin:0 0 6px"><input type="checkbox" id="g-img" ${types.includes('image') && (!a || a.accept_files) ? 'checked' : ''}> Upload photos (shrunk automatically)</label>
          <label class="row" style="font-weight:500;margin:0"><input type="checkbox" id="g-text" ${a && a.accept_text ? 'checked' : ''}> Type an answer</label></div>
        <div class="grid2">
          <div class="field"><label for="g-late">Late work</label>
            <select id="g-late">
              <option value="allow" ${!a || a.late_policy === 'allow' ? 'selected' : ''}>Accept, no penalty</option>
              <option value="penalty" ${a && a.late_policy === 'penalty' ? 'selected' : ''}>Accept with a penalty</option>
              <option value="none" ${a && a.late_policy === 'none' ? 'selected' : ''}>Don't accept late work</option></select></div>
          <div class="field" id="g-pen-f" ${a && a.late_policy === 'penalty' ? '' : 'hidden'}><label for="g-pen">Penalty (%)</label><input id="g-pen" type="text" inputmode="decimal" value="${a ? num(a.late_penalty_pct) : '10'}"></div>
        </div>
        <div class="field"><label for="g-close">Stop accepting work after <span class="muted small">(optional)</span></label><input id="g-close" type="datetime-local" value="${toLocalInput(a ? a.close_at : null)}"></div>
        ${a ? '' : await classPickerHtml([c.id])}
        <div class="field"><label for="g-cat">Gradebook component</label>
          <select id="g-cat">${catSel.html}</select>
          <div class="muted small" id="g-cat-note" style="margin-top:4px"></div></div>
        <label class="row" style="font-weight:500"><input type="checkbox" id="g-pub" ${!a || a.published ? 'checked' : ''}> Visible to students now</label>
        <div class="row" style="justify-content:flex-end;margin-top:12px">
          <button class="btn" value="cancel" formnovalidate>Cancel</button>
          <button class="btn primary" id="g-save" value="ok">${a ? 'Save' : 'Create'}</button></div>
      </form>`;
    const getLinks = wireLinks(dlg);
    const getClasses = a ? () => [c.id] : wirePicker(dlg);
    const catEl = document.getElementById('g-cat');
    const noteCat = async () => {
      const key = catEl.value; const el = document.getElementById('g-cat-note');
      if (!key) { el.textContent = 'Scores will stay on the assignment only.'; return; }
      const label = catSel.names.get(key) || key;
      const missing = getClasses().filter((k) => !findCat(cats, k, key));
      if (!missing.length) { el.textContent = 'A score column will be added under "' + label + '".'; return; }
      const names = (await myClasses()).filter((k) => missing.includes(k.id)).map((k) => k.course + ' – ' + k.section);
      el.innerHTML = '<span style="color:var(--maroon)">' + esc(names.join(', ')) + ' ' + (missing.length > 1 ? "don't" : "doesn't") + ' have "' + esc(label) +
        '" yet. It will be added there with weight 0%. Set its weight in that class\'s Gradebook › Setup.</span>';
    };
    catEl.onchange = noteCat; dlg.addEventListener('change', (ev) => { if (ev.target.name === 'cls' || ev.target.hasAttribute('data-all')) noteCat(); });
    noteCat();
    const lateSel = document.getElementById('g-late');
    lateSel.onchange = () => { document.getElementById('g-pen-f').hidden = lateSel.value !== 'penalty'; };
    const drawFiles = () => {
      document.getElementById('g-files').innerHTML = files.map((f, i) => `<span class="chip">📎 ${esc(f.name)}<button type="button" class="x" data-rm="${i}" aria-label="Remove">×</button></span>`).join('');
      dlg.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { files.splice(+b.dataset.rm, 1); drawFiles(); });
    };
    drawFiles();
    const fi = document.getElementById('g-file');
    document.getElementById('g-attach').onclick = () => fi.click();
    fi.onchange = () => { for (const f of fi.files) files.push({ name: f.name, size: f.size, file: f }); fi.value = ''; drawFiles(); };
    dlg.showModal();
    document.getElementById('asg-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const btn = document.getElementById('g-save');
      try {
        const pts = parseFloat(document.getElementById('g-pts').value);
        if (!(pts > 0)) throw new Error('Points must be more than 0.');
        const allowed = [document.getElementById('g-pdf').checked ? 'pdf' : null, document.getElementById('g-img').checked ? 'image' : null].filter(Boolean);
        const acceptText = document.getElementById('g-text').checked;
        if (!allowed.length && !acceptText) throw new Error('Choose at least one way for students to answer.');
        const late = lateSel.value;
        const pen = late === 'penalty' ? parseFloat(document.getElementById('g-pen').value) : 0;
        if (late === 'penalty' && !(pen >= 0 && pen <= 100)) throw new Error('Penalty must be between 0 and 100.');
        const classIds = getClasses();
        if (!classIds.length) throw new Error('Tick at least one class.');
        const links = getLinks();
        busy(btn, true, files.some((f) => f.file) ? 'Uploading…' : 'Saving…');
        const finalFiles = [];
        for (const f of files) finalFiles.push(f.file ? await uploadTeacherFile(f.file) : f);
        const rec = {
          title: document.getElementById('g-title').value.trim(), instructions: document.getElementById('g-ins').value.trim(),
          links, files: finalFiles, due_at: fromLocalInput(document.getElementById('g-due').value),
          close_at: fromLocalInput(document.getElementById('g-close').value), points: pts,
          accept_files: allowed.length > 0, allowed_types: allowed.length ? allowed : ['pdf', 'image'], accept_text: acceptText,
          late_policy: late, late_penalty_pct: pen || 0, published: document.getElementById('g-pub').checked
        };
        if (a) {
          const { error } = await sb.from('assignments').update(rec).eq('id', a.id); if (error) throw error;
          const key = catEl.value;
          if (a.grade_item_id) {
            const upd = { title: rec.title, max_points: pts };
            if (key && key !== curKey) upd.category_id = await resolveCategory(cats, c.id, key, catSel.names.get(key) || key);
            if (a.points !== pts || a.title !== rec.title || upd.category_id) {
              const { error: ue } = await sb.from('grade_items').update(upd).eq('id', a.grade_item_id); if (ue) throw ue;
            }
          } else if (key) {
            const cat = await resolveCategory(cats, c.id, key, catSel.names.get(key) || key);
            const { data: gi, error: ge } = await sb.from('grade_items').insert({ class_id: c.id, category_id: cat, title: rec.title, max_points: pts,
              given_on: rec.due_at ? rec.due_at.slice(0, 10) : null }).select('id').single();
            if (ge) throw ge;
            await sb.from('assignments').update({ grade_item_id: gi.id }).eq('id', a.id);
          }
          dlg.close(); toast('Saved'); done(a.id); return;
        }
        const gbKey = catEl.value;
        let firstId = null;
        for (const k of classIds) {
          let grade_item_id = null;
          if (gbKey) {
            const cat = await resolveCategory(cats, k, gbKey, catSel.names.get(gbKey) || gbKey);
            const { data: gi, error: ge } = await sb.from('grade_items').insert({ class_id: k, category_id: cat, title: rec.title, max_points: pts,
              given_on: rec.due_at ? rec.due_at.slice(0, 10) : null }).select('id').single();
            if (ge) throw ge;
            grade_item_id = gi.id;
          }
          const { data, error } = await sb.from('assignments').insert({ ...rec, class_id: k, grade_item_id }).select('id').single();
          if (error) throw error;
          if (k === c.id) firstId = data.id;
        }
        dlg.close(); toast(`Created in ${classIds.length} class${classIds.length > 1 ? 'es' : ''}`);
        firstId ? done(firstId) : classWork(c, document.getElementById('tab-body'));
      } catch (err) { toast(friendlyError(err)); } finally { busy(btn, false); }
    });
  }

  // ---------- one assignment ----------
  async function viewAssignment(c, id, body) {
    body.innerHTML = '<div class="muted loading">Loading…</div>';
    const { data: a, error } = await sb.from('assignments').select('*').eq('id', id).maybeSingle();
    if (!body.isConnected) return;
    if (error && friendlyError(error) === OFFLINE_MSG) { body.innerHTML = errorBox(error); return; }
    if (error || !a || (state.preview && !a.published)) { body.innerHTML = `<div class="empty">This assignment isn't available.<br><a href="#/class/${c.id}/work">Back to assignments</a></div>`; return; }
    const head = `
      <a class="small" href="#/class/${c.id}/work">← All assignments</a>
      <div class="card" style="margin-top:8px">
        <div class="card-title" style="font-size:1.2rem">${esc(a.title)}</div>
        <div class="muted small">Due ${esc(fmtDue(a.due_at))} · ${num(a.points)} points · ${esc(latePolicyText(a))}${a.close_at ? ' · Closes ' + esc(fmtDue(a.close_at)) : ''}${!a.published ? ' · <strong>Draft (hidden)</strong>' : ''}</div>
        ${a.instructions ? `<div class="ann-body">${richText(a.instructions)}</div>` : ''}
        ${(a.links || []).length || (a.files || []).length ? `<div class="chips">${linksHtml(a.links)}${filesHtml(a.files)}</div>` : ''}
        ${asTeacher() ? `<div class="row" style="justify-content:flex-end;margin-top:10px">
          <button class="btn small ghost" id="asg-edit">Edit</button><button class="btn small ghost" id="asg-del" style="color:var(--bad)">Delete</button></div>` : ''}
      </div>`;
    if (asTeacher()) return teacherAssignment(c, a, body, head);
    return studentAssignment(c, a, body, head);
  }

  // ---------- teacher: who turned in, grading ----------
  async function teacherAssignment(c, a, body, head) {
    let drafts = [];
    const [{ data: roster }, { data: subs }] = await Promise.all([
      sb.from('roster').select('id, class_no, surname, first_name, email').eq('class_id', c.id).eq('status', 'active')
        .order('class_no', { ascending: true, nullsFirst: false }).order('surname'),
      sb.from('submissions').select('*').eq('assignment_id', a.id),
      sb.from('grading_drafts').select('*').eq('assignment_id', a.id)
    ]).then(([r1, r2, r3]) => { drafts = Array.isArray(r3.data) ? r3.data : []; return [r1, r2]; });
    if (!body.isConnected) return;
    const R = Array.isArray(roster) ? roster : []; const S = Array.isArray(subs) ? subs : [];
    const byR = Object.fromEntries(S.map((s) => [s.roster_id, s]));
    const dByR = Object.fromEntries(drafts.map((d) => [d.roster_id, d]));
    const counts = { submitted: 0, late: 0, graded: 0, missing: 0, assigned: 0, scored: 0 };
    R.forEach((r) => counts[workStatus(a, byR[r.id], dByR[r.id]).key]++);
    const readyToReturn = drafts.filter((d) => d.score !== null && d.score !== undefined && !(byR[d.roster_id] && byR[d.roster_id].returned_at));
    let filter = 'all';
    const draw = () => {
      const rows = R.filter((r) => {
        const k = workStatus(a, byR[r.id], dByR[r.id]).key;
        return filter === 'all' || (filter === 'tograde' ? (k === 'submitted' || k === 'late' || k === 'scored') : filter === 'missing' ? (k === 'missing' || k === 'assigned') : k === 'graded');
      });
      body.innerHTML = head + `
        <div class="stats">
          <button class="stat ${filter === 'all' ? 'on' : ''}" data-f="all"><b>${R.length}</b>All</button>
          <button class="stat ${filter === 'tograde' ? 'on' : ''}" data-f="tograde"><b>${counts.submitted + counts.late + counts.scored}</b>To return</button>
          <button class="stat ${filter === 'graded' ? 'on' : ''}" data-f="graded"><b>${counts.graded}</b>Returned</button>
          <button class="stat ${filter === 'missing' ? 'on' : ''}" data-f="missing"><b>${counts.missing + counts.assigned}</b>${a.due_at && Date.now() > new Date(a.due_at) ? 'Missing' : 'Not yet'}</button>
        </div>
        ${readyToReturn.length ? `<div class="row spread card" style="padding:10px 14px"><span class="small">${readyToReturn.length} scored but not yet returned</span><button class="btn small primary" id="ret-all">Return all ${readyToReturn.length}</button></div>` : ''}
        ${R.length ? `<div class="table-wrap"><table class="tbl click">
          <thead><tr><th>No.</th><th>Student</th><th>Status</th><th>Score</th></tr></thead>
          <tbody>${rows.map((r) => { const s = byR[r.id]; const d = dByR[r.id];
            const sc = s && s.returned_at ? s.score : d ? d.score : null; return `<tr data-r="${r.id}">
            <td>${esc(r.class_no ?? '')}</td><td><strong>${esc(r.surname)}</strong>${r.first_name ? ', ' + esc(r.first_name) : ''}</td>
            <td>${pill(workStatus(a, s, d))}</td><td>${sc !== null && sc !== undefined ? num(sc) : '—'}</td></tr>`; }).join('')}</tbody>
        </table></div>` : '<div class="empty">No students in this class yet.</div>'}
        <dialog id="sub-dlg" class="wide"></dialog><dialog id="asg-dlg" class="wide"></dialog>`;
      wireFiles(body);
      body.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { filter = b.dataset.f; draw(); });
      body.querySelectorAll('tr[data-r]').forEach((tr) => tr.onclick = () => {
        const r = R.find((x) => x.id === tr.dataset.r);
        gradeDialog(c, a, r, byR[r.id], dByR[r.id], rows.map((x) => x.id), () => teacherAssignment(c, a, body, head));
      });
      const ra = document.getElementById('ret-all');
      if (ra) ra.onclick = async () => {
        if (!confirm(`Return ${readyToReturn.length} scored submission${readyToReturn.length > 1 ? 's' : ''} to the students? They will see their score and feedback.`)) return;
        busy(ra, true, 'Returning…');
        try { for (const d of readyToReturn) await returnGrade(c, a, d.roster_id, byR[d.roster_id], d.score, d.feedback); }
        catch (err) { busy(ra, false); toast(friendlyError(err)); return teacherAssignment(c, a, body, head); }
        toast('Returned'); teacherAssignment(c, a, body, head);
      };
      document.getElementById('asg-edit').onclick = () => asgDialog(c, a, () => viewClass(c.id, 'work/' + a.id));
      document.getElementById('asg-del').onclick = () => deleteAssignment(c, a);
    };
    draw();
  }

  async function deleteAssignment(c, a) {
    if (!confirm(`Delete "${a.title}" from ${c.course} – ${c.section}? All student submissions and their files for it will be deleted too. This cannot be undone.`)) return;
    const alsoGb = a.grade_item_id && confirm('Also remove its column (and scores) from the gradebook?\nOK = remove it, Cancel = keep the scores.');
    // remove students' uploaded files
    const base = `${c.id}/${a.id}`;
    const { data: folders } = await sb.storage.from('submissions').list(base, { limit: 1000 });
    for (const f of folders || []) {
      const { data: inner } = await sb.storage.from('submissions').list(`${base}/${f.name}`, { limit: 1000 });
      const paths = (inner || []).map((x) => `${base}/${f.name}/${x.name}`);
      if (paths.length) await sb.storage.from('submissions').remove(paths);
    }
    const { error } = await sb.from('assignments').delete().eq('id', a.id);
    if (error) return toast(friendlyError(error));
    if (alsoGb) await sb.from('grade_items').delete().eq('id', a.grade_item_id);
    const teacherFiles = (a.files || []).map((f) => f.path);
    if (teacherFiles.length) await sb.storage.from('materials').remove(teacherFiles);
    toast('Assignment deleted'); location.hash = `#/class/${c.id}/work`;
  }

  // Return = copy the score/feedback to the student's submission (creating one for paper work), then clear the draft.
  async function returnGrade(c, a, rosterId, s, score, feedback) {
    const rec = { score, feedback: feedback || null, returned_at: (s && s.returned_at) || new Date().toISOString() };
    const res = s ? await sb.from('submissions').update(rec).eq('id', s.id)
      : await sb.from('submissions').insert({ ...rec, assignment_id: a.id, roster_id: rosterId, class_id: c.id });
    if (res.error) throw res.error;
    await sb.from('grading_drafts').delete().eq('assignment_id', a.id).eq('roster_id', rosterId);
  }

  function gradeDialog(c, a, r, s, d, order, done) {
    const dlg = document.getElementById('sub-dlg');
    const st = workStatus(a, s, d);
    const shown = s && s.returned_at ? s : d || s;
    const late = s && s.submitted_at && a.due_at && new Date(s.submitted_at) > new Date(a.due_at);
    const idx = order.indexOf(r.id);
    dlg.innerHTML = `
      <form method="dialog" id="sub-form">
        <div class="row spread"><h2 style="margin:0">${esc(r.surname)}${r.first_name ? ', ' + esc(r.first_name) : ''}</h2>${pill(st)}</div>
        <div class="muted small" style="margin:4px 0 12px">${s && s.submitted_at ? 'Turned in ' + esc(fmtDue(s.submitted_at)) : 'Nothing turned in online'}</div>
        ${s && s.text_answer ? `<div class="answer">${richText(s.text_answer)}</div>` : ''}
        ${s && (s.files || []).length ? `<div class="chips" style="margin-bottom:12px">${s.files.map((f) => `<button type="button" class="chip" data-sfile="${esc(f.path)}">${/\.pdf$/i.test(f.name) ? '📄' : '🖼️'} ${esc(f.name)}</button>`).join('')}</div>` : ''}
        <div class="grid2">
          <div class="field"><label for="q-score">Score (out of ${num(a.points)})</label><input id="q-score" type="text" inputmode="decimal" value="${shown ? num(shown.score) : ''}" autocomplete="off"></div>
          ${late && a.late_policy === 'penalty' ? `<div class="field"><label>Late penalty</label><div class="small" style="padding-top:10px">−${num(a.late_penalty_pct)}%. <button type="button" class="linklike" id="q-pen">Apply to the score</button></div></div>` : '<div></div>'}
        </div>
        <div class="field"><label for="q-fb">Feedback for the student</label><textarea id="q-fb" rows="3">${esc(shown ? shown.feedback || '' : '')}</textarea></div>
        <p class="small muted">${s && s.returned_at ? 'Already returned. Saving updates what the student sees.' : '<strong>Save</strong> keeps the score private to you. <strong>Save &amp; return</strong> lets the student see it.'}</p>
        <div class="row spread" style="margin-top:8px">
          <div class="row"><button type="button" class="btn small" id="q-prev" ${idx <= 0 ? 'disabled' : ''}>‹ Prev</button><button type="button" class="btn small" id="q-next" ${idx >= order.length - 1 ? 'disabled' : ''}>Next ›</button></div>
          <div class="row"><button class="btn" value="save" id="q-save">Save</button><button class="btn primary" value="return" id="q-ret">${s && s.returned_at ? 'Save & keep returned' : 'Save & return'}</button></div>
        </div>
      </form>`;
    dlg.querySelectorAll('[data-sfile]').forEach((b) => b.onclick = () => openFile('submissions', b.dataset.sfile));
    const pen = document.getElementById('q-pen');
    if (pen) pen.onclick = () => { const v = parseFloat(document.getElementById('q-score').value); if (v >= 0) document.getElementById('q-score').value = num(v * (1 - a.late_penalty_pct / 100)); };
    if (!dlg.open) dlg.showModal();
    let changed = false;
    const go = (d) => {
      const nextId = order[idx + d];
      dlg.close();
      done();   // reload the list, then open the neighbour
      setTimeout(() => document.querySelector(`tr[data-r="${nextId}"]`)?.click(), 700);
    };
    document.getElementById('q-prev').onclick = () => go(-1);
    document.getElementById('q-next').onclick = () => go(1);
    document.getElementById('sub-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const mode = e.submitter ? e.submitter.value : 'save';
      const raw = document.getElementById('q-score').value.trim();
      const score = raw === '' ? null : parseFloat(raw);
      if (raw !== '' && !(score >= 0)) return toast('Enter a number for the score.');
      if (score !== null && score > a.points && !confirm(`${num(score)} is more than the ${num(a.points)} points. Keep it (bonus)?`)) return;
      const feedback = document.getElementById('q-fb').value.trim() || null;
      if (mode === 'return' && score === null && !confirm('Return without a score (feedback only)?')) return;
      const btn = e.submitter; busy(btn, true, 'Saving…');
      try {
        if (mode === 'return' || (s && s.returned_at)) await returnGrade(c, a, r.id, s, score, feedback);
        else {
          const { error } = await sb.from('grading_drafts').upsert({ assignment_id: a.id, roster_id: r.id, class_id: c.id, score, feedback, updated_at: new Date().toISOString() });
          if (error) throw error;
        }
      } catch (err) { busy(btn, false); return toast(friendlyError(err)); }
      busy(btn, false);
      changed = true;
      toast(mode === 'return' ? 'Saved and returned' : 'Saved');
      if (idx < order.length - 1) go(1); else { dlg.close(); done(); }
    });
  }

  // ---------- student: turn in work ----------
  async function studentAssignment(c, a, body, head) {
    const pv = state.preview;
    let me, s;
    if (pv) {        // student view: the chosen student's submission (or none for a new student)
      me = { id: pv.rosterId || 'preview' };
      s = pv.rosterId ? (await sb.from('submissions').select('*').eq('assignment_id', a.id).eq('roster_id', pv.rosterId).maybeSingle()).data : null;
    } else {
      me = (await sb.from('roster').select('id').eq('class_id', c.id).eq('user_id', state.profile.id).eq('status', 'active').maybeSingle()).data;
      s = (await sb.from('submissions').select('*').eq('assignment_id', a.id).maybeSingle()).data;
    }
    if (!body.isConnected) return;
    const st = workStatus(a, s);
    const now = Date.now();
    const closed = (a.close_at && now > new Date(a.close_at)) || (a.late_policy === 'none' && a.due_at && now > new Date(a.due_at));
    const returned = s && s.returned_at;
    const canEdit = me && !returned && !closed;
    let files = s ? [...(s.files || [])] : [];
    const removed = [];
    body.innerHTML = head + `
      <div class="card">
        <div class="row spread"><div class="card-title">Your work</div>${pill(st)}</div>
        ${returned ? `<div class="grade-box"><div class="big">${s.score !== null && s.score !== undefined ? `${num(s.score)}<span class="muted">/${num(a.points)}</span>` : 'Returned'}</div>
          ${s.feedback ? `<div><div class="small muted">Feedback</div>${richText(s.feedback)}</div>` : ''}</div>${contactHtml()}` : ''}
        ${s && s.submitted_at ? `<div class="muted small" style="margin:6px 0">Turned in ${esc(fmtDue(s.submitted_at))}</div>` : ''}
        ${a.accept_text ? `<div class="field" style="margin-top:10px"><label for="w-text">Your answer</label>
          <textarea id="w-text" rows="6" ${canEdit ? '' : 'readonly'} placeholder="Type your answer here">${esc(s ? s.text_answer || '' : '')}</textarea></div>` : ''}
        ${a.accept_files ? `<div class="field"><label>Your files <span class="muted small">(${a.allowed_types.map((t) => t === 'pdf' ? 'PDF' : 'photos').join(' or ')}, up to ${a.max_files})</span></label>
          <div id="w-files" class="chips"></div>
          ${canEdit ? `<input type="file" id="w-file" accept="${acceptFor(a)}" multiple hidden>
          <button type="button" class="btn small" id="w-add">+ Add a file or photo</button>` : ''}</div>` : ''}
        ${canEdit ? `<div class="row" style="justify-content:flex-end"><button class="btn primary" id="w-turnin">${s && s.submitted_at ? 'Turn in again' : 'Turn in'}</button></div>
          <p class="muted small">You can change your work and turn it in again until your teacher returns it${a.due_at ? ' or the deadline passes' : ''}.${a.late_policy !== 'allow' && a.due_at ? ' ' + esc(latePolicyText(a)) + '.' : ''}</p>`
        : !me ? '<p class="small">You are not on this class list.</p>'
        : returned ? '' : '<p class="small"><strong>This assignment is closed.</strong></p>'}
      </div>`;
    wireFiles(body);
    const drawFiles = () => {
      const box = document.getElementById('w-files'); if (!box) return;
      box.innerHTML = files.length ? files.map((f, i) => `<span class="chip"><button type="button" class="linklike" data-open="${i}">${/\.pdf$/i.test(f.name) ? '📄' : '🖼️'} ${esc(f.name)}</button>
        ${f.size ? `<span class="muted">${fmtSize(f.size)}</span>` : ''}${canEdit ? `<button type="button" class="x" data-rm="${i}" aria-label="Remove">×</button>` : ''}</span>`).join('') : '<span class="muted small">No files yet.</span>';
      box.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { const f = files[+b.dataset.open]; if (f.path) openFile('submissions', f.path); });
      box.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { const f = files.splice(+b.dataset.rm, 1)[0]; if (f.path) removed.push(f.path); drawFiles(); });
    };
    drawFiles();
    if (pv && canEdit) {   // show exactly what the student sees, but nothing can be typed or turned in
      body.querySelectorAll('#w-text, #w-add, #w-turnin').forEach((x) => { x.disabled = true; });
      const t = document.getElementById('w-turnin');
      if (t) t.closest('.row').insertAdjacentHTML('afterend', '<p class="small pv-note">👁 Student view: turning in is off while you preview.</p>');
      return;
    }
    if (!canEdit) return;
    const fi = document.getElementById('w-file');
    if (fi) {
      document.getElementById('w-add').onclick = () => fi.click();
      fi.onchange = async () => {
        for (const f0 of fi.files) {
          if (!allowedFile(a, f0)) { toast(`${f0.name}: this file type isn't allowed here.`); continue; }
          if (files.length >= a.max_files) { toast(`You can attach up to ${a.max_files} files.`); break; }
          const f = await shrinkImage(f0);
          if (f.size > 10 * 1048576) { toast(`${f.name} is larger than 10 MB. Try a smaller file or a photo.`); continue; }
          files.push({ name: f.name, size: f.size, file: f });
        }
        fi.value = ''; drawFiles();
      };
    }
    document.getElementById('w-turnin').onclick = async (e) => {
      const text = a.accept_text ? document.getElementById('w-text').value.trim() : null;
      if (!files.length && !text) return toast(a.accept_files && a.accept_text ? 'Add a file or type an answer first.' : a.accept_files ? 'Add at least one file first.' : 'Type your answer first.');
      const btn = e.target; busy(btn, true, files.some((f) => f.file) ? 'Uploading…' : 'Turning in…');
      try {
        const out = [];
        for (const f of files) {
          if (!f.file) { out.push(f); continue; }
          const path = `${c.id}/${a.id}/${me.id}/${crypto.randomUUID()}-${safeName(f.name)}`;
          const { error } = await sb.storage.from('submissions').upload(path, f.file, { contentType: f.file.type || 'application/octet-stream' });
          if (error) throw error;
          out.push({ path, name: f.name, size: f.size });
        }
        const rec = { text_answer: text, files: out };
        const res = s ? await sb.from('submissions').update(rec).eq('id', s.id)
          : await sb.from('submissions').insert({ ...rec, assignment_id: a.id, roster_id: me.id, class_id: c.id });
        if (res.error) throw res.error;
        if (removed.length) await sb.storage.from('submissions').remove(removed);
        toast('Turned in. Your teacher can see it now.');
        viewClass(c.id, 'work/' + a.id);
      } catch (err) { busy(btn, false); toast(friendlyError(err)); }
    };
  }

  // Student home: what's due soon
  async function upcomingHtml() {
    const soon = new Date(Date.now() + 14 * 864e5).toISOString();
    const [{ data: asg }, { data: subs }] = await Promise.all([
      sb.from('assignments').select('id, class_id, title, due_at, points, classes(course, section)')
        .gte('due_at', new Date(Date.now() - 864e5).toISOString()).lte('due_at', soon).order('due_at').limit(10),
      sb.from('submissions').select('assignment_id, submitted_at')
    ]);
    if (!Array.isArray(asg)) return '';
    const done = new Set((Array.isArray(subs) ? subs : []).filter((s) => s.submitted_at).map((s) => s.assignment_id));
    const todo = asg.filter((a) => !done.has(a.id)).slice(0, 5);
    if (!todo.length) return '';
    return `<h2>Due soon</h2>${todo.map((a) => `<a class="card link" href="#/class/${a.class_id}/work/${a.id}">
      <div class="row spread"><div><div class="card-title">${esc(a.title)}</div>
      <div class="muted small">${a.classes ? esc(a.classes.course + ' – ' + a.classes.section) + ' · ' : ''}${num(a.points)} pts</div></div>
      <span class="pill ${new Date(a.due_at) < Date.now() ? 'bad' : 'warn'}">${esc(fmtDue(a.due_at))}</span></div></a>`).join('')}`;
  }

  // =================================================================
  // GRADEBOOK
  // =================================================================
  const TRANS_STANDARD = [[93, '1.00'], [90, '1.25'], [87, '1.50'], [84, '1.75'], [80, '2.00'], [75, '2.25'], [70, '2.50'], [65, '2.75'], [60, '3.00'], [55, '4.00'], [0, '5.00']];
  const TRANS_MATH10 = [[93, '1.00'], [90, '1.25'], [87, '1.50'], [84, '1.75'], [80, '2.00'], [75, '2.25'], [70, '2.50'], [60, '2.75'], [50, '3.00'], [45, '4.00'], [0, '5.00']];
  const TEMPLATES = {
    math10: { label: 'Math 10', trans: TRANS_MATH10, cats: [['Long Exams', 40], ['Group Project', 20], ['Activities & Homework', 25], ['Quizzes', 15]] },
    math174: { label: 'Math 174', trans: TRANS_STANDARD, cats: [['Long Exams', 60], ['Final Exam', 25], ['Exercises', 15]] },
    blank: { label: 'Other course (standard table, I\'ll add categories)', trans: TRANS_STANDARD, cats: [] }
  };
  const isMath10 = (c) => /^\s*math\s*-?\s*10\s*$/i.test(c.course);
  const transJson = (t) => t.map(([min, grade]) => ({ min, grade }));
  const transmute = (p, t) => {
    if (p === null || p === undefined) return null;
    const r = Math.round(p * 100) / 100;
    const hit = [...t].sort((a, b) => b.min - a.min).find((x) => r >= x.min);
    return hit ? hit.grade : '5.00';
  };
  const OVERRIDES = ['INC', 'DRP', '4.00', '5.00'];

  async function classGradebook(c, body) {
    body.innerHTML = '<div class="muted loading">Loading gradebook…</div>';
    const [cats, items, scores, roster, overrides, totals] = await Promise.all([
      sb.from('grade_categories').select('*').eq('class_id', c.id).order('sort_order').order('created_at'),
      sb.from('grade_items').select('*').eq('class_id', c.id).order('sort_order').order('given_on', { nullsFirst: false }).order('created_at'),
      sb.from('scores').select('item_id, roster_id, points, excused').eq('class_id', c.id),
      sb.from('roster').select('id, class_no, student_no, surname, first_name, email').eq('class_id', c.id).eq('status', 'active')
        .order('class_no', { ascending: true, nullsFirst: false }).order('surname'),
      sb.from('grade_overrides').select('*').eq('class_id', c.id),
      sb.rpc('class_grades', { p_class: c.id })
    ]);
    if (!body.isConnected) return;
    const err = [cats, items, scores, roster].find((x) => x.error);
    if (err) { body.innerHTML = `${errorBox(err.error)}`; return; }
    const G = { c, cats: cats.data, items: items.data, roster: roster.data, totalsError: totals.error,
      scores: {}, overrides: Object.fromEntries((overrides.data || []).map((o) => [o.roster_id, o])),
      totals: Object.fromEntries((totals.data || []).map((t) => [t.roster_id, t])) };
    for (const s of scores.data) G.scores[s.item_id + '|' + s.roster_id] = s;
    if (!G.cats.length) return gradebookSetup(G, body, true);
    drawGradebook(G, body);
  }

  const bonusTag = (it) => it.bonus === 'overall' ? '<span class="pill gold">+% overall</span>' : it.bonus === 'category' ? '<span class="pill gold">extra credit</span>' : '';
  function weightSum(cats) { return cats.reduce((a, g) => a + (+g.weight || 0), 0); }

  function drawGradebook(G, body) {
    const { c, cats, items, roster } = G;
    const ws = weightSum(cats);
    const ordered = cats.map((g) => ({ g, its: items.filter((i) => i.category_id === g.id) }));
    const allItems = ordered.flatMap((x) => x.its);
    const unreleased = allItems.filter((i) => !i.released).length;
    const cell = (it, r) => {
      const s = G.scores[it.id + '|' + r.id];
      const v = s ? (s.excused ? 'ex' : num(s.points)) : '';
      return `<td class="sc"><input class="cellin" data-i="${it.id}" data-r="${r.id}" value="${esc(v)}" inputmode="decimal" aria-label="${esc(it.title)} for ${esc(r.surname)}"></td>`;
    };
    const finalOf = (r) => { const o = G.overrides[r.id]; const t = G.totals[r.id]; return o ? o.grade : t && t.up_grade ? t.up_grade : '—'; };
    body.innerHTML = `
      <div class="row spread gb-bar">
        <div class="row">
          <button class="btn small primary" id="gb-add">+ Add item</button>
          <button class="btn small" id="gb-imp">Import scores</button>
          <button class="btn small" id="gb-exp">Export</button>
          <button class="btn small" id="gb-setup">Setup</button>
        </div>
        <label class="row release"><input type="checkbox" id="gb-rel" ${c.release_running_grade ? 'checked' : ''}> Students can see their class standing</label>
      </div>
      ${G.totalsError ? `<div class="alert bad errbox"><div><strong>Couldn't calculate class standings.</strong> Your scores are safe.<br><span class="small">Details: ${esc(G.totalsError.message || String(G.totalsError))}${G.totalsError.code ? ' (' + esc(G.totalsError.code) + ')' : ''}</span></div><button class="btn small" data-retry>Try again</button></div>` : ''}
      ${ws > 100 ? `<div class="alert bad">Category weights add up to ${num(ws)}%, more than 100%. Open <strong>Setup</strong> to fix them.</div>`
        : ws < 100 ? `<div class="alert info small">Your categories add up to <strong>${num(ws)}%</strong> of the final grade (e.g. the lab part only). Class standings are computed out of that ${num(ws)}%, then transmuted.</div>` : ''}
      ${unreleased ? `<div class="row spread card" style="padding:10px 14px"><span class="small">${unreleased} item${unreleased > 1 ? 's are' : ' is'} hidden from students (👁 = visible)</span><button class="btn small" id="gb-relall">Release all</button></div>` : ''}
      <input type="file" id="gb-file" accept=".csv,.xlsx,.xls,.txt" hidden>
      ${allItems.length ? '' : '<div class="empty" style="margin-bottom:12px">No items yet. Tap <strong>+ Add item</strong> (e.g. "Long Exam 1") or <strong>Import scores</strong> from TsekMate.</div>'}
      <div class="table-wrap gb"><table class="tbl gbt">
        <thead>
          <tr class="cats"><th class="stick" rowspan="2">Student</th>
            ${ordered.map(({ g, its }) => `<th colspan="${Math.max(1, its.length)}" class="cat">${esc(g.name)} <span class="muted">${num(g.weight)}%</span></th>`).join('')}
            <th rowspan="2" class="tot">Standing</th><th rowspan="2" class="tot">Grade</th></tr>
          <tr>${ordered.map(({ its }) => its.length ? its.map((it) => `<th class="item" data-item="${it.id}" title="Tap to edit">
              <div>${esc(it.title)}</div><div class="muted small">${it.bonus === 'overall' ? 'up to +' + num(it.max_points) + '%' : (it.bonus ? '+' : '/') + num(it.max_points)} ${it.released ? '👁' : '🔒'}</div>${bonusTag(it)}</th>`).join('')
              : '<th class="item muted small">—</th>').join('')}</tr>
        </thead>
        <tbody>${roster.map((r) => `<tr>
          <td class="stick"><button class="linklike name" data-stu="${r.id}">${esc(r.class_no ?? '')} ${esc(r.surname)}</button><div class="muted tiny">${esc(r.first_name)}</div></td>
          ${ordered.map(({ its }) => its.length ? its.map((it) => cell(it, r)).join('') : '<td></td>').join('')}
          <td class="tot" data-pct="${r.id}">${G.totals[r.id] && G.totals[r.id].percent !== null ? num(G.totals[r.id].percent) : '—'}</td>
          <td class="tot" data-gr="${r.id}"><strong>${esc(finalOf(r))}</strong></td></tr>`).join('')}</tbody>
      </table></div>
      <p class="muted small">Type a score and move on; it saves by itself. Type <strong>ex</strong> to excuse a student. <strong>Class standing</strong> counts only categories that already have scores (e.g. before the project, it is out of the other 80%), then transmutes. Blank scores are ${c.missing_policy === 'zero' ? 'counted as 0' : 'left out'} (change in Setup). Students see a standing from released items only.</p>
      <dialog id="gb-dlg" class="wide"></dialog>`;

    // --- typing scores ---
    let recalcT = null;
    const recalc = () => { clearTimeout(recalcT); recalcT = setTimeout(async () => {
      const { data, error } = await sb.rpc('class_grades', { p_class: c.id });
      if (error) return toast("Couldn't update standings: " + (error.message || error));
      (data || []).forEach((t) => {
        G.totals[t.roster_id] = t;
        const p = body.querySelector(`[data-pct="${t.roster_id}"]`); if (p) p.textContent = t.percent !== null ? num(t.percent) : '—';
        const g = body.querySelector(`[data-gr="${t.roster_id}"]`); if (g) g.innerHTML = `<strong>${esc(t.override || t.up_grade || '—')}</strong>`;
      });
    }, 700); };
    body.querySelectorAll('.cellin').forEach((inp) => {
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const all = [...body.querySelectorAll(`.cellin[data-i="${inp.dataset.i}"]`)];
          const k = all.indexOf(inp) + (e.key === 'ArrowUp' ? -1 : 1);
          if (all[k]) all[k].focus(); else inp.blur();
        }
      });
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('change', async () => {
        const it = items.find((x) => x.id === inp.dataset.i);
        const key = inp.dataset.i + '|' + inp.dataset.r;
        const raw = inp.value.trim().toLowerCase();
        let res;
        if (raw === '') res = await sb.from('scores').delete().eq('item_id', inp.dataset.i).eq('roster_id', inp.dataset.r);
        else if (raw === 'ex' || raw === 'x') res = await sb.from('scores').upsert({ item_id: inp.dataset.i, roster_id: inp.dataset.r, class_id: c.id, points: null, excused: true, updated_at: new Date().toISOString() });
        else {
          const v = parseFloat(raw);
          if (!(v >= 0)) { inp.classList.add('bad'); return toast('Type a number, "ex", or leave blank.'); }
          if (v > it.max_points) toast(it.bonus === 'overall' ? `Note: +${num(v)}% is more than the +${num(it.max_points)}% you set (saved anyway).`
            : it.bonus ? `Note: ${num(v)} is more than the ${num(it.max_points)} extra-credit points you set (saved anyway).`
            : `Note: ${num(v)} is more than the ${num(it.max_points)} points (saved as bonus).`);
          res = await sb.from('scores').upsert({ item_id: inp.dataset.i, roster_id: inp.dataset.r, class_id: c.id, points: v, excused: false, updated_at: new Date().toISOString() });
        }
        if (res.error) { inp.classList.add('bad'); return toast(friendlyError(res.error)); }
        inp.classList.remove('bad'); inp.classList.add('saved'); setTimeout(() => inp.classList.remove('saved'), 900);
        if (raw === '') delete G.scores[key]; else G.scores[key] = { points: raw === 'ex' || raw === 'x' ? null : parseFloat(raw), excused: raw === 'ex' || raw === 'x' };
        recalc();
      });
    });

    document.getElementById('gb-rel').onchange = async (e) => {
      const { error } = await sb.from('classes').update({ release_running_grade: e.target.checked }).eq('id', c.id);
      if (error) { e.target.checked = !e.target.checked; return toast(friendlyError(error)); }
      c.release_running_grade = e.target.checked;
      toast(e.target.checked ? 'Students can now see their class standing' : 'Class standing hidden from students');
    };
    const ra = document.getElementById('gb-relall');
    if (ra) ra.onclick = async () => {
      if (!confirm(`Release all ${unreleased} hidden item${unreleased > 1 ? 's' : ''}? Each student will see only their own scores.`)) return;
      const { error } = await sb.from('grade_items').update({ released: true }).eq('class_id', c.id).eq('released', false);
      if (error) return toast(friendlyError(error));
      toast('Released'); classGradebook(c, body);
    };
    document.getElementById('gb-add').onclick = () => itemDialog(G, null, body);
    body.querySelectorAll('[data-item]').forEach((th) => th.onclick = () => itemDialog(G, items.find((i) => i.id === th.dataset.item), body));
    body.querySelectorAll('[data-stu]').forEach((b) => b.onclick = () => studentGradeDialog(G, roster.find((r) => r.id === b.dataset.stu), body));
    document.getElementById('gb-setup').onclick = () => gradebookSetup(G, body, false);
    document.getElementById('gb-exp').onclick = () => exportGradebook(G);
    const gf = document.getElementById('gb-file');
    document.getElementById('gb-imp').onclick = () => gf.click();
    gf.onchange = () => { if (gf.files[0]) importScores(G, gf.files[0], body); gf.value = ''; };
  }

  // ---------- add / edit an item ----------
  async function itemDialog(G, it, body) {
    const { c, cats } = G;
    const dlg = document.getElementById('gb-dlg');
    dlg.innerHTML = `
      <form method="dialog" id="it-form">
        <h2 style="margin-top:0">${it ? 'Edit item' : 'Add a graded item'}</h2>
        <div class="field"><label for="i-title">Name</label><input id="i-title" type="text" required value="${esc(it ? it.title : '')}" placeholder="e.g. Long Exam 1"></div>
        <div class="field"><label>Type</label>
          <label class="row" style="font-weight:500;margin:0 0 4px"><input type="radio" name="ikind" value="" ${!it || !it.bonus ? 'checked' : ''}> Regular graded item</label>
          <label class="row" style="font-weight:500;margin:0 0 4px"><input type="radio" name="ikind" value="category" ${it && it.bonus === 'category' ? 'checked' : ''}> Extra credit in a category <span class="muted small">(points added without raising the category's total)</span></label>
          <label class="row" style="font-weight:500;margin:0"><input type="radio" name="ikind" value="overall" ${it && it.bonus === 'overall' ? 'checked' : ''}> Extra credit on the overall standing <span class="muted small">(the score is % points added, e.g. 2 = +2%)</span></label></div>
        <div class="grid2">
          <div class="field" id="i-cat-f"><label for="i-cat">Category</label><select id="i-cat">${cats.map((g) => `<option value="${g.id}" ${it && it.category_id === g.id ? 'selected' : ''}>${esc(g.name)} (${num(g.weight)}%)</option>`).join('')}</select></div>
          <div class="field"><label for="i-max" id="i-max-l">Total points</label><input id="i-max" type="text" inputmode="decimal" required value="${it ? num(it.max_points) : ''}" placeholder="e.g. 50"></div>
          <div class="field"><label for="i-date">Date (optional)</label><input id="i-date" type="date" value="${it && it.given_on ? it.given_on : ''}"></div>
        </div>
        <label class="row" style="font-weight:500"><input type="checkbox" id="i-rel" ${it && it.released ? 'checked' : ''}> Students can see their score for this item</label>
        ${it ? '' : `<div style="margin-top:10px">${await classPickerHtml([c.id])}<p class="muted small" style="margin-top:-6px">In other classes it goes into the category with the same name (created if missing).</p></div>`}
        <div class="row spread" style="margin-top:12px">
          ${it ? '<button type="button" class="btn ghost" id="i-del" style="color:var(--bad)">Delete item</button>' : '<span></span>'}
          <div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" id="i-save" value="ok">${it ? 'Save' : 'Add'}</button></div>
        </div>
      </form>`;
    const getClasses = it ? () => [c.id] : wirePicker(dlg);
    const kind = () => dlg.querySelector('input[name=ikind]:checked').value || null;
    const syncKind = () => {
      const k = kind();
      document.getElementById('i-cat-f').hidden = k === 'overall';
      document.getElementById('i-max-l').textContent = k === 'overall' ? 'Most a student can get (%)' : k === 'category' ? 'Extra-credit points (most a student can get)' : 'Total points';
      document.getElementById('i-max').placeholder = k === 'overall' ? 'e.g. 5' : k === 'category' ? 'e.g. 3' : 'e.g. 50';
    };
    dlg.querySelectorAll('input[name=ikind]').forEach((r) => { r.onchange = syncKind; }); syncKind();
    dlg.showModal();
    if (it) document.getElementById('i-del').onclick = async () => {
      if (!confirm(`Delete "${it.title}" and all its scores from this class? This cannot be undone.`)) return;
      const { error } = await sb.from('grade_items').delete().eq('id', it.id);
      if (error) return toast(friendlyError(error));
      dlg.close(); toast('Item deleted'); classGradebook(c, body);
    };
    document.getElementById('it-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const btn = document.getElementById('i-save');
      try {
        const max = parseFloat(document.getElementById('i-max').value);
        if (!(max > 0)) throw new Error('Total points must be more than 0.');
        const rec = { title: document.getElementById('i-title').value.trim(), max_points: max, bonus: kind(),
          given_on: document.getElementById('i-date').value || null, released: document.getElementById('i-rel').checked };
        const catId = document.getElementById('i-cat').value;
        busy(btn, true, 'Saving…');
        if (it) {
          const { error } = await sb.from('grade_items').update({ ...rec, category_id: catId }).eq('id', it.id); if (error) throw error;
        } else {
          const cat = cats.find((g) => g.id === catId);
          for (const k of getClasses()) {
            let cid = catId;
            if (k !== c.id) cid = await categoryByName(k, cat);
            const { error } = await sb.from('grade_items').insert({ ...rec, class_id: k, category_id: cid, sort_order: Math.floor(Date.now() / 1000) });
            if (error) throw error;
          }
        }
        dlg.close(); toast(it ? 'Saved' : 'Added'); classGradebook(c, body);
      } catch (err) { toast(friendlyError(err)); } finally { busy(btn, false); }
    });
  }

  async function categoryByName(classId, cat) {
    const { data } = await sb.from('grade_categories').select('id, name').eq('class_id', classId);
    const hit = (data || []).find((g) => g.name.trim().toLowerCase() === cat.name.trim().toLowerCase());
    if (hit) return hit.id;
    const { data: g, error } = await sb.from('grade_categories').insert({ class_id: classId, name: cat.name, weight: cat.weight,
      method: cat.method, drop_lowest: cat.drop_lowest, sort_order: cat.sort_order }).select('id').single();
    if (error) throw error;
    return g.id;
  }

  // ---------- setup: categories, weights, transmutation ----------
  async function gradebookSetup(G, body, first) {
    const { c } = G;
    let cats = G.cats.map((g) => ({ ...g }));
    let trans = (c.transmutation || []).map((t) => [t.min, t.grade]).sort((a, b) => b[0] - a[0]);
    const suggested = isMath10(c) ? 'math10' : /174/.test(c.course) ? 'math174' : 'blank';
    const host = first ? body : document.getElementById('gb-dlg');
    const draw = async () => {
      host.innerHTML = `
        <form ${first ? '' : 'method="dialog"'} id="su-form" class="${first ? 'card' : ''}">
          <h2 style="margin-top:0">${first ? 'Set up this gradebook' : 'Gradebook setup'}</h2>
          <div class="field"><label>Start from a template</label>
            <div class="row">${Object.entries(TEMPLATES).map(([k, t]) => `<button type="button" class="btn small ${k === suggested ? 'primary' : ''}" data-tpl="${k}">${esc(t.label)}</button>`).join('')}</div>
            <p class="muted small">A template fills in the categories and the transmutation table below. You can still change them.</p></div>
          <div class="field"><label>Categories and weights</label>
            <div class="cat-ed">${cats.map((g, i) => `<div class="row cat-row" data-k="${i}">
              <input type="text" class="c-name" value="${esc(g.name)}" placeholder="Category" style="flex:2;min-width:130px">
              <span class="row" style="flex:0 0 auto;gap:4px"><input type="text" class="c-w" value="${num(g.weight)}" inputmode="decimal" style="width:70px">%</span>
              <select class="c-m" style="width:auto;flex:1;min-width:120px"><option value="points" ${g.method !== 'average' ? 'selected' : ''}>Total points</option><option value="average" ${g.method === 'average' ? 'selected' : ''}>Average of items</option></select>
              <label class="row small drop-opt" title="Off = every score counts"><input type="checkbox" class="c-dx" ${+g.drop_lowest > 0 ? 'checked' : ''}
                onchange="this.parentNode.querySelector('.c-dn').hidden = !this.checked"> Drop lowest
                <span class="c-dn row" style="gap:4px" ${+g.drop_lowest > 0 ? '' : 'hidden'}><input type="text" class="c-d" value="${+g.drop_lowest > 0 ? g.drop_lowest : 1}" inputmode="numeric" style="width:42px"> score(s)</span></label>
              <button type="button" class="x" data-rmcat="${i}" aria-label="Remove">×</button></div>`).join('')}</div>
            <div class="row spread"><button type="button" class="btn small ghost" id="su-addcat">+ Add category</button><span class="small" id="su-sum"></span></div>
            <p class="muted small">"Total points" adds up all scores in the category (a 50-point exam counts more than a 20-point one). "Average of items" gives each item equal weight.
              Every score counts unless you tick <strong>Drop lowest</strong> for a category (for example, to drop each student's worst quiz).</p></div>
          <div class="field"><label>Transmutation (lowest % for each grade)</label>
            <div class="trans">${trans.map(([m, gr], i) => `<div class="row"><input type="text" class="t-g" value="${esc(gr)}" style="width:70px"> from <input type="text" class="t-m" value="${num(m)}" inputmode="decimal" style="width:70px">%</div>`).join('')}</div>
            <p class="muted small">Percentages are cut to 2 decimals, never rounded up: 92.999 counts as 92.99 (so 1.00 needs a full 93).</p></div>
          <div class="field"><label>Blank scores</label>
            <label class="row" style="font-weight:500;margin:0 0 4px"><input type="radio" name="mp" value="exclude" ${c.missing_policy !== 'zero' ? 'checked' : ''}> Leave them out until I enter a score (running grade "so far")</label>
            <label class="row" style="font-weight:500;margin:0"><input type="radio" name="mp" value="zero" ${c.missing_policy === 'zero' ? 'checked' : ''}> Count them as 0</label></div>
          ${first ? '' : `<details><summary class="small">Also apply this setup to other classes…</summary>${await classPickerHtml([])}
            <p class="muted small">Copies the categories (matched by name), weights and transmutation. Scores and items are not copied.</p></details>`}
          <div class="row" style="justify-content:flex-end;margin-top:12px">
            ${first ? '' : '<button class="btn" value="cancel" formnovalidate>Cancel</button>'}
            <button class="btn primary" id="su-save" value="ok">Save setup</button></div>
        </form>`;
      const sum = () => { const s = [...host.querySelectorAll('.c-w')].reduce((a, i) => a + (parseFloat(i.value) || 0), 0);
        const el = document.getElementById('su-sum'); el.textContent = s === 100 ? 'Total: 100%' : s < 100 ? `Total: ${num(s)}% (standings are computed out of this)` : `Total: ${num(s)}% (more than 100%)`; el.style.color = s > 100 ? 'var(--bad)' : s === 100 ? 'var(--ok)' : 'var(--muted)'; };
      host.querySelectorAll('.c-w').forEach((i) => i.oninput = sum); sum();
      host.querySelectorAll('[data-tpl]').forEach((b) => b.onclick = () => {
        read(); const t = TEMPLATES[b.dataset.tpl];
        if (cats.length && t.cats.length && !confirm('Replace these categories with the template? Categories that already have items are kept.')) return;
        if (t.cats.length) {
          const keep = cats.filter((g) => g.id && G.items.some((i) => i.category_id === g.id));
          cats = t.cats.map(([name, weight], i) => { const old = keep.find((g) => g.name.toLowerCase() === name.toLowerCase());
            return old ? { ...old, weight, sort_order: i * 10 } : { name, weight, method: 'points', drop_lowest: 0, sort_order: i * 10 }; });
          keep.filter((g) => !cats.includes(g) && !cats.some((x) => x.id === g.id)).forEach((g) => cats.push({ ...g, weight: 0 }));
        }
        trans = t.trans.map((x) => [...x]); draw();
      });
      host.querySelectorAll('[data-rmcat]').forEach((b) => b.onclick = () => {
        read(); const g = cats[+b.dataset.rmcat];
        if (g.id && G.items.some((i) => i.category_id === g.id)) return toast('This category has items. Move or delete its items first.');
        cats.splice(+b.dataset.rmcat, 1); draw();
      });
      document.getElementById('su-addcat').onclick = () => { read(); cats.push({ name: '', weight: 0, method: 'points', drop_lowest: 0 }); draw(); };
      const getClasses = first ? () => [] : wirePicker(host);
      document.getElementById('su-form').addEventListener('submit', async (e) => {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault(); read();
        const btn = document.getElementById('su-save');
        try {
          if (!cats.length) throw new Error('Add at least one category.');
          if (cats.some((g) => !g.name.trim())) throw new Error('Every category needs a name.');
          const s = weightSum(cats);
          if (s > 100 && !confirm(`The weights add up to ${num(s)}%, more than 100%. Save anyway?`)) return;
          const tj = transJson(trans.filter(([m, g]) => g && !isNaN(m)));
          if (!tj.length) throw new Error('The transmutation table is empty.');
          busy(btn, true, 'Saving…');
          await saveSetup(c.id, cats, tj, host.querySelector('input[name=mp]:checked').value, false);
          const others = getClasses().filter((x) => x !== c.id);
          for (const k of others) await saveSetup(k, cats, tj, null, true);
          if (!first) host.close();
          toast('Setup saved'); viewClass(c.id, 'grades');
        } catch (err) { busy(btn, false); toast(friendlyError(err)); }
      });
    };
    const read = () => {
      const rows = [...host.querySelectorAll('.cat-row')];
      cats = rows.map((row, i) => ({ ...cats[+row.dataset.k], name: row.querySelector('.c-name').value.trim(),
        weight: parseFloat(row.querySelector('.c-w').value) || 0, method: row.querySelector('.c-m').value,
        drop_lowest: row.querySelector('.c-dx').checked ? Math.max(1, parseInt(row.querySelector('.c-d').value, 10) || 1) : 0, sort_order: i * 10 }));
      trans = [...host.querySelectorAll('.trans .row')].map((r) => [parseFloat(r.querySelector('.t-m').value), r.querySelector('.t-g').value.trim()]);
    };
    if (first && !cats.length) { const t = TEMPLATES[suggested]; cats = t.cats.map(([name, weight], i) => ({ name, weight, method: 'points', drop_lowest: 0, sort_order: i * 10 })); trans = t.trans.map((x) => [...x]); }
    await draw();
    if (!first) host.showModal();
  }

  // Saves categories + transmutation for one class. byName: match categories by name (copying to another class).
  async function saveSetup(classId, cats, trans, missing, byName) {
    const upd = { transmutation: trans }; if (missing) upd.missing_policy = missing;
    const { error } = await sb.from('classes').update(upd).eq('id', classId); if (error) throw error;
    const { data: existing } = await sb.from('grade_categories').select('id, name').eq('class_id', classId);
    const keep = [];
    for (const g of cats) {
      const rec = { name: g.name, weight: g.weight, method: g.method || 'points', drop_lowest: g.drop_lowest || 0, sort_order: g.sort_order || 0 };
      const id = byName ? ((existing || []).find((x) => x.name.trim().toLowerCase() === g.name.trim().toLowerCase()) || {}).id : g.id;
      if (id) { const r = await sb.from('grade_categories').update(rec).eq('id', id); if (r.error) throw r.error; keep.push(id); }
      else { const r = await sb.from('grade_categories').insert({ ...rec, class_id: classId }).select('id').single(); if (r.error) throw r.error; keep.push(r.data.id); }
    }
    if (byName) return;
    let del = (existing || []).map((x) => x.id).filter((id) => !keep.includes(id));
    if (del.length) {   // never delete a category that still has items
      const { data: used } = await sb.from('grade_items').select('category_id').in('category_id', del);
      del = del.filter((id) => !(used || []).some((u) => u.category_id === id));
      if (del.length) await sb.from('grade_categories').delete().in('id', del);
    }
  }

  // ---------- one student: breakdown + override ----------
  function studentGradeDialog(G, r, body) {
    const { c } = G;
    const t = G.totals[r.id]; const o = G.overrides[r.id];
    const dlg = document.getElementById('gb-dlg');
    dlg.innerHTML = `
      <form method="dialog" id="sg-form">
        <h2 style="margin:0">${esc(r.surname)}${r.first_name ? ', ' + esc(r.first_name) : ''}</h2>
        <div class="muted small">${esc([r.class_no ? 'Class no. ' + r.class_no : '', r.student_no, r.email].filter(Boolean).join(' · '))}</div>
        <div class="grade-box" style="margin-top:12px"><div class="big">${t && t.percent !== null ? num(t.percent) + '%' : '—'}</div>
          <div>Class standing, transmuted: <strong>${esc(t && t.up_grade ? t.up_grade : '—')}</strong>${t && +t.bonus ? `<br>Includes <strong>+${num(t.bonus)}%</strong> overall extra credit` : ''}${o ? `<br>Final grade set by you: <strong>${esc(o.grade)}</strong>` : ''}
          ${coversText(G.cats, t && t.breakdown)}</div></div>
        ${t && t.breakdown && t.breakdown.length ? `<table class="tbl" style="margin-bottom:12px"><tbody>${t.breakdown.map((b) => `<tr><td>${esc(b.category)}${+b.bonus ? ` <span class="pill gold">+${num(b.bonus)} extra</span>` : ''}</td><td class="muted">${num(b.weight)}%</td><td><strong>${num(b.percent)}%</strong></td></tr>`).join('')}</tbody></table>` : ''}
        <div class="field"><label for="sg-ov">Final grade override</label>
          <select id="sg-ov"><option value="">None (use computed grade)</option>${OVERRIDES.map((x) => `<option ${o && o.grade === x ? 'selected' : ''}>${x}</option>`).join('')}
            ${o && !OVERRIDES.includes(o.grade) ? `<option selected>${esc(o.grade)}</option>` : ''}<option value="__other">Other…</option></select></div>
        <div class="field"><label for="sg-note">Note (only you see this)</label><input id="sg-note" type="text" value="${esc(o ? o.note || '' : '')}" placeholder="e.g. Missed Long Exam 2, medical"></div>
        <div class="row" style="justify-content:flex-end"><button class="btn" value="cancel" formnovalidate>Close</button><button class="btn primary" value="ok">Save</button></div>
      </form>`;
    dlg.showModal();
    document.getElementById('sg-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      let g = document.getElementById('sg-ov').value;
      if (g === '__other') { g = (prompt('Final grade to show, e.g. 3.00') || '').trim(); if (!g) return; }
      const note = document.getElementById('sg-note').value.trim() || null;
      const res = g ? await sb.from('grade_overrides').upsert({ roster_id: r.id, class_id: c.id, grade: g, note, updated_at: new Date().toISOString() })
        : await sb.from('grade_overrides').delete().eq('roster_id', r.id);
      if (res.error) return toast(friendlyError(res.error));
      dlg.close(); toast('Saved'); classGradebook(c, body);
    });
  }

  // Which categories the standing is based on, e.g. "Based on Long Exams, Quizzes (55% of the grade). Not yet: Group Project."
  function coversText(cats, breakdown) {
    if (!breakdown || !breakdown.length) return '';
    const inc = breakdown.map((b) => b.category);
    const w = breakdown.reduce((a, b) => a + (+b.weight || 0), 0);
    const total = weightSum(cats);
    const notYet = cats.filter((g) => +g.weight > 0 && !inc.includes(g.name)).map((g) => g.name);
    return `<div class="muted small">Based on ${esc(inc.join(', '))} (${num(w)}%${total && total !== 100 ? ' of ' + num(total) + '%' : ' of the grade'}).${notYet.length ? ' Not yet included: ' + esc(notYet.join(', ')) + '.' : ''}</div>`;
  }

  // ---------- export ----------
  function exportGradebook(G) {
    const { c, cats, items, roster } = G;
    const ordered = cats.flatMap((g) => items.filter((i) => i.category_id === g.id).map((i) => ({ i, g })));
    const head = ['Class no.', 'Student no.', 'Surname', 'First name', 'UP email',
      ...ordered.map(({ i }) => i.bonus === 'overall' ? `${i.title} (extra credit, +% overall)` : i.bonus ? `${i.title} (extra credit, up to ${num(i.max_points)})` : `${i.title} (/${num(i.max_points)})`),
      ...cats.map((g) => `${g.name} % (${num(g.weight)}%)`), 'Overall extra credit %', 'Class standing %', 'Weight covered %', 'Transmuted', 'Final grade'];
    const rows = roster.map((r) => {
      const t = G.totals[r.id] || {}; const bd = t.breakdown || [];
      return [r.class_no ?? '', r.student_no ?? '', r.surname, r.first_name, r.email,
        ...ordered.map(({ i }) => { const s = G.scores[i.id + '|' + r.id]; return s ? (s.excused ? 'EX' : s.points) : ''; }),
        ...cats.map((g) => { const b = bd.find((x) => x.category === g.name); return b ? b.percent : ''; }),
        +t.bonus || '', t.percent ?? '', bd.reduce((a, b) => a + (+b.weight || 0), 0) || '', t.up_grade ?? '', (G.overrides[r.id] || {}).grade || t.up_grade || ''];
    });
    const name = `${c.course} ${c.section} gradebook ${new Date().toISOString().slice(0, 10)}`;
    const dlg = document.getElementById('gb-dlg');
    dlg.innerHTML = `<h2 style="margin-top:0">Export gradebook</h2><p class="small">Includes every item, category percentages, running grade and final grade for ${roster.length} students.</p>
      <div class="row"><button class="btn primary" id="ex-xlsx">Excel (.xlsx)</button><button class="btn" id="ex-csv">CSV</button><button class="btn ghost" id="ex-close">Close</button></div>`;
    dlg.showModal();
    document.getElementById('ex-close').onclick = () => dlg.close();
    document.getElementById('ex-csv').onclick = () => { downloadCsv(name + '.csv', [head, ...rows]); dlg.close(); };
    document.getElementById('ex-xlsx').onclick = async () => {
      try {
        await loadXlsx();
        const ws = window.XLSX.utils.aoa_to_sheet([head, ...rows]);
        ws['!cols'] = head.map((h, k) => ({ wch: k < 5 ? [8, 12, 18, 22, 28][k] : 12 }));
        const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, 'Gradebook');
        window.XLSX.writeFile(wb, name + '.xlsx'); dlg.close();
      } catch (err) { toast(friendlyError(err)); }
    };
  }

  // ---------- import scores (TsekMate "Scores CSV" or any sheet) ----------
  async function importScores(G, file, body) {
    const { c, cats, items, roster } = G;
    let rows;
    try { rows = await readTable(file); } catch (e) { return toast(e.message); }
    const hIdx = rows.slice(0, 6).findIndex((r) => r.some((x) => /score|points|mark/i.test(x)));
    if (hIdx < 0) return toast('No "Score" column found. TsekMate\'s "Scores CSV" works directly.');
    const H = rows[hIdx].map((x) => String(x).trim().toLowerCase());
    const col = (re) => H.findIndex((x) => re.test(x));
    const ci = { sec: col(/^section$/), no: col(/class\s*no|^no\.?$|^cn$/), name: col(/^name$|student/), email: col(/mail/),
      score: col(/^score$|^points?$|^raw/), out: col(/out\s*of|^total|^max/) };
    if (ci.score < 0) ci.score = col(/score|points/);
    const squash = (t) => String(t || '').replace(/[\s–\-_]+/g, '').toUpperCase();
    const data = rows.slice(hIdx + 1).filter((r) => r.some((x) => String(x).trim()));
    const byEmail = Object.fromEntries(roster.map((r) => [r.email, r]));
    const byNo = Object.fromEntries(roster.filter((r) => r.class_no !== null).map((r) => [r.class_no, r]));
    let otherSec = 0; const matched = []; const unmatched = [];
    let outOf = null;
    for (const r of data) {
      if (ci.sec >= 0 && String(r[ci.sec]).trim() && squash(r[ci.sec]) !== squash(c.section)) { otherSec++; continue; }
      const sc = parseFloat(String(r[ci.score]).trim());
      if (ci.out >= 0 && !outOf) outOf = parseFloat(r[ci.out]) || null;
      const em = ci.email >= 0 ? String(r[ci.email]).trim().toLowerCase() : '';
      const no = ci.no >= 0 ? parseInt(String(r[ci.no]).trim(), 10) : NaN;
      const who = (em && byEmail[em]) || (!isNaN(no) && byNo[no]) || null;
      const label = [!isNaN(no) ? '#' + no : '', ci.name >= 0 ? r[ci.name] : '', em].filter(Boolean).join(' ');
      if (!who || isNaN(sc)) unmatched.push({ label, why: isNaN(sc) ? 'no score' : 'not on the class list' });
      else matched.push({ who, sc, nameInFile: ci.name >= 0 ? String(r[ci.name]).trim() : '' });
    }
    const dlg = document.getElementById('gb-dlg');
    const guess = file.name.replace(/\.[^.]+$/, '').replace(/^(CheckUP|TsekMate)(beta)?-/i, '').replace(/-scores?$/i, '').replace(/-/g, ' ');
    const nameWarn = matched.filter((m) => m.nameInFile && !m.nameInFile.toUpperCase().includes(m.who.surname.toUpperCase().split(' ')[0]));
    dlg.innerHTML = `
      <form method="dialog" id="im-form">
        <h2 style="margin-top:0">Import scores: ${esc(file.name)}</h2>
        <p class="small"><strong>${matched.length}</strong> matched to ${esc(c.course)} – ${esc(c.section)}${otherSec ? ` · ${otherSec} from other sections skipped` : ''}${unmatched.length ? ` · <span style="color:var(--bad)">${unmatched.length} not matched</span>` : ''}.</p>
        ${unmatched.length ? `<details class="small"><summary>Show rows not matched</summary><ul>${unmatched.slice(0, 50).map((u) => `<li>${esc(u.label)}: ${esc(u.why)}</li>`).join('')}</ul></details>` : ''}
        ${nameWarn.length ? `<div class="alert bad small">${nameWarn.length} name${nameWarn.length > 1 ? 's' : ''} in the file don't match the class list for the same class no. (e.g. ${esc(nameWarn[0].nameInFile)} → ${esc(nameWarn[0].who.surname)}). Check that the class numbers in TsekMate match KlasMate before importing.</div>` : ''}
        <div class="field"><label>Put the scores in</label>
          <select id="im-target"><option value="__new">A new item…</option>${items.map((i) => `<option value="${i.id}">${esc(i.title)} (/${num(i.max_points)})</option>`).join('')}</select></div>
        <div id="im-new" class="grid2">
          <div class="field"><label for="im-title">Item name</label><input id="im-title" type="text" value="${esc(guess)}"></div>
          <div class="field"><label for="im-max">Total points</label><input id="im-max" type="text" inputmode="decimal" value="${outOf ? num(outOf) : ''}"></div>
          <div class="field"><label for="im-cat">Category</label><select id="im-cat">${cats.map((g) => `<option value="${g.id}" ${/quiz|exam/i.test(guess) && new RegExp(/quiz/i.test(guess) ? 'quiz' : 'exam', 'i').test(g.name) ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
        </div>
        <p class="muted small">Existing scores for the same students in that item are replaced. Students see them only after you release the item.</p>
        <div class="row" style="justify-content:flex-end"><button class="btn" value="cancel" formnovalidate>Cancel</button>
          <button class="btn primary" id="im-go" value="ok" ${matched.length ? '' : 'disabled'}>Import ${matched.length} score${matched.length === 1 ? '' : 's'}</button></div>
      </form>`;
    dlg.showModal();
    const tgt = document.getElementById('im-target');
    tgt.onchange = () => { document.getElementById('im-new').hidden = tgt.value !== '__new'; };
    document.getElementById('im-form').addEventListener('submit', async (e) => {
      if (e.submitter && e.submitter.value === 'cancel') return;
      e.preventDefault();
      const btn = document.getElementById('im-go');
      try {
        let itemId = tgt.value;
        busy(btn, true, 'Importing…');
        if (itemId === '__new') {
          const max = parseFloat(document.getElementById('im-max').value);
          if (!(max > 0)) throw new Error('Enter the total points.');
          const { data, error } = await sb.from('grade_items').insert({ class_id: c.id, category_id: document.getElementById('im-cat').value,
            title: document.getElementById('im-title').value.trim() || guess, max_points: max, released: false, sort_order: Math.floor(Date.now() / 1000) }).select('id').single();
          if (error) throw error;
          itemId = data.id;
        }
        const { error } = await sb.from('scores').upsert(matched.map((m) => ({ item_id: itemId, roster_id: m.who.id, class_id: c.id, points: m.sc, excused: false, updated_at: new Date().toISOString() })));
        if (error) throw error;
        dlg.close(); toast(`${matched.length} scores imported`); classGradebook(c, body);
      } catch (err) { busy(btn, false); toast(friendlyError(err)); }
    });
  }

  // =================================================================
  // MY GRADES (student)
  // =================================================================
  async function myGrades(c, body) {
    body.innerHTML = '<div class="muted loading">Loading your grades…</div>';
    const pv = state.preview;
    const rid = pv ? pv.rosterId : null;
    const [cats, items, scores, run] = await Promise.all([
      sb.from('grade_categories').select('*').eq('class_id', c.id).order('sort_order').order('created_at'),
      sb.from('grade_items').select('*').eq('class_id', c.id).order('sort_order').order('created_at'),
      pv ? (rid ? sb.from('scores').select('item_id, points, excused').eq('class_id', c.id).eq('roster_id', rid) : Promise.resolve({ data: [] }))
        : sb.from('scores').select('item_id, points, excused').eq('class_id', c.id),
      pv ? (rid ? sb.from('grade_overrides').select('grade').eq('roster_id', rid).maybeSingle() : Promise.resolve({ data: null }))
        : sb.rpc('my_running_grade', { p_class: c.id })
    ]);
    if (!body.isConnected) return;
    const C = cats.data || [];
    let I = items.data || [];
    let S, R;
    if (pv) {        // student view: only released items, and the same math the database uses
      I = I.filter((i) => i.released);
      S = Object.fromEntries((scores.data || []).filter((s) => I.some((i) => i.id === s.item_id)).map((s) => [s.item_id, s]));
      if (!c.release_running_grade) R = { released: false };
      else {
        const st = standingOf(C, I, S, c.missing_policy, c.transmutation || [], {}, {});
        R = { released: true, percent: st.pct, up_grade: st.grade, breakdown: st.det, override: run.data ? run.data.grade : null, bonus: st.obon };
      }
    } else {
      S = Object.fromEntries((scores.data || []).map((s) => [s.item_id, s]));
      R = (run.data || [])[0];
    }
    body.innerHTML = `
      ${R && R.released ? `<div class="grade-box"><div class="big">${esc(R.override || R.up_grade || '—')}</div>
        <div><div class="small muted">${R.override ? 'Final grade' : 'Class standing'}</div><strong>${R.percent !== null ? num(R.percent) + '%' : '—'}</strong>
        ${coversText(C, R.breakdown) || '<div class="muted small">Based on the scores released to you so far.</div>'}
        ${+R.bonus ? `<div class="small">Includes <strong>+${num(R.bonus)}%</strong> extra credit.</div>` : ''}</div></div>`
      : '<div class="card small muted">Your teacher hasn\'t released class standings yet. Your released scores are below.</div>'}
      ${R && R.released && !R.override ? '<div id="whatif"></div>' : ''}
      ${C.length ? C.map((g) => { const its = I.filter((i) => i.category_id === g.id);
        const bd = R && R.breakdown ? R.breakdown.find((b) => b.category === g.name) : null;
        return `<div class="card"><div class="row spread"><div class="card-title">${esc(g.name)}</div>
          <span class="muted small">${num(g.weight)}% of grade${+g.drop_lowest > 0 ? ` · lowest ${+g.drop_lowest === 1 ? 'score' : g.drop_lowest + ' scores'} dropped` : ''}${bd ? ` · you: <strong>${num(bd.percent)}%</strong>` : ''}</span></div>
          ${its.length ? `<table class="tbl" style="margin-top:8px"><tbody>${its.map((i) => { const s = S[i.id];
            return `<tr><td>${esc(i.title)} ${bonusTag(i)}</td><td style="text-align:right">${s ? (s.excused ? '<span class="pill">Excused</span>'
              : i.bonus === 'overall' ? `<strong>+${num(s.points)}%</strong>` : i.bonus ? `<strong>+${num(s.points)}</strong>`
              : `<strong>${num(s.points)}</strong><span class="muted">/${num(i.max_points)}</span>`) : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table>`
          : '<div class="muted small" style="margin-top:6px">No released scores yet.</div>'}</div>`; }).join('')
      : '<div class="empty">No grades yet.</div>'}
      ${contactHtml()}
      <p class="muted small">Only you and your teacher can see these scores.</p>`;
    const wf = document.getElementById('whatif');
    if (wf) whatIf(wf, c, C, I, S, R);
  }

  // ---------- "What if…?" calculator (students) ----------
  // Mirrors compute_grades() in the database (released items only, drop lowest, missing policy,
  // extra credit, standing over categories with scores, cut (not rounded) to 2 decimals, then transmute).
  // Runs only on the student's phone: nothing typed here is saved or sent.
  function standingOf(C, I, S, missing, trans, hypo, catPct) {
    let sw = 0, sp = 0, obon = 0; const det = [];
    I.forEach((i) => { if (i.bonus === 'overall') { const s = S[i.id]; if (s && !s.excused && s.points !== null) obon += +s.points; } });
    C.forEach((g) => {
      const its = I.filter((i) => i.category_id === g.id);
      const eff = its.map((i) => {
        const s = S[i.id]; if (s && s.excused) return null;
        let pts = hypo[i.id] !== undefined ? hypo[i.id] : (s && s.points !== null && s.points !== undefined ? +s.points : null);
        if (pts === null && !i.bonus && missing === 'zero') pts = 0;
        return { i, pts };
      }).filter(Boolean);
      const reg = eff.filter((e) => e.pts !== null && !e.i.bonus && +e.i.max_points > 0)
        .sort((a, b) => a.pts / a.i.max_points - b.pts / b.i.max_points || String(a.i.id).localeCompare(String(b.i.id)));
      const kept = reg.slice(+g.drop_lowest || 0);
      let pct = null, cbon = 0;
      if (kept.length) {
        const smax = kept.reduce((t, e) => t + +e.i.max_points, 0);
        pct = g.method === 'average' ? kept.reduce((t, e) => t + e.pts / e.i.max_points, 0) / kept.length * 100
          : kept.reduce((t, e) => t + e.pts, 0) / smax * 100;
        const cb = eff.filter((e) => e.i.bonus === 'category' && e.pts !== null).reduce((t, e) => t + e.pts, 0);
        pct += cb / smax * 100; cbon = cb;
      } else if (catPct[g.id] !== undefined) pct = catPct[g.id];
      if (pct !== null && +g.weight > 0) {
        sw += +g.weight; sp += pct * g.weight;
        det.push({ category: g.name, weight: +g.weight, percent: Math.floor((pct + 1e-10) * 100) / 100, bonus: cbon });
      }
    });
    if (!sw) return { pct: null, grade: null, det, obon };
    const pct = Math.floor((Math.min(100, sp / sw + obon) + 1e-10) * 100) / 100;   // cut to 2 decimals, never round up (tiny nudge only absorbs float error)
    return { pct, grade: transmuteJs(pct, trans), det, obon };
  }
  function transmuteJs(p, trans) {
    const t = (trans || []).slice().sort((a, b) => b.min - a.min).find((e) => p >= +e.min);
    return t ? t.grade : '5.00';
  }
  function whatIf(el, c, C, I, S, R) {
    const trans = c.transmutation || []; const missing = c.missing_policy;
    const W = C.filter((g) => +g.weight > 0);
    if (!W.length) { el.innerHTML = ''; return; }
    const fields = []; const vals = {}; let extraN = 0;
    W.forEach((g) => {
      const its = I.filter((i) => i.category_id === g.id && !i.bonus && +i.max_points > 0);
      its.filter((i) => !S[i.id] || (!S[i.id].excused && (S[i.id].points === null || S[i.id].points === undefined)))
        .forEach((i) => fields.push({ key: 'i' + i.id, id: i.id, kind: 'item', label: i.title, sub: g.name, max: +i.max_points }));
      if (!its.length) fields.push({ key: 'c' + g.id, id: g.id, kind: 'cat', label: g.name, sub: 'no items yet · type your expected %', max: 100 });
    });
    const extras = [];                     // future items the student adds: { id, category_id, max_points }
    el.innerHTML = `<details class="card whatif"><summary><strong>What if…?</strong> <span class="muted small">Try possible scores</span></summary>
      <p class="muted small" style="margin:8px 0">Type a possible score to see what your class standing would be. Nothing here is saved or sent to your teacher, and it isn't your official grade.</p>
      <div class="wf-rows"></div>
      <div class="wf-add"><button type="button" class="btn small ghost" id="wf-add-btn">+ Add a future score</button>
        <div class="wf-addform" hidden><div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">
          <select id="wf-add-cat">${W.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>
          <span class="small">out of</span><input type="number" inputmode="decimal" min="1" step="any" id="wf-add-max" value="100" style="width:78px">
          <button type="button" class="btn small primary" id="wf-add-ok">Add</button></div>
          <div class="muted small">For an item your teacher hasn't posted yet, like another long exam.</div></div></div>
      <div class="wf-result" id="wf-result"></div>
      <div class="wf-need"><div class="row" style="gap:8px;flex-wrap:wrap"><strong class="small">What do I need on</strong>
        <select id="wf-solve"></select><strong class="small">?</strong></div><div id="wf-table"></div></div>
    </details>`;
    const rowsEl = el.querySelector('.wf-rows'), solveEl = el.querySelector('#wf-solve'), needEl = el.querySelector('.wf-need');
    const drawRows = () => {
      const pick = solveEl.value;
      rowsEl.innerHTML = fields.length ? fields.map((f) => `<label class="wf-row"><span><strong>${esc(f.label)}</strong><br><span class="muted small">${esc(f.sub)}</span></span>
        <span class="wf-in"><input type="number" inputmode="decimal" min="0" max="${f.max}" step="any" data-k="${f.key}" placeholder="?" value="${vals[f.key] !== undefined ? esc(vals[f.key]) : ''}"><span class="muted">${f.kind === 'cat' ? '%' : '/ ' + num(f.max)}</span>
        ${f.extra ? `<button type="button" class="x" data-rm="${f.key}" aria-label="Remove">×</button>` : ''}</span></label>`).join('')
        : '<div class="muted small" style="padding:6px 0">Everything released so far has a score. Tap <strong>+ Add a future score</strong> to try an upcoming item.</div>';
      solveEl.innerHTML = fields.map((f) => `<option value="${f.key}" ${f.key === pick ? 'selected' : ''}>${esc(f.label)}</option>`).join('');
      needEl.hidden = !fields.length;
      rowsEl.querySelectorAll('input[data-k]').forEach((x) => x.addEventListener('input', () => { vals[x.dataset.k] = x.value; show(); }));
      rowsEl.querySelectorAll('[data-rm]').forEach((b) => b.onclick = (e) => {
        e.preventDefault(); const k = b.dataset.rm; const f = fields.find((x) => x.key === k);
        fields.splice(fields.indexOf(f), 1); extras.splice(extras.findIndex((x) => x.id === f.id), 1); delete vals[k]; drawRows(); show();
      });
    };
    const read = (skip) => {
      const hypo = {}, catPct = {};
      fields.forEach((f) => {
        if (f.key === skip) return;
        const v = String(vals[f.key] === undefined ? '' : vals[f.key]).trim(); if (v === '') return;
        const x = Math.max(0, Math.min(f.max, +v)); if (isNaN(x)) return;
        if (f.kind === 'item') hypo[f.id] = x; else catPct[f.id] = x;
      });
      return { hypo, catPct };
    };
    // a future item only counts once a score is typed for it (or while solving for it)
    const items = (hypo) => I.concat(extras.filter((x) => hypo[x.id] !== undefined));
    const calc = (hypo, catPct) => standingOf(C, items(hypo), S, missing, trans, hypo, catPct);
    const now = standingOf(C, I, S, missing, trans, {}, {});
    const show = () => {
      const { hypo, catPct } = read(null);
      const any = Object.keys(hypo).length + Object.keys(catPct).length;
      const w = calc(hypo, catPct);
      el.querySelector('#wf-result').innerHTML = !any ? (fields.length ? '<div class="muted small">Type a score above to see your possible standing.</div>' : '')
        : `<div class="grade-box wf-box"><div class="big">${esc(w.grade || '—')}</div><div><div class="small muted">Possible class standing</div>
          <strong>${w.pct !== null ? num(w.pct) + '%' : '—'}</strong><div class="muted small">Now: ${now.pct !== null ? num(now.pct) + '% → ' + esc(now.grade) : '—'}</div></div></div>`;
      solve();
    };
    const solve = () => {
      const f = fields.find((x) => x.key === solveEl.value); if (!f) { el.querySelector('#wf-table').innerHTML = ''; return; }
      const { hypo, catPct } = read(f.key);
      const at = (v) => { const h = { ...hypo }, cp = { ...catPct }; if (f.kind === 'item') h[f.id] = v; else cp[f.id] = v; return calc(h, cp); };
      const grades = [...new Set(trans.map((t) => t.grade))].filter((g) => +g <= 3).sort((a, b) => +a - +b);
      const lo = at(0), hi = at(f.max);
      const rows = grades.map((g) => {
        const ok = (r) => r.grade !== null && +r.grade <= +g;
        if (ok(lo)) return `<tr><td><strong>${esc(g)}</strong> or better</td><td class="muted">already safe, even with 0</td></tr>`;
        if (!ok(hi)) return `<tr><td><strong>${esc(g)}</strong> or better</td><td class="muted">not reachable with this alone</td></tr>`;
        let a = 0, b = f.max;
        for (let n = 0; n < 40; n++) { const m = (a + b) / 2; if (ok(at(m))) b = m; else a = m; }
        let need = Math.ceil(b * 100 - 1e-6) / 100;
        while (need < f.max && !ok(at(need))) need = Math.round((need + 0.01) * 100) / 100;
        return `<tr><td><strong>${esc(g)}</strong> or better</td><td>at least <strong>${num(need)}</strong>${f.kind === 'cat' ? '%' : ' / ' + num(f.max)}</td></tr>`;
      });
      const others = Object.keys(hypo).length + Object.keys(catPct).length;
      el.querySelector('#wf-table').innerHTML = `<table class="tbl" style="margin-top:6px"><tbody>${rows.join('')}</tbody></table>
        <div class="muted small">${others ? 'Uses the other scores you typed above.' : 'Assumes nothing else changes.'} Based on your teacher's grading setup and the scores released so far.</div>`;
    };
    const addBtn = el.querySelector('#wf-add-btn'), addForm = el.querySelector('.wf-addform');
    addBtn.onclick = () => { addForm.hidden = !addForm.hidden; };
    el.querySelector('#wf-add-ok').onclick = () => {
      const g = W.find((x) => x.id === el.querySelector('#wf-add-cat').value);
      const max = +el.querySelector('#wf-add-max').value;
      if (!g || !(max > 0)) return toast('Enter how many points it is out of.');
      extraN += 1; const id = 'future-' + extraN;
      const n = extras.filter((x) => x.category_id === g.id).length + 1;
      extras.push({ id, category_id: g.id, title: 'Future item', max_points: max, bonus: null });
      fields.push({ key: 'x' + id, id, kind: 'item', label: `Upcoming ${g.name.replace(/s$/, '')}${n > 1 ? ' ' + n : ''}`, sub: g.name + ' · not posted yet', max, extra: true });
      addForm.hidden = true; drawRows(); solveEl.value = 'x' + id; show();
      const inp = el.querySelector(`[data-k="x${id}"]`); if (inp) inp.focus();
    };
    solveEl.onchange = solve;
    drawRows(); show();
  }


  // =================================================================
  // SETTINGS (everyone) — name, photo; teacher: storage, backup
  // =================================================================
  async function viewSettings() {
    const p = state.profile; const teacher = p.is_teacher;
    h(`
      <a href="#/" class="small">← My classes</a>
      <h1>Settings</h1>
      <form class="card" id="me-form">
        <div class="card-title" style="margin-bottom:10px">Your profile</div>
        <div class="row" style="gap:14px;margin-bottom:12px">
          ${avatarHtml(p).replace('class="avatar"', 'class="avatar big-av"')}
          <div class="row"><input type="file" id="ph-file" accept="image/*" hidden>
            <button type="button" class="btn small" id="ph-btn">Change photo</button>
            ${p.photo_url ? '<button type="button" class="btn small ghost" id="ph-google">Use my Google photo</button>' : ''}</div>
        </div>
        <div class="field"><label for="me-name">Name shown in KlasMate</label><input id="me-name" type="text" value="${esc(p.full_name || '')}" required></div>
        <div class="muted small" style="margin-bottom:10px">${esc(p.email)}${teacher ? ' · Teacher' : ''}</div>
        <div class="row" style="justify-content:flex-end"><button class="btn primary" id="me-save">Save</button></div>
      </form>
      ${teacher ? `
        <div class="card stack" id="storage-card"><div class="card-title">Storage</div><div class="muted small loading">Checking…</div></div>
        <div class="card stack"><div class="card-title">Back up everything</div>
          <p class="small" style="margin:0">Downloads one Excel file with all your classes: class lists, gradebooks (every score), assignments and submissions (status, scores, feedback), announcements and materials. Uploaded files themselves are not included. The free plan has no automatic backups, so do this at least at midterms and at the end of the term.</p>
          <div><button class="btn primary" id="bk-btn">Download backup (.xlsx)</button></div></div>` : ''}
      <div class="card stack"><div class="card-title">Help</div>
        <div class="row"><a class="btn small" href="#/help/student">Student guide</a>${teacher ? '<a class="btn small" href="#/help/teacher">Teacher guide</a>' : ''}</div></div>
      <p class="muted small center-text">KlasMate · version ${esc(APP_VERSION)}</p>`);
    document.getElementById('me-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('me-save'); busy(btn, true, 'Saving…');
      const full_name = document.getElementById('me-name').value.trim();
      const { error } = await sb.from('profiles').update({ full_name }).eq('id', p.id);
      busy(btn, false);
      if (error) return toast(friendlyError(error));
      p.full_name = full_name; saveProfileCache(); renderTopbar(); toast('Saved');
    });
    const fi = document.getElementById('ph-file');
    document.getElementById('ph-btn').onclick = () => fi.click();
    fi.onchange = async () => {
      const f0 = fi.files[0]; fi.value = ''; if (!f0) return;
      try {
        const f = await shrinkImage(f0, 400, 0.85);
        const path = `${p.id}/photo-${Date.now()}.jpg`;
        const { error } = await sb.storage.from('avatars').upload(path, f, { contentType: 'image/jpeg' });
        if (error) throw error;
        const url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
        const { error: e2 } = await sb.from('profiles').update({ photo_url: url }).eq('id', p.id); if (e2) throw e2;
        const { data: old } = await sb.storage.from('avatars').list(p.id);
        const stale = (old || []).map((o) => `${p.id}/${o.name}`).filter((x) => x !== path);
        if (stale.length) await sb.storage.from('avatars').remove(stale);
        p.photo_url = url; saveProfileCache(); toast('Photo updated'); viewSettings();
      } catch (err) { toast(friendlyError(err)); }
    };
    const gp = document.getElementById('ph-google');
    if (gp) gp.onclick = async () => {
      const url = (state.session.user.user_metadata || {}).avatar_url || null;
      const { error } = await sb.from('profiles').update({ photo_url: url }).eq('id', p.id);
      if (error) return toast(friendlyError(error));
      p.photo_url = url; saveProfileCache(); toast('Using your Google photo'); viewSettings();
    };
    if (!teacher) { renderTopbar(); return; }
    document.getElementById('bk-btn').onclick = (e) => backupEverything(e.target);
    storageMeter();
  }
  function saveProfileCache() { try { localStorage.setItem(PKEY, JSON.stringify(state.profile)); } catch (e) { /* ignore */ } }

  // Approximate storage used: teacher files + students' submissions (from their recorded sizes).
  async function storageMeter() {
    const card = document.getElementById('storage-card'); if (!card) return;
    const LIMIT = 1024 * 1048576;
    let teacherBytes = 0, subBytes = 0;
    try {
      let offset = 0;
      for (;;) {
        const { data } = await sb.storage.from('materials').list(state.profile.id, { limit: 1000, offset });
        (data || []).forEach((o) => { teacherBytes += (o.metadata && o.metadata.size) || 0; });
        if (!data || data.length < 1000) break; offset += 1000;
      }
      const subs = await fetchAll('submissions', 'files');
      subs.forEach((s) => (s.files || []).forEach((f) => { subBytes += f.size || 0; }));
    } catch (e) { /* show what we have */ }
    if (!card.isConnected) return;
    const used = teacherBytes + subBytes; const pct = Math.min(100, used / LIMIT * 100);
    card.innerHTML = `<div class="card-title">Storage</div>
      <div class="meter"><span style="width:${pct.toFixed(1)}%;background:${pct > 80 ? 'var(--bad)' : pct > 60 ? 'var(--warn)' : 'var(--ok)'}"></span></div>
      <div class="small"><strong>${fmtSize(used)}</strong> of about 1 GB used (${pct.toFixed(1)}%) · your files ${fmtSize(teacherBytes)} · student submissions ${fmtSize(subBytes)}</div>
      <div class="muted small">${pct > 80 ? 'Almost full. Download a backup, then delete old assignments (their files go with them) or post big decks as links.' : 'Tip: post big decks as Google Drive or Claude Slides links to save space.'}</div>`;
  }

  // Read every row of a table (the server sends at most 1000 at a time).
  async function fetchAll(table, select, build) {
    const out = []; let from = 0;
    for (;;) {
      let q = sb.from(table).select(select).range(from, from + 999);
      if (build) q = build(q);
      const { data, error } = await q;
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
      from += 1000;
    }
  }

  async function backupEverything(btn) {
    busy(btn, true, 'Collecting…');
    try {
      await loadXlsx();
      const [classes, roster, cats, items, scores, overrides, asg, subs, anns, annc, mats] = await Promise.all([
        fetchAll('classes', 'id, course, section, description, join_code, archived, missing_policy, release_running_grade, transmutation, terms(name)'),
        fetchAll('roster', 'id, class_id, class_no, student_no, surname, first_name, email, status, user_id'),
        fetchAll('grade_categories', 'id, class_id, name, weight, method, drop_lowest'),
        fetchAll('grade_items', 'id, class_id, category_id, title, max_points, given_on, released, bonus'),
        fetchAll('scores', 'item_id, roster_id, points, excused, updated_at'),
        fetchAll('grade_overrides', 'roster_id, grade, note'),
        fetchAll('assignments', 'id, class_id, title, due_at, points, late_policy, late_penalty_pct, published'),
        fetchAll('submissions', 'assignment_id, roster_id, submitted_at, text_answer, files, score, feedback, returned_at'),
        fetchAll('announcements', 'id, title, body, pinned, published, created_at'),
        fetchAll('announcement_classes', 'announcement_id, class_id'),
        fetchAll('materials', 'class_id, topic, title, kind, url, file_name, published, created_at')
      ]);
      const C = Object.fromEntries(classes.map((c) => [c.id, `${c.course} – ${c.section}`]));
      const R = Object.fromEntries(roster.map((r) => [r.id, r]));
      const I = Object.fromEntries(items.map((i) => [i.id, i]));
      const G = Object.fromEntries(cats.map((g) => [g.id, g]));
      const A = Object.fromEntries(asg.map((a) => [a.id, a]));
      const who = (rid) => { const r = R[rid] || {}; return [r.class_no ?? '', r.student_no ?? '', r.surname || '', r.first_name || '', r.email || '']; };
      const dt = (d) => d ? new Date(d).toLocaleString('en-PH') : '';
      const sheets = {
        Classes: [['Class', 'Term', 'Description', 'Join code', 'Archived', 'Blank scores', 'Standing released', 'Transmutation']]
          .concat(classes.map((c) => [C[c.id], c.terms ? c.terms.name : '', c.description || '', c.join_code, c.archived ? 'yes' : '', c.missing_policy, c.release_running_grade ? 'yes' : 'no',
            (c.transmutation || []).map((t) => `${t.grade}≥${t.min}`).join(' ')])),
        'Class lists': [['Class', 'Class no.', 'Student no.', 'Surname', 'First name', 'UP email', 'Status', 'Signed in']]
          .concat(roster.map((r) => [C[r.class_id], r.class_no ?? '', r.student_no ?? '', r.surname, r.first_name, r.email, r.status, r.user_id ? 'yes' : 'no'])),
        Categories: [['Class', 'Category', 'Weight %', 'Method', 'Drop lowest']].concat(cats.map((g) => [C[g.class_id], g.name, g.weight, g.method, g.drop_lowest])),
        Scores: [['Class', 'Category', 'Item', 'Out of', 'Released', 'Class no.', 'Student no.', 'Surname', 'First name', 'UP email', 'Score', 'Excused', 'Updated']]
          .concat(scores.map((s) => { const i = I[s.item_id] || {}; const r = R[s.roster_id] || {};
            return [C[i.class_id], i.bonus === 'overall' ? 'Extra credit (overall %)' : ((G[i.category_id] || {}).name || '') + (i.bonus ? ' (extra credit)' : ''), i.title, i.max_points, i.released ? 'yes' : 'no', ...who(s.roster_id), s.points ?? '', s.excused ? 'EX' : '', dt(s.updated_at)]; })),
        'Final grade overrides': [['Class', 'Class no.', 'Student no.', 'Surname', 'First name', 'UP email', 'Grade', 'Note']]
          .concat(overrides.map((o) => [C[(R[o.roster_id] || {}).class_id], ...who(o.roster_id), o.grade, o.note || ''])),
        Submissions: [['Class', 'Assignment', 'Due', 'Class no.', 'Student no.', 'Surname', 'First name', 'UP email', 'Turned in', 'Late', 'Typed answer', 'Files', 'Score', 'Out of', 'Feedback', 'Returned']]
          .concat(subs.map((s) => { const a = A[s.assignment_id] || {};
            return [C[a.class_id], a.title, dt(a.due_at), ...who(s.roster_id), dt(s.submitted_at), s.submitted_at && a.due_at && new Date(s.submitted_at) > new Date(a.due_at) ? 'late' : '',
              s.text_answer || '', (s.files || []).map((f) => f.name).join('; '), s.score ?? '', a.points, s.feedback || '', dt(s.returned_at)]; })),
        Announcements: [['Posted', 'Title', 'Message', 'Classes', 'Pinned', 'Visible']]
          .concat(anns.map((a) => [dt(a.created_at), a.title, a.body, annc.filter((x) => x.announcement_id === a.id).map((x) => C[x.class_id]).join(', '), a.pinned ? 'yes' : '', a.published ? 'yes' : 'no'])),
        Materials: [['Class', 'Week/topic', 'Title', 'Type', 'Link or file', 'Visible', 'Added']]
          .concat(mats.map((m) => [C[m.class_id], m.topic, m.title, m.kind, m.url || m.file_name || '', m.published ? 'yes' : 'no', dt(m.created_at)]))
      };
      const wb = window.XLSX.utils.book_new();
      for (const [name, rows] of Object.entries(sheets)) {
        const ws = window.XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = rows[0].map((hd) => ({ wch: Math.min(40, Math.max(10, String(hd).length + 4)) }));
        window.XLSX.utils.book_append_sheet(wb, ws, name);
      }
      window.XLSX.writeFile(wb, `KlasMate backup ${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast(`Backup downloaded: ${classes.length} classes, ${roster.length} students, ${scores.length} scores`);
    } catch (err) { toast(friendlyError(err)); } finally { busy(btn, false); }
  }

  // =================================================================
  // HELP (user manuals)
  // =================================================================
  function viewHelp(which) {
    const teacher = state.profile && state.profile.is_teacher;
    if (which === 'teacher' && !teacher) which = 'student';
    const S = (t, body) => `<section class="card help"><h2>${t}</h2>${body}</section>`;
    const student = `
      <h1>Student guide</h1>
      <p class="muted">KlasMate is your class portal for announcements, decks, assignments and grades.</p>
      ${S('1. Signing in', `<ol><li>Open <strong>klasmate.justinmesias.com</strong>.</li><li>Tap <strong>Sign in with your UP Google account</strong> and choose your <strong>@up.edu.ph</strong> account. Personal Gmail accounts are not accepted.</li>
        <li>Your classes appear automatically if your teacher uploaded the class list. If not, type the <strong>join code</strong> your teacher gave and tap <strong>Request to join</strong>, then wait for approval.</li></ol>`)}
      ${S('2. Put it on your phone', `<ul><li><strong>iPhone:</strong> open the link in Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</li><li><strong>Android:</strong> in Chrome or Brave, tap <strong>⋮</strong>, then <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>
        <li>If the text looks tiny, turn off <strong>Desktop site</strong> in your browser's ⋮ menu.</li></ul>`)}
      ${S('3. Inside a class', `<ul><li><strong>Stream:</strong> announcements. 📌 Pinned posts stay on top. Tap 📎 to open attachments.</li><li><strong>Materials:</strong> decks and links, by week or topic.</li>
        <li><strong>Assignments:</strong> what's due and your status: <em>Not yet turned in, Turned in, Turned in late, Missing, Graded</em>.</li><li><strong>My grades:</strong> your released scores and your class standing. Open <em>What if…?</em> to try possible scores for things not graded yet (for example the final exam) and see what you need for each grade. It's only a calculator: nothing is saved or sent.</li></ul>`)}
      ${S('4. Turning in work', `<ol><li>Open the assignment and read the instructions.</li><li>Type your answer and/or tap <strong>+ Add a file or photo</strong>. Photos are made smaller automatically before uploading.</li>
        <li>Tap <strong>Turn in</strong>. You can change your work and turn it in again until your teacher returns it (or the deadline passes, if late work isn't accepted).</li><li>When it's returned, you'll see your score and your teacher's feedback.</li></ol>`)}
      ${S('5. Your grades', `<ul><li>You see only scores your teacher has <strong>released</strong>.</li><li><strong>Class standing</strong> counts only the parts of the grade that already have scores, for example before the project it is out of the other 80%. It is transmuted to the UP scale (1.00–5.00).</li>
        <li>Your standing is not your final grade until the term ends.</li></ul>`)}
      ${S('6. Privacy', `<p>Only you and your teacher can see your scores, submissions and files. Other students cannot see your name or anything about you. This is enforced by the database itself, in line with the Data Privacy Act of 2012.</p>`)}
      ${S('Problems?', `<ul><li><strong>"KlasMate only accepts UP accounts"</strong>: sign out of Google and sign in with your @up.edu.ph account.</li><li><strong>Your class isn't showing</strong>: tell your teacher your UP email so they can add you.</li>
        <li><strong>Something looks old</strong>: close the app fully and open it again.</li></ul>`)}`;
    const teacherG = `
      <h1>Teacher guide</h1>
      <p class="muted">Everything you can do in KlasMate, in the order you'll usually do it.</p>
      ${S('1. Classes and class lists', `<ul><li>New teachers: sign in, then tap <strong>Request access to teach</strong> on the home page. You can create classes once the KlasMate admin approves you.</li><li><strong>+ New class</strong> on the home screen. Set the term in the class's <strong>Settings</strong>.</li>
        <li><strong>People › Upload class list</strong>: the ISKOLAR class roster PDF, or a CSV/Excel file with Class no., Surname, First name, UP email. Students with non-UP emails are skipped; add them later with <strong>+ Add one</strong>.</li>
        <li><strong>Join code</strong> (Settings): students request to join; approve them under People. Turn joining off when the list is complete.</li><li><strong>Drop</strong> keeps a student's scores; <strong>Delete</strong> removes everything.</li><li><strong>👁 Student view</strong> (top of each class): see the class as a student does. Choose a student from your list, or <em>A new student</em>. Drafts, hidden materials and unreleased scores disappear, just as they do for students. It's read-only and the student isn't told. Tap <strong>Exit</strong> to go back.</li></ul>`)}
      ${S('2. Announcements and materials', `<ul><li><strong>Stream › + New announcement</strong>: tick several classes to post once to all of them. Pin important posts.</li>
        <li><strong>Materials › + Add material</strong>: a link or a file under a week or topic. <strong>Hide</strong> keeps a deck as a draft.</li><li>Save space: post big decks as links.</li></ul>`)}
      ${S('3. Assignments (work students turn in)', `<ul><li><strong>Assignments › + New assignment</strong>: due date, points, what students can submit, late policy, and which classes. It adds a column to the gradebook.</li>
        <li>Tap a student to grade. <strong>Save</strong> keeps the score private; <strong>Save &amp; return</strong> shows it to the student. <strong>Return all</strong> returns every saved score.</li>
        <li>For paper work, open a student and enter a score even if they turned in nothing online.</li></ul>`)}
      ${S('4. Gradebook', `<ul><li><strong>Setup</strong>: categories and weights, and the transmutation table (Math 10 and the standard table are built in). <strong>Also apply this setup to other classes</strong> copies it.</li>
        <li><strong>+ Add item</strong> for exams and quizzes (no submission needed). Type scores in the grid; <strong>ex</strong> excuses a student; blank leaves it out.</li>
        <li><strong>Import scores</strong>: TsekMate's <em>Scores CSV</em> (matched by class no. and section) or any sheet with UP emails.</li>
        <li><strong>Release</strong>: 🔒 items are hidden; <strong>Release all</strong> shows them. The <strong>class standing</strong> switch shows students their standing and transmuted grade.</li>
        <li><strong>Class standing</strong> counts only categories with scores. For a lab-only class, weights can add to less than 100%.</li>
        <li><strong>Extra credit</strong>: in <strong>+ Add item</strong>, choose <em>Extra credit in a category</em> (points added without raising the total) or <em>on the overall standing</em> (the score is % points, e.g. 2 = +2%). Students without it lose nothing; leave them blank.</li>
        <li>Tap a student's name for their breakdown and a <strong>final grade override</strong> (INC, DRP…). <strong>Export</strong> gives Excel or CSV.</li></ul>`)}
      ${S('5. Settings, backup and upkeep', `<ul><li><strong>Settings</strong> (your photo menu): your name and photo, <strong>storage used</strong>, and <strong>Download backup</strong>. Back up at midterms and at the end of the term.</li>
        <li>The keep-alive on GitHub pings the database every 3 days so it doesn't pause over breaks.</li><li>Updates: upload the new files from Desktop › Mate Apps › KlasMate (f. UPgrade) › public to GitHub (never config.js); the version number at the bottom tells you which version is live.</li></ul>`)}`;
    h(`<a href="${which === 'teacher' ? '#/settings' : '#/'}" class="small">← Back</a>
      ${teacher ? `<nav class="tabs"><a class="tab ${which !== 'teacher' ? 'active' : ''}" href="#/help/student">Student guide</a><a class="tab ${which === 'teacher' ? 'active' : ''}" href="#/help/teacher">Teacher guide</a></nav>` : ''}
      ${which === 'teacher' ? teacherG : student}`);
  }

  // =================================================================
  // ADMIN: teachers and storage (only the KlasMate admin; enforced by the km_ functions in the database)
  // =================================================================
  async function viewAdmin() {
    if (!state.access) await loadAccess().catch(() => null);
    if (!isAdmin()) { location.hash = '#/'; return; }
    h(`<a href="#/" class="small">← My classes</a><h1>Teachers and storage</h1><div class="muted loading">Loading…</div>`);
    const [ov, st, us] = await Promise.all([sb.rpc('km_admin_overview'), sb.rpc('km_admin_storage'), sb.rpc('km_my_classes_usage')]);
    if (ov.error) return h(`<a href="#/" class="small">← My classes</a><h1>Teachers and storage</h1>${errorBox(ov.error)}`);
    const O = ov.data; const D = st.data || { db_bytes: 0, files: {} }; const U = us.data || [];
    state.access.pending = O.requests.length; renderTopbar();
    const meter = (used, limit) => { const pct = Math.min(100, used / limit * 100);
      return `<div class="meter"><span style="width:${pct.toFixed(1)}%;background:${pct > 80 ? 'var(--bad)' : pct > 60 ? 'var(--warn)' : 'var(--ok)'}"></span></div>
        <div class="small"><strong>${fmtSize(used)}</strong> of ${limit >= 1073741824 ? '1 GB' : Math.round(limit / 1048576) + ' MB'} (${pct.toFixed(1)}%)</div>`; };
    const files = D.files || {}; const fileTotal = (+files.materials || 0) + (+files.submissions || 0) + (+files.avatars || 0);
    const when = (t) => t ? new Date(t).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    h(`<a href="#/" class="small">← My classes</a>
      <h1>Teachers and storage</h1>
      <p class="muted small">Only you see this page. Each teacher sees only their own classes, students and grades; you can't open theirs either.</p>

      <div class="card stack"><div class="card-title">Requests to teach ${O.requests.length ? `<span class="pill bad">${O.requests.length} waiting</span>` : ''}</div>
        ${O.requests.length ? O.requests.map((r) => `<div class="row spread adm-row">
            <div><strong>${esc(r.full_name || r.email)}</strong><br><span class="muted small">${esc(r.email)} · asked ${when(r.requested_at)}</span></div>
            <div class="row"><button class="btn small primary" data-approve="${r.user_id}">Approve</button><button class="btn small" data-decline="${r.user_id}">Decline</button></div></div>`).join('')
          : '<div class="muted small">No requests waiting.</div>'}</div>

      <div class="card stack"><div class="card-title">Add a teacher directly</div>
        <form class="row" id="adm-add"><input id="adm-email" type="email" placeholder="name@up.edu.ph" required style="flex:1;min-width:180px">
          <button class="btn primary" id="adm-add-btn">Add teacher</button></form>
        <div class="muted small">If they haven't signed in yet, they become a teacher the first time they do.</div>
        ${O.invites.length ? `<div class="small" style="margin-top:6px"><strong>Added, not signed in yet</strong></div>` + O.invites.map((i) => `<div class="row spread adm-row">
            <span class="small">${esc(i.email)}</span><button class="btn small" data-cancel="${esc(i.email)}">Cancel</button></div>`).join('') : ''}</div>

      <div class="card stack"><div class="card-title">Approved teachers (${O.teachers.length})</div>
        ${O.teachers.map((t) => `<div class="row spread adm-row">
            <div><strong>${esc(t.full_name || t.email)}</strong> ${t.is_admin ? '<span class="pill maroon">Admin</span>' : ''}<br><span class="muted small">${esc(t.email)} · ${t.classes} class${t.classes === 1 ? '' : 'es'}</span></div>
            ${t.is_admin ? '' : `<button class="btn small" data-remove="${t.user_id}" data-name="${esc(t.full_name || t.email)}">Remove</button>`}</div>`).join('')}
        <div class="muted small">Removing a teacher closes their classes to them but keeps all their data. Approving them again gives everything back.</div></div>

      <div class="card stack"><div class="card-title">Storage (Supabase Free)</div>
        <div class="small"><strong>Database</strong> — whole project, shared with OpisMate</div>${meter(+D.db_bytes || 0, 500 * 1048576)}
        <div class="small" style="margin-top:8px"><strong>Uploaded files</strong> — decks ${fmtSize(+files.materials || 0)}, student work ${fmtSize(+files.submissions || 0)}, photos ${fmtSize(+files.avatars || 0)}</div>${meter(fileTotal, 1024 * 1048576)}
        <div class="muted small">Scores and typed answers are tiny; PDFs and photos fill space. Past 80%, clean up old classes below.</div></div>

      <div class="card stack"><div class="card-title">Clean up old classes (yours)</div>
        <div class="alert warn small" style="margin:0"><strong>Download your records first:</strong> deleting removes the class list, scores, submissions and student files for good.
          <div style="margin-top:6px"><button class="btn small" id="adm-backup">Download backup (.xlsx)</button></div></div>
        ${U.length ? U.map((c) => `<div class="row spread adm-row">
            <div><strong>${esc(c.course)} – ${esc(c.section)}</strong> ${c.archived ? '<span class="pill">Archived</span>' : ''}<br>
              <span class="muted small">${c.students} student${+c.students === 1 ? '' : 's'} · ${c.files} file${+c.files === 1 ? '' : 's'} (${fmtSize(+c.file_bytes || 0)})</span></div>
            ${c.archived ? `<button class="btn small danger" data-del="${c.class_id}" data-sec="${esc(c.section)}" data-name="${esc(c.course + ' – ' + c.section)}">Delete…</button>`
                         : '<span class="muted tiny">Archive first<br>(class › Settings)</span>'}</div>`).join('') : '<div class="muted small">No classes.</div>'}</div>
      <dialog id="adm-dlg"></dialog>`);

    const act = async (btn, fn, args, ok) => {
      busy(btn, true, '…'); const { data, error } = await sb.rpc(fn, args);
      if (error) { busy(btn, false); return toast(friendlyError(error)); }
      toast(typeof ok === 'function' ? ok(data) : ok); await loadAccess(); viewAdmin();
    };
    $app.querySelectorAll('[data-approve]').forEach((b) => b.onclick = () => act(b, 'km_admin_decide', { p_user: b.dataset.approve, p_approve: true }, 'Approved. They can create classes now.'));
    $app.querySelectorAll('[data-decline]').forEach((b) => b.onclick = () => act(b, 'km_admin_decide', { p_user: b.dataset.decline, p_approve: false }, 'Request declined'));
    $app.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => act(b, 'km_admin_cancel_invite', { p_email: b.dataset.cancel }, 'Cancelled'));
    $app.querySelectorAll('[data-remove]').forEach((b) => b.onclick = () => {
      if (!confirm(`Remove ${b.dataset.name} as a teacher? Their classes close to them, but nothing is deleted.`)) return;
      act(b, 'km_admin_remove_teacher', { p_user: b.dataset.remove }, 'Teacher removed');
    });
    document.getElementById('adm-add').addEventListener('submit', (e) => {
      e.preventDefault();
      act(document.getElementById('adm-add-btn'), 'km_admin_add_teacher', { p_email: document.getElementById('adm-email').value },
        (r) => r === 'invited' ? 'Added. They become a teacher when they first sign in.' : 'Added as a teacher.');
    });
    document.getElementById('adm-backup').onclick = (e) => backupEverything(e.currentTarget);
    $app.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => deleteClassDialog(b.dataset.del, b.dataset.name, b.dataset.sec));
  }

  function deleteClassDialog(id, name, section) {
    const dlg = document.getElementById('adm-dlg');
    dlg.innerHTML = `<form method="dialog" class="stack">
      <h2 style="margin:0">Delete ${esc(name)}?</h2>
      <p class="small" style="margin:0">This permanently deletes the class list, gradebook, assignments, submissions and student files. It cannot be undone.</p>
      <label class="row small" style="font-weight:400"><input type="checkbox" id="del-bk"> I have downloaded a backup of my records.</label>
      <div class="field"><label for="del-type">Type the section <strong>${esc(section)}</strong> to confirm</label><input id="del-type" autocomplete="off"></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" value="cancel">Cancel</button><button class="btn danger" id="del-go" value="go" disabled>Delete permanently</button></div></form>`;
    const go = dlg.querySelector('#del-go');
    const check = () => { go.disabled = !(dlg.querySelector('#del-bk').checked && dlg.querySelector('#del-type').value.trim() === section); };
    dlg.querySelector('#del-bk').onchange = check; dlg.querySelector('#del-type').oninput = check;
    go.onclick = async (e) => {
      e.preventDefault(); busy(go, true, 'Deleting…');
      try {
        const { data: names, error } = await sb.rpc('km_class_files', { p_class: id });
        if (error) throw error;
        const list = (names || []).map((r) => typeof r === 'string' ? r : r.km_class_files);
        for (let k = 0; k < list.length; k += 100) {
          const { error: re } = await sb.storage.from('submissions').remove(list.slice(k, k + 100));
          if (re) throw re;
        }
        const { error: de } = await sb.from('classes').delete().eq('id', id);
        if (de) throw de;
        dlg.close(); toast(`${name} deleted`); viewAdmin();
      } catch (err) { busy(go, false); toast(friendlyError(err)); }
    };
    dlg.showModal();
  }

  // =================================================================
  // DATABASE UPDATE CHECK (teachers only): is every SQL update installed?
  // Each update adds something we can look for; a missing one gets named in a banner.
  // =================================================================
  const DB_UPDATES = [
    ['02_student_number.sql', () => sb.from('roster').select('student_no').limit(0)],
    ['03_grading_drafts.sql', () => sb.from('grading_drafts').select('assignment_id').limit(0)],
    ['04_gradebook.sql', () => sb.from('grade_overrides').select('roster_id').limit(0)],
    ['05_keepalive.sql', () => sb.rpc('ping')],
    ['06_extra_credit.sql', () => sb.from('grade_items').select('bonus').limit(0)],
    ['07_no_round_up.sql', () => sb.rpc('grading_rules')],
    ['08_teacher_approval.sql', () => sb.rpc('km_my_access')]
  ];
  let dbCheck = null;   // { missing: [...], stale: bool } once checked
  let dbCheckStarted = false;
  async function checkDatabase() {
    if (dbCheck || !state.profile || !state.profile.is_teacher || !navigator.onLine) return dbCheck;
    const missing = []; let stale = false;
    let results;
    try { results = await Promise.all(DB_UPDATES.map(([, probe]) => probe())); } catch (e) { return null; }
    for (let k = 0; k < DB_UPDATES.length; k++) {
      const { error } = results[k];
      if (!error) continue;
      const m = (error.message || '') + ' ' + (error.code || '');
      if (isNetErr(m)) return null;                        // offline: try again later
      if (/schema cache/i.test(m)) stale = true;
      if (/does not exist|could not find|schema cache|42P01|42703|42883|PGRST20[2-5]/i.test(m)) missing.push(DB_UPDATES[k][0]);
    }
    dbCheck = { missing, stale };
    return dbCheck;
  }
  function dbBannerHtml() {
    if (!dbCheck || !dbCheck.missing.length) return '';
    return `<div class="alert bad dbwarn"><strong>Database update needed</strong> (only you see this).
      In <strong>Supabase › SQL Editor</strong>, run ${dbCheck.missing.map((f) => `<code>${esc(f)}</code>`).join(', then ')}
      from Desktop › Mate Apps › KlasMate (f. UPgrade) › source › supabase${dbCheck.missing.length > 1 ? ', in that order' : ''}.
      Then run <code>notify pgrst, 'reload schema';</code> and refresh this page.
      Some parts of KlasMate won't work until then; your data is safe.</div>`;
  }
  function showDbBanner() {
    document.getElementById('dbwarn-slot')?.remove();
    const html = dbBannerHtml(); if (!html) return;
    const slot = document.createElement('div'); slot.id = 'dbwarn-slot'; slot.innerHTML = html;
    $app.prepend(slot);
  }

  // ---------- router ----------
  async function route() {
    $app.classList.remove('wide');
    if (!state.session) return viewSignIn();
    if (!state.profile) {
      const cached = cachedProfile();
      if (cached) {   // start at once with the remembered profile; refresh it quietly
        state.profile = cached;
        loadProfile().then(() => {
          if (!state.profile) return signOut();
          if (state.profile.is_teacher !== cached.is_teacher) route(); else renderTopbar();
        }).catch(() => {});
      } else {
        if (!navigator.onLine) { renderTopbar(); return h(`<div style="margin-top:12vh">${errorBox(new Error('offline'))}</div>`); }
        try { await loadProfile(); } catch (e) {
          if (friendlyError(e) === OFFLINE_MSG) { renderTopbar(); return h(`<div style="margin-top:12vh">${errorBox(e)}</div>`); }
          state.authError = friendlyError(e);
        }
        if (!state.profile) { await sb.auth.signOut(); state.session = null; return viewSignIn(); }
      }
    }
    renderTopbar();
    if (!state.access && navigator.onLine) loadAccess().then(() => { if (state.session) renderTopbar(); }).catch(() => {});
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    if (!navigator.onLine && parts[0] !== 'help') {   // don't wait on retries: say so at once
      return h(`<div style="margin-top:12vh">${errorBox(new Error('offline'))}</div>
        <p class="muted small center-text">Your classes, grades and files stay safely online and are not stored on this phone.</p>`);
    }
    if (state.preview && !(parts[0] === 'class' && parts[1] === state.preview.classId)) state.preview = null;
    if (parts[0] === 'class' && parts[1]) return viewClass(parts[1], parts.slice(2).join('/'));
    if (parts[0] === 'settings') return viewSettings();
    if (parts[0] === 'admin') return viewAdmin();
    if (parts[0] === 'help') return viewHelp(parts[1]);
    return viewHome();
  }
  window.addEventListener('hashchange', route);

  // First call (INITIAL_SESSION) starts the app; later calls react to sign-in/out.
  sb.auth.onAuthStateChange((event, session) => {
    const before = state.session && state.session.user.id;
    const after = session && session.user.id;
    state.session = session;
    if (event === 'INITIAL_SESSION' || before !== after) {
      state.profile = null; state.access = null;
      setTimeout(route, 0);   // never await Supabase inside this callback
    }
  });

  // ---------- installable app ----------
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
  // ---------- "Check for updates" (footer) ----------
  // Asks GitHub for the newest config.js (skipping every cache). If its version differs from the one
  // running, clears the app's saved copy and reloads fresh files. Class data is never touched.
  async function checkForUpdate(btn) {
    const mine = APP_VERSION;
    if (!navigator.onLine) return toast('You are offline. Connect to the internet, then check again.');
    btn.disabled = true; btn.textContent = 'Checking…';
    try {
      // version.json is written by the build; config.js (Supabase keys) is never re-uploaded
      const res = await fetch('version.json?check=' + Date.now(), { cache: 'no-store' });
      const latest = res.ok ? ((await res.json()) || {}).version : null;
      if (!latest) throw new Error('no version');
      if (latest === mine) {
        btn.disabled = false; btn.textContent = 'Check for updates';
        return toast('You have the latest version (v' + mine + ').');
      }
      btn.textContent = 'Updating to v' + latest + '…';
      toast('Updating to v' + latest + '…');
      if ('caches' in window) { for (const k of await caches.keys()) if (k.startsWith('upgrade-')) await caches.delete(k); }
      if ('serviceWorker' in navigator) { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); }
      await Promise.all(['./', 'index.html'].map((u) => fetch(u, { cache: 'reload' }).catch(() => null)));
      location.reload();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Check for updates';
      toast('Could not check right now. Try again in a minute.');
    }
  }
  const updBtn = document.getElementById('check-update');
  if (updBtn) updBtn.addEventListener('click', () => checkForUpdate(updBtn));

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
