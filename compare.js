// ⚖️ 위기 대응 비교 화면: 과거 급락(롱)·급등(숏) 장면에서 7가지 대응을 같은 조건으로 돌려 결과 비교
const Compare = (() => {
  const st = { h4: {}, last: null, batch: null, busy: false, msg: '' };
  const $ = (q, el = document) => el.querySelector(q);
  const pct = (v, d = 1) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%';
  const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'dn' : '');
  const tstr = (t) => { const d = new Date(t); return `${d.getFullYear() % 100}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function params(ctx) {
    const s = ctx.S().s, c = ctx.S().cmp || {};
    return {
      side: c.side || 'long', seed: s.seed, marginPct: c.marginPct ?? 10, lev: c.lev ?? 20, trig: c.trig ?? 50,
      hedgeRel: c.hedgeRel ?? 2, marginAdds: c.marginAdds ?? 2, fee: s.takerFee, step: s.step, tp: s.tp, maxAdds: s.maxAdds
    };
  }

  async function scenes(ctx, P) {
    const inst = ctx.S().s.inst;
    if (!st.h4[inst]) { st.msg = '지난 200일 4시간봉에서 급락·급등 장면 찾는 중…'; draw(ctx); st.h4[inst] = await Feed.historyBars(inst, '4H', 12); }
    const move = P.trig / 100 / P.lev * 100; // 위기 신호까지의 가격 거리(%)
    let list = Crisis.findScenes(st.h4[inst], P.side, move * 1.1);
    if (list.length < 3) list = Crisis.findScenes(st.h4[inst], P.side, move * 0.8);
    return list;
  }

  async function loadScene(ctx, P, t, fromPeak) {
    const inst = ctx.S().s.inst;
    const start = fromPeak ? t - 2 * 3600000 : t;
    const m1 = await Feed.history1m(inst, start, 1560);
    if (m1.length < 400) throw new Error('이 시간대 1분봉 자료가 부족합니다');
    const e = fromPeak ? Crisis.entryIndex(m1, P.side, 360) : 0;
    return { m1, e, start };
  }

  function sceneMove(m1, e, side) {
    const p0 = m1[e].o;
    const ext = side === 'long' ? Math.min(...m1.slice(e).map((c) => c.l)) : Math.max(...m1.slice(e).map((c) => c.h));
    return (ext / p0 - 1) * 100;
  }

  async function runOne(ctx, mode) {
    if (st.busy) return;
    st.busy = true; st.batch = null;
    const P = params(ctx);
    try {
      let sc;
      if (mode === 'pick') {
        const v = $('#cmpAt').value; if (!v) throw new Error('시각을 고르세요');
        st.msg = '1분봉 불러오는 중…'; draw(ctx);
        sc = await loadScene(ctx, P, new Date(v).getTime(), false);
      } else {
        const list = await scenes(ctx, P);
        if (!list.length) throw new Error('지난 200일에 조건에 맞는 장면이 없습니다. 위기 신호 %를 낮춰 보세요');
        const pick = list[Math.floor(Math.random() * list.length)];
        st.msg = `${tstr(pick.t)} 장면(${P.side === 'long' ? '하락' : '상승'} ${pick.move.toFixed(1)}%) 1분봉 불러오는 중…`; draw(ctx);
        sc = await loadScene(ctx, P, pick.t, true);
      }
      const res = Crisis.runAll(sc.m1, sc.e, P).sort((a, b) => b.final - a.final);
      st.last = { P, sc, res, move: sceneMove(sc.m1, sc.e, P.side) };
      st.msg = '';
    } catch (e) { st.msg = '⚠️ ' + e.message; }
    st.busy = false; draw(ctx);
  }

  async function runBatch(ctx, n) {
    if (st.busy) return;
    st.busy = true; st.last = null;
    const P = params(ctx);
    try {
      const list = await scenes(ctx, P);
      if (!list.length) throw new Error('조건에 맞는 장면이 없습니다');
      const picks = list.slice().sort(() => Math.random() - 0.5).slice(0, n);
      const agg = Crisis.METHODS.map((m) => ({ ...m, sum: 0, worst: 0, liq: 0, be: 0, best: -1e9, low: 1e9, n: 0 }));
      const scenesDone = [];
      for (let i = 0; i < picks.length; i++) {
        st.msg = `장면 ${i + 1}/${picks.length} 불러와 계산하는 중… (${tstr(picks[i].t)})`; draw(ctx);
        const sc = await loadScene(ctx, P, picks[i].t, true);
        const res = Crisis.runAll(sc.m1, sc.e, P);
        res.forEach((r, k) => {
          const a = agg[k]; a.n += 1; a.sum += r.pct; a.worst = Math.min(a.worst, r.worstPct); a.liq += r.liq ? 1 : 0;
          a.be += r.reason === '본전 탈출' ? 1 : 0; a.best = Math.max(a.best, r.pct); a.low = Math.min(a.low, r.pct);
        });
        scenesDone.push({ t: sc.m1[sc.e].t, move: sceneMove(sc.m1, sc.e, P.side), top: res.slice().sort((a, b) => b.final - a.final)[0].name });
      }
      agg.forEach((a) => { a.avg = a.sum / Math.max(1, a.n); });
      st.batch = { P, agg: agg.sort((a, b) => b.avg - a.avg), scenes: scenesDone };
      st.msg = '';
    } catch (e) { st.msg = '⚠️ ' + e.message; }
    st.busy = false; draw(ctx);
  }

  function lineChart(cv, series, opts) {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const all = series.flatMap((s) => s.pts.map((p) => p.v)).concat(opts.hlines ? opts.hlines.map((h) => h.v) : []);
    let lo = Math.min(...all), hi = Math.max(...all); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const t0 = opts.t0, t1 = opts.t1, padR = 58, plotW = W - padR, plotH = H - 16;
    const top = 8;
    const X = (t) => (t - t0) / (t1 - t0 || 1) * plotW, Y = (v) => top + (plotH - top) - (v - lo) / (hi - lo) * (plotH - top);
    const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    g.font = '10px sans-serif'; g.strokeStyle = css('--line'); g.fillStyle = css('--muted');
    for (let i = 0; i <= 3; i++) { const v = lo + (hi - lo) * i / 3, y = Y(v); g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.fillText(opts.fmt(v), plotW + 4, y + 3); }
    for (const h of opts.hlines || []) { g.strokeStyle = h.color; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, Y(h.v)); g.lineTo(plotW, Y(h.v)); g.stroke(); g.setLineDash([]); g.fillStyle = h.color; g.fillText(h.label, 4, Y(h.v) - 3); }
    for (const s of series) {
      g.strokeStyle = s.color; g.lineWidth = s.w || 1.6; g.beginPath();
      s.pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v)))); g.stroke();
    }
    g.fillStyle = css('--muted');
    [t0, (t0 + t1) / 2, t1].forEach((t, i) => g.fillText(tstr(t).slice(3), Math.min(plotW - 60, X(t) - (i ? 30 : 0)), H - 3));
  }

  function draw(ctx) {
    const view = $('#view'); if (!view || !location.hash.startsWith('#/c')) return;
    const S = ctx.S(), P = params(ctx), c = S.cmp || {};
    const move = P.trig / 100 / P.lev * 100;
    const def = new Date((c.at || Date.now() - 7 * 86400000) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const f = (k, label, val, step, help) => `<label class="set"><span>${label}<small>${help}</small></span><input type="number" data-c="${k}" value="${val}" step="${step}" min="0" inputmode="decimal"></label>`;
    view.innerHTML = `
      <div class="card"><b>⚖️ 위기 대응 비교</b>
        <p class="small">과거에 실제로 있었던 <b>급락(롱이 물리는 장면)</b>이나 <b>급등(숏이 물리는 장면)</b>을 골라, 고점(저점) 근처에서 진입했다고 가정하고 7가지 대응을 <b>같은 시각·같은 가격·같은 크기</b>로 자동 실행합니다. 어느 방법이 손실을 덜 냈는지, 가장 크게 밀렸을 때 얼마나 위험했는지 비교합니다.</p>
        <p class="muted small">격리 증거금 · 1분봉을 4번 나눠 계산 · 장면 뒤 약 24시간까지(중간에 본전이 되면 정리). 한 장면 결과로 결론 내지 말고 '장면 5개 평균'으로 확인하세요.</p>
      </div>
      <div class="card"><b>🎯 조건</b>
        <div class="seg" id="cmpSide" style="margin:8px 0"><button data-s="long" class="${P.side === 'long' ? 'on' : ''}">🟢 롱 (급락 장면)</button><button data-s="short" class="${P.side === 'short' ? 'on' : ''}">🔴 숏 (급등 장면)</button></div>
        ${f('marginPct', '진입 증거금(시드의 %)', P.marginPct, 1, `시드 $${P.seed.toLocaleString()}의 ${P.marginPct}% = $${(P.seed * P.marginPct / 100).toLocaleString()}`)}
        ${f('lev', '레버리지(배)', P.lev, 1, '격리 청산가 ≈ 진입가에서 약 ' + (100 / P.lev).toFixed(1) + '%')}
        ${f('trig', '위기 신호(증거금 대비 손실 %)', P.trig, 5, `가격이 진입가에서 ${move.toFixed(1)}% 밀리면 대응 시작`)}
        ${f('hedgeRel', '헤지 풀기(되돌림 %)', P.hedgeRel, 0.5, '가장 밀린 가격에서 이만큼 되돌아오면 헤지 정리')}
        ${f('marginAdds', '증거금 추가 횟수', P.marginAdds, 1, '청산가 1.5% 앞에서 처음 증거금만큼 추가')}
        <p class="muted small">순환매·물타기는 설정 탭 값 사용: 추매 간격 ${P.step}% · 정리 목표 ${P.tp}% · 추매 한도 ${P.maxAdds}회 · 수수료 ${P.fee}%</p>
        <div class="grid2">
          <button class="btn" id="cmpRand" ${st.busy ? 'disabled' : ''}>🎲 ${P.side === 'long' ? '급락' : '급등'} 장면 찾아 비교</button>
          <button class="btn dark" id="cmpBatch" ${st.busy ? 'disabled' : ''}>📊 장면 5개 평균 비교</button>
        </div>
        <div class="row wrap gap" style="margin-top:8px">
          <input type="datetime-local" id="cmpAt" value="${def}">
          <button class="btn sm ghost" id="cmpPick" ${st.busy ? 'disabled' : ''}>이 시각에 진입했다면</button>
        </div>
        ${st.msg ? `<p class="small" style="margin-top:8px">${esc(st.msg)}</p>` : ''}
      </div>
      <div id="cmpOut"></div>`;
    view.querySelectorAll('#cmpSide button').forEach((b) => b.onclick = () => { S.cmp = { ...(S.cmp || {}), side: b.dataset.s }; ctx.save(); draw(ctx); });
    view.querySelectorAll('[data-c]').forEach((el) => el.onchange = () => { S.cmp = { ...(S.cmp || {}), [el.dataset.c]: +el.value }; ctx.save(); draw(ctx); });
    $('#cmpRand').onclick = () => runOne(ctx, 'rand');
    $('#cmpPick').onclick = () => { S.cmp = { ...(S.cmp || {}), at: new Date($('#cmpAt').value).getTime() }; ctx.save(); runOne(ctx, 'pick'); };
    $('#cmpBatch').onclick = () => runBatch(ctx, 5);
    if (st.last) drawResult(ctx);
    if (st.batch) drawBatch();
  }

  function drawResult(ctx) {
    const { P, sc, res, move } = st.last, out = $('#cmpOut');
    const m1 = sc.m1, e = sc.e, entry = m1[e];
    const end = Math.max(...res.map((r) => r.exitT));
    const best = res[0], hold = res.find((r) => r.id === 'hold');
    out.innerHTML = `
      <div class="card"><b>📍 장면</b>
        <p class="small">${P.side === 'long' ? '🟢 롱' : '🔴 숏'} 진입 <b>${tstr(entry.t)}</b> @ <b>${entry.o.toLocaleString()}</b> · 이후 가장 ${P.side === 'long' ? '낮은' : '높은'} 곳 <b class="${cls(move)}">${pct(move, 2)}</b> · 위기 신호 ${res[0].trigP.toLocaleString(undefined, { maximumFractionDigits: 1 })}</p>
        <canvas id="cvP" class="chart" style="height:180px"></canvas>
        <p class="muted small">가격 · 노란 선 진입가 · 주황 선 위기 신호</p>
        <canvas id="cvE" class="chart" style="height:200px"></canvas>
        <div class="legend">${res.map((r) => `<span style="color:${r.color}">■ ${esc(r.name.replace(/\(.*\)/, ''))}</span>`).join('')}</div>
        <p class="muted small">방법별 계좌 손익(시드 대비 $) 흐름</p>
        <button class="btn sm ghost" id="cmpPractice">⏪ 이 장면 직접 연습하기</button>
      </div>
      <div class="card"><b>🏁 결과 (손실 적은 순)</b>
        <table class="lots"><tr><th>방법</th><th>최종</th><th>최대 손실</th><th>끝</th></tr>
        ${res.map((r, i) => `<tr><td>${i + 1}. <span style="color:${r.color}">■</span> ${esc(r.name)}</td><td class="${cls(r.pct)}"><b>${pct(r.pct, 2)}</b></td><td class="dn">${pct(r.worstPct, 2)}</td><td class="small">${r.liq ? '⚠️ 청산' : esc(r.reason)}${!r.acts && r.id !== 'hold' ? ' · 행동 없음' : ''}</td></tr>`).join('')}</table>
        <p class="small" style="margin-top:8px">이 장면에서 손실이 가장 적은 방법: <b>${esc(best.name)}</b>(${pct(best.pct, 2)}). 버티기는 ${pct(hold.pct, 2)}${hold.liq ? ', 청산' : ''}. %는 시드 대비입니다.</p>
      </div>
      ${res.map((r) => `<details class="card study"><summary><span style="color:${r.color}">■</span> ${esc(r.name)} — ${pct(r.pct, 2)}</summary><div class="body"><p class="note">${esc(Crisis.METHODS.find((m) => m.id === r.id).rule)}</p>
        <ul class="small">${r.log.map((l) => `<li>${tstr(l.t)} ${esc(l.m)}</li>`).join('')}</ul></div></details>`).join('')}`;
    const pts = [];
    for (let i = Math.max(0, e - 120); i < m1.length && m1[i].t <= end + 3600000; i += 3) pts.push({ t: m1[i].t, v: m1[i].c });
    lineChart($('#cvP'), [{ pts, color: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(), w: 1.3 }],
      { t0: pts[0].t, t1: pts[pts.length - 1].t, fmt: (v) => v.toLocaleString(undefined, { maximumFractionDigits: 0 }), hlines: [{ v: entry.o, color: '#C99A1A', label: '진입' }, { v: res[0].trigP, color: '#E07A1F', label: '위기 신호' }] });
    lineChart($('#cvE'), res.map((r) => ({ pts: r.curve, color: r.color })), { t0: entry.t, t1: end, fmt: (v) => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(0), hlines: [{ v: 0, color: '#8A93A8', label: '본전' }] });
    $('#cmpPractice').onclick = () => ctx.practice(entry.t - 3600000);
  }

  function drawBatch() {
    const { P, agg, scenes } = st.batch, out = $('#cmpOut');
    out.innerHTML = `
      <div class="card"><b>📊 장면 ${scenes.length}개 평균 (손실 적은 순)</b>${scenes.length < 5 ? '<p class="muted small">조건에 맞는 장면이 '+scenes.length+'개뿐입니다. 위기 신호 %를 낮추거나 레버리지를 올리면 장면이 늘어납니다.</p>' : ''}
        <table class="lots"><tr><th>방법</th><th>평균</th><th>최고~최저</th><th>최대 손실</th><th>청산</th><th>본전</th></tr>
        ${agg.map((a) => `<tr><td><span style="color:${a.color}">■</span> ${esc(a.name)}</td><td class="${cls(a.avg)}"><b>${pct(a.avg, 2)}</b></td><td class="small">${pct(a.best, 1)} ~ ${pct(a.low, 1)}</td><td class="dn">${pct(a.worst, 1)}</td><td>${a.liq}</td><td>${a.be}</td></tr>`).join('')}</table>
        <p class="small" style="margin-top:8px">평균 손실이 가장 적은 방법: <b>${esc(agg[0].name)}</b>. 평균이 좋아도 '최대 손실'이 크거나 청산이 있으면 실전에서 버티기 어렵습니다.</p>
        <p class="muted small">${P.side === 'long' ? '롱·급락' : '숏·급등'} · 증거금 시드의 ${P.marginPct}% · ${P.lev}배 · 위기 신호 −${P.trig}%</p>
      </div>
      <div class="card"><b>🗂️ 쓴 장면</b><ul class="small">${scenes.map((s) => `<li>${tstr(s.t)} · ${pct(s.move, 1)} · 1위 ${esc(s.top)}</li>`).join('')}</ul></div>`;
  }

  return { draw };
})();
