/*
 * AquaLibra Water Toys & Projectile Physics (`water-test.html`)
 * ----------------------------------------------------------------------------
 * Interactive throwable/launchable 3D objects coupled directly to AIPoolFluid:
 *   - Cannonball (Kanonkula)     : Heavy sinking iron sphere, huge plunge wave & splash
 *   - Flamingo Float (Flamingoring): Buoyant inflatable ring + S-neck, wave-tilting & drift
 *   - Rubber Duck (Badanka)      : Self-righting bouncy toy duck, cheerful skips & bobbing
 *   - Skipping Stone (Kasta macka): Flat disc with hydrodynamic planing skip across surface
 *   - Beach Ball (Badboll)       : Ultra-light high-bounce multi-panel ball
 *   - Clay Brick (Tegelsten)     : Tumbling angular terracotta brick that sinks & clunks
 *
 * Physics core (`ToysEngine`) has zero WebGL dependencies so it runs identically
 * in headless Node verification tests and inside the Three.js browser loop.
 */
(function (root) {
  'use strict';

  var GRAVITY = 9.81;
  var DEFAULT_BED_Y = 0.032;
  var MAX_ACTIVE_OBJECTS = 250;

  var TOY_SPECS = {
    cannonball: {
      id: 'cannonball',
      label: 'Kanonkula',
      hint: 'Tung & kan krossa poolblock',
      mass: 18.0,
      weightLabel: '18 kg',
      dimsLabel: 'Ø 29 cm',
      materialLabel: 'Gjutjärn (metall)',
      density: 7.8,
      radius: 0.145,
      halfH: 0.145,
      restitutionWater: 0.18,
      restitutionWall: 0.34,
      groundRestitution: 0.30,
      groundFriction: 0.986,
      breakMomentum: 42,
      skipCoeff: 0.30,
      dragAir: 0.08,
      dragWater: 2.4,
      angDragWater: 2.8,
      upright: 0.0,
      buoyant: false,
      defaultAngleDeg: 42,
      defaultSpeed: 9.0
    },
    flamingo: {
      id: 'flamingo',
      label: 'Flamingoring',
      hint: 'Flyter högt & guppar på vågor',
      mass: 0.95,
      weightLabel: '950 g',
      dimsLabel: 'Ø 77 × 75 cm',
      materialLabel: 'Vinyl (uppblåsbar)',
      density: 0.26,
      radius: 0.38,
      halfH: 0.11,
      restitutionWater: 0.40,
      restitutionWall: 0.64,
      groundRestitution: 0.54,
      groundFriction: 0.84,
      breakMomentum: Infinity,
      skipCoeff: 0.95,
      dragAir: 0.45,
      dragWater: 6.2,
      angDragWater: 6.0,
      upright: 15.0,
      buoyant: true,
      defaultAngleDeg: 28,
      defaultSpeed: 8.5
    },
    duck: {
      id: 'duck',
      label: 'Badanka',
      hint: 'Liten, studsar & flyter genom blockhål',
      mass: 0.22,
      weightLabel: '220 g',
      dimsLabel: '18 × 24 × 19 cm',
      materialLabel: 'Gummi / PVC',
      density: 0.26,
      radius: 0.12,
      halfH: 0.095,
      restitutionWater: 0.60,
      restitutionWall: 0.68,
      groundRestitution: 0.58,
      groundFriction: 0.85,
      breakMomentum: Infinity,
      skipCoeff: 1.15,
      dragAir: 0.30,
      dragWater: 5.4,
      angDragWater: 5.8,
      upright: 19.0,
      buoyant: true,
      defaultAngleDeg: 22,
      defaultSpeed: 9.5
    },
    stone: {
      id: 'stone',
      label: 'Kasta macka',
      hint: 'Studsar flackt på ytan',
      mass: 0.65,
      weightLabel: '650 g',
      dimsLabel: '29 × 25 × 5,6 cm',
      materialLabel: 'Skiffer (sten)',
      density: 2.65,
      radius: 0.135,
      halfH: 0.028,
      restitutionWater: 0.72,
      restitutionWall: 0.44,
      groundRestitution: 0.42,
      groundFriction: 0.91,
      breakMomentum: Infinity,
      skipCoeff: 2.40,
      dragAir: 0.12,
      dragWater: 3.4,
      angDragWater: 3.5,
      upright: 3.2,
      buoyant: false,
      defaultAngleDeg: 10,
      defaultSpeed: 9.8
    },
    beachball: {
      id: 'beachball',
      label: 'Badboll',
      hint: 'Studsar högt & lätt',
      mass: 0.28,
      weightLabel: '280 g',
      dimsLabel: 'Ø 44 cm',
      materialLabel: 'Vinyl / plast',
      density: 0.09,
      radius: 0.22,
      halfH: 0.22,
      restitutionWater: 0.76,
      restitutionWall: 0.80,
      groundRestitution: 0.78,
      groundFriction: 0.985,
      breakMomentum: Infinity,
      skipCoeff: 1.48,
      dragAir: 0.55,
      dragWater: 5.0,
      angDragWater: 2.2,
      upright: 0.0,
      buoyant: true,
      defaultAngleDeg: 26,
      defaultSpeed: 10.5
    },
    brick: {
      id: 'brick',
      label: 'Tegelsten',
      hint: 'Tumlar, plaskar & kan skada block',
      mass: 3.4,
      weightLabel: '3,4 kg',
      dimsLabel: '24 × 12 × 9,5 cm',
      materialLabel: 'Bränd lera / tegel',
      density: 2.10,
      radius: 0.14,
      halfH: 0.055,
      restitutionWater: 0.15,
      restitutionWall: 0.28,
      groundRestitution: 0.16,
      groundFriction: 0.66,
      breakMomentum: 24,
      skipCoeff: 0.45,
      dragAir: 0.24,
      dragWater: 4.6,
      angDragWater: 4.0,
      upright: 0.0,
      buoyant: false,
      defaultAngleDeg: 38,
      defaultSpeed: 8.5
    },
    octopus: {
      id: 'octopus',
      label: 'Bläckfisk',
      hint: 'Lever & simmar med jet-pulsar, torkar ut på land',
      mass: 1.4,
      weightLabel: '1,4 kg',
      dimsLabel: 'Ø 34 × 24 cm',
      materialLabel: 'Organisk (bläckfisk)',
      density: 1.04,
      radius: 0.16,
      halfH: 0.10,
      restitutionWater: 0.18,
      restitutionWall: 0.35,
      groundRestitution: 0.22,
      groundFriction: 0.86,
      breakMomentum: Infinity,
      skipCoeff: 0.35,
      dragAir: 0.35,
      dragWater: 2.2,
      angDragWater: 3.5,
      upright: 10.0,
      buoyant: false,
      living: true,
      maxLandSec: 12.0,
      defaultAngleDeg: 30,
      defaultSpeed: 9.0
    },
    fish: {
      id: 'fish',
      label: 'Fisk',
      hint: 'Simmar fritt i poolen, sprattlar på land & dör',
      mass: 0.35,
      weightLabel: '350 g',
      dimsLabel: '10 × 30 × 14 cm',
      materialLabel: 'Organisk (guldfisk)',
      density: 0.99,
      radius: 0.13,
      halfH: 0.075,
      restitutionWater: 0.25,
      restitutionWall: 0.38,
      groundRestitution: 0.34,
      groundFriction: 0.85,
      breakMomentum: Infinity,
      skipCoeff: 0.45,
      dragAir: 0.28,
      dragWater: 2.0,
      angDragWater: 3.8,
      upright: 11.0,
      buoyant: false,
      living: true,
      maxLandSec: 8.0,
      defaultAngleDeg: 28,
      defaultSpeed: 9.0
    }
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /* ==========================================================================
   * PURE PHYSICS ENGINE (No WebGL dependencies)
   * ======================================================================== */

  function ToysEngine(bedY) {
    this.bedY = typeof bedY === 'number' ? bedY : DEFAULT_BED_Y;
    this.objects = [];
    this.nextId = 1;
    this.onWaterImpact = null;
    this.onSurfaceRipple = null;
    this.onWallImpact = null;
    this.onSurfaceBounce = null;
    this._sample = {
      idx: -1,
      solid: 0,
      bed: 0,
      holeTop: 0,
      d: 0,
      vx: 0,
      vz: 0,
      slopeX: 0,
      slopeZ: 0,
      waterY: this.bedY,
      groundY: this.bedY
    };
  }

  ToysEngine.prototype.getSpec = function (type) {
    return TOY_SPECS[type] || TOY_SPECS.duck;
  };

  ToysEngine.prototype.spawn = function (type, x, y, z, vx, vy, vz, spinX, spinY, spinZ) {
    var spec = this.getSpec(type);
    if (this.objects.length >= MAX_ACTIVE_OBJECTS) {
      var dropped = this.objects.shift();
      if (dropped) dropped._removed = true;
    }
    var obj = {
      id: this.nextId++,
      type: spec.id,
      spec: spec,
      x: x,
      y: y,
      z: z,
      vx: vx || 0,
      vy: vy || 0,
      vz: vz || 0,
      rx: 0,
      ry: Math.atan2(vx || 0, vz || 0.001),
      rz: 0,
      avx: spinX || 0,
      avy: spinY || 0,
      avz: spinZ || 0,
      inWater: false,
      wasInWater: false,
      subFrac: 0,
      waterY: this.bedY,
      groundY: this.bedY,
      hasPoolWater: false,
      waterSlopeX: 0,
      waterSlopeZ: 0,
      skipCount: 0,
      splashCount: 0,
      maxDepthReached: 0,
      age: 0,
      grabbed: false,
      alive: true,
      landTime: 0,
      swimAng: Math.atan2(vx || 0, vz || 0.001),
      swimTimer: 0.4 + Math.random() * 0.9,
      _flopCd: 0.2 + Math.random() * 0.3,
      _removed: false,
      _rippleCd: 0,
      _splashCd: 0,
      _bounceSndCd: 0,
      _breakCd: 0
    };
    this.objects.push(obj);
    return obj;
  };

  ToysEngine.prototype.clear = function () {
    for (var i = 0; i < this.objects.length; i++) {
      this.objects[i]._removed = true;
    }
    this.objects.length = 0;
  };

  ToysEngine.prototype._sampleFluid = function (core, wx, wz, offX, offZ) {
    var s = this._sample;
    s.idx = -1;
    s.solid = 0;
    s.bed = 0;
    s.holeTop = 0;
    s.d = 0;
    s.vx = 0;
    s.vz = 0;
    s.slopeX = 0;
    s.slopeZ = 0;
    s.groundY = this.bedY;
    s.waterY = this.bedY;

    if (!core || !core.n) return s;
    var mx = wx - offX;
    var mz = wz - offZ;
    var dx = core.dx || 0.125;
    var gx = Math.floor((mx - core.ox) / dx);
    var gz = Math.floor((mz - core.oz) / dx);
    if (gx < 0 || gz < 0 || gx >= core.W || gz >= core.H) return s;

    var idx = gz * core.W + gx;
    s.idx = idx;
    s.solid = core.solid ? core.solid[idx] : 0;
    s.bed = core.bed ? core.bed[idx] : 0;
    s.holeTop = core.holeTop ? core.holeTop[idx] : 0;
    var inPoolOrWall = (core.poolMask && core.poolMask[idx]) || s.solid === 1 || s.holeTop > 0;
    var cellBaseY = inPoolOrWall ? this.bedY : 0.0;
    s.groundY = cellBaseY + s.bed;
    if (!s.solid) {
      s.d = core.d ? core.d[idx] : 0;
      s.vx = core.vx ? core.vx[idx] : 0;
      s.vz = core.vz ? core.vz[idx] : 0;
      s.waterY = s.d > 0.008 ? (this.bedY + s.bed + s.d) : s.groundY;

      if (core.d) {
        var W = core.W, H = core.H;
        var iL = gx > 0 ? idx - 1 : idx;
        var iR = gx + 1 < W ? idx + 1 : idx;
        var iU = gz > 0 ? idx - W : idx;
        var iD = gz + 1 < H ? idx + W : idx;
        var hC = this.bedY + s.bed + s.d;
        var hL = (core.solid[iL] ? hC : (this.bedY + core.bed[iL] + core.d[iL]));
        var hR = (core.solid[iR] ? hC : (this.bedY + core.bed[iR] + core.d[iR]));
        var hU = (core.solid[iU] ? hC : (this.bedY + core.bed[iU] + core.d[iU]));
        var hD = (core.solid[iD] ? hC : (this.bedY + core.bed[iD] + core.d[iD]));
        s.slopeX = (hR - hL) / (2 * dx);
        s.slopeZ = (hD - hU) / (2 * dx);
      }
    } else {
      s.waterY = this.bedY + (core.wallTop || 1.5);
    }
    return s;
  };

  ToysEngine.prototype._resolveWallCollisions = function (obj, core, offX, offZ, prevY) {
    if (!core || !core.n || !core.solid) return false;
    var sp = obj.spec;
    var r = sp.radius;
    var dx = core.dx || 0.125;
    var wallTopY = this.bedY + (core.wallTop || 1.5);
    var reach = Math.ceil(r / dx) + 1;
    var hitTop = false;

    for (var pass = 0; pass < 2; pass++) {
      var mx = obj.x - offX;
      var mz = obj.z - offZ;
      var cgx = Math.floor((mx - core.ox) / dx);
      var cgz = Math.floor((mz - core.oz) / dx);
      var minX = Math.max(0, cgx - reach);
      var maxX = Math.min(core.W - 1, cgx + reach);
      var minZ = Math.max(0, cgz - reach);
      var maxZ = Math.min(core.H - 1, cgz + reach);

      var bottomY = obj.y - sp.halfH;
      var prevBottomY = (typeof prevY === 'number' ? prevY : obj.y) - sp.halfH;
      var topY = obj.y + sp.halfH;
      var pushX = 0, pushZ = 0, maxPen = 0;

      for (var gz = minZ; gz <= maxZ; gz++) {
        var cz0 = core.oz + gz * dx;
        var cz1 = cz0 + dx;
        for (var gx = minX; gx <= maxX; gx++) {
          var idx = gz * core.W + gx;
          var isSol = core.solid[idx] === 1;
          var ht = core.holeTop ? core.holeTop[idx] : 0;
          var cellSillY = this.bedY + (core.bed ? core.bed[idx] : 0);

          // Determine solid vertical interval for this cell
          var blockBottom = 0.0;
          var blockTop = -1;
          if (isSol) {
            blockTop = wallTopY;
          } else if (ht > 0) {
            // Wall with hole punched through: lower sill up to cellSillY OR upper lintel from (bedY + ht) to wallTopY
            var lintelY = this.bedY + ht;
            if (bottomY < cellSillY && cellSillY > this.bedY + 0.02) {
              blockTop = cellSillY;
            } else if (topY > lintelY) {
              blockBottom = lintelY;
              blockTop = wallTopY;
            }
          } else if (cellSillY > this.bedY + 0.14 && bottomY < cellSillY - 0.04) {
            // Raised submerged sill or stairs side
            blockTop = cellSillY;
          }

          if (blockTop <= blockBottom || bottomY >= blockTop || topY <= blockBottom) continue;

          var cx0 = core.ox + gx * dx;
          var cx1 = cx0 + dx;
          var nearX = mx < cx0 ? cx0 : (mx > cx1 ? cx1 : mx);
          var nearZ = mz < cz0 ? cz0 : (mz > cz1 ? cz1 : mz);
          var ddx = mx - nearX;
          var ddz = mz - nearZ;
          var distSq = ddx * ddx + ddz * ddz;
          if (distSq >= r * r) continue;

          // Only treat as vertical top-coping landing if the object genuinely arrived from above
          var penTop = blockTop - bottomY;
          var fellFromAbove = (prevBottomY >= blockTop - 0.045) || (penTop <= 0.055 && ddx === 0 && ddz === 0);
          if (pass === 0 && obj.vy <= 0.15 && fellFromAbove && penTop > 0) {
            var vDownTop = obj.vy < -0.35 ? -obj.vy : 0;
            var momTop = sp.mass * vDownTop;
            if (vDownTop > 0.8 && this.onWallImpact && sp.breakMomentum < Infinity && momTop >= sp.breakMomentum && obj._breakCd <= 0) {
              if (this.onWallImpact(obj, obj.x, blockTop - 0.05, obj.z, momTop)) {
                obj._breakCd = 0.14;
                obj.vy *= 0.65;
                obj.vx *= 0.72;
                obj.vz *= 0.72;
                hitTop = true;
                continue;
              }
            }
            obj.y = blockTop + sp.halfH;
            bottomY = obj.y - sp.halfH;
            topY = obj.y + sp.halfH;
            if (vDownTop > 0) {
              var bounceE = sp.groundRestitution || sp.restitutionWall || 0.45;
              obj.vy = vDownTop * bounceE;
              if (vDownTop > 1.2 && this.onSurfaceBounce && obj._bounceSndCd <= 0) {
                obj._bounceSndCd = 0.10;
                this.onSurfaceBounce(obj, vDownTop, 'coping');
              }
              if (distSq > 0.0004) {
                var rimD = Math.sqrt(distSq);
                obj.vx += (ddx / rimD) * Math.abs(obj.vy) * 0.35;
                obj.vz += (ddz / rimD) * Math.abs(obj.vy) * 0.35;
              }
            } else {
              obj.vy = 0;
            }
            var fricTop = Math.pow(sp.groundFriction || 0.85, 0.25);
            obj.vx *= fricTop;
            obj.vz *= fricTop;
            obj.avx = -obj.vz / Math.max(0.08, sp.radius);
            obj.avz = obj.vx / Math.max(0.08, sp.radius);
            hitTop = true;
            continue;
          }

          var dist = Math.sqrt(distSq);
          var pen = r - dist;
          if (pen > maxPen) {
            maxPen = pen;
            if (dist > 1e-5) {
              pushX = (ddx / dist) * pen;
              pushZ = (ddz / dist) * pen;
            } else {
              var penL = mx - cx0, penR = cx1 - mx, penU = mz - cz0, penD = cz1 - mz;
              var m = Math.min(penL, penR, penU, penD);
              if (m === penL) { pushX = -(penL + r); pushZ = 0; }
              else if (m === penR) { pushX = penR + r; pushZ = 0; }
              else if (m === penU) { pushX = 0; pushZ = -(penU + r); }
              else { pushX = 0; pushZ = penD + r; }
            }
          }
        }
      }

      if (maxPen > 0) {
        var nLen = Math.hypot(pushX, pushZ);
        var nx = nLen > 1e-5 ? (pushX / nLen) : 0;
        var nz = nLen > 1e-5 ? (pushZ / nLen) : 0;
        var vn = obj.vx * nx + obj.vz * nz;
        var impactSpeed = vn < 0 ? -vn : 0;
        var impactMom = sp.mass * impactSpeed;
        var broken = false;

        if (pass === 0 && impactSpeed > 0.8 && this.onWallImpact && sp.breakMomentum < Infinity && impactMom >= sp.breakMomentum && obj._breakCd <= 0) {
          var hitX = obj.x - nx * Math.min(r * 0.85, 0.14);
          var hitZ = obj.z - nz * Math.min(r * 0.85, 0.14);
          broken = Boolean(this.onWallImpact(obj, hitX, obj.y, hitZ, impactMom));
          if (broken) {
            obj._breakCd = 0.14;
            obj.vx *= 0.62;
            obj.vy *= 0.72;
            obj.vz *= 0.62;
            break;
          }
        }

        if (!broken) {
          obj.x += pushX;
          obj.z += pushZ;
          if (nLen > 1e-5 && vn < 0) {
            var rest = sp.restitutionWall;
            obj.vx -= (1 + rest) * vn * nx;
            obj.vz -= (1 + rest) * vn * nz;
            obj.avx += nz * vn * 1.1;
            obj.avz -= nx * vn * 1.1;
            obj.avy += (obj.vx * nz - obj.vz * nx) * 0.45;
            if (impactSpeed > 1.4 && this.onSurfaceBounce && obj._bounceSndCd <= 0) {
              obj._bounceSndCd = 0.10;
              this.onSurfaceBounce(obj, impactSpeed, 'wall');
            }
          }
          // Prevent buoyant toys from getting wedged in pool corners near inlets
          if (pass > 0 && sp.buoyant && obj.inWater && nLen > 1e-5) {
            obj.vx += nx * 0.24 - nz * 0.12;
            obj.vz += nz * 0.24 + nx * 0.12;
          }
        }
      } else {
        break;
      }
    }
    return hitTop;
  };

  ToysEngine.prototype._emitWaterImpact = function (obj, fluid, mx, mz, impactVy, speedH, isSkip) {
    if (!fluid || !fluid.core) return;
    var core = fluid.core;
    var view = fluid.view;
    var offX = typeof fluid.offX === 'number' ? fluid.offX : 0;
    var offZ = typeof fluid.offZ === 'number' ? fluid.offZ : 0;
    var sp = obj.spec;
    var momScale = clamp((sp.mass * (Math.abs(impactVy) + speedH * 0.25)) / 18.0, 0.06, 1.35);
    var ampScale = isSkip ? (0.28 + 0.26 * momScale) : (0.62 + 0.90 * momScale);
    var waveAmp = -clamp((isSkip ? 0.010 : 0.016) + 0.032 * ampScale * (sp.radius / 0.16), 0.008, 0.048);
    var waveSigma = clamp(sp.radius * (isSkip ? 1.25 : 1.60), (core.dx || 0.125) * 2.6, 0.58);

    core.impulse(mx, mz, waveAmp, waveSigma);
    var surfY = this.bedY + core.depthAt(mx, mz);
    if (this.onWaterImpact) {
      this.onWaterImpact(obj, Math.abs(impactVy), speedH, isSkip, mx + offX, surfY, mz + offZ);
    }

    if (speedH > 0.35) {
      var hx = obj.vx / speedH;
      var hz = obj.vz / speedH;
      var pushSpd = isSkip
        ? clamp(speedH * 0.045 * clamp(sp.mass, 0.4, 3.0), 0.08, 0.45)
        : clamp(speedH * (0.12 + 0.16 * ampScale), 0.18, 1.85);
      core.push(mx, mz, hx, hz, pushSpd, waveSigma * 1.05);
    }

    if (view && view.spawnDrop) {
      var dropCount = isSkip
        ? Math.min(18, Math.round(5 + speedH * 0.9 + sp.mass * 0.6))
        : Math.min(38, Math.round(8 + Math.abs(impactVy) * 2.2 + sp.mass * 1.35));
      var surfY = this.bedY + core.depthAt(mx, mz);
      var forwardAng = speedH > 0.2 ? Math.atan2(obj.vz, obj.vx) : 0;
      for (var k = 0; k < dropCount; k++) {
        var frac = k / Math.max(1, dropCount);
        var ang = isSkip
          ? forwardAng + (Math.random() - 0.5) * 1.65
          : (Math.PI * 2 * frac) + (Math.random() - 0.5) * 0.45;
        var outSpd = isSkip
          ? (0.8 + Math.random() * 1.6) + speedH * 0.22
          : (0.65 + Math.random() * 1.85) * (0.55 + 0.75 * momScale);
        var upSpd = isSkip
          ? (1.1 + Math.random() * 1.4) + Math.abs(impactVy) * 0.25
          : (1.45 + Math.random() * 2.55) * (0.50 + 0.85 * momScale);
        var dSize = (isSkip ? 0.016 : 0.022) + Math.random() * (0.024 * clamp(momScale, 0.3, 1.3));
        view.spawnDrop(
          mx + Math.cos(ang) * sp.radius * (0.4 + Math.random() * 0.5),
          surfY + 0.02,
          mz + Math.sin(ang) * sp.radius * (0.4 + Math.random() * 0.5),
          Math.cos(ang) * outSpd + (speedH > 0.2 ? obj.vx * 0.22 : 0),
          upSpd,
          Math.sin(ang) * outSpd + (speedH > 0.2 ? obj.vz * 0.22 : 0),
          dSize,
          0
        );
      }
    }
  };

  /** Advances all active objects by `dt` seconds against `fluid` (can be Core-only in Node tests). */
  ToysEngine.prototype.step = function (dt, fluid) {
    if (this.objects.length === 0) return false;
    var core = (fluid && fluid.core) ? fluid.core : fluid;
    var offX = (fluid && typeof fluid.offX === 'number') ? fluid.offX : 0;
    var offZ = (fluid && typeof fluid.offZ === 'number') ? fluid.offZ : 0;
    var fluidRef = (fluid && fluid.core) ? fluid : (core ? { core: core, view: null, offX: offX, offZ: offZ } : null);
    if (fluid && typeof fluid.bedY === 'number') this.bedY = fluid.bedY;

    var rem = clamp(dt || 0.016, 0.001, 0.05);
    var maxSpd = 0;
    for (var mi = 0; mi < this.objects.length; mi++) {
      var mo = this.objects[mi];
      var s3 = Math.hypot(mo.vx, mo.vy, mo.vz);
      if (s3 > maxSpd) maxSpd = s3;
    }
    var subSteps = clamp(Math.max(Math.ceil(rem / 0.008), Math.ceil((maxSpd * rem) / 0.07)), 1, 16);
    var h = rem / subSteps;

    for (var s = 0; s < subSteps; s++) {
      for (var i = 0; i < this.objects.length; i++) {
        var obj = this.objects[i];
        var sp = obj.spec;
        obj.age += h;
        if (obj._rippleCd > 0) obj._rippleCd -= h;
        if (obj._splashCd > 0) obj._splashCd -= h;
        if (obj._bounceSndCd > 0) obj._bounceSndCd -= h;
        if (obj._breakCd > 0) obj._breakCd -= h;
        if (obj._flopCd > 0) obj._flopCd -= h;
        if (obj.grabbed) {
          obj.rx *= 0.85;
          obj.rz *= 0.85;
          continue;
        }

        var samp = this._sampleFluid(core, obj.x, obj.z, offX, offZ);
        var hasPoolWater = (samp.solid === 0 && samp.d > 0.015);
        var bottomY = obj.y - sp.halfH;
        var prevInWater = obj.inWater;
        var subFrac = 0;
        if (hasPoolWater && bottomY < samp.waterY) {
          subFrac = clamp((samp.waterY - bottomY) / (2 * sp.halfH), 0, 1);
        }
        // Ignore superficial crest grazes while actively leaping upward after a skip
        var isRisingGraze = obj.vy > 0.15 && subFrac < 0.75 && !prevInWater;
        obj.inWater = (subFrac > 0.005) && !isRisingGraze;

        // 1. Check fresh water entry (Skip / Bounce vs Plunge Splash)
        if (obj.inWater && !prevInWater && obj.vy < -0.45) {
          var vh = Math.hypot(obj.vx, obj.vz);
          var vDown = Math.abs(obj.vy);
          var entryDeg = Math.atan2(vDown, Math.max(0.01, vh)) * (180 / Math.PI);
          var mx = obj.x - offX;
          var mz = obj.z - offZ;

          // Flat attitude bonus for stone / flat ring
          var tilt = Math.hypot(obj.rx, obj.rz);
          var flatBonus = sp.id === 'stone' ? clamp(1.18 - tilt * 0.65, 0.45, 1.25) : 1.0;
          var maxSkipDeg = clamp(14.0 * sp.skipCoeff * flatBonus, 8.0, 44.0);
          var minSkipSpeed = (sp.density > 1.0)
            ? (3.2 / Math.max(0.5, Math.sqrt(sp.skipCoeff)))
            : (1.95 / Math.max(0.5, Math.sqrt(sp.skipCoeff)));

          if (samp.d > 0.075 && entryDeg < maxSkipDeg && vh > minSkipSpeed && obj.skipCount < 10) {
            // Skip across surface (tight skim hops for stone; bouncy arcs for toys)
            if (sp.id === 'stone') {
              obj.vy = clamp(vDown * 0.34 + vh * 0.072, 0.68, 1.55);
            } else {
              obj.vy = clamp(vDown * sp.restitutionWater + vh * 0.065 * clamp(sp.skipCoeff, 0.6, 1.4), 0.85, 2.45);
            }
            var hKeep = (sp.id === 'stone') ? 0.77 : (sp.buoyant ? 0.78 : 0.70);
            obj.vx *= hKeep;
            obj.vz *= hKeep;
            obj.y = Math.max(obj.y, samp.waterY + sp.halfH + 0.008);
            obj.skipCount++;
            obj.inWater = false;
            this._emitWaterImpact(obj, fluidRef, mx, mz, -vDown, vh, true);
          } else if (obj._splashCd <= 0) {
            // Plunge / entry splash!
            obj._splashCd = 0.18;
            obj.splashCount++;
            var shockDamp = clamp(1.0 - (0.35 / (0.35 + sp.mass * 0.35)), 0.35, 0.90);
            obj.vy *= shockDamp;
            obj.vx *= clamp(1.0 - (0.28 / (0.35 + sp.mass * 0.4)), 0.45, 0.92);
            obj.vz *= clamp(1.0 - (0.28 / (0.35 + sp.mass * 0.4)), 0.45, 0.92);
            this._emitWaterImpact(obj, fluidRef, mx, mz, -vDown, vh, false);
          }
        }

        // Recompute submerged fraction after potential skip
        bottomY = obj.y - sp.halfH;
        subFrac = (hasPoolWater && bottomY < samp.waterY)
          ? clamp((samp.waterY - bottomY) / (2 * sp.halfH), 0, 1)
          : 0;
        obj.inWater = subFrac > 0.005;
        obj.subFrac = subFrac;
        obj.waterY = samp.waterY;
        obj.groundY = samp.groundY;
        obj.hasPoolWater = hasPoolWater;
        obj.waterSlopeX = samp.slopeX;
        obj.waterSlopeZ = samp.slopeZ;

        // 2. Forces: Gravity, Archimedes Buoyancy, Water Drag & Current Drift
        var ay = -GRAVITY;
        var ax = 0;
        var az = 0;

        if (subFrac > 0.005) {
          // Archimedes upward force = (submergedVolume / objectVolume) * (waterDensity / objDensity) * g
          var buoyAccel = GRAVITY * (subFrac / sp.density);
          // Smoothly cap added-mass lift on ultra-light inflatables so they settle on waves without catapulting
          ay += Math.min(buoyAccel, GRAVITY * (sp.buoyant ? 2.6 : 5.2));

          // Water relative velocity drag + responsive current drift (inlet/jetstream flow)
          var currBoost = sp.buoyant ? 1.35 : 0.85;
          var relVx = obj.vx - samp.vx * currBoost;
          var relVz = obj.vz - samp.vz * currBoost;
          var dragK = sp.dragWater * (0.28 + 0.72 * subFrac) / (0.4 + sp.mass * 0.14);
          ax -= relVx * dragK;
          az -= relVz * dragK;
          var vertDamp = dragK * 1.05 + (sp.buoyant ? (6.5 / Math.max(0.18, sp.density + 0.25)) : 0);
          ay -= obj.vy * vertDamp;

          // Strong wave surface slope riding & rocking for floating objects
          if (sp.buoyant && subFrac > 0.02 && subFrac < 0.98) {
            var wavePush = GRAVITY * clamp(1.38 - sp.density * 0.65, 0.70, 1.30);
            ax -= samp.slopeX * wavePush;
            az -= samp.slopeZ * wavePush;
            // Self-righting buoyancy torque + pronounced wave slope tilting
            var targetRx = clamp(-samp.slopeZ * 1.65, -0.78, 0.78);
            var targetRz = clamp(samp.slopeX * 1.65, -0.78, 0.78);
            if (sp.upright > 0) {
              obj.avx += (targetRx - obj.rx) * sp.upright * h - obj.avx * sp.angDragWater * h;
              obj.avz += (targetRz - obj.rz) * sp.upright * h - obj.avz * sp.angDragWater * h;
              obj.avy *= Math.exp(-sp.angDragWater * 0.55 * h);
            } else {
              // Viscous water friction slows excess throw spin while wave slope rocks/rolls the ball naturally
              var relSpd = Math.hypot(relVx, relVz);
              var slopeRollX = -samp.slopeZ * 2.1;
              var slopeRollZ = samp.slopeX * 2.1;
              var targetRollX = relSpd > 0.06 ? (-relVz / Math.max(0.1, sp.radius)) * 0.92 + slopeRollX * 0.5 : slopeRollX;
              var targetRollZ = relSpd > 0.06 ? (relVx / Math.max(0.1, sp.radius)) * 0.92 + slopeRollZ * 0.5 : slopeRollZ;
              var spinDrag = (sp.angDragWater + 3.2) * (0.35 + 0.65 * subFrac);
              obj.avx += (targetRollX - obj.avx) * Math.min(1, spinDrag * h);
              obj.avz += (targetRollZ - obj.avz) * Math.min(1, spinDrag * h);
              obj.avy *= Math.exp(-(sp.angDragWater + 3.6) * (0.4 + 0.6 * subFrac) * h);
            }
            // Bobbing ripple + expanding ring emissions when moving or riding waves
            var waveActivity = Math.abs(obj.vy) + Math.hypot(relVx, relVz) * 0.45 + Math.hypot(samp.slopeX, samp.slopeZ) * 1.6;
            if (waveActivity > 0.42 && obj._rippleCd <= 0 && fluidRef && fluidRef.core) {
              obj._rippleCd = 0.24;
              var mxR = obj.x - offX, mzR = obj.z - offZ;
              fluidRef.core.impulse(mxR, mzR, -clamp(waveActivity * 0.0045, 0.002, 0.011), Math.max((fluidRef.core.dx || 0.125) * 2.5, sp.radius * 0.9));
              if (this.onSurfaceRipple) {
                this.onSurfaceRipple(obj, obj.x, samp.waterY, obj.z, clamp(waveActivity * 0.35, 0.2, 0.85));
              }
            }
          } else {
            obj.avx *= Math.exp(-sp.angDragWater * h);
            obj.avz *= Math.exp(-sp.angDragWater * h);
            obj.avy *= Math.exp(-sp.angDragWater * 0.85 * h);
          }
        } else {
          // Mild air drag (translational & aerodynamic spin decay)
          var kAir = sp.dragAir * 0.04;
          ax -= obj.vx * kAir;
          az -= obj.vz * kAir;
          ay -= obj.vy * kAir;
          var angAir = Math.exp(-(0.35 + sp.dragAir * 0.9) * h);
          obj.avx *= angAir;
          obj.avy *= angAir;
          obj.avz *= angAir;
        }

        // Integrate velocities & positions
        var prevY = obj.y;
        obj.vx += ax * h;
        obj.vy += ay * h;
        obj.vz += az * h;
        obj.x += obj.vx * h;
        obj.y += obj.vy * h;
        obj.z += obj.vz * h;

        obj.rx += obj.avx * h;
        obj.ry += obj.avy * h;
        obj.rz += obj.avz * h;
        // Keep upright objects bounded cleanly
        if (sp.upright > 0) {
          obj.rx = clamp(obj.rx, -Math.PI * 0.75, Math.PI * 0.75);
          obj.rz = clamp(obj.rz, -Math.PI * 0.75, Math.PI * 0.75);
        }

        // 3. Wall / block collisions FIRST so landing on coping rim resolves cleanly above floor
        var hitWallTop = this._resolveWallCollisions(obj, core, offX, offZ, prevY);

        // 4. Domain floor / pool slab / exterior ground collision
        samp = this._sampleFluid(core, obj.x, obj.z, offX, offZ);
        var floorY = samp.idx >= 0 ? samp.groundY : 0.0;
        obj.groundY = floorY;
        obj.hasPoolWater = (samp.solid === 0 && samp.d > 0.015);
        var curDepth = hasPoolWater ? Math.max(0, samp.waterY - (obj.y - sp.halfH)) : 0;
        if (curDepth > obj.maxDepthReached) obj.maxDepthReached = curDepth;

        if (!hitWallTop && obj.y - sp.halfH < floorY) {
          var impactDown = obj.vy < -0.45 ? -obj.vy : 0;
          obj.y = floorY + sp.halfH;
          if (obj.vy < -0.28) {
            var gRest = subFrac > 0.25 ? 0.22 : (sp.groundRestitution || sp.restitutionWall * 0.8);
            obj.vy = -obj.vy * gRest;
            if (subFrac < 0.15 && impactDown > 1.2 && this.onSurfaceBounce && obj._bounceSndCd <= 0) {
              obj._bounceSndCd = 0.10;
              this.onSurfaceBounce(obj, impactDown, 'ground');
            }
          } else {
            obj.vy = 0;
          }
          var fric = (subFrac > 0.25 && sp.id !== 'cannonball')
            ? 0.84
            : (sp.groundFriction || 0.88);
          obj.vx *= Math.pow(fric, h * 60);
          obj.vz *= Math.pow(fric, h * 60);
          if (sp.id === 'brick' || sp.id === 'stone') {
            obj.rx *= 0.82;
            obj.rz *= 0.82;
            obj.avx *= 0.76;
            obj.avz *= 0.76;
            obj.avy *= 0.85;
          } else if (sp.id === 'duck' || sp.id === 'flamingo') {
            // Elastic toys wobble back upright on dry ground too
            obj.avx += (-obj.rx * 9.0 - obj.avx * 4.5) * h;
            obj.avz += (-obj.rz * 9.0 - obj.avz * 4.5) * h;
            obj.avy *= Math.pow(0.90, h * 60);
          } else {
            // Rolling spheres (cannonball, beachball) roll realistically and damp spin to zero at rest
            var gRollSpd = Math.hypot(obj.vx, obj.vz);
            if (gRollSpd > 0.06) {
              obj.avx = -obj.vz / Math.max(0.08, sp.radius);
              obj.avz = obj.vx / Math.max(0.08, sp.radius);
            } else {
              obj.vx *= 0.85;
              obj.vz *= 0.85;
              obj.avx *= Math.pow(0.76, h * 60);
              obj.avz *= Math.pow(0.76, h * 60);
            }
            obj.avy *= Math.pow(0.84, h * 60);
          }
        }

        // 5. Living aquatic creature AI (fish & octopus swim in water, flop/die on land)
        if (sp.living && obj.alive) {
          if (obj.inWater && samp.d > 0.08) {
            obj.landTime = Math.max(0, obj.landTime - h * 2.5);
            obj.swimTimer -= h;
            var lookX = obj.x + Math.sin(obj.swimAng) * 0.48;
            var lookZ = obj.z + Math.cos(obj.swimAng) * 0.48;
            var ahead = this._sampleFluid(core, lookX, lookZ, offX, offZ);
            if (ahead.solid === 1 || ahead.d < 0.07) {
              obj.swimAng += (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random() * 0.9);
              obj.swimTimer = 0.7 + Math.random() * 0.7;
            }
            if (obj.type === 'fish') {
              if (obj.swimTimer <= 0) {
                obj.swimTimer = 1.1 + Math.random() * 1.4;
                obj.swimAng += (Math.random() - 0.5) * 1.4;
              }
              var cruise = 0.72;
              var tVx = Math.sin(obj.swimAng) * cruise;
              var tVz = Math.cos(obj.swimAng) * cruise;
              obj.vx += (tVx - obj.vx) * Math.min(1, 3.2 * h);
              obj.vz += (tVz - obj.vz) * Math.min(1, 3.2 * h);
              var minFishY = Math.min(samp.d * 0.45, sp.halfH + 0.015);
              var maxFishY = Math.max(minFishY, samp.d - sp.halfH * 0.55);
              var targetFishY = samp.groundY + clamp(samp.d * 0.48, minFishY, maxFishY);
              obj.vy += ((targetFishY - obj.y) * 2.8 - obj.vy * 1.8) * h;
              obj.ry = obj.swimAng + Math.sin(obj.age * 11.5 + obj.id) * 0.24;
              obj.rx *= Math.pow(0.85, h * 60);
              obj.rz = Math.sin(obj.age * 11.5 + obj.id) * 0.16;
            } else if (obj.type === 'octopus') {
              if (obj.swimTimer <= 0) {
                obj.swimTimer = 1.1 + Math.random() * 0.9;
                obj.swimAng += (Math.random() - 0.5) * 1.6;
              }
              // Rhythmic contraction jet-propulsion cycle (head forward, tentacles trailing)
              var octCyc = (obj.age * 0.85 + obj.id * 0.37) % 1.0;
              var jetPower = (octCyc >= 0.52 && octCyc < 0.78)
                ? Math.sin(((octCyc - 0.52) / 0.26) * Math.PI)
                : 0;
              if (jetPower > 0) {
                obj.vx += Math.sin(obj.swimAng) * jetPower * 4.2 * h;
                obj.vz += Math.cos(obj.swimAng) * jetPower * 4.2 * h;
              }
              if (samp.d > 0.35 && obj.y < samp.waterY - sp.halfH - 0.22 && jetPower > 0.4) {
                obj.vy += 0.45 * h;
              }
              var minOctY = Math.min(samp.d * 0.45, sp.halfH + 0.01);
              var maxOctY = Math.max(minOctY, samp.d - sp.halfH * 0.50);
              var octTargetY = samp.groundY + clamp(samp.d * 0.45, minOctY, maxOctY);
              obj.vy += ((octTargetY - obj.y) * 1.8 - obj.vy * 0.95) * h;
              obj.ry = obj.swimAng + Math.sin(obj.age * 3.2 + obj.id) * 0.08;
              var targetPitch = (samp.d < 0.32 ? 0.82 : 1.08) + jetPower * 0.14;
              obj.rx += (targetPitch - obj.rx) * Math.min(1, 6.0 * h);
              obj.rz = Math.sin(obj.age * 3.8 + obj.id) * 0.10;
            }
          } else if (!obj.inWater) {
            obj.landTime += h;
            if (obj.landTime >= (sp.maxLandSec || 8.0)) {
              obj.alive = false;
            } else if (obj._flopCd <= 0 && obj.y - sp.halfH <= floorY + 0.04) {
              if (obj.type === 'fish') {
                // Energetic dry-land fish flop!
                obj._flopCd = 0.16 + Math.random() * 0.22;
                var fAng = Math.random() * Math.PI * 2;
                obj.vy = 1.85 + Math.random() * 1.15;
                obj.vx += Math.cos(fAng) * (0.75 + Math.random() * 0.75);
                obj.vz += Math.sin(fAng) * (0.75 + Math.random() * 0.75);
                obj.avy = (Math.random() - 0.5) * 13.0;
                obj.rz = (Math.random() < 0.5 ? 1 : -1) * (0.85 + Math.random() * 0.75);
              } else {
                // Vigorous desperate octopus thrashing on land
                obj._flopCd = 0.34 + Math.random() * 0.30;
                var oAng = Math.random() * Math.PI * 2;
                obj.vy = 1.15 + Math.random() * 0.65;
                obj.vx += Math.cos(oAng) * (0.55 + Math.random() * 0.45);
                obj.vz += Math.sin(oAng) * (0.55 + Math.random() * 0.45);
                obj.avy = (Math.random() - 0.5) * 7.5;
                obj.rx = (Math.random() - 0.5) * 0.5;
                obj.rz = (Math.random() - 0.5) * 0.5;
              }
            }
          }
        } else if (sp.living && !obj.alive) {
          // Dead fish lies sideways; dead octopus slumps flat and still
          if (obj.type === 'fish') {
            obj.rz += (Math.PI * 0.5 - obj.rz) * Math.min(1, 5.0 * h);
          } else {
            obj.rx += (0 - obj.rx) * Math.min(1, 5.0 * h);
            obj.rz += (0 - obj.rz) * Math.min(1, 5.0 * h);
          }
          obj.avx *= 0.85; obj.avy *= 0.85; obj.avz *= 0.85;
        }

        // 6. Outer scene boundary safety clamp
        if (Math.abs(obj.x) > 22 || Math.abs(obj.z) > 22) {
          obj.x = clamp(obj.x, -22, 22);
          obj.z = clamp(obj.z, -22, 22);
          obj.vx *= -0.4;
          obj.vz *= -0.4;
        }
      }

      // 6. Object-to-object 3D collisions, stacking & tilting (moved/grabbed objects push others)
      if (this.objects.length >= 2) {
        this._resolveObjectCollisions(h, core, offX, offZ);
      }
    }
    return true;
  };

  ToysEngine.prototype._resolveObjectCollisions = function (h, core, offX, offZ) {
    var objs = this.objects;
    var n = objs.length;
    for (var iter = 0; iter < 2; iter++) {
      for (var i = 0; i < n - 1; i++) {
        var A = objs[i];
        var spA = A.spec;
        var rA = spA.radius * (spA.id === 'brick' ? 0.88 : (spA.id === 'stone' ? 0.92 : 0.96));
        var invMA = A.grabbed ? 0 : (1 / Math.max(0.05, spA.mass));
        var sphA = (spA.id === 'cannonball' || spA.id === 'beachball');

        for (var j = i + 1; j < n; j++) {
          var B = objs[j];
          var spB = B.spec;
          var invMB = B.grabbed ? 0 : (1 / Math.max(0.05, spB.mass));
          var invSum = invMA + invMB;
          if (invSum <= 0) continue;

          var rB = spB.radius * (spB.id === 'brick' ? 0.88 : (spB.id === 'stone' ? 0.92 : 0.96));
          var dx = B.x - A.x;
          var dy = B.y - A.y;
          var dz = B.z - A.z;
          var sumR = rA + rB;
          var sumH = spA.halfH + spB.halfH;
          if (Math.abs(dx) >= sumR || Math.abs(dz) >= sumR || Math.abs(dy) >= sumH) continue;

          var dh = Math.hypot(dx, dz);
          if (dh >= sumR) continue;

          var nx = 0, ny = 0, nz = 0, pen = 0;
          var sphB = (spB.id === 'cannonball' || spB.id === 'beachball');
          if (sphA && sphB) {
            var d3 = Math.hypot(dx, dy, dz);
            if (d3 >= sumR) continue;
            if (d3 > 1e-4) {
              nx = dx / d3; ny = dy / d3; nz = dz / d3;
            } else {
              nx = 1; ny = 0; nz = 0;
            }
            pen = sumR - d3;
          } else {
            var penH = sumR - dh;
            var penV = sumH - Math.abs(dy);
            if (penV <= penH * 0.95) {
              nx = 0;
              ny = dy >= 0 ? 1 : -1;
              nz = 0;
              pen = penV;
            } else {
              if (dh > 1e-4) {
                nx = dx / dh;
                nz = dz / dh;
              } else {
                nx = 1;
                nz = 0;
              }
              ny = 0;
              pen = penH;
            }
          }

          if (pen <= 0) continue;
          var isVertStack = Math.abs(ny) > 0.7;
          var corr = (pen * (isVertStack ? 0.94 : 0.85)) / invSum;
          if (!A.grabbed) {
            A.x -= nx * corr * invMA;
            A.y -= ny * corr * invMA;
            A.z -= nz * corr * invMA;
          }
          if (!B.grabbed) {
            B.x += nx * corr * invMB;
            B.y += ny * corr * invMB;
            B.z += nz * corr * invMB;
          }

          // Re-seat grounded objects so an upper brick never pushes a lower brick underground
          if (!A.grabbed && ny > 0.5) {
            var gA = this._sampleFluid(core, A.x, A.z, offX, offZ);
            var fA = (gA.idx >= 0 ? gA.groundY : 0.0) + spA.halfH;
            if (A.y < fA) {
              var liftA = fA - A.y;
              A.y = fA;
              if (!B.grabbed) B.y += liftA;
            }
          } else if (!B.grabbed && ny < -0.5) {
            var gB = this._sampleFluid(core, B.x, B.z, offX, offZ);
            var fB = (gB.idx >= 0 ? gB.groundY : 0.0) + spB.halfH;
            if (B.y < fB) {
              var liftB = fB - B.y;
              B.y = fB;
              if (!A.grabbed) A.y += liftB;
            }
          }

          if (iter > 0) continue;

          var rvx = B.vx - A.vx;
          var rvy = B.vy - A.vy;
          var rvz = B.vz - A.vz;
          var vn = rvx * nx + rvy * ny + rvz * nz;
          if (vn < 0) {
            var e = Math.min(spA.restitutionWall || 0.35, spB.restitutionWall || 0.35);
            if (isVertStack && Math.abs(vn) < 1.2) e = 0.04;
            var jImp = (-(1 + e) * vn) / invSum;
            if (!A.grabbed) {
              A.vx -= nx * jImp * invMA;
              A.vy -= ny * jImp * invMA;
              A.vz -= nz * jImp * invMA;
            }
            if (!B.grabbed) {
              B.vx += nx * jImp * invMB;
              B.vy += ny * jImp * invMB;
              B.vz += nz * jImp * invMB;
            }
            if (-vn > 1.35 && this.onSurfaceBounce) {
              if (!A.grabbed && A._bounceSndCd <= 0) { A._bounceSndCd = 0.14; this.onSurfaceBounce(A, -vn, 'object'); }
              else if (!B.grabbed && B._bounceSndCd <= 0) { B._bounceSndCd = 0.14; this.onSurfaceBounce(B, -vn, 'object'); }
            }
          }

          // Friction & realistic tilting for stacked objects (bricks/stones resting off-center!)
          if (isVertStack) {
            var upper = ny > 0 ? B : A;
            var lower = ny > 0 ? A : B;
            if (!upper.grabbed) {
              var fMix = clamp(14.0 * h, 0, 0.85);
              upper.vx += (lower.vx - upper.vx) * fMix;
              upper.vz += (lower.vz - upper.vz) * fMix;
              if (upper.vy < lower.vy) upper.vy = lower.vy;
              var offX2 = upper.x - lower.x;
              var offZ2 = upper.z - lower.z;
              var offD = Math.hypot(offX2, offZ2);
              var minBase = Math.min(rA, rB);
              if (offD > minBase * 0.25) {
                var tiltAmt = clamp((offD - minBase * 0.25) / Math.max(0.06, minBase), 0, 1);
                var dirOX = offX2 / offD, dirOZ = offZ2 / offD;
                var targetTiltX = clamp(dirOZ * tiltAmt * 0.55, -0.55, 0.55);
                var targetTiltZ = clamp(-dirOX * tiltAmt * 0.55, -0.55, 0.55);
                upper.rx += (targetTiltX - upper.rx) * Math.min(1, 8.0 * h);
                upper.rz += (targetTiltZ - upper.rz) * Math.min(1, 8.0 * h);
                if (tiltAmt > 0.65) {
                  upper.vx += dirOX * tiltAmt * 2.2 * h;
                  upper.vz += dirOZ * tiltAmt * 2.2 * h;
                }
              } else {
                upper.rx *= Math.pow(0.75, h * 60);
                upper.rz *= Math.pow(0.75, h * 60);
                upper.avx *= Math.pow(0.68, h * 60);
                upper.avz *= Math.pow(0.68, h * 60);
              }
            }
          }
        }
      }
    }
  };

  function getCameraBackXZ(cam) {
    var bx = 0, bz = 1;
    if (!cam) return { x: bx, z: bz };
    if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld();
    var me = cam.matrixWorld && cam.matrixWorld.elements;
    if (me && me.length >= 11) {
      // Column 2 (+Z local) points horizontally toward the viewer in perspective & side views
      bx = me[8];
      bz = me[10];
      var bLen = Math.hypot(bx, bz);
      if (bLen > 0.15) {
        return { x: bx / bLen, z: bz / bLen };
      }
      // Steep top-down view: -Y local axis points toward bottom edge of viewport
      bx = -me[4];
      bz = -me[6];
      var uLen = Math.hypot(bx, bz);
      if (uLen > 0.05) {
        return { x: bx / uLen, z: bz / uLen };
      }
    }
    return { x: 0, z: 1 };
  }

  /* ==========================================================================
   * BALLISTIC TRAJECTORY SOLVER (Launcher -> Target Spot)
   * ======================================================================== */

  function solveLaunchVelocity(origin, target, angleDeg, powerSpeed) {
    var dx = target.x - origin.x;
    var dz = target.z - origin.z;
    var horizDist = Math.hypot(dx, dz);
    if (horizDist < 0.05) {
      dx = 0;
      dz = -1;
      horizDist = 1;
    }
    var dirX = dx / horizDist;
    var dirZ = dz / horizDist;
    var theta = clamp(angleDeg, 6, 72) * (Math.PI / 180);
    var dy = target.y - origin.y;

    // Exact ballistic speed so trajectory arc & object land directly on target (mouse aim point)
    var cosT = Math.cos(theta);
    var tanT = Math.tan(theta);
    var denom = 2 * cosT * cosT * (horizDist * tanT - dy);
    if (denom <= 0.12) {
      // Automatically raise launch pitch slightly if target sits sharply above origin
      theta = clamp(Math.atan2(dy + 0.65, horizDist) + 0.25, 0.2, 1.25);
      cosT = Math.cos(theta);
      tanT = Math.tan(theta);
      denom = Math.max(0.15, 2 * cosT * cosT * (horizDist * tanT - dy));
    }
    var vExact = clamp(Math.sqrt((GRAVITY * horizDist * horizDist) / denom), 2.5, 32.0);
    var vx = dirX * vExact * cosT;
    var vy = vExact * Math.sin(theta);
    var vz = dirZ * vExact * cosT;
    var tFlight = horizDist / Math.max(0.25, Math.hypot(vx, vz));
    return {
      vx: vx,
      vy: vy,
      vz: vz,
      speed: vExact,
      tFlight: tFlight,
      dirX: dirX,
      dirZ: dirZ
    };
  }

  /* ==========================================================================
   * THREE.JS PROCEDURAL MODELS & INTERACTIVE LAUNCHER (Browser Only)
   * ======================================================================== */

  function createBeachballTexture(THREE) {
    var canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    var ctx = canvas.getContext('2d');
    var colors = ['#ffffff', '#ef4444', '#ffffff', '#2563eb', '#ffffff', '#facc15'];
    var sw = canvas.width / colors.length;
    for (var i = 0; i < colors.length; i++) {
      ctx.fillStyle = colors[i];
      ctx.fillRect(i * sw, 0, Math.ceil(sw) + 1, canvas.height);
    }
    // White polar caps
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, 32);
    ctx.fillRect(0, canvas.height - 32, canvas.width, 32);
    // Subtle dark seam lines
    ctx.strokeStyle = 'rgba(15,23,42,0.18)';
    ctx.lineWidth = 3;
    for (var s = 0; s <= colors.length; s++) {
      ctx.beginPath();
      ctx.moveTo(s * sw, 32);
      ctx.lineTo(s * sw, canvas.height - 32);
      ctx.stroke();
    }
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  function createSoftShadowTexture(THREE) {
    var canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    var ctx = canvas.getContext('2d');
    var cx = 64, cy = 64;
    var grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
    grad.addColorStop(0.0, 'rgba(6, 16, 36, 0.72)');
    grad.addColorStop(0.42, 'rgba(6, 16, 36, 0.44)');
    grad.addColorStop(0.76, 'rgba(6, 16, 36, 0.14)');
    grad.addColorStop(1.0, 'rgba(6, 16, 36, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  function createWaterRingTexture(THREE) {
    var canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    var ctx = canvas.getContext('2d');
    var cx = 64, cy = 64;
    var grad = ctx.createRadialGradient(cx, cy, 34, cx, cy, 63);
    grad.addColorStop(0.0, 'rgba(224,247,255,0.0)');
    grad.addColorStop(0.45, 'rgba(224,247,255,0.08)');
    grad.addColorStop(0.70, 'rgba(240,251,255,0.88)');
    grad.addColorStop(0.84, 'rgba(186,230,253,0.72)');
    grad.addColorStop(1.0, 'rgba(186,230,253,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  function createSoftShadowTexture(THREE) {
    var canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    var ctx = canvas.getContext('2d');
    var cx = 64, cy = 64;
    var grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
    grad.addColorStop(0.0, 'rgba(6, 16, 36, 0.72)');
    grad.addColorStop(0.42, 'rgba(6, 16, 36, 0.44)');
    grad.addColorStop(0.76, 'rgba(6, 16, 36, 0.14)');
    grad.addColorStop(1.0, 'rgba(6, 16, 36, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  function createFoamHaloTexture(THREE) {
    var canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    var ctx = canvas.getContext('2d');
    var cx = 64, cy = 64;
    var grad = ctx.createRadialGradient(cx, cy, 14, cx, cy, 62);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    grad.addColorStop(0.30, 'rgba(255,255,255,0.04)');
    grad.addColorStop(0.50, 'rgba(241,250,255,0.52)');
    grad.addColorStop(0.68, 'rgba(224,242,254,0.28)');
    grad.addColorStop(0.86, 'rgba(224,242,254,0.08)');
    grad.addColorStop(1.0, 'rgba(224,242,254,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    // Soft organic foam pockets along waterline ring
    for (var i = 0; i < 42; i++) {
      var ang = (i / 42) * Math.PI * 2 + (i % 3) * 0.14;
      var rad = 32 + ((i * 7) % 14);
      var bx = cx + Math.cos(ang) * rad;
      var by = cy + Math.sin(ang) * rad;
      var br = 2.8 + (i % 5) * 1.2;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,' + (0.12 + (i % 4) * 0.05).toFixed(2) + ')';
      ctx.fill();
    }
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  function createSoftShadowTexture(THREE) {
    var canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    var ctx = canvas.getContext('2d');
    var cx = 64, cy = 64;
    var grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
    grad.addColorStop(0.0, 'rgba(6, 16, 36, 0.72)');
    grad.addColorStop(0.42, 'rgba(6, 16, 36, 0.44)');
    grad.addColorStop(0.76, 'rgba(6, 16, 36, 0.14)');
    grad.addColorStop(1.0, 'rgba(6, 16, 36, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  function buildToyMesh(THREE, type, mats) {
    var group = new THREE.Group();
    if (type === 'cannonball') {
      var ball = new THREE.Mesh(new THREE.SphereGeometry(0.145, 22, 16), mats.iron);
      var band = new THREE.Mesh(new THREE.TorusGeometry(0.144, 0.011, 8, 28), mats.ironDark);
      band.rotation.x = Math.PI / 2;
      var lugCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.032, 12), mats.brass);
      lugCollar.position.y = 0.14;
      var lugRing = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.007, 8, 16), mats.brass);
      lugRing.position.y = 0.172;
      group.add(ball, band, lugCollar, lugRing);
    } else if (type === 'flamingo') {
      // Iconic pink inflatable flamingo floatie
      var torus = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.105, 18, 36), mats.flamingoPink);
      torus.rotation.x = Math.PI / 2;
      group.add(torus);

      // Curved neck from front of torus (+Z)
      var curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.04, 0.28),
        new THREE.Vector3(0, 0.22, 0.34),
        new THREE.Vector3(0, 0.42, 0.26),
        new THREE.Vector3(0, 0.56, 0.33)
      ]);
      var neck = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.052, 12, false), mats.flamingoPink);
      group.add(neck);

      var head = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 12), mats.flamingoPink);
      head.scale.set(0.95, 0.9, 1.15);
      head.position.set(0, 0.58, 0.35);
      group.add(head);

      // Upper beak (peach/white) + hooked black tip
      var beakUpper = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.075, 10), mats.beakLight);
      beakUpper.rotation.x = Math.PI * 0.62;
      beakUpper.position.set(0, 0.565, 0.425);
      var beakTip = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.055, 10), mats.blackGloss);
      beakTip.rotation.x = Math.PI * 0.88;
      beakTip.position.set(0, 0.525, 0.455);
      group.add(beakUpper, beakTip);

      // Eyes
      for (var es = -1; es <= 1; es += 2) {
        var eyeF = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 8), mats.blackGloss);
        eyeF.position.set(es * 0.048, 0.60, 0.38);
        group.add(eyeF);
      }

      // Sculpted side wings & cute fanned tail at -Z
      for (var ws = -1; ws <= 1; ws += 2) {
        var wing = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), mats.flamingoWing);
        wing.scale.set(0.45, 0.72, 1.45);
        wing.position.set(ws * 0.355, 0.075, -0.02);
        wing.rotation.z = -ws * 0.28;
        wing.rotation.y = ws * 0.14;
        group.add(wing);
      }
      var tail = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.18, 12), mats.flamingoPink);
      tail.scale.set(1.25, 1.0, 0.55);
      tail.rotation.x = -Math.PI * 0.34;
      tail.position.set(0, 0.13, -0.34);
      group.add(tail);
    } else if (type === 'duck') {
      var body = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 14), mats.duckYellow);
      body.scale.set(0.95, 0.82, 1.25);
      body.position.set(0, -0.02, -0.01);
      var tailD = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.11, 12), mats.duckYellow);
      tailD.rotation.x = -Math.PI * 0.38;
      tailD.position.set(0, 0.05, -0.17);
      var headD = new THREE.Mesh(new THREE.SphereGeometry(0.092, 18, 14), mats.duckYellow);
      headD.position.set(0, 0.135, 0.105);
      var billD = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.052, 0.075, 14), mats.duckOrange);
      billD.scale.set(1.15, 1.0, 0.52);
      billD.rotation.x = Math.PI / 2;
      billD.position.set(0, 0.118, 0.205);
      group.add(body, tailD, headD, billD);
      for (var ds = -1; ds <= 1; ds += 2) {
        var eyeD = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), mats.blackGloss);
        eyeD.position.set(ds * 0.058, 0.165, 0.172);
        var sparkle = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), mats.whiteGloss);
        sparkle.position.set(ds * 0.063, 0.172, 0.184);
        var wingD = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), mats.duckYellow);
        wingD.scale.set(0.38, 0.68, 1.25);
        wingD.position.set(ds * 0.13, 0.005, -0.02);
        wingD.rotation.z = -ds * 0.22;
        group.add(eyeD, sparkle, wingD);
      }
      // Scaled to fit easily through a 25 cm pool block opening
      group.scale.setScalar(0.66);
    } else if (type === 'octopus') {
      group.rotation.order = 'YXZ';
      var mantle = new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 14), mats.octoBody);
      mantle.scale.set(0.96, 1.12, 1.04);
      mantle.position.set(0, 0.055, 0);
      group.add(mantle);
      group.userData.mantle = mantle;
      for (var oe = -1; oe <= 1; oe += 2) {
        var oScl = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), mats.whiteGloss);
        oScl.position.set(oe * 0.058, 0.045, 0.092);
        var oPup = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), mats.blackGloss);
        oPup.position.set(oe * 0.062, 0.045, 0.112);
        group.add(oScl, oPup);
      }
      var tentacles = [];
      for (var ti = 0; ti < 8; ti++) {
        var tAng = (ti / 8) * Math.PI * 2;
        var tPivot = new THREE.Group();
        tPivot.position.set(Math.cos(tAng) * 0.065, -0.01, Math.sin(tAng) * 0.065);
        tPivot.rotation.y = -tAng;
        var tCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.065, -0.025, 0),
          new THREE.Vector3(0.115, -0.05, 0.02),
          new THREE.Vector3(0.155, -0.02, -0.015)
        ]);
        var tMesh = new THREE.Mesh(new THREE.TubeGeometry(tCurve, 10, 0.021, 8, false), mats.octoBody);
        tPivot.add(tMesh);
        group.add(tPivot);
        tentacles.push(tPivot);
      }
      group.userData.tentacles = tentacles;
      group.userData.bodyMeshes = [mantle].concat(tentacles.map(function (tp) { return tp.children[0]; }));
    } else if (type === 'fish') {
      var fBody = new THREE.Mesh(new THREE.SphereGeometry(0.095, 18, 12), mats.fishGold);
      fBody.scale.set(0.55, 0.72, 1.48);
      group.add(fBody);
      var dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.08, 8), mats.fishFin);
      dorsal.scale.set(0.35, 1.0, 1.4);
      dorsal.rotation.x = -0.55;
      dorsal.position.set(0, 0.072, -0.015);
      group.add(dorsal);
      var fPecs = [];
      for (var fs = -1; fs <= 1; fs += 2) {
        var fEyeW = new THREE.Mesh(new THREE.SphereGeometry(0.019, 10, 8), mats.whiteGloss);
        fEyeW.position.set(fs * 0.042, 0.022, 0.088);
        var fEyeP = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), mats.blackGloss);
        fEyeP.position.set(fs * 0.052, 0.022, 0.098);
        var pec = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.068, 8), mats.fishFin);
        pec.scale.set(0.28, 1.0, 0.95);
        pec.rotation.z = -fs * 1.1;
        pec.rotation.x = -0.4;
        pec.position.set(fs * 0.062, -0.015, 0.02);
        group.add(fEyeW, fEyeP, pec);
        fPecs.push(pec);
      }
      var tailPivot = new THREE.Group();
      tailPivot.position.set(0, 0, -0.125);
      var tailFin = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.115, 8), mats.fishFin);
      tailFin.scale.set(0.24, 1.0, 1.0);
      tailFin.rotation.x = Math.PI / 2;
      tailFin.position.set(0, 0, -0.05);
      tailPivot.add(tailFin);
      group.add(tailPivot);
      group.userData.tailPivot = tailPivot;
      group.userData.bodyMeshes = [fBody, dorsal, tailFin].concat(fPecs);
    } else if (type === 'stone') {
      var disc = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.135, 0.042, 22), mats.slate);
      disc.scale.set(1.08, 1.0, 0.92);
      var topBevel = new THREE.Mesh(new THREE.SphereGeometry(0.125, 20, 12), mats.slate);
      topBevel.scale.set(1.06, 0.22, 0.90);
      var stripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.036, 0.032), mats.quartz);
      stripe.rotation.y = 0.45;
      group.add(disc, topBevel, stripe);
    } else if (type === 'beachball') {
      var bball = new THREE.Mesh(new THREE.SphereGeometry(0.22, 28, 20), mats.beachball);
      group.add(bball);
    } else if (type === 'brick') {
      var brickBody = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.095, 0.12), mats.brickRed);
      group.add(brickBody);
      for (var bi = -1; bi <= 1; bi++) {
        var hole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.098, 12), mats.brickCore);
        hole.position.set(bi * 0.068, 0, 0);
        group.add(hole);
      }
    }
    group.traverse(function (ch) {
      if (ch.isMesh) {
        ch.castShadow = true;
        ch.receiveShadow = true;
      }
    });
    return group;
  }

  /* ==========================================================================
   * PROCEDURAL WEB AUDIO SOUND EFFECTS
   * ======================================================================== */

  var _audioCtx = null;
  var _noiseBuf = null;

  function ensureAudio() {
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    if (!_audioCtx) _audioCtx = new AC();
    if (_audioCtx.state === 'suspended') {
      try { _audioCtx.resume(); } catch (eRes) { }
    }
    if (!_noiseBuf) {
      var len = Math.floor(_audioCtx.sampleRate * 0.9);
      var buf = _audioCtx.createBuffer(1, len, _audioCtx.sampleRate);
      var ch = buf.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0;
      for (var i = 0; i < len; i++) {
        var w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.03;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        ch[i] = (b0 + b1 + b2 + w * 0.04) * 1.45;
      }
      _noiseBuf = buf;
    }
    return _audioCtx;
  }

  function playSelectSound(type) {
    try {
      var ctx = ensureAudio();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      if (type === 'duck') {
        // Playful rubber squeak-pop
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(540, t0);
        osc.frequency.exponentialRampToValueAtTime(860, t0 + 0.055);
        osc.frequency.exponentialRampToValueAtTime(640, t0 + 0.11);
      } else if (type === 'cannonball') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(195, t0);
        osc.frequency.exponentialRampToValueAtTime(125, t0 + 0.11);
      } else if (type === 'flamingo') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(380, t0);
        osc.frequency.exponentialRampToValueAtTime(590, t0 + 0.085);
      } else if (type === 'stone') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(920, t0);
        osc.frequency.exponentialRampToValueAtTime(610, t0 + 0.055);
      } else if (type === 'brick') {
        osc.type = 'square';
        osc.frequency.setValueAtTime(280, t0);
        osc.frequency.exponentialRampToValueAtTime(180, t0 + 0.07);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420, t0);
        osc.frequency.exponentialRampToValueAtTime(620, t0 + 0.08);
      }
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.065, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    } catch (e) { }
  }

  function playSpawnSound(type) {
    try {
      var ctx = ensureAudio();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      var fBase = (type === 'cannonball' || type === 'brick') ? 220 : 410;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fBase, t0);
      osc.frequency.exponentialRampToValueAtTime(fBase * 1.65, t0 + 0.065);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.055, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.075);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.085);
    } catch (e) { }
  }

  function playThrowSound(mass, speed) {
    try {
      var ctx = ensureAudio();
      if (!ctx || !_noiseBuf) return;
      var t0 = ctx.currentTime;
      var src = ctx.createBufferSource();
      src.buffer = _noiseBuf;
      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      var pitch = mass > 5 ? 320 : 580;
      bp.frequency.setValueAtTime(pitch, t0);
      bp.frequency.exponentialRampToValueAtTime(pitch * (1.7 + Math.min(0.8, speed * 0.04)), t0 + 0.09);
      bp.frequency.exponentialRampToValueAtTime(pitch * 0.75, t0 + 0.21);
      bp.Q.value = 1.6;
      var g = ctx.createGain();
      var vol = clamp(0.06 + speed * 0.004, 0.05, 0.14);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.045);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
      src.connect(bp);
      bp.connect(g);
      g.connect(ctx.destination);
      src.start(t0, Math.random() * 0.25, 0.23);
    } catch (e) { }
  }

  function playWaterLandSound(type, impactVy, speedH, isSkip) {
    try {
      var ctx = ensureAudio();
      if (!ctx || !_noiseBuf) return;
      var t0 = ctx.currentTime;
      var sp = TOY_SPECS[type] || TOY_SPECS.duck;
      var vTotal = Math.hypot(impactVy || 2, (speedH || 0) * 0.45);
      var massFactor = clamp(Math.log10(1 + sp.mass * 2.5), 0.25, 1.45);

      if (isSkip) {
        // Crisp short skip-slap + water droplet plip
        var sSrc = ctx.createBufferSource();
        sSrc.buffer = _noiseBuf;
        var bpS = ctx.createBiquadFilter();
        bpS.type = 'bandpass';
        bpS.frequency.setValueAtTime(1150, t0);
        bpS.frequency.exponentialRampToValueAtTime(2200, t0 + 0.04);
        bpS.frequency.exponentialRampToValueAtTime(780, t0 + 0.09);
        bpS.Q.value = 1.4;
        var gS = ctx.createGain();
        gS.gain.setValueAtTime(0.001, t0);
        gS.gain.linearRampToValueAtTime(clamp(0.08 + speedH * 0.006, 0.07, 0.16), t0 + 0.012);
        gS.gain.exponentialRampToValueAtTime(0.001, t0 + 0.10);
        sSrc.connect(bpS); bpS.connect(gS); gS.connect(ctx.destination);
        sSrc.start(t0, Math.random() * 0.4, 0.11);

        var pOsc = ctx.createOscillator();
        pOsc.type = 'sine';
        pOsc.frequency.setValueAtTime(460 + Math.random() * 140, t0);
        pOsc.frequency.exponentialRampToValueAtTime(980, t0 + 0.065);
        var pg = ctx.createGain();
        pg.gain.setValueAtTime(0.001, t0);
        pg.gain.linearRampToValueAtTime(0.045, t0 + 0.012);
        pg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.07);
        pOsc.connect(pg); pg.connect(ctx.destination);
        pOsc.start(t0); pOsc.stop(t0 + 0.075);
        return;
      }

      // Full water plunge: splash burst + sub-bass thump for heavy objects + bubble chimes
      var dur = clamp(0.24 + massFactor * 0.22, 0.24, 0.56);
      var vol = clamp(0.08 + vTotal * 0.015 * massFactor, 0.08, 0.24);
      var nSrc = ctx.createBufferSource();
      nSrc.buffer = _noiseBuf;
      var bpW = ctx.createBiquadFilter();
      bpW.type = 'bandpass';
      var fStart = sp.mass > 2.5 ? 480 : 880;
      bpW.frequency.setValueAtTime(fStart, t0);
      bpW.frequency.exponentialRampToValueAtTime(fStart * 1.6, t0 + 0.06);
      bpW.frequency.exponentialRampToValueAtTime(sp.mass > 2.5 ? 190 : 420, t0 + dur);
      bpW.Q.value = 0.9;
      var gW = ctx.createGain();
      gW.gain.setValueAtTime(0.001, t0);
      gW.gain.linearRampToValueAtTime(vol, t0 + 0.025);
      gW.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      nSrc.connect(bpW); bpW.connect(gW); gW.connect(ctx.destination);
      nSrc.start(t0, Math.random() * 0.25, dur + 0.02);

      // Deep ka-ploosh body impact for heavy objects
      if (sp.mass >= 2.0) {
        var sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(115, t0);
        sub.frequency.exponentialRampToValueAtTime(42, t0 + 0.22);
        var sg = ctx.createGain();
        sg.gain.setValueAtTime(0.001, t0);
        sg.gain.linearRampToValueAtTime(clamp(0.11 * massFactor, 0.08, 0.22), t0 + 0.015);
        sg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
        sub.connect(sg); sg.connect(ctx.destination);
        sub.start(t0); sub.stop(t0 + 0.25);
      }

      // Trailing bubble pop
      var bub = ctx.createOscillator();
      bub.type = 'sine';
      var bf = (sp.mass > 2.5 ? 240 : 380) + Math.random() * 140;
      bub.frequency.setValueAtTime(bf, t0 + 0.04);
      bub.frequency.exponentialRampToValueAtTime(bf * 2.2, t0 + 0.14);
      var bg = ctx.createGain();
      bg.gain.setValueAtTime(0.001, t0 + 0.04);
      bg.gain.linearRampToValueAtTime(vol * 0.35, t0 + 0.06);
      bg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.15);
      bub.connect(bg); bg.connect(ctx.destination);
      bub.start(t0 + 0.04); bub.stop(t0 + 0.16);
    } catch (e) { }
  }

  function playBounceSound(type, speed) {
    try {
      var ctx = ensureAudio();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      var f0 = 160;
      if (type === 'beachball') { osc.type = 'sine'; f0 = 190; }
      else if (type === 'duck' || type === 'flamingo') { osc.type = 'sine'; f0 = 240; }
      else if (type === 'stone') { osc.type = 'triangle'; f0 = 620; }
      else if (type === 'brick') { osc.type = 'triangle'; f0 = 140; }
      else { osc.type = 'sine'; f0 = 105; }
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(45, f0 * 0.45), t0 + 0.085);
      var vol = clamp(0.03 + speed * 0.009, 0.03, 0.13);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + 0.095);
    } catch (e) { }
  }

  function playBlockBreakSound() {
    try {
      var ctx = ensureAudio();
      if (!ctx || !_noiseBuf) return;
      var t0 = ctx.currentTime;
      var thud = ctx.createOscillator();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(125, t0);
      thud.frequency.exponentialRampToValueAtTime(38, t0 + 0.20);
      var tg = ctx.createGain();
      tg.gain.setValueAtTime(0.001, t0);
      tg.gain.linearRampToValueAtTime(0.20, t0 + 0.012);
      tg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.21);
      thud.connect(tg); tg.connect(ctx.destination);
      thud.start(t0); thud.stop(t0 + 0.22);

      var crunch = ctx.createBufferSource();
      crunch.buffer = _noiseBuf;
      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450, t0);
      bp.frequency.exponentialRampToValueAtTime(260, t0 + 0.22);
      bp.Q.value = 0.85;
      var cg = ctx.createGain();
      cg.gain.setValueAtTime(0.001, t0);
      cg.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
      cg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.23);
      crunch.connect(bp); bp.connect(cg); cg.connect(ctx.destination);
      crunch.start(t0, Math.random() * 0.2, 0.24);
    } catch (e) { }
  }

  function createBrowserController() {
    var engine = new ToysEngine(DEFAULT_BED_Y);
    var activeType = 'duck';
    var angleDeg = 22;
    var powerSpeed = 9.5;
    var threeRef = null;
    var toyGroup = null;
    var ringGroup = null;
    var foamGroup = null;
    var shadowGroup = null;
    var ringPool = [];
    var ringMaskTex = null;
    var ringMaskBuf = null;
    var ringMaskW = 0;
    var ringMaskH = 0;
    var ringMaskVer = -1;
    var ringMaskUniforms = null;
    var foamById = Object.create(null);
    var shadowById = Object.create(null);
    var foamSharedGeo = null;
    var shadowSharedGeo = null;
    var shadowTex = null;
    var foamTex = null;
    var ringTex = null;
    var aimGroup = null;
    var aimDots = [];
    var aimRing = null;
    var hoverRing = null;
    var hoveredToyId = null;
    var hoveredToyMode = null;
    var mats = null;
    var meshById = Object.create(null);
    var lastFrameMs = 0;
    var dragAim = null;
    var lastAimWorld = null;
    var onCountChangeCb = null;
    var rayPicker = null;
    var heldObj = null;
    var heldStartPos = { x: 0, y: 0, z: 0 };
    var heldPullT = 0;

    function getHostCtx() {
      return (root.AIPoolWaterTest && root.AIPoolWaterTest.getContext) ? root.AIPoolWaterTest.getContext() : threeRef;
    }

    function spawnWaterRing(wx, wy, wz, startR, endR, dur, baseAlpha, delay) {
      if (!ringGroup || ringPool.length === 0) return;
      var slot = null;
      var oldestT = -1;
      var oldestSlot = ringPool[0];
      for (var i = 0; i < ringPool.length; i++) {
        var r = ringPool[i];
        if (!r.active) { slot = r; break; }
        var frac = r.age / Math.max(0.1, r.dur);
        if (frac > oldestT) { oldestT = frac; oldestSlot = r; }
      }
      if (!slot) slot = oldestSlot;
      slot.active = true;
      slot.wx = wx;
      slot.wy = wy;
      slot.wz = wz;
      slot.startR = startR;
      slot.endR = endR;
      slot.dur = dur;
      slot.age = -(delay || 0);
      slot.baseAlpha = baseAlpha;
      slot.wallBits = 0;
      slot.mesh.visible = (slot.age >= 0);
      slot.mesh.position.set(wx, wy + 0.011, wz);
      slot.mesh.scale.set(startR, startR, 1);
      if (slot.mat.uniforms && slot.mat.uniforms.uOpacity) slot.mat.uniforms.uOpacity.value = 0;
      else slot.mat.opacity = 0;
    }

    function spawnWaterRingsForImpact(obj, impactVy, speedH, isSkip, wx, wy, wz) {
      var sp = obj.spec;
      var rad = sp.radius;
      var str = clamp((Math.abs(impactVy) * 0.28 + speedH * 0.14) * clamp(Math.sqrt(sp.mass), 0.55, 2.2), 0.35, 1.85);
      if (isSkip) {
        // Skipping across water ("kasta macka"): emit a crisp triplet of outward-rippling concentric rings
        spawnWaterRing(wx, wy, wz, Math.max(0.12, rad * 0.85), rad * 1.4 + 0.78 * str, 1.25, 0.82, 0.00);
        spawnWaterRing(wx, wy, wz, Math.max(0.10, rad * 0.65), rad * 1.2 + 0.56 * str, 1.05, 0.66, 0.07);
        spawnWaterRing(wx, wy, wz, Math.max(0.08, rad * 0.50), rad * 1.0 + 0.38 * str, 0.88, 0.52, 0.15);
      } else {
        // Entry / plunge splash: wide concentric wave rings
        spawnWaterRing(wx, wy, wz, Math.max(0.14, rad * 0.9), rad * 2.2 + 1.05 * str, 1.55, 0.84, 0.00);
        spawnWaterRing(wx, wy, wz, Math.max(0.10, rad * 0.65), rad * 1.6 + 0.70 * str, 1.22, 0.58, 0.11);
      }
    }

    function updateRingWaterMask(core, offX, offZ) {
      if (!core || !core.W || !core.H || !core.d || !core.solid || !root.THREE) {
        if (ringMaskUniforms) ringMaskUniforms.uHasMask.value = 0.0;
        return;
      }
      var W = core.W, H = core.H, n = W * H;
      var ver = (core.version || 0) + (core.flow ? 1 : 0);
      if (!ringMaskTex || ringMaskW !== W || ringMaskH !== H) {
        ringMaskW = W;
        ringMaskH = H;
        ringMaskBuf = new Uint8Array(n * 4);
        if (ringMaskTex) ringMaskTex.dispose();
        ringMaskTex = new root.THREE.DataTexture(ringMaskBuf, W, H, root.THREE.RGBAFormat);
        ringMaskTex.magFilter = root.THREE.LinearFilter;
        ringMaskTex.minFilter = root.THREE.LinearFilter;
        ringMaskTex.wrapS = root.THREE.ClampToEdgeWrapping;
        ringMaskTex.wrapT = root.THREE.ClampToEdgeWrapping;
        ringMaskVer = -1;
      }
      if (ringMaskVer !== ver) {
        ringMaskVer = ver;
        var dArr = core.d, sArr = core.solid;
        for (var mi = 0; mi < n; mi++) {
          var v = (!sArr[mi] && dArr[mi] > 0.01) ? 255 : 0;
          var p4 = mi * 4;
          ringMaskBuf[p4] = v;
          ringMaskBuf[p4 + 1] = v;
          ringMaskBuf[p4 + 2] = v;
          ringMaskBuf[p4 + 3] = 255;
        }
        ringMaskTex.needsUpdate = true;
      }
      if (ringMaskUniforms) {
        var dx = core.dx || 0.125;
        ringMaskUniforms.uWaterMask.value = ringMaskTex;
        ringMaskUniforms.uPoolRect.value.set(
          (core.ox || 0) + offX,
          (core.oz || 0) + offZ,
          W * dx,
          H * dx
        );
        ringMaskUniforms.uHasMask.value = 1.0;
      }
    }

    var RING_WALL_DIRS = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]
    ];

    function stepRings(dt, fluid) {
      var anyActive = false;
      var core = (fluid && fluid.core) ? fluid.core : fluid;
      var view = (fluid && fluid.view) ? fluid.view : null;
      var offX = (fluid && typeof fluid.offX === 'number') ? fluid.offX : 0;
      var offZ = (fluid && typeof fluid.offZ === 'number') ? fluid.offZ : 0;
      var bedY = engine.bedY;
      updateRingWaterMask(core, offX, offZ);
      for (var i = 0; i < ringPool.length; i++) {
        var r = ringPool[i];
        if (!r.active) continue;
        r.age += dt;
        if (r.age < 0) {
          anyActive = true;
          r.mesh.visible = false;
          continue;
        }
        var t = r.age / Math.max(0.1, r.dur);
        if (t >= 1) {
          r.active = false;
          r.mesh.visible = false;
          continue;
        }
        anyActive = true;
        var easeOut = 1 - Math.pow(1 - t, 2.15);
        var curR = r.startR + (r.endR - r.startR) * easeOut;
        var ySurf = r.wy;
        if (core && core.n && core.depthAt) {
          var mxC = r.wx - offX, mzC = r.wz - offZ;
          var dCur = core.depthAt(mxC, mzC);
          if (dCur <= 0.008) {
            r.active = false;
            r.mesh.visible = false;
            continue;
          }
          ySurf = bedY + dCur;
          // Emit wall splash & reflected wave when expanding ring hits a solid pool wall
          if (curR > 0.14 && core.solid && core.indexAt) {
            var dxC = core.dx || 0.125;
            for (var di = 0; di < RING_WALL_DIRS.length; di++) {
              if (r.wallBits & (1 << di)) continue;
              var wd = RING_WALL_DIRS[di];
              var px = mxC + wd[0] * curR;
              var pz = mzC + wd[1] * curR;
              var pIdx = core.indexAt(px, pz);
              if (pIdx >= 0 && core.solid[pIdx]) {
                r.wallBits |= (1 << di);
                var wxIn = px - wd[0] * dxC * 1.1;
                var wzIn = pz - wd[1] * dxC * 1.1;
                var inIdx = core.indexAt(wxIn, wzIn);
                if (inIdx >= 0 && !core.solid[inIdx] && core.d[inIdx] > 0.02) {
                  var strW = clamp(r.baseAlpha * (1 - t), 0.15, 0.9);
                  if (core.impulse) core.impulse(wxIn, wzIn, -0.014 * strW, 0.24);
                  if (core.push) core.push(wxIn, wzIn, -wd[0], -wd[1], 0.55 * strW, 0.28);
                  if (view && view.spawnDrop) {
                    for (var spk = 0; spk < 3; spk++) {
                      var sAng = Math.atan2(-wd[1], -wd[0]) + (Math.random() - 0.5) * 0.9;
                      var sSpd = 0.45 + Math.random() * 0.75 * strW;
                      view.spawnDrop(
                        wxIn, ySurf + 0.02, wzIn,
                        Math.cos(sAng) * sSpd, 0.85 + Math.random() * 0.95 * strW, Math.sin(sAng) * sSpd,
                        0.016 + Math.random() * 0.014, 0
                      );
                    }
                  }
                }
              }
            }
          }
        }
        r.mesh.visible = true;
        r.mesh.position.set(r.wx, ySurf + 0.011, r.wz);
        r.mesh.scale.set(curR, curR, 1);
        var opVal = r.baseAlpha * Math.pow(1 - t, 1.65);
        if (r.mat.uniforms && r.mat.uniforms.uOpacity) r.mat.uniforms.uOpacity.value = opVal;
        else r.mat.opacity = opVal;
      }
      return anyActive;
    }

    engine.onWaterImpact = function (obj, impactVy, speedH, isSkip, wx, wy, wz) {
      playWaterLandSound(obj.type, impactVy, speedH, isSkip);
      if (typeof wx === 'number' && typeof wz === 'number') {
        spawnWaterRingsForImpact(obj, impactVy, speedH, isSkip, wx, wy || obj.waterY, wz);
      }
    };
    engine.onSurfaceRipple = function (obj, wx, wy, wz, strength) {
      var rad = obj.spec.radius;
      spawnWaterRing(wx, wy, wz, rad * 0.95, rad * 1.8 + 0.42 * strength, 1.15, 0.36 * strength, 0.0);
    };
    engine.onSurfaceBounce = function (obj, speed) {
      playBounceSound(obj.type, speed);
    };
    engine.onWallImpact = function (obj, wx, wy, wz, momentum) {
      var ctx = getHostCtx();
      if (ctx && ctx.breakBlockAt) {
        var didBreak = ctx.breakBlockAt(wx, wy, wz, momentum);
        if (didBreak) {
          playBlockBreakSound();
          return true;
        }
      }
      return false;
    };

    function ensureSceneObjects(ctx) {
      if (!ctx || !ctx.scene || !root.THREE) return false;
      var THREE = root.THREE;
      threeRef = ctx;
      if (!mats) {
        mats = {
          iron: new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.42, metalness: 0.85 }),
          ironDark: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.65, metalness: 0.7 }),
          brass: new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.32, metalness: 0.8 }),
          flamingoPink: new THREE.MeshStandardMaterial({ color: 0xf43f8e, roughness: 0.24, metalness: 0.05 }),
          flamingoWing: new THREE.MeshStandardMaterial({ color: 0xfb71a8, roughness: 0.26, metalness: 0.05 }),
          beakLight: new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.35 }),
          duckYellow: new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.22, metalness: 0.04 }),
          duckOrange: new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.30 }),
          blackGloss: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12 }),
          whiteGloss: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1 }),
          slate: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.78, metalness: 0.08 }),
          quartz: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.65 }),
          beachball: new THREE.MeshStandardMaterial({ map: createBeachballTexture(THREE), roughness: 0.18, metalness: 0.04 }),
          brickRed: new THREE.MeshStandardMaterial({ color: 0xb4432a, roughness: 0.88, metalness: 0.02 }),
          brickCore: new THREE.MeshStandardMaterial({ color: 0x5c1d10, roughness: 0.95 }),
          octoBody: new THREE.MeshStandardMaterial({ color: 0x9333ea, roughness: 0.18, metalness: 0.02 }),
          octoDead: new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.82, metalness: 0.0 }),
          fishGold: new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.22, metalness: 0.08 }),
          fishFin: new THREE.MeshStandardMaterial({ color: 0xfb923c, roughness: 0.28, metalness: 0.04, transparent: true, opacity: 0.92 }),
          fishDead: new THREE.MeshStandardMaterial({ color: 0xb6bec8, roughness: 0.78, metalness: 0.0 })
        };
      }
      if (!toyGroup) {
        toyGroup = new THREE.Group();
        toyGroup.name = 'AIPoolWaterToys';
        ctx.scene.add(toyGroup);
      }
      if (!ringGroup) {
        ringGroup = new THREE.Group();
        ringGroup.name = 'AIPoolWaterRings';
        ringTex = createWaterRingTexture(THREE);
        var sharedRingGeo = new THREE.PlaneGeometry(2, 2);
        ringMaskUniforms = {
          uRingTex: { value: ringTex },
          uWaterMask: { value: null },
          uPoolRect: { value: new THREE.Vector4(0, 0, 1, 1) },
          uHasMask: { value: 0.0 }
        };
        var ringVS = [
          'varying vec2 vUv;',
          'varying vec2 vWorldXZ;',
          'void main() {',
          '  vUv = uv;',
          '  vec4 wp = modelMatrix * vec4(position, 1.0);',
          '  vWorldXZ = wp.xz;',
          '  gl_Position = projectionMatrix * viewMatrix * wp;',
          '}'
        ].join('\n');
        var ringFS = [
          'uniform sampler2D uRingTex;',
          'uniform sampler2D uWaterMask;',
          'uniform vec4 uPoolRect;',
          'uniform float uHasMask;',
          'uniform float uOpacity;',
          'uniform vec3 uColor;',
          'varying vec2 vUv;',
          'varying vec2 vWorldXZ;',
          'void main() {',
          '  vec4 tex = texture2D(uRingTex, vUv);',
          '  float a = tex.a * uOpacity;',
          '  if (a < 0.005) discard;',
          '  if (uHasMask > 0.5) {',
          '    vec2 pUv = (vWorldXZ - uPoolRect.xy) / uPoolRect.zw;',
          '    if (pUv.x < 0.0 || pUv.x > 1.0 || pUv.y < 0.0 || pUv.y > 1.0) discard;',
          '    float m = texture2D(uWaterMask, pUv).r;',
          '    a *= smoothstep(0.32, 0.78, m);',
          '    if (a < 0.005) discard;',
          '  }',
          '  gl_FragColor = vec4(uColor * tex.rgb, a);',
          '}'
        ].join('\n');
        for (var ri = 0; ri < 48; ri++) {
          var rMat = new THREE.ShaderMaterial({
            vertexShader: ringVS,
            fragmentShader: ringFS,
            uniforms: {
              uRingTex: ringMaskUniforms.uRingTex,
              uWaterMask: ringMaskUniforms.uWaterMask,
              uPoolRect: ringMaskUniforms.uPoolRect,
              uHasMask: ringMaskUniforms.uHasMask,
              uOpacity: { value: 0.0 },
              uColor: { value: new THREE.Color(0xe0f2fe) }
            },
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2
          });
          var rMesh = new THREE.Mesh(sharedRingGeo, rMat);
          rMesh.rotation.x = -Math.PI / 2;
          rMesh.visible = false;
          rMesh.renderOrder = 22;
          ringGroup.add(rMesh);
          ringPool.push({
            mesh: rMesh,
            mat: rMat,
            active: false,
            wx: 0,
            wy: DEFAULT_BED_Y,
            wz: 0,
            startR: 0.1,
            endR: 1.0,
            dur: 1.2,
            age: 0,
            baseAlpha: 0.75,
            wallBits: 0
          });
        }
        ctx.scene.add(ringGroup);
      }
      if (!foamGroup) {
        foamGroup = new THREE.Group();
        foamGroup.name = 'AIPoolWaterFoam';
        foamSharedGeo = new THREE.PlaneGeometry(2, 2);
        foamTex = createFoamHaloTexture(THREE);
        ctx.scene.add(foamGroup);
      }
      if (!shadowGroup) {
        shadowGroup = new THREE.Group();
        shadowGroup.name = 'AIPoolWaterShadows';
        shadowSharedGeo = new THREE.PlaneGeometry(2, 2);
        shadowTex = createSoftShadowTexture(THREE);
        ctx.scene.add(shadowGroup);
      }
      if (!aimGroup) {
        aimGroup = new THREE.Group();
        aimGroup.name = 'AIPoolWaterToysAim';
        aimGroup.visible = false;
        var dotGeo = new THREE.SphereGeometry(0.036, 10, 8);
        var dotMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.96, depthWrite: false });
        for (var i = 0; i < 24; i++) {
          var dm = new THREE.Mesh(dotGeo, dotMat);
          dm.renderOrder = 22;
          aimGroup.add(dm);
          aimDots.push(dm);
        }
        aimRing = new THREE.Mesh(
          new THREE.RingGeometry(0.14, 0.23, 28),
          new THREE.MeshBasicMaterial({ color: 0x00e5ff, side: THREE.DoubleSide, transparent: true, opacity: 0.96, depthWrite: false, depthTest: false })
        );
        aimRing.rotation.x = -Math.PI / 2;
        aimRing.renderOrder = 22;
        aimGroup.add(aimRing);
        ctx.scene.add(aimGroup);
      }
      if (!hoverRing) {
        hoverRing = new THREE.Mesh(
          new THREE.RingGeometry(0.24, 0.30, 32),
          new THREE.MeshBasicMaterial({ color: 0x0f62fe, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false })
        );
        hoverRing.rotation.x = -Math.PI / 2;
        hoverRing.visible = false;
        hoverRing.renderOrder = 25;
        ctx.scene.add(hoverRing);
      }
      return true;
    }

    function computeOriginForTarget(target, ctx, speedOverride) {
      var cam = ctx.camera;
      var THREE = root.THREE;
      var ndcY = heldObj ? -0.86 : -1.12;
      var wallTopY = DEFAULT_BED_Y + (ctx.getDepthM ? (Number(ctx.getDepthM()) || 1.5) : 1.5);
      if (cam && THREE) {
        var camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
        var nearPt = new THREE.Vector3(0, ndcY, -1).unproject(cam);
        var farPt = new THREE.Vector3(0, ndcY, 1).unproject(cam);
        var rayDir = farPt.sub(nearPt).normalize();

        if (cam.isOrthographicCamera || cam.fov < 10) {
          // Top-down ('topp') view: intersect bottom-center ray with horizontal launch plane
          if (Math.abs(camFwd.y) > 0.65 && Math.abs(rayDir.y) > 1e-4) {
            var topY = Math.max(wallTopY + 0.55, target.y + 0.65, 2.0);
            var tTop = (topY - nearPt.y) / rayDir.y;
            return {
              x: nearPt.x + rayDir.x * tTop,
              y: topY,
              z: nearPt.z + rayDir.z * tTop
            };
          }
          // Side ('sida') view: intersect bottom-center ray with vertical plane 2.6m in front of target toward camera
          var planePt = new THREE.Vector3(
            target.x - camFwd.x * 2.6,
            target.y,
            target.z - camFwd.z * 2.6
          );
          var denom = rayDir.dot(camFwd);
          if (Math.abs(denom) > 1e-4) {
            var tSide = planePt.clone().sub(nearPt).dot(camFwd) / denom;
            var sPt = nearPt.clone().addScaledVector(rayDir, tSide);
            return {
              x: sPt.x,
              y: clamp(sPt.y, Math.max(0.35, target.y - 0.15), wallTopY + 0.45),
              z: sPt.z
            };
          }
        }

        // Perspective view: start off-screen bottom-center along camera ray
        var tgtDist = cam.position.distanceTo(new THREE.Vector3(target.x, target.y, target.z));
        var dCam = clamp(tgtDist * 0.36, 1.8, 5.5);
        var ox = cam.position.x + rayDir.x * dCam;
        var oy = cam.position.y + rayDir.y * dCam;
        var oz = cam.position.z + rayDir.z * dCam;
        var minY = Math.max(target.y + 0.35, 0.55);
        if (oy < minY) oy = minY;
        return { x: ox, y: oy, z: oz };
      }
      var dir = getCameraBackXZ(cam);
      var spd = speedOverride || powerSpeed;
      var dist = clamp(spd * 0.54, 2.2, 8.6);
      return {
        x: target.x + dir.x * dist,
        y: Math.max(wallTopY + 0.55, target.y + 0.75, 2.05),
        z: target.z + dir.z * dist
      };
    }

    function raycastAimPoint(e, ctx) {
      if (!ctx || !ctx.renderer || !ctx.camera || !root.THREE) return null;
      var THREE = root.THREE;
      var rect = ctx.renderer.domElement.getBoundingClientRect();
      var nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      var ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      var ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(nx, ny), ctx.camera);

      var bestT = Infinity;
      var bestPt = null;

      // 1. Check pool walls, coping blocks and stairs
      var meshes = [];
      if (ctx.three && ctx.three.blockMeshes) meshes = meshes.concat(ctx.three.blockMeshes);
      if (ctx.three && ctx.three.stairMeshes) meshes = meshes.concat(ctx.three.stairMeshes);
      if (meshes.length > 0) {
        var hits = ray.intersectObjects(meshes, false);
        if (hits.length > 0 && hits[0].distance > 0.05 && hits[0].distance < bestT) {
          bestT = hits[0].distance;
          var nVec = null;
          if (hits[0].face && hits[0].face.normal && hits[0].object && hits[0].object.matrixWorld) {
            nVec = hits[0].face.normal.clone().transformDirection(hits[0].object.matrixWorld);
          }
          bestPt = {
            x: hits[0].point.x,
            y: hits[0].point.y,
            z: hits[0].point.z,
            nx: nVec ? nVec.x : 0,
            ny: nVec ? nVec.y : 1,
            nz: nVec ? nVec.z : 0,
            surface: 'wall'
          };
        }
      }

      // 2. Check water surface (interior pool or exterior spills)
      var fluid = ctx.three && ctx.three.fluid;
      if (fluid && fluid.active && fluid.visible && fluid.raycastWorld) {
        var wHit = { x: 0, y: 0, z: 0 };
        var tF = fluid.raycastWorld(ray.ray.origin, ray.ray.direction, wHit);
        if (tF > 0 && tF < bestT) {
          bestT = tF;
          bestPt = { x: wHit.x, y: wHit.y, z: wHit.z, nx: 0, ny: 1, nz: 0, surface: 'water' };
        }
      }

      // 3. Exterior ground plane y = 0.0 (or water surface / pool slab y = 0.032)
      var plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      var pt = new THREE.Vector3();
      if (ray.ray.intersectPlane(plane, pt)) {
        var tG = ray.ray.origin.distanceTo(pt);
        if (tG > 0.05 && tG < bestT) {
          var cellIdx = (fluid && fluid.core && fluid.core.indexAt)
            ? fluid.core.indexAt(pt.x - (fluid.offX || 0), pt.z - (fluid.offZ || 0))
            : -1;
          var isInside = cellIdx >= 0 && fluid.core.poolMask && fluid.core.poolMask[cellIdx] === 1;
          var hasWaterHere = fluid && fluid.active && fluid.visible && cellIdx >= 0 &&
            (!fluid.core.solid || fluid.core.solid[cellIdx] === 0) &&
            fluid.core.d && fluid.core.d[cellIdx] > 0.015;
          bestT = tG;
          if (hasWaterHere) {
            var wSurfY = (typeof fluid.bedY === 'number' ? fluid.bedY : DEFAULT_BED_Y) +
              (fluid.core.bed ? fluid.core.bed[cellIdx] : 0) + fluid.core.d[cellIdx];
            bestPt = { x: pt.x, y: wSurfY, z: pt.z, nx: 0, ny: 1, nz: 0, surface: 'water' };
          } else {
            bestPt = { x: pt.x, y: isInside ? DEFAULT_BED_Y : 0.0, z: pt.z, nx: 0, ny: 1, nz: 0, surface: isInside ? 'slab' : 'ground' };
          }
        }
      }

      // 4. Vertical view-target plane fallback (e.g., aiming above horizon in Side view or low flat Perspective angle)
      if (!bestPt && ctx.controls && ctx.controls.target) {
        var dir = getCameraBackXZ(ctx.camera);
        var aimPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
          new THREE.Vector3(dir.x, 0, dir.z),
          ctx.controls.target
        );
        var vPt = new THREE.Vector3();
        if (ray.ray.intersectPlane(aimPlane, vPt)) {
          var tV = ray.ray.origin.distanceTo(vPt);
          if (tV > 0.05) {
            bestPt = {
              x: vPt.x,
              y: Math.max(0.0, vPt.y),
              z: vPt.z,
              nx: dir.x,
              ny: 0,
              nz: dir.z,
              surface: 'air'
            };
          }
        }
      }
      return bestPt;
    }

    function updateAimArc(target, speedVal, angleOverride) {
      var ctx = threeRef || (root.AIPoolWaterTest && root.AIPoolWaterTest.getContext ? root.AIPoolWaterTest.getContext() : null);
      if (!ctx || !ensureSceneObjects(ctx) || !target) {
        if (aimGroup) aimGroup.visible = false;
        return;
      }
      var useAng = typeof angleOverride === 'number' ? angleOverride : angleDeg;
      var origin = computeOriginForTarget(target, ctx, speedVal);
      var vel = solveLaunchVelocity(origin, target, useAng, speedVal);
      var spec = engine.getSpec(activeType);
      // Highlight ring green when aiming at water in skip range, glowing cyan-blue on water plunge or amber on solid surface
      var maxSkipDeg = clamp(14.0 * spec.skipCoeff, 8.0, 44.0);
      var vh = Math.hypot(vel.vx, vel.vz);
      var minSkipV = (spec.density > 1.0) ? (3.2 / Math.max(0.5, Math.sqrt(spec.skipCoeff))) : (1.95 / Math.max(0.5, Math.sqrt(spec.skipCoeff)));
      var willSkip = target.surface === 'water' && useAng < maxSkipDeg && vh > minSkipV;
      var colHex = willSkip ? 0x34d399 : (target.surface === 'water' ? 0x00e5ff : 0xfbbf24);

      var tFlight = vel.tFlight || 1.0;

      for (var i = 0; i < aimDots.length; i++) {
        var frac = i / (aimDots.length - 1);
        var tt = tFlight * frac;
        aimDots[i].position.set(
          origin.x + vel.vx * tt,
          origin.y + vel.vy * tt - 0.5 * GRAVITY * tt * tt,
          origin.z + vel.vz * tt
        );
        var s = 1.0 - frac * 0.25;
        aimDots[i].scale.setScalar(s);
        aimDots[i].material.color.setHex(colHex);
      }
      var tnx = typeof target.nx === 'number' ? target.nx : 0;
      var tny = typeof target.ny === 'number' ? target.ny : 1;
      var tnz = typeof target.nz === 'number' ? target.nz : 0;
      var nMag = Math.hypot(tnx, tny, tnz);
      if (nMag > 0.1 && root.THREE) {
        aimRing.position.set(target.x + (tnx / nMag) * 0.02, target.y + (tny / nMag) * 0.02, target.z + (tnz / nMag) * 0.02);
        aimRing.quaternion.setFromUnitVectors(new root.THREE.Vector3(0, 0, 1), new root.THREE.Vector3(tnx / nMag, tny / nMag, tnz / nMag));
      } else {
        aimRing.position.set(target.x, target.y + 0.025, target.z);
        aimRing.rotation.set(-Math.PI / 2, 0, 0);
      }
      aimRing.material.color.setHex(colHex);
      aimGroup.visible = true;
      if (ctx.requestRender) ctx.requestRender();
    }

    function launchAtTarget(target, speedOverride, angleOverride) {
      var ctx = threeRef || (root.AIPoolWaterTest && root.AIPoolWaterTest.getContext ? root.AIPoolWaterTest.getContext() : null);
      if (!ctx || !ensureSceneObjects(ctx)) return null;
      var useAng = typeof angleOverride === 'number' ? angleOverride : angleDeg;
      var origin = computeOriginForTarget(target, ctx, speedOverride);
      var vel = solveLaunchVelocity(origin, target, useAng, speedOverride || powerSpeed);
      var sp = engine.getSpec(activeType);

      var sx = 0, sy = 0, sz = 0;
      if (activeType === 'stone') {
        sy = 26.0; // stabilize flat spinning disk!
      } else if (activeType === 'brick') {
        sx = 4.2; sy = 2.6; sz = -3.1;
      } else if (activeType === 'cannonball') {
        sx = 1.5; sz = 1.8;
      } else if (activeType === 'beachball') {
        sx = 3.2; sz = 2.4;
      } else {
        sy = (Math.random() - 0.5) * 1.8;
      }
      var obj = engine.spawn(activeType, origin.x, origin.y, origin.z, vel.vx, vel.vy, vel.vz, sx, sy, sz);
      playSpawnSound(activeType);
      playThrowSound(sp.mass, vel.speed);
      syncMeshes();
      if (ctx.three && ctx.three.fluid && ctx.three.fluid.core) {
        ctx.three.fluid.core.wake();
      }
      if (ctx.requestRender) ctx.requestRender();
      if (onCountChangeCb) onCountChangeCb(engine.objects.length);
      return obj;
    }

    function syncMeshes() {
      var THREE = root.THREE;
      if (!THREE || !toyGroup) return;
      var alive = Object.create(null);
      for (var i = 0; i < engine.objects.length; i++) {
        var o = engine.objects[i];
        alive[o.id] = true;
        var mesh = meshById[o.id];
        if (!mesh) {
          mesh = buildToyMesh(THREE, o.type, mats);
          mesh.userData.toyId = o.id;
          mesh.traverse(function (ch) {
            ch.userData.toyId = o.id;
          });
          meshById[o.id] = mesh;
          toyGroup.add(mesh);
        }
        var slumpDrop = (o.spec.living && !o.alive) ? o.spec.halfH * 0.22 : 0;
        mesh.position.set(o.x, o.y - slumpDrop, o.z);
        mesh.rotation.set(o.rx, o.ry, o.rz);
        if (o.grabbed) {
          var heldScale = clamp(0.18 / Math.max(0.12, o.spec.radius), 0.34, 0.52);
          mesh.scale.setScalar(heldScale);
        } else if (o.spec.living) {
          if (!o.alive) {
            mesh.scale.set(1.08, 0.72, 1.08);
            if (mesh.userData.mantle) mesh.userData.mantle.scale.set(0.96, 1.12, 1.04);
          } else if (o.type === 'octopus') {
            if (o.inWater) {
              var octCyc = (o.age * 0.85 + o.id * 0.37) % 1.0;
              var radS = 1.0, lenS = 1.0;
              if (octCyc < 0.52) {
                var uIn = octCyc / 0.52;
                var easeIn = Math.sin(uIn * Math.PI * 0.5);
                radS = 1.0 + 0.15 * easeIn;
                lenS = 1.0 - 0.12 * easeIn;
              } else if (octCyc < 0.78) {
                var uJet = (octCyc - 0.52) / 0.26;
                var easeJet = Math.sin(uJet * Math.PI * 0.7);
                radS = 1.15 - 0.36 * easeJet;
                lenS = 0.88 + 0.40 * easeJet;
              } else {
                var uGl = (octCyc - 0.78) / 0.22;
                var wob = Math.sin(uGl * Math.PI * 2.5) * (1 - uGl) * 0.10;
                radS = 0.90 + 0.10 * uGl + wob;
                lenS = 1.12 - 0.12 * uGl - wob;
              }
              mesh.scale.set(radS, lenS, radS);
              if (mesh.userData.mantle) {
                var jWob = Math.sin(o.age * 9.5 + o.id) * 0.055;
                mesh.userData.mantle.scale.set(0.96 * (1 + jWob), 1.12 * (1 - jWob), 1.04 * (1 + jWob));
              }
            } else {
              var jLand = Math.sin(o.age * 16.0 + o.id) * 0.12;
              mesh.scale.set(1 + jLand, 1 - jLand * 0.85, 1 + jLand);
              if (mesh.userData.mantle) mesh.userData.mantle.scale.set(0.96, 1.12, 1.04);
            }
          } else {
            mesh.scale.set(1, 1, 1);
          }
        } else {
          mesh.scale.set(1, 1, 1);
        }
        // Living aquatic animations (tentacles, tail wag & lifeless slump without color fade)
        if (o.type === 'octopus' && mesh.userData.tentacles) {
          var tList = mesh.userData.tentacles;
          var octCycT = (o.age * 0.85 + o.id * 0.37) % 1.0;
          var baseTentZ = -0.32, wRate = 16.0, wAmp = 0.52;
          if (o.alive && o.inWater) {
            wRate = 7.4;
            if (octCycT < 0.52) {
              baseTentZ = -0.25 - 0.25 * (octCycT / 0.52);
              wAmp = 0.42;
            } else if (octCycT < 0.78) {
              var uJT = (octCycT - 0.52) / 0.26;
              baseTentZ = -0.50 - 0.68 * Math.sin(uJT * Math.PI * 0.7);
              wAmp = 0.18;
            } else {
              var uGT = (octCycT - 0.78) / 0.22;
              baseTentZ = -1.05 + 0.55 * uGT;
              wAmp = 0.35;
            }
          }
          for (var ti = 0; ti < tList.length; ti++) {
            if (o.alive) {
              tList[ti].rotation.z = Math.sin(o.age * wRate + ti * 0.85 + o.id) * wAmp + baseTentZ;
            } else {
              tList[ti].rotation.z = -1.02;
            }
          }
        } else if (o.type === 'fish' && mesh.userData.tailPivot) {
          if (o.alive) {
            var fRate = o.inWater ? 15.0 : 28.0;
            var fAmp = o.inWater ? 0.72 : 0.85;
            mesh.userData.tailPivot.rotation.y = Math.sin(o.age * fRate + o.id) * fAmp;
          } else {
            mesh.userData.tailPivot.rotation.y = 0.0;
          }
        }
        // Bottom sky shadow rendered cleanly onto water-covered pool slab/stairs beneath the water surface
        if (shadowGroup) {
          var sm = shadowById[o.id];
          if (!sm) {
            var smMat = new THREE.MeshBasicMaterial({
              map: shadowTex,
              color: 0xffffff,
              transparent: true,
              opacity: 0,
              depthWrite: false,
              side: THREE.DoubleSide,
              polygonOffset: true,
              polygonOffsetFactor: -1,
              polygonOffsetUnits: -1
            });
            var smMesh = new THREE.Mesh(shadowSharedGeo, smMat);
            smMesh.rotation.x = -Math.PI / 2;
            smMesh.visible = false;
            smMesh.renderOrder = 4;
            shadowGroup.add(smMesh);
            sm = { mesh: smMesh, mat: smMat };
            shadowById[o.id] = sm;
          }
          if (o.hasPoolWater) {
            var hAbove = Math.max(0, (o.y - o.spec.halfH) - o.groundY);
            var hostCtx = getHostCtx();
            var nMix = (hostCtx && hostCtx.three && hostCtx.three.poolLightUniforms) ? hostCtx.three.poolLightUniforms.uNightMix.value : 0;
            var dayVis = 1.0 - 0.72 * nMix;
            var sSpread = 1.0 + hAbove * 0.24;
            var sScaleX = o.spec.radius * 1.15 * sSpread * (1.0 + Math.abs(Math.sin(o.rz)) * 0.14);
            var sScaleZ = o.spec.radius * 1.15 * sSpread * (1.0 + Math.abs(Math.sin(o.rx)) * 0.14);
            sm.mesh.visible = true;
            sm.mesh.position.set(o.x - hAbove * 0.042, o.groundY + 0.011, o.z - hAbove * 0.034);
            sm.mesh.rotation.set(-Math.PI / 2, 0, o.ry);
            sm.mesh.scale.set(sScaleX, sScaleZ, 1);
            sm.mat.opacity = clamp((0.68 / (1.0 + hAbove * 0.38)) * dayVis, 0.08, 0.68);
          } else {
            sm.mesh.visible = false;
          }
        }
        // Floating waterline foam halo around buoyant objects
        if (foamGroup && o.spec.buoyant) {
          var fm = foamById[o.id];
          if (!fm) {
            var fmMat = new THREE.MeshBasicMaterial({
              map: foamTex,
              color: 0xf8fafc,
              transparent: true,
              opacity: 0,
              depthWrite: false,
              side: THREE.DoubleSide,
              polygonOffset: true,
              polygonOffsetFactor: -2,
              polygonOffsetUnits: -2
            });
            var fmMesh = new THREE.Mesh(foamSharedGeo, fmMat);
            fmMesh.rotation.x = -Math.PI / 2;
            fmMesh.visible = false;
            fmMesh.renderOrder = 21;
            foamGroup.add(fmMesh);
            fm = { mesh: fmMesh, mat: fmMat };
            foamById[o.id] = fm;
          }
          if (o.inWater && o.subFrac > 0.03) {
            var motBoost = clamp(Math.hypot(o.vx, o.vz) * 0.25 + Math.abs(o.vy) * 0.35 + Math.hypot(o.waterSlopeX, o.waterSlopeZ) * 1.4, 0, 1);
            var pulse = 1.0 + 0.075 * Math.sin(o.age * 4.2 + o.id * 1.7);
            var fRad = o.spec.radius * (1.26 + motBoost * 0.24) * pulse;
            fm.mesh.visible = true;
            fm.mesh.position.set(o.x, o.waterY + 0.012, o.z);
            fm.mesh.rotation.set(
              -Math.PI / 2 - clamp(o.waterSlopeZ * 0.8, -0.35, 0.35),
              clamp(o.waterSlopeX * 0.8, -0.35, 0.35),
              o.age * (0.35 + motBoost * 0.45) + o.id
            );
            fm.mesh.scale.set(fRad, fRad, 1);
            fm.mat.opacity = clamp((0.36 + motBoost * 0.42) * clamp(o.subFrac * 3.0, 0.3, 1.0), 0.15, 0.82);
          } else {
            fm.mesh.visible = false;
          }
        }
        if (hoveredToyId === o.id && hoverRing) {
          hoverRing.visible = true;
          hoverRing.position.set(o.x, Math.max(0.02, o.y - o.spec.halfH + 0.02), o.z);
          var ringScale = Math.max(0.85, o.spec.radius / 0.22);
          hoverRing.scale.set(ringScale, ringScale, 1);
          hoverRing.material.color.setHex(hoveredToyMode === 'delete' ? 0xdc2626 : (hoveredToyMode === 'info' ? 0xca8a04 : 0x0f62fe));
        }
      }
      if (!hoveredToyId && hoverRing) {
        hoverRing.visible = false;
      } else if (hoveredToyId && !alive[hoveredToyId] && hoverRing) {
        hoveredToyId = null;
        hoverRing.visible = false;
      }
      var keys = Object.keys(meshById);
      for (var k = 0; k < keys.length; k++) {
        var id = keys[k];
        if (!alive[id]) {
          toyGroup.remove(meshById[id]);
          meshById[id].traverse(function (ch) {
            if (ch.isMesh && ch.geometry) ch.geometry.dispose();
          });
          delete meshById[id];
          if (foamById[id] && foamGroup) {
            foamGroup.remove(foamById[id].mesh);
            foamById[id].mat.dispose();
            delete foamById[id];
          }
          if (shadowById[id] && shadowGroup) {
            shadowGroup.remove(shadowById[id].mesh);
            shadowById[id].mat.dispose();
            delete shadowById[id];
          }
        }
      }
    }

    function getHoldCharge(clientX, clientY) {
      if (!dragAim) return { speed: powerSpeed, angle: angleDeg };
      var now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      var heldSec = Math.max(0, (now - (dragAim.startMs || now)) * 0.001);
      var timeCharge = clamp((heldSec - 0.08) / 1.32, 0, 1);
      var d = (typeof clientX === 'number' && typeof clientY === 'number')
        ? Math.hypot(clientX - dragAim.startX, clientY - dragAim.startY)
        : 0;
      var dragBoost = d > 24 ? clamp((d - 24) * 0.045, 0, 8.0) : 0;
      return {
        speed: clamp(powerSpeed + timeCharge * 8.0 + dragBoost, 4.0, 20.0),
        angle: clamp(angleDeg + timeCharge * 26.0, 6, 68)
      };
    }

    root.addEventListener('pointerup', function (e) {
      if (!dragAim) return;
      var ch = getHoldCharge(e.clientX, e.clientY);
      if (dragAim.target) {
        launchAtTarget(dragAim.target, ch.speed, ch.angle);
      }
      dragAim = null;
    });

    function isAnyThrowTool(name) {
      return name === 'throw' || (typeof name === 'string' && name.indexOf('toy:') === 0);
    }

    function findObjById(id) {
      for (var i = 0; i < engine.objects.length; i++) {
        if (engine.objects[i].id === id) return engine.objects[i];
      }
      return null;
    }

    return {
      ToysEngine: ToysEngine,
      TOY_SPECS: TOY_SPECS,
      setType: function (t, playSfx) {
        if (TOY_SPECS[t]) {
          activeType = t;
          var sp = TOY_SPECS[t];
          angleDeg = sp.defaultAngleDeg;
          powerSpeed = sp.defaultSpeed;
          if (playSfx !== false) playSelectSound(t);
          var ctx = getHostCtx();
          if (lastAimWorld && ctx && ctx.getTool && isAnyThrowTool(ctx.getTool())) {
            updateAimArc(lastAimWorld, powerSpeed);
          }
          return { angleDeg: angleDeg, powerSpeed: powerSpeed, spec: sp };
        }
        return null;
      },
      getSpec: function (t) { return TOY_SPECS[t] || null; },
      getTooltipData: function (t) {
        var sp = TOY_SPECS[t];
        if (!sp) return null;
        return {
          title: sp.label,
          weight: sp.weightLabel || (sp.mass >= 1 ? (String(sp.mass).replace('.', ',') + ' kg') : (Math.round(sp.mass * 1000) + ' g')),
          dims: sp.dimsLabel || ('Ø ' + Math.round(sp.radius * 200) + ' cm'),
          material: sp.materialLabel || 'Plast',
          buoyant: Boolean(sp.buoyant),
          hint: sp.hint,
          bullets: [
            '<strong>Vikt:</strong> ' + (sp.weightLabel || (sp.mass + ' kg')),
            '<strong>Dimensioner:</strong> ' + (sp.dimsLabel || ('Ø ' + Math.round(sp.radius * 200) + ' cm')),
            '<strong>Material:</strong> ' + (sp.materialLabel || 'Plast'),
            '<strong>Flyter:</strong> ' + (sp.buoyant ? 'Ja' : 'Nej')
          ]
        };
      },
      getType: function () { return activeType; },
      setAngle: function (deg) {
        angleDeg = clamp(Number(deg) || 22, 6, 70);
        var ctx = getHostCtx();
        if (lastAimWorld && ctx && ctx.getTool && isAnyThrowTool(ctx.getTool())) {
          updateAimArc(lastAimWorld, powerSpeed);
        }
      },
      setPower: function (spd) {
        powerSpeed = clamp(Number(spd) || 9.5, 3.5, 19.0);
        var ctx = getHostCtx();
        if (lastAimWorld && ctx && ctx.getTool && isAnyThrowTool(ctx.getTool())) {
          updateAimArc(lastAimWorld, powerSpeed);
        }
      },
      onCountChange: function (cb) { onCountChangeCb = cb; },
      getCount: function () { return engine.objects.length; },
      getList: function () {
        var out = [];
        for (var i = 0; i < engine.objects.length; i++) {
          var o = engine.objects[i];
          out.push({
            id: o.id,
            type: o.type,
            label: o.spec.label,
            x: o.x,
            y: o.y,
            z: o.z,
            radius: o.spec.radius,
            living: Boolean(o.spec.living),
            alive: o.alive !== false,
            inWater: Boolean(o.inWater),
            buoyant: Boolean(o.spec.buoyant),
            mass: o.spec.mass
          });
        }
        return out;
      },
      clearAll: function () {
        heldObj = null;
        hoveredToyId = null;
        if (hoverRing) hoverRing.visible = false;
        if (aimGroup) aimGroup.visible = false;
        for (var ri = 0; ri < ringPool.length; ri++) {
          ringPool[ri].active = false;
          ringPool[ri].mesh.visible = false;
        }
        engine.clear();
        syncMeshes();
        if (threeRef && threeRef.requestRender) threeRef.requestRender();
        if (onCountChangeCb) onCountChangeCb(0);
      },
      hasHeldObject: function () {
        return Boolean(heldObj && !heldObj._removed);
      },
      pickupObject: function (toyId) {
        var o = findObjById(toyId);
        if (!o) return false;
        heldObj = o;
        o.grabbed = true;
        o.vx = 0; o.vy = 0; o.vz = 0;
        o.avx = 0; o.avy = 0; o.avz = 0;
        heldStartPos = { x: o.x, y: o.y, z: o.z };
        heldPullT = 0;
        activeType = o.type;
        angleDeg = o.spec.defaultAngleDeg;
        powerSpeed = o.spec.defaultSpeed;
        hoveredToyId = null;
        if (hoverRing) hoverRing.visible = false;
        playSelectSound(o.type);
        var ctx = getHostCtx();
        if (ctx && ensureSceneObjects(ctx)) {
          if (lastAimWorld) updateAimArc(lastAimWorld, powerSpeed);
          if (ctx.requestRender) ctx.requestRender();
        }
        return true;
      },
      dropHeld: function () {
        if (!heldObj) return false;
        var o = heldObj;
        heldObj = null;
        o.grabbed = false;
        o.x = heldStartPos.x;
        o.y = Math.max(o.spec.halfH + 0.05, heldStartPos.y);
        o.z = heldStartPos.z;
        o.vx = 0; o.vy = -0.2; o.vz = 0;
        if (aimGroup) aimGroup.visible = false;
        var ctx = getHostCtx();
        if (ctx && ctx.requestRender) ctx.requestRender();
        return true;
      },
      shootHeld: function (e) {
        if (!heldObj) return false;
        var ctx = getHostCtx();
        if (!ctx || !ensureSceneObjects(ctx)) return false;
        var pt = (e ? raycastAimPoint(e, ctx) : null) || lastAimWorld;
        if (!pt) return false;
        var o = heldObj;
        heldObj = null;
        var origin = computeOriginForTarget(pt, ctx, powerSpeed);
        var vel = solveLaunchVelocity(origin, pt, angleDeg, powerSpeed);
        o.grabbed = false;
        o.x = origin.x;
        o.y = origin.y;
        o.z = origin.z;
        o.vx = vel.vx;
        o.vy = vel.vy;
        o.vz = vel.vz;
        o.skipCount = 0;
        o.splashCount = 0;
        o.avx = o.type === 'brick' ? 4.2 : (o.type === 'cannonball' ? 1.5 : 0);
        o.avy = o.type === 'stone' ? 26.0 : 0;
        o.avz = o.type === 'brick' ? -3.1 : (o.type === 'cannonball' ? 1.8 : 0);
        playThrowSound(o.spec.mass, vel.speed);
        if (aimGroup) aimGroup.visible = false;
        if (ctx.three && ctx.three.fluid && ctx.three.fluid.core) ctx.three.fluid.core.wake();
        syncMeshes();
        if (ctx.requestRender) ctx.requestRender();
        return true;
      },
      pickAtRay: function (ray) {
        if (!toyGroup || !ray || engine.objects.length === 0 || !root.THREE) return null;
        if (!rayPicker) rayPicker = new root.THREE.Raycaster();
        rayPicker.ray.copy(ray);
        var hits = rayPicker.intersectObjects(toyGroup.children, true);
        if (!hits || hits.length === 0) return null;
        var tid = hits[0].object && hits[0].object.userData ? hits[0].object.userData.toyId : null;
        if (!tid) return null;
        var obj = findObjById(tid);
        if (!obj) return null;
        var sp = obj.spec;
        return {
          toyId: obj.id,
          toyType: obj.type,
          label: sp.label,
          hint: sp.hint,
          mass: sp.mass,
          buoyant: sp.buoyant,
          inWater: obj.inWater,
          skips: obj.skipCount,
          hit: hits[0]
        };
      },
      setHovered: function (toyId, mode) {
        hoveredToyId = toyId || null;
        hoveredToyMode = mode || 'move';
        var o = hoveredToyId ? findObjById(hoveredToyId) : null;
        if (hoverRing) {
          if (o) {
            hoverRing.visible = true;
            hoverRing.position.set(o.x, Math.max(0.02, o.y - o.spec.halfH + 0.02), o.z);
            var ringScale = Math.max(0.85, o.spec.radius / 0.22);
            hoverRing.scale.set(ringScale, ringScale, 1);
            hoverRing.material.color.setHex(hoveredToyMode === 'delete' ? 0xdc2626 : (hoveredToyMode === 'info' ? 0xca8a04 : 0x0f62fe));
          } else {
            hoverRing.visible = false;
          }
          var ctx = getHostCtx();
          if (ctx && ctx.requestRender) ctx.requestRender();
        }
      },
      beginMove: function (toyId) {
        var o = findObjById(toyId);
        if (!o) return false;
        o.grabbed = true;
        o.vx = 0; o.vy = 0; o.vz = 0;
        o.avx = 0; o.avy = 0; o.avz = 0;
        playSelectSound(o.type);
        return true;
      },
      dragMove: function (toyId, x, y, z) {
        var o = findObjById(toyId);
        if (!o) return;
        o.vx = clamp((x - o.x) * 18, -8, 8);
        o.vz = clamp((z - o.z) * 18, -8, 8);
        o.x = x;
        if (typeof y === 'number') o.y = Math.max(o.spec.halfH, y);
        o.z = z;
        // Let dragged object immediately nudge nearby objects in the pile
        if (engine.objects.length >= 2) {
          var ctxM = getHostCtx();
          var flM = (ctxM && ctxM.three && ((ctxM.three.fluid && ctxM.three.fluid.active) ? ctxM.three.fluid : ctxM.three.colliderGrid)) || null;
          var coreM = (flM && flM.core) ? flM.core : flM;
          engine._resolveObjectCollisions(0.016, coreM, (flM && flM.offX) || 0, (flM && flM.offZ) || 0);
        }
        syncMeshes();
        var ctx = getHostCtx();
        if (ctx && ctx.requestRender) ctx.requestRender();
      },
      endMove: function (toyId) {
        var o = findObjById(toyId);
        if (!o) return;
        o.grabbed = false;
        o.vx = clamp(o.vx * 0.45, -6, 6);
        o.vz = clamp(o.vz * 0.45, -6, 6);
        o.vy = -0.35;
        var ctx = getHostCtx();
        if (ctx && ctx.three && ctx.three.fluid && ctx.three.fluid.core) ctx.three.fluid.core.wake();
      },
      removeById: function (toyId) {
        for (var i = 0; i < engine.objects.length; i++) {
          if (engine.objects[i].id === toyId) {
            engine.objects.splice(i, 1);
            if (hoveredToyId === toyId) hoveredToyId = null;
            syncMeshes();
            if (onCountChangeCb) onCountChangeCb(engine.objects.length);
            var ctx = getHostCtx();
            if (ctx && ctx.requestRender) ctx.requestRender();
            return true;
          }
        }
        return false;
      },
      shootCenter: function () {
        var ctx = getHostCtx();
        if (!ctx) return;
        var f = ctx.three && ctx.three.fluid;
        var ty = DEFAULT_BED_Y + (f && f.core ? Math.max(0.1, f.core.maxDepth || 1.2) * 0.9 : 1.0);
        var jx = (Math.random() - 0.5) * 1.4;
        var jz = (Math.random() - 0.5) * 0.7;
        launchAtTarget({ x: jx, y: ty, z: jz, surface: 'water' }, powerSpeed);
      },
      onToolChange: function (toolName) {
        if (typeof toolName === 'string' && toolName.indexOf('toy:') === 0) {
          var tKey = toolName.slice(4);
          if (TOY_SPECS[tKey]) {
            activeType = tKey;
            angleDeg = TOY_SPECS[tKey].defaultAngleDeg;
            powerSpeed = TOY_SPECS[tKey].defaultSpeed;
            playSelectSound(tKey);
          }
        }
        if (aimGroup) aimGroup.visible = ((isAnyThrowTool(toolName) || Boolean(heldObj)) && Boolean(lastAimWorld));
        if (!isAnyThrowTool(toolName) && toolName !== 'move') {
          if (heldObj) {
            heldObj.grabbed = false;
            heldObj = null;
          }
          hoveredToyId = null;
          if (hoverRing) hoverRing.visible = false;
        }
        var ctx = getHostCtx();
        if (ctx && ctx.requestRender) ctx.requestRender();
      },
      onPointerMove: function (e) {
        var ctx = root.AIPoolWaterTest && root.AIPoolWaterTest.getContext ? root.AIPoolWaterTest.getContext() : null;
        if (!ctx) return;
        threeRef = ctx;
        var pt = raycastAimPoint(e, ctx);
        if (pt) {
          lastAimWorld = pt;
          if (dragAim) {
            dragAim.target = pt;
            var chM = getHoldCharge(e.clientX, e.clientY);
            updateAimArc(pt, chM.speed, chM.angle);
          } else {
            updateAimArc(pt, powerSpeed);
          }
        } else if (aimGroup) {
          aimGroup.visible = false;
        }
      },
      onPointerDown: function (e) {
        var ctx = root.AIPoolWaterTest && root.AIPoolWaterTest.getContext ? root.AIPoolWaterTest.getContext() : null;
        if (!ctx) return;
        threeRef = ctx;
        var pt = raycastAimPoint(e, ctx) || lastAimWorld;
        if (!pt) return;
        lastAimWorld = pt;
        if (e && e.__fromTouchTap) {
          launchAtTarget(pt, powerSpeed);
          dragAim = null;
          updateAimArc(pt, powerSpeed);
          return;
        }
        var nowT = typeof performance !== 'undefined' ? performance.now() : Date.now();
        dragAim = { startX: e.clientX, startY: e.clientY, startMs: nowT, target: pt };
        updateAimArc(pt, powerSpeed);
      },
      step: function (nowMs, threeObj) {
        var dt = lastFrameMs ? (nowMs - lastFrameMs) * 0.001 : 0.016;
        lastFrameMs = nowMs;
        if (dt <= 0) dt = 0.016;
        if (dragAim && lastAimWorld) {
          var chS = getHoldCharge();
          updateAimArc(lastAimWorld, chS.speed, chS.angle);
        }
        var hasToys = engine.objects.length > 0;
        var ctx = root.AIPoolWaterTest && root.AIPoolWaterTest.getContext ? root.AIPoolWaterTest.getContext() : null;
        if (ctx && (hasToys || ringPool.length > 0)) ensureSceneObjects(ctx);
        // Anchor held object neatly at the base of the aiming arc (scaled down while held)
        if (heldObj && !heldObj._removed && ctx && ctx.camera && ctx.controls && root.THREE) {
          heldPullT = Math.min(1, heldPullT + dt * 4.5);
          var easeP = 1 - Math.pow(1 - heldPullT, 3);
          var aimTarget = lastAimWorld || {
            x: ctx.controls.target.x,
            y: DEFAULT_BED_Y,
            z: ctx.controls.target.z,
            surface: 'water'
          };
          var anchorOrigin = computeOriginForTarget(aimTarget, ctx, powerSpeed);
          heldObj.x = heldStartPos.x + (anchorOrigin.x - heldStartPos.x) * easeP;
          heldObj.y = heldStartPos.y + (anchorOrigin.y - heldStartPos.y) * easeP + Math.sin(nowMs * 0.004) * 0.02 * easeP;
          heldObj.z = heldStartPos.z + (anchorOrigin.z - heldStartPos.z) * easeP;
          heldObj.ry += dt * 1.4;
          heldObj.rx *= 0.88;
          heldObj.rz *= 0.88;
        }
        var fluid = (threeObj && threeObj.fluid && threeObj.fluid.active && threeObj.fluid.core && threeObj.fluid.core.n > 0)
          ? threeObj.fluid
          : ((threeObj && threeObj.colliderGrid) || (ctx && ctx.three && ((ctx.three.fluid && ctx.three.fluid.active) ? ctx.three.fluid : ctx.three.colliderGrid)) || null);
        if (hasToys) {
          engine.step(dt, fluid);
          syncMeshes();
        }
        if (hoverRing && hoverRing.visible) {
          var hPulse = 0.60 + 0.35 * Math.sin(nowMs * 0.0065);
          hoverRing.material.opacity = hPulse;
          hoverRing.scale.setScalar(1.0 + 0.12 * Math.sin(nowMs * 0.0065));
        }
        var ringsMoving = stepRings(dt, fluid);
        return hasToys || ringsMoving || Boolean(hoverRing && hoverRing.visible);
      }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      ToysEngine: ToysEngine,
      TOY_SPECS: TOY_SPECS,
      solveLaunchVelocity: solveLaunchVelocity,
      getCameraBackXZ: getCameraBackXZ
    };
  } else {
    root.AIPoolWaterToys = createBrowserController();
  }
})(typeof window !== 'undefined' ? window : this);
