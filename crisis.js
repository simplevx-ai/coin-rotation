// 위기 대응 비교: 같은 과거 1분봉에서 7가지 대응 방법을 똑같은 조건으로 자동 실행해 결과를 비교한다.
// 모든 방법이 같은 시각·같은 가격·같은 크기로 진입하고(격리 증거금), 정해진 규칙대로만 움직인다.
const Crisis = (() => {
  const MMR = 0.005;

  const METHODS = [
    { id: 'hold', name: '버티기(아무것도 안 함)', color: '#8A93A8', rule: '아무 대응도 하지 않습니다. 손실이 본전으로 돌아오면 정리하고, 청산가에 닿으면 청산됩니다. 비교 기준입니다.' },
    { id: 'stop', name: '전량 손절', color: '#D64545', rule: '위기 신호 가격(증거금 대비 손실 %)에 닿으면 바로 전부 정리하고 끝냅니다.' },
    { id: 'partial', name: '부분 손절', color: '#E07A1F', rule: '위기 신호에서 절반을 정리하고, 그 거리의 1.6배만큼 더 밀리면 나머지도 정리합니다. 중간에 본전으로 돌아오면 정리.' },
    { id: 'hedge', name: '헤지(반대 포지션)', color: '#7B4FD6', rule: '위기 신호에서 같은 수량의 반대 포지션을 엽니다. 가장 밀린 가격에서 정한 % 만큼 되돌아오면 헤지를 풀고, 다시 헤지 가격으로 오면 또 겁니다(최대 3번). 전체 손익이 본전이면 모두 정리.' },
    { id: 'margin', name: '증거금 추가', color: '#1C60D6', rule: '청산가까지 1.5% 안으로 오면 처음 증거금만큼 더 넣습니다(정한 횟수까지). 수량은 그대로, 청산가만 멀어집니다.' },
    { id: 'rotation', name: '순환매', color: '#1F9D63', rule: '진입 뒤 마지막 차수보다 추매 간격만큼 빠질 때마다 처음과 같은 수량을 추매하고, 그 차수 가격보다 정리 목표만큼 오르면 그 분만 정리합니다(추매 한도까지). 본전이면 전량 정리.' },
    { id: 'avg', name: '물타기', color: '#B8860B', rule: '추매 간격만큼 빠질 때마다 같은 수량을 추매만 합니다(정리 없음, 한도까지). 손익분기에 오면 전량 정리.' }
  ];

  function liqPrice(L) {
    if (!L || !L.q) return 0;
    return L.side === 'long' ? (L.a * L.q - L.m) / (L.q * (1 - MMR)) : (L.m + L.a * L.q) / (L.q * (1 + MMR));
  }
  const dirOf = (L) => (L.side === 'long' ? 1 : -1);
  const unreal = (L, p) => (L && L.q ? dirOf(L) * (p - L.a) * L.q : 0);

  function run(m1, e, P, mid) {
    const fee = P.fee / 100, lev = P.lev, d = P.side === 'long' ? 1 : -1;
    const S = { wallet: P.seed, legs: [], log: [], liq: false, crisis: false, done: false, reason: '', exitT: 0, curve: [], worst: 0, acts: 0 };
    const entryP = m1[e].o, t0 = m1[e].t;
    const M0 = P.seed * P.marginPct / 100, q0 = M0 * lev / entryP;
    const trigMove = P.trig / 100 / lev;
    const trigP = entryP * (1 - d * trigMove);
    const passed = (p, level) => (d > 0 ? p <= level : p >= level);
    const say = (t, m) => { S.log.push({ t, m }); S.acts += 1; };

    const openLeg = (side, q, p, t, label) => {
      const m = q * p / lev, f = q * p * fee;
      if (S.wallet < m + f) { if (label) S.log.push({ t, m: label + ' 못 함(지갑 부족)' }); return null; }
      S.wallet -= m + f;
      const L = { side, q, a: p, m };
      S.legs.push(L);
      return L;
    };
    const addTo = (L, q, p) => {
      const m = q * p / lev, f = q * p * fee;
      if (S.wallet < m + f) return false;
      S.wallet -= m + f;
      L.a = (L.a * L.q + p * q) / (L.q + q); L.q += q; L.m += m;
      return true;
    };
    const closePart = (L, q, p) => {
      q = Math.min(q, L.q);
      const pnl = dirOf(L) * (p - L.a) * q, rel = L.m * q / L.q, f = q * p * fee;
      S.wallet += rel + pnl - f; L.m -= rel; L.q -= q;
      if (L.q < 1e-12) S.legs = S.legs.filter((x) => x !== L);
      return pnl;
    };
    const closeAll = (p) => { for (const L of S.legs.slice()) closePart(L, L.q, p); };
    const equity = (p) => S.wallet + S.legs.reduce((s, L) => s + L.m + unreal(L, p), 0);

    const main = openLeg(P.side, q0, entryP, t0);
    S.log.push({ t: t0, m: `${P.side === 'long' ? '롱' : '숏'} 진입 ${q0.toFixed(4)} @ ${entryP.toFixed(1)} (증거금 $${M0.toFixed(0)})` });
    // 방법별 상태
    const st = { hedge: null, hedgeN: 0, ext: 0, rehedgeAt: 0, adds: 0, marginAdds: 0, partialDone: 0, lots: [{ p: entryP, q: q0 }] };

    let p = entryP, t = t0;
    for (let i = e; i < m1.length && !S.done; i++) {
      const c = m1[i];
      const ticks = c.c >= c.o ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c];
      for (let k = 0; k < 4 && !S.done; k++) {
        p = ticks[k]; t = c.t + k * 15000;
        // 1) 청산 확인(다리마다)
        for (const L of S.legs.slice()) {
          const lp = liqPrice(L);
          if (lp > 0 && (L.side === 'long' ? p <= lp : p >= lp)) {
            S.legs = S.legs.filter((x) => x !== L);
            S.liq = true;
            S.log.push({ t, m: `⚠️ ${L === main ? '본 포지션' : '헤지'} 강제 청산 @ ${p.toFixed(1)} (증거금 $${L.m.toFixed(0)} 잃음)` });
            if (L === st.hedge) st.hedge = null;
          }
        }
        if (!S.legs.includes(main)) {
          closeAll(p); S.done = true; S.reason = '청산'; S.exitT = t; break;
        }
        // 2) 위기 신호
        if (!S.crisis && passed(p, trigP)) { S.crisis = true; S.log.push({ t, m: `위기 신호 @ ${p.toFixed(1)} (증거금 대비 −${P.trig}%)` }); }
        // 3) 방법별 행동
        if (mid === 'stop' && S.crisis) {
          closeAll(p); say(t, `전량 손절 @ ${p.toFixed(1)}`); S.done = true; S.reason = '손절'; S.exitT = t; break;
        }
        if (mid === 'partial' && S.crisis) {
          if (st.partialDone === 0) { closePart(main, main.q / 2, p); st.partialDone = 1; say(t, `절반 손절 @ ${p.toFixed(1)}`); }
          else if (st.partialDone === 1 && passed(p, entryP * (1 - d * trigMove * 1.6))) { closeAll(p); say(t, `나머지 손절 @ ${p.toFixed(1)}`); S.done = true; S.reason = '손절'; S.exitT = t; break; }
        }
        if (mid === 'hedge') {
          if (st.hedge) {
            st.ext = d > 0 ? Math.min(st.ext, p) : Math.max(st.ext, p);
            if (d > 0 ? p >= st.ext * (1 + P.hedgeRel / 100) : p <= st.ext * (1 - P.hedgeRel / 100)) {
              // 다시 거는 자리: 푼 가격에서 같은 %만큼 다시 밀릴 때
              const pnl = closePart(st.hedge, st.hedge.q, p); st.rehedgeAt = p * (1 - d * P.hedgeRel / 100); st.hedge = null;
              say(t, `헤지 풀기 @ ${p.toFixed(1)} (헤지 손익 ${pnl >= 0 ? '+' : '−'}$${Math.abs(pnl).toFixed(0)})`);
            }
          } else if (st.hedgeN < 3 && (S.crisis && (st.hedgeN === 0 ? true : passed(p, st.rehedgeAt)))) {
            const L = openLeg(d > 0 ? 'short' : 'long', main.q, p, t, '헤지');
            if (L) { st.hedge = L; st.hedgeN += 1; st.ext = p; say(t, `헤지 ${st.hedgeN}번째 @ ${p.toFixed(1)}`); }
            else st.hedgeN = 3;
          }
        }
        if (mid === 'margin') {
          const lp = liqPrice(main);
          if (lp && Math.abs(p - lp) / p < 0.015 && st.marginAdds < P.marginAdds && S.wallet >= M0) {
            S.wallet -= M0; main.m += M0; st.marginAdds += 1; S.crisis = true;
            say(t, `증거금 추가 ${st.marginAdds}번째 +$${M0.toFixed(0)} → 청산가 ${liqPrice(main).toFixed(1)}`);
          }
        }
        if (mid === 'rotation' || mid === 'avg') {
          const last = st.lots[st.lots.length - 1];
          if (st.lots.length - 1 < P.maxAdds && passed(p, last.p * (1 - d * P.step / 100))) {
            if (addTo(main, q0, p)) { st.lots.push({ p, q: q0 }); S.crisis = true; say(t, `${st.lots.length - 1}번째 추매 @ ${p.toFixed(1)} → 평단 ${main.a.toFixed(1)}`); }
          }
          if (mid === 'rotation' && st.lots.length > 1) {
            const l2 = st.lots[st.lots.length - 1];
            if (d > 0 ? p >= l2.p * (1 + P.tp / 100) : p <= l2.p * (1 - P.tp / 100)) {
              const pnl = closePart(main, l2.q, p); st.lots.pop();
              say(t, `추가분 정리 @ ${p.toFixed(1)} (${pnl >= 0 ? '+' : '−'}$${Math.abs(pnl).toFixed(0)})`);
            }
          }
        }
        // 4) 본전 탈출(위기가 있었던 뒤 전체 손익이 수수료 포함 0 이상)
        const eqNow = equity(p);
        if (S.crisis && S.legs.length) {
          const closeFee = S.legs.reduce((s, L) => s + L.q * p * fee, 0);
          if (eqNow - closeFee >= P.seed) { closeAll(p); say(t, `본전 이상에서 전부 정리 @ ${p.toFixed(1)}`); S.done = true; S.reason = '본전 탈출'; S.exitT = t; break; }
        }
        S.worst = Math.min(S.worst, eqNow - P.seed);
      }
      if (!S.done && (i - e) % 5 === 0) S.curve.push({ t: c.t, v: equity(c.c) - P.seed });
    }
    if (!S.done) { closeAll(p); S.reason = S.crisis ? '기간 끝(마감 정리)' : '기간 끝(위기 없음)'; S.exitT = t; S.log.push({ t, m: `기간 끝, 전부 정리 @ ${p.toFixed(1)}` }); }
    const final = S.wallet - P.seed;
    S.curve.push({ t: S.exitT, v: final });
    S.worst = Math.min(S.worst, final);
    return { id: mid, final, pct: final / P.seed * 100, worst: S.worst, worstPct: S.worst / P.seed * 100, liq: S.liq, reason: S.reason, exitT: S.exitT, acts: S.acts, log: S.log, curve: S.curve, entryP, trigP };
  }

  function runAll(m1, e, P) { return METHODS.map((m) => ({ ...m, ...run(m1, e, P, m.id) })); }

  // 4시간봉 목록에서 '급락(롱)·급등(숏)' 장면 후보 찾기: 고점에서 12시간 안에 minMove% 이상 밀린 곳
  function findScenes(h4, side, minMove) {
    const out = [];
    for (let i = 0; i < h4.length - 3; i++) {
      const c = h4[i];
      const nxt = h4.slice(i, i + 4);
      if (side === 'long') {
        const lo = Math.min(...nxt.map((x) => x.l)), mv = (c.h - lo) / c.h * 100;
        if (mv >= minMove && c.h >= Math.max(...h4.slice(Math.max(0, i - 3), i + 1).map((x) => x.h))) out.push({ t: c.t, move: mv });
      } else {
        const hi = Math.max(...nxt.map((x) => x.h)), mv = (hi - c.l) / c.l * 100;
        if (mv >= minMove && c.l <= Math.min(...h4.slice(Math.max(0, i - 3), i + 1).map((x) => x.l))) out.push({ t: c.t, move: mv });
      }
    }
    // 서로 하루 이상 떨어진 장면만
    const pick = [];
    for (const s of out.sort((a, b) => b.move - a.move)) if (!pick.some((x) => Math.abs(x.t - s.t) < 86400000)) pick.push(s);
    return pick;
  }

  // 장면의 1분봉에서 진입 위치: 앞 6시간 중 가장 높은(롱) / 낮은(숏) 1분봉
  function entryIndex(m1, side, upto) {
    let best = 0;
    for (let i = 1; i < Math.min(upto, m1.length); i++) {
      if (side === 'long' ? m1[i].h > m1[best].h : m1[i].l < m1[best].l) best = i;
    }
    return Math.min(best + 1, m1.length - 1);
  }

  return { METHODS, run, runAll, findScenes, entryIndex, liqPrice };
})();
if (typeof module !== 'undefined') module.exports = Crisis;
