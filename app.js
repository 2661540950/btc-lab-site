/* btc-lab 数据库浏览器：原生 canvas 蜡烛图，零外部依赖。
   数据来自 data/manifest.json + data/<id>.json（构建脚本生成）。
   周期切换在前端聚合 —— 对应规范「长周期不落盘、调用时重算」。 */
'use strict';

const state = {
  manifest: null,
  current: null,     // { id, label, file, tf }
  raw: [],           // 原始 15m / 1d 数据 [[ts,o,h,l,c,v],...]
  bars: [],          // 当前周期聚合后的数据
  tf: '15m',
  view: null,        // { from, to } 可视区间（索引）
  pad: 1.0,          // 右侧留白比例
};

/* ---------- 工具 ---------- */
const $ = (s) => document.querySelector(s);
const fmtNum = (v) => {
  if (!isFinite(v)) return '-';
  const a = Math.abs(v);
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 1) return v.toFixed(3);
  return v.toPrecision(4);
};
const fmtVol = (v) => {
  if (!v) return '-';
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return v.toFixed(0);
};
function fmtTime(ts, tf) {
  const d = new Date(ts * 1000);
  const p = (n) => String(n).padStart(2, '0');
  const ymd = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  if (tf === '1d') return ymd;
  return `${ymd} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/* ---------- 聚合：15m -> 1h/4h/1d ---------- */
const TF_MS = { '15m': 900e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
function aggregate(rows, srcTf, dstTf) {
  if (dstTf === srcTf) return rows.slice();
  const step = TF_MS[dstTf];
  const out = [];
  let cur = null;
  for (const [ts, o, h, l, c, v] of rows) {
    const bucket = Math.floor(ts / step) * step;
    if (!cur || bucket !== cur[0]) {
      if (cur) out.push(cur);
      cur = [bucket, o, h, l, c, v || 0];
    } else {
      cur[2] = Math.max(cur[2], h);
      cur[3] = Math.min(cur[3], l);
      cur[4] = c;
      cur[5] = (cur[5] || 0) + (v || 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/* ---------- 画图 ---------- */
const canvas = $('#chart');
const ctx = canvas.getContext('2d');
let geom = null;   // 当前几何：{x0,x1,y0,y1,minP,maxP,maxV,barW,n,plotH}

function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(r.width * dpr);
  canvas.height = Math.floor(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  canvas.style.width = r.width + 'px';
  canvas.style.height = r.height + 'px';
  draw();
}

function visibleBars() {
  if (!state.bars.length) return { bars: [], from: 0, to: 0 };
  const n = state.bars.length;
  if (!state.view) {
    // 默认显示最近 240 根
    const from = Math.max(0, n - 240);
    state.view = { from, to: n };
  }
  const from = Math.max(0, Math.min(state.view.from, n - 2));
  const to = Math.max(from + 2, Math.min(state.view.to, n));
  return { bars: state.bars.slice(from, to), from, to };
}

function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);
  const { bars, from, to } = visibleBars();
  if (!bars.length) return;

  const padR = 62, padL = 8, padT = 10, padB = 22;
  const volH = Math.max(40, h * 0.18);
  const plotH = h - padT - padB - volH - 8;
  const plotW = w - padL - padR;

  let minP = Infinity, maxP = -Infinity, maxV = 0;
  for (const b of bars) {
    if (b[3] < minP) minP = b[3];
    if (b[2] > maxP) maxP = b[2];
    if (b[5] > maxV) maxV = b[5];
  }
  const span = (maxP - minP) || Math.abs(maxP) * 0.01 || 1;
  minP -= span * 0.06; maxP += span * 0.06;

  const n = bars.length;
  const slot = plotW / n;
  const barW = Math.max(1, slot * 0.72);
  const yOf = (p) => padT + (maxP - p) / (maxP - minP) * plotH;
  const xOf = (i) => padL + i * slot + slot / 2;
  const volY = padT + plotH + 8;

  // 网格 + 右侧价格轴
  ctx.strokeStyle = '#1d232c'; ctx.fillStyle = '#6e7681';
  ctx.font = '11px ui-monospace, monospace'; ctx.textBaseline = 'middle';
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const p = minP + (maxP - minP) * i / ticks;
    const y = yOf(p);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillText(fmtNum(p), padL + plotW + 6, y);
  }
  // 时间轴
  ctx.textBaseline = 'top';
  const xTicks = Math.min(6, n);
  for (let i = 0; i < xTicks; i++) {
    const idx = Math.floor(i * (n - 1) / Math.max(1, xTicks - 1));
    const b = bars[idx];
    ctx.fillText(fmtTime(b[0], state.tf), xOf(idx) - 30, h - padB + 4);
  }

  // 蜡烛
  for (let i = 0; i < n; i++) {
    const [ts, o, hi, lo, c, v] = bars[i];
    const up = c >= o;
    ctx.strokeStyle = up ? '#26a69a' : '#ef5350';
    ctx.fillStyle = up ? '#26a69a' : '#ef5350';
    const x = xOf(i);
    ctx.beginPath();
    ctx.moveTo(x, yOf(hi)); ctx.lineTo(x, yOf(lo)); ctx.stroke();
    const y1 = yOf(Math.max(o, c)), y2 = yOf(Math.min(o, c));
    const bh = Math.max(1, y2 - y1);
    if (barW <= 1.5) {
      ctx.fillRect(x - 0.5, y1, 1.5, bh);
    } else {
      ctx.fillRect(x - barW / 2, y1, barW, bh);
    }
    // 成交量
    if (maxV > 0) {
      const vh = (v / maxV) * (volH - 4);
      ctx.globalAlpha = 0.45;
      ctx.fillRect(x - barW / 2, volY + (volH - 4) - vh, Math.max(1, barW), vh);
      ctx.globalAlpha = 1;
    }
  }

  geom = { padL, padR, padT, plotH, plotW, slot, xOf, yOf, bars, from, to, volY, volH };
}

/* ---------- 交互 ---------- */
let hover = null;
canvas.addEventListener('mousemove', (e) => {
  if (!geom) return;
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  const i = Math.floor((mx - geom.padL) / geom.slot);
  if (i < 0 || i >= geom.bars.length) { hover = null; hideTip(); return; }
  hover = i;
  const b = geom.bars[i];
  const prev = i > 0 ? geom.bars[i - 1] : null;
  const chg = prev ? (b[4] / prev[4] - 1) * 100 : 0;
  const tip = $('#tip');
  tip.innerHTML =
    `<b>${fmtTime(b[0], state.tf)} UTC</b>\n` +
    `开 ${fmtNum(b[1])}\n高 ${fmtNum(b[2])}\n低 ${fmtNum(b[3])}\n` +
    `收 ${fmtNum(b[4])}\n量 ${fmtVol(b[5])}\n` +
    `涨跌 <span class="${chg >= 0 ? 'up' : 'down'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>`;
  tip.style.display = 'block';
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = Math.min(rect.width - tw - 8, mx + 14) + 'px';
  tip.style.top = Math.max(4, Math.min(rect.height - th - 4, my - th / 2)) + 'px';
  drawOverlay();
  draw();
});
canvas.addEventListener('mouseleave', () => { hover = null; hideTip(); draw(); });

function hideTip() { $('#tip').style.display = 'none'; }

function drawOverlay() {
  if (!geom || hover == null) return;
  const b = geom.bars[hover];
  const x = geom.xOf(hover), y = geom.yOf(b[4]);
  ctx.save();
  ctx.strokeStyle = '#8b949e88'; ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(x, geom.padT); ctx.lineTo(x, geom.padT + geom.plotH); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(geom.padL, y); ctx.lineTo(geom.padL + geom.plotW, y); ctx.stroke();
  ctx.restore();
}

// 滚轮缩放
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!state.bars.length) return;
  const n = state.bars.length;
  const { from, to } = visibleBars();
  const width = to - from;
  const rect = canvas.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - 8) / (rect.width - 70)));
  const anchor = from + Math.floor(width * frac);
  const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
  let newW = Math.round(width * factor);
  newW = Math.max(20, Math.min(n, newW));
  let nf = Math.round(anchor - newW * frac);
  nf = Math.max(0, Math.min(nf, n - newW));
  state.view = { from: nf, to: nf + newW };
  draw();
}, { passive: false });

// 拖拽平移
let dragging = null;
canvas.addEventListener('mousedown', (e) => {
  dragging = { x: e.clientX, from: visibleBars().from, to: visibleBars().to };
  canvas.style.cursor = 'grabbing';
});
window.addEventListener('mouseup', () => { dragging = null; canvas.style.cursor = 'crosshair'; });
window.addEventListener('mousemove', (e) => {
  if (!dragging || !state.bars.length) return;
  const dx = e.clientX - dragging.x;
  const shift = Math.round(-dx / (geom ? geom.slot : 4));
  const n = state.bars.length;
  const width = dragging.to - dragging.from;
  let nf = dragging.from + shift;
  nf = Math.max(0, Math.min(nf, n - width));
  state.view = { from: nf, to: nf + width };
  draw();
});

$('#reset').onclick = () => {
  if (!state.bars.length) return;
  state.view = { from: Math.max(0, state.bars.length - 240), to: state.bars.length };
  draw();
};

document.querySelectorAll('#tf button').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('#tf button').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    setTf(btn.dataset.tf);
  };
});

/* ---------- 加载 ---------- */
function setTf(tf) {
  state.tf = tf;
  const srcTf = state.current.tf;
  state.bars = aggregate(state.raw, srcTf, tf);
  state.view = { from: Math.max(0, state.bars.length - 240), to: state.bars.length };
  const b = state.bars;
  if (b.length) {
    const last = b[b.length - 1];
    $('#foot').innerHTML =
      `<span>当前 ${state.bars.length} 根 ${tf}</span>` +
      `<span>起 ${fmtTime(b[0][0], tf)}</span>` +
      `<span>止 ${fmtTime(last[0], tf)}</span>` +
      `<span>最新收 <b>${fmtNum(last[4])}</b></span>` +
      `<span>源表 ${srcTf} 共 ${state.raw.length} 根</span>`;
  }
  draw();
}

async function loadInstrument(item, label) {
  $('#title').textContent = `${label}  ·  ${item.id}`;
  $('#foot').textContent = '载入中…';
  try {
    const res = await fetch(item.file, { cache: 'no-cache' });
    const json = await res.json();
    state.current = { ...item, tf: json.tf };
    state.raw = json.rows;
    state.tf = json.tf;
    document.querySelectorAll('#tf button').forEach((b) => {
      const same = b.dataset.tf === state.tf;
      b.classList.toggle('on', same);
      b.disabled = TF_MS[b.dataset.tf] < TF_MS[state.tf];   // 不能比源周期更细
    });
    setTf(state.tf);
    localStorage.setItem('btclab:last', item.id);
  } catch (err) {
    $('#foot').textContent = '载入失败：' + err.message;
  }
}

function renderList(groups, filter = '') {
  const q = filter.trim().toLowerCase();
  const box = $('#list');
  box.innerHTML = '';
  for (const g of groups) {
    const items = g.items.filter((it) =>
      !q || it.id.toLowerCase().includes(q) || (it.label || '').toLowerCase().includes(q)
      || (it.category || '').toLowerCase().includes(q));
    if (!items.length) continue;
    const title = document.createElement('div');
    title.className = 'group-title';
    title.innerHTML = `<span>${g.title}</span><span>${items.length}</span>`;
    box.appendChild(title);

    const frag = document.createDocumentFragment();
    for (const it of items) {
      const el = document.createElement('div');
      el.className = 'item';
      el.dataset.id = it.id;
      const cat = it.category ? `<span class="cat">${it.category}</span>` : '';
      el.innerHTML = `<span>${it.label || it.id} ${cat}</span>` +
                     `<small>${it.rows}</small>`;
      el.onclick = () => {
        document.querySelectorAll('.item').forEach((n) => n.classList.remove('on'));
        el.classList.add('on');
        loadInstrument(it, it.label || it.id);
      };
      frag.appendChild(el);
    }
    box.appendChild(frag);
  }
}

async function boot() {
  try {
    const res = await fetch('data/manifest.json', { cache: 'no-cache' });
    const mf = await res.json();
    state.manifest = mf;
    const s = mf.stats;
    $('#meta').textContent =
      `${s.instruments} 个品种 · ${s.bars_shown.toLocaleString()} 根 K 线 · ` +
      `加密 ${s.crypto} / 非加密 ${s.market} / 归档 ${s.archive} · 更新于 ${mf.generated}`;
    renderList(mf.groups);
    $('#search').oninput = (e) => renderList(mf.groups, e.target.value);

    // 打开上次看的品种，否则默认 BTC
    const lastId = localStorage.getItem('btclab:last') || 'BTCUSDT';
    let target = null;
    for (const g of mf.groups) for (const it of g.items) if (it.id === lastId) target = { g, it };
    if (!target) {
      for (const g of mf.groups) for (const it of g.items) if (it.id === 'BTCUSDT') target = { g, it };
    }
    if (!target) {
      const g0 = mf.groups[0];
      if (g0 && g0.items.length) target = { g: g0, it: g0.items[0] };
    }
    if (target) {
      const el = document.querySelector(`.item[data-id="${target.it.id}"]`);
      if (el) { el.classList.add('on'); el.scrollIntoView({ block: 'center' }); }
      loadInstrument(target.it, target.it.label || target.it.id);
    }
  } catch (err) {
    $('#meta').textContent = '载入 manifest 失败：' + err.message;
  }
}

window.addEventListener('resize', resize);
resize();
boot();
