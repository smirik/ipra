/* Проверка ИПРА — client. No frameworks. All model-provided text goes through textContent. */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const MOCK = params.get('mock') === '1';
  const MAX_BYTES = 20 * 1024 * 1024;
  const EXPECTED_CHARS = 25000;
  const STAGES = ['upload', 'extract', 'model', 'parse'];
  const CONTEXT_LABELS = {
    new: 'Новый план, 1-й год',
    topic_change: 'Смена или уточнение темы',
    academic_leave: 'Выход из академического отпуска',
    annual: 'Ежегодная аттестация',
    resubmission: 'Повторная подача после возврата',
    predefense: 'Перед защитой',
  };
  const SEV = {
    critical: { label: 'Критично', plural: 'критичных' },
    warning: { label: 'Замечание', plural: 'замечаний' },
    info: { label: 'Рекомендация', plural: 'рекомендаций' },
  };
  const QUALITY = { good: 'хорошее', partial: 'частично читаемо', poor: 'плохо читаемо' };

  const $ = (sel, root = document) => root.querySelector(sel);

  /* Element builder: el('p.cls', {attr}, child, 'text', ...) — strings become text nodes. */
  function el(tag, attrs, ...children) {
    const [name, ...classes] = tag.split('.');
    const node = document.createElement(name || 'div');
    if (classes.length) node.className = classes.join(' ');
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
      children.unshift(attrs); attrs = null;
    }
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className += (node.className ? ' ' : '') + v;
      else if (k === 'style') node.style.cssText = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false || c === '') continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }
  const str = v => (v == null ? '' : String(v));
  const arr = v => (Array.isArray(v) ? v : []);
  const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0; };
  const fmtSize = b => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} КБ` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`);
  const fmtNum = n => new Intl.NumberFormat('ru-RU').format(n);
  const fmtTime = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  /* Report survives a reload of this tab (sessionStorage is per tab, cleared when the tab closes). */
  const BASE_TITLE = document.title;
  const REPORT_KEY = 'ipra_last_report';
  function storeReport(r) { try { sessionStorage.setItem(REPORT_KEY, JSON.stringify(r)); } catch { /* quota */ } }
  function loadStoredReport() { try { return JSON.parse(sessionStorage.getItem(REPORT_KEY) || 'null'); } catch { return null; } }
  function clearReport() {
    sessionStorage.removeItem(REPORT_KEY);
    document.title = BASE_TITLE;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }
  function openReport(r, push) {
    renderReport(r);
    const who = r && r.meta && r.meta.student ? str(r.meta.student) : '';
    document.title = `Отчёт ИПРА${who ? ' — ' + who : ''}`;
    if (push && location.hash !== '#report') history.pushState(null, '', '#report');
    show('report');
  }
  window.addEventListener('beforeunload', e => { if (run) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('popstate', () => {
    if (location.hash === '#report') { const r = loadStoredReport(); if (r) openReport(r, false); }
    else if (current === 'report') { document.title = BASE_TITLE; show('upload'); }
  });

  /* ---------------- screens ---------------- */
  let current = null;
  function show(name) {
    current = name;
    document.querySelectorAll('[data-screen]').forEach(s => { s.hidden = s.dataset.screen !== name; });
    $('#appnav').hidden = name === 'login';
    window.scrollTo(0, 0);
    const focusTarget = { login: '#password' }[name];
    if (focusTarget) setTimeout(() => $(focusTarget)?.focus(), 0);
    else $('#main').focus({ preventScroll: true });
  }

  /* ---------------- API ---------------- */
  async function readError(res, fallback) {
    try { const j = await res.json(); if (j && j.error) return String(j.error); } catch { /* not JSON */ }
    return fallback;
  }

  async function checkSession() {
    if (MOCK) return { authenticated: sessionStorage.getItem('ipra_mock_auth') === '1', label: 'демо' };
    try {
      const res = await fetch('/api/session', { credentials: 'same-origin' });
      if (!res.ok) return { authenticated: false };
      return await res.json();
    } catch { return { authenticated: false }; }
  }

  async function login(password) {
    if (MOCK) {
      sessionStorage.setItem('ipra_mock_auth', '1');
      return { ok: true, label: 'демо' };
    }
    const res = await fetch('/api/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (res.ok) return res.json();
    if (res.status === 401) throw new Error(await readError(res, 'Неверный пароль'));
    if (res.status === 429) throw new Error(await readError(res, 'Слишком много попыток, подождите минуту'));
    throw new Error(await readError(res, `Сервер ответил ошибкой (${res.status}). Попробуйте позже.`));
  }

  async function logout() {
    if (MOCK) { sessionStorage.removeItem('ipra_mock_auth'); return; }
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* ignore */ }
  }

  function setWho(label) { $('#who').textContent = label ? `Вход: ${label}` : ''; }

  /* ---------------- login ---------------- */
  const loginForm = $('#login-form');
  const loginError = $('#login-error');
  function showLoginError(msg) {
    loginError.textContent = msg; loginError.hidden = !msg;
    $('#password').setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  loginForm.addEventListener('submit', async e => {
    e.preventDefault();
    const pw = $('#password').value;
    if (!pw) { showLoginError('Введите пароль'); return; }
    const btn = $('#login-submit');
    btn.disabled = true; btn.textContent = 'Проверяю…';
    try {
      const r = await login(pw);
      showLoginError('');
      $('#password').value = '';
      setWho(r && r.label);
      show('upload');
    } catch (err) {
      showLoginError(err instanceof TypeError ? 'Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.' : err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Войти';
    }
  });

  $('#logout').addEventListener('click', async () => {
    clearReport();
    abortRun();
    await logout();
    // Reload drops the rendered report, chosen file and notes from memory.
    location.replace(location.pathname + (MOCK ? location.search : ''));
  });

  /* ---------------- upload form ---------------- */
  let file = null;
  const drop = $('#drop');
  const fileInput = $('#file');
  const fileError = $('#file-error');
  const pdConfirm = $('#pd-confirm');
  const submitBtn = $('#analyze-submit');

  function kindOf(f) {
    const n = f.name.toLowerCase();
    if (n.endsWith('.pdf') || f.type === 'application/pdf') return 'PDF';
    if (n.endsWith('.docx') || f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'DOCX';
    return null;
  }
  function setFileError(msg) { fileError.textContent = msg; fileError.hidden = !msg; }
  function setFile(f) {
    setFileError('');
    if (f) {
      const kind = kindOf(f);
      if (!kind) {
        setFileError(f.name.toLowerCase().endsWith('.doc')
          ? 'Старый формат .doc не поддерживается. Сохраните файл как DOCX или PDF.'
          : 'Нужен файл PDF или DOCX.');
        f = null;
      } else if (f.size > MAX_BYTES) {
        setFileError(`Файл весит ${fmtSize(f.size)}, а допустимо до 20 МБ. Сожмите скан или сохраните план в DOCX.`);
        f = null;
      } else if (f.size === 0) {
        setFileError('Файл пустой.');
        f = null;
      }
    }
    file = f || null;
    $('#drop-empty').hidden = !!file;
    $('#filechip').hidden = !file;
    drop.classList.toggle('has-file', !!file);
    drop.setAttribute('role', file ? 'group' : 'button');
    drop.tabIndex = file ? -1 : 0;
    if (file) {
      $('#file-type').textContent = kindOf(file);
      $('#file-name').textContent = file.name;
      $('#file-name').title = file.name;
      $('#file-size').textContent = fmtSize(file.size);
    } else {
      fileInput.value = '';
    }
    updateSubmit();
  }
  function updateSubmit() {
    const ready = !!file && pdConfirm.checked;
    submitBtn.disabled = !ready;
    $('#submit-why').textContent = ready ? '' : !file
      ? 'Выберите файл плана.'
      : 'Подтвердите, что персональные данные удалены.';
  }

  drop.addEventListener('click', e => {
    if (file || e.target.closest('#file-remove')) return;
    fileInput.click();
  });
  drop.addEventListener('keydown', e => {
    if (!file && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener('change', () => setFile(fileInput.files[0]));
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setFile(f);
  });
  // A file dropped outside the zone should not navigate away from the app.
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
  $('#file-remove').addEventListener('click', e => { e.stopPropagation(); setFile(null); drop.focus(); });
  pdConfirm.addEventListener('change', updateSubmit);

  $('#upload-form').addEventListener('submit', e => {
    e.preventDefault();
    if (submitBtn.disabled) return;
    startRun();
  });

  /* ---------------- run (SSE over fetch) ---------------- */
  let run = null; // { controller, timer, started }
  let lastRequest = null;

  function abortRun() {
    if (!run) return;
    run.cancelled = true;
    try { run.controller.abort(); } catch { /* ignore */ }
    clearInterval(run.timer);
    run = null;
  }

  function resetProgress(name) {
    $('#progress-file').textContent = name || 'Файл';
    $('#progress-msg').textContent = 'Отправляю файл…';
    $('#chars').textContent = 'ожидаю ответ модели';
    $('#elapsed').textContent = '0:00';
    $('#meter').style.width = '2%';
    setStage('upload');
  }
  function setStage(stage) {
    const idx = STAGES.indexOf(stage);
    if (idx < 0) return;
    document.querySelectorAll('#stages .stage').forEach((li, i) => {
      li.classList.toggle('is-done', i < idx);
      li.classList.toggle('is-active', i === idx);
      if (i === idx) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    // Meter: stages before the model fill the first 10 %, the model fills up to 95 % by output length.
    const meter = $('#meter');
    const base = [3, 7, 10, 96][idx];
    if (parseFloat(meter.style.width) < base) meter.style.width = base + '%';
  }
  function onProgress(chars) {
    if (!Number.isFinite(chars)) return;
    setStage('model');
    $('#chars').textContent = chars > 0 ? `модель написала ${fmtNum(chars)} знаков` : 'модель читает и обдумывает план';
    const pct = Math.min(95, 10 + (chars / EXPECTED_CHARS) * 85);
    $('#meter').style.width = pct.toFixed(1) + '%';
  }

  function handleEvent(type, data) {
    let payload = null;
    try { payload = data ? JSON.parse(data) : null; } catch { payload = null; }
    if (type === 'status' && payload) {
      setStage(payload.stage);
      if (payload.message) $('#progress-msg').textContent = str(payload.message);
    } else if (type === 'progress' && payload) {
      onProgress(Number(payload.chars));
    } else if (type === 'report') {
      if (!payload || typeof payload !== 'object') throw new RunError('Отчёт пришёл в неожиданном виде. Попробуйте ещё раз.');
      return { done: true, report: payload };
    } else if (type === 'error') {
      throw new RunError(payload && payload.message ? str(payload.message) : 'Проверка прервалась на стороне сервера.');
    }
    return null;
  }

  class RunError extends Error {}

  /* Parse a text/event-stream body. Calls onEvent(type, data); stops when it returns { done }. */
  async function readSSE(body, onEvent) {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    const flush = block => {
      let type = 'message'; const data = [];
      for (const line of block.split(/\r\n|\r|\n/)) {
        if (!line || line.startsWith(':')) continue;
        const i = line.indexOf(':');
        const field = i < 0 ? line : line.slice(0, i);
        let value = i < 0 ? '' : line.slice(i + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') type = value;
        else if (field === 'data') data.push(value);
      }
      if (!data.length && type === 'message') return null;
      return onEvent(type, data.join('\n'));
    };
    for (;;) {
      const { value, done } = await reader.read();
      buf += decoder.decode(value || new Uint8Array(), { stream: !done });
      let m;
      while ((m = /\r\n\r\n|\n\n|\r\r/.exec(buf))) {
        const block = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        const r = flush(block);
        if (r && r.done) { try { reader.cancel(); } catch { /* ignore */ } return r; }
      }
      if (done) {
        if (buf.trim()) { const r = flush(buf); if (r && r.done) return r; }
        return null;
      }
    }
  }

  async function startRun() {
    abortRun();
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('context', $('#context').value);
    if ($('#year').value) fd.append('year', $('#year').value);
    const notes = $('#notes').value.trim();
    if (notes) fd.append('notes', notes);
    lastRequest = { fd, name: file.name, context: $('#context').value };
    return execute(lastRequest);
  }

  async function execute(req) {
    const controller = new AbortController();
    const me = { controller, started: Date.now(), cancelled: false };
    run = me;
    resetProgress(req.name);
    show('progress');
    me.timer = setInterval(() => {
      $('#elapsed').textContent = fmtTime(Math.floor((Date.now() - me.started) / 1000));
    }, 1000);

    try {
      const result = MOCK ? await mockStream(me) : await realStream(req.fd, controller.signal);
      if (me.cancelled) return;
      clearInterval(me.timer); run = null;
      if (!result || !result.report) throw new RunError('Соединение прервалось до получения отчёта. Обычно помогает повторить попытку.');
      setStage('parse');
      if (!MOCK) storeReport(result.report);
      openReport(result.report, true);
    } catch (err) {
      if (me.cancelled) return;
      clearInterval(me.timer); run = null;
      if (err && err.auth) { showLoginError('Сессия истекла. Войдите снова.'); show('login'); return; }
      showError(err);
    }
  }

  async function realStream(fd, signal) {
    let res;
    try {
      res = await fetch('/api/analyze', { method: 'POST', body: fd, credentials: 'same-origin', signal });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw new RunError('Нет связи с сервером. Проверьте подключение и повторите.');
    }
    if (res.status === 401) { const e = new Error('auth'); e.auth = true; throw e; }
    if (!res.ok) {
      const fallback = res.status === 413 ? 'Файл слишком большой: допустимо до 20 МБ.'
        : res.status === 429 ? 'Слишком много проверок подряд. Подождите немного и повторите.'
        : `Сервер ответил ошибкой (${res.status}).`;
      throw new RunError(await readError(res, fallback));
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const j = await res.json().catch(() => null);
      if (j && j.error) throw new RunError(String(j.error));
      if (j && typeof j === 'object' && 'is_ipra' in j) return { done: true, report: j };
      throw new RunError('Сервер вернул неожиданный ответ.');
    }
    if (!res.body) throw new RunError('Браузер не поддерживает потоковый ответ. Откройте сервис в свежей версии Chrome, Firefox или Safari.');
    $('#progress-msg').textContent = 'Файл получен, начинаю проверку…';
    return readSSE(res.body, handleEvent);
  }

  function showError(err) {
    const msg = err && err.message ? err.message : 'Неизвестная ошибка.';
    $('#error-msg').textContent = msg;
    show('error');
  }

  $('#cancel').addEventListener('click', () => { abortRun(); show('upload'); });
  $('#retry').addEventListener('click', () => {
    if (lastRequest) execute(lastRequest); else show('upload');
  });
  $('#error-back').addEventListener('click', () => { setFile(null); show('upload'); });
  $('#again').addEventListener('click', () => {
    clearReport();
    setFile(null);
    pdConfirm.checked = false; updateSubmit();
    $('#notes').value = '';
    show('upload');
  });
  $('#print').addEventListener('click', () => window.print());

  /* ---------------- mock ---------------- */
  let sampleCache = null;
  async function loadSample() {
    if (sampleCache) return sampleCache;
    const res = await fetch('sample-report.json');
    if (!res.ok) throw new RunError('Не найден демонстрационный отчёт sample-report.json.');
    sampleCache = await res.json();
    return sampleCache;
  }
  function mockStream(me) {
    const script = [
      [200, 'status', { stage: 'upload', message: 'Загружаю файл…' }],
      [500, 'status', { stage: 'extract', message: 'Читаю документ…' }],
      [700, 'status', { stage: 'model', message: 'Модель анализирует план…' }],
    ];
    for (let c = 1500; c <= 24000; c += 2500) script.push([300, 'progress', { chars: c }]);
    script.push([300, 'status', { stage: 'parse', message: 'Собираю отчёт…' }]);
    return new Promise((resolve, reject) => {
      let i = 0;
      const step = () => {
        if (me.cancelled) return;
        if (i >= script.length) { loadSample().then(r => resolve({ done: true, report: r }), reject); return; }
        const [delay, type, data] = script[i++];
        setTimeout(() => {
          if (me.cancelled) return;
          if (params.get('fail') === '1' && type === 'progress' && data.chars > 9000) {
            reject(new RunError('Модель не ответила вовремя. Повторите попытку через минуту.')); return;
          }
          try { handleEvent(type, JSON.stringify(data)); } catch (e) { reject(e); return; }
          step();
        }, delay);
      };
      step();
    });
  }

  /* ---------------- report ---------------- */
  function barClass(v) { return v >= 80 ? 'hi' : v >= 60 ? 'mid' : 'lo'; }
  function bar(v, small) {
    const n = num(v);
    return el(`span.bar${small ? '.bar--sm' : ''}`, { role: 'img', 'aria-label': `${n} из 100` },
      el(`span.bar__fill.bar__fill--${barClass(n)}`, { style: `width:${n}%` }));
  }
  function sevMarker(sev) {
    const s = SEV[sev] ? sev : 'info';
    return el(`span.sev.sev--${s}`, el(`span.sev-dot.sev-dot--${s}`, { 'aria-hidden': 'true' }), SEV[s].label);
  }

  function metaRow(label, value, wide) {
    if (!str(value)) return null;
    return el(`div.meta__row${wide ? '.meta__row--wide' : ''}`, el('dt', label), el('dd', str(value)));
  }

  function renderReport(r) {
    const root = $('#report');
    root.replaceChildren();
    const meta = r.meta || {};
    const today = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    const contextText = str(meta.context) || CONTEXT_LABELS[lastRequest && lastRequest.context] || '';

    const head = el('header.r-head',
      el('div.r-head__eyebrow',
        el('p.eyebrow', 'Заключение автоматической проверки ИПРА'),
        el('p.eyebrow', { style: 'color:var(--ink-3)' }, today)),
      el('h1.r-title', str(meta.topic) || 'Тема не определена'),
      el('dl.meta',
        metaRow('Аспирант', meta.student),
        metaRow('Научный руководитель', meta.supervisor),
        metaRow('Научная специальность', meta.specialty, true),
        metaRow('Срок обучения', meta.duration),
        metaRow('Повод проверки', contextText),
        (meta.document_quality || meta.document_notes) ? el('div.meta__row.meta__row--wide',
          el('dt', 'Качество документа'),
          el('dd',
            QUALITY[meta.document_quality] ? el(`span.quality.quality--${meta.document_quality}`, QUALITY[meta.document_quality]) : null,
            str(meta.document_notes))) : null));
    root.append(head);

    if (r.is_ipra === false) {
      root.append(el('section.notipra',
        el('div.verdict.verdict--revise',
          el('p.verdict__label', 'Проверка не проведена'),
          el('p.verdict__title', 'Документ не похож на ИПРА'),
          el('p.verdict__summary', str(r.verdict && r.verdict.summary) ||
            'В загруженном файле не найдено индивидуального плана работы аспиранта. Проверьте, тот ли файл выбран, и загрузите план целиком.'))),
        footNote());
      return;
    }

    // verdict
    const v = r.verdict || {};
    const code = ['approve', 'approve_with_remarks', 'revise'].includes(v.code) ? v.code : 'approve_with_remarks';
    const c = r.counts || {};
    root.append(el(`section.verdict.verdict--${code}`, { 'aria-label': 'Решение' },
      el('p.verdict__label', 'Рекомендация'),
      el('p.verdict__title', str(v.title)),
      str(v.main_reason) ? el('p.verdict__reason', str(v.main_reason)) : null,
      el('p.verdict__summary', str(v.summary)),
      el('ul.counts', { 'aria-label': 'Число замечаний' },
        ['critical', 'warning', 'info'].map(s => el('li',
          el(`span.sev-dot.sev-dot--${s}`, { 'aria-hidden': 'true' }),
          el('b', String(Number(c[s]) || 0)), ' ', SEV[s].plural)))));

    // scores
    const sc = r.scores || {};
    const comps = arr(sc.components);
    root.append(el('section.r-section',
      el('h2.r-h', 'Оценки'),
      el('div.scores', [['formal', 'Формальная'], ['chronology', 'Хронология'], ['science', 'Научная']].map(([k, label]) =>
        el('div.score',
          el('div.score__top', el('span.score__name', label), el('span.score__val', String(num(sc[k])), el('small', ' / 100'))),
          bar(sc[k])))),
      comps.length ? el('table.table', { 'aria-label': 'Оценки по компонентам' },
        el('thead', el('tr', el('th', 'Компонент'), el('th', 'Оценка'), el('th', 'Комментарий'))),
        el('tbody', comps.map(cp => el('tr',
          el('td.table__name', str(cp.name)),
          el('td.table__score', el('span.num', String(num(cp.score))), bar(cp.score, true)),
          el('td.table__comment', str(cp.comment)))))) : null));

    // timeline
    const tl = arr(r.timeline);
    if (tl.length) {
      root.append(el('section.r-section',
        el('h2.r-h', 'План по годам'),
        el('div.timeline', tl.map(y => el(`div.year${str(y.issues) ? '.has-issue' : ''}`,
          el('div.year__head',
            el('h3.year__title', `${str(y.year)}-й год`),
            str(y.dissertation_percent) ? el('span.year__pct', `Текст: ${str(y.dissertation_percent)}`) : null,
            str(y.publications) ? el('p.year__pubs', el('span.year__k', 'Публикации'), str(y.publications)) : null),
          el('ul.year__list', arr(y.stages).map(s => el('li', str(s)))),
          str(y.issues) ? el('p.year__issue', str(y.issues)) : null)))));
    }

    // findings by section
    const order = { formal: 0, chronology: 1, science: 2 };
    const sections = arr(r.sections).slice().sort((a, b) => (order[a.id] ?? 9) - (order[b.id] ?? 9));
    const sevOrder = { critical: 0, warning: 1, info: 2 };
    root.append(el('section.r-section',
      el('h2.r-h', 'Замечания по разделам'),
      sections.map(s => {
        const fs = arr(s.findings).slice().sort((a, b) => (sevOrder[a.severity] ?? 3) - (sevOrder[b.severity] ?? 3));
        return el('div.sec',
          el('div.sec__head', el('h3.sec__title', str(s.title)), el('span.sec__score', `${num(s.score)} / 100`)),
          str(s.summary) ? el('p.sec__summary', str(s.summary)) : null,
          fs.length ? el('ul.findings', fs.map(f => {
            const sev = SEV[f.severity] ? f.severity : 'info';
            return el(`li.finding.finding--${sev}`,
              el('div.finding__top', sevMarker(sev), str(f.code) ? el('span.code', str(f.code)) : null,
                str(f.page) ? el('span.finding__page', str(f.page)) : null),
              el('p.finding__title', str(f.title)),
              str(f.description) ? el('p.finding__desc', str(f.description)) : null,
              str(f.quote) ? el('blockquote.quote', `«${str(f.quote).replace(/^[«"]|[»"]$/g, '')}»`) : null,
              str(f.fix) ? el('p.finding__fix', el('b', 'Как исправить: '), str(f.fix)) : null);
          })) : el('p.sec__empty', 'Замечаний нет.'));
      })));

    // typos
    const typos = arr(r.typos).filter(t => t && str(t.quote));
    if (typos.length) {
      root.append(el('section.r-section',
        el('h2.r-h', `Опечатки и описки (${typos.length})`),
        el('table.typos',
          el('thead', el('tr', el('th', 'Как написано'), el('th', 'Как надо'), el('th.typos__page', 'Стр.'))),
          el('tbody', typos.map(t => el('tr',
            el('td.typos__wrong', str(t.quote)),
            el('td.typos__right', str(t.fix)),
            el('td.typos__page', str(t.page).replace(/^с\.\s*/, ''))))))));
    }

    // strengths / questions / fixes
    const lists = [
      ['Что исправить в первую очередь', 'ol', r.fixes],
      ['Вопросы аспиранту и руководителю', 'ul', r.questions],
      ['Сильные стороны', 'ul', r.strengths],
    ].filter(([, , items]) => arr(items).length);
    if (lists.length) {
      root.append(el('section.r-section',
        el('h2.r-h', 'Итоги'),
        el('div.wrapup', lists.map(([title, tag, items]) => el('div.listbox',
          el('h3', title), el(tag, arr(items).map(i => el('li', str(i)))))))));
    }

    // letter paragraph
    if (str(r.letter_paragraph)) {
      const ok = el('span.letter__ok', { role: 'status' });
      const btn = el('button.btn.btn--ghost.btn--sm', { type: 'button' }, 'Скопировать');
      btn.addEventListener('click', async () => {
        const text = str(r.letter_paragraph);
        let done = false;
        try { await navigator.clipboard.writeText(text); done = true; } catch {
          const ta = el('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text;
          document.body.append(ta); ta.select();
          try { done = document.execCommand('copy'); } catch { done = false; }
          ta.remove();
        }
        ok.textContent = done ? 'Скопировано' : 'Не удалось скопировать — выделите текст вручную';
        setTimeout(() => { ok.textContent = ''; }, 3000);
      });
      root.append(el('section.r-section',
        el('h2.r-h', 'Абзац для письма в научную комиссию'),
        el('div.letter', el('p.letter__text', str(r.letter_paragraph)),
          el('div.letter__actions.no-print', btn, ok))));
    }

    root.append(footNote());
  }

  function footNote() {
    return el('footer.r-foot', el('p', 'Автоматическая проверка носит рекомендательный характер; решение принимает научная комиссия.'));
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    updateSubmit();
    if (MOCK) {
      const screen = params.get('screen');
      if (screen && screen !== 'login') sessionStorage.setItem('ipra_mock_auth', '1');
      setWho('демо');
      if (screen === 'report' || screen === 'notipra') {
        const r = await loadSample();
        renderReport(screen === 'notipra' ? { ...r, is_ipra: false, verdict: { ...r.verdict, summary: '' } } : r);
        show('report'); return;
      }
      if (screen === 'upload') {
        if (params.get('file') === '1') {
          setFile(new File([new Uint8Array(2_400_000)], 'ИПРА_Иванова_М_П_2026.pdf', { type: 'application/pdf' }));
        }
        show('upload'); return;
      }
      if (screen === 'progress') {
        resetProgress('ИПРА_Иванова_М_П_2026.pdf'); setStage('model');
        $('#progress-msg').textContent = 'Модель анализирует план…';
        onProgress(11840); $('#elapsed').textContent = '1:37';
        show('progress'); return;
      }
      if (screen === 'error') {
        lastRequest = null;
        showError(new RunError('Модель не ответила вовремя. Повторите попытку через минуту.')); return;
      }
      if (screen === 'login') { sessionStorage.removeItem('ipra_mock_auth'); show('login'); return; }
    }
    const s = await checkSession();
    if (s && s.authenticated) {
      setWho(s.label);
      const stored = location.hash === '#report' ? loadStoredReport() : null;
      if (stored) openReport(stored, false); else { clearReport(); show('upload'); }
    } else { clearReport(); show('login'); }
  }
  boot();
})();
