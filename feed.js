// 시세: OKX 무기한 선물 공개 데이터(키 필요 없음).
// 실시간 = 웹소켓 체결가(끊기면 2초마다 REST로 대신), 과거 재생 = 1분봉을 빠르게 다시 틀기.
const Feed = (() => {
  const REST = 'https://www.okx.com/api/v5/market';
  const WS = 'wss://ws.okx.com:8443/ws/v5/public';
  const BAR = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H' };
  const SEC = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400 };

  // OKX 과거 봉은 2초에 20번까지라, 요청 사이를 130ms 띄운다(줄 세우기)
  let lastReq = 0;
  async function spacing() {
    const wait = lastReq + 130 - Date.now();
    lastReq = Math.max(Date.now(), lastReq + 130);
    if (wait > 0) await new Promise((res) => setTimeout(res, wait));
  }
  async function getJson(url, tries = 3) {
    for (let i = 0; i < tries; i++) {
      try {
        await spacing();
        const ctl = new AbortController();
        const tm = setTimeout(() => ctl.abort(), 12000);
        const r = await fetch(url, { signal: ctl.signal });
        clearTimeout(tm);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        if (j.code !== '0') throw new Error(j.msg || 'OKX 오류');
        return j.data;
      } catch (e) {
        if (i === tries - 1) throw e;
        await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
      }
    }
  }

  const toCandle = (r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] });

  // 최근 봉(오래된 것 → 최신 순)
  async function candles(inst, tf, limit = 300) {
    const out = [];
    let after = '';
    while (out.length < limit) {
      const n = Math.min(300, limit - out.length);
      const path = out.length ? 'history-candles' : 'candles';
      const d = await getJson(`${REST}/${path}?instId=${inst}&bar=${BAR[tf]}&limit=${Math.min(n, path === 'candles' ? 300 : 100)}${after ? '&after=' + after : ''}`);
      if (!d.length) break;
      out.push(...d.map(toCandle));
      after = d[d.length - 1][0];
    }
    return out.reverse();
  }

  // 과거 1분봉: start(ms)부터 count개
  async function history1m(inst, start, count) {
    const out = [];
    let after = String(start + count * 60000);
    while (out.length < count) {
      const d = await getJson(`${REST}/history-candles?instId=${inst}&bar=1m&limit=100&after=${after}`);
      if (!d.length) break;
      out.push(...d.map(toCandle));
      after = d[d.length - 1][0];
      if (+after <= start) break;
    }
    return out.filter((c) => c.t >= start).sort((a, b) => a.t - b.t).slice(0, count);
  }

  async function ticker(inst) {
    const d = await getJson(`${REST}/ticker?instId=${inst}`);
    const x = d[0];
    return { price: +x.last, open24: +x.open24h, high24: +x.high24h, low24: +x.low24h, t: +x.ts };
  }

  // 실시간 구독
  function live(inst, onTick, onState) {
    let ws = null, poll = null, closed = false, lastMsg = 0, retry = 0;
    const startPoll = () => {
      if (poll) return;
      onState('poll');
      poll = setInterval(async () => {
        try { const k = await ticker(inst); onTick(k.price, Date.now(), k); } catch (e) { onState('error'); }
      }, 2000);
    };
    const stopPoll = () => { if (poll) { clearInterval(poll); poll = null; } };
    const connect = () => {
      if (closed) return;
      try { ws = new WebSocket(WS); } catch (e) { startPoll(); return; }
      ws.onopen = () => {
        retry = 0;
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId: inst }] }));
      };
      ws.onmessage = (ev) => {
        if (ev.data === 'pong') return;
        let j; try { j = JSON.parse(ev.data); } catch (e) { return; }
        if (!j.data || !j.data[0]) return;
        const x = j.data[0];
        lastMsg = Date.now();
        stopPoll();
        onState('live');
        onTick(+x.last, +x.ts || Date.now(), { price: +x.last, open24: +x.open24h, high24: +x.high24h, low24: +x.low24h });
      };
      ws.onclose = () => {
        if (closed) return;
        startPoll();
        retry = Math.min(retry + 1, 6);
        setTimeout(connect, 1500 * retry);
      };
      ws.onerror = () => { try { ws.close(); } catch (e) { /* 무시 */ } };
    };
    connect();
    const hb = setInterval(() => {
      if (ws && ws.readyState === 1) ws.send('ping');
      if (Date.now() - lastMsg > 15000) startPoll();
    }, 10000);
    return () => { closed = true; clearInterval(hb); stopPoll(); if (ws) { try { ws.close(); } catch (e) { /* 무시 */ } } };
  }

  // 1분봉 하나를 가격 4개로 나눠 재생(양봉: 시가→저가→고가→종가, 음봉: 시가→고가→저가→종가)
  function ticksOf(c) {
    return c.c >= c.o ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c];
  }

  // 1분봉 묶음 → 큰 봉
  function aggregate(m1, tf) {
    const sec = SEC[tf] * 1000;
    const out = [];
    for (const c of m1) {
      const t = Math.floor(c.t / sec) * sec;
      const last = out[out.length - 1];
      if (last && last.t === t) { last.h = Math.max(last.h, c.h); last.l = Math.min(last.l, c.l); last.c = c.c; last.v += c.v; }
      else out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
    }
    return out;
  }

  // 과거 큰 봉(예: 4H) pages×100개, 오래된 것 → 최신 순
  async function historyBars(inst, bar, pages) {
    const out = [];
    let after = '';
    for (let k = 0; k < pages; k++) {
      const d = await getJson(`${REST}/history-candles?instId=${inst}&bar=${bar}&limit=100${after ? '&after=' + after : ''}`);
      if (!d.length) break;
      out.push(...d.map(toCandle));
      after = d[d.length - 1][0];
    }
    return out.sort((a, b) => a.t - b.t);
  }

  return { candles, history1m, historyBars, ticker, live, ticksOf, aggregate, SEC };
})();
