// 캔버스 캔들 차트 + 순환매 선(평단·손익분기·청산가·차수·지정가)
const Chart = (() => {
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function fmt(p) { return p >= 1000 ? p.toLocaleString('en-US', { maximumFractionDigits: 1 }) : p.toPrecision(5); }

  function ema(vals, n) {
    const k = 2 / (n + 1); let e = null;
    return vals.map((v) => (e = e === null ? v : v * k + e * (1 - k)));
  }

  // lines: [{price, color, label, dash}]
  function draw(canvas, candles, lines, opts = {}) {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const show = candles.slice(-(opts.count || 90));
    if (!show.length) {
      g.fillStyle = css('--muted'); g.font = '13px sans-serif'; g.fillText('차트 불러오는 중…', 12, 24); return;
    }
    const padR = 64, padB = 18, plotW = W - padR, plotH = H - padB;
    let lo = Math.min(...show.map((c) => c.l)), hi = Math.max(...show.map((c) => c.h));
    // 화면 근처의 선은 범위에 포함(너무 멀면 가장자리 표시)
    const near = lines.filter((l) => l.price > 0 && l.price > lo * 0.97 && l.price < hi * 1.03);
    for (const l of near) { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); }
    const pad = (hi - lo) * 0.06 || hi * 0.002; lo -= pad; hi += pad;
    const Y = (p) => plotH - (p - lo) / (hi - lo) * plotH;
    const bw = plotW / show.length;

    // 눈금
    g.strokeStyle = css('--line'); g.fillStyle = css('--muted'); g.lineWidth = 1; g.font = '10px sans-serif';
    for (let i = 0; i <= 4; i++) {
      const p = lo + (hi - lo) * i / 4, y = Y(p);
      g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke();
      g.fillText(fmt(p), plotW + 4, y + 3);
    }
    // 이동평균(20)
    const e20 = ema(candles.map((c) => c.c), 20).slice(-show.length);
    g.strokeStyle = 'rgba(245,196,66,.75)'; g.lineWidth = 1.2; g.beginPath();
    e20.forEach((v, i) => { const x = i * bw + bw / 2; i ? g.lineTo(x, Y(v)) : g.moveTo(x, Y(v)); }); g.stroke();
    // 캔들
    const up = css('--green'), dn = css('--red');
    show.forEach((c, i) => {
      const x = i * bw + bw / 2, col = c.c >= c.o ? up : dn;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, Y(c.h)); g.lineTo(x, Y(c.l)); g.stroke();
      const top = Y(Math.max(c.o, c.c)), h = Math.max(1, Math.abs(Y(c.o) - Y(c.c)));
      g.fillRect(x - Math.max(1, bw * 0.35), top, Math.max(2, bw * 0.7), h);
    });
    // 선
    for (const l of lines) {
      if (!(l.price > 0)) continue;
      let y = Y(l.price), off = false;
      if (y < 0) { y = 6; off = true; } else if (y > plotH) { y = plotH - 4; off = true; }
      g.strokeStyle = l.color; g.lineWidth = l.width || 1.4;
      g.setLineDash(off ? [2, 4] : (l.dash || []));
      g.beginPath(); g.moveTo(0, y); g.lineTo(plotW, y); g.stroke(); g.setLineDash([]);
      const txt = (off ? (l.price > hi ? '▲ ' : '▼ ') : '') + l.label;
      g.font = 'bold 10px sans-serif';
      const tw = g.measureText(txt).width + 8;
      g.fillStyle = l.color; g.fillRect(plotW - tw - 2, y - 8, tw, 15);
      g.fillStyle = '#fff'; g.fillText(txt, plotW - tw + 2, y + 3);
      g.fillStyle = l.color; g.font = '10px sans-serif'; g.fillText(fmt(l.price), plotW + 4, y + 3);
    }
    // 현재가
    const last = show[show.length - 1];
    const yl = Y(last.c);
    g.fillStyle = css('--navy'); g.fillRect(plotW, yl - 8, padR, 16);
    g.fillStyle = '#fff'; g.font = 'bold 10px sans-serif'; g.fillText(fmt(last.c), plotW + 4, yl + 4);
    // 시간
    g.fillStyle = css('--muted'); g.font = '10px sans-serif';
    const step = Math.max(1, Math.floor(show.length / 4));
    for (let i = 0; i < show.length; i += step) {
      const d = new Date(show[i].t);
      g.fillText(`${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, i * bw, H - 4);
    }
  }

  return { draw, ema, fmt };
})();
