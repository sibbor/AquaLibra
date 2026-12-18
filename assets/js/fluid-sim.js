/*
 * AquaLibra unified fluid simulation
 * ----------------------------------------------------------------------------
 * ONE continuous body of water for the whole scene (pool basins, leaks, floods,
 * puddles). There are no per-basin meshes, portals or special cases: water is a
 * depth field `d` on a regular grid, and the only things that exist are walls
 * (solid cells) and open ground. Everything else emerges from the physics:
 *
 *   - waves / rings / sloshing   -> gravity waves of the shallow-water equations
 *   - walls stop waves & flow     -> solid cells carry no flux (waves reflect)
 *   - divider between two basins  -> waves cannot cross until the wall is removed
 *   - leaks, floods, puddles      -> water simply flows out over open ground
 *   - two basins merging          -> flux through the opening equalises the levels
 *   - puddle fading               -> thin films evaporate / seep away
 *
 * Model: "virtual pipes" shallow-water scheme (Mei, Decaudin & Hu 2007).
 * Per cell: depth d [m] and four outflow fluxes [m^3/s]. Per sub-step
 *     f_ij <- max(0, (f_ij + dt * g * dEff * (H_i - H_j)) / (1 + dt * friction))
 *     K     = min(1, d_i * dx^2 / (sum_out * dt))            (no negative depth)
 *     d_i  += dt * (sum_in - sum_out) / dx^2
 * with H = bed + d (flat bed => H = d) and dEff = max(H_i, H_j) (depth above sill).
 *
 * Performance: typed arrays only, zero per-frame allocation, the solver sleeps
 * when the water is at rest and is never run while water is hidden.
 *
 * The file has two halves: `Core` (pure maths, no WebGL, testable in Node) and
 * `View` (three.js rendering: surface, floor tint, wall tint and spray drops).
 */
(function (root) {
  'use strict';

  var GRAV = 9.81;
  var BED_Y = 0.014; // height of the pool slab / ground in scene units (m)

  /* ==========================================================================
   * CORE — shallow-water solver
   * ======================================================================== */

  function Core() {
    this.W = 0; this.H = 0; this.n = 0;
    this.dx = 0.125; this.ox = 0; this.oz = 0;
    this.wallTop = 1.5;
    this.solid = null;
    this.d = null;
    this.fR = null; this.fL = null; this.fD = null; this.fU = null;
    this.vx = null; this.vz = null;
    this.target = null;           // per-cell fill target depth (0 = no source)
    this.srcCount = 0;
    this.drainOff = false;
    this.drainRate = 0.95;        // m/s, used when water is switched off
    this.fillRate = 0.30;         // m/s, rising level when a basin is filled
    this.fricBase = 0.34;         // 1/s  linear damping (lets rings reflect before settling)
    this.fricMan = 0.02;          // roughness: thin sheets flow slower than deep water
    this.thinDepth = 0.02;        // below this a film evaporates / seeps away
    this.evapBase = 0.0025;       // m/s
    this.evapK = 0.35;            // 1/s
    this.sleeping = true;
    this.quiet = 0;
    this.maxDepth = 0;
    this.volume = 0;              // m^3 currently in the simulation
    this.flow = 0;                // sum of all cell outflows, m^3/s (activity)
    this.lostTotal = 0;           // m^3 that left through the open domain edge
    this.thinCells = 0;
    this.stepped = false;
    this.version = 0;             // bumps whenever depth data changed
    this.geomVersion = 0;         // bumps whenever grid or solid mask changed
    this.candCell = new Int32Array(6);
    this.candKey = new Float32Array(6);
    this.candCount = 0;
    this.seed = 0x2545F491;
  }

  /** Small deterministic xorshift RNG in [0,1) — keeps the solver allocation free. */
  Core.prototype.rand = function () {
    var s = this.seed;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.seed = s;
    return ((s >>> 0) % 16777216) / 16777216;
  };

  /**
   * (Re)configures the grid and the wall mask. Existing water is kept and
   * re-mapped by position, so editing the drawing never resets the water.
   * Water that ends up inside a newly placed wall is pushed into its neighbours.
   */
  Core.prototype.configure = function (ox, oz, W, H, dx, solid, wallTop) {
    var n = W * H, i, j, k;
    var same = (this.W === W && this.H === H && Math.abs(this.dx - dx) < 1e-9 &&
      Math.abs(this.ox - ox) < 1e-6 && Math.abs(this.oz - oz) < 1e-6);
    var geomChanged = !same;
    if (!same) {
      var od = this.d, ofR = this.fR, ofL = this.fL, ofD = this.fD, ofU = this.fU, otg = this.target;
      var oW = this.W, oH = this.H, oox = this.ox, ooz = this.oz, odx = this.dx;
      this.W = W; this.H = H; this.n = n; this.dx = dx; this.ox = ox; this.oz = oz;
      this.solid = new Uint8Array(n);
      this.d = new Float32Array(n);
      this.fR = new Float32Array(n); this.fL = new Float32Array(n);
      this.fD = new Float32Array(n); this.fU = new Float32Array(n);
      this.vx = new Float32Array(n); this.vz = new Float32Array(n);
      this.target = new Float32Array(n);
      if (od && Math.abs(odx - dx) < 1e-9) {
        var sx = Math.round((oox - ox) / dx), sz = Math.round((ooz - oz) / dx);
        for (j = 0; j < oH; j++) {
          var nj = j + sz;
          if (nj < 0 || nj >= H) continue;
          for (k = 0; k < oW; k++) {
            var nk = k + sx;
            if (nk < 0 || nk >= W) continue;
            var oi = j * oW + k, ni = nj * W + nk;
            this.d[ni] = od[oi]; this.fR[ni] = ofR[oi]; this.fL[ni] = ofL[oi];
            this.fD[ni] = ofD[oi]; this.fU[ni] = ofU[oi]; this.target[ni] = otg[oi];
          }
        }
      }
    }
    this.wallTop = wallTop;
    var s = this.solid, d = this.d;
    for (i = 0; i < n; i++) {
      var ns = solid[i] ? 1 : 0;
      if (s[i] !== ns) { s[i] = ns; geomChanged = true; }
    }
    var Wn = this.W, Hn = this.H, tg = this.target;
    for (i = 0; i < n; i++) {
      if (!s[i]) continue;
      if (d[i] > 0) {
        var x = i % Wn, z = (i / Wn) | 0, cnt = 0;
        if (x > 0 && !s[i - 1]) cnt++;
        if (x + 1 < Wn && !s[i + 1]) cnt++;
        if (z > 0 && !s[i - Wn]) cnt++;
        if (z + 1 < Hn && !s[i + Wn]) cnt++;
        if (cnt > 0) {
          var share = d[i] / cnt;
          if (x > 0 && !s[i - 1]) d[i - 1] += share;
          if (x + 1 < Wn && !s[i + 1]) d[i + 1] += share;
          if (z > 0 && !s[i - Wn]) d[i - Wn] += share;
          if (z + 1 < Hn && !s[i + Wn]) d[i + Wn] += share;
        }
        d[i] = 0;
      }
      this.fR[i] = 0; this.fL[i] = 0; this.fD[i] = 0; this.fU[i] = 0;
      tg[i] = 0;
    }
    var sc = 0;
    for (i = 0; i < n; i++) if (tg[i] > 0) sc++;
    this.srcCount = sc;
    if (geomChanged) this.geomVersion++;
    this.version++;
    this.wake();
  };

  Core.prototype.wake = function () { this.sleeping = false; this.quiet = 0; };

  /** Removes all water (grid and walls are kept). */
  Core.prototype.clear = function () {
    if (!this.n) return;
    this.d.fill(0); this.fR.fill(0); this.fL.fill(0); this.fD.fill(0); this.fU.fill(0);
    this.vx.fill(0); this.vz.fill(0); this.target.fill(0);
    this.srcCount = 0; this.drainOff = false;
    this.volume = 0; this.maxDepth = 0; this.flow = 0; this.thinCells = 0; this.candCount = 0;
    this.sleeping = true; this.quiet = 0;
    this.version++;
  };

  /** Instantly sets depth = level in all masked (non-wall) cells. */
  Core.prototype.setDepthMask = function (mask, level) {
    for (var i = 0; i < this.n; i++) {
      if (mask[i] && !this.solid[i]) { this.d[i] = level; this.target[i] = 0; }
    }
    this._recount();
    this.version++; this.wake();
  };

  /** Starts filling masked cells (like inlets running) until they reach `level`. */
  Core.prototype.riseMask = function (mask, level) {
    for (var i = 0; i < this.n; i++) {
      if (mask[i] && !this.solid[i] && this.d[i] < level) this.target[i] = level;
    }
    this._recount();
    this.wake();
  };

  Core.prototype._recount = function () {
    var sc = 0;
    for (var i = 0; i < this.n; i++) if (this.target[i] > 0) sc++;
    this.srcCount = sc;
  };

  /** Advances the simulation by one frame (internally sub-stepped for stability). */
  Core.prototype.step = function (dtFrame) {
    this.stepped = false;
    if (!this.n) return false;
    var hasSrc = this.srcCount > 0 || this.drainOff;
    if (this.sleeping && !hasSrc) return false;
    var rem = dtFrame > 0.05 ? 0.05 : dtFrame;
    if (rem <= 0) return false;
    var dmax = this.maxDepth > 0.05 ? this.maxDepth : 0.05;
    var c = Math.sqrt(GRAV * dmax);
    if (c < 0.7) c = 0.7;
    var dtMax = 0.32 * this.dx / c;           // CFL condition
    var ns = Math.ceil(rem / dtMax);
    if (ns > 8) ns = 8;
    if (ns < 1) ns = 1;
    var dt = rem / ns;
    for (var s = 0; s < ns; s++) this._sub(dt);
    this._velocities();
    this.stepped = true;
    this.version++;
    if (!hasSrc && this.flow < 1e-4 && this.thinCells === 0) {
      if (++this.quiet > 45) this.sleeping = true;
    } else {
      this.quiet = 0;
    }
    return true;
  };

  Core.prototype._sub = function (dt) {
    var W = this.W, H = this.H, d = this.d, solid = this.solid;
    var fR = this.fR, fL = this.fL, fD = this.fD, fU = this.fU;
    var dx = this.dx, area = dx * dx, gdt = GRAV * dt;
    var fb = this.fricBase, fm = this.fricMan;
    var flow = 0, lost = 0;
    var x, z, i, j, di, dj, de, fr, r, l, dn, up, sum, vol, k;

    // ---- pass 1: accelerate pipe fluxes from the head difference to each neighbour
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        if (solid[i]) { fR[i] = 0; fL[i] = 0; fD[i] = 0; fU[i] = 0; continue; }
        di = d[i];
        r = 0; l = 0; dn = 0; up = 0;
        // +x neighbour (outside the grid acts as an empty, open drain)
        if (x + 1 < W) { j = i + 1; dj = solid[j] ? -1 : d[j]; } else dj = 0;
        if (dj >= 0) {
          de = di > dj ? di : dj;
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            r = (fR[i] + gdt * de * (di - dj)) / (1 + dt * fr);
            if (r < 0) r = 0;
          }
        }
        // -x
        if (x > 0) { j = i - 1; dj = solid[j] ? -1 : d[j]; } else dj = 0;
        if (dj >= 0) {
          de = di > dj ? di : dj;
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            l = (fL[i] + gdt * de * (di - dj)) / (1 + dt * fr);
            if (l < 0) l = 0;
          }
        }
        // +z
        if (z + 1 < H) { j = i + W; dj = solid[j] ? -1 : d[j]; } else dj = 0;
        if (dj >= 0) {
          de = di > dj ? di : dj;
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            dn = (fD[i] + gdt * de * (di - dj)) / (1 + dt * fr);
            if (dn < 0) dn = 0;
          }
        }
        // -z
        if (z > 0) { j = i - W; dj = solid[j] ? -1 : d[j]; } else dj = 0;
        if (dj >= 0) {
          de = di > dj ? di : dj;
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            up = (fU[i] + gdt * de * (di - dj)) / (1 + dt * fr);
            if (up < 0) up = 0;
          }
        }
        sum = r + l + dn + up;
        if (sum > 0) {
          vol = di * area;
          if (sum * dt > vol) {                     // never drain more than the cell holds
            k = vol / (sum * dt);
            r *= k; l *= k; dn *= k; up *= k; sum *= k;
          }
          flow += sum;
          if (x + 1 === W) lost += r;
          if (x === 0) lost += l;
          if (z + 1 === H) lost += dn;
          if (z === 0) lost += up;
        }
        fR[i] = r; fL[i] = l; fD[i] = dn; fU[i] = up;
      }
    }

    // ---- pass 2: update depths from the net flux, plus sources / sinks
    var thinD = this.thinDepth, evB = this.evapBase * dt, evK = this.evapK * dt;
    var target = this.target, src = this.srcCount, fillDt = this.fillRate * dt;
    var drainOff = this.drainOff, drainDt = this.drainRate * dt;
    var maxD = 0, tot = 0, thin = 0, nd, inn, tg;
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        if (solid[i]) continue;
        inn = 0;
        if (x > 0) inn += fR[i - 1];
        if (x + 1 < W) inn += fL[i + 1];
        if (z > 0) inn += fD[i - W];
        if (z + 1 < H) inn += fU[i + W];
        nd = d[i] + dt * (inn - (fR[i] + fL[i] + fD[i] + fU[i])) / area;
        if (nd < thinD && nd > 0) nd -= evB + evK * nd;   // thin film seeps away
        if (src > 0) {
          tg = target[i];
          if (tg > 0) {
            if (nd < tg) nd += (tg - nd < fillDt) ? (tg - nd) : fillDt;
            if (nd >= tg - 1e-5) { target[i] = 0; this.srcCount--; src--; }
          }
        }
        if (drainOff && nd > 0) nd -= drainDt;
        if (nd < 0) nd = 0;
        d[i] = nd;
        if (nd > maxD) maxD = nd;
        tot += nd;
        if (nd > 0 && nd < thinD) thin++;
      }
    }
    this.maxDepth = maxD;
    this.volume = tot * area;
    this.flow = flow;
    this.thinCells = thin;
    this.lostTotal += lost * dt;
  };

  /** Cell velocities (for flow streaks / foam) + weighted picking of spray sources. */
  Core.prototype._velocities = function () {
    var W = this.W, H = this.H, d = this.d, solid = this.solid, dx = this.dx;
    var fR = this.fR, fL = this.fL, fD = this.fD, fU = this.fU, vx = this.vx, vz = this.vz;
    var x, z, i, ql, qr, qu, qd, dm, ux, uz, spd, w, g, key, m, minI, minK;
    var cc = this.candCell, ck = this.candKey, K = 6;
    for (m = 0; m < K; m++) { cc[m] = -1; ck[m] = 0; }
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        if (solid[i]) { vx[i] = 0; vz[i] = 0; continue; }
        ql = x > 0 ? (fR[i - 1] - fL[i]) : -fL[i];
        qr = x + 1 < W ? (fR[i] - fL[i + 1]) : fR[i];
        qu = z > 0 ? (fD[i - W] - fU[i]) : -fU[i];
        qd = z + 1 < H ? (fD[i] - fU[i + W]) : fD[i];
        dm = d[i] < 0.03 ? 0.03 : d[i];
        ux = 0.5 * (ql + qr) / (dx * dm);
        uz = 0.5 * (qu + qd) / (dx * dm);
        if (ux > 8) ux = 8; else if (ux < -8) ux = -8;
        if (uz > 8) uz = 8; else if (uz < -8) uz = -8;
        vx[i] = ux; vz[i] = uz;
        spd = ux * ux + uz * uz;
        if (spd > 0.64 && d[i] > 0.006) {
          // fast water + steep surface = where real water throws droplets
          g = 0;
          if (x > 0) g += Math.abs(d[i] - d[i - 1]);
          if (x + 1 < W) g += Math.abs(d[i] - d[i + 1]);
          if (z > 0) g += Math.abs(d[i] - d[i - W]);
          if (z + 1 < H) g += Math.abs(d[i] - d[i + W]);
          w = spd * (0.4 + 5 * g);
          key = w * (0.25 + this.rand());
          minI = 0; minK = ck[0];
          for (m = 1; m < K; m++) if (ck[m] < minK) { minK = ck[m]; minI = m; }
          if (key > minK) { cc[minI] = i; ck[minI] = key; }
        }
      }
    }
    var cnt = 0;
    for (m = 0; m < K; m++) if (cc[m] >= 0) cnt++;
    this.candCount = cnt;
  };

  /* ---------------- interaction ---------------- */

  /**
   * Zero-mean "Ricker" displacement of the water surface: a hump with a trough
   * around it. Because it adds no net volume it radiates clean expanding rings
   * that reflect off walls — exactly what a dropped object does.
   */
  Core.prototype.impulse = function (mx, mz, amp, sigma) {
    if (!this.n) return;
    var dx = this.dx, W = this.W, H = this.H;
    var cx = (mx - this.ox) / dx - 0.5, cz = (mz - this.oz) / dx - 0.5;
    var R = Math.ceil(3 * sigma / dx) + 1;
    var i0 = Math.max(0, Math.floor(cx) - R), i1 = Math.min(W - 1, Math.ceil(cx) + R);
    var j0 = Math.max(0, Math.floor(cz) - R), j1 = Math.min(H - 1, Math.ceil(cz) + R);
    var s2 = sigma * sigma;
    for (var j = j0; j <= j1; j++) {
      for (var i = i0; i <= i1; i++) {
        var idx = j * W + i;
        if (this.solid[idx] || this.d[idx] < 0.02) continue;
        var rx = (i - cx) * dx, rz = (j - cz) * dx;
        var r2 = rx * rx + rz * rz;
        if (r2 > 9 * s2) continue;
        var wgt = (2 - r2 / s2) * Math.exp(-r2 / (2 * s2));
        var nd = this.d[idx] + amp * wgt;
        this.d[idx] = nd < 0 ? 0 : nd;
      }
    }
    this.version++; this.wake();
  };

  /** Pushes water along (dirX, dirZ) with a velocity change of `speed` m/s (boat wake, inlet jets). */
  Core.prototype.push = function (mx, mz, dirX, dirZ, speed, sigma) {
    if (!this.n) return;
    var dx = this.dx, W = this.W, H = this.H;
    var cx = (mx - this.ox) / dx - 0.5, cz = (mz - this.oz) / dx - 0.5;
    var R = Math.ceil(2.5 * sigma / dx) + 1;
    var i0 = Math.max(0, Math.floor(cx) - R), i1 = Math.min(W - 1, Math.ceil(cx) + R);
    var j0 = Math.max(0, Math.floor(cz) - R), j1 = Math.min(H - 1, Math.ceil(cz) + R);
    var s2 = sigma * sigma;
    for (var j = j0; j <= j1; j++) {
      for (var i = i0; i <= i1; i++) {
        var idx = j * W + i;
        if (this.solid[idx] || this.d[idx] < 0.03) continue;
        var rx = (i - cx) * dx, rz = (j - cz) * dx;
        var r2 = rx * rx + rz * rz;
        if (r2 > 6.25 * s2) continue;
        var df = speed * Math.exp(-r2 / (2 * s2)) * this.d[idx] * dx;
        if (dirX > 0) this.fR[idx] += dirX * df; else this.fL[idx] -= dirX * df;
        if (dirZ > 0) this.fD[idx] += dirZ * df; else this.fU[idx] -= dirZ * df;
      }
    }
    this.wake();
  };

  /* ---------------- queries ---------------- */

  Core.prototype.indexAt = function (mx, mz) {
    var gx = Math.floor((mx - this.ox) / this.dx), gz = Math.floor((mz - this.oz) / this.dx);
    if (gx < 0 || gz < 0 || gx >= this.W || gz >= this.H) return -1;
    return gz * this.W + gx;
  };

  Core.prototype.depthAt = function (mx, mz) {
    var i = this.indexAt(mx, mz);
    if (i < 0 || this.solid[i]) return 0;
    return this.d[i];
  };

  Core.prototype.isSolidAt = function (mx, mz) {
    var i = this.indexAt(mx, mz);
    return i >= 0 && this.solid[i] === 1;
  };

  /** Water volume inside a cell mask (m^3). */
  Core.prototype.volumeIn = function (mask) {
    var v = 0;
    for (var i = 0; i < this.n; i++) if (mask[i]) v += this.d[i];
    return v * this.dx * this.dx;
  };

  Core.prototype.maxDepthIn = function (mask) {
    var m = 0;
    for (var i = 0; i < this.n; i++) if (mask[i] && this.d[i] > m) m = this.d[i];
    return m;
  };

  /** Net flow (m^3/s) leaving the masked region across its open boundary. */
  Core.prototype.fluxOut = function (mask) {
    var W = this.W, H = this.H, q = 0;
    for (var z = 0; z < H; z++) {
      for (var x = 0; x < W; x++) {
        var i = z * W + x;
        if (!mask[i] || this.solid[i]) continue;
        var j;
        if (x + 1 < W) { j = i + 1; if (!mask[j] && !this.solid[j]) q += this.fR[i] - this.fL[j]; }
        else q += this.fR[i];
        if (x > 0) { j = i - 1; if (!mask[j] && !this.solid[j]) q += this.fL[i] - this.fR[j]; }
        else q += this.fL[i];
        if (z + 1 < H) { j = i + W; if (!mask[j] && !this.solid[j]) q += this.fD[i] - this.fU[j]; }
        else q += this.fD[i];
        if (z > 0) { j = i - W; if (!mask[j] && !this.solid[j]) q += this.fU[i] - this.fD[j]; }
        else q += this.fU[i];
      }
    }
    return q;
  };

  /** Counts separate openings (runs of open faces) and their total width for a region. */
  Core.prototype.openings = function (mask, out) {
    var W = this.W, H = this.H, dx = this.dx, solid = this.solid;
    var count = 0, faces = 0;
    for (var dir = 0; dir < 4; dir++) {
      for (var z = 0; z < H; z++) {
        for (var x = 0; x < W; x++) {
          var i = z * W + x;
          if (!mask[i] || solid[i]) continue;
          if (!this._faceOpen(mask, x, z, dir)) continue;
          faces++;
          var px = (dir < 2) ? x : x - 1, pz = (dir < 2) ? z - 1 : z;
          var continued = false;
          if (px >= 0 && pz >= 0) {
            var pi = pz * W + px;
            continued = Boolean(mask[pi]) && !solid[pi] && this._faceOpen(mask, px, pz, dir);
          }
          if (!continued) count++;
        }
      }
    }
    out.count = count;
    out.width = faces * dx;
    return out;
  };

  Core.prototype._faceOpen = function (mask, x, z, dir) {
    var W = this.W, H = this.H, nx = x, nz = z;
    if (dir === 0) nx = x + 1; else if (dir === 1) nx = x - 1; else if (dir === 2) nz = z + 1; else nz = z - 1;
    if (nx < 0 || nz < 0 || nx >= W || nz >= H) return true;
    var j = nz * W + nx;
    return !mask[j] && !this.solid[j];
  };

  /**
   * Ray vs. water surface (ray-march + bisection). Origin/direction in model space.
   * Returns the ray distance or -1. Result position is written into `out`.
   */
  Core.prototype.raycast = function (ox, oy, oz, dx, dy, dz, out) {
    if (!this.n || dy >= -1e-6) return -1;
    var top = this.wallTop + 0.2;
    var t0 = oy > top ? (oy - top) / -dy : 0;
    var t1 = (oy - BED_Y) / -dy;
    if (t1 <= t0) return -1;
    var step = 0.05, t = t0, prevT = t0, hit = false;
    while (t <= t1) {
      var px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t;
      var di = this.indexAt(px, pz);
      if (di >= 0 && !this.solid[di] && this.d[di] > 0.012 && py <= BED_Y + this.d[di]) { hit = true; break; }
      prevT = t;
      t += step;
    }
    if (!hit) return -1;
    var a = prevT, b = t;
    for (var it = 0; it < 7; it++) {
      var m = 0.5 * (a + b);
      var qx = ox + dx * m, qy = oy + dy * m, qz = oz + dz * m;
      var qi = this.indexAt(qx, qz);
      if (qi >= 0 && !this.solid[qi] && this.d[qi] > 0.012 && qy <= BED_Y + this.d[qi]) b = m; else a = m;
    }
    out.x = ox + dx * b; out.y = oy + dy * b; out.z = oz + dz * b;
    return b;
  };

  /* ==========================================================================
   * VIEW — three.js rendering of the single water body
   * ======================================================================== */

  var SURF_VS = [
    'attribute vec4 aInfo;',
    'varying vec3 vWorld;',
    'varying vec3 vN;',
    'varying vec4 vInfo;',
    'varying vec2 vXZ;',
    'void main() {',
    '  vInfo = aInfo;',
    '  vN = normal;',
    '  vXZ = position.xz;',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vWorld = wp.xyz;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  var NOISE_GLSL = [
    'float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'float vnoise(vec2 p) {',
    '  vec2 i = floor(p); vec2 f = fract(p);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));',
    '  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));',
    '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);',
    '}'
  ].join('\n');

  var SURF_FS = [
    'uniform float uTime;',
    'uniform vec3 uSunDir;',
    'uniform vec4 uGrid;',
    'varying vec3 vWorld;',
    'varying vec3 vN;',
    'varying vec4 vInfo;',
    'varying vec2 vXZ;',
    NOISE_GLSL,
    'void main() {',
    '  float d = vInfo.x;',
    '  float cover = smoothstep(0.004, 0.032, d);',
    '  if (cover < 0.01) discard;',
    '  vec2 vel = vInfo.yz;',
    '  float spd = length(vel);',
    '  vec2 g = (vXZ - uGrid.xy) / uGrid.zw;',
    '  float edge = min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y));',
    '  float edgeFade = smoothstep(0.0, 0.05, edge);',
    // two-phase flow map: texture is carried along with the water velocity
    '  float ph1 = fract(uTime * 0.75), ph2 = fract(uTime * 0.75 + 0.5);',
    '  float bw = abs(2.0 * ph1 - 1.0);',
    '  float n1 = vnoise(vXZ * 7.0 - vel * ph1 * 1.1);',
    '  float n2 = vnoise(vXZ * 7.0 - vel * ph2 * 1.1 + 17.3);',
    '  float fl = mix(n1, n2, bw);',
    '  float amb = sin(vXZ.x * 3.1 + uTime * 1.3) * cos(vXZ.y * 2.7 - uTime * 1.1) * 0.05 + sin((vXZ.x + vXZ.y) * 6.3 - uTime * 2.0) * 0.025;',
    '  vec3 N = normalize(vN + vec3(amb + (fl - 0.5) * 0.12 * min(spd, 3.0), 0.0, amb * 0.8 + (n2 - 0.5) * 0.12 * min(spd, 3.0)));',
    '  vec3 V = normalize(cameraPosition - vWorld);',
    '  vec3 H = normalize(uSunDir + V);',
    '  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);',
    '  float spec = pow(max(dot(N, H), 0.0), 42.0);',
    '  float depthT = smoothstep(0.03, 1.1, d);',
    '  vec3 col = mix(vec3(0.30, 0.82, 0.96), vec3(0.05, 0.47, 0.80), depthT);',
    '  float waveShade = dot(vN.xz, normalize(uSunDir.xz));',
    '  col += vec3(0.28, 0.42, 0.48) * clamp(waveShade * 1.8, -0.35, 0.55);',
    '  col = mix(col, vec3(0.82, 0.96, 1.0), clamp(fres * 0.65, 0.0, 0.78));',
    '  float steep = length(vN.xz);',
    '  float foam = smoothstep(0.07, 0.28, steep) * (0.55 + 0.45 * fl);',
    '  foam += smoothstep(0.95, 2.8, spd) * (0.35 + 0.65 * n1);',
    '  foam += (1.0 - smoothstep(0.006, 0.07, d)) * 0.5 * (0.5 + 0.5 * n2);',
    '  foam = clamp(foam, 0.0, 1.0);',
    '  col = mix(col, vec3(0.95, 0.99, 1.0), foam * 0.85);',
    '  col += vec3(0.95, 0.99, 1.0) * spec * 0.8;',
    '  float alpha = (0.34 + 0.36 * depthT + fres * 0.2 + foam * 0.38 + spec * 0.25 + clamp(abs(waveShade) * 0.35, 0.0, 0.22)) * cover * edgeFade;',
    '  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));',
    '}'
  ].join('\n');

  var FLOOR_VS = [
    'attribute vec4 aInfo;',
    'varying vec4 vInfo;',
    'varying vec2 vXZ;',
    'void main() {',
    '  vInfo = aInfo;',
    '  vXZ = position.xz;',
    '  vec4 wp = modelMatrix * vec4(position.x, ' + (BED_Y + 0.003).toFixed(4) + ', position.z, 1.0);',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  var FLOOR_FS = [
    'uniform float uTime;',
    'uniform vec4 uGrid;',
    'varying vec4 vInfo;',
    'varying vec2 vXZ;',
    'void main() {',
    '  float d = vInfo.x;',
    '  float a = smoothstep(0.012, 0.22, d);',
    '  if (a < 0.01) discard;',
    '  vec2 g = (vXZ - uGrid.xy) / uGrid.zw;',
    '  float edge = min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y));',
    '  float edgeFade = smoothstep(0.0, 0.05, edge);',
    '  float depthT = smoothstep(0.03, 1.2, d);',
    '  vec3 col = mix(vec3(0.22, 0.76, 0.94), vec3(0.03, 0.36, 0.68), depthT);',
    '  float c1 = sin(vXZ.x * 5.5 + uTime * 1.4 + sin(vXZ.y * 4.5 - uTime));',
    '  float c2 = cos(vXZ.y * 5.8 - uTime * 1.2 + cos(vXZ.x * 4.2 + uTime));',
    '  col += vec3(0.10, 0.22, 0.28) * pow(abs(c1 * c2), 2.2) * 0.14 * depthT;',
    '  gl_FragColor = vec4(col, a * (0.34 + 0.32 * depthT) * edgeFade);',
    '}'
  ].join('\n');

  var WALL_VS = [
    'attribute float aFrac;',
    'attribute float aDepth;',
    'varying float vFrac;',
    'varying float vDepth;',
    'void main() {',
    '  vFrac = aFrac;',
    '  vDepth = aDepth;',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  var WALL_FS = [
    'varying float vFrac;',
    'varying float vDepth;',
    'void main() {',
    '  float a = smoothstep(0.012, 0.08, vDepth);',
    '  if (a < 0.01) discard;',
    '  vec3 col = mix(vec3(0.04, 0.42, 0.74), vec3(0.20, 0.76, 0.95), vFrac);',
    '  gl_FragColor = vec4(col, a * (0.66 - 0.32 * vFrac));',
    '}'
  ].join('\n');

  var DROP_VS = [
    'attribute float aSize;',
    'attribute float aAlpha;',
    'uniform float uPx;',
    'varying float vAlpha;',
    'void main() {',
    '  vAlpha = aAlpha;',
    '  vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);',
    '  gl_PointSize = max(2.0, aSize * uPx / max(0.1, -mv.z));',
    '  gl_Position = projectionMatrix * mv;',
    '}'
  ].join('\n');

  var DROP_FS = [
    'varying float vAlpha;',
    'void main() {',
    '  float r = length(gl_PointCoord - 0.5) * 2.0;',
    '  float a = (1.0 - smoothstep(0.55, 1.0, r)) * vAlpha;',
    '  if (a < 0.02) discard;',
    '  vec3 col = mix(vec3(0.62, 0.86, 0.98), vec3(1.0), 1.0 - r);',
    '  gl_FragColor = vec4(col, a);',
    '}'
  ].join('\n');

  var MAX_DROPS = 320;

  function View(THREE, core, parent) {
    this.T = THREE;
    this.core = core;
    this.root = new THREE.Group();
    this.root.visible = false;
    parent.add(this.root);
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.82, 0.35).normalize() },
      uGrid: { value: new THREE.Vector4(0, 0, 1, 1) },
      uPx: { value: 700 }
    };
    this.geo = null; this.surface = null; this.floor = null;
    this.wallGeo = null; this.walls = null; this.faceCell = null; this.faceCount = 0;
    this.geomVersion = -1; this.dataVersion = -1;
    this.gridKey = '';
    // spray drops (preallocated pool, swap-remove)
    this.dropCount = 0;
    this.dPos = new Float32Array(MAX_DROPS * 3);
    this.dVel = new Float32Array(MAX_DROPS * 3);
    this.dLife = new Float32Array(MAX_DROPS);
    this.dSize = new Float32Array(MAX_DROPS);
    this.dAttrSize = new Float32Array(MAX_DROPS);
    this.dAttrAlpha = new Float32Array(MAX_DROPS);
    this.dropGeo = new THREE.BufferGeometry();
    this.dropGeo.setAttribute('position', new THREE.BufferAttribute(this.dPos, 3));
    this.dropGeo.setAttribute('aSize', new THREE.BufferAttribute(this.dAttrSize, 1));
    this.dropGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.dAttrAlpha, 1));
    this.dropGeo.setDrawRange(0, 0);
    this.dropMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uPx: this.uniforms.uPx },
      vertexShader: DROP_VS, fragmentShader: DROP_FS
    });
    this.dropPoints = new THREE.Points(this.dropGeo, this.dropMat);
    this.dropPoints.frustumCulled = false;
    this.dropPoints.renderOrder = 6;
    this.root.add(this.dropPoints);
    this.sprayCarry = 0;
    this.materials = null;
  }

  View.prototype._materials = function () {
    if (this.materials) return this.materials;
    var T = this.T, u = this.uniforms;
    this.materials = {
      surface: new T.ShaderMaterial({
        transparent: true, depthWrite: false, side: T.DoubleSide,
        uniforms: { uTime: u.uTime, uSunDir: u.uSunDir, uGrid: u.uGrid },
        vertexShader: SURF_VS, fragmentShader: SURF_FS
      }),
      floor: new T.ShaderMaterial({
        transparent: true, depthWrite: false, side: T.DoubleSide,
        uniforms: { uTime: u.uTime, uGrid: u.uGrid },
        vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS
      }),
      wall: new T.ShaderMaterial({
        transparent: true, depthWrite: false, side: T.DoubleSide,
        uniforms: {}, vertexShader: WALL_VS, fragmentShader: WALL_FS
      })
    };
    return this.materials;
  };

  View.prototype._buildGrid = function () {
    var T = this.T, core = this.core, W = core.W, H = core.H, n = W * H, dx = core.dx;
    if (this.geo) {
      this.geo.dispose();
      this.root.remove(this.surface); this.root.remove(this.floor);
    }
    var pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), info = new Float32Array(n * 4);
    var x, z, i;
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        pos[i * 3] = core.ox + (x + 0.5) * dx;
        pos[i * 3 + 1] = BED_Y;
        pos[i * 3 + 2] = core.oz + (z + 0.5) * dx;
        nor[i * 3 + 1] = 1;
      }
    }
    var quads = (W - 1) * (H - 1);
    var idx = n < 65535 ? new Uint16Array(quads * 6) : new Uint32Array(quads * 6);
    var p = 0;
    for (z = 0; z < H - 1; z++) {
      for (x = 0; x < W - 1; x++) {
        i = z * W + x;
        idx[p++] = i; idx[p++] = i + W; idx[p++] = i + 1;
        idx[p++] = i + 1; idx[p++] = i + W; idx[p++] = i + W + 1;
      }
    }
    var geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
    geo.setAttribute('aInfo', new T.BufferAttribute(info, 4));
    geo.setIndex(new T.BufferAttribute(idx, 1));
    this.geo = geo;
    var m = this._materials();
    this.floor = new T.Mesh(geo, m.floor);
    this.surface = new T.Mesh(geo, m.surface);
    this.floor.frustumCulled = false; this.surface.frustumCulled = false;
    this.floor.renderOrder = 3; this.surface.renderOrder = 5;
    this.root.add(this.floor); this.root.add(this.surface);
    this.uniforms.uGrid.value.set(core.ox, core.oz, W * dx, H * dx);
  };

  /** Vertical water faces against every wall that touches water-capable ground. */
  View.prototype._buildWalls = function () {
    var T = this.T, core = this.core, W = core.W, H = core.H, dx = core.dx, solid = core.solid;
    if (this.wallGeo) { this.wallGeo.dispose(); this.root.remove(this.walls); }
    var x, z, i, f = 0;
    for (z = 0; z < H; z++) for (x = 0; x < W; x++) {
      i = z * W + x;
      if (solid[i]) continue;
      if (x + 1 < W && solid[i + 1]) f++;
      if (x > 0 && solid[i - 1]) f++;
      if (z + 1 < H && solid[i + W]) f++;
      if (z > 0 && solid[i - W]) f++;
    }
    var pos = new Float32Array(f * 12), frac = new Float32Array(f * 4), dep = new Float32Array(f * 4);
    var idx = new Uint32Array(f * 6);
    var cellOf = new Int32Array(f);
    var q = 0, ox = core.ox, oz = core.oz;
    function face(cx, cz, x0, z0, x1, z1) {
      var b = q * 12;
      pos[b] = x0; pos[b + 1] = BED_Y; pos[b + 2] = z0;
      pos[b + 3] = x1; pos[b + 4] = BED_Y; pos[b + 5] = z1;
      pos[b + 6] = x1; pos[b + 7] = BED_Y; pos[b + 8] = z1;
      pos[b + 9] = x0; pos[b + 10] = BED_Y; pos[b + 11] = z0;
      frac[q * 4 + 2] = 1; frac[q * 4 + 3] = 1;
      var v = q * 4, ii = q * 6;
      idx[ii] = v; idx[ii + 1] = v + 1; idx[ii + 2] = v + 2;
      idx[ii + 3] = v; idx[ii + 4] = v + 2; idx[ii + 5] = v + 3;
      cellOf[q] = cz * W + cx;
      q++;
    }
    for (z = 0; z < H; z++) for (x = 0; x < W; x++) {
      i = z * W + x;
      if (solid[i]) continue;
      var xa = ox + x * dx, xb = ox + (x + 1) * dx, za = oz + z * dx, zb = oz + (z + 1) * dx;
      if (x + 1 < W && solid[i + 1]) face(x, z, xb, za, xb, zb);
      if (x > 0 && solid[i - 1]) face(x, z, xa, za, xa, zb);
      if (z + 1 < H && solid[i + W]) face(x, z, xa, zb, xb, zb);
      if (z > 0 && solid[i - W]) face(x, z, xa, za, xb, za);
    }
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setAttribute('aFrac', new T.BufferAttribute(frac, 1));
    g.setAttribute('aDepth', new T.BufferAttribute(dep, 1));
    g.setIndex(new T.BufferAttribute(idx, 1));
    this.wallGeo = g; this.faceCell = cellOf; this.faceCount = f;
    this.walls = new T.Mesh(g, this._materials().wall);
    this.walls.frustumCulled = false; this.walls.renderOrder = 4;
    this.root.add(this.walls);
  };

  /** Uploads the current depth field to the GPU buffers (no allocation). */
  View.prototype._updateData = function () {
    var core = this.core, W = core.W, H = core.H, d = core.d, solid = core.solid, dx = core.dx;
    var pos = this.geo.attributes.position.array, nor = this.geo.attributes.normal.array, info = this.geo.attributes.aInfo.array;
    var vx = core.vx, vz = core.vz;
    var x, z, i, sd, c, dv;
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        if (solid[i]) {                       // wall cells borrow the water level next to them
          sd = 0; c = 0;
          if (x > 0 && !solid[i - 1]) { sd += d[i - 1]; c++; }
          if (x + 1 < W && !solid[i + 1]) { sd += d[i + 1]; c++; }
          if (z > 0 && !solid[i - W]) { sd += d[i - W]; c++; }
          if (z + 1 < H && !solid[i + W]) { sd += d[i + W]; c++; }
          dv = c ? sd / c : 0;
          info[i * 4 + 1] = 0; info[i * 4 + 2] = 0; info[i * 4 + 3] = 1;
        } else {
          dv = d[i];
          info[i * 4 + 1] = vx[i]; info[i * 4 + 2] = vz[i]; info[i * 4 + 3] = 0;
        }
        info[i * 4] = dv;
        pos[i * 3 + 1] = BED_Y + dv;
      }
    }
    var inv = 1 / (2 * dx), hl, hr, hu, hd, nx, nz, len;
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        hl = pos[(x > 0 ? i - 1 : i) * 3 + 1];
        hr = pos[(x + 1 < W ? i + 1 : i) * 3 + 1];
        hu = pos[(z > 0 ? i - W : i) * 3 + 1];
        hd = pos[(z + 1 < H ? i + W : i) * 3 + 1];
        nx = (hl - hr) * inv; nz = (hu - hd) * inv;
        len = Math.sqrt(nx * nx + 1 + nz * nz);
        nor[i * 3] = nx / len; nor[i * 3 + 1] = 1 / len; nor[i * 3 + 2] = nz / len;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
    this.geo.attributes.aInfo.needsUpdate = true;
    // wall tint faces follow the local water level
    if (this.wallGeo) {
      var wp = this.wallGeo.attributes.position.array, wd = this.wallGeo.attributes.aDepth.array;
      var top = core.wallTop, f, dd, ty;
      for (f = 0; f < this.faceCount; f++) {
        dd = d[this.faceCell[f]];
        ty = BED_Y + (dd < top ? dd : top);
        wp[f * 12 + 7] = ty; wp[f * 12 + 10] = ty;
        wd[f * 4] = dd; wd[f * 4 + 1] = dd; wd[f * 4 + 2] = dd; wd[f * 4 + 3] = dd;
      }
      this.wallGeo.attributes.position.needsUpdate = true;
      this.wallGeo.attributes.aDepth.needsUpdate = true;
    }
  };

  /** Spawns one ballistic spray droplet (model-space metres). */
  View.prototype.spawnDrop = function (x, y, z, vx, vy, vz, size) {
    if (this.dropCount >= MAX_DROPS) return;
    var k = this.dropCount++;
    this.dPos[k * 3] = x; this.dPos[k * 3 + 1] = y; this.dPos[k * 3 + 2] = z;
    this.dVel[k * 3] = vx; this.dVel[k * 3 + 1] = vy; this.dVel[k * 3 + 2] = vz;
    this.dLife[k] = 2.2;
    this.dSize[k] = size;
  };

  View.prototype._updateDrops = function (dt) {
    var core = this.core, k = 0, p = this.dPos, v = this.dVel;
    while (k < this.dropCount) {
      var b = k * 3;
      v[b + 1] -= GRAV * dt;
      p[b] += v[b] * dt; p[b + 1] += v[b + 1] * dt; p[b + 2] += v[b + 2] * dt;
      this.dLife[k] -= dt;
      var dead = this.dLife[k] <= 0;
      if (!dead) {
        var ci = core.indexAt(p[b], p[b + 2]);
        if (ci < 0) {
          dead = p[b + 1] < BED_Y;
        } else if (core.solid[ci]) {
          dead = p[b + 1] < BED_Y + core.wallTop;       // hit a wall block
        } else {
          var sy = BED_Y + core.d[ci];
          if (p[b + 1] <= sy && v[b + 1] < 0) {
            // landing: a drop that hits water makes its own little ring
            if (core.d[ci] > 0.03) core.impulse(p[b], p[b + 2], 0.0045 * this.dSize[k] / 0.03, 0.07);
            dead = true;
          }
        }
      }
      if (dead) {                                       // swap-remove
        var last = --this.dropCount;
        if (k !== last) {
          p[b] = p[last * 3]; p[b + 1] = p[last * 3 + 1]; p[b + 2] = p[last * 3 + 2];
          v[b] = v[last * 3]; v[b + 1] = v[last * 3 + 1]; v[b + 2] = v[last * 3 + 2];
          this.dLife[k] = this.dLife[last]; this.dSize[k] = this.dSize[last];
        }
      } else {
        this.dAttrSize[k] = this.dSize[k];
        this.dAttrAlpha[k] = this.dLife[k] > 0.4 ? 0.9 : this.dLife[k] / 0.4 * 0.9;
        k++;
      }
    }
    this.dropGeo.setDrawRange(0, this.dropCount);
    this.dropGeo.attributes.position.needsUpdate = true;
    this.dropGeo.attributes.aSize.needsUpdate = true;
    this.dropGeo.attributes.aAlpha.needsUpdate = true;
  };

  /** Turns the solver's "fast & steep" cells into random sprays — no scripted emitters. */
  View.prototype._autoSpray = function (dt) {
    var core = this.core;
    if (!core.stepped || core.candCount === 0) return;
    var dx = core.dx, W = core.W;
    for (var m = 0; m < 6; m++) {
      var ci = core.candCell[m];
      if (ci < 0) continue;
      var p = Math.min(0.9, core.candKey[m] * 0.06);
      if (core.rand() > p) continue;
      var n = 1 + ((core.rand() * 3) | 0);
      var cx = core.ox + ((ci % W) + 0.5) * dx, cz = core.oz + (((ci / W) | 0) + 0.5) * dx;
      var ux = core.vx[ci], uz = core.vz[ci];
      var spd = Math.sqrt(ux * ux + uz * uz);
      for (var q = 0; q < n; q++) {
        var jx = (core.rand() - 0.5) * dx, jz = (core.rand() - 0.5) * dx;
        var ang = core.rand() * 6.2832, sp = 0.2 + core.rand() * 0.7;
        this.spawnDrop(cx + jx, BED_Y + core.d[ci] + 0.01, cz + jz,
          ux * 0.55 + Math.cos(ang) * sp, 0.6 + core.rand() * (0.9 + spd * 0.45), uz * 0.55 + Math.sin(ang) * sp,
          0.018 + core.rand() * 0.028);
      }
    }
  };

  View.prototype.update = function (now, camera, pxHeight, dt) {
    var core = this.core;
    if (!core.n) return;
    if (this.gridKey !== core.W + 'x' + core.H + '@' + core.ox + ',' + core.oz + ',' + core.dx) {
      this.gridKey = core.W + 'x' + core.H + '@' + core.ox + ',' + core.oz + ',' + core.dx;
      this._buildGrid();
      this.geomVersion = -1;
    }
    if (this.geomVersion !== core.geomVersion) {
      this._buildWalls();
      this.geomVersion = core.geomVersion;
      this.dataVersion = -1;
    }
    this.uniforms.uTime.value = now * 0.001;
    if (camera && camera.fov) {
      this.uniforms.uPx.value = pxHeight / (2 * Math.tan(camera.fov * Math.PI / 360));
    }
    if (this.dataVersion !== core.version) {
      this._updateData();
      this.dataVersion = core.version;
    }
    this._autoSpray(dt);
    this._updateDrops(dt);
  };

  View.prototype.dispose = function () {
    if (this.geo) this.geo.dispose();
    if (this.wallGeo) this.wallGeo.dispose();
    this.dropGeo.dispose();
    if (this.materials) { this.materials.surface.dispose(); this.materials.floor.dispose(); this.materials.wall.dispose(); }
    this.dropMat.dispose();
    if (this.root.parent) this.root.parent.remove(this.root);
  };

  /* ==========================================================================
   * Fluid — facade used by the drawing tool
   * ======================================================================== */

  function Fluid(THREE, parent) {
    this.core = new Core();
    this.view = THREE ? new View(THREE, this.core, parent) : null;
    this.active = false;
    this.visible = true;
    this.last = 0;
    this.offX = 0; this.offZ = 0;      // model -> world offset applied to the render root
    this._openOut = { count: 0, width: 0 };
    this._hit = { x: 0, y: 0, z: 0 };
    this.drainDone = false;
  }

  /**
   * spec: { ox, oz, cols, rows, dx, wallTop, solid(Uint8Array), setMask, riseMask, level, rootX, rootZ }
   * Water is created only where `setMask` (instant) or `riseMask` (rising) say so; all
   * existing water is preserved and keeps flowing under the new walls.
   */
  Fluid.prototype.configure = function (spec) {
    this.core.configure(spec.ox, spec.oz, spec.cols, spec.rows, spec.dx, spec.solid, spec.wallTop);
    if (spec.setMask) this.core.setDepthMask(spec.setMask, spec.level);
    if (spec.riseMask) this.core.riseMask(spec.riseMask, spec.level);
    this.offX = spec.rootX; this.offZ = spec.rootZ;
    if (this.view) this.view.root.position.set(spec.rootX, 0, spec.rootZ);
    this.active = true;
    if (this.view) this.view.root.visible = this.visible;
  };

  Fluid.prototype.setActive = function (on) {
    this.active = on;
    if (this.view) this.view.root.visible = on && this.visible;
  };

  Fluid.prototype.setVisible = function (v) {
    this.visible = v;
    if (this.view) this.view.root.visible = this.active && v;
  };

  Fluid.prototype.reset = function () {
    this.core.clear();
    this.drainDone = false;
    if (this.view) this.view.dropCount = 0;
  };

  Fluid.prototype.beginDrainOff = function () {
    this.core.drainOff = true;
    this.drainDone = false;
    this.core.wake();
  };

  Fluid.prototype.isDrainingOff = function () { return this.core.drainOff; };
  Fluid.prototype.isFilling = function () { return this.core.srcCount > 0; };
  Fluid.prototype.hasWater = function () { return this.core.volume > 1e-3 || this.core.srcCount > 0; };

  /** Advances physics + rendering. Returns true while something is moving. */
  Fluid.prototype.update = function (now, camera, pxHeight) {
    var dt = this.last ? (now - this.last) * 0.001 : 0.016;
    this.last = now;
    if (dt > 0.1) dt = 0.1;
    if (!this.active || !this.visible) return false;
    this.core.step(dt);
    if (this.view) this.view.update(now, camera, pxHeight, dt);
    if (this.core.drainOff && this.core.volume < 0.002) {
      this.core.drainOff = false;
      this.core.clear();
      this.drainDone = true;
    }
    return true;
  };

  /* ---- interaction in MODEL space (world + centerOffset) ---- */

  Fluid.prototype.splash = function (mx, mz, strength) {
    var s = strength || 1;
    this.core.impulse(mx, mz, 0.11 * s, 0.24);
    if (!this.view) return;
    var n = 22 + ((14 * s) | 0), c = this.core;
    var y = BED_Y + c.depthAt(mx, mz) + 0.03;
    for (var i = 0; i < n; i++) {
      var a = c.rand() * 6.2832, r = 0.03 + c.rand() * 0.14, sp = 0.55 + c.rand() * 1.65 * s;
      this.view.spawnDrop(mx + Math.cos(a) * r, y, mz + Math.sin(a) * r,
        Math.cos(a) * sp, 1.9 + c.rand() * 2.4 * s, Math.sin(a) * sp, 0.032 + c.rand() * 0.040);
    }
  };

  Fluid.prototype.hover = function (mx, mz) { this.core.impulse(mx, mz, 0.015, 0.13); };

  Fluid.prototype.drag = function (mx, mz, dirX, dirZ) {
    this.core.push(mx, mz, dirX, dirZ, 0.85, 0.24);
    this.core.impulse(mx - dirX * 0.18, mz - dirZ * 0.18, 0.024, 0.15);
    if (!this.view) return;
    var c = this.core, y = BED_Y + c.depthAt(mx, mz) + 0.02;
    for (var i = 0; i < 3; i++) {
      var a = Math.atan2(-dirZ, -dirX) + (c.rand() - 0.5) * 1.6, sp = 0.35 + c.rand() * 0.7;
      this.view.spawnDrop(mx, y, mz, Math.cos(a) * sp, 1.0 + c.rand() * 1.1, Math.sin(a) * sp, 0.024 + c.rand() * 0.026);
    }
  };

  /** Continuous push (accel in m/s^2) used for inlet jets / skimmer suction. */
  Fluid.prototype.jet = function (mx, mz, dirX, dirZ, accel, dt) {
    this.core.push(mx, mz, dirX, dirZ, accel * dt, 0.16);
  };

  Fluid.prototype.depthAtWorld = function (wx, wz) {
    return this.core.depthAt(wx + this.offX * -1, wz + this.offZ * -1);
  };

  /** Ray in WORLD space -> world hit on the water surface (or null). `hit` is a reusable object. */
  Fluid.prototype.raycastWorld = function (o, d, hit) {
    var h = this._hit;
    var t = this.core.raycast(o.x - this.offX, o.y, o.z - this.offZ, d.x, d.y, d.z, h);
    if (t < 0) return -1;
    hit.x = h.x + this.offX; hit.y = h.y; hit.z = h.z + this.offZ;
    return t;
  };

  Fluid.prototype.openingsOf = function (mask) { return this.core.openings(mask, this._openOut); };

  var api = { Core: Core, View: View, Fluid: Fluid, BED_Y: BED_Y };
  api.create = function (THREE, parent) { return new Fluid(THREE, parent); };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AIPoolFluid = api;
})(typeof window !== 'undefined' ? window : this);
