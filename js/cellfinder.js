/* Finds every white blood cell in a blood smear photo, by how its stained centre absorbs light.
   Works on a photo shrunk to 640 pixels on its long side. Returns one box per cell centre.
   © 2026 Venkat. All rights reserved. */
(function (root) {
  "use strict";
  var LONG = 640;
  var WHOLE = 0.7, GAP = 0.3, MAX_JOIN = 2.0, NEAR = 0.22, REF = 0.8;   // joining the lobes of one centre
  var MIN_SIDE = 0.42, MIN_AREA = 0.15, MIN_WIDTH = 0.5;                // dropping platelets and specks

  function percentile(sorted, q) {
    var i = (sorted.length - 1) * q / 100, a = Math.floor(i), b = Math.min(a + 1, sorted.length - 1);
    return sorted[a] + (sorted[b] - sorted[a]) * (i - a);
  }
  function blur(a, w, h) {                                       // 5 × 5 blur, edges mirrored
    var K = [0.0625, 0.25, 0.375, 0.25, 0.0625], tmp = new Float32Array(w * h), out = new Float32Array(w * h), x, y, j, s;
    function m(i, n) { if (n === 1) return 0; while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i; return i; }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      for (s = 0, j = -2; j <= 2; j++) s += K[j + 2] * a[y * w + (x + j >= 0 && x + j < w ? x + j : m(x + j, w))];
      tmp[y * w + x] = s;
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      for (s = 0, j = -2; j <= 2; j++) s += K[j + 2] * tmp[(y + j >= 0 && y + j < h ? y + j : m(y + j, h)) * w + x];
      out[y * w + x] = s;
    }
    return out;
  }
  function parts(m, w, h, want, eight) {                         // connected areas; lab[i] = area number, 0 = none
    var lab = new Int32Array(w * h), stack = new Int32Array(w * h), list = [null];
    for (var s = 0; s < w * h; s++) {
      if (m[s] !== want || lab[s]) continue;
      var id = list.length, top = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
      stack[top++] = s; lab[s] = id;
      while (top) {
        var p = stack[--top], px = p % w, py = (p - px) / w; area++;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          if (!eight && dx && dy) continue;
          var nx = px + dx, ny = py + dy, q = ny * w + nx;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && m[q] === want && !lab[q]) { lab[q] = id; stack[top++] = q; }
        }
      }
      list.push({ x0: x0, y0: y0, x1: x1 + 1, y1: y1 + 1, area: area });
    }
    return { lab: lab, list: list };
  }
  function open3(m, w, h) {                                      // drop specks thinner than 3 pixels
    function pass(src, want) {
      var out = new Uint8Array(w * h);
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        var v = 1 - want;
        for (var j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1) && v !== want; j++)
          for (var i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) if (src[j * w + i] === want) { v = want; break; }
        out[y * w + x] = v;
      }
      return out;
    }
    return pass(pass(m, 0), 1);
  }
  function otsu(hist, n) {
    var mu = 0, q1 = 0, m1 = 0, best = 0, t = 0, i;
    for (i = 0; i < 256; i++) mu += i * hist[i] / n;
    for (i = 0; i < 256; i++) {
      var p = hist[i] / n; m1 *= q1; q1 += p; var q2 = 1 - q1;
      if (Math.min(q1, q2) < 1.2e-7) continue;
      m1 = (m1 + i * p) / q1;
      var m2 = (mu - q1 * m1) / q2, s = q1 * q2 * (m1 - m2) * (m1 - m2);
      if (s > best) { best = s; t = i; }
    }
    return t;
  }
  function side(b) { return Math.max(b.x1 - b.x0, b.y1 - b.y0); }
  function widest(list) { return list.reduce(function (a, b) { return Math.max(a, side(b)); }, 0); }

  // px: RGBA pixels, w × h (long side 640)
  function find(px, w, h) {
    var n = w * h, i, c, x, y;
    // 1. the black surround of a microscope photo doesn't count
    var dark = new Uint8Array(n), frame = new Uint8Array(n);
    for (i = 0; i < n; i++) dark[i] = Math.max(px[4 * i], px[4 * i + 1], px[4 * i + 2]) < 45 ? 1 : 0;
    var d = parts(dark, w, h, 1, true), isFrame = d.list.map(function (b) {
      return !!b && b.area > 0.01 * n && (b.x0 === 0 || b.y0 === 0 || b.x1 === w || b.y1 === h);
    });
    var used = 0;
    for (i = 0; i < n; i++) { if (isFrame[d.lab[i]]) frame[i] = 1; else used++; }
    if (used < 100) return [];
    // 2. how strongly each spot absorbs light, compared with the clear background
    var bg = [0, 1, 2].map(function (ch) {
      var v = new Uint8Array(used), k = 0;
      for (i = 0; i < n; i++) if (!frame[i]) v[k++] = px[4 * i + ch];
      return Math.max(percentile(v.sort(), 90), 60);
    });
    var F = new Float32Array(n), G = new Float32Array(n), od = [0, 0, 0];
    for (i = 0; i < n; i++) if (!frame[i]) {
      for (c = 0; c < 3; c++) od[c] = Math.max(0, Math.log((bg[c] + 1) / (px[4 * i + c] + 1)));
      F[i] = od[0] + od[1] - 2 * od[2];                          // high for the purple-blue centre of a white cell, low for red cells
    }
    for (i = 0; i < n; i++) G[i] = Math.max(0, Math.log((bg[1] + 1) / (px[4 * i + 1] + 1)));
    F = blur(F, w, h); G = blur(G, w, h);
    for (i = 0; i < n; i++) if (frame[i]) G[i] = 0;
    // 3. how big the cells around it are
    var top = Math.max(percentile(Float32Array.from(G).sort(), 99.5), 1e-3), g8 = new Uint8Array(n), hist = new Float64Array(256);
    for (i = 0; i < n; i++) { g8[i] = Math.min(255, G[i] / top * 255); if (!frame[i]) hist[g8[i]]++; }
    var cut = otsu(hist, used) * 0.8, W = w + 2, H = h + 2, fg = new Uint8Array(W * H);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) fg[(y + 1) * W + x + 1] = g8[y * w + x] > cut ? 1 : 0;
    var holes = parts(fg, W, H, 0, false), outside = holes.lab[0];
    for (i = 0; i < W * H; i++) { var o = holes.lab[i]; if (o && o !== outside && holes.list[o].area < 0.03 * n) fg[i] = 1; }
    var far = new Int32Array(W * H), wide = 0;                   // distance to the nearest clear spot
    for (y = 1; y < H - 1; y++) for (x = 1; x < W - 1; x++) {
      i = y * W + x; if (fg[i]) far[i] = 1 + Math.min(far[i - 1], far[i - W], far[i - W - 1], far[i - W + 1]);
    }
    for (y = H - 2; y > 0; y--) for (x = W - 2; x > 0; x--) {
      i = y * W + x; if (fg[i]) { far[i] = Math.min(far[i], 1 + Math.min(far[i + 1], far[i + W], far[i + W + 1], far[i + W - 1])); if (far[i] > wide) wide = far[i]; }
    }
    wide *= 2;
    var round = [];
    parts(fg, W, H, 1, true).list.forEach(function (b) {
      if (!b || b.area < 60 || b.x0 <= 1 || b.y0 <= 1 || b.x1 >= W - 1 || b.y1 >= H - 1) return;
      var ww = b.x1 - b.x0, hh = b.y1 - b.y0, full = b.area / (ww * hh);
      if (ww / hh >= 0.8 && ww / hh <= 1.25 && full >= 0.70 && full <= 0.86) round.push(2 * Math.sqrt(b.area / Math.PI));
    });
    var usual = round.length >= 4 ? percentile(round.sort(function (a, b) { return a - b; }), 60) : 0;
    // 4. the stained centres
    var vals = new Float32Array(used), k = 0;
    for (i = 0; i < n; i++) if (!frame[i]) vals[k++] = F[i];
    var T = Math.max(0.35, 0.42 * percentile(vals.sort(), 99.8)), mask = new Uint8Array(n);
    for (i = 0; i < n; i++) mask[i] = F[i] > T ? 1 : 0;
    var list = parts(open3(mask, w, h), w, h, 1, true).list.filter(function (b) { return b && b.area >= 12; });
    var ref = Math.max(usual, REF * widest(list));
    list = list.filter(function (b) { return b.area > 0.02 * ref * ref; });
    // 5. join the lobes of one centre, but not two full cells side by side
    function joinOne() {
      for (var a = 0; a < list.length; a++) for (var b = a + 1; b < list.length; b++) {
        var A = list[a], B = list[b];
        var dx = Math.max(A.x0 - B.x1, B.x0 - A.x1, 0), dy = Math.max(A.y0 - B.y1, B.y0 - A.y1, 0);
        var M = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), area: A.area + B.area };
        var both = Math.min(A.area, B.area) > WHOLE * ref * ref;
        var reach = both ? NEAR * ref : Math.max(NEAR * ref, GAP * Math.min(side(A), side(B)));
        if (Math.hypot(dx, dy) <= reach && side(M) <= MAX_JOIN * ref) { list[a] = M; list.splice(b, 1); return true; }
      }
      return false;
    }
    while (joinOne());
    ref = Math.max(ref, REF * widest(list));                     // joined lobes show the real size: one more round
    while (joinOne());
    // 6. keep what is big enough to be a white cell
    var bigSide = widest(list), bigArea = list.reduce(function (a, b) { return Math.max(a, b.area); }, 0);
    return list.filter(function (b) {
      var s = side(b);
      return s >= 0.55 * ref && b.area >= 0.12 * ref * ref && s >= MIN_WIDTH * wide && s >= MIN_SIDE * bigSide && b.area >= MIN_AREA * bigArea;
    }).map(function (b) {
      var edge = b.x0 <= 1 || b.y0 <= 1 || b.x1 >= w - 1 || b.y1 >= h - 1;
      for (var yy = Math.max(0, b.y0 - 3); yy < Math.min(h, b.y1 + 3) && !edge; yy++)
        for (var xx = Math.max(0, b.x0 - 3); xx < Math.min(w, b.x1 + 3); xx++) if (frame[yy * w + xx]) { edge = true; break; }
      return { box: [b.x0, b.y0, b.x1, b.y1], cut: edge };       // cut: the centre runs off the photo
    });
  }
  root.CellFinder = { LONG: LONG, find: find };
})(typeof window !== "undefined" ? window : globalThis);
