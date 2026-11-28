// 순환매 연습 — 화면·상태
(() => {
  const KEY = 'crot-v1';
  const DEF = {
    seed: 10000, lev: 10, split: 20, takerFee: 0.05, makerFee: 0.02,
    step: 1.0, tp: 0.6, addMode: 'same', maxAdds: 4, stopPct: 10, autoStop: true, inst: 'BTC-USDT-SWAP', tf: '5m'
  };
  const INSTS = { 'BTC-USDT-SWAP': '비트코인 BTC', 'ETH-USDT-SWAP': '이더리움 ETH', 'SOL-USDT-SWAP': '솔라나 SOL', 'XRP-USDT-SWAP': '리플 XRP' };
  const TFS = ['1m', '5m', '15m', '1h'];

  // ---------- 저장 ----------
  function load() {
    try { const j = JSON.parse(localStorage.getItem(KEY)); if (j && j.s) { j.s = { ...DEF, ...j.s }; return j; } } catch (e) { /* 새로 시작 */ }
    return { s: { ...DEF }, live: Engine.newAccount(DEF.seed), replay: Engine.newAccount(DEF.seed), mode: 'live' };
  }
  let S = load();
  let saveTimer = null;
  function save(now) {
    clearTimeout(saveTimer);
    const run = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('저장 공간이 부족합니다. 기록 탭에서 백업 후 정리하세요'); } };
    if (now) run(); else saveTimer = setTimeout(run, 800);
  }
  const acc = () => (S.mode === 'replay' ? S.replay : S.live);

  // ---------- 실행 상태 ----------
  const R = { price: 0, t: 0, k24: null, conn: 'off', candles: [], c15: [], c1h: [], stopLive: null, rp: null, lastDraw: 0, lastUi: 0 };

  // ---------- 도구 ----------
  const $ = (q, el = document) => el.querySelector(q);
  const view = $('#view');
  const usd = (v, d = 2) => (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sgn = (v, d = 2) => (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const px = (p) => (p ? (p >= 100 ? p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : p.toPrecision(5)) : '—');
  const qf = (q) => (+q).toLocaleString('en-US', { maximumFractionDigits: q < 1 ? 4 : 3 });
  const pct = (v, d = 2) => (v > 0 ? '+' : '') + v.toFixed(d) + '%';
  const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'dn' : '');
  const coin = () => S.s.inst.split('-')[0];
  const now = () => (S.mode === 'replay' && R.rp ? R.rp.t : Date.now());
  const tstr = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function toast(m) {
    const el = $('#toast'); el.textContent = m; el.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600);
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------- 순환매 계산 ----------
  function helper() {
    const a = acc(), s = S.s, p = R.price, pos = a.pos;
    if (!p) return null;
    if (!pos) {
      const margin = a.cash / s.split;
      return { flat: true, qty: margin * s.lev / p, margin };
    }
    const d = pos.side === 'long' ? 1 : -1;
    const lots = pos.lots, base = lots[0], last = lots[lots.length - 1];
    const q = Engine.qtyOf(pos), avg = Engine.avgOf(pos), net = pos.realized - pos.fees;
    let nextP = last.price * (1 - d * s.step / 100);
    const passed = d > 0 ? p <= nextP : p >= nextP;
    let nextQ = base.qty;
    if (s.addMode === 'amount') nextQ = base.qty * base.price / nextP;
    if (s.addMode === 'double') nextQ = last.qty * 2;
    const nAvg = (pos.cost + nextQ * nextP) / (q + nextQ);
    const nBE = nAvg - d * net / (q + nextQ);
    const be = Engine.breakEven(pos);
    const beClose = be * (1 + d * s.takerFee / 100);
    const sellLast = lots.length > 1 ? last.price * (1 + d * s.tp / 100) : 0;
    const marginAfter = (q + nextQ) * nextP / s.lev;
    return { flat: false, d, nextP, nextQ, passed, nAvg, nBE, be, beClose, sellLast, last, base, marginAfter, addsLeft: s.maxAdds - (lots.length - 1) };
  }

  function warnings() {
    const a = acc(), s = S.s, p = R.price, pos = a.pos, out = [];
    if (!p) return out;
    const c15 = R.c15, c1h = R.c1h;
    if (c1h.length > 50) {
      const cl = c1h.map((c) => c.c), e20 = Chart.ema(cl, 20), e50 = Chart.ema(cl, 50);
      const i = cl.length - 1;
      const lows = c1h.slice(-12).map((c) => c.l);
      const lowerLows = lows[11] < Math.min(...lows.slice(0, 6));
      if (e20[i] < e50[i] && p < e20[i]) out.push({ lv: pos && pos.side === 'long' ? 'bad' : 'warn', m: `1시간봉 하락 추세(20선<50선, 가격이 20선 아래)${lowerLows ? ' · 저점이 계속 낮아짐' : ''} — 롱 순환매가 계속 물릴 수 있는 장` });
      else if (e20[i] > e50[i] && p > e20[i]) out.push({ lv: pos && pos.side === 'short' ? 'bad' : 'ok', m: '1시간봉 상승 추세(20선>50선) — 롱 쪽 반등이 잘 나오는 편' });
    }
    if (c15.length > 20) {
      const tr = c15.slice(-14).map((c, i, arr) => c.h - c.l);
      const atrPct = tr.reduce((x, y) => x + y, 0) / tr.length / p * 100;
      if (atrPct < 0.15) out.push({ lv: 'warn', m: `변동성 작음(15분봉 평균 폭 ${atrPct.toFixed(2)}%) — 반등 폭이 작아 정리 기회가 적은 장` });
      else out.push({ lv: 'info', m: `15분봉 평균 폭 ${atrPct.toFixed(2)}% — 추매 간격 ${s.step}%와 비교해 보세요` });
    }
    if (pos) {
      const liq = Engine.liqPrice(a);
      const dist = liq ? Math.abs(p - liq) / p * 100 : 99;
      if (dist < s.step * 3) out.push({ lv: 'bad', m: `청산가까지 ${dist.toFixed(1)}%뿐 — 추매하면 더 가까워집니다` });
      const adds = pos.lots.length - 1;
      if (adds >= s.maxAdds) out.push({ lv: 'bad', m: `추매 ${adds}번 — 정한 한도(${s.maxAdds}번)에 닿았습니다. 더 넣지 말고 손절·정리 기준 확인` });
      const used = Engine.marginUsed(a, p, s.lev) / a.seed * 100;
      if (used > 50) out.push({ lv: 'warn', m: `시드의 ${used.toFixed(0)}%가 증거금으로 묶임 — 다음 바닥에 쓸 현금이 부족해질 수 있음` });
      const rp = Engine.roundPnl(a, p) / a.seed * 100;
      if (s.stopPct && rp < -s.stopPct * 0.7) out.push({ lv: 'bad', m: `이번 판 손익 ${pct(rp, 1)} — 판 손절 기준(−${s.stopPct}%)에 가까움` });
    }
    const tfs = Feed.SEC['5m'] * 1000, into = (now() % tfs) / 1000;
    if (into < 120) out.push({ lv: 'info', m: '5분봉이 막 새로 시작했습니다 — 1~2분은 바닥 판단을 미루는 습관' });
    return out;
  }

  // ---------- 매매 실행 ----------
  function opts(kind) { return { fee: S.s.takerFee / 100, lev: S.s.lev, t: now(), kind }; }
  function after(r, okMsg) {
    if (!r.ok) { toast(r.msg); return; }
    if (okMsg) toast(okMsg);
    if (navigator.vibrate) navigator.vibrate(30);
    save(true); renderTrade();
  }
  function marketAdd(side) {
    const q = +$('#qty').value;
    after(Engine.add(acc(), side, q, R.price, opts('시장가')), `${side === 'long' ? '롱' : '숏'} ${qf(q)} ${coin()} 체결 @ ${px(R.price)}`);
  }
  function limitAdd(side) {
    const q = +$('#qty').value, p = +$('#lpx').value;
    if (!(q > 0 && p > 0)) return toast('수량·가격을 확인하세요');
    Engine.placeOrder(acc(), { action: 'add', side: side === 'long' ? 'buy' : 'sell', qty: q, price: p, label: '추매', onlyInPos: !!acc().pos });
    save(true); renderTrade(); toast(`지정가 ${side === 'long' ? '매수' : '매도'} ${qf(q)} @ ${px(p)} 걸었습니다`);
  }
  function placeHelperAdd() {
    const h = helper(); if (!h || h.flat) return;
    Engine.placeOrder(acc(), { action: 'add', side: h.d > 0 ? 'buy' : 'sell', qty: +h.nextQ.toFixed(6), price: +h.nextP.toFixed(1), label: '도우미 추매', onlyInPos: true });
    save(true); renderTrade(); toast(`추매 지정가 ${qf(h.nextQ)} @ ${px(h.nextP)}`);
  }
  function placeHelperSell() {
    const h = helper(); if (!h || h.flat || !h.sellLast) return;
    Engine.placeOrder(acc(), { action: 'reduce', side: h.d > 0 ? 'sell' : 'buy', qty: h.last.qty, price: +h.sellLast.toFixed(1), label: h.last.n + '차 추가분 정리' });
    save(true); renderTrade(); toast(`${h.last.n}차 추가분 정리 지정가 @ ${px(h.sellLast)}`);
  }
  function placeBE() {
    const h = helper(); if (!h || h.flat) return;
    const a = acc();
    a.orders = a.orders.filter((o) => o.dyn !== 'be');
    Engine.placeOrder(a, { action: 'reduce', side: h.d > 0 ? 'sell' : 'buy', qty: Engine.qtyOf(a.pos), price: +h.beClose.toFixed(1), label: '손익분기 전량 정리', dyn: 'be' });
    save(true); renderTrade(); toast(`손익분기 전량 정리 지정가 @ ${px(h.beClose)} (추매·정리하면 자동으로 따라감)`);
  }

  function onTick(price, t) {
    R.price = price; R.t = t;
    // 차트 마지막 봉 갱신(실시간)
    if (S.mode === 'live' && R.candles.length) {
      const sec = Feed.SEC[S.s.tf] * 1000, bt = Math.floor(t / sec) * sec;
      const last = R.candles[R.candles.length - 1];
      if (last.t === bt) { last.c = price; last.h = Math.max(last.h, price); last.l = Math.min(last.l, price); }
      else if (bt > last.t) { R.candles.push({ t: bt, o: price, h: price, l: price, c: price, v: 0 }); if (R.candles.length > 400) R.candles.shift(); }
    }
    // '손익분기 전량 정리' 주문은 추매·정리 뒤에도 지금 손익분기·수량을 따라간다
    const a0 = acc();
    if (a0.pos) {
      const h = helper();
      for (const o of a0.orders) if (o.dyn === 'be' && h && !h.flat) { o.qty = Engine.qtyOf(a0.pos); o.price = +h.beClose.toFixed(1); }
    }
    const ev = Engine.onPrice(acc(), price, { s: S.s, t: now() });
    for (const e of ev) {
      if (e.type === 'fill') toast(e.ok ? `지정가 체결: ${e.order.label} ${qf(e.order.qty)} @ ${px(e.order.price)}` : `지정가 실패: ${e.msg}`);
      if (e.type === 'liq') toast('⚠️ 강제 청산되었습니다. 기록 탭에서 복기해 보세요');
      if (e.type === 'stop') toast('판 손절(자동)로 전량 정리했습니다');
      if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
    }
    if (ev.length) save(true);
    const nowMs = performance.now();
    if (route() === 'trade' && (ev.length || nowMs - R.lastUi > 400)) { R.lastUi = nowMs; updateTrade(); }
  }

  // ---------- 실시간 연결 ----------
  async function startLive() {
    stopAll();
    R.conn = 'connecting';
    R.candles = []; R.c15 = []; R.c1h = [];
    loadCandles();
    R.stopLive = Feed.live(S.s.inst, (p, t, k) => { R.k24 = k; onTick(p, t); }, (st) => { R.conn = st; updateConn(); });
    clearInterval(R.anaTimer);
    R.anaTimer = setInterval(loadAnalysis, 5 * 60000);
  }
  async function loadCandles() {
    try {
      const inst = S.s.inst, tf = S.s.tf;
      const c = await Feed.candles(inst, tf, 300);
      if (S.mode === 'live' && inst === S.s.inst && tf === S.s.tf) { R.candles = c; if (!R.price && c.length) R.price = c[c.length - 1].c; drawChart(true); }
    } catch (e) { toast('차트를 못 불러왔습니다: ' + e.message); }
    loadAnalysis();
  }
  async function loadAnalysis() {
    if (S.mode !== 'live') return;
    try {
      const [a, b] = await Promise.all([Feed.candles(S.s.inst, '15m', 100), Feed.candles(S.s.inst, '1h', 120)]);
      R.c15 = a; R.c1h = b;
      if (route() === 'trade') updateTrade();
    } catch (e) { /* 분석은 다음에 다시 */ }
  }
  function stopAll() {
    if (R.stopLive) { R.stopLive(); R.stopLive = null; }
    if (R.rp && R.rp.timer) { clearInterval(R.rp.timer); R.rp.timer = null; }
    clearInterval(R.anaTimer);
  }

  // ---------- 과거 재생 ----------
  async function startReplay(startMs) {
    stopAll();
    R.conn = 'replay';
    const inst = S.s.inst;
    const pre = 360, len = 900; // 앞 6시간은 미리 보이고, 뒤 15시간을 재생
    R.rp = { loading: true, m1: [], idx: 0, sub: 0, speed: S.rpSpeed || 4, playing: false, t: startMs, start: startMs };
    renderTrade();
    try {
      const m1 = await Feed.history1m(inst, startMs - pre * 60000, pre + len);
      if (m1.length < pre + 60) throw new Error('이 시간대 자료가 부족합니다');
      const cut = m1.findIndex((c) => c.t >= startMs);
      R.rp = { ...R.rp, loading: false, m1, idx: Math.max(1, cut), sub: 0, t: m1[Math.max(1, cut)].t };
      R.price = m1[R.rp.idx - 1].c;
      rebuildReplayCandles();
      S.lastReplayStart = startMs; save();
      renderTrade();
      toast('과거 차트를 불러왔습니다. ▶ 눌러 재생');
    } catch (e) {
      R.rp.loading = false; R.rp.error = e.message; renderTrade();
    }
  }
  function rebuildReplayCandles() {
    const rp = R.rp; if (!rp || !rp.m1.length) return;
    const shown = rp.m1.slice(0, rp.idx);
    const cur = rp.m1[rp.idx];
    if (cur && rp.sub > 0) {
      const ticks = Feed.ticksOf(cur).slice(0, rp.sub);
      shown.push({ t: cur.t, o: cur.o, h: Math.max(...ticks), l: Math.min(...ticks), c: ticks[ticks.length - 1], v: 0 });
    }
    R.candles = Feed.aggregate(shown, S.s.tf);
    R.c15 = Feed.aggregate(shown, '15m');
    R.c1h = Feed.aggregate(shown, '1h');
  }
  function replayStep() {
    const rp = R.rp; if (!rp || rp.loading) return;
    const c = rp.m1[rp.idx];
    if (!c) { pauseReplay(); toast('재생 자료가 끝났습니다. 새 시간대를 고르세요'); return; }
    const ticks = Feed.ticksOf(c);
    const p = ticks[rp.sub];
    rp.t = c.t + rp.sub * 15000;
    rp.sub += 1;
    if (rp.sub >= 4) { rp.sub = 0; rp.idx += 1; }
    rebuildReplayCandles();
    onTick(p, rp.t);
    const nowMs = performance.now();
    if (nowMs - R.lastDraw > 150) drawChart();
  }
  function playReplay() {
    const rp = R.rp; if (!rp || rp.loading || !rp.m1.length) return;
    rp.playing = true;
    clearInterval(rp.timer);
    rp.timer = setInterval(replayStep, Math.max(20, 1000 / rp.speed / 4 * 4) / 4);
    renderReplayBar();
  }
  function pauseReplay() { const rp = R.rp; if (!rp) return; rp.playing = false; clearInterval(rp.timer); rp.timer = null; renderReplayBar(); }
  function skipReplay(min) {
    const rp = R.rp; if (!rp) return;
    const end = Math.min(rp.m1.length, rp.idx + min);
    while (rp.idx < end) { rp.sub = 0; for (let k = 0; k < 4 && rp.m1[rp.idx]; k++) replayStep(); }
    drawChart(true); updateTrade();
  }

  // ---------- 화면: 매매 ----------
  function route() { const h = location.hash; return h.startsWith('#/r') ? 'rec' : h.startsWith('#/s') ? 'study' : h.startsWith('#/o') ? 'set' : h.startsWith('#/c') ? 'cmp' : 'trade'; }

  function renderTrade() {
    if (route() !== 'trade') return;
    const s = S.s;
    view.innerHTML = `
      <div class="seg" id="modeSeg">
        <button data-m="live" class="${S.mode === 'live' ? 'on' : ''}">🔴 실시간 연습</button>
        <button data-m="replay" class="${S.mode === 'replay' ? 'on' : ''}">⏪ 과거 재생 연습</button>
      </div>
      ${S.mode === 'replay' ? `<div class="card" id="rpBar"></div>` : ''}
      <div class="card pricebox">
        <div class="row between">
          <select id="inst">${Object.entries(INSTS).map(([k, v]) => `<option value="${k}" ${k === s.inst ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <span class="conn" id="conn"></span>
        </div>
        <div class="row between baseline"><div class="big" id="pxBig">—</div><div id="chg" class="muted"></div></div>
        <div class="tfs">${TFS.map((t) => `<button data-tf="${t}" class="${t === s.tf ? 'on' : ''}">${t === '1h' ? '1시간' : t.replace('m', '분')}</button>`).join('')}</div>
        <canvas id="cv" class="chart"></canvas>
        <div class="legend"><span class="lg gold">평단</span><span class="lg green">손익분기</span><span class="lg red">청산가</span><span class="lg blue">지정가</span><span class="lg ema">20 이동평균</span></div>
      </div>
      <div class="card" id="posCard"></div>
      <div class="card" id="helpCard"></div>
      <div class="card" id="warnCard"></div>
      <div class="card" id="orderCard"></div>
      <div class="card" id="ordersList"></div>
      <p class="foot">공부·연습용 모의 매매입니다. 실제 주문은 나가지 않습니다. 시세: OKX 무기한 선물(공개 데이터).</p>`;
    view.querySelectorAll('#modeSeg button').forEach((b) => b.onclick = () => switchMode(b.dataset.m));
    $('#inst').onchange = (e) => { S.s.inst = e.target.value; save(); R.price = 0; restart(); };
    view.querySelectorAll('.tfs button').forEach((b) => b.onclick = () => {
      S.s.tf = b.dataset.tf; save();
      view.querySelectorAll('.tfs button').forEach((x) => x.classList.toggle('on', x === b));
      if (S.mode === 'live') { R.candles = []; drawChart(true); loadCandles(); } else { rebuildReplayCandles(); drawChart(true); }
    });
    renderOrderCard();
    if (S.mode === 'replay') renderReplayBar();
    updateTrade();
    drawChart(true);
  }

  function renderReplayBar() {
    const el = $('#rpBar'); if (!el) return;
    const rp = R.rp;
    const def = S.lastReplayStart || (Date.now() - 3 * 86400000);
    const d = new Date(def - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    let status = '시간대를 고르고 불러오세요';
    if (rp && rp.loading) status = '과거 차트 불러오는 중…';
    else if (rp && rp.error) status = '⚠️ ' + esc(rp.error);
    else if (rp && rp.m1.length) status = `재생 시각 <b>${tstr(rp.t)}</b> · 남은 ${Math.max(0, rp.m1.length - rp.idx)}분`;
    el.innerHTML = `
      <div class="row wrap gap">
        <input type="datetime-local" id="rpStart" value="${d}">
        <button class="btn sm" id="rpLoad">불러오기</button>
        <button class="btn sm ghost" id="rpRand">아무 날</button>
      </div>
      <div class="muted small" style="margin:6px 0">${status}</div>
      ${rp && rp.m1 && rp.m1.length ? `<div class="row wrap gap">
        <button class="btn sm" id="rpPlay">${rp.playing ? '⏸ 멈춤' : '▶ 재생'}</button>
        <select id="rpSpeed">${[[1, '1분=1초'], [4, '1분=0.25초'], [12, '1분=0.08초']].map(([v, l]) => `<option value="${v}" ${v === rp.speed ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button class="btn sm ghost" id="rpSkip">+30분 건너뛰기</button>
      </div>` : ''}
      <div class="muted small">과거 재생은 실시간과 다른 연습 계좌를 씁니다. 1분봉을 4번 나눠 가격을 움직입니다.</div>`;
    $('#rpLoad').onclick = () => { const v = $('#rpStart').value; if (!v) return; startReplay(new Date(v).getTime()); };
    $('#rpRand').onclick = () => { const back = (2 + Math.random() * 80) * 86400000; const t = Math.floor((Date.now() - back) / 60000) * 60000; startReplay(t); };
    if ($('#rpPlay')) $('#rpPlay').onclick = () => (R.rp.playing ? pauseReplay() : playReplay());
    if ($('#rpSpeed')) $('#rpSpeed').onchange = (e) => { R.rp.speed = +e.target.value; S.rpSpeed = R.rp.speed; save(); if (R.rp.playing) playReplay(); };
    if ($('#rpSkip')) $('#rpSkip').onclick = () => skipReplay(30);
  }

  function updateConn() {
    const el = $('#conn'); if (!el) return;
    const m = { live: ['🟢', '실시간'], poll: ['🟡', '2초마다 갱신'], connecting: ['⚪', '연결 중'], error: ['🔴', '연결 끊김'], replay: ['⏪', '과거 재생'], off: ['⚪', ''] }[R.conn] || ['⚪', ''];
    el.textContent = m[0] + ' ' + m[1];
  }

  function chartLines() {
    const a = acc(), lines = [];
    if (a.pos) {
      lines.push({ price: Engine.avgOf(a.pos), color: '#C99A1A', label: '평단', width: 1.6 });
      lines.push({ price: Engine.breakEven(a.pos), color: '#1F9D63', label: '손익분기', dash: [6, 4], width: 1.6 });
      const liq = Engine.liqPrice(a); if (liq) lines.push({ price: liq, color: '#D64545', label: '청산가', width: 1.6 });
      a.pos.lots.forEach((l) => lines.push({ price: l.price, color: 'rgba(120,130,160,.8)', label: l.n + '차', dash: [2, 3], width: 1 }));
    }
    a.orders.forEach((o) => lines.push({ price: o.price, color: '#1C60D6', label: o.label || '지정가', dash: [5, 3], width: 1.2 }));
    return lines;
  }
  function drawChart(force) {
    const cv = $('#cv'); if (!cv) return;
    const t = performance.now();
    if (!force && t - R.lastDraw < 250) return;
    R.lastDraw = t;
    Chart.draw(cv, R.candles, chartLines(), { count: 90 });
  }

  function updateTrade() {
    if (route() !== 'trade') return;
    updateConn();
    const a = acc(), s = S.s, p = R.price;
    const big = $('#pxBig'); if (big) big.textContent = p ? px(p) : '—';
    const chg = $('#chg');
    if (chg) {
      if (S.mode === 'live' && R.k24 && R.k24.open24) { const c = (p / R.k24.open24 - 1) * 100; chg.innerHTML = `<span class="${cls(c)}">${pct(c)}</span> 24시간`; }
      else chg.textContent = S.mode === 'replay' && R.rp && R.rp.t ? tstr(R.rp.t) : '';
    }
    drawChart();
    // 포지션
    const pc = $('#posCard');
    if (pc) {
      const eq = Engine.equity(a, p || 0);
      const head = `<div class="row between"><b>💼 내 계좌</b><span class="muted small">시드 ${usd(a.seed, 0)} · ${s.lev}배 · 1/${s.split}</span></div>
        <div class="grid3"><div><span>평가 자산</span><b class="${cls(eq - a.seed)}">${usd(eq)}</b></div><div><span>총 손익</span><b class="${cls(eq - a.seed)}">${pct((eq / a.seed - 1) * 100)}</b></div><div><span>지갑(현금)</span><b>${usd(a.cash)}</b></div></div>`;
      if (!a.pos) {
        pc.innerHTML = head + `<p class="muted">포지션 없음 — 아래에서 1차 진입하면 순환매 연습이 시작됩니다.</p>`;
      } else {
        const pos = a.pos, q = Engine.qtyOf(pos), avg = Engine.avgOf(pos), be = Engine.breakEven(pos), liq = Engine.liqPrice(a);
        const un = Engine.unreal(pos, p), rp = Engine.roundPnl(a, p);
        pc.innerHTML = head + `
          <div class="row between" style="margin-top:8px"><b class="${pos.side === 'long' ? 'up' : 'dn'}">${pos.side === 'long' ? '🟢 롱' : '🔴 숏'} ${qf(q)} ${coin()}</b><span class="muted small">${tstr(pos.openedAt)} 시작 · 추매 ${pos.lots.length - 1}회</span></div>
          <div class="grid3">
            <div><span>평단</span><b>${px(avg)}</b></div>
            <div><span>손익분기</span><b class="green">${px(be)}</b></div>
            <div><span>청산가</span><b class="red">${px(liq)}</b></div>
            <div><span>미실현</span><b class="${cls(un)}">${sgn(un)}</b></div>
            <div><span>이번 판 실현</span><b class="${cls(pos.realized)}">${sgn(pos.realized)}</b></div>
            <div><span>수수료</span><b>${usd(pos.fees)}</b></div>
          </div>
          <div class="roundpnl ${cls(rp)}">이번 판 합계 ${sgn(rp)} (${pct(rp / a.seed * 100)})${s.stopPct ? ` · 판 손절 −${s.stopPct}%${s.autoStop ? ' 자동' : ''}` : ''}</div>
          <table class="lots"><tr><th>차수</th><th>가격</th><th>수량</th><th>손익</th><th></th></tr>
          ${pos.lots.map((l, i) => {
            const lp = (pos.side === 'long' ? 1 : -1) * (p / l.price - 1) * 100;
            return `<tr><td>${i === 0 ? '기본' : l.n + '차'}</td><td>${px(l.price)}</td><td>${qf(l.qty)}</td><td class="${cls(lp)}">${pct(lp)}</td><td>${i === pos.lots.length - 1 && i > 0 ? '<button class="mini" id="sellLastBtn">이것만 정리</button>' : ''}</td></tr>`;
          }).join('')}</table>`;
        const sb = $('#sellLastBtn'); if (sb) sb.onclick = () => after(Engine.reduceLast(acc(), R.price, opts('시장가')), '추가분만 정리했습니다');
      }
    }
    // 도우미
    const hc = $('#helpCard');
    if (hc) {
      const h = helper();
      if (!h) hc.innerHTML = '<b>🔄 순환매 도우미</b><p class="muted">시세를 기다리는 중…</p>';
      else if (h.flat) {
        hc.innerHTML = `<b>🔄 순환매 도우미</b>
          <p>1차 진입 추천 수량: <b>${qf(h.qty)} ${coin()}</b> <span class="muted small">(지갑의 1/${s.split} = 증거금 ${usd(h.margin)} × ${s.lev}배)</span></p>
          <p class="muted small">바닥 근처(급락 뒤 아래꼬리, 이전 저점·매물대)에서 진입하고, 더 빠지면 ${s.step}% 간격으로 같은 수량 추매 → 반등 때 추가분만 정리를 반복합니다.</p>
          <button class="btn sm ghost" id="useQty">이 수량 넣기</button>`;
        $('#useQty').onclick = () => { $('#qty').value = h.qty.toFixed(4); };
      } else {
        hc.innerHTML = `<b>🔄 순환매 도우미</b>
          <div class="help">
            <div class="hrow"><span>다음 추매</span><b>${px(h.nextP)}</b><span class="muted small">${qf(h.nextQ)} ${coin()} · 마지막 차수에서 ${h.d > 0 ? '−' : '+'}${s.step}%${h.passed ? ' · <b class="dn">이미 지남</b>' : ''}</span></div>
            <div class="hrow"><span>추매하면</span><b>평단 ${px(h.nAvg)}</b><span class="muted small">손익분기 ${px(h.nBE)} · 증거금 ${usd(h.marginAfter)} · 남은 추매 ${Math.max(0, h.addsLeft)}회</span></div>
            ${h.sellLast ? `<div class="hrow"><span>${h.last.n}차 추가분 정리</span><b>${px(h.sellLast)}</b><span class="muted small">${qf(h.last.qty)} ${coin()} · 그 차수 가격 ${h.d > 0 ? '+' : '−'}${s.tp}%</span></div>` : ''}
            <div class="hrow"><span>전량 정리 목표</span><b class="green">${px(h.beClose)}</b><span class="muted small">손익분기 + 정리 수수료</span></div>
          </div>
          <div class="row wrap gap">
            <button class="btn sm" id="hAdd" ${h.addsLeft <= 0 ? 'disabled' : ''}>추매 지정가 걸기</button>
            ${h.sellLast ? '<button class="btn sm" id="hSell">추가분 정리 지정가</button>' : ''}
            <button class="btn sm ghost" id="hBE">손익분기에 전량 정리 걸기</button>
          </div>`;
        $('#hAdd').onclick = placeHelperAdd;
        if ($('#hSell')) $('#hSell').onclick = placeHelperSell;
        $('#hBE').onclick = placeBE;
      }
    }
    // 경고
    const wc = $('#warnCard');
    if (wc) {
      const w = warnings();
      const ic = { bad: '🔴', warn: '🟠', ok: '🟢', info: 'ℹ️' };
      wc.innerHTML = `<b>🧭 지금 장 점검</b>${w.length ? `<ul class="warn">${w.map((x) => `<li class="${x.lv}">${ic[x.lv]} ${esc(x.m)}</li>`).join('')}</ul>` : '<p class="muted small">분석 자료를 불러오는 중…</p>'}
        <p class="muted small">정해진 기준으로 붙인 참고 표시입니다(예측 아님).</p>`;
    }
    // 주문 목록
    const ol = $('#ordersList');
    if (ol) {
      ol.innerHTML = `<b>📌 걸어 둔 지정가 ${a.orders.length}개</b>` + (a.orders.length ? `<ul class="orders">${a.orders.map((o) => `<li><span class="${o.side === 'buy' ? 'up' : 'dn'}">${o.side === 'buy' ? '매수' : '매도'}</span> ${esc(o.label || '')} ${qf(o.qty)} @ <b>${px(o.price)}</b> <button class="mini" data-cancel="${o.id}">취소</button></li>`).join('')}</ul>` : '<p class="muted small">없음</p>');
      ol.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => { Engine.cancelOrder(acc(), b.dataset.cancel); save(true); updateTrade(); });
    }
    // 주문 버튼 상태
    const pos = a.pos;
    const bl = $('#bLong'), bs = $('#bShort');
    if (bl) {
      bl.textContent = pos ? (pos.side === 'long' ? '시장가 추매(롱)' : '롱 불가(숏 보유 중)') : '시장가 롱 진입';
      bs.textContent = pos ? (pos.side === 'short' ? '시장가 추매(숏)' : '숏 불가(롱 보유 중)') : '시장가 숏 진입';
      bl.disabled = !!(pos && pos.side !== 'long'); bs.disabled = !!(pos && pos.side !== 'short');
      $('#bLastOut').disabled = !(pos && pos.lots.length > 1);
      $('#bHalf').disabled = !pos;
      $('#bClose').disabled = !pos;
    }
  }

  function renderOrderCard() {
    const el = $('#orderCard'); if (!el) return;
    el.innerHTML = `<b>🛒 주문</b>
      <div class="row gap wrap" style="margin-top:6px">
        <label class="fld">수량(${coin()})<input id="qty" type="number" inputmode="decimal" step="0.0001" min="0"></label>
        <label class="fld">지정가 가격<input id="lpx" type="number" inputmode="decimal" step="0.1" min="0"></label>
      </div>
      <div class="row gap wrap qbtns">
        <button class="mini" data-q="split">1/${S.s.split} 비중</button>
        <button class="mini" data-q="base">기본 물량만큼</button>
        <button class="mini" data-q="dbl">마지막 차수 2배</button>
        <button class="mini" data-p="now">지금 가격</button>
        <button class="mini" data-p="-1">−${S.s.step}%</button>
        <button class="mini" data-p="+1">+${S.s.step}%</button>
      </div>
      <div class="grid2">
        <button class="btn long" id="bLong">시장가 롱 진입</button>
        <button class="btn short" id="bShort">시장가 숏 진입</button>
        <button class="btn ghost" id="bLimL">지정가 매수(롱 진입·추매)</button>
        <button class="btn ghost" id="bLimS">지정가 매도(숏 진입·추매)</button>
        <button class="btn warn" id="bLastOut">추가분만 정리(시장가)</button>
        <button class="btn warn" id="bHalf">부분 손절(절반, 시장가)</button>
        <button class="btn dark" id="bClose">전량 정리(시장가)</button>
      </div>`;
    const h0 = helper();
    if (h0 && h0.flat) $('#qty').value = h0.qty.toFixed(4);
    else if (acc().pos) $('#qty').value = acc().pos.lots[0].qty.toFixed(4);
    $('#lpx').value = R.price ? R.price.toFixed(1) : '';
    el.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => {
      const a = acc(), p = R.price; if (!p) return;
      let q = a.cash / S.s.split * S.s.lev / p;
      if (b.dataset.q === 'base' && a.pos) q = a.pos.lots[0].qty;
      if (b.dataset.q === 'dbl' && a.pos) q = a.pos.lots[a.pos.lots.length - 1].qty * 2;
      $('#qty').value = q.toFixed(4);
    });
    el.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => {
      const p = R.price; if (!p) return;
      const k = b.dataset.p;
      const base = +$('#lpx').value || p;
      $('#lpx').value = (k === 'now' ? p : base * (1 + (+k) * S.s.step / 100)).toFixed(1);
    });
    $('#bLong').onclick = () => { if (!R.price) return toast('시세를 기다리는 중'); marketAdd('long'); };
    $('#bShort').onclick = () => { if (!R.price) return toast('시세를 기다리는 중'); marketAdd('short'); };
    $('#bLimL').onclick = () => limitAdd('long');
    $('#bLimS').onclick = () => limitAdd('short');
    $('#bLastOut').onclick = () => after(Engine.reduceLast(acc(), R.price, opts('시장가')), '추가분만 정리했습니다');
    $('#bHalf').onclick = () => {
      const a = acc(); if (!a.pos) return;
      after(Engine.reduce(a, Engine.qtyOf(a.pos) / 2, R.price, { ...opts('부분 손절'), label: '부분 손절(절반)' }), '절반을 정리했습니다. 청산가가 멀어졌는지 확인하세요');
    };
    $('#bClose').onclick = () => { if (confirm('전량 정리할까요?')) after(Engine.closeAll(acc(), R.price, opts('시장가')), '전량 정리했습니다'); };
  }

  function switchMode(m) {
    if (S.mode === m) return;
    S.mode = m; save(true);
    R.price = 0;
    if (m === 'live') startLive(); else { stopAll(); R.conn = 'replay'; R.candles = []; R.c15 = []; R.c1h = []; R.rp = null; }
    renderTrade();
  }
  function restart() { if (S.mode === 'live') startLive(); else if (R.rp && R.rp.start) startReplay(R.rp.start); renderTrade(); }

  // ---------- 화면: 기록 ----------
  function renderRec() {
    const which = S.recMode || S.mode;
    const a = which === 'replay' ? S.replay : S.live;
    const rs = a.rounds;
    const wins = rs.filter((r) => r.net > 0).length;
    const tot = rs.reduce((x, r) => x + r.net, 0);
    const avgAdds = rs.length ? rs.reduce((x, r) => x + (r.adds - 1), 0) / rs.length : 0;
    const worst = rs.length ? Math.min(...rs.map((r) => r.minPnl / a.seed * 100)) : 0;
    const best = rs.length ? Math.max(...rs.map((r) => r.pctSeed)) : 0;
    const stops = rs.filter((r) => r.reason).length;
    view.innerHTML = `
      <div class="seg" id="recSeg"><button data-m="live" class="${which === 'live' ? 'on' : ''}">실시간 계좌</button><button data-m="replay" class="${which === 'replay' ? 'on' : ''}">과거 재생 계좌</button></div>
      <div class="card">
        <b>📊 연습 성적</b>
        <div class="grid3">
          <div><span>판 수</span><b>${rs.length}</b></div>
          <div><span>이긴 판</span><b>${rs.length ? (wins / rs.length * 100).toFixed(0) : 0}%</b></div>
          <div><span>합계</span><b class="${cls(tot)}">${sgn(tot)}</b></div>
          <div><span>평균 추매</span><b>${avgAdds.toFixed(1)}회</b></div>
          <div><span>최고 판</span><b class="up">${pct(best, 1)}</b></div>
          <div><span>판 중 최대 손실</span><b class="dn">${pct(worst, 1)}</b></div>
        </div>
        <p class="muted small">손절·청산으로 끝난 판 ${stops}개 · 지금 지갑 ${usd(a.cash)} (시드 ${usd(a.seed, 0)})</p>
        ${worst < -10 ? '<p class="warnline">🔴 한 판에 시드의 10% 넘게 잃었던 적이 있습니다. 분할 비중(1/N)·추매 한도·판 손절을 다시 정해 보세요.</p>' : ''}
      </div>
      <div class="card"><b>🗂️ 판 기록</b>${rs.length ? rs.map((r, i) => `
        <details class="round"><summary><span class="${r.side === 'long' ? 'up' : 'dn'}">${r.side === 'long' ? '롱' : '숏'}</span> ${tstr(r.openedAt)}→${tstr(r.closedAt)} · 추매 ${r.adds - 1}회 · <b class="${cls(r.net)}">${sgn(r.net)} (${pct(r.pctSeed, 1)})</b>${r.reason ? ` · <span class="dn">${esc(r.reason)}</span>` : ''}</summary>
          <p class="muted small">실현 ${sgn(r.realized)} · 수수료 ${usd(r.fees)} · 판 중 최저 ${sgn(r.minPnl)} · 최대 차수 ${r.maxLots}</p>
          <table class="lots"><tr><th>시각</th><th>내용</th><th>가격</th><th>수량</th><th>손익</th></tr>
          ${r.fills.map((f) => `<tr><td>${tstr(f.t)}</td><td>${esc(f.type)}<span class="muted small"> ${esc(f.kind || '')}</span></td><td>${px(f.price)}</td><td>${qf(f.qty)}</td><td class="${cls(f.pnl)}">${f.pnl ? sgn(f.pnl) : ''}</td></tr>`).join('')}</table>
        </details>`).join('') : '<p class="muted">아직 끝난 판이 없습니다.</p>'}</div>
      <div class="card"><b>🧰 관리</b>
        <div class="row wrap gap">
          <button class="btn sm ghost" id="exp">백업 저장</button>
          <label class="btn sm ghost">백업 불러오기<input type="file" id="imp" accept="application/json" hidden></label>
          <button class="btn sm warn" id="reset">이 계좌 새로 시작</button>
        </div>
        <p class="muted small">기록은 이 폰(브라우저)에만 저장됩니다. 폰을 바꾸면 백업 파일로 옮기세요.</p>
      </div>`;
    view.querySelectorAll('#recSeg button').forEach((b) => b.onclick = () => { S.recMode = b.dataset.m; save(); renderRec(); });
    $('#exp').onclick = () => {
      const blob = new Blob([JSON.stringify(S)], { type: 'application/json' });
      const u = URL.createObjectURL(blob); const l = document.createElement('a');
      l.href = u; l.download = `순환매연습_백업_${new Date().toISOString().slice(0, 10)}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 3000);
    };
    $('#imp').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const j = JSON.parse(await f.text()); if (!j.s || !j.live) throw new Error(); S = j; S.s = { ...DEF, ...S.s }; save(true); toast('백업을 불러왔습니다'); renderRec(); } catch (er) { toast('백업 파일이 아닙니다'); }
    };
    $('#reset').onclick = () => {
      if (!confirm(`${which === 'replay' ? '과거 재생' : '실시간'} 계좌를 시드 ${usd(S.s.seed, 0)}로 새로 시작할까요? 판 기록도 지워집니다.`)) return;
      S[which] = Engine.newAccount(S.s.seed); save(true); toast('새로 시작했습니다'); renderRec();
    };
  }

  // ---------- 화면: 설정 ----------
  function renderSet() {
    const s = S.s;
    const f = (k, label, step, help, min = 0) => `<label class="set"><span>${label}<small>${help}</small></span><input type="number" data-k="${k}" value="${s[k]}" step="${step}" min="${min}" inputmode="decimal"></label>`;
    view.innerHTML = `
      <div class="card"><b>⚙️ 연습 규칙</b>
        ${f('seed', '시드(USDT)', 100, '계좌를 새로 시작할 때 적용')}
        ${f('lev', '레버리지(배)', 1, '블로그 표: 1천만원 이하 초보 10~15배', 1)}
        ${f('split', '분할 수(1/N)', 1, '1차 진입 = 지갑의 1/N을 증거금으로', 1)}
        ${f('step', '추매 간격(%)', 0.1, '마지막 차수보다 이만큼 빠지면 다음 추매')}
        ${f('tp', '추가분 정리 목표(%)', 0.1, '추매한 차수 가격보다 이만큼 반등하면 그 분만 정리')}
        <label class="set"><span>추매 수량 방식<small>같은 수량이 기본(물타기·순환매는 같은 비중 권장)</small></span>
          <select data-k="addMode"><option value="same" ${s.addMode === 'same' ? 'selected' : ''}>같은 수량</option><option value="amount" ${s.addMode === 'amount' ? 'selected' : ''}>같은 금액</option><option value="double" ${s.addMode === 'double' ? 'selected' : ''}>직전의 2배(위험)</option></select></label>
        ${f('maxAdds', '추매 한도(회)', 1, '넘으면 빨간 경고', 0)}
        ${f('stopPct', '판 손절(시드의 %)', 1, '이번 판 손실이 이만큼이면 손절', 0)}
        <label class="set"><span>판 손절 자동 실행<small>끄면 경고만</small></span><input type="checkbox" data-k="autoStop" ${s.autoStop ? 'checked' : ''}></label>
        ${f('takerFee', '시장가 수수료(%)', 0.01, 'OKX 기본 약 0.05%')}
        ${f('makerFee', '지정가 수수료(%)', 0.01, 'OKX 기본 약 0.02%')}
      </div>
      <div class="card"><b>ℹ️ 안내</b>
        <ul class="small">
          <li>시세는 OKX 무기한 선물 공개 데이터(실시간 웹소켓, 끊기면 2초마다 갱신)입니다. 펀딩비는 계산하지 않습니다.</li>
          <li>청산가는 교차 증거금(지갑 전체) 기준 대략 값입니다.</li>
          <li>자동 주문·거래소 연결은 없습니다. 연습 기록은 이 폰에만 저장됩니다.</li>
        </ul>
        <p class="muted small">버전 <span id="ver"></span></p>${updButton(VERSION)}
      </div>`;
    view.querySelectorAll('[data-k]').forEach((el) => el.onchange = () => {
      const k = el.dataset.k;
      S.s[k] = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
      if (k === 'lev') S.s.lev = Math.min(100, Math.max(1, S.s.lev));
      if (k === 'split') S.s.split = Math.max(1, Math.round(S.s.split));
      save(true); toast('저장했습니다');
    });
    $('#ver').textContent = VERSION;
  }

  // ---------- 라우팅 ----------
  const VERSION = '1.1.0';
  // 비교 화면에서 '이 장면 직접 연습하기': 과거 재생으로 그 시각을 연다
  const cmpCtx = {
    S: () => S,
    save: () => save(true),
    practice: (t) => { S.mode = 'replay'; save(true); location.hash = '#/'; setTimeout(() => startReplay(Math.floor(t / 60000) * 60000), 50); }
  };
  function render() {
    const r = route();
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === r));
    $('#title').textContent = { trade: '순환매 연습', rec: '연습 기록', study: '순환매 공부', set: '설정', cmp: '위기 대응 비교' }[r];
    if (r === 'trade') renderTrade();
    else if (r === 'rec') renderRec();
    else if (r === 'study') view.innerHTML = Study.html();
    else if (r === 'cmp') Compare.draw(cmpCtx);
    else renderSet();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);
  window.addEventListener('resize', () => drawChart(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(true); });
  setInterval(() => save(), 10000);

  if (S.mode === 'live') startLive(); else R.conn = 'replay';
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__crot = { S: () => S, R, Engine };
})();
