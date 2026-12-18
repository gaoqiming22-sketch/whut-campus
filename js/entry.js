(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = (function () { try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(''); } })();
  const SC = params.get('sharecode') || window.__WHUT_SC || '';
  const CAMPUS = {
    nanhu: { name: '南湖校区', line: '夕阳落在心至楼的屋顶上。', sub: '龙韵湖、博学广场，还有广场尽头的图书馆。' },
    mafangshan: { name: '马房山校区', line: '梧桐遮住老楼的窗。', sub: '飞马广场、腾飞楼、桂竹园，都在这一片。' },
    yujiatou: { name: '余家头校区', line: '江风穿过苏式主楼的中轴。', sub: '航海楼、水运湖，下课去江边走走。' }
  };
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function read(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function cleanName(s) { return String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 12); }
  function cleanCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); }
  function freeUrl(o) {
    const q = new URLSearchParams();
    if (SC) q.set('sharecode', SC);
    q.set('campus', o.campus);
    if (o.name) q.set('name', o.name);
    if (o.room) q.set('room', o.room);
    if (o.autojoin) q.set('autojoin', '1');
    return 'freeroam.html?' + q.toString();
  }
  let campus = params.get('campus');
  if (!CAMPUS[campus]) campus = read('whut-campus-select', 'nanhu');
  if (!CAMPUS[campus]) campus = 'nanhu';
  const urlRoom = cleanCode(params.get('room') || '');
  const urlName = cleanName(params.get('name') || '');
  const nameInput = $('input-name');
  const codeInput = $('input-code');
  const errEl = $('lobby-error');
  const enterBtn = $('btn-enter');
  if (urlName && nameInput) nameInput.value = urlName;
  else if (nameInput) {
    const saved = cleanName(read('whut-campus-name', ''));
    if (saved) nameInput.value = saved;
  }
  if (urlRoom && codeInput) codeInput.value = urlRoom;
  // 邀请链接：带 5 位房间码 + autojoin，直接转进 3D 联机房间，不再二次确认
  if (urlRoom.length === 5 && params.get('autojoin') === '1') {
    location.replace(freeUrl({ campus, name: urlName || cleanName(nameInput ? nameInput.value : ''), room: urlRoom, autojoin: 1 }));
    return;
  }

  function applyCampus(k) {
    campus = k;
    document.querySelectorAll('.campus-card').forEach((b) => {
      const on = b.dataset.campus === k;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const info = CAMPUS[k];
    const tag = $('tagline');
    if (tag) tag.innerHTML = info.line + '<br>' + info.sub;
    const foot = $('lobby-footer');
    if (foot) foot.textContent = '厚德博学 · 追求卓越　|　当前：' + info.name + '　|　场景取自武汉理工大学南湖、马房山、余家头校区';
  }
  function showErr(msg) {
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.hidden = false;
    codeInput.setAttribute('aria-invalid', 'true');
  }
  function clearErr() {
    if (!errEl) return;
    errEl.hidden = true;
    codeInput.removeAttribute('aria-invalid');
  }
  function checkRoom(show) {
    const v = cleanCode(codeInput.value);
    if (v && v.length !== 5) {
      if (show) showErr('房间码是 5 位字母或数字，问同学要一下；不填就进校区公共房。');
      return false;
    }
    clearErr();
    return true;
  }

  applyCampus(campus);
  document.querySelectorAll('.campus-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyCampus(btn.dataset.campus);
      store('whut-campus-select', campus);
    });
  });
  codeInput.addEventListener('input', () => {
    const v = cleanCode(codeInput.value);
    if (v !== codeInput.value) codeInput.value = v;
    if (errEl && !errEl.hidden) checkRoom(true);
  });
  codeInput.addEventListener('blur', () => { checkRoom(true); });
  nameInput.addEventListener('blur', () => {
    const v = cleanName(nameInput.value);
    if (v !== nameInput.value) nameInput.value = v;
  });
  $('start-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (enterBtn && enterBtn.disabled) return;
    const nm = cleanName(nameInput.value) || ('同学' + Math.floor(Math.random() * 900 + 100));
    const rc = cleanCode(codeInput.value);
    if (!checkRoom(true)) {
      codeInput.focus();
      return;
    }
    nameInput.value = nm;
    store('whut-campus-name', nm);
    store('whut-campus-select', campus);
    if (enterBtn) {
      enterBtn.disabled = true;
      enterBtn.classList.add('loading');
      enterBtn.setAttribute('aria-busy', 'true');
    }
    location.href = freeUrl({ campus, name: nm, room: rc, autojoin: 1 });
  });
  // 从游戏返回（bfcache）时恢复按钮，避免看起来卡在加载中
  window.addEventListener('pageshow', () => {
    if (enterBtn) {
      enterBtn.disabled = false;
      enterBtn.classList.remove('loading');
      enterBtn.removeAttribute('aria-busy');
    }
  });
})();
