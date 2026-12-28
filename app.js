'use strict';

const INK = '#183fa7';
const PEN_COLORS = { blue: INK, black: '#1f2421', red: '#b82e24' };
const COLOR_CODE = { blue: 0, black: -1, red: -2 };
const CODE_COLOR = { 0: INK, '-1': '#1f2421', '-2': '#b82e24' };
const MM = 96 / 25.4;

function drawSample(ctx, last, p) {
  ctx.beginPath();
  if (!last) {
    ctx.arc(p.x, p.y, ctx.lineWidth / 2, 0, 2 * Math.PI);
    ctx.fill();
    return;
  }
  ctx.moveTo(last.endX, last.endY);
  if (p) ctx.quadraticCurveTo(last.x, last.y, p.endX, p.endY);
  else ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

const UNDO_MS = 3000;
const MAX_UNDO = 20;
const TAP_RADIUS = 12;
const DEFAULT_ERASER = 5;
const MAX_ERASER = 30;
const ERASER_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30];
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const LONG_PRESS_MS = 400;
const PEN_START = 12;
const EDGE = 32;
const EDGE_BOTTOM = 44, EDGE_TOP = 24, EDGE_SIDE = 16;
const EDGE_START_MS = 180;
const HOLD_MS = 350;
const REST_RADIUS = 24;
const SWIPE_SPEED = 0.15;

function distance(a, b) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function pointAt(x, y, last, lineWidth) {
  const dx = last ? last.x - x : 0;
  const dy = last ? last.y - y : 0;
  const fraction = last ? Math.min(0.5, lineWidth / Math.hypot(dx, dy)) : 0;
  return { x, y, endX: x + dx * fraction, endY: y + dy * fraction };
}

function encodeStroke(stroke) {
  if (!stroke.encoded) {
    const values = [stroke.eraseMM, stroke.lineWidth];
    for (const { x, y } of stroke.points) values.push(x, y);
    stroke.encoded = JSON.stringify(values);
  }
  return stroke.encoded;
}

function decodeSheet(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { throw Error('Invalid sheet'); }
  if (!Array.isArray(data)) throw Error('Invalid sheet');
  const [right, bottom, ...rows] = data;
  if (![right, bottom].every(n => Number.isFinite(n) && n >= 0)) throw Error('Invalid bounds');
  const strokes = rows.map(row => {
    if (!Array.isArray(row) || row.length < 4 || row.length % 2 || !row.every(Number.isFinite)) {
      throw Error('Invalid points');
    }
    const [eraseMM, lineWidth] = row;
    if (!Number.isInteger(eraseMM) || eraseMM < -2 || eraseMM > MAX_ERASER || lineWidth <= 0) {
      throw Error('Invalid tool');
    }
    const points = [];
    for (let i = 2; i < row.length; i += 2) {
      points.push(pointAt(row[i], row[i + 1], points.at(-1), lineWidth));
    }
    return { points, eraseMM, lineWidth, encoded: JSON.stringify(row) };
  });
  return { right, bottom, strokes };
}

function setupPaper(canvas, update = () => {}, width = () => DEFAULT_ERASER, store = null, opts = {}) {
  const ctx = canvas.getContext('2d');
  let strokes = [];
  let active = null;
  const touches = new Map();
  let multi = false;
  let pinch = null;
  let dragPan = null;
  let spaceHeld = false;
  let scale = 1;
  let panX = 0, panY = 0;
  let overview = false;
  let right = 0, bottom = 0;
  let discarded = null;
  let undoSteps = 0;
  let redoStack = [];
  let timeout;
  let lastSaved = null;
  let unsaved = false;

  function canUndo() {
    return Boolean(discarded) || (undoSteps > 0 && strokes.length > 0);
  }

  function canRedo() {
    return redoStack.length > 0;
  }

  function syncButtons() {
    update(strokes.length > 0, canUndo(), canRedo());
  }

  function notifyView() {
    opts.onView?.(scale, overview, panX, panY);
  }

  function contentBounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const inkStrokes = strokes.filter(s => s.eraseMM <= 0);
    const list = inkStrokes.length ? inkStrokes : strokes;
    for (const s of list) {
      for (const p of s.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  }

  function recalcBounds() {
    right = 0;
    bottom = 0;
    for (const s of strokes) {
      if (s.eraseMM > 0) continue;
      for (const p of s.points) {
        if (p.x > right) right = p.x;
        if (p.y > bottom) bottom = p.y;
      }
    }
  }

  function setTool(eraseMM, lineWidth) {
    if (eraseMM > 0) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = lineWidth;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = ctx.fillStyle = CODE_COLOR[eraseMM] || INK;
      ctx.lineWidth = lineWidth;
    }
  }

  function save() {
    if (!store) return;
    try {
      const r = Math.max(0, right), b = Math.max(0, bottom);
      const raw = strokes.length ? '[' + [r, b, ...strokes.map(encodeStroke)].join(',') + ']' : null;
      store.write(raw);
      lastSaved = raw;
      unsaved = false;
    } catch {
      unsaved = true;
    }
    store.warn(unsaved);
  }

  function restore() {
    checkExpiry();
    if (!store || active !== null || touches.size || dragPan || unsaved) return;
    try {
      const raw = store.read();
      if (raw === lastSaved) return;
      const sheet = raw === null ? { right: 0, bottom: 0, strokes: [] } : decodeSheet(raw);
      forget();
      ({ strokes, right, bottom } = sheet);
      undoSteps = 0;
      redoStack = [];
      lastSaved = raw;
      resize();
      syncButtons();
      store.warn(false);
    } catch {
      store.warn(true);
    }
  }

  function forget() {
    clearTimeout(timeout);
    discarded = null;
  }

  function expire() {
    if (!discarded) return;
    forget();
    syncButtons();
  }

  function checkExpiry() {
    if (discarded && Date.now() >= discarded.until) expire();
  }

  function finish() {
    if (active === null) return;
    const { points } = strokes.at(-1);
    if (points.length > 1) drawSample(ctx, points.at(-1), null);
    active = null;
    undoSteps = Math.min(MAX_UNDO, undoSteps + 1);
    save();
    syncButtons();
  }

  function resetPointers() {
    finish();
    touches.clear();
    multi = false;
    pinch = null;
    if (dragPan) {
      dragPan = null;
      canvas.classList?.remove('panning-active');
    }
  }

  function inkWorldWidth(sx) {
    // Non-scaling uniform line-art width: 1.0 CSS mm at >= 100%,
    // thinning proportionally below 100% with a 1-device-pixel floor.
    return scale >= 1 ? MM / scale : Math.max(1 / sx, MM);
  }

  function render() {
    const { width: cssW, height: cssH } = canvas.getBoundingClientRect();
    if (!cssW || !cssH || !canvas.width || !canvas.height) return;
    const densityX = canvas.width / cssW;
    const densityY = canvas.height / cssH;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sx = densityX * scale;
    const sy = densityY * scale;
    ctx.setTransform(sx, 0, 0, sy, densityX * panX, densityY * panY);
    const uniformInk = inkWorldWidth(sx);
    ctx.lineWidth = uniformInk;
    ctx.lineCap = 'round';
    ctx.strokeStyle = ctx.fillStyle = INK;
    for (const { points, eraseMM, lineWidth } of strokes) {
      const w = eraseMM > 0 ? lineWidth : uniformInk;
      setTool(eraseMM, w);
      for (let i = 0; i < points.length; i++) drawSample(ctx, points[i - 1], points[i]);
      if (points.length > 1) drawSample(ctx, points.at(-1), null);
    }
    notifyView();
  }

  function resize() {
    const { width: cssW, height: cssH } = canvas.getBoundingClientRect();
    if (!cssW || !cssH) return;
    resetPointers();
    const density = Math.min(window.devicePixelRatio || 1, Math.sqrt(12000000 / (cssW * cssH)));
    canvas.width = Math.round(cssW * density);
    canvas.height = Math.round(cssH * density);
    render();
  }

  function sample(event) {
    const rect = canvas.getBoundingClientRect();
    const stroke = strokes.at(-1);
    const { points } = stroke;
    const append = e => {
      const x = (e.clientX - rect.left - panX) / scale;
      const y = (e.clientY - rect.top - panY) / scale;
      if (discarded && points.length &&
          Math.hypot(x - points[0].x, y - points[0].y) * scale >= TAP_RADIUS) expire();
      const last = points.at(-1);
      if (last && x === last.x && y === last.y) return;
      const p = pointAt(x, y, last, ctx.lineWidth);
      drawSample(ctx, last, p);
      points.push(p);
      if (stroke.eraseMM > 0) return;
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    };
    for (const e of event.getCoalescedEvents?.() || []) append(e);
    append(event);
  }

  function begin(event) {
    const tool = opts.getTool ? opts.getTool() : 'blue';
    const isEraser = tool === 'eraser';
    if (isEraser && !strokes.length) return;
    const eraseMM = isEraser ? width() : (COLOR_CODE[tool] ?? 0);
    opts.onDrawStart?.();
    active = event.pointerId;
    checkExpiry();
    redoStack = [];
    if (strokes.length) expire();
    else update(true, !!discarded, false);
    const rect = canvas.getBoundingClientRect();
    const sx = (canvas.width / (rect.width || 1)) * scale;
    const strokeWidth = eraseMM > 0 ? (eraseMM * MM / scale) : inkWorldWidth(sx);
    setTool(eraseMM, strokeWidth);
    strokes.push({ points: [], eraseMM, lineWidth: strokeWidth });
    sample({ clientX: event.clientX, clientY: event.clientY });
  }

  function contact(event) {
    const { left, top, width: w, height: h } = canvas.getBoundingClientRect();
    const x = event.clientX - left, y = event.clientY - top;
    const edge = Math.min(x, w - x, y, h - y) < EDGE;
    const down = Date.now();
    const side = x < EDGE_SIDE ? 1 : w - x < EDGE_SIDE ? -1 : 0;
    const topEdge = y < EDGE_TOP, bottomEdge = h - y < EDGE_BOTTOM;
    const rim = side || topEdge || bottomEdge
      ? { side, top: topEdge, bottom: bottomEdge, last: event, length: 0, swiping: false } : null;
    return { start: event, last: event, pending: [], edge, down, rim };
  }

  function startPinch() {
    const [a, b] = [...touches.values()];
    const rect = canvas.getBoundingClientRect();
    const ax = a.last.clientX - rect.left, ay = a.last.clientY - rect.top;
    const bx = b.last.clientX - rect.left, by = b.last.clientY - rect.top;
    const midX = (ax + bx) / 2, midY = (ay + by) / 2;
    const dist = Math.max(Math.hypot(bx - ax, by - ay), 1);
    pinch = { dist, scale, wx: (midX - panX) / scale, wy: (midY - panY) / scale };
  }

  function updatePinch() {
    if (!pinch || touches.size < 2) return;
    const [a, b] = [...touches.values()];
    const rect = canvas.getBoundingClientRect();
    const ax = a.last.clientX - rect.left, ay = a.last.clientY - rect.top;
    const bx = b.last.clientX - rect.left, by = b.last.clientY - rect.top;
    const midX = (ax + bx) / 2, midY = (ay + by) / 2;
    const dist = Math.max(Math.hypot(bx - ax, by - ay), 1);
    scale = clamp(pinch.scale * (dist / pinch.dist), MIN_ZOOM, MAX_ZOOM);
    panX = midX - pinch.wx * scale;
    panY = midY - pinch.wy * scale;
    overview = false;
    render();
  }

  function edgeSwipe(touch, event, held, ending) {
    const { rim, start } = touch;
    if (!rim) return false;
    const check = point => {
      if (!touch.rim) return;
      const dx = point.clientX - start.clientX, dy = point.clientY - start.clientY;
      const travel = Math.hypot(dx, dy);
      const step = distance(point, rim.last);
      if (step >= 3) {
        rim.length += step;
        rim.last = point;
      }
      if (!rim.swiping && travel >= PEN_START) {
        const inward = rim.bottom && dy <= Math.abs(dx) * 0.5 ||
          rim.top && dy >= Math.abs(dx) ||
          rim.side && rim.side * dx >= Math.abs(dy);
        const elapsed = Number.isFinite(point.timeStamp - start.timeStamp)
          ? point.timeStamp - start.timeStamp : held;
        const late = elapsed > EDGE_START_MS;
        if (rim.bottom && inward && late && !rim.jump && travel >= REST_RADIUS * 2) {
          rim.jump = { point, elapsed };
          return;
        }
        if (rim.jump && distance(point, rim.jump.point) < PEN_START) return;
        const fastFollow = rim.jump && elapsed - rim.jump.elapsed <= 100 &&
          distance(point, rim.jump.point) >= (elapsed - rim.jump.elapsed) * 0.5;
        if (!inward || (late && !fastFollow)) {
          touch.rim = null;
          return;
        }
        rim.swiping = true;
      }
      if (rim.length - travel > Math.max(12, travel * 0.15)) touch.rim = null;
    };
    for (const point of event.getCoalescedEvents?.() || []) check(point);
    check(event);
    if (!touch.rim) return false;
    if (!rim.swiping) return !!rim.jump && !ending;
    return rim.bottom || distance(event, start) >= REST_RADIUS || rim.length >= REST_RADIUS;
  }

  canvas.onpointerdown = event => {
    const finger = event.pointerType === 'touch';
    if (!finger && !touches.size && active === null &&
        (event.button === 1 || event.button === 2 || (event.button === 0 && spaceHeld))) {
      event.preventDefault();
      opts.onDrawStart?.();
      canvas.setPointerCapture(event.pointerId);
      dragPan = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX, panY };
      canvas.classList?.add('panning-active');
      return;
    }
    if (event.button !== 0 || (!event.isPrimary && !touches.size) ||
        (!finger && touches.size) || (active !== null && !touches.size) || dragPan) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    if (!finger) return begin(event);

    touches.set(event.pointerId, contact(event));
    if (touches.size === 2) {
      finish();
      multi = true;
      for (const touch of touches.values()) {
        touch.start = touch.last;
        touch.pending.length = 0;
      }
      opts.onDrawStart?.();
      startPinch();
    }
  };

  function move(event, ending = false) {
    if (dragPan) {
      if (event.pointerId === dragPan.pointerId) {
        panX = dragPan.panX + (event.clientX - dragPan.startX);
        panY = dragPan.panY + (event.clientY - dragPan.startY);
        overview = false;
        render();
      }
      return;
    }
    const touch = touches.get(event.pointerId);
    if (touch) touch.last = event;
    if (multi) {
      if (!ending && touches.size >= 2) updatePinch();
      return;
    }
    if (active !== null) {
      if (active === event.pointerId) sample(event);
      return;
    }
    if (!touch) return;
    const { start, pending, edge, down } = touch;
    const travel = distance(event, start);
    const held = Date.now() - down;
    if (edgeSwipe(touch, event, held, ending)) {
      if (!ending) pending.push(event);
      return;
    }
    const settling = edge || travel < held * SWIPE_SPEED;
    if (travel < (settling ? REST_RADIUS : PEN_START)) {
      if (!ending) {
        pending.push(event);
        return;
      }
      if (held >= HOLD_MS) return;
    }
    begin(start);
    if (active !== null) {
      for (const point of pending) sample(point);
      pending.length = 0;
      sample(event);
    }
  }

  function lift(event) {
    if (dragPan && event.pointerId === dragPan.pointerId) {
      dragPan = null;
      canvas.classList?.remove('panning-active');
      return;
    }
    if (active === event.pointerId) finish();
    if (!touches.has(event.pointerId)) return;
    touches.delete(event.pointerId);
    if (multi && touches.size < 2) pinch = null;
    if (!touches.size) {
      multi = false;
      pinch = null;
    }
  }

  canvas.onpointermove = event => move(event);
  canvas.onpointerup = event => { move(event, true); lift(event); };
  canvas.onpointercancel = canvas.onlostpointercapture = lift;
  canvas.oncontextmenu = event => event.preventDefault();
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    opts.onDrawStart?.();
    const rect = canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    const wx = (sx - panX) / scale;
    const wy = (sy - panY) / scale;
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
    scale = clamp(scale * factor, MIN_ZOOM, MAX_ZOOM);
    panX = sx - wx * scale;
    panY = sy - wy * scale;
    overview = false;
    render();
  }, { passive: false });
  for (const name of ['gesturestart', 'gesturechange']) {
    canvas.addEventListener(name, event => event.preventDefault(), { passive: false });
  }
  window.addEventListener('keydown', event => {
    if (event.code !== 'Space' || event.repeat) return;
    const tag = event.target?.tagName;
    if (tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || event.target?.closest?.('dialog')) return;
    event.preventDefault();
    spaceHeld = true;
    canvas.classList?.add('panning');
  });
  window.addEventListener('keyup', event => {
    if (event.code !== 'Space') return;
    spaceHeld = false;
    canvas.classList?.remove('panning');
  });
  window.addEventListener('blur', () => {
    spaceHeld = false;
    canvas.classList?.remove('panning');
    resetPointers();
  });
  new ResizeObserver(resize).observe(canvas);
  resize();

  function clear() {
    if (!strokes.length) return;
    checkExpiry();
    finish();
    if (!discarded) {
      discarded = { strokes, right, bottom, until: Date.now() + UNDO_MS };
      timeout = setTimeout(expire, UNDO_MS);
    }
    strokes = [];
    undoSteps = 0;
    redoStack = [];
    right = bottom = 0;
    scale = 1;
    panX = panY = 0;
    overview = false;
    save();
    resize();
    syncButtons();
  }

  function undo() {
    checkExpiry();
    if (discarded) {
      active = null;
      ({ strokes, right, bottom } = discarded);
      forget();
      redoStack = [];
      undoSteps = Math.min(MAX_UNDO, strokes.length);
      save();
      resize();
      syncButtons();
      return;
    }
    if (undoSteps <= 0 || !strokes.length || active !== null) return;
    const popped = strokes.pop();
    redoStack.push(popped);
    if (redoStack.length > MAX_UNDO) redoStack.shift();
    undoSteps--;
    recalcBounds();
    save();
    render();
    syncButtons();
  }

  function redo() {
    checkExpiry();
    if (!redoStack.length || active !== null) return;
    if (discarded) expire();
    const stroke = redoStack.pop();
    strokes.push(stroke);
    undoSteps = Math.min(MAX_UNDO, undoSteps + 1);
    recalcBounds();
    save();
    render();
    syncButtons();
  }

  function autoFit() {
    const { width: cssW, height: cssH } = canvas.getBoundingClientRect();
    if (!cssW || !cssH) return;
    const bounds = contentBounds();
    if (!bounds) {
      scale = 1;
      panX = panY = 0;
      overview = false;
    } else {
      const padX = 16, padTop = 52, padBottom = 72;
      const availW = Math.max(cssW - padX * 2, 40);
      const availH = Math.max(cssH - padTop - padBottom, 40);
      const bw = Math.max(bounds.maxX - bounds.minX, MM * 4);
      const bh = Math.max(bounds.maxY - bounds.minY, MM * 4);
      scale = clamp(Math.min(availW / bw, availH / bh), MIN_ZOOM, MAX_ZOOM);
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cy = (bounds.minY + bounds.maxY) / 2;
      panX = cssW / 2 - cx * scale;
      panY = padTop + availH / 2 - cy * scale;
      overview = true;
    }
    render();
  }

  function resetZoom() {
    const { width: cssW, height: cssH } = canvas.getBoundingClientRect();
    if (!cssW || !cssH) return;
    const bounds = contentBounds();
    scale = 1;
    if (bounds) {
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cy = (bounds.minY + bounds.maxY) / 2;
      panX = cssW / 2 - cx;
      panY = cssH / 2 - cy;
    } else {
      panX = panY = 0;
    }
    overview = false;
    render();
  }

  window.addEventListener('pagehide', resetPointers);
  window.addEventListener('pageshow', restore);
  window.addEventListener('focus', restore);
  if (store) {
    window.addEventListener('storage', event => {
      if (event.key === store.key || event.key === null) restore();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) resetPointers();
      else restore();
    });
    restore();
  }
  return { clear, undo, redo, autoFit, resetZoom, getView: () => ({ scale, panX, panY, overview }) };
}

function onPress(button, action) {
  button.onpointerup = event => {
    if (event.pointerType === 'touch' && event.isPrimary && !button.disabled &&
        button.contains(document.elementFromPoint(event.clientX, event.clientY))) action();
  };
  button.onclick = event => {
    if (event.pointerType !== 'touch' && !button.disabled) action();
  };
}

function start() {
  const el = id => document.getElementById(id);
  const trash = el('trash');
  const undo = el('undo');
  const redo = el('redo');
  const eraserWidth = el('eraserWidth');
  const toolDock = el('toolDock');
  const eraserPopover = el('eraserPopover');
  const dockEraserSize = el('dockEraserSize');
  const autoFitBtn = el('autoFit');
  const zoomReset = el('zoomReset');
  const main = document.querySelector('main');
  const dialog = el('guideBox');
  const toast = el('toast');
  let toastTimer = 0;

  function showToast(message, durationMs = 1800) {
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.textContent = String(message ?? '');
    if (typeof toast.showPopover === 'function') {
      try { if (toast.matches(':popover-open')) toast.hidePopover(); } catch {}
      try { toast.showPopover(); } catch {}
    }
    toast.classList.add('show');
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      if (typeof toast.hidePopover === 'function') {
        try { if (toast.matches(':popover-open')) toast.hidePopover(); } catch {}
      }
    }, durationMs);
  }

  const eraserKey = 'scratchPaper.eraserWidth';
  const penKey = 'scratchPaper.penColor';
  const langKey = 'scratchPaper.language';

  for (const n of ERASER_OPTIONS) eraserWidth.add(new Option(n + ' mm', n));
  eraserWidth.value = DEFAULT_ERASER;
  try {
    const saved = Number(localStorage.getItem(eraserKey));
    if (Number.isInteger(saved) && saved >= 1 && saved <= MAX_ERASER) {
      if (!ERASER_OPTIONS.includes(saved)) eraserWidth.add(new Option(saved + ' mm', saved));
      eraserWidth.value = String(saved);
    }
  } catch {}

  let lastPen = 'blue';
  try {
    const savedPen = localStorage.getItem(penKey);
    if (savedPen === 'blue' || savedPen === 'black' || savedPen === 'red') lastPen = savedPen;
  } catch {}
  let currentTool = lastPen;

  function syncEraserUI() {
    const val = eraserWidth.value;
    el('eraserSize').textContent = val + ' mm';
    dockEraserSize.textContent = val;
    for (const btn of eraserPopover.querySelectorAll('button[data-width]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.width === val));
    }
  }

  function setEraserValue(val) {
    const n = Number(val);
    if (!Number.isInteger(n) || n < 1 || n > MAX_ERASER) return;
    eraserWidth.value = String(n);
    syncEraserUI();
    try { localStorage.setItem(eraserKey, String(n)); } catch {}
  }

  function syncToolUI() {
    for (const btn of toolDock.querySelectorAll('.pen-btn')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.tool === currentTool));
    }
    el('eraser').hidden = currentTool !== 'eraser';
  }

  function selectTool(tool) {
    currentTool = tool;
    if (tool !== 'eraser') {
      lastPen = tool;
      try { localStorage.setItem(penKey, tool); } catch {}
    }
    syncToolUI();
  }

  function closePopover() {
    eraserPopover.hidden = true;
  }

  function updateGrid(viewScale, isOverview, viewX, viewY) {
    const baseGrid = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--grid')) || 40;
    const step = Math.max(baseGrid * viewScale, 6);
    const alpha = viewScale >= 0.5 ? 0.14 : viewScale <= 0.3 ? 0 : 0.14 * (viewScale - 0.3) / 0.2;
    const modX = ((viewX % step) + step) % step;
    const modY = ((viewY % step) + step) % step;
    main.style.setProperty('--grid-step', step.toFixed(2) + 'px');
    main.style.setProperty('--grid-x', modX.toFixed(2) + 'px');
    main.style.setProperty('--grid-y', modY.toFixed(2) + 'px');
    main.style.setProperty('--grid-alpha', alpha.toFixed(4));
    zoomReset.textContent = Math.round(viewScale * 100) + '%';
    autoFitBtn.setAttribute('aria-pressed', String(isOverview));
  }

  syncEraserUI();
  eraserWidth.onchange = () => setEraserValue(eraserWidth.value);

  const inkKey = 'scratchPaper.ink.v1' + (location.protocol === 'file:' ? ':' + location.pathname : '');
  const inkStore = {
    key: inkKey,
    read() {
      try { return localStorage.getItem(inkKey); } catch { return null; }
    },
    write(raw) {
      try {
        if (raw === null) localStorage.removeItem(inkKey);
        else localStorage.setItem(inkKey, raw);
      } catch (err) {
        throw err;
      }
    },
    warn(failed) { el('saveWarning').hidden = !failed; }
  };

  const paper = setupPaper(el('paper'), (hasInk, canUndo, canRedo = false) => {
    trash.disabled = !hasInk;
    undo.disabled = !canUndo;
    redo.disabled = !canRedo;
  }, () => Number(eraserWidth.value), inkStore, {
    getTool: () => currentTool,
    onDrawStart: closePopover,
    onView: updateGrid
  });

  syncToolUI();

  for (const id of ['penBlue', 'penBlack', 'penRed']) {
    const btn = el(id);
    onPress(btn, () => {
      closePopover();
      selectTool(btn.dataset.tool);
    });
  }

  const penEraser = el('penEraser');
  let holdTimer = null;
  let longPressed = false;
  function clearHold() {
    clearTimeout(holdTimer);
    holdTimer = null;
  }
  penEraser.onpointerdown = event => {
    if (event.button !== 0) return;
    longPressed = false;
    clearHold();
    holdTimer = setTimeout(() => {
      longPressed = true;
      selectTool('eraser');
      eraserPopover.hidden = false;
    }, LONG_PRESS_MS);
  };
  penEraser.onpointerup = event => {
    clearHold();
    if (longPressed) { longPressed = false; return; }
    if (event.pointerType === 'touch' && event.isPrimary &&
        penEraser.contains(document.elementFromPoint(event.clientX, event.clientY))) {
      closePopover();
      selectTool(currentTool === 'eraser' ? lastPen : 'eraser');
    }
  };
  penEraser.onpointercancel = penEraser.onpointerleave = clearHold;
  penEraser.onclick = event => {
    if (event.pointerType === 'touch') return;
    if (longPressed) { longPressed = false; return; }
    closePopover();
    selectTool(currentTool === 'eraser' ? lastPen : 'eraser');
  };
  penEraser.oncontextmenu = event => {
    event.preventDefault();
    clearHold();
    selectTool('eraser');
    eraserPopover.hidden = !eraserPopover.hidden;
  };

  for (const btn of eraserPopover.querySelectorAll('button[data-width]')) {
    onPress(btn, () => {
      setEraserValue(btn.dataset.width);
      selectTool('eraser');
      closePopover();
    });
  }

  document.addEventListener('pointerdown', event => {
    if (!eraserPopover.hidden && !eraserPopover.contains(event.target) && !penEraser.contains(event.target)) {
      closePopover();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !eraserPopover.hidden) closePopover();
    if (event.altKey || dialog?.open) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) paper.redo();
      else paper.undo();
    } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      paper.redo();
    }
  });

  onPress(autoFitBtn, () => { closePopover(); paper.autoFit(); });
  onPress(zoomReset, () => { closePopover(); paper.resetZoom(); });
  onPress(trash, paper.clear);
  onPress(undo, paper.undo);
  onPress(redo, paper.redo);

  const language = el('language');
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  try { choice ||= matchLanguage(localStorage.getItem(langKey)); } catch {}
  el('release').textContent = RELEASE;
  language.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) language.add(new Option(text.name, code));

  function translate() {
    const code = choice || detectLanguage(navigator.languages, navigator.language);
    const t = messages[code];
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = t.appTitle;
    trash.title = t.discard;
    undo.title = t.undo;
    redo.title = t.redo;
    language.options[0].textContent = t.auto;
    language.value = choice || 'auto';
    el('language').setAttribute('aria-label', t.language);
    el('close').setAttribute('aria-label', t.close);
    for (const node of document.querySelectorAll('[data-label]')) {
      node.setAttribute('aria-label', t[node.dataset.label]);
    }
    for (const node of document.querySelectorAll('[data-text]')) node.textContent = t[node.dataset.text];
    const moreApps = el('moreApps');
    if (moreApps) moreApps.setAttribute('aria-label', t.moreAppsAria);
    const fb = el('feedback');
    if (fb) {
      const ver = typeof RELEASE === 'string' ? RELEASE : '';
      const params = new URLSearchParams({ app: 'scratch-paper', v: ver, lang: code });
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
    }
  }

  language.onchange = () => {
    choice = matchLanguage(language.value);
    try {
      if (choice) localStorage.setItem(langKey, choice);
      else localStorage.removeItem(langKey);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });

  const help = el('help');
  onPress(help, () => {
    closePopover();
    if (!dialog.open) {
      dialog.showModal();
      dialog.scrollTop = 0;
    }
  });

  const shareBtn = el('share');
  if (shareBtn) {
    shareBtn.onclick = async () => {
      const code = choice || detectLanguage(navigator.languages, navigator.language);
      const t = messages[code];
      const url = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : '';
      const title = document.title;
      const summary = url ? `${title} — ${url}` : title;
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share(url ? { title, text: title, url } : { title, text: title });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(summary);
          showToast(t.shareCopied);
          return;
        } catch {}
      }
      try {
        const area = document.createElement('textarea');
        area.value = summary;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        showToast(ok ? t.shareCopied : t.shareFailed);
      } catch {
        showToast(t.shareFailed);
      }
    };
  }
  translate();
}

if (typeof module !== 'undefined') module.exports = { setupPaper, MM, INK, PEN_COLORS };
else start();
