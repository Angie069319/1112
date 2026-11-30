/* ============================================================
 * Nebula 任务台 · 应用逻辑
 * 纯前端 / 零依赖 / 数据全部保存在本机浏览器
 * ============================================================ */
(function () {
  'use strict';

  /* ---------------- 常量 ---------------- */
  var K = {
    state: 'nebula.state.v1',
    auth: 'nebula.auth.v1',
    session: 'nebula.session.v1',
    filePrefix: 'nebula.file.v1.'
  };
  var DB_NAME = 'nebula_files';
  var STORE = 'blobs';
  var IDLE_MS = 15 * 60 * 1000;

  var STATUS_LABEL = { todo: '待办', doing: '进行中', done: '已完成' };
  var PRIORITY_LABEL = { high: '高优先', mid: '中优先', low: '低优先' };
  var PRIORITY_SHORT = { high: '高', mid: '中', low: '低' };
  var STATUS_ORDER = ['todo', 'doing', 'done'];

  var CODE_EXT = ['js', 'ts', 'jsx', 'tsx', 'py', 'ipynb', 'java', 'c', 'cpp', 'h', 'hpp', 'go', 'rs', 'rb', 'php', 'html', 'css', 'scss', 'vue', 'sh', 'sql', 'r', 'm', 'jl', 'swift', 'kt', 'yml', 'yaml', 'toml', 'xml'];
  var DATA_EXT = ['csv', 'xlsx', 'xls', 'tsv', 'parquet', 'npy', 'npz', 'h5', 'mat', 'sav', 'json'];
  var DOC_EXT = ['doc', 'docx', 'txt', 'md', 'ppt', 'pptx', 'odt', 'rtf'];
  var IMG_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'];
  var ZIP_EXT = ['zip', 'rar', '7z', 'tar', 'gz'];
  var TEXT_EXT = CODE_EXT.concat(DATA_EXT, DOC_EXT, ['tex', 'bib', 'log', 'ini', 'cfg', 'env']);

  /* ---------------- 小工具 ---------------- */
  function $(sel) { return document.querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function icon(name, cls) { return '<svg class="ic ' + (cls || '') + '"><use href="#i-' + name + '"/></svg>'; }
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fmtDate(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dateStr(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function todayStr() { return dateStr(new Date()); }
  function plusDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return dateStr(d); }
  function extOf(name) {
    var i = String(name).lastIndexOf('.');
    return i < 0 ? '' : String(name).slice(i + 1).toLowerCase();
  }
  function guessCategory(name) {
    var e = extOf(name);
    if (e === 'pdf' || e === 'tex' || e === 'bib') return '论文';
    if (CODE_EXT.indexOf(e) >= 0) return '代码';
    if (DATA_EXT.indexOf(e) >= 0) return '数据';
    if (DOC_EXT.indexOf(e) >= 0) return '文档';
    return '其他';
  }
  function extStyle(name) {
    var e = extOf(name);
    if (e === 'pdf') return ['ext-pdf', 'PDF'];
    if (CODE_EXT.indexOf(e) >= 0) return ['ext-code', (e || 'code').slice(0, 4).toUpperCase()];
    if (DOC_EXT.indexOf(e) >= 0 || e === 'tex' || e === 'bib') return ['ext-doc', (e || 'doc').slice(0, 4).toUpperCase()];
    if (IMG_EXT.indexOf(e) >= 0) return ['ext-img', (e || 'img').slice(0, 4).toUpperCase()];
    if (ZIP_EXT.indexOf(e) >= 0) return ['ext-zip', (e || 'zip').slice(0, 4).toUpperCase()];
    return ['ext-other', (e || 'file').slice(0, 4).toUpperCase()];
  }

  var toastTimer = [];
  function toast(msg, type) {
    var el = document.createElement('div');
    el.className = 'toast ' + (type || 'ok');
    el.innerHTML = icon(type === 'warn' ? 'shield' : 'check') + '<span>' + esc(msg) + '</span>';
    $('#toasts').appendChild(el);
    var t = setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateX(18px)';
      el.style.transition = '.25s';
      setTimeout(function () { el.remove(); }, 260);
    }, 3200);
    toastTimer.push(t);
  }

  /* ---------------- 状态 ---------------- */
  function defaultState() {
    return { version: 1, tasks: [], files: [], createdAt: Date.now() };
  }
  var state = (function () {
    try {
      var raw = localStorage.getItem(K.state);
      if (!raw) return defaultState();
      var d = JSON.parse(raw);
      if (!d || !Array.isArray(d.tasks) || !Array.isArray(d.files)) return defaultState();
      return d;
    } catch (e) { return defaultState(); }
  })();
  function saveState() {
    try { localStorage.setItem(K.state, JSON.stringify(state)); }
    catch (e) { toast('本地空间不足，最新改动可能未保存，请导出备份', 'warn'); }
  }
  var ui = { view: 'board', priority: 'all', q: '', fileQ: '', cat: 'all', taskFilter: 'all' };
  var unlocked = false;
  var forcedLock = false;
  var idleTimer = null;
  var pendingConfirm = null;
  var pendingLinkTaskId = '';
  var activeURLs = [];
  var storeMode = '检测中…';

  /* ---------------- 口令 ---------------- */
  function getAuth() {
    try { return JSON.parse(localStorage.getItem(K.auth) || 'null'); }
    catch (e) { return null; }
  }
  function fnv(str) {
    var h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8) + ('00000000' + h2.toString(16)).slice(-8);
  }
  function digest(pwd, salt, algo) {
    var input = 'nebula::' + salt + '::' + pwd;
    if (algo === 'sha256' && window.crypto && window.crypto.subtle) {
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
        .then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) {
            return ('0' + b.toString(16)).slice(-2);
          }).join('');
        })
        .catch(function () { return fnv(input); });
    }
    return Promise.resolve(fnv(input));
  }
  function hasPassword() {
    var a = getAuth();
    return !!(a && a.mode === 'password' && a.hash);
  }
  function canEnter() {
    /* 私密空间一律要求口令；旧的免口令配置会被引导重新设置 */
    if (!hasPassword() || forcedLock) return false;
    try { return sessionStorage.getItem(K.session) === '1'; } catch (e) { return false; }
  }
  function renderLock() {
    var pw = hasPassword();
    $('#paneSetup').classList.toggle('hidden', pw);
    $('#paneUnlock').classList.toggle('hidden', !pw);
    $('#unlockPwd').value = '';
    $('#unlockErr').textContent = '';
  }
  function enterApp() {
    unlocked = true;
    forcedLock = false;
    try { sessionStorage.setItem(K.session, '1'); } catch (e) { }
    $('#lock').classList.add('hidden');
    $('#app').classList.remove('hidden');
    renderAll();
    resetIdle();
  }
  function lockNow(silent) {
    unlocked = false;
    forcedLock = true;
    try { sessionStorage.removeItem(K.session); } catch (e) { }
    closeModal();
    $('#app').classList.add('hidden');
    $('#lock').classList.remove('hidden');
    renderLock();
    if (!silent) toast('已锁定');
  }
  function resetIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!unlocked) return;
    var a = getAuth();
    if (!a || a.mode !== 'password') return;
    idleTimer = setTimeout(function () {
      if (unlocked) { lockNow(true); toast('闲置 15 分钟，已自动锁定', 'warn'); }
    }, IDLE_MS);
  }

  /* ---------------- 文件存储 ----------------
     优先 IndexedDB；不可用时依次降级到 Cache API、localStorage(dataURL)。
     file:// 直接双击打开时部分浏览器会挂起 IndexedDB，故加入超时保护。      */
  var CACHE_NAME = 'nebula_files_v1';
  var DB_TIMEOUT = 3000;
  var LS_FILE_LIMIT = 3 * 1024 * 1024;
  var dbPromise = null;
  var idbDisabled = false;
  function cacheKey(id) { return 'https://nebula.local/file/' + id; }
  function openDB() {
    if (idbDisabled) return Promise.reject(new Error('idb-off'));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no-indexeddb')); return; }
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true; idbDisabled = true; reject(new Error('idb-timeout'));
      }, DB_TIMEOUT);
      var finish = function (fn) {
        return function () { if (settled) return; settled = true; clearTimeout(timer); fn(); };
      };
      var req;
      try { req = indexedDB.open(DB_NAME, 1); }
      catch (e) { clearTimeout(timer); settled = true; reject(e); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = finish(function () { resolve(req.result); });
      req.onerror = finish(function () { reject(req.error || new Error('open-failed')); });
      req.onblocked = finish(function () { idbDisabled = true; reject(new Error('blocked')); });
    }).catch(function (e) { dbPromise = null; idbDisabled = true; throw e; });
    return dbPromise;
  }
  function cachePut(id, blob) {
    if (!window.caches || !window.Response) return Promise.reject(new Error('no-cache'));
    return caches.open(CACHE_NAME).then(function (c) {
      return c.put(cacheKey(id), new Response(blob));
    });
  }
  function cacheGet(id) {
    if (!window.caches) return Promise.resolve(null);
    return caches.open(CACHE_NAME).then(function (c) { return c.match(cacheKey(id)); })
      .then(function (r) { return r ? r.blob() : null; })
      .catch(function () { return null; });
  }
  function cacheDelete(id) {
    if (!window.caches) return Promise.resolve();
    return caches.open(CACHE_NAME).then(function (c) { return c.delete(cacheKey(id)); })
      .catch(function () { });
  }
  function cacheClear() {
    if (!window.caches) return Promise.resolve();
    return caches.delete(CACHE_NAME).catch(function () { });
  }
  function idbPut(id, blob) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(blob, id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error('abort')); };
      });
    });
  }
  function idbGet(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var r = tx.objectStore(STORE).get(id);
        r.onsuccess = function () { resolve(r.result); };
        r.onerror = function () { reject(r.error); };
      });
    });
  }
  function idbDelete(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    }).catch(function () { });
  }
  function idbClear() {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    }).catch(function () { });
  }
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function dataURLToBlob(url) {
    var parts = String(url).split(',');
    var mime = /:(.*?);/.exec(parts[0]);
    mime = mime ? mime[1] : 'application/octet-stream';
    var bin = atob(parts[1]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  function putFile(id, file) {
    return idbPut(id, file).then(function () { return 'idb'; }).catch(function () {
      return cachePut(id, file).then(function () { return 'cache'; }).catch(function () {
        if (file.size > LS_FILE_LIMIT) {
          return Promise.reject(new Error('当前浏览器存储受限，且文件超过 3 MB 兼容上限'));
        }
        return blobToDataURL(file).then(function (d) {
          try { localStorage.setItem(K.filePrefix + id, d); return 'ls'; }
          catch (e) { return Promise.reject(new Error('本地存储空间不足，请先导出备份并清理')); }
        });
      });
    });
  }
  function getFileBlob(meta) {
    var lsFallback = function () {
      var d = localStorage.getItem(K.filePrefix + meta.id);
      if (!d) return Promise.reject(new Error('找不到文件内容，可能已被清理'));
      return Promise.resolve(dataURLToBlob(d));
    };
    var fromCache = function () {
      return cacheGet(meta.id).then(function (b) { return b || lsFallback(); });
    };
    if (meta.store === 'ls') return lsFallback();
    if (meta.store === 'cache') return fromCache();
    return idbGet(meta.id).then(function (b) { return b || fromCache(); }).catch(fromCache);
  }
  function clearFileBlobs() {
    Object.keys(localStorage).filter(function (k) { return k.indexOf(K.filePrefix) === 0; })
      .forEach(function (k) { localStorage.removeItem(k); });
    return Promise.all([idbClear(), cacheClear()]);
  }
  function makeURL(blob) {
    var u = URL.createObjectURL(blob);
    activeURLs.push(u);
    return u;
  }
  function releaseURLs() {
    activeURLs.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { } });
    activeURLs = [];
  }

  /* ---------------- 模态框 ---------------- */
  function openModal(html, wide) {
    $('#modalCard').className = 'modal-card' + (wide ? ' wide' : '');
    $('#modalCard').innerHTML = html;
    $('#modal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    $('#modal').classList.add('hidden');
    $('#modalCard').innerHTML = '';
    releaseURLs();
    pendingConfirm = null;
    document.body.style.overflow = '';
  }
  function confirmModal(opt) {
    pendingConfirm = opt.onOk;
    openModal(
      '<div class="modal-head"><span class="stat-ic">' + icon(opt.danger ? 'trash' : 'shield') + '</span>' +
      '<div><h3>' + esc(opt.title) + '</h3><p>请确认后继续</p></div>' +
      '<button class="modal-close" data-action="close-modal">' + icon('close') + '</button></div>' +
      '<div class="confirm-text">' + opt.desc + '</div>' +
      (opt.warn ? '<div class="confirm-warn">' + opt.warn + '</div>' : '') +
      '<div class="modal-foot"><button class="btn ghost" data-action="close-modal">取消</button>' +
      '<button class="btn ' + (opt.danger ? 'danger-btn' : 'primary') + '" style="width:auto" data-action="confirm-ok">' + esc(opt.okText || '确认') + '</button></div>'
    );
  }

  /* ---------------- 渲染 ---------------- */
  function setToday() {
    try {
      $('#todayLabel').textContent = new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'
      }).format(new Date());
    } catch (e) { $('#todayLabel').textContent = todayStr(); }
  }
  var PAGE = {
    board: ['任务看板', '把想法排进三个板块，一步步推进'],
    library: ['任务资料库', '论文、代码、数据集，都放在本机'],
    settings: ['数据与备份', '私密设置与离线备份']
  };
  function switchView(v) {
    ui.view = v;
    ['board', 'library', 'settings'].forEach(function (name) {
      $('#view-' + name).classList.toggle('hidden', name !== v);
    });
    document.querySelectorAll('.nav-item').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === v);
    });
    $('#crumb').textContent = PAGE[v][0];
    $('#pageTitle').textContent = PAGE[v][0];
    if (v === 'settings') renderSettings();
  }
  function renderAll() {
    var counts = { todo: 0, doing: 0, done: 0 };
    state.tasks.forEach(function (t) { if (counts[t.status] !== undefined) counts[t.status]++; });
    var total = state.tasks.length;
    var pct = total ? Math.round(counts.done / total * 100) : 0;
    $('#progressRing').style.setProperty('--p', pct);
    $('#progressPct').textContent = pct + '%';
    $('#miniTodo').textContent = counts.todo;
    $('#miniDoing').textContent = counts.doing;
    $('#miniDone').textContent = counts.done;
    $('#navTaskCount').textContent = total;
    $('#navFileCount').textContent = state.files.length;
    renderBoard();
    renderLibrary();
    renderSettings();
    switchView(ui.view);
  }
  function filteredTasks() {
    var q = ui.q.toLowerCase();
    return state.tasks.filter(function (t) {
      if (ui.priority !== 'all' && t.priority !== ui.priority) return false;
      if (!q) return true;
      var hay = [t.title, t.desc, (t.tags || []).join(' '), STATUS_LABEL[t.status]].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function cardHTML(t) {
    var files = state.files.filter(function (f) { return f.taskId === t.id; }).length;
    var overdue = t.due && t.status !== 'done' && t.due < todayStr();
    var tags = (t.tags || []).slice(0, 3).map(function (x) { return '<span class="tag">' + esc(x) + '</span>'; }).join('');
    var next = STATUS_ORDER[(STATUS_ORDER.indexOf(t.status) + 1) % 3];
    return '<article class="card pri-' + esc(t.priority) + (t.status === 'done' ? ' done' : '') + '" draggable="true" data-id="' + esc(t.id) + '">' +
      '<div class="card-top"><div class="card-title">' + esc(t.title) + '</div>' +
      '<button class="card-menu" data-action="edit-task" data-id="' + esc(t.id) + '" title="编辑任务">' + icon('more') + '</button></div>' +
      (t.desc ? '<div class="card-desc">' + esc(t.desc) + '</div>' : '') +
      ((tags || t.priority) ? '<div class="card-tags"><span class="pri-pill">' + esc(PRIORITY_SHORT[t.priority] || '中') + '</span>' + tags + '</div>' : '') +
      '<div class="card-foot">' +
      (t.due ? '<span class="f-item ' + (overdue ? 'overdue' : '') + '">' + icon('clock') + (overdue ? '逾期 ' : '') + esc(t.due.slice(5)) + '</span>' : '') +
      (files ? '<span class="f-item">' + icon('link') + files + ' 份资料</span>' : '') +
      '<span class="grow"></span>' +
      '<button class="move-btn" data-action="advance" data-id="' + esc(t.id) + '" title="移到' + STATUS_LABEL[next] + '">' + icon('arrow') + '</button>' +
      '</div></article>';
  }
  function renderBoard() {
    var list = filteredTasks();
    STATUS_ORDER.forEach(function (s) {
      var items = list.filter(function (t) { return t.status === s; });
      $('#count-' + s).textContent = items.length;
      var box = $('#list-' + s);
      if (!items.length) {
        box.innerHTML = '<div class="empty-col">' + icon(state.tasks.length ? 'search' : 'spark') +
          (state.tasks.length ? '没有匹配的任务' : '还没有任务，点下方按钮添加') + '</div>';
      } else {
        box.innerHTML = items.map(cardHTML).join('');
      }
    });
  }
  function taskOptions(sel, includeAll) {
    var html = includeAll ? '<option value="all">不关联任务</option>' : '<option value="all">全部任务</option>';
    state.tasks.forEach(function (t) {
      html += '<option value="' + esc(t.id) + '"' + (sel === t.id ? ' selected' : '') + '>' + esc(t.title) + '</option>';
    });
    return html;
  }
  function filteredFiles() {
    var q = ui.fileQ.toLowerCase();
    return state.files.filter(function (f) {
      if (ui.cat !== 'all' && f.category !== ui.cat) return false;
      if (ui.taskFilter !== 'all' && f.taskId !== ui.taskFilter) return false;
      if (!q) return true;
      return (f.name + ' ' + (f.note || '') + ' ' + (f.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }
  function taskTitle(id) {
    var t = state.tasks.filter(function (x) { return x.id === id; })[0];
    return t ? t.title : '';
  }
  function renderLibrary() {
    var totalSize = state.files.reduce(function (a, f) { return a + (Number(f.size) || 0); }, 0);
    $('#statFiles').textContent = state.files.length;
    $('#statSize').textContent = fmtSize(totalSize);
    $('#statLinked').textContent = state.files.filter(function (f) { return !!f.taskId; }).length;
    var sel = $('#taskFilter');
    sel.innerHTML = taskOptions(ui.taskFilter, false);

    var rows = filteredFiles().sort(function (a, b) { return b.createdAt - a.createdAt; });
    var head = '<div class="file-row head"><div></div><div>文件名称</div><div class="hide-sm">分类</div>' +
      '<div class="hide-xs">大小 / 时间</div><div class="hide-sm">关联任务</div><div style="text-align:right">操作</div></div>';
    if (!rows.length) {
      $('#fileTable').innerHTML = '<div class="empty-lib">' + icon('library') +
        '<strong>' + (state.files.length ? '没有匹配的资料' : '资料库还是空的') + '</strong>' +
        (state.files.length ? '换个关键词或重置筛选试试' : '上传一篇论文或一份代码，之后就能关联到看板任务') + '</div>';
      return;
    }
    $('#fileTable').innerHTML = head + rows.map(function (f) {
      var st = extStyle(f.name);
      var linked = f.taskId ? '<span class="link-pill">' + esc(taskTitle(f.taskId) || '已删除的任务') + '</span>' : '<span style="color:var(--text-3)">—</span>';
      return '<div class="file-row" data-id="' + esc(f.id) + '">' +
        '<div><span class="file-ext ' + st[0] + '">' + esc(st[1]) + '</span></div>' +
        '<div><div class="file-name">' + esc(f.name) + '</div>' + (f.note ? '<div class="file-note">' + esc(f.note) + '</div>' : '<div class="file-note">' + esc(guessCategory(f.name)) + ' · ' + esc(f.type || '未知类型') + '</div>') + '</div>' +
        '<div class="hide-sm"><span class="cat-pill">' + esc(f.category || '其他') + '</span></div>' +
        '<div class="file-meta hide-xs">' + fmtSize(f.size) + '<br>' + fmtDate(f.createdAt) + '</div>' +
        '<div class="hide-sm">' + linked + '</div>' +
        '<div class="file-actions">' +
        '<button class="icon-btn" data-action="preview-file" data-id="' + esc(f.id) + '" title="预览 / 编辑">' + icon('eye') + '</button>' +
        '<button class="icon-btn" data-action="download-file" data-id="' + esc(f.id) + '" title="下载">' + icon('download') + '</button>' +
        '<button class="icon-btn del" data-action="delete-file" data-id="' + esc(f.id) + '" title="删除">' + icon('trash') + '</button>' +
        '</div></div>';
    }).join('');
  }
  function renderSettings() {
    var size = state.files.reduce(function (x, f) { return x + (Number(f.size) || 0); }, 0);
    $('#storageInfo').innerHTML =
      item('任务数量', state.tasks.length + ' 条') +
      item('资料文件', state.files.length + ' 个') +
      item('文件占用', fmtSize(size)) +
      item('文件存储', storeMode) +
      item('访问保护', hasPassword() ? '口令已开启' : '待设置口令') +
      item('数据位置', '仅本机浏览器');
    function item(k, v) { return '<div class="storage-item"><small>' + k + '</small><strong>' + esc(v) + '</strong></div>'; }
  }
  function setStoreMode(mode, hint) {
    storeMode = mode;
    var el = $('#storeHint');
    if (el) el.textContent = hint;
    renderSettings();
  }
  function detectStore() {
    var compat = function () {
      setStoreMode('兼容模式', '当前浏览器仅支持小文件存储，单个文件需 ≤ 3 MB；建议用 Chrome / Edge 直接打开');
    };
    openDB().then(function () {
      setStoreMode('IndexedDB（本机）', '文件只保存在本机浏览器，不会上传到任何服务器 · 可存放较大的论文与代码文件');
    }).catch(function () {
      if (!window.caches || !window.Response) { compat(); return; }
      return caches.open(CACHE_NAME).then(function () {
        setStoreMode('Cache（本机）', '文件只保存在本机浏览器 · 当前为兼容存储，建议单个文件 ≤ 20 MB');
      }).catch(compat);
    }).catch(compat);
  }

  /* ---------------- 任务操作 ---------------- */
  function openTaskModal(id, presetStatus) {
    var t = id ? state.tasks.filter(function (x) { return x.id === id; })[0] : null;
    var status = t ? t.status : (presetStatus || 'todo');
    var attached = id ? state.files.filter(function (f) { return f.taskId === id; }) : [];
    var opts = function (obj, cur) {
      return Object.keys(obj).map(function (k) {
        return '<option value="' + k + '"' + (cur === k ? ' selected' : '') + '>' + obj[k] + '</option>';
      }).join('');
    };
    openModal(
      '<div class="modal-head"><span class="stat-ic">' + icon(t ? 'edit' : 'plus') + '</span>' +
      '<div><h3>' + (t ? '编辑任务' : '新建任务') + '</h3><p>' + (t ? '更新内容后保存' : PAGE.board[1]) + '</p></div>' +
      '<button class="modal-close" data-action="close-modal">' + icon('close') + '</button></div>' +
      '<form id="taskForm" data-id="' + esc(t ? t.id : '') + '">' +
      '<label class="field"><span>任务标题 *</span><input name="title" required maxlength="120" placeholder="例如：完成论文第三章初稿" value="' + esc(t ? t.title : '') + '"></label>' +
      '<label class="field"><span>描述 / 备注</span><textarea name="desc" placeholder="写点细节、思路或待确认的问题…">' + esc(t ? t.desc : '') + '</textarea></label>' +
      '<div class="form-grid">' +
      '<label class="field"><span>所在板块</span><select name="status">' + opts(STATUS_LABEL, status) + '</select></label>' +
      '<label class="field"><span>优先级</span><select name="priority">' + opts(PRIORITY_LABEL, t ? t.priority : 'mid') + '</select></label>' +
      '<label class="field"><span>截止日期</span><input type="date" name="due" value="' + esc(t ? t.due || '' : '') + '"></label>' +
      '<label class="field"><span>标签（逗号分隔）</span><input name="tags" placeholder="论文写作, 实验" value="' + esc(t ? (t.tags || []).join(', ') : '') + '"></label>' +
      '</div>' +
      '<div class="field"><span>关联资料 ' + (attached.length ? '（' + attached.length + '）' : '') + '</span>' +
      (attached.length ? '<div class="attach-list">' + attached.map(function (f) {
        return '<div class="attach-item">' + icon('file') + '<span>' + esc(f.name) + '</span><small style="color:var(--text-3)">' + fmtSize(f.size) + '</small></div>';
      }).join('') + '</div>' : '<div class="form-hint">还没有关联资料，保存任务后可以上传论文 / 代码并挂到这个任务上。</div>') +
      (t ? '<button type="button" class="btn ghost" style="margin-top:10px" data-action="add-attach" data-id="' + esc(t.id) + '">' + icon('upload') + ' 为该任务上传资料</button>' : '<div class="form-hint">先保存任务，即可关联资料。</div>') +
      '</div>' +
      '<div class="modal-foot">' +
      (t ? '<button type="button" class="btn danger-btn" style="width:auto;margin-right:auto" data-action="delete-task" data-id="' + esc(t.id) + '">' + icon('trash') + ' 删除</button>' : '') +
      '<button type="button" class="btn ghost" data-action="close-modal">取消</button>' +
      '<button type="submit" class="btn primary">保存任务</button></div>' +
      '</form>'
    );
    setTimeout(function () { var el = $('#taskForm input[name="title"]'); if (el && !t) el.focus(); }, 60);
  }
  function saveTaskFromForm(form) {
    var fd = new FormData(form);
    var title = String(fd.get('title') || '').trim();
    if (!title) { toast('请填写任务标题', 'warn'); return; }
    var id = form.dataset.id || uid();
    var old = state.tasks.filter(function (x) { return x.id === id; })[0];
    var status = String(fd.get('status') || 'todo');
    var task = {
      id: id,
      title: title,
      desc: String(fd.get('desc') || '').trim(),
      status: STATUS_LABEL[status] ? status : 'todo',
      priority: PRIORITY_LABEL[fd.get('priority')] ? String(fd.get('priority')) : 'mid',
      due: String(fd.get('due') || ''),
      tags: String(fd.get('tags') || '').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 8),
      createdAt: old ? old.createdAt : Date.now(),
      completedAt: status === 'done' ? (old && old.status === 'done' ? old.completedAt : Date.now()) : null
    };
    if (old) state.tasks[state.tasks.indexOf(old)] = task; else state.tasks.unshift(task);
    saveState(); closeModal(); renderAll();
    toast(old ? '任务已更新' : '已添加到「' + STATUS_LABEL[task.status] + '」');
  }
  function moveTask(id, status) {
    var t = state.tasks.filter(function (x) { return x.id === id; })[0];
    if (!t || t.status === status) return;
    t.status = status;
    t.completedAt = status === 'done' ? Date.now() : null;
    saveState(); renderAll();
    toast('已移到「' + STATUS_LABEL[status] + '」');
  }
  function deleteTask(id) {
    var t = state.tasks.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    confirmModal({
      title: '删除任务', danger: true, okText: '删除任务',
      desc: '确定删除「<b>' + esc(t.title) + '</b>」吗？',
      warn: '关联的资料文件不会被删除，但会解除与该任务的关联。',
      onOk: function () {
        state.tasks = state.tasks.filter(function (x) { return x.id !== id; });
        state.files.forEach(function (f) { if (f.taskId === id) f.taskId = ''; });
        if (ui.taskFilter === id) ui.taskFilter = 'all';
        saveState(); closeModal(); renderAll(); toast('任务已删除');
      }
    });
  }

  /* ---------------- 文件操作 ---------------- */
  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var ok = 0, fail = [];
    toast('正在保存 ' + files.length + ' 个文件…');
    Promise.all(files.map(function (file) {
      var id = uid();
      return putFile(id, file).then(function (store) {
        state.files.unshift({
          id: id, name: file.name, size: file.size, type: file.type || '',
          category: guessCategory(file.name), note: '',
          taskId: pendingLinkTaskId || '', createdAt: Date.now(), store: store
        });
        ok++;
      }).catch(function (e) { fail.push(file.name + '（' + e.message + '）'); });
    })).then(function () {
      pendingLinkTaskId = '';
      saveState(); renderAll();
      if (ok) toast('已保存 ' + ok + ' 份资料到资料库');
      if (fail.length) toast('未保存：' + fail.slice(0, 2).join('；'), 'warn');
      if (ok && ui.view !== 'library') { /* 保持当前视图，资料数量会即时更新 */ }
    });
  }
  function findFile(id) { return state.files.filter(function (f) { return f.id === id; })[0]; }
  function downloadFile(id) {
    var f = findFile(id);
    if (!f) return;
    getFileBlob(f).then(function (blob) {
      var u = makeURL(blob);
      var a = document.createElement('a');
      a.href = u; a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(releaseURLs, 30000);
    }).catch(function (e) { toast(e.message, 'warn'); });
  }
  function openFileModal(id) {
    var f = findFile(id);
    if (!f) return;
    openModal(
      '<div class="modal-head"><span class="stat-ic">' + icon('file') + '</span>' +
      '<div><h3>资料详情</h3><p>' + esc(f.name) + ' · ' + fmtSize(f.size) + '</p></div>' +
      '<button class="modal-close" data-action="close-modal">' + icon('close') + '</button></div>' +
      '<form id="fileForm" data-id="' + esc(f.id) + '">' +
      '<label class="field"><span>文件名</span><input name="name" required value="' + esc(f.name) + '"></label>' +
      '<label class="field"><span>备注 / 说明</span><textarea name="note" placeholder="例如：第三章参考文献、baseline 实验脚本…">' + esc(f.note || '') + '</textarea></label>' +
      '<div class="form-grid">' +
      '<label class="field"><span>分类</span><select name="category">' +
      ['论文', '代码', '数据', '文档', '其他'].map(function (c) { return '<option' + (f.category === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>关联任务</span><select name="taskId">' + taskOptions(f.taskId, true) + '</select></label>' +
      '</div></form>' +
      '<div class="modal-foot">' +
      '<button type="button" class="btn ghost" style="margin-right:auto" data-action="download-file" data-id="' + esc(f.id) + '">' + icon('download') + ' 下载</button>' +
      '<button type="button" class="btn ghost" data-action="close-modal">取消</button>' +
      '<button type="button" class="btn primary" data-action="save-file" data-id="' + esc(f.id) + '">保存</button></div>'
    );
  }
  function saveFileFromModal() {
    var form = $('#fileForm');
    if (!form) return;
    var f = findFile(form.dataset.id);
    if (!f) return;
    var fd = new FormData(form);
    var name = String(fd.get('name') || '').trim();
    if (!name) { toast('文件名不能为空', 'warn'); return; }
    f.name = name;
    f.note = String(fd.get('note') || '').trim();
    f.category = String(fd.get('category') || '其他');
    f.taskId = String(fd.get('taskId') || '') === 'all' ? '' : String(fd.get('taskId') || '');
    saveState(); closeModal(); renderAll(); toast('资料信息已更新');
  }
  function previewFile(id) {
    var f = findFile(id);
    if (!f) return;
    var e = extOf(f.name);
    getFileBlob(f).then(function (blob) {
      var body, wide = false;
      if (IMG_EXT.indexOf(e) >= 0) {
        body = '<img class="preview-img" src="' + makeURL(blob) + '" alt="' + esc(f.name) + '">';
      } else if (e === 'pdf') {
        wide = true;
        body = '<iframe class="preview-frame" src="' + makeURL(blob) + '" title="PDF 预览"></iframe>';
      } else if (TEXT_EXT.indexOf(e) >= 0 && f.size <= 300 * 1024) {
        wide = true;
        return blob.text().then(function (txt) {
          showPreviewModal(f, '<pre class="preview-box">' + esc(txt.slice(0, 120000)) + '</pre>', true);
        });
      } else {
        body = '<div class="confirm-text">此类型暂不支持在线预览，可直接下载后打开。<br><br>文件：' + esc(f.name) + ' · ' + fmtSize(f.size) + '</div>';
      }
      showPreviewModal(f, body, wide);
    }).catch(function (err) { toast(err.message, 'warn'); });
  }
  function showPreviewModal(f, body, wide) {
    openModal(
      '<div class="modal-head"><span class="stat-ic">' + icon('eye') + '</span>' +
      '<div><h3>' + esc(f.name) + '</h3><p>' + esc(f.category) + ' · ' + fmtSize(f.size) + ' · ' + fmtDate(f.createdAt) + '</p></div>' +
      '<button class="modal-close" data-action="close-modal">' + icon('close') + '</button></div>' +
      (f.note ? '<div class="panel-note" style="margin:0 0 14px">' + esc(f.note) + '</div>' : '') +
      body +
      '<div class="modal-foot">' +
      '<button type="button" class="btn ghost" style="margin-right:auto" data-action="download-file" data-id="' + esc(f.id) + '">' + icon('download') + ' 下载</button>' +
      '<button type="button" class="btn ghost" data-action="edit-file" data-id="' + esc(f.id) + '">' + icon('edit') + ' 编辑信息</button>' +
      '<button type="button" class="btn primary" data-action="close-modal">关闭</button></div>', wide
    );
  }
  function deleteFile(id) {
    var f = findFile(id);
    if (!f) return;
    confirmModal({
      title: '删除资料', danger: true, okText: '永久删除',
      desc: '确定从资料库中删除「<b>' + esc(f.name) + '</b>」吗？',
      warn: '文件会从本机浏览器中一并移除，操作不可撤销。建议先导出备份。',
      onOk: function () {
        Promise.all([idbDelete(id), cacheDelete(id)]).then(function () {
          localStorage.removeItem(K.filePrefix + id);
          state.files = state.files.filter(function (x) { return x.id !== id; });
          saveState(); closeModal(); renderAll(); toast('资料已删除');
        });
      }
    });
  }

  /* ---------------- 备份 / 数据管理 ---------------- */
  function downloadBlob(blob, name) {
    var u = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = u; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 30000);
  }
  function exportBackup() {
    toast('正在打包备份，请稍候…');
    var payload = { app: 'nebula-taskboard', version: 1, exportedAt: new Date().toISOString(), tasks: state.tasks, files: [] };
    Promise.all(state.files.map(function (f) {
      return getFileBlob(f).then(function (blob) { return blobToDataURL(blob); })
        .then(function (data) {
          var copy = {}; Object.keys(f).forEach(function (k) { copy[k] = f[k]; });
          copy.data = data;
          return copy;
        })
        .catch(function () { return null; });
    })).then(function (arr) {
      payload.files = arr.filter(Boolean);
      downloadBlob(new Blob([JSON.stringify(payload)], { type: 'application/json' }), 'nebula-backup-' + todayStr() + '.json');
      toast('备份已导出（' + payload.files.length + ' 份资料）');
    });
  }
  function importBackupFile(file) {
    file.text().then(function (txt) {
      var d;
      try { d = JSON.parse(txt); } catch (e) { toast('不是有效的备份文件', 'warn'); return; }
      if (!d || d.app !== 'nebula-taskboard' || !Array.isArray(d.tasks) || !Array.isArray(d.files)) {
        toast('备份格式无法识别', 'warn'); return;
      }
      confirmModal({
        title: '导入备份', okText: '覆盖并导入',
        desc: '备份包含 <b>' + d.tasks.length + '</b> 条任务、<b>' + d.files.length + '</b> 份资料（导出于 ' + esc(String(d.exportedAt || '').slice(0, 10)) + '）。',
        warn: '导入会<b>覆盖当前全部任务和资料</b>（访问口令保持不变）。当前数据将不可恢复。',
        onOk: function () {
          toast('正在恢复备份…');
          clearFileBlobs().then(function () {
            return Promise.all(d.files.map(function (f) {
              var meta = {}; Object.keys(f).forEach(function (k) { if (k !== 'data') meta[k] = f[k]; });
              if (!f.data) return meta;
              return putFile(meta.id, dataURLToBlob(f.data)).then(function (store) { meta.store = store; return meta; })
                .catch(function () { return null; });
            }));
          }).then(function (metas) {
            state.tasks = d.tasks;
            state.files = metas.filter(Boolean);
            ui.taskFilter = 'all';
            saveState(); closeModal(); renderAll();
            toast('备份已恢复：' + state.tasks.length + ' 条任务、' + state.files.length + ' 份资料');
          }).catch(function (e) { toast('恢复失败：' + e.message, 'warn'); });
        }
      });
    }).catch(function () { toast('读取备份文件失败', 'warn'); });
  }
  function changePasswordModal() {
    var a = getAuth();
    var needOld = hasPassword();
    openModal(
      '<div class="modal-head"><span class="stat-ic">' + icon('lock') + '</span>' +
      '<div><h3>' + (needOld ? '修改访问口令' : '开启访问口令') + '</h3><p>口令只以哈希形式保存在本机</p></div>' +
      '<button class="modal-close" data-action="close-modal">' + icon('close') + '</button></div>' +
      '<form id="pwdForm">' +
      (needOld ? '<label class="field"><span>当前口令</span><input type="password" name="old" required></label>' : '') +
      '<label class="field"><span>新口令（至少 4 位）</span><input type="password" name="pwd" minlength="4" required></label>' +
      '<label class="field"><span>确认新口令</span><input type="password" name="pwd2" minlength="4" required></label>' +
      '<div class="form-error" id="pwdErr"></div>' +
      '<div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button>' +
      '<button type="submit" class="btn primary">保存口令</button></div></form>'
    );
  }
  function savePassword(form) {
    var fd = new FormData(form);
    var a = getAuth();
    var pwd = String(fd.get('pwd') || ''), pwd2 = String(fd.get('pwd2') || '');
    var err = $('#pwdErr');
    if (pwd.length < 4 || pwd !== pwd2) { err.textContent = '两次输入不一致，或少于 4 位'; return; }
    var apply = function () {
      var salt = uid() + uid();
      var algo = (window.crypto && window.crypto.subtle) ? 'sha256' : 'fnv';
      return digest(pwd, salt, algo).then(function (h) {
        localStorage.setItem(K.auth, JSON.stringify({ mode: 'password', algo: algo, salt: salt, hash: h }));
        closeModal(); renderSettings(); toast('访问口令已更新');
      });
    };
    if (hasPassword()) {
      digest(String(fd.get('old') || ''), a.salt, a.algo).then(function (h) {
        if (h !== a.hash) { err.textContent = '当前口令不正确'; return; }
        return apply();
      }).catch(function () { err.textContent = '验证失败，请重试'; });
    } else { apply(); }
  }
  function wipeAll() {
    confirmModal({
      title: '清空全部数据', danger: true, okText: '确认清空',
      desc: '将删除本机保存的 <b>' + state.tasks.length + '</b> 条任务、<b>' + state.files.length + '</b> 份资料，以及访问口令。',
      warn: '此操作不可撤销，资料文件会被永久删除。请先导出备份！',
      onOk: function () {
        clearFileBlobs().then(function () {
          [K.state, K.auth].forEach(function (k) { localStorage.removeItem(k); });
          try { sessionStorage.removeItem(K.session); } catch (e) { }
          state = defaultState();
          forcedLock = false; unlocked = false;
          closeModal(); renderLock();
          $('#app').classList.add('hidden');
          $('#lock').classList.remove('hidden');
          toast('数据已清空');
        });
      }
    });
  }
  function loadDemo() {
    var demo = [
      { title: '完成论文绪论初稿', desc: '梳理研究背景、问题定义与主要贡献，控制在 1500 字内', status: 'todo', priority: 'high', due: plusDays(7), tags: ['论文写作', '第一章'] },
      { title: '复现 baseline 实验', desc: '跑通对比方法，记录超参数与指标结果', status: 'doing', priority: 'mid', due: plusDays(3), tags: ['实验', '代码'] },
      { title: '整理参考文献 BibTeX', desc: '统一引用格式，补齐缺失的 DOI', status: 'todo', priority: 'low', due: '', tags: ['文献'] },
      { title: '搭建代码仓库与实验记录', desc: '目录结构、随机种子、README 已就绪', status: 'done', priority: 'mid', due: '', tags: ['代码'] }
    ];
    demo.forEach(function (d) {
      d.id = uid(); d.createdAt = Date.now(); d.completedAt = d.status === 'done' ? Date.now() : null;
      state.tasks.unshift(d);
    });
    saveState(); renderAll(); toast('已添加 4 条示例任务');
  }

  /* ---------------- 事件绑定 ---------------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.dataset.action, id = el.dataset.id;

    switch (a) {
      case 'view': switchView(el.dataset.view); break;
      case 'lock-now': {
        if (!hasPassword()) {
          toast('请先设置访问口令', 'warn');
          switchView('settings');
          changePasswordModal();
        } else lockNow();
        break;
      }
      case 'new-task': openTaskModal(null, el.dataset.status); break;
      case 'edit-task': openTaskModal(id); break;
      case 'delete-task': deleteTask(id); break;
      case 'advance': {
        var t = state.tasks.filter(function (x) { return x.id === id; })[0];
        if (t) moveTask(id, STATUS_ORDER[(STATUS_ORDER.indexOf(t.status) + 1) % 3]);
        break;
      }
      case 'filter-priority':
        ui.priority = el.dataset.value;
        document.querySelectorAll('#priorityChips .chip').forEach(function (c) {
          c.classList.toggle('active', c === el);
        });
        renderBoard(); break;
      case 'pick-files': $('#filePicker').click(); break;
      case 'clear-file-filters':
        ui.fileQ = ''; ui.cat = 'all'; ui.taskFilter = 'all';
        $('#fileSearch').value = ''; $('#categoryFilter').value = 'all';
        renderLibrary(); break;
      case 'add-attach':
        pendingLinkTaskId = id;
        closeModal();
        $('#filePicker').click();
        break;
      case 'preview-file': previewFile(id); break;
      case 'edit-file': openFileModal(id); break;
      case 'save-file': saveFileFromModal(); break;
      case 'download-file': downloadFile(id); break;
      case 'delete-file': deleteFile(id); break;
      case 'export-backup': exportBackup(); break;
      case 'import-backup': $('#backupPicker').click(); break;
      case 'change-password': changePasswordModal(); break;
      case 'load-demo': loadDemo(); break;
      case 'wipe': wipeAll(); break;
      case 'close-modal': closeModal(); break;
      case 'confirm-ok': {
        var fn = pendingConfirm;
        if (fn) { pendingConfirm = null; fn(); }
        break;
      }
      case 'forgot':
        confirmModal({
          title: '忘记口令', danger: true, okText: '重置并清空数据',
          desc: '口令只保存在本机且无法找回。要重新进入，只能重置这个私密空间。',
          warn: '<b>重置会删除本机全部任务与资料文件。</b>如果你之前导出过备份，重置后可以再导入恢复。',
          onOk: wipeAllReset
        });
        break;
    }
    resetIdle();
  });

  function wipeAllReset() {
    clearFileBlobs().then(function () {
      [K.state, K.auth].forEach(function (k) { localStorage.removeItem(k); });
      state = defaultState();
      forcedLock = false; unlocked = false;
      closeModal(); renderLock();
      toast('已重置，请重新设置口令');
    });
  }

  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.id === 'taskForm') { e.preventDefault(); saveTaskFromForm(f); }
    else if (f.id === 'pwdForm') { e.preventDefault(); savePassword(f); }
    else if (f.id === 'setupForm') { e.preventDefault(); doSetup(f); }
    else if (f.id === 'unlockForm') { e.preventDefault(); doUnlock(f); }
  });

  function doSetup(form) {
    var p1 = $('#setupPwd').value, p2 = $('#setupPwd2').value;
    var err = $('#setupErr');
    if (p1.length < 4) { err.textContent = '口令至少 4 位'; return; }
    if (p1 !== p2) { err.textContent = '两次输入的口令不一致'; return; }
    err.textContent = '';
    var salt = uid() + uid();
    var algo = (window.crypto && window.crypto.subtle) ? 'sha256' : 'fnv';
    digest(p1, salt, algo).then(function (h) {
      localStorage.setItem(K.auth, JSON.stringify({ mode: 'password', algo: algo, salt: salt, hash: h }));
      $('#setupPwd').value = ''; $('#setupPwd2').value = '';
      enterApp();
      toast('私密空间已就绪');
    });
  }
  function doUnlock(form) {
    var a = getAuth();
    if (!a) { renderLock(); return; }
    digest($('#unlockPwd').value, a.salt, a.algo).then(function (h) {
      if (h !== a.hash) {
        $('#unlockErr').textContent = '口令不正确，请重试';
        $('#unlockPwd').value = '';
        return;
      }
      $('#unlockErr').textContent = '';
      $('#unlockPwd').value = '';
      enterApp();
    });
  }

  document.addEventListener('input', function (e) {
    if (e.target.id === 'taskSearch') { ui.q = e.target.value.trim(); renderBoard(); }
    if (e.target.id === 'fileSearch') { ui.fileQ = e.target.value.trim(); renderLibrary(); }
  });
  document.addEventListener('change', function (e) {
    if (e.target.id === 'categoryFilter') { ui.cat = e.target.value; renderLibrary(); }
    if (e.target.id === 'taskFilter') { ui.taskFilter = e.target.value; renderLibrary(); }
    if (e.target.id === 'filePicker') { handleFiles(e.target.files); e.target.value = ''; }
    if (e.target.id === 'backupPicker') {
      if (e.target.files && e.target.files[0]) importBackupFile(e.target.files[0]);
      e.target.value = '';
    }
  });

  /* 拖放：卡片换列 */
  document.addEventListener('dragstart', function (e) {
    var c = e.target.closest('.card');
    if (!c) return;
    c.classList.add('dragging');
    try {
      e.dataTransfer.setData('text/plain', c.dataset.id);
      e.dataTransfer.effectAllowed = 'move';
    } catch (err) { }
  });
  document.addEventListener('dragend', function () {
    document.querySelectorAll('.card.dragging').forEach(function (c) { c.classList.remove('dragging'); });
    document.querySelectorAll('.col-list.drag-over').forEach(function (l) { l.classList.remove('drag-over'); });
  });
  document.addEventListener('dragover', function (e) {
    var l = e.target.closest('.col-list');
    if (l) { e.preventDefault(); l.classList.add('drag-over'); }
  });
  document.addEventListener('dragleave', function (e) {
    var l = e.target.closest('.col-list');
    if (l && !l.contains(e.relatedTarget)) l.classList.remove('drag-over');
  });
  document.addEventListener('drop', function (e) {
    var l = e.target.closest('.col-list');
    if (!l) return;
    e.preventDefault();
    var id = '';
    try { id = e.dataTransfer.getData('text/plain'); } catch (err) { }
    if (!id) {
      var c = document.querySelector('.card.dragging');
      id = c ? c.dataset.id : '';
    }
    if (id) moveTask(id, l.dataset.status);
    document.querySelectorAll('.col-list.drag-over').forEach(function (x) { x.classList.remove('drag-over'); });
  });

  /* 资料拖放上传 */
  var dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag-over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dz.addEventListener(ev, function (e) {
      e.preventDefault();
      if (ev === 'dragleave' && dz.contains(e.relatedTarget)) return;
      dz.classList.remove('drag-over');
      if (ev === 'drop' && e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });
  });
  document.addEventListener('dragover', function (e) { if (e.target.closest('#dropzone')) e.preventDefault(); });
  document.addEventListener('drop', function (e) { if (e.target.closest('#dropzone')) e.preventDefault(); });

  document.addEventListener('keydown', function (e) {
    var key = String(e.key || '').toLowerCase();
    if (key === 'escape' && !$('#modal').classList.contains('hidden')) closeModal();
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'l') {
      e.preventDefault();
      if (unlocked && hasPassword()) lockNow();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'k') {
      e.preventDefault();
      if (ui.view === 'board') $('#taskSearch').focus(); else $('#fileSearch').focus();
    }
  });

  /* 切到后台立即模糊内容，离开过久则要求重新解锁 */
  var hiddenAt = 0;
  var VEIL_MS = 2 * 60 * 1000;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (unlocked) { hiddenAt = Date.now(); $('#veil').classList.remove('hidden'); }
    } else {
      $('#veil').classList.add('hidden');
      if (unlocked && hiddenAt && Date.now() - hiddenAt > VEIL_MS) {
        lockNow(true);
        toast('离开超过 2 分钟，已重新锁定', 'warn');
      }
      hiddenAt = 0;
    }
  });
  ['click', 'keydown', 'input', 'mousemove', 'scroll'].forEach(function (ev) {
    document.addEventListener(ev, function () { resetIdle(); }, { passive: true });
  });

  /* ---------------- 启动 ---------------- */
  setToday();
  renderLock();
  detectStore();
  if (canEnter()) enterApp();
  else { $('#lock').classList.remove('hidden'); $('#app').classList.add('hidden'); }
})();
