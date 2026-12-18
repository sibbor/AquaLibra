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
    this.bed = null;
    this.holeTop = null;
    this.poolMask = null;
    this.d = null;
    this.fR = null; this.fL = null; this.fD = null; this.fU = null;
    this.vx = null; this.vz = null;
    this.target = null;           // per-cell fill target depth (0 = no source)
    this._smoothBuf = null;
    this.srcCount = 0;
    this.drainOff = false;
    this.drainRate = 0.95;        // m/s, used when water is switched off
    this.fillRate = 0.95;         // m/s, matches drain speed when filling a basin
    this.inletFillActive = false;
    this.streamActive = false;
    this.streamLevel = 0;
    this.streamTotalVol = 0;
    this.streamRemEmitVol = 0;
    this.streamEmittedVol = 0;
    this.streamAirVol = 0;
    this.streamEmitRate = 0;
    this.streamInlets = null;
    this._inletBasinMask = null;
    this._bfsQueue = null;
    this._bfsVis = null;
    this._fallbackMask = null;
    this.fricBase = 0.28;         // 1/s  linear damping (lets currents and rings propagate smoothly)
    this.fricMan = 0.02;          // roughness: thin sheets flow slower than deep water
    this.thinDepth = 0.042;       // below this a film evaporates / seeps away
    this.evapBase = 0.015;        // m/s
    this.evapK = 1.1;             // 1/s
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
  Core.prototype.configure = function (ox, oz, W, H, dx, solid, wallTop, bedArr, holeTopArr, poolMaskArr) {
    var n = W * H, i, j, k;
    var same = (this.W === W && this.H === H && Math.abs(this.dx - dx) < 1e-9 &&
      Math.abs(this.ox - ox) < 1e-6 && Math.abs(this.oz - oz) < 1e-6);
    var geomChanged = !same;
    if (!same) {
      var od = this.d, ofR = this.fR, ofL = this.fL, ofD = this.fD, ofU = this.fU, otg = this.target;
      var oW = this.W, oH = this.H, oox = this.ox, ooz = this.oz, odx = this.dx;
      this.W = W; this.H = H; this.n = n; this.dx = dx; this.ox = ox; this.oz = oz;
      this.solid = new Uint8Array(n);
      this.bed = new Float32Array(n);
      this.holeTop = new Float32Array(n);
      this.poolMask = new Uint8Array(n);
      this.d = new Float32Array(n);
      this.fR = new Float32Array(n); this.fL = new Float32Array(n);
      this.fD = new Float32Array(n); this.fU = new Float32Array(n);
      this.vx = new Float32Array(n); this.vz = new Float32Array(n);
      this.target = new Float32Array(n);
      this._inletBasinMask = new Uint8Array(n);
      this._bfsQueue = new Int32Array(n);
      this._bfsVis = new Uint8Array(n);
      this._fallbackMask = new Uint8Array(n);
      this._smoothBuf = new Float32Array(n);
      this.inletFillActive = false;
      this.streamActive = false;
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
    var s = this.solid, d = this.d, bed = this.bed, ht = this.holeTop, pm = this.poolMask;
    for (i = 0; i < n; i++) {
      var ns = solid[i] ? 1 : 0;
      var nb = (bedArr && !ns) ? bedArr[i] : 0;
      var nht = (holeTopArr && !ns) ? holeTopArr[i] : 0;
      pm[i] = (poolMaskArr && poolMaskArr[i] && !ns) ? 1 : 0;
      if (s[i] !== ns) { s[i] = ns; geomChanged = true; }
      if (Math.abs(bed[i] - nb) > 1e-4) {
        var oldElev = bed[i] + d[i];
        bed[i] = nb;
        d[i] = oldElev > nb ? (oldElev - nb) : 0;
        geomChanged = true;
      }
      ht[i] = nht;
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
    this.srcCount = 0; this.drainOff = false; this.breachOpenToGround = false; this.inletFillActive = false; this.streamActive = false;
    this.streamRemEmitVol = 0; this.streamAirVol = 0; this.streamEmittedVol = 0; this.streamInlets = null;
    if (this._inletBasinMask) this._inletBasinMask.fill(0);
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

  /** Starts filling masked cells directly until they reach `level`. */
  Core.prototype.riseMask = function (mask, level) {
    this.drainOff = false;
    for (var i = 0; i < this.n; i++) {
      if (mask[i] && !this.solid[i] && this.d[i] < level) this.target[i] = level;
    }
    this._recount();
    this.wake();
  };

  /**
   * Starts rapid Drop-to-Grid physical filling from pool inlets: water is created at the
   * inlet nozzles, falls onto the concrete slab, splashes outward, and physically fills each
   * inlet-connected basin until the target depth `level` is reached.
   * Any closed basin without inlets falls back cleanly to uniform rising fill.
   */
  Core.prototype.riseFromInlets = function (mask, inlets, level) {
    if (!this.n) return;
    if (!inlets || inlets.length === 0) {
      this.inletFillActive = false;
      this.streamActive = false;
      this.riseMask(mask, level);
      return;
    }
    var n = this.n, W = this.W, H = this.H, dx = this.dx, area = dx * dx;
    if (!this._inletBasinMask || this._inletBasinMask.length !== n) {
      this._inletBasinMask = new Uint8Array(n);
      this._bfsQueue = new Int32Array(n);
      this._bfsVis = new Uint8Array(n);
      this._fallbackMask = new Uint8Array(n);
      this._smoothBuf = new Float32Array(n);
    }
    var basinMask = this._inletBasinMask;
    var q = this._bfsQueue;
    var vis = this._bfsVis;
    var fbMask = this._fallbackMask;
    basinMask.fill(0);
    vis.fill(0);
    fbMask.fill(0);

    this.drainOff = false;
    var head = 0, tail = 0;
    for (var k = 0; k < inlets.length; k++) {
      var inl = inlets[k];
      var px = inl.x + (inl.dirX || 0) * dx * 0.9;
      var pz = inl.z + (inl.dirZ || 0) * dx * 0.9;
      var gx = Math.floor((px - this.ox) / dx);
      var gz = Math.floor((pz - this.oz) / dx);
      var bestIdx = -1, bestD2 = 1e9;
      for (var oz2 = -2; oz2 <= 2; oz2++) {
        var zz = gz + oz2;
        if (zz < 0 || zz >= H) continue;
        for (var ox2 = -2; ox2 <= 2; ox2++) {
          var xx = gx + ox2;
          if (xx < 0 || xx >= W) continue;
          var ci = zz * W + xx;
          if (!mask[ci] || this.solid[ci]) continue;
          var d2 = ox2 * ox2 + oz2 * oz2;
          if (d2 < bestD2) { bestD2 = d2; bestIdx = ci; }
        }
      }
      if (bestIdx >= 0 && !vis[bestIdx]) {
        vis[bestIdx] = 1;
        q[tail++] = bestIdx;
      }
    }

    if (tail === 0) {
      this.inletFillActive = false;
      this.streamActive = false;
      this.riseMask(mask, level);
      return;
    }

    var nbDx = [1, -1, 0, 0];
    var nbDz = [0, 0, 1, -1];
    while (head < tail) {
      var u = q[head++];
      var ux = u % W, uz = (u / W) | 0;
      for (var d = 0; d < 4; d++) {
        var nx = ux + nbDx[d], nz = uz + nbDz[d];
        if (nx < 0 || nx >= W || nz < 0 || nz >= H) continue;
        var ni = nz * W + nx;
        if (!mask[ni] || this.solid[ni] || vis[ni]) continue;
        vis[ni] = 1;
        q[tail++] = ni;
      }
    }

    var targetVol = 0, basinArea = 0, hasFallback = false;
    for (var i = 0; i < n; i++) {
      if (!mask[i] || this.solid[i]) continue;
      if (vis[i]) {
        basinMask[i] = 1;
        basinArea += area;
        if (this.d[i] < level) targetVol += (level - this.d[i]) * area;
      } else if (this.d[i] < level) {
        fbMask[i] = 1;
        hasFallback = true;
      }
    }
    this._inletBasinArea = basinArea;

    if (targetVol > 1e-4) {
      var emitDur = Math.max(1.25, level / 0.72);
      this.streamActive = true;
      this.inletFillActive = true;
      this.streamLevel = level;
      this.streamTotalVol = targetVol;
      this.streamRemEmitVol = targetVol;
      this.streamEmittedVol = 0;
      this.streamAirVol = 0;
      this.streamEmitRate = targetVol / emitDur;
      this.streamInlets = inlets;
    } else {
      this.streamActive = false;
      this.inletFillActive = false;
    }
    if (hasFallback) this.riseMask(fbMask, level);
    else this._recount();
    this.wake();
  };

  /**
   * Deposits real physical water volume (`vol` in m^3) and horizontal velocity
   * `(vx, vz)` at grid cell `ci` from landed inlet stream packets.
   * Strictly clamps local depth `<= streamLevel` / `wallTop * 0.96` so water never mounds
   * above inlets or walls; excess volume spreads immediately outward across wet/open basin cells.
   */
  /**
   * Deposits real physical water volume (`vol` in m^3) from landed inlet stream packets.
   * Spreads volume cleanly outward across dry slabs first, then rises evenly across the
   * inlet-connected basin without launching huge artificial wall-to-wall slosh waves,
   * strictly capping depth <= `streamLevel` / `wallTop * 0.96`.
   */
  Core.prototype.depositVolume = function (ci, vol, vx, vz) {
    if (!this.n || vol <= 0) return false;
    var W = this.W, H = this.H, area = this.dx * this.dx;
    if (ci < 0 || ci >= this.n || this.solid[ci]) return false;
    var d = this.d, dx = this.dx;
    var streamTarget = (this.streamLevel > 0 ? this.streamLevel : this.wallTop);
    var ceiling = Math.min(this.wallTop * 0.96, streamTarget);
    var basin = this._inletBasinMask;
    var meanBasinD = this._inletBasinArea > 0.2 ? (this.volume / this._inletBasinArea) : this.maxDepth;

    // Gentle local landing bump (~2.5 cm) so ripples radiate without wall-to-wall slosh
    var dv = vol / area;
    var localCap = Math.min(ceiling, Math.max(0.06, d[ci] + 0.025));
    var directAdd = Math.max(0, Math.min(dv, localCap - d[ci]));
    d[ci] += directAdd;
    var remVol = vol - directAdd * area;

    if (remVol > 1e-6) {
      if (meanBasinD < 0.05) {
        // Early floor wetting phase: BFS flood outward from each inlet landing spot
        var q = this._bfsQueue, vis = this._bfsVis, solid = this.solid;
        var floodCap = Math.min(ceiling, 0.075);
        vis.fill(0);
        var head = 0, tail = 0;
        vis[ci] = 1;
        q[tail++] = ci;
        while (head < tail && remVol > 1e-6) {
          var u = q[head++];
          var capU = (u === ci) ? 0 : Math.max(0, floodCap - d[u]);
          if (capU > 1e-5) {
            var stepVol = Math.min(remVol, capU * area);
            d[u] += stepVol / area;
            remVol -= stepVol;
            if (remVol <= 1e-6) break;
          }
          var ux = u % W, uz = (u / W) | 0;
          if (ux + 1 < W && !vis[u + 1] && !solid[u + 1] && (!basin || !basin[ci] || basin[u + 1])) { vis[u + 1] = 1; q[tail++] = u + 1; }
          if (ux > 0 && !vis[u - 1] && !solid[u - 1] && (!basin || !basin[ci] || basin[u - 1])) { vis[u - 1] = 1; q[tail++] = u - 1; }
          if (uz + 1 < H && !vis[u + W] && !solid[u + W] && (!basin || !basin[ci] || basin[u + W])) { vis[u + W] = 1; q[tail++] = u + W; }
          if (uz > 0 && !vis[u - W] && !solid[u - W] && (!basin || !basin[ci] || basin[u - W])) { vis[u - W] = 1; q[tail++] = u - W; }
        }
      }
      // Distribute remaining volume evenly across the basin proportional to remaining headroom
      if (remVol > 1e-6 && basin) {
        var totalGap = 0;
        for (var i = 0; i < this.n; i++) {
          if (basin[i] && !this.solid[i] && d[i] < ceiling) totalGap += (ceiling - d[i]) * area;
        }
        if (totalGap > 1e-6) {
          var ratio = Math.min(1, remVol / totalGap);
          for (var j = 0; j < this.n; j++) {
            if (basin[j] && !this.solid[j] && d[j] < ceiling) {
              d[j] += (ceiling - d[j]) * ratio;
            }
          }
        }
      }
    }

    var momScale = Math.min(0.018, vol / Math.max(0.002, area * 0.5)) * dx;
    if (vx > 0) this.fR[ci] += vx * momScale; else if (vx < 0) this.fL[ci] -= vx * momScale;
    if (vz > 0) this.fD[ci] += vz * momScale; else if (vz < 0) this.fU[ci] -= vz * momScale;
    this.version++;
    this.wake();
    return true;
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
    var hasSrc = this.srcCount > 0 || this.drainOff || this.streamActive;
    if (this.sleeping && !hasSrc) return false;
    var rem = dtFrame > 0.05 ? 0.05 : dtFrame;
    if (rem <= 0) return false;
    var dmax = this.maxDepth > 0.05 ? this.maxDepth : 0.05;
    var c = Math.sqrt(GRAV * dmax);
    if (c < 0.7) c = 0.7;
    var dtMax = 0.24 * this.dx / c;           // tight CFL condition prevents high-frequency oscillations
    var ns = Math.ceil(rem / dtMax);
    if (ns > 10) ns = 10;
    if (ns < 1) ns = 1;
    var dt = rem / ns;
    for (var s = 0; s < ns; s++) this._sub(dt);
    this._dampCheckerboard();
    this._stepBreachAssist(rem);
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

  /**
   * Mass-conserving symmetric filter that suppresses sub-grid odd-even (checkerboard) spikes
   * without damping macro gravity waves or losing a single drop of volume.
   */
  Core.prototype._dampCheckerboard = function () {
    var W = this.W, H = this.H, d = this.d, solid = this.solid, bed = this.bed;
    if (!this.n || W < 3 || H < 3) return;
    if (!this._smoothBuf || this._smoothBuf.length !== this.n) this._smoothBuf = new Float32Array(this.n);
    var tmp = this._smoothBuf;
    tmp.set(d);
    var eps = 0.095;
    for (var z = 0; z < H; z++) {
      for (var x = 0; x < W; x++) {
        var i = z * W + x;
        if (solid[i] || tmp[i] <= 0.015) continue;
        var bi = bed[i], di = tmp[i];
        var flx = 0;
        if (x + 1 < W && !solid[i + 1] && tmp[i + 1] > 0.015 && Math.abs(bed[i + 1] - bi) < 0.02) {
          flx = eps * (tmp[i + 1] - di);
          d[i] += flx; d[i + 1] -= flx;
        }
        if (z + 1 < H && !solid[i + W] && tmp[i + W] > 0.015 && Math.abs(bed[i + W] - bi) < 0.02) {
          flx = eps * (tmp[i + W] - di);
          d[i] += flx; d[i + W] -= flx;
        }
      }
    }
  };

  /**
   * Accelerates basin discharge cleanly while water is actively pouring out through an
   * exterior breach or mid-wall hole, strictly halting above `minSill` so water below a
   * mid-wall cutout stays inside the pool. Zero effect when basin perimeter is intact.
   */
  Core.prototype._stepBreachAssist = function (dt) {
    if (this.streamActive || this.srcCount > 0 || this.drainOff || !this.poolMask) return;
    var W = this.W, H = this.H, n = this.n, pm = this.poolMask, solid = this.solid;
    var d = this.d, bed = this.bed, dx = this.dx;
    var leakCells = 0, minSill = 1e9, spillIdx = -1, spillCount = 0;
    for (var z = 1; z < H - 1; z++) {
      for (var x = 1; x < W - 1; x++) {
        var i = z * W + x;
        if (solid[i] || !pm[i]) continue;
        var elev = bed[i] + d[i];
        if (elev <= 0.015) continue;
        var nbs = [i + 1, i - 1, i + W, i - W];
        for (var k = 0; k < 4; k++) {
          var nb = nbs[k];
          if (!solid[nb] && !pm[nb]) {
            var sill = bed[i] > bed[nb] ? bed[i] : bed[nb];
            if (elev > sill + 0.015) {
              leakCells++;
              if (sill < minSill) minSill = sill;
              if (spillCount === 0 || (k & 1) === 0) { spillIdx = nb; spillCount++; }
            }
          }
        }
      }
    }
    if (leakCells === 0) return;
    var maxElev = 0, poolCells = 0;
    for (var i2 = 0; i2 < n; i2++) {
      if (pm[i2] && !solid[i2] && d[i2] > 0) {
        var e2 = bed[i2] + d[i2];
        if (e2 > maxElev) maxElev = e2;
        if (e2 > minSill) poolCells++;
      }
    }
    var headAbove = maxElev - minSill;
    if (headAbove <= 0.015 || poolCells === 0) return;
    if (minSill <= 0.02) this.breachOpenToGround = true;
    var leakW = leakCells * dx;
    var dropRate = (0.36 + 0.34 * Math.min(3.0, leakW)) * Math.max(0.28, headAbove);
    var drop = dropRate * dt;
    var removedVol = 0, area = dx * dx, tot = 0, maxD = 0;
    for (var i3 = 0; i3 < n; i3++) {
      if (!solid[i3] && pm[i3] && d[i3] > 0) {
        var minDepth = minSill > bed[i3] ? (minSill - bed[i3]) : 0;
        if (d[i3] > minDepth) {
          var dd = Math.min(drop, d[i3] - minDepth);
          d[i3] -= dd;
          removedVol += dd * area;
        }
      }
    }
    if (spillIdx >= 0 && removedVol > 0) {
      d[spillIdx] = Math.min(this.wallTop * 0.45, d[spillIdx] + (removedVol * 0.25) / area);
    }
    for (var i4 = 0; i4 < n; i4++) {
      if (solid[i4]) continue;
      tot += d[i4];
      if (d[i4] > maxD) maxD = d[i4];
    }
    this.volume = tot * area;
    this.maxDepth = maxD;
  };

  Core.prototype._sub = function (dt) {
    var W = this.W, H = this.H, d = this.d, solid = this.solid;
    var bed = this.bed, ht = this.holeTop;
    var fR = this.fR, fL = this.fL, fD = this.fD, fU = this.fU;
    var dx = this.dx, area = dx * dx, gdt = GRAV * dt;
    var fb = this.fricBase, fm = this.fricMan;
    var flow = 0, lost = 0;
    var x, z, i, j, bi, bj, di, hi, hj, sill, ceil, de, fr, r, l, dn, up, sum, vol, k;

    // ---- pass 1: accelerate pipe fluxes from elevation head difference (H = bed + d) over sill
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        if (solid[i]) { fR[i] = 0; fL[i] = 0; fD[i] = 0; fU[i] = 0; continue; }
        bi = bed[i]; di = d[i]; hi = bi + di;
        r = 0; l = 0; dn = 0; up = 0;
        // +x neighbour (outside the grid acts as an empty, open drain at bed=0)
        if (x + 1 < W) { j = i + 1; hj = solid[j] ? -1 : (bed[j] + d[j]); bj = solid[j] ? 0 : bed[j]; } else { j = -1; hj = 0; bj = 0; }
        if (hj >= 0) {
          sill = bi > bj ? bi : bj;
          de = (hi > hj ? hi : hj) - sill;
          if (j >= 0 && (ht[i] > 0 || ht[j] > 0)) {
            ceil = (ht[i] > 0 && ht[j] > 0) ? (ht[i] < ht[j] ? ht[i] : ht[j]) : (ht[i] > 0 ? ht[i] : ht[j]);
            if (ceil > sill && de > ceil - sill) de = ceil - sill;
          }
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            var gMulR = (bi > 0 || bj > 0 || (j >= 0 && (ht[i] > 0 || ht[j] > 0))) ? 1.55 : 1.0;
            r = (fR[i] + gdt * gMulR * de * (hi - hj)) / (1 + dt * fr);
            if (r < 0) r = 0;
          }
        }
        // -x
        if (x > 0) { j = i - 1; hj = solid[j] ? -1 : (bed[j] + d[j]); bj = solid[j] ? 0 : bed[j]; } else { j = -1; hj = 0; bj = 0; }
        if (hj >= 0) {
          sill = bi > bj ? bi : bj;
          de = (hi > hj ? hi : hj) - sill;
          if (j >= 0 && (ht[i] > 0 || ht[j] > 0)) {
            ceil = (ht[i] > 0 && ht[j] > 0) ? (ht[i] < ht[j] ? ht[i] : ht[j]) : (ht[i] > 0 ? ht[i] : ht[j]);
            if (ceil > sill && de > ceil - sill) de = ceil - sill;
          }
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            var gMulL = (bi > 0 || bj > 0 || (j >= 0 && (ht[i] > 0 || ht[j] > 0))) ? 1.55 : 1.0;
            l = (fL[i] + gdt * gMulL * de * (hi - hj)) / (1 + dt * fr);
            if (l < 0) l = 0;
          }
        }
        // +z
        if (z + 1 < H) { j = i + W; hj = solid[j] ? -1 : (bed[j] + d[j]); bj = solid[j] ? 0 : bed[j]; } else { j = -1; hj = 0; bj = 0; }
        if (hj >= 0) {
          sill = bi > bj ? bi : bj;
          de = (hi > hj ? hi : hj) - sill;
          if (j >= 0 && (ht[i] > 0 || ht[j] > 0)) {
            ceil = (ht[i] > 0 && ht[j] > 0) ? (ht[i] < ht[j] ? ht[i] : ht[j]) : (ht[i] > 0 ? ht[i] : ht[j]);
            if (ceil > sill && de > ceil - sill) de = ceil - sill;
          }
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            var gMulD = (bi > 0 || bj > 0 || (j >= 0 && (ht[i] > 0 || ht[j] > 0))) ? 1.55 : 1.0;
            dn = (fD[i] + gdt * gMulD * de * (hi - hj)) / (1 + dt * fr);
            if (dn < 0) dn = 0;
          }
        }
        // -z
        if (z > 0) { j = i - W; hj = solid[j] ? -1 : (bed[j] + d[j]); bj = solid[j] ? 0 : bed[j]; } else { j = -1; hj = 0; bj = 0; }
        if (hj >= 0) {
          sill = bi > bj ? bi : bj;
          de = (hi > hj ? hi : hj) - sill;
          if (j >= 0 && (ht[i] > 0 || ht[j] > 0)) {
            ceil = (ht[i] > 0 && ht[j] > 0) ? (ht[i] < ht[j] ? ht[i] : ht[j]) : (ht[i] > 0 ? ht[i] : ht[j]);
            if (ceil > sill && de > ceil - sill) de = ceil - sill;
          }
          if (de > 0) {
            fr = fb + fm / (de > 0.015 ? de : 0.015);
            var gMulU = (bi > 0 || bj > 0 || (j >= 0 && (ht[i] > 0 || ht[j] > 0))) ? 1.55 : 1.0;
            up = (fU[i] + gdt * gMulU * de * (hi - hj)) / (1 + dt * fr);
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
        if (spd > 1.45 && d[i] > 0.015) {
          // fast water + steep surface = where real water throws droplets (ignore sub-grid noise)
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
    var safeSigma = sigma > dx * 1.35 ? sigma : dx * 1.35;
    var cx = (mx - this.ox) / dx - 0.5, cz = (mz - this.oz) / dx - 0.5;
    var R = Math.ceil(3 * safeSigma / dx) + 1;
    var i0 = Math.max(0, Math.floor(cx) - R), i1 = Math.min(W - 1, Math.ceil(cx) + R);
    var j0 = Math.max(0, Math.floor(cz) - R), j1 = Math.min(H - 1, Math.ceil(cz) + R);
    var s2 = safeSigma * safeSigma;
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
    '  vec3 col = mix(vec3(0.10, 0.52, 0.90), vec3(0.75, 0.94, 1.0), 1.0 - r);',
    '  gl_FragColor = vec4(col, a);',
    '}'
  ].join('\n');

  var MAX_DROPS = 360;
  var MAX_JETS = 24;
  var JET_SEGS = 12;

  var JET_VS = [
    'attribute vec2 aJetUv;',
    'varying vec2 vJetUv;',
    'void main() {',
    '  vJetUv = aJetUv;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}'
  ].join('\n');

  var JET_FS = [
    'uniform float uTime;',
    'varying vec2 vJetUv;',
    NOISE_GLSL,
    'void main() {',
    '  float edge = 1.0 - abs(vJetUv.y * 2.0 - 1.0);',
    '  float flow = vnoise(vec2(vJetUv.x * 7.5 - uTime * 7.5, vJetUv.y * 3.5));',
    '  float core = smoothstep(0.04, 0.65, edge);',
    '  vec3 col = mix(vec3(0.02, 0.36, 0.80), vec3(0.46, 0.88, 1.0), 0.25 + 0.55 * flow + 0.20 * vJetUv.x);',
    '  float a = core * (0.72 + 0.26 * flow) * smoothstep(0.0, 0.06, vJetUv.x);',
    '  gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));',
    '}'
  ].join('\n');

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
    // spray + volumetric drops (preallocated pool, swap-remove)
    this.dropCount = 0;
    this.dPos = new Float32Array(MAX_DROPS * 3);
    this.dVel = new Float32Array(MAX_DROPS * 3);
    this.dLife = new Float32Array(MAX_DROPS);
    this.dSize = new Float32Array(MAX_DROPS);
    this.dVol = new Float32Array(MAX_DROPS);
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
    // continuous curved 3D water jet ribbons (crossed '+' strips per arc, Zero-GC)
    var vertsPerJet = (JET_SEGS + 1) * 4;
    var trisPerJet = JET_SEGS * 12;
    this.jetCount = 0;
    this.jPos = new Float32Array(MAX_JETS * vertsPerJet * 3);
    this.jUv = new Float32Array(MAX_JETS * vertsPerJet * 2);
    var jIdx = new Uint16Array(MAX_JETS * trisPerJet);
    var jp = 0;
    for (var j = 0; j < MAX_JETS; j++) {
      var vBase = j * vertsPerJet;
      for (var sg = 0; sg < JET_SEGS; sg++) {
        var rA = vBase + sg * 4, rB = rA + 4;
        jIdx[jp++] = rA;     jIdx[jp++] = rA + 1; jIdx[jp++] = rB;
        jIdx[jp++] = rA + 1; jIdx[jp++] = rB + 1; jIdx[jp++] = rB;
        jIdx[jp++] = rA + 2; jIdx[jp++] = rA + 3; jIdx[jp++] = rB + 2;
        jIdx[jp++] = rA + 3; jIdx[jp++] = rB + 3; jIdx[jp++] = rB + 2;
      }
    }
    this.jetGeo = new THREE.BufferGeometry();
    this.jetGeo.setAttribute('position', new THREE.BufferAttribute(this.jPos, 3));
    this.jetGeo.setAttribute('aJetUv', new THREE.BufferAttribute(this.jUv, 2));
    this.jetGeo.setIndex(new THREE.BufferAttribute(jIdx, 1));
    this.jetGeo.setDrawRange(0, 0);
    this.jetMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: this.uniforms.uTime },
      vertexShader: JET_VS, fragmentShader: JET_FS
    });
    this.jetMesh = new THREE.Mesh(this.jetGeo, this.jetMat);
    this.jetMesh.frustumCulled = false;
    this.jetMesh.renderOrder = 6;
    this.root.add(this.jetMesh);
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
    var core = this.core, W = core.W, H = core.H, d = core.d, bed = core.bed, solid = core.solid, dx = core.dx;
    var pos = this.geo.attributes.position.array, nor = this.geo.attributes.normal.array, info = this.geo.attributes.aInfo.array;
    var vx = core.vx, vz = core.vz;
    var x, z, i, sd, c, dv, elev;
    for (z = 0; z < H; z++) {
      for (x = 0; x < W; x++) {
        i = z * W + x;
        if (solid[i]) {                       // wall cells borrow water elevation next to them
          sd = 0; c = 0; elev = 0;
          if (x > 0 && !solid[i - 1] && d[i - 1] > 0.002) { sd += d[i - 1]; elev += bed[i - 1] + d[i - 1]; c++; }
          if (x + 1 < W && !solid[i + 1] && d[i + 1] > 0.002) { sd += d[i + 1]; elev += bed[i + 1] + d[i + 1]; c++; }
          if (z > 0 && !solid[i - W] && d[i - W] > 0.002) { sd += d[i - W]; elev += bed[i - W] + d[i - W]; c++; }
          if (z + 1 < H && !solid[i + W] && d[i + W] > 0.002) { sd += d[i + W]; elev += bed[i + W] + d[i + W]; c++; }
          dv = c ? sd / c : 0;
          elev = c ? elev / c : 0;
          info[i * 4 + 1] = 0; info[i * 4 + 2] = 0; info[i * 4 + 3] = 1;
        } else {
          dv = d[i];
          elev = bed[i] + dv;
          info[i * 4 + 1] = vx[i]; info[i * 4 + 2] = vz[i]; info[i * 4 + 3] = 0;
        }
        info[i * 4] = dv;
        pos[i * 3 + 1] = BED_Y + elev;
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
    // wall tint faces follow local elevation (from sill bed to surface)
    if (this.wallGeo) {
      var wp = this.wallGeo.attributes.position.array, wd = this.wallGeo.attributes.aDepth.array;
      var top = core.wallTop, f, ci, dd, by, ty;
      for (f = 0; f < this.faceCount; f++) {
        ci = this.faceCell[f];
        dd = d[ci];
        by = BED_Y + bed[ci];
        ty = BED_Y + (bed[ci] + dd < top ? bed[ci] + dd : top);
        wp[f * 12 + 1] = by; wp[f * 12 + 4] = by;
        wp[f * 12 + 7] = ty; wp[f * 12 + 10] = ty;
        wd[f * 4] = dd; wd[f * 4 + 1] = dd; wd[f * 4 + 2] = dd; wd[f * 4 + 3] = dd;
      }
      this.wallGeo.attributes.position.needsUpdate = true;
      this.wallGeo.attributes.aDepth.needsUpdate = true;
    }
  };

  /** Spawns one ballistic spray or volumetric water packet (model-space metres). */
  View.prototype.spawnDrop = function (x, y, z, vx, vy, vz, size, vol) {
    if (this.dropCount >= MAX_DROPS) return;
    var k = this.dropCount++;
    this.dPos[k * 3] = x; this.dPos[k * 3 + 1] = y; this.dPos[k * 3 + 2] = z;
    this.dVel[k * 3] = vx; this.dVel[k * 3 + 1] = vy; this.dVel[k * 3 + 2] = vz;
    this.dLife[k] = vol > 0 ? 3.5 : 2.2;
    this.dSize[k] = size;
    this.dVol[k] = vol || 0;
  };

  /**
   * Appends one smooth crossed-ribbon curved ballistic arc to the Zero-GC jet buffer.
   * Supports cylindrical inlet streams (`hw0/hw1` omitted) OR wide cohesive waterfall sheets (`hw0, hw1`).
   */
  View.prototype.addJetArc = function (x0, y0, z0, vx, vy, vz, r0, r1, hw0, hw1) {
    if (this.jetCount >= MAX_JETS) return;
    var core = this.core;
    var vertsPerJet = (JET_SEGS + 1) * 4;
    var baseV = this.jetCount * vertsPerJet;
    var jPos = this.jPos, jUv = this.jUv;
    var hW0 = typeof hw0 === 'number' ? hw0 : r0;
    var hW1 = typeof hw1 === 'number' ? hw1 : r1;

    // Estimate flight time down to floor/surface/sill
    var tHit = 0.08;
    var dtProbe = 0.02;
    for (var s = 1; s <= 45; s++) {
      var tt = s * dtProbe;
      var px = x0 + vx * tt;
      var py = y0 + vy * tt - 0.5 * GRAV * tt * tt;
      var pz = z0 + vz * tt;
      var ci = core.indexAt(px, pz);
      var surfY = ci >= 0 ? (BED_Y + (core.solid[ci] ? core.wallTop : core.bed[ci] + core.d[ci])) : BED_Y;
      if (py <= surfY + 0.01) {
        tHit = tt;
        break;
      }
      tHit = tt;
    }

    // Horizontal perpendicular normal for wide horizontal sheet, binormal for vertical thickness
    var hLen = Math.hypot(vx, vz) || 1;
    var pxN = -vz / hLen, pzN = vx / hLen;
    var tanX = vx / hLen, tanZ = vz / hLen;

    for (var seg = 0; seg <= JET_SEGS; seg++) {
      var u = seg / JET_SEGS;
      var ts = u * tHit;
      var sx = x0 + vx * ts;
      var sy = y0 + vy * ts - 0.5 * GRAV * ts * ts;
      var sz = z0 + vz * ts;
      var vyNow = vy - GRAV * ts;
      var tMag = Math.hypot(hLen, vyNow) || 1;
      var bx = -(vyNow / tMag) * tanX;
      var by = hLen / tMag;
      var bz = -(vyNow / tMag) * tanZ;
      var rad = r0 + (r1 - r0) * u;
      var hw = hW0 + (hW1 - hW0) * u;
      var vi = (baseV + seg * 4) * 3;
      var ui = (baseV + seg * 4) * 2;

      jPos[vi]     = sx - pxN * hw;  jPos[vi + 1]  = sy;           jPos[vi + 2]  = sz - pzN * hw;
      jPos[vi + 3] = sx + pxN * hw;  jPos[vi + 4]  = sy;           jPos[vi + 5]  = sz + pzN * hw;
      jPos[vi + 6] = sx - bx * rad;  jPos[vi + 7]  = sy - by * rad; jPos[vi + 8]  = sz - bz * rad;
      jPos[vi + 9] = sx + bx * rad;  jPos[vi + 10] = sy + by * rad; jPos[vi + 11] = sz + bz * rad;

      jUv[ui]     = u; jUv[ui + 1] = 0;
      jUv[ui + 2] = u; jUv[ui + 3] = 1;
      jUv[ui + 4] = u; jUv[ui + 5] = 0;
      jUv[ui + 6] = u; jUv[ui + 7] = 1;
    }
    this.jetCount++;
  };

  View.prototype._updateDrops = function (dt) {
    var core = this.core, k = 0, p = this.dPos, v = this.dVel, dvArr = this.dVol;
    while (k < this.dropCount) {
      var b = k * 3;
      var pktVol = dvArr[k];
      v[b + 1] -= GRAV * dt;
      p[b] += v[b] * dt; p[b + 1] += v[b + 1] * dt; p[b + 2] += v[b + 2] * dt;
      this.dLife[k] -= dt;
      var dead = this.dLife[k] <= 0;
      if (!dead) {
        var ci = core.indexAt(p[b], p[b + 2]);
        if (ci < 0) {
          dead = p[b + 1] < BED_Y;
          if (dead && pktVol > 0) core.streamAirVol = Math.max(0, core.streamAirVol - pktVol);
        } else if (core.solid[ci]) {
          if (pktVol > 0) {
            // Deflect volumetric packet slightly inward onto nearest non-solid neighbor so no water is lost
            var Wc = core.W, Hc = core.H, xC = ci % Wc, zC = (ci / Wc) | 0;
            var alt = -1;
            if (xC + 1 < Wc && !core.solid[ci + 1]) alt = ci + 1;
            else if (xC > 0 && !core.solid[ci - 1]) alt = ci - 1;
            else if (zC + 1 < Hc && !core.solid[ci + Wc]) alt = ci + Wc;
            else if (zC > 0 && !core.solid[ci - Wc]) alt = ci - Wc;
            if (alt >= 0 && p[b + 1] <= BED_Y + core.bed[alt] + core.d[alt] + 0.02) {
              core.depositVolume(alt, pktVol, -v[b] * 0.4, -v[b + 2] * 0.4);
              core.streamAirVol = Math.max(0, core.streamAirVol - pktVol);
              dead = true;
            }
          } else {
            dead = p[b + 1] < BED_Y + core.wallTop;
          }
        } else {
          var sy = BED_Y + core.bed[ci] + core.d[ci];
          if (p[b + 1] <= sy && v[b + 1] <= 0.15) {
            if (pktVol > 0) {
              core.depositVolume(ci, pktVol, v[b], v[b + 2]);
              core.streamAirVol = Math.max(0, core.streamAirVol - pktVol);
              if (core.d[ci] > 0.03) core.impulse(p[b], p[b + 2], 0.005, 0.20);
              if (core.rand() < 0.22) {
                var angS = core.rand() * 6.2832, spS = 0.40 + core.rand() * 0.85;
                this.spawnDrop(p[b], sy + 0.015, p[b + 2], Math.cos(angS) * spS, 0.55 + core.rand() * 0.85, Math.sin(angS) * spS, 0.024 + core.rand() * 0.022, 0);
              }
            }
            dead = true;
          }
        }
      } else if (pktVol > 0) {
        core.streamAirVol = Math.max(0, core.streamAirVol - pktVol);
      }
      if (dead) {                                       // swap-remove
        var last = --this.dropCount;
        if (k !== last) {
          p[b] = p[last * 3]; p[b + 1] = p[last * 3 + 1]; p[b + 2] = p[last * 3 + 2];
          v[b] = v[last * 3]; v[b + 1] = v[last * 3 + 1]; v[b + 2] = v[last * 3 + 2];
          this.dLife[k] = this.dLife[last]; this.dSize[k] = this.dSize[last]; dvArr[k] = dvArr[last];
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

  /** Turns the solver's high-energy cells into random sprays scaled strictly by local force/velocity. */
  View.prototype._autoSpray = function (dt) {
    var core = this.core;
    if (!core.stepped || core.candCount === 0) return;
    var dx = core.dx, W = core.W;
    for (var m = 0; m < 6; m++) {
      var ci = core.candCell[m];
      if (ci < 0) continue;
      var ux = core.vx[ci], uz = core.vz[ci];
      var spd = Math.sqrt(ux * ux + uz * uz);
      var force = Math.min(1.0, Math.max(0, (spd - 1.15) / 2.2));
      if (force <= 0.02) continue;
      var p = Math.min(0.85, core.candKey[m] * 0.045 * force);
      if (core.rand() > p) continue;
      var n = 1 + ((core.rand() * 2.5 * force) | 0);
      var cx = core.ox + ((ci % W) + 0.5) * dx, cz = core.oz + (((ci / W) | 0) + 0.5) * dx;
      for (var q = 0; q < n; q++) {
        var jx = (core.rand() - 0.5) * dx, jz = (core.rand() - 0.5) * dx;
        var ang = core.rand() * 6.2832, sp = (0.15 + core.rand() * 0.55) * (0.35 + 0.65 * force);
        this.spawnDrop(cx + jx, BED_Y + core.bed[ci] + core.d[ci] + 0.01, cz + jz,
          ux * 0.55 + Math.cos(ang) * sp, (0.35 + core.rand() * (0.65 + spd * 0.35)) * (0.3 + 0.7 * force), uz * 0.55 + Math.sin(ang) * sp,
          (0.016 + core.rand() * 0.024) * (0.5 + 0.5 * force));
      }
    }
  };

  /**
   * Emits ONE wide cohesive waterfall sheet per contiguous hole opening plus pressure-scaled
   * splashes at the mouth and impact zone. Both throw distance and splash intensity fade with pressure.
   */
  View.prototype._updateHoleOutflows = function (dt) {
    var core = this.core, W = core.W, H = core.H, bed = core.bed, d = core.d, solid = core.solid, dx = core.dx;
    if (!bed || !core.n) return;

    var emitRun = function (self, runSumX, runSumZ, runCount, outX, outZ, sumBed, sumHead, maxHead) {
      if (runCount === 0 || maxHead <= 0.008) return;
      var cx = core.ox + (runSumX / runCount + 0.5) * dx + outX * dx * 0.45;
      var cz = core.oz + (runSumZ / runCount + 0.5) * dx + outZ * dx * 0.45;
      var avgBed = sumBed / runCount;
      var avgHead = sumHead / runCount;
      // Torricelli head factor [0..1] drives horizontal throw velocity AND splash energy
      var pFactor = Math.min(1.0, Math.sqrt(Math.max(0, maxHead) / 0.85));
      var sy = BED_Y + avgBed + Math.min(avgHead, 0.25) * 0.48;
      var spd = 0.22 + 2.45 * pFactor;
      var spanW = runCount * dx;
      var hw0 = Math.max(dx * 0.5, spanW * 0.50);
      var hw1 = hw0 * (1.03 + 0.06 * pFactor);
      var thick0 = Math.max(0.022, Math.min(0.08, avgHead * 0.32));
      self.addJetArc(cx, sy, cz, outX * spd, -0.05, outZ * spd, thick0, thick0 * 1.4, hw0, hw1);

      // Spray & bubbling at the opening scales with pressure^2 so calm trickle produces zero spray
      var pEnergy = pFactor * pFactor;
      if (pEnergy > 0.05 && core.rand() < dt * 95 * pEnergy) {
        var mouthCount = 1 + ((core.rand() * 3.5 * pEnergy) | 0);
        var perpX = -outZ, perpZ = outX;
        var baseAng = Math.atan2(outZ, outX);
        for (var k = 0; k < mouthCount; k++) {
          var offAlong = (core.rand() - 0.5) * spanW * 0.92;
          var aSp = baseAng + (core.rand() - 0.5) * 0.45;
          var sR = spd * (0.70 + core.rand() * 0.45);
          self.spawnDrop(
            cx + perpX * offAlong,
            sy + (core.rand() - 0.5) * 0.05,
            cz + perpZ * offAlong,
            Math.cos(aSp) * sR,
            (0.12 + core.rand() * 0.55) * pFactor,
            Math.sin(aSp) * sR,
            (0.018 + core.rand() * 0.022) * (0.45 + 0.55 * pFactor),
            0
          );
        }
      }
    };

    // Pass A: Horizontal runs (z constant, pouring out +Z or -Z exterior face)
    for (var z = 1; z < H - 1; z++) {
      for (var passDirZ = -1; passDirZ <= 1; passDirZ += 2) {
        var runSX = 0, runSZ = 0, runCnt = 0, sumB = 0, sumH = 0, maxH = 0;
        for (var x = 1; x < W - 1; x++) {
          var i = z * W + x;
          var nbOut = i + passDirZ * W;
          var nbIn = i - passDirZ * W;
          var isExit = !solid[i] && bed[i] > 0.02 && d[i] > 0.004 && !solid[nbOut] && bed[nbOut] < bed[i] - 0.05;
          if (isExit) {
            var hBack = !solid[nbIn] ? Math.max(0, bed[nbIn] + d[nbIn] - bed[i]) : 0;
            var localH = Math.max(d[i], hBack);
            runSX += x; runSZ += z; runCnt++; sumB += bed[i]; sumH += localH;
            if (localH > maxH) maxH = localH;
          } else if (runCnt > 0) {
            emitRun(this, runSX, runSZ, runCnt, 0, passDirZ, sumB, sumH, maxH);
            runSX = 0; runSZ = 0; runCnt = 0; sumB = 0; sumH = 0; maxH = 0;
          }
        }
        if (runCnt > 0) emitRun(this, runSX, runSZ, runCnt, 0, passDirZ, sumB, sumH, maxH);
      }
    }

    // Pass B: Vertical runs (x constant, pouring out +X or -X exterior face)
    for (var vx = 1; vx < W - 1; vx++) {
      for (var passDirX = -1; passDirX <= 1; passDirX += 2) {
        var vSX = 0, vSZ = 0, vCnt = 0, vSumB = 0, vSumH = 0, vMaxH = 0;
        for (var vz = 1; vz < H - 1; vz++) {
          var vi = vz * W + vx;
          var vOut = vi + passDirX;
          var vIn = vi - passDirX;
          var vExit = !solid[vi] && bed[vi] > 0.02 && d[vi] > 0.004 && !solid[vOut] && bed[vOut] < bed[vi] - 0.05;
          if (vExit) {
            var vhBack = !solid[vIn] ? Math.max(0, bed[vIn] + d[vIn] - bed[vi]) : 0;
            var vLocalH = Math.max(d[vi], vhBack);
            vSX += vx; vSZ += vz; vCnt++; vSumB += bed[vi]; vSumH += vLocalH;
            if (vLocalH > vMaxH) vMaxH = vLocalH;
          } else if (vCnt > 0) {
            emitRun(this, vSX, vSZ, vCnt, passDirX, 0, vSumB, vSumH, vMaxH);
            vSX = 0; vSZ = 0; vCnt = 0; vSumB = 0; vSumH = 0; vMaxH = 0;
          }
        }
        if (vCnt > 0) emitRun(this, vSX, vSZ, vCnt, passDirX, 0, vSumB, vSumH, vMaxH);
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
    this.jetCount = 0;
    this._updateHoleOutflows(dt);
    this._autoSpray(dt);
    this._updateDrops(dt);
  };

  View.prototype.flushJets = function () {
    if (!this.jetGeo) return;
    this.jetGeo.setDrawRange(0, this.jetCount * JET_SEGS * 12);
    if (this.jetCount > 0) {
      this.jetGeo.attributes.position.needsUpdate = true;
      this.jetGeo.attributes.aJetUv.needsUpdate = true;
    }
  };

  View.prototype.dispose = function () {
    if (this.geo) this.geo.dispose();
    if (this.wallGeo) this.wallGeo.dispose();
    this.dropGeo.dispose();
    if (this.jetGeo) this.jetGeo.dispose();
    if (this.materials) { this.materials.surface.dispose(); this.materials.floor.dispose(); this.materials.wall.dispose(); }
    this.dropMat.dispose();
    if (this.jetMat) this.jetMat.dispose();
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
    this.hadBreachDrain = false;
  }

  /**
   * spec: { ox, oz, cols, rows, dx, wallTop, solid(Uint8Array), setMask, riseMask, level, rootX, rootZ }
   * Water is created only where `setMask` (instant) or `riseMask` (rising) say so; all
   * existing water is preserved and keeps flowing under the new walls.
   */
  Fluid.prototype.configure = function (spec) {
    this.core.configure(spec.ox, spec.oz, spec.cols, spec.rows, spec.dx, spec.solid, spec.wallTop, spec.bed, spec.holeTop, spec.poolMask);
    if (spec.setMask) {
      this.core.inletFillActive = false;
      this.core.streamActive = false;
      this.core.breachOpenToGround = false;
      this.core.setDepthMask(spec.setMask, spec.level);
      this.core.lostTotal = 0;
      this.hadBreachDrain = false;
    }
    if (spec.riseMask) {
      this.core.breachOpenToGround = false;
      if (spec.inlets && spec.inlets.length > 0) {
        this.core.riseFromInlets(spec.riseMask, spec.inlets, spec.level);
      } else {
        this.core.inletFillActive = false;
        this.core.streamActive = false;
        this.core.riseMask(spec.riseMask, spec.level);
      }
      this.core.lostTotal = 0;
      this.hadBreachDrain = false;
    }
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
    this.hadBreachDrain = false;
    if (this.view) this.view.dropCount = 0;
  };

  Fluid.prototype.beginDrainOff = function () {
    this.core.drainOff = true;
    this.drainDone = false;
    this.core.wake();
  };

  Fluid.prototype.isDrainingOff = function () { return this.core.drainOff; };
  Fluid.prototype.isFilling = function () { return this.core.srcCount > 0 || this.core.streamActive || this.core.inletFillActive; };
  Fluid.prototype.isInletFilling = function () { return this.core.streamActive || this.core.inletFillActive; };
  Fluid.prototype.hasWater = function () { return this.core.volume > 1e-3 || this.core.srcCount > 0 || this.core.streamActive; };

  /** Advances physics + rendering. Returns true while something is moving. */
  Fluid.prototype.update = function (now, camera, pxHeight) {
    var dt = this.last ? (now - this.last) * 0.001 : 0.016;
    this.last = now;
    if (dt > 0.1) dt = 0.1;
    if (!this.active || !this.visible) return false;
    var view = this.view;
    if (view && view.jetGeo) view.jetCount = 0;
    this.core.step(dt);
    if (this.core.lostTotal > 0.002 || this.core.breachOpenToGround) this.hadBreachDrain = true;
    if (this.hadBreachDrain && !this.isFilling() && this.core.maxDepth > 0 && this.core.maxDepth < 0.045) {
      this.core.drainOff = true;
    }
    if (view) view.update(now, camera, pxHeight, dt);

    // Emit physical inlet stream volume after View.update clears/prepares jet arcs, then flush GPU jet mesh
    var core = this.core;
    if (core.streamActive && core.streamInlets && core.streamInlets.length > 0 && !core.drainOff) {
      var inls = core.streamInlets;
      if (core.streamRemEmitVol > 1e-5) {
        var stepVol = Math.min(core.streamRemEmitVol, core.streamEmitRate * dt);
        var perVol = stepVol / inls.length;
        for (var ii = 0; ii < inls.length; ii++) {
          var inl = inls[ii];
          var nozX = inl.x + inl.dirX * 0.14;
          var nozZ = inl.z + inl.dirZ * 0.14;
          var waterY = BED_Y + core.depthAt(inl.x + inl.dirX * 0.28, inl.z + inl.dirZ * 0.28);
          var spawnY = Math.max(BED_Y + 0.06, inl.inletY);
          if (waterY < spawnY - 0.03) {
            var baseSpd = 2.05;
            if (view) {
              view.addJetArc(nozX, spawnY, nozZ, inl.dirX * baseSpd, -0.18, inl.dirZ * baseSpd, 0.028, 0.054);
            }
            // Spawn 1 volumetric packet per inlet per frame (saves BFS cost) + light spray mist
            core.streamAirVol += perVol;
            if (view) {
              var ang = Math.atan2(inl.dirZ, inl.dirX) + (core.rand() - 0.5) * 0.06;
              var sp = baseSpd * (0.95 + core.rand() * 0.10);
              view.spawnDrop(
                nozX + (core.rand() - 0.5) * 0.015,
                spawnY + (core.rand() - 0.5) * 0.012,
                nozZ + (core.rand() - 0.5) * 0.015,
                Math.cos(ang) * sp,
                -0.16 + (core.rand() - 0.5) * 0.04,
                Math.sin(ang) * sp,
                0.018 + core.rand() * 0.010,
                perVol
              );
              for (var pk = 0; pk < 2; pk++) {
                var mAng = Math.atan2(inl.dirZ, inl.dirX) + (core.rand() - 0.5) * 0.14;
                var mSp = baseSpd * (0.88 + core.rand() * 0.24);
                view.spawnDrop(
                  nozX + (core.rand() - 0.5) * 0.02,
                  spawnY + (core.rand() - 0.5) * 0.015,
                  nozZ + (core.rand() - 0.5) * 0.02,
                  Math.cos(mAng) * mSp,
                  -0.14 + (core.rand() - 0.5) * 0.08,
                  Math.sin(mAng) * mSp,
                  0.015 + core.rand() * 0.012,
                  0
                );
              }
            }
          } else {
            var subIdx = core.indexAt(inl.x + inl.dirX * 0.28, inl.z + inl.dirZ * 0.28);
            if (subIdx >= 0 && !core.solid[subIdx]) {
              core.depositVolume(subIdx, perVol, inl.flowDirX * 1.1, inl.flowDirZ * 1.1);
            }
            core.push(inl.x + inl.dirX * 0.28, inl.z + inl.dirZ * 0.28, inl.flowDirX, inl.flowDirZ, 1.8 * dt, 0.40);
          }
        }
        core.streamRemEmitVol -= stepVol;
        core.streamEmittedVol += stepVol;
      }
      if (core.streamRemEmitVol <= 1e-5 && core.streamAirVol <= 1e-5) {
        // Reconcile any tiny film evaporation loss only if basin is not visibly draining
        if (!this.hadBreachDrain && core.streamEmittedVol < core.streamTotalVol * 1.06 && core._inletBasinMask) {
          var bMask = core._inletBasinMask, area = core.dx * core.dx, deficit = 0;
          for (var bi = 0; bi < core.n; bi++) {
            if (bMask[bi] && !core.solid[bi] && core.d[bi] < core.streamLevel) {
              deficit += (core.streamLevel - core.d[bi]) * area;
            }
          }
          if (deficit > 0.08) {
            core.streamRemEmitVol = Math.min(deficit, core.streamTotalVol * 1.06 - core.streamEmittedVol);
          } else {
            core.streamActive = false;
            core.inletFillActive = false;
          }
        } else {
          core.streamActive = false;
          core.inletFillActive = false;
        }
      }
    }
    if (view) view.flushJets();

    if ((core.drainOff || this.hadBreachDrain) && !this.isFilling() && core.volume < 0.0025 && (!view || view.dropCount === 0)) {
      core.drainOff = false;
      this.hadBreachDrain = false;
      core.clear();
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

  /** Continuous push (accel in m/s^2) used for inlet jets / directed pool circulation. */
  Fluid.prototype.jet = function (mx, mz, dirX, dirZ, accel, dt, sigma) {
    this.core.push(mx, mz, dirX, dirZ, accel * dt, sigma || 0.36);
  };

  /** Subtle extra surface swirl around submerged/falling inlets during rapid fill. */
  Fluid.prototype.sprayInletFill = function (nozX, nozZ, inletY, dirX, dirZ, flowDirX, flowDirZ, waterY, dt) {
    var c = this.core;
    if (waterY >= inletY - 0.04) {
      this.core.push(nozX + dirX * 0.35, nozZ + dirZ * 0.35, flowDirX, flowDirZ, 1.85 * dt, 0.44);
    } else if (c.rand() < dt * 8.0) {
      this.core.impulse(nozX + dirX * 0.95, nozZ + dirZ * 0.95, 0.008, 0.16);
    }
  };

  /** Radial draw toward skimmer mouth (dirX, dirZ points into pool away from skimmer). */
  Fluid.prototype.suction = function (mx, mz, dirX, dirZ, accel, dt) {
    this.core.push(mx + dirX * 0.28, mz + dirZ * 0.28, -dirX, -dirZ, accel * dt, 0.48);
    if (this.core.rand() < dt * 9.0) {
      this.core.impulse(mx, mz, -0.0032, 0.14);
    }
  };

  /** Sputters & bubbles residual water from pipes when water level drops below an inlet. */
  Fluid.prototype.sputterInlet = function (mx, mz, yHeight, dirX, dirZ, strength, dt) {
    if (!this.view || strength <= 0.01) return;
    var c = this.core;
    var burst = 0.55 + 0.45 * Math.sin((this.last || 0) * 0.022 + mx * 3.1);
    var count = Math.min(8, Math.max(0, Math.round(dt * 130 * strength * burst)));
    if (count === 0 && c.rand() < dt * 45 * strength) count = 1;
    var baseAng = Math.atan2(dirZ, dirX);
    for (var i = 0; i < count; i++) {
      var spr = (c.rand() - 0.5) * 0.55;
      var ang = baseAng + spr;
      var sp = (0.65 + c.rand() * 1.15) * (0.45 + 0.55 * strength);
      var vy = (0.25 + c.rand() * 0.65) * strength - 0.15;
      this.view.spawnDrop(
        mx + (c.rand() - 0.5) * 0.04,
        yHeight + (c.rand() - 0.5) * 0.03,
        mz + (c.rand() - 0.5) * 0.04,
        Math.cos(ang) * sp,
        vy,
        Math.sin(ang) * sp,
        0.020 + c.rand() * 0.026 * (0.5 + 0.5 * strength)
      );
    }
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
