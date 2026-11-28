// 모의 선물 매매 엔진 (교차 증거금, USDT 기준). 순환매 연습용: 진입·추매를 '차수(lot)'로 기록하고
// 정리는 마지막에 넣은 차수부터(LIFO) 줄인다. 손익 계산은 거래소처럼 평단 기준.
const Engine = (() => {
  const MMR = 0.005; // 유지 증거금률(대략)
  const uid = () => Math.random().toString(36).slice(2, 9);

  function newAccount(seed) {
    return { cash: seed, seed, pos: null, orders: [], rounds: [], fills: [], createdAt: Date.now() };
  }

  const qtyOf = (pos) => pos ? pos.lots.reduce((s, l) => s + l.qty, 0) : 0;
  function avgOf(pos) {
    const q = qtyOf(pos);
    return q ? pos.cost / q : 0;
  }
  const dir = (pos) => (pos && pos.side === 'short' ? -1 : 1);

  function unreal(pos, price) {
    if (!pos) return 0;
    return dir(pos) * (price - avgOf(pos)) * qtyOf(pos);
  }

  // 손익분기: 이번 판에서 이미 실현한 손익·수수료까지 합쳐 0이 되는 가격
  function breakEven(pos) {
    if (!pos) return 0;
    const q = qtyOf(pos);
    if (!q) return 0;
    const net = pos.realized - pos.fees; // 이번 판 누적(+면 이익)
    return avgOf(pos) - dir(pos) * net / q;
  }

  // 교차 증거금 청산가(대략): 지갑 + 미실현 = 유지 증거금
  function liqPrice(acc) {
    const pos = acc.pos;
    if (!pos) return 0;
    const q = qtyOf(pos), a = avgOf(pos), c = acc.cash;
    const p = pos.side === 'long' ? (q * a - c) / (q * (1 - MMR)) : (c + q * a) / (q * (1 + MMR));
    return p > 0 ? p : 0;
  }

  function equity(acc, price) { return acc.cash + unreal(acc.pos, price); }
  function marginUsed(acc, price, lev) { return acc.pos ? qtyOf(acc.pos) * price / lev : 0; }

  function roundPnl(acc, price) {
    const pos = acc.pos;
    if (!pos) return 0;
    return pos.realized - pos.fees + unreal(pos, price);
  }

  function log(acc, f) {
    acc.fills.unshift(f);
    if (acc.fills.length > 500) acc.fills.length = 500;
    if (acc.pos) acc.pos.fills.push(f);
  }

  // 진입·추매
  function add(acc, side, qty, price, opts) {
    const { fee, lev, t, kind } = opts;
    if (!(qty > 0) || !(price > 0)) return { ok: false, msg: '수량을 확인하세요' };
    if (acc.pos && acc.pos.side !== side) return { ok: false, msg: '반대 방향 포지션이 있습니다. 먼저 정리하세요' };
    const need = (qtyOf(acc.pos) + qty) * price / lev;
    const eq = equity(acc, price);
    if (need > eq * 0.98) return { ok: false, msg: '증거금이 모자랍니다(레버리지·수량 확인)' };
    if (!acc.pos) {
      acc.pos = { id: uid(), side, lots: [], cost: 0, realized: 0, fees: 0, openedAt: t, maxLots: 0, adds: 0, reduces: 0, fills: [], minPnl: 0 };
    }
    const pos = acc.pos;
    const f = qty * price * fee;
    acc.cash -= f;
    pos.fees += f;
    pos.lots.push({ id: uid(), n: pos.adds + 1, qty, price, t });
    pos.cost += qty * price;
    pos.adds += 1;
    pos.maxLots = Math.max(pos.maxLots, pos.lots.length);
    log(acc, { t, type: pos.adds === 1 ? '진입' : (pos.adds) + '차 추매', side, qty, price, fee: f, pnl: 0, kind });
    return { ok: true };
  }

  // 정리: qty만큼 마지막 차수부터 줄인다
  function reduce(acc, qty, price, opts) {
    const { fee, t, kind, label } = opts;
    const pos = acc.pos;
    if (!pos) return { ok: false, msg: '포지션이 없습니다' };
    const total = qtyOf(pos);
    qty = Math.min(qty, total);
    if (!(qty > 0)) return { ok: false, msg: '수량을 확인하세요' };
    const a = avgOf(pos);
    const pnl = dir(pos) * (price - a) * qty;
    const f = qty * price * fee;
    acc.cash += pnl - f;
    pos.realized += pnl;
    pos.fees += f;
    pos.cost -= a * qty; // 평단은 그대로
    let left = qty;
    while (left > 1e-12 && pos.lots.length) {
      const l = pos.lots[pos.lots.length - 1];
      if (l.qty <= left + 1e-12) { left -= l.qty; pos.lots.pop(); } else { l.qty -= left; left = 0; }
    }
    pos.reduces += 1;
    log(acc, { t, type: label || '정리', side: pos.side, qty, price, fee: f, pnl, kind });
    if (qtyOf(pos) < 1e-9) closeRound(acc, price, t);
    return { ok: true, pnl };
  }

  function closeRound(acc, price, t, reason) {
    const pos = acc.pos;
    if (!pos) return;
    const net = pos.realized - pos.fees;
    acc.rounds.unshift({
      id: pos.id, side: pos.side, openedAt: pos.openedAt, closedAt: t, adds: pos.adds, reduces: pos.reduces,
      maxLots: pos.maxLots, realized: pos.realized, fees: pos.fees, net, pctSeed: net / acc.seed * 100,
      minPnl: pos.minPnl, reason: reason || '', fills: pos.fills.slice(0, 80)
    });
    if (acc.rounds.length > 300) acc.rounds.length = 300;
    acc.pos = null;
    acc.orders = acc.orders.filter((o) => o.action === 'add' && !o.onlyInPos);
  }

  function closeAll(acc, price, opts, label) {
    if (!acc.pos) return { ok: false, msg: '포지션이 없습니다' };
    return reduce(acc, qtyOf(acc.pos), price, { ...opts, label: label || '전량 정리' });
  }

  function reduceLast(acc, price, opts) {
    const pos = acc.pos;
    if (!pos) return { ok: false, msg: '포지션이 없습니다' };
    if (pos.lots.length < 2) return { ok: false, msg: '추가분이 없습니다(1차 물량만 있음)' };
    const l = pos.lots[pos.lots.length - 1];
    return reduce(acc, l.qty, price, { ...opts, label: l.n + '차 추가분 정리' });
  }

  function placeOrder(acc, o) {
    o.id = uid();
    acc.orders.push(o);
    return o;
  }
  function cancelOrder(acc, id) { acc.orders = acc.orders.filter((o) => o.id !== id); }

  // 가격이 움직일 때마다: 지정가 체결, 청산 확인, 판 손절 확인
  function onPrice(acc, price, ctx) {
    const events = [];
    const { s, t } = ctx;
    const optsM = { fee: s.makerFee / 100, lev: s.lev, t, kind: '지정가' };
    for (const o of acc.orders.slice()) {
      const hitBuy = price <= o.price, hitSell = price >= o.price;
      const isBuy = o.side === 'buy';
      if (!(isBuy ? hitBuy : hitSell)) continue;
      let r;
      if (o.action === 'add') {
        const side = isBuy ? 'long' : 'short';
        r = add(acc, side, o.qty, o.price, optsM);
      } else if (o.action === 'reduce') {
        if (!acc.pos) { cancelOrder(acc, o.id); continue; }
        r = reduce(acc, o.qty, o.price, { ...optsM, label: o.label || '지정가 정리' });
      }
      cancelOrder(acc, o.id);
      events.push({ type: 'fill', order: o, ok: r && r.ok, msg: r && r.msg });
    }
    if (acc.pos) {
      const pnl = roundPnl(acc, price);
      acc.pos.minPnl = Math.min(acc.pos.minPnl, pnl);
      const liq = liqPrice(acc);
      if (liq && ((acc.pos.side === 'long' && price <= liq) || (acc.pos.side === 'short' && price >= liq))) {
        const q = qtyOf(acc.pos);
        const loss = unreal(acc.pos, price);
        acc.pos.realized += loss;
        acc.cash += loss;
        log(acc, { t, type: '강제 청산', side: acc.pos.side, qty: q, price, fee: 0, pnl: loss, kind: '청산' });
        acc.pos.lots = [];
        acc.pos.cost = 0;
        if (acc.cash < 0) acc.cash = 0;
        closeRound(acc, price, t, '강제 청산');
        events.push({ type: 'liq' });
      } else if (s.autoStop && s.stopPct > 0 && pnl <= -acc.seed * s.stopPct / 100) {
        closeAll(acc, price, { fee: s.takerFee / 100, lev: s.lev, t, kind: '손절' }, '판 손절(자동)');
        if (acc.rounds[0]) acc.rounds[0].reason = '자동 손절';
        events.push({ type: 'stop' });
      }
    }
    return events;
  }

  return { newAccount, qtyOf, avgOf, unreal, breakEven, liqPrice, equity, marginUsed, roundPnl, add, reduce, reduceLast, closeAll, placeOrder, cancelOrder, onPrice, MMR };
})();
if (typeof module !== 'undefined') module.exports = Engine;
