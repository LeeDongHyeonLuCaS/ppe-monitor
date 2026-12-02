'use strict';
const $ = id => document.getElementById(id);

// ---------------- 설정 ----------------
// 백엔드 주소: 기본은 이 페이지를 연 호스트의 8000 포트.
//   다른 PC의 백엔드를 볼 때는 주소 뒤에 ?api=http://192.168.0.10:8000 을 붙인다.
//   카메라를 바꿀 때는 ?camera=cam02
const params = new URLSearchParams(location.search);
const API_BASE = (params.get('api') || `http://${location.hostname || 'localhost'}:8000`).replace(/\/+$/, '');
const CAMERA_ID = params.get('camera') || 'cam01';
// 탐지 영상 주소: 탐지 스크립트(demo_arduino_db.py --stream-port 8090)가 내보내는 MJPEG.
//   탐지 PC가 다른 기기면 ?stream=http://192.168.0.20:8090
const STREAM_BASE = (params.get('stream') || `http://${location.hostname || 'localhost'}:8090`).replace(/\/+$/, '');
const STREAM_CHECK_MS = 3000;  // 탐지 영상 서버 확인 주기
const POLL_MS = 1000;          // 현재 상태 조회 주기
const STATS_MS = 10000;        // 통계 조회 주기
const STATS_MINUTES = 60;
const REQUEST_TIMEOUT_MS = 3000;

// 백엔드 신호 자리 순서와 같다: helmet, vest, gloves, goggles  ('1' = 위반)
const ITEMS = [
  {key:'helmet', name:'안전모(헬멧)', short:'헬멧', icon:'◒'},
  {key:'vest',   name:'안전조끼',     short:'조끼', icon:'◇'},
  {key:'gloves', name:'장갑',         short:'장갑', icon:'🧤'},
  {key:'goggles',name:'고글',         short:'고글', icon:'🥽'},
  {key:'boots',  name:'안전화',       short:'안전화', icon:'🥾'}
];

let logCount = 0;
let running = false, session = 0, pollTimer = null, statsTimer = null;
let shownId = null, lastLogged = null, historyLoaded = false, backendState = null;   // 화면에 표시한 id / 로그에 남긴 마지막 id
let demoStep = 0, demoId = 0, demoStats = null;

// ---------------- 공통 ----------------
class HttpError extends Error { constructor(status){ super(`HTTP ${status}`); this.status = status; } }

async function getJson(path){
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try{
    const url = /^https?:\/\//.test(path) ? path : API_BASE + path;   // 절대 주소(영상 서버 등)는 그대로
    const res = await fetch(url, {signal: ctrl.signal, cache: 'no-store'});
    if(!res.ok) throw new HttpError(res.status);
    return await res.json();
  }finally{ clearTimeout(t); }
}
const q = obj => '?' + new URLSearchParams(obj).toString();

// "2026-11-09T14:31:05.218000" → "14:31:05"  (서버가 KST로 저장하므로 문자열 그대로 사용)
const nowTime = () => new Date().toTimeString().slice(0, 8);   // "14:31:05"
const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// 오늘 기록은 "14:31:05", 지난 기록은 "11-10 14:31:05"
const timeOf = iso => {
  if(typeof iso !== 'string' || iso.length < 19) return nowTime();
  return iso.slice(0, 10) === today() ? iso.slice(11, 19) : `${iso.slice(5, 10)} ${iso.slice(11, 19)}`;
};
const fmtScore = v => Number.isFinite(Number(v)) ? Number(v).toFixed(2) : '—';

function describe(row){
  const missing = ITEMS.filter(it => row.violations?.[it.key]).map(it => it.short);
  return missing.length ? `${missing.join('·')} 미착용` : '전 항목 착용';
}

// ---------------- 화면 그리기 ----------------
function setBackend(state, text){
  backendState = state;
  const box = $('backendStatus');
  box.querySelector('.dot').className = 'dot ' + ({ok:'ok', wait:'wait', bad:'bad'}[state] || '');
  box.lastElementChild.textContent = text;
}

function renderStatus(row){
  const list = ITEMS.map(it => {
    const el = document.createElement('div');
    const bad = row ? !!row.violations?.[it.key] : null;
    el.className = 'class-row' + (bad ? ' warning' : '');
    const sc = row?.scores?.[it.key];
    const scoreText = sc ? `착용 ${fmtScore(sc.worn)} · 미착용 ${fmtScore(sc.missing)}` : '';
    el.innerHTML = `<span class="class-symbol">${it.icon}</span><span class="class-name">${it.name}<small>${it.key}</small></span>`
      + `<span class="class-state"><span class="state-pill ${bad === null ? '' : bad ? 'bad' : 'ok'}">${bad === null ? '—' : bad ? '미착용' : '착용'}</span>`
      + `<span class="class-score">${scoreText}</span></span>`;
    return el;
  });
  $('classList').replaceChildren(...list);

  const count = $('violationCount'), badge = $('overallBadge');
  if(!row){
    count.textContent = '—'; count.className = '';
    badge.textContent = '대기'; badge.className = 'badge';
    $('resultSubtitle').textContent = '마지막 판정 변경 —';
    return;
  }
  count.textContent = row.violation_count;
  count.className = row.is_compliant ? 'ok' : 'bad';
  badge.textContent = row.is_compliant ? '정상' : '위반';
  badge.className = 'badge ' + (row.is_compliant ? 'ok' : 'danger');
  $('resultSubtitle').textContent = `마지막 판정 변경 ${timeOf(row.created_at)} · 신호 ${row.arduino_signal}`;
}

function renderStats(stats){
  $('statsGrid').replaceChildren(...ITEMS.map(it => {
    const el = document.createElement('div'); el.className = 'stat';
    const v = stats?.violations_by_item?.[it.key];
    el.innerHTML = `<strong>${Number.isFinite(v) ? v : '—'}</strong><span>${it.short}</span>`;
    return el;
  }));
  $('statsTotal').textContent = stats ? `상태 변화 ${stats.total_events}회 · 정상 ${stats.compliant_events}회` : '—';
}

// kind: 'bad' | 'ok' | 'system'
function log(message, kind = 'system', time = nowTime(), title = ''){
  if(!logCount) $('logs').replaceChildren();
  const row = document.createElement('div'); row.className = 'log-row ' + kind;
  const t = document.createElement('time'); t.textContent = time; if(title) t.title = title;
  const s = document.createElement('span'); s.textContent = message;
  row.append(t, s); $('logs').prepend(row);
  while($('logs').children.length > 50) $('logs').lastElementChild.remove();
  logCount++; $('logCount').textContent = logCount;
}
function logSignal(row, prefix = ''){
  log(`${prefix}${describe(row)} (${row.arduino_signal})`, row.is_compliant ? 'ok' : 'bad', timeOf(row.created_at), row.created_at);
}

// ---------------- 실시간 모드 (백엔드 폴링) ----------------
function markConnected(){
  if(backendState === 'ok') return;
  if(backendState === 'bad') log('백엔드 연결이 복구됐습니다.');
  setBackend('ok', '백엔드 연결됨');
}
async function pollLatest(my){
  try{
    const row = await getJson('/api/status/latest' + q({camera_id: CAMERA_ID}));
    if(my !== session) return;
    markConnected();
    if(row.id !== shownId){
      if(!historyLoaded) await loadHistory(my);       // 페이지를 열 때 백엔드가 꺼져 있었던 경우
      else{
        // 기록이 비어 있었거나, DB 를 새로 만들어 id 가 1부터 다시 시작한 경우
        if(lastLogged === null || row.id < lastLogged) lastLogged = 0;
        if(row.id > lastLogged) await catchUp(my);      // 1초 사이에 여러 번 바뀌었어도 빠짐없이 기록
      }
      if(my !== session) return;
      shownId = row.id;
      renderStatus(row);
    }
    $('resultStatus').textContent = row.is_compliant ? '모든 보호구를 착용했습니다' : `${describe(row)} 상태입니다`;
    $('activity').textContent = `모니터링 중 · ${nowTime()} 조회`;
  }catch(err){
    if(my !== session) return;
    if(err instanceof HttpError && err.status === 404){
      markConnected();
      shownId = lastLogged = null;
      historyLoaded = true;                            // 기록이 없으니 이후 신호는 모두 새 기록
      renderStatus(null);
      $('resultStatus').textContent = '아직 기록된 탐지 결과가 없습니다. 탐지 스크립트를 실행하세요.';
      $('activity').textContent = `탐지 결과 대기 중 · ${CAMERA_ID}`;
    }else{
      if(backendState !== 'bad') log(`백엔드에 연결할 수 없습니다 (${API_BASE}). 서버가 켜져 있는지 확인하세요.`);
      setBackend('bad', '백엔드 연결 끊김');
      if(shownId !== null) $('resultStatus').textContent = '연결 끊김 · 마지막으로 받은 상태를 표시 중입니다';
      $('activity').textContent = '백엔드 연결 재시도 중';
    }
  }finally{
    if(my === session && running) pollTimer = setTimeout(() => pollLatest(my), POLL_MS);
  }
}

async function catchUp(my){
  try{
    const rows = await getJson('/api/signals' + q({camera_id: CAMERA_ID, limit: 50}));
    if(my !== session) return;
    const fresh = rows.filter(r => r.id > lastLogged).sort((a, b) => a.id - b.id);
    fresh.forEach(r => logSignal(r));
    if(fresh.length) lastLogged = fresh[fresh.length - 1].id;
  }catch{ /* 다음 폴링에서 다시 시도 */ }
}

async function loadHistory(my){
  try{
    const rows = await getJson('/api/signals' + q({camera_id: CAMERA_ID, limit: 20}));
    if(my !== session) return;
    rows.sort((a, b) => a.id - b.id).forEach(r => logSignal(r, '[이전] '));
    if(rows.length) lastLogged = rows[rows.length - 1].id;
    historyLoaded = true;
  }catch{ /* 연결 실패는 pollLatest 가 표시 */ }
}

async function pollStats(my){
  try{
    const stats = await getJson('/api/stats' + q({minutes: STATS_MINUTES, camera_id: CAMERA_ID}));
    if(my === session) renderStats(stats);
  }catch{ /* 연결 상태 표시는 pollLatest 담당 */ }
  finally{
    if(my === session && running) statsTimer = setTimeout(() => pollStats(my), STATS_MS);
  }
}

// ---------------- 테스트 모드 (백엔드 없이 화면 확인용) ----------------
const demoSignals = ['00000', '10000', '10100', '00100', '00001', '00000', '01010'];
function demoTick(){
  const sig = demoSignals[demoStep++ % demoSignals.length];
  const bits = [...sig].map(Number);
  const now = new Date(); const pad = n => String(n).padStart(2, '0');
  const row = {
    id: ++demoId,
    created_at: `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    camera_id: CAMERA_ID, arduino_signal: sig,
    violations: Object.fromEntries(ITEMS.map((it, i) => [it.key, !!bits[i]])),
    violation_count: bits.reduce((a, b) => a + b, 0),
    is_compliant: bits.every(b => !b),
    scores: Object.fromEntries(ITEMS.map((it, i) => {
      const hi = 0.6 + Math.random() * 0.3, lo = Math.random() * 0.2;
      return [it.key, bits[i] ? {worn: lo, missing: hi} : {worn: hi, missing: lo}];
    }))
  };
  renderStatus(row); logSignal(row, '[테스트] ');
  $('resultStatus').textContent = '예시 데이터 · 실제 탐지 아님';
  demoStats.total_events++; if(row.is_compliant) demoStats.compliant_events++;
  ITEMS.forEach((it, i) => demoStats.violations_by_item[it.key] += bits[i]);
  renderStats(demoStats);
}

// ---------------- 모니터링 (백엔드 폴링) 시작 / 중지 ----------------
// 실시간 모드에서는 탐지 PC가 탐지 중일 때만 돈다. 테스트 모드에서는 버튼으로 켜고 끈다.
function stopMonitoring(){
  running = false; session++;
  clearTimeout(pollTimer); clearTimeout(statsTimer); clearInterval(pollTimer);
  pollTimer = statsTimer = null;
}

function startMonitoring(){
  stopMonitoring();
  running = true; const my = ++session;
  if($('mode').value === 'demo'){
    demoStep = 0; demoStats = {total_events:0, compliant_events:0, violations_by_item:Object.fromEntries(ITEMS.map(it => [it.key, 0]))};
    log('테스트를 시작했습니다. 모든 수치는 예시 데이터입니다.');
    demoTick(); pollTimer = setInterval(demoTick, 2500);
    $('activity').textContent = '예시 데이터 표시 중 · 모델 미실행';
    return;
  }
  shownId = null; lastLogged = null; historyLoaded = false; setBackend('wait', '백엔드 연결 중');
  $('activity').textContent = '백엔드에 연결하는 중';
  loadHistory(my).then(() => { if(my === session){ pollLatest(my); pollStats(my); } });
}

// ---------------- 탐지 PC 제어 + 탐지 영상 (스크립트의 스트림 서버 :8090) ----------------
// 브라우저가 카메라를 직접 여는 게 아니다. 탐지 스크립트는 "대기" 상태로 떠 있고,
// [탐지 시작] 버튼이 POST /start 를 보내면 카메라를 열어 탐지·LED·DB 기록을 시작하고
// 박스가 그려진 화면을 MJPEG(/stream)으로 내보낸다. [탐지 중지] = POST /stop.
// /health 를 주기적으로 읽어 실제 상태(running)에 화면을 맞춘다. 스크립트 쪽 s 키로 켜고 꺼도 따라간다.
const CONTROL_TIMEOUT_MS = 25000;   // 시작/중지 요청 후 이 시간 안에 상태가 안 바뀌면 포기
const FAST_CHECK_MS = 500;          // 전환을 기다리는 동안의 확인 주기
let streamTimer = null, streamOn = false, streamSession = 0;
let pcReachable = null;             // 탐지 PC(스트림 서버) 응답 여부. null = 아직 모름
let remoteRunning = false;          // 탐지 PC가 실제로 카메라를 열고 탐지 중인지
let remoteError = null;             // 탐지 PC가 알려 준 마지막 오류 (카메라 열기 실패 등)
let pending = null, pendingSince = 0;   // 'start' | 'stop' : 버튼을 눌러 전환을 기다리는 중

async function postControl(cmd){
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try{
    const res = await fetch(`${STREAM_BASE}/${cmd}`, {method: 'POST', signal: ctrl.signal, cache: 'no-store'});
    if(!res.ok) throw new HttpError(res.status);
    return await res.json();
  }finally{ clearTimeout(t); }
}

function renderStream(on, size){
  streamOn = on;
  const img = $('stream');
  if(on){
    img.src = `${STREAM_BASE}/stream?t=${Date.now()}`;
    img.hidden = false; $('emptyState').hidden = true;
  }else{
    img.removeAttribute('src'); img.hidden = true; $('emptyState').hidden = false;
  }
  $('resolution').textContent = on && size ? `${size[0]} × ${size[1]}` : '— × —';
}

// 버튼·배지·안내문을 현재 상태(대기 / 시작 중 / 탐지 중 / 중지 중 / 연결 안 됨)에 맞춘다
function renderDetectUI(){
  const btn = $('detectButton'), big = $('viewportStart'), badge = $('cameraBadge');
  if($('mode').value === 'demo'){
    btn.disabled = false; btn.textContent = running ? '테스트 중지' : '테스트 시작';
    big.hidden = true; badge.textContent = running ? 'DEMO' : 'OFFLINE'; badge.className = 'badge';
    $('cameraSubtitle').textContent = '테스트 모드 · 예시 데이터';
    return;
  }
  const starting = pending === 'start', stopping = pending === 'stop';
  btn.disabled = !!pending;
  btn.textContent = starting ? '시작 중…' : stopping ? '중지 중…' : remoteRunning ? '탐지 중지' : '탐지 시작';
  big.hidden = remoteRunning || !!pending;
  big.disabled = !!pending;
  if(remoteRunning){
    badge.textContent = 'LIVE'; badge.className = 'badge live';
    $('cameraSubtitle').textContent = '탐지 PC 영상 · 박스가 그려진 탐지 화면';
  }else{
    badge.textContent = pcReachable ? (starting ? 'STARTING' : 'READY') : 'OFFLINE';
    badge.className = 'badge' + (pcReachable && !starting ? ' ready' : '');
    $('cameraSubtitle').textContent = pcReachable ? '탐지 PC 연결됨 · 대기 중' : '탐지 PC 연결 대기';
  }
  if(starting){
    $('emptyTitle').textContent = '탐지를 시작하는 중';
    $('emptyText').textContent = '탐지 PC가 카메라를 열고 있습니다. 잠시만 기다려 주세요.';
    $('activity').textContent = '카메라를 여는 중…';
  }else if(stopping){
    $('activity').textContent = '탐지를 중지하는 중…';
  }else if(!remoteRunning){
    if(pcReachable){
      $('emptyTitle').textContent = '탐지 대기 중';
      $('emptyText').textContent = remoteError
        ? `탐지 PC 오류: ${remoteError}. 카메라 연결을 확인하고 다시 시작하세요.`
        : '탐지 시작을 누르면 카메라가 켜지고 보호구 판정이 시작됩니다.';
      $('activity').textContent = '탐지 대기 · 탐지 PC 연결됨';
      $('resultStatus').textContent = '탐지 시작을 누르면 판정이 표시됩니다';
    }else{
      $('emptyTitle').textContent = '탐지 PC 연결 안 됨';
      $('emptyText').innerHTML = `탐지 PC에서 스크립트를 먼저 실행하세요.<br><code>python demo_arduino_db.py … --stream-port 8090</code> (${STREAM_BASE})`;
      $('activity').textContent = pcReachable === null ? '탐지 PC 확인 중' : '탐지 PC 연결 안 됨';
      $('resultStatus').textContent = '탐지 PC가 연결되면 탐지를 시작할 수 있습니다';
    }
  }
}

async function checkStream(my){
  if(my !== streamSession) return;
  let ok = false, health = null;
  try{
    health = await getJson(`${STREAM_BASE}/health`);
    ok = !!health && health.status === 'ok';
  }catch{ ok = false; }
  if(my !== streamSession) return;

  if(ok !== pcReachable){
    if(ok) log(`탐지 PC에 연결했습니다 (${STREAM_BASE}).`);
    else if(pcReachable !== null) log('탐지 PC 연결이 끊겼습니다. 스크립트가 다시 켜지면 자동으로 이어집니다.');
    pcReachable = ok;
  }
  // 예전 스크립트(/health 에 running 이 없음)는 켜져 있으면 늘 탐지 중인 것으로 본다
  const nowRunning = ok && (health.running ?? true);
  remoteError = ok ? (health.error || null) : null;

  if(nowRunning && !remoteRunning){
    remoteRunning = true; if(pending === 'start') pending = null;
    renderStream(true, health.size || null);
    log('탐지가 시작되었습니다. 영상과 판정을 표시합니다.');
    startMonitoring();
  }else if(!nowRunning && remoteRunning){
    remoteRunning = false; if(pending === 'stop') pending = null;
    renderStream(false);
    stopMonitoring();
    if(remoteError) log(`탐지가 중단되었습니다: ${remoteError}`);
    else log(ok ? '탐지가 중지되었습니다. LED를 모두 끄고 대기 상태로 돌아갑니다.' : '탐지 영상 연결이 끊겼습니다.');
    if(ok) setBackend('wait', '모니터링 일시 중지');
  }else if(nowRunning && health.size){
    $('resolution').textContent = `${health.size[0]} × ${health.size[1]}`;
  }
  if(pending === 'start' && ok && remoteError && !(health.wanted)){
    pending = null; log(`탐지를 시작할 수 없습니다: ${remoteError}`);
  }
  if(pending && Date.now() - pendingSince > CONTROL_TIMEOUT_MS){
    pending = null; log('탐지 PC가 응답하지 않습니다. 탐지 PC 화면과 터미널을 확인하세요.');
  }
  if(pending && !ok){ pending = null; }
  renderDetectUI();
  streamTimer = setTimeout(() => checkStream(my), pending ? FAST_CHECK_MS : STREAM_CHECK_MS);
}

function startStream(){ stopStream(); checkStream(++streamSession); }
function kickStream(){ clearTimeout(streamTimer); checkStream(streamSession); }   // 지금 바로 한 번 확인
function stopStream(){
  streamSession++; clearTimeout(streamTimer); streamTimer = null;
  if(streamOn) renderStream(false);
  remoteRunning = false; pending = null;
}

// [탐지 시작] / [탐지 중지] 버튼
async function toggleDetection(){
  if($('mode').value === 'demo'){
    if(running){ stopMonitoring(); $('activity').textContent = '테스트 중지됨'; log('테스트를 중지했습니다.'); }
    else startMonitoring();
    renderDetectUI();
    return;
  }
  if(pending) return;
  const cmd = remoteRunning ? 'stop' : 'start';
  pending = cmd; pendingSince = Date.now(); renderDetectUI();
  try{
    const st = await postControl(cmd);
    if(cmd === 'start') log('탐지 PC에 시작을 요청했습니다. 카메라를 여는 중…');
    else log('탐지 PC에 중지를 요청했습니다.');
    if(st && st.running === (cmd === 'start')) pending = null;   // 이미 그 상태였음
    kickStream();                                                // 바로, 그리고 짧은 주기로 상태 확인
  }catch(err){
    pending = null;
    if(err instanceof HttpError && err.status === 404) log('탐지 PC 스크립트가 예전 버전입니다. demo_arduino_db.py 와 stream_server.py 를 최신으로 바꿔 주세요.');
    else{ pcReachable = false; log(`탐지 PC(${STREAM_BASE})에 연결할 수 없습니다. 스크립트가 --stream-port 8090 으로 켜져 있는지 확인하세요.`); }
    renderDetectUI();
  }
}

// ---------------- 모드 ----------------
function setMode(){
  stopMonitoring(); stopStream(); renderStatus(null); renderStats(null);
  pcReachable = null; remoteError = null;
  const demo = $('mode').value === 'demo';
  $('demoWatermark').hidden = !demo;
  $('modeNotice').textContent = demo
    ? '테스트 모드입니다. 표시되는 판정은 미리 준비한 예시이며, 백엔드나 모델 결과가 아닙니다.'
    : `실시간 모드입니다. 탐지 시작을 누르면 탐지 PC가 카메라를 열고, 백엔드(${API_BASE})에 기록한 판정을 ${POLL_MS / 1000}초마다 가져옵니다.`;
  setBackend(demo ? null : 'wait', demo ? '테스트 모드 · 백엔드 미사용' : '백엔드 연결 전');
  if(demo){
    $('emptyTitle').textContent = '테스트 데이터 미리보기';
    $('emptyText').innerHTML = '테스트 시작을 누르면 예시 판정이 반복됩니다.<br>실제 영상 분석은 수행하지 않습니다.';
    $('resultStatus').textContent = '예시 결과를 기다리고 있습니다';
    $('activity').textContent = '테스트 시작 대기';
    renderDetectUI();
  }else{
    renderDetectUI();
    startStream();            // 탐지 PC 상태 확인 시작 (이미 탐지 중이면 바로 영상이 붙는다)
  }
}

$('detectButton').addEventListener('click', toggleDetection);
$('viewportStart').addEventListener('click', toggleDetection);
$('mode').addEventListener('change', () => { setMode(); log($('mode').value === 'demo' ? '테스트 데이터 모드로 전환했습니다.' : '실시간 모드로 전환했습니다.'); });
$('clearLogs').addEventListener('click', () => { logCount = 0; $('logCount').textContent = '0'; $('logs').innerHTML = '<div class="log-empty">화면의 기록을 지웠습니다. 서버 기록은 그대로입니다.</div>'; });
window.addEventListener('pagehide', () => { stopMonitoring(); stopStream(); });

$('apiLabel').textContent = API_BASE.replace(/^https?:\/\//, '');
$('cameraIdBadge').textContent = CAMERA_ID.toUpperCase();
$('viewportCorner').textContent = CAMERA_ID.toUpperCase().replace(/(\D+)(\d+)/, '$1 $2');

// ---------------- 로그인 화면 연동 (auth.js) ----------------
// auth.js 가 로그인·로그아웃할 때 reset() 을 부른다. 탐지 PC 상태 확인은 대시보드가 보일 때만 돌린다.
// 로그아웃하면 탐지 PC 에도 중지를 보내 카메라와 LED 를 끈다.
function stopAll(){
  if(remoteRunning && $('mode').value !== 'demo') postControl('stop').catch(() => {});
  stopMonitoring(); stopStream();
}
window.PPEMonitor = Object.freeze({
  reset(){
    stopAll(); $('mode').value = 'live'; renderStatus(null); renderStats(null);
    logCount = 0; $('logCount').textContent = '0'; $('logs').innerHTML = '<div class="log-empty">아직 기록이 없습니다.</div>';
    if(!dashboardView || !dashboardView.hidden) setMode();
  }
});
const dashboardView = $('dashboardView');
if(dashboardView){
  // 로그인 화면이 대시보드를 보이거나 숨길 때마다 상태 확인을 켜고 끈다
  new MutationObserver(() => dashboardView.hidden ? stopAll() : setMode())
    .observe(dashboardView, {attributes: true, attributeFilter: ['hidden']});
  if(!dashboardView.hidden) setMode();
}else{
  setMode();
}
