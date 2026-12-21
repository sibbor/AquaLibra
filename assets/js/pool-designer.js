/* ==========================================================================
   AIPool — Unified 3D WebGL Pool Designer (2D Top, 2D Side & 3D Perspective)
   All camera modes share the same 3D scene with smooth camera transitions.
   ========================================================================== */

(function () {
  'use strict';

  var CELL_M = 0.25; // 1 cell = 25 cm
  var tool = 'info'; // 'info' | 'select' | 'pan' | 'block' | 'move' | 'erase' | 'measure' | 'pipe' | 'skimmer' | 'inlet' | 'light' | 'jetstream' | 'stairs' | 'throw' | 'toy:*'
  var impactDamage = {}; // transient physics damage per cell key (never saved to cookies/sketch)
  function isThrowTool(t) {
    return t === 'throw' || (typeof t === 'string' && t.indexOf('toy:') === 0);
  }
  var orientation = 'h'; // 'h' (4x1) | 'v' (1x4)
  var equipOrientation = 0; // radianer (0, pi/2, pi, 3pi/2) för poolteknik
  var heightM = 1.5;
  var showRebarOverlay = false;
  var showBIrons = true;
  var activePoolType = 'thermopool'; // 'thermopool' | 'quadra' (framtida stöd)
  var showComponents = true;
  var showTechRoom = true;
  var showMeasures = true;
  var showWater = true;
  var showAnimations = true;
  var showTransparency = false;
  var nightMode = false;
  var lastHoverRippleAt = 0;
  var lastFlowRippleAt = 0;
  function ensureFluid() {
    if (!three.fluid && window.AIPoolFluid && three.scene) {
      three.fluid = window.AIPoolFluid.create(THREE, three.scene);
    }
    return three.fluid;
  }

  var MAX_POOL_LIGHTS = 8;
  var POOL_MASK_RES = 192;
  function ensurePoolLightUniforms() {
    if (!three.poolLightUniforms && window.THREE) {
      var lArr = [], dArr = [];
      for (var i = 0; i < MAX_POOL_LIGHTS; i++) {
        lArr.push(new THREE.Vector4(0, 0, 0, 8.8));
        dArr.push(new THREE.Vector4(0, 0, 1, 0));
      }
      var maskBuf = new Uint8Array(POOL_MASK_RES * POOL_MASK_RES * 4);
      var maskTex = new THREE.DataTexture(maskBuf, POOL_MASK_RES, POOL_MASK_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
      maskTex.magFilter = THREE.LinearFilter;
      maskTex.minFilter = THREE.LinearFilter;
      maskTex.wrapS = THREE.ClampToEdgeWrapping;
      maskTex.wrapT = THREE.ClampToEdgeWrapping;
      maskTex.generateMipmaps = false;
      maskTex.flipY = false;
      maskTex.unpackAlignment = 1;
      maskTex.needsUpdate = true;
      three.poolInteriorBuf = maskBuf;
      three.poolLightUniforms = {
        uPoolLights: { value: lArr },
        uPoolLightDirs: { value: dArr },
        uPoolLightCount: { value: 0 },
        uPoolInteriorTex: { value: maskTex },
        uPoolWallTopY: { value: 1.5 },
        uLightTime: { value: 0 },
        uWaterLit: { value: 0 },
        uWaterLevelY: { value: 0 },
        uNightMix: { value: nightMode ? 1.0 : 0.0 }
      };
    }
    return three.poolLightUniforms;
  }

  /** Enhances a MeshStandardMaterial with GPU underwater pool spotlight + animated water caustics (strictly interior-masked). */
  function applyPoolCausticShader(mat, fadeUniforms) {
    if (!mat || mat.userData._hasPoolCaustics) return mat;
    mat.userData._hasPoolCaustics = true;
    mat.customProgramCacheKey = function () { return fadeUniforms ? 'aipool_caustics_fade_v2' : 'aipool_caustics_v2'; };
    mat.onBeforeCompile = function (shader) {
      var pu = ensurePoolLightUniforms();
      shader.uniforms.uPoolLights = pu.uPoolLights;
      shader.uniforms.uPoolLightDirs = pu.uPoolLightDirs;
      shader.uniforms.uPoolLightCount = pu.uPoolLightCount;
      shader.uniforms.uPoolInteriorTex = pu.uPoolInteriorTex;
      shader.uniforms.uPoolWallTopY = pu.uPoolWallTopY;
      shader.uniforms.uLightTime = pu.uLightTime;
      shader.uniforms.uWaterLit = pu.uWaterLit;
      shader.uniforms.uWaterLevelY = pu.uWaterLevelY;
      shader.uniforms.uNightMix = pu.uNightMix;
      if (fadeUniforms) {
        shader.uniforms.uFadeStartY = fadeUniforms.uFadeStartY;
        shader.uniforms.uFadeEndY = fadeUniforms.uFadeEndY;
        shader.uniforms.uFadeMinAlpha = fadeUniforms.uFadeMinAlpha;
      }

      shader.vertexShader = 'varying vec3 vCausticPos;\nvarying vec3 vCausticN;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n' +
          'vec4 cwp = vec4(transformed, 1.0);\n' +
          'vec3 cwn = objectNormal;\n' +
          '#ifdef USE_INSTANCING\n' +
          '  cwp = instanceMatrix * cwp;\n' +
          '  cwn = mat3(instanceMatrix) * cwn;\n' +
          '#endif\n' +
          'cwp = modelMatrix * cwp;\n' +
          'vCausticPos = cwp.xyz;\n' +
          'vCausticN = normalize(mat3(modelMatrix) * cwn);\n'
        );

      var fragHead = [
        '#define MAX_POOL_LIGHTS 8',
        'uniform vec4 uPoolLights[MAX_POOL_LIGHTS];',
        'uniform vec4 uPoolLightDirs[MAX_POOL_LIGHTS];',
        'uniform int uPoolLightCount;',
        'uniform sampler2D uPoolInteriorTex;',
        'uniform float uPoolWallTopY;',
        'uniform float uLightTime;',
        'uniform float uWaterLit;',
        'uniform float uWaterLevelY;',
        'uniform float uNightMix;',
        fadeUniforms ? 'uniform float uFadeStartY;\nuniform float uFadeEndY;\nuniform float uFadeMinAlpha;' : '',
        'varying vec3 vCausticPos;',
        'varying vec3 vCausticN;',
        'float aipoolCausticPattern(vec3 wp, float t) {',
        '  vec2 p1 = wp.xz * 2.7 + vec2(wp.y * 1.15, -wp.y * 0.90);',
        '  float w1 = 0.5 * (sin(p1.x + sin(p1.y * 0.9 - t * 1.25) * 0.9 + t * 1.15)',
        '                  + sin(p1.x + cos(p1.y * 1.1 + t * 1.10) * 0.9 - t * 1.15));',
        '  float w2 = 0.5 * (cos(p1.y * 1.15 + cos(p1.x * 0.85 + t * 1.20) * 0.9 - t * 1.10)',
        '                  + cos(p1.y * 1.15 + sin(p1.x * 0.95 - t * 1.35) * 0.9 + t * 1.10));',
        '  float net = pow(clamp(1.0 - abs(w1 + w2) * 0.62, 0.0, 1.0), 3.2);',
        '  float rib = pow(abs(w1 * w2), 1.85);',
        '  return net * 0.92 + rib * 0.68;',
        '}'
      ].join('\n') + '\n';

      var fragInject = [
        'if (uPoolLightCount > 0) {',
        '  vec3 cN = normalize(vCausticN + vec3(0.0, 1e-5, 0.0));',
        '  vec2 inProbeXZ = vCausticPos.xz + cN.xz * 0.10;',
        '  vec2 inUv = (inProbeXZ + 12.0) / 24.0;',
        '  float inBounds = step(0.0, inUv.x) * step(inUv.x, 1.0) * step(0.0, inUv.y) * step(inUv.y, 1.0);',
        '  float interiorXY = texture2D(uPoolInteriorTex, clamp(inUv, 0.0, 1.0)).r * inBounds;',
        '  float interiorY = 1.0 - smoothstep(uPoolWallTopY - 0.025, uPoolWallTopY - 0.005, vCausticPos.y);',
        '  float interiorMask = smoothstep(0.18, 0.68, interiorXY) * interiorY;',
        '  if (interiorMask > 0.005) {',
        '    vec3 plSum = vec3(0.0);',
        '    float plDayMask = 0.0;',
        '    float cPat = aipoolCausticPattern(vCausticPos, uLightTime);',
        '    float underW = 1.0 - smoothstep(uWaterLevelY - 0.08, uWaterLevelY + 0.24, vCausticPos.y);',
        '    float visScale = mix(0.74, 2.05, uNightMix);',
        '    for (int li = 0; li < MAX_POOL_LIGHTS; li++) {',
        '      if (li >= uPoolLightCount) break;',
        '      vec4 lp = uPoolLights[li];',
        '      vec4 ld = uPoolLightDirs[li];',
        '      vec3 Lvec = lp.xyz - vCausticPos;',
        '      float dist = length(Lvec);',
        '      vec3 L = Lvec / max(0.001, dist);',
        '      vec3 fDir = normalize(vec3(ld.x, 0.0, ld.z) + vec3(0.0, 0.0, 1e-5));',
        '      float dirH = dot(normalize(vec3(-L.x, 0.0, -L.z) + vec3(0.0, 0.0, 1e-5)), fDir);',
        '      float cone = max(smoothstep(-0.26, 0.36, dirH), exp(-dist * 1.15) * 0.48);',
        '      float ndl = max(0.0, dot(cN, L) * 0.85 + 0.15);',
        '      float atten = (1.0 / (1.0 + 0.07 * dist + 0.024 * dist * dist)) * (1.0 - smoothstep(1.4, lp.w, dist));',
        '      float baseE = cone * ndl * atten * ld.w;',
        '      float caus = cPat * uWaterLit * underW;',
        '      float wBoost = mix(1.0, 1.42, uWaterLit * underW);',
        '      vec3 tint = mix(vec3(0.62, 0.90, 1.0), vec3(0.38, 0.90, 1.0), uWaterLit * underW);',
        '      float dryGlow = mix(0.68, 0.36 * wBoost, uWaterLit * underW);',
        '      plSum += tint * (baseE * (dryGlow + caus * 1.15));',
        '      plDayMask = max(plDayMask, clamp(baseE * (0.72 + caus * 0.95), 0.0, 1.0));',
        '    }',
        '    vec3 dayTarget = gl_FragColor.rgb * mix(vec3(0.58, 0.88, 1.02), vec3(0.34, 0.84, 1.0), uWaterLit * underW);',
        '    gl_FragColor.rgb = mix(gl_FragColor.rgb, dayTarget, plDayMask * mix(0.56, 0.48, uWaterLit * underW) * (1.0 - uNightMix) * interiorMask);',
        '    gl_FragColor.rgb += plSum * visScale * interiorMask;',
        '  }',
        '}',
        '#include <tonemapping_fragment>'
      ].join('\n');

      var fragStr = shader.fragmentShader;
      if (fadeUniforms) {
        fragStr = fragStr.replace(
          '#include <color_fragment>',
          '#include <color_fragment>\nfloat fadeTY = clamp((vCausticPos.y - uFadeStartY) / max(0.05, uFadeEndY - uFadeStartY), 0.0, 1.0);\ndiffuseColor.a *= mix(1.0, uFadeMinAlpha, fadeTY);\n'
        );
      }
      shader.fragmentShader = fragHead + fragStr.replace('#include <tonemapping_fragment>', fragInject);
    };
    mat.needsUpdate = true;
    return mat;
  }

  function applyWorldYFadeShader(mat, fadeUniforms) {
    if (!mat || !fadeUniforms || mat.userData._hasWorldYFade) return mat;
    mat.userData._hasWorldYFade = true;
    mat.customProgramCacheKey = function () { return 'aipool_worldy_fade_v1'; };
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uFadeStartY = fadeUniforms.uFadeStartY;
      shader.uniforms.uFadeEndY = fadeUniforms.uFadeEndY;
      shader.uniforms.uFadeMinAlpha = fadeUniforms.uFadeMinAlpha;
      shader.vertexShader = 'varying float vFadeWorldY;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvec4 fwp = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\n  fwp = instanceMatrix * fwp;\n#endif\nfwp = modelMatrix * fwp;\nvFadeWorldY = fwp.y;\n'
        );
      shader.fragmentShader = 'uniform float uFadeStartY;\nuniform float uFadeEndY;\nuniform float uFadeMinAlpha;\nvarying float vFadeWorldY;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          '#include <color_fragment>\nfloat fadeTY = clamp((vFadeWorldY - uFadeStartY) / max(0.05, uFadeEndY - uFadeStartY), 0.0, 1.0);\ndiffuseColor.a *= mix(1.0, uFadeMinAlpha, fadeTY);\n'
        );
    };
    mat.needsUpdate = true;
    return mat;
  }

  function applyDayNightTheme() {
    var dnBtn = document.getElementById('d2-daynight-btn');
    if (dnBtn) {
      dnBtn.setAttribute('aria-pressed', nightMode ? 'true' : 'false');
      dnBtn.setAttribute('data-tooltip', nightMode ? 'Växla till dagsläge' : 'Växla till nattläge');
      dnBtn.classList.toggle('is-night', Boolean(nightMode));
      dnBtn.innerHTML = nightMode
        ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z"/></svg>'
        : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
    }
    var wrap = document.getElementById('d2-webgl-container');
    if (wrap) {
      wrap.classList.toggle('is-night', Boolean(nightMode));
      wrap.style.backgroundColor = nightMode ? '#080f1d' : '#f1f5f9';
    }
    var pu = ensurePoolLightUniforms();
    if (pu) pu.uNightMix.value = nightMode ? 1.0 : 0.0;
    if (!three.initialized) return;
    if (three.scene && three.scene.background) {
      three.scene.background.setHex(nightMode ? 0x080f1d : 0xf1f5f9);
    }
    if (three.dayGrid) three.dayGrid.visible = !nightMode;
    if (three.nightGrid) three.nightGrid.visible = nightMode;
    if (three.ambientLight) {
      three.ambientLight.color.setHex(nightMode ? 0x546e9c : 0xffffff);
      three.ambientLight.intensity = nightMode ? 0.14 : 0.72;
    }
    if (three.dirLight) {
      three.dirLight.color.setHex(nightMode ? 0x8aa8dc : 0xffffff);
      three.dirLight.intensity = nightMode ? 0.14 : 0.56;
    }
    if (three.fillLight) {
      three.fillLight.color.setHex(nightMode ? 0x6b8cc4 : 0xffffff);
      three.fillLight.intensity = nightMode ? 0.06 : 0.28;
    }
    if (three.shadowPlaneMat) {
      three.shadowPlaneMat.opacity = nightMode ? 0.24 : 0.34;
    }
    if (three.worldCache) {
      if (three.worldCache.edgeMat) three.worldCache.edgeMat.color.setHex(nightMode ? 0x1e3a68 : 0x162e51);
      var cmNight = three.worldCache.compMats;
      if (cmNight) {
        if (cmNight.ledGlow) cmNight.ledGlow.emissiveIntensity = nightMode ? 2.4 : 0.72;
        if (cmNight.whiteAbs) { cmNight.whiteAbs.emissive.setHex(nightMode ? 0x64748b : 0x000000); cmNight.whiteAbs.emissiveIntensity = nightMode ? 0.55 : 0; }
        if (cmNight.steel) { cmNight.steel.emissive.setHex(nightMode ? 0x475569 : 0x000000); cmNight.steel.emissiveIntensity = nightMode ? 0.50 : 0; }
        if (cmNight.housing) { cmNight.housing.emissive.setHex(nightMode ? 0x334155 : 0x000000); cmNight.housing.emissiveIntensity = nightMode ? 0.55 : 0; }
        if (cmNight.darkBore) { cmNight.darkBore.emissive.setHex(nightMode ? 0x1e293b : 0x000000); cmNight.darkBore.emissiveIntensity = nightMode ? 0.45 : 0; }
        if (cmNight.nozzleBlue) { cmNight.nozzleBlue.emissive.setHex(nightMode ? 0x2563eb : 0x000000); cmNight.nozzleBlue.emissiveIntensity = nightMode ? 0.75 : 0; }
      }
      var mmNight = three.worldCache.matMap;
      if (mmNight) {
        var mmKeys = ['skimmer', 'inlet', 'light', 'jetstream'];
        for (var mki = 0; mki < mmKeys.length; mki++) {
          var mItem = mmNight[mmKeys[mki]];
          if (mItem) {
            mItem.emissive.setHex(nightMode ? mItem.color.getHex() : 0x000000);
            mItem.emissiveIntensity = nightMode ? 0.48 : 0;
          }
        }
      }
    }
    if (three.pipeCache) {
      var wEm = nightMode ? 0xef4444 : 0x000000;
      var cEm = nightMode ? 0x2563eb : 0x000000;
      var bEm = nightMode ? 0x64748b : 0x000000;
      var wInt = nightMode ? 0.68 : 0;
      var bInt = nightMode ? 0.42 : 0;
      var pcTheme = three.pipeCache;
      if (pcTheme.pipeWarmMat) { pcTheme.pipeWarmMat.emissive.setHex(wEm); pcTheme.pipeWarmMat.emissiveIntensity = wInt; }
      if (pcTheme.pipeWarmFadeMat) { pcTheme.pipeWarmFadeMat.emissive.setHex(wEm); pcTheme.pipeWarmFadeMat.emissiveIntensity = wInt; }
      if (pcTheme.pipeColdMat) { pcTheme.pipeColdMat.emissive.setHex(cEm); pcTheme.pipeColdMat.emissiveIntensity = wInt; }
      if (pcTheme.pipeColdFadeMat) { pcTheme.pipeColdFadeMat.emissive.setHex(cEm); pcTheme.pipeColdFadeMat.emissiveIntensity = wInt; }
      if (pcTheme.pipeBackwashMat) { pcTheme.pipeBackwashMat.emissive.setHex(bEm); pcTheme.pipeBackwashMat.emissiveIntensity = bInt; }
      if (pcTheme.pipeBackwashFadeMat) { pcTheme.pipeBackwashFadeMat.emissive.setHex(bEm); pcTheme.pipeBackwashFadeMat.emissiveIntensity = bInt; }
    }
    if (three.poolLightPool) {
      for (var pliT = 0; pliT < three.poolLightPool.pointLights.length; pliT++) {
        three.poolLightPool.pointLights[pliT].intensity = 0;
        three.poolLightPool.pointLights[pliT].castShadow = false;
      }
    }
    if (three.fluid && pu) {
      three.fluid.setLighting(pu.uPoolLights.value, pu.uPoolLightDirs.value, pu.uPoolLightCount.value, pu.uNightMix.value);
    }
    requestRender();
  }
  function resetFluidState(seedMode) {
    impactDamage = {};
    three.fluidSeedMode = seedMode || 'instant';
    three.fluidPoolMask = null;
    three.fluidRegionKeys = {};
    three.inletDrainState = {};
    three.fluidHasHoleLeak = false;
    if (three.fluid) {
      three.fluid.reset();
      three.fluid.setActive(false);
    }
    if (window.AIPoolWaterToys && window.AIPoolWaterToys.clearAll) {
      window.AIPoolWaterToys.clearAll();
    }
  }
  var visibleCourses = 6;
  var cameraMode = 'top'; // 'top' | 'side' | '3d'
  var sideIndex = 0; // 0: Syd (+Z), 1: Öst (+X), 2: Nord (-Z), 3: Väst (-X)
  var topYawIndex = 0;
  var perspectiveYawIndex = 0;
  var cameraYawRad = 0;
  var activePreset = 'rect4x8';
  var loadedPoolName = null;
  var isPoolDirty = false;
  var hasActiveDrawing = false;
  var isTempModified = false;
  var autosaveTimer = null;
  var pendingCamPose = null;
  var needsRender = true;
  var needsMeasureProj = true;
  var cachedWallSegments = null;
  var cachedRebarBars = null;
  var cachedTopology = null;
  function requestRender() { needsRender = true; }
  function invalidateSegmentCache() {
    cachedWallSegments = null;
    cachedRebarBars = null;
    cachedTopology = null;
  }

  var hoverPt = null;
  var hoverCorner = null;
  var hoverWorld = null;
  var hoverTarget = null;
  var blockSeq = 1;
  var fixtureGroupSeq = 1;
  var dragState = null;
  var selectedKeys = {};
  var selectedEquipIds = {};
  var selectBox = null;
  var measureDraft = null;
  var measurements = [];
  var measureDrag = null;
  var measureSeq = 1;
  var selectedMeasureId = null;

  var pipes = [];
  var pipeDraft = null;
  var pipeSeq = 1;
  var equip = [];
  var equipSeq = 1;
  var hatches = [];
  var hatchSeq = 1;
  var actionEffects = [];
  var undoStack = [];
  var redoStack = [];
  var isApplyingHistory = false;

  var EQUIP_META = {
    pump: { label: 'Cirkulationspump', color: 0x0284c7, hex: '#0284c7', w: 0.45, h: 0.36, d: 0.36, yPort: 0.26 },
    filter: { label: 'Filter', color: 0x4f46e5, hex: '#4f46e5', w: 0.56, h: 0.72, d: 0.56, yPort: 0.42 },
    heatpump: { label: 'Värmepump', color: 0xea580c, hex: '#ea580c', w: 0.85, h: 0.65, d: 0.38, yPort: 0.25 },
    chlorinator: { label: 'Klorinator', color: 0x059669, hex: '#059669', w: 0.38, h: 0.36, d: 0.26, yPort: 0.24 }
  };

  function getPipeComponentLabel(t) {
    if (t === 'skimmer') return 'Bräddavlopp';
    if (t === 'inlet') return 'Inlopp';
    if (t === 'tee') return 'T-koppling';
    if (t === 'free') return 'Fri startpunkt';
    if (EQUIP_META[t]) return EQUIP_META[t].label;
    return String(t || '');
  }

  function isAllowedPipeConnection(srcT, dstT) {
    var allowed = {
      skimmer: ['pump'],
      pump: ['skimmer', 'filter'],
      filter: ['pump', 'heatpump'],
      heatpump: ['filter', 'chlorinator', 'inlet', 'tee'],
      chlorinator: ['heatpump', 'inlet', 'tee'],
      inlet: ['inlet', 'tee', 'chlorinator', 'heatpump'],
      tee: ['heatpump', 'chlorinator', 'inlet'],
      free: ['skimmer', 'inlet', 'pump', 'filter', 'heatpump', 'chlorinator', 'tee']
    };
    return Boolean(allowed[srcT] && allowed[srcT].indexOf(dstT) !== -1);
  }

  function getPipesForNode(nodeKey, nodeWorld, nodeType) {
    var list = [];
    for (var i = 0; i < pipes.length; i++) {
      var p = pipes[i];
      if (nodeType === 'tee') {
        if ((p.sourceType === 'tee' || p.targetType === 'tee') && nodeWorld && p.pts && p.pts.length >= 2) {
          var pStart = p.pts[0], pEnd = p.pts[p.pts.length - 1];
          if (Math.hypot(pStart.x - nodeWorld.x, pStart.z - nodeWorld.z) < 0.45 || Math.hypot(pEnd.x - nodeWorld.x, pEnd.z - nodeWorld.z) < 0.45) {
            list.push(p);
          }
        }
        continue;
      }
      if (p.sourceKey === nodeKey || (nodeKey && p.targetKey === nodeKey)) {
        list.push(p);
      } else if (nodeWorld && p.pts && p.pts.length >= 2) {
        var lp = p.pts[p.pts.length - 1];
        if (Math.hypot(lp.x - nodeWorld.x, lp.z - nodeWorld.z) < 0.35) list.push(p);
      }
    }
    return list;
  }

  function getOtherNodeType(p, nodeKey) {
    if (p.sourceKey === nodeKey) return p.isBackwash ? 'backwash' : p.targetType;
    return p.sourceType;
  }

  function getPipePortGroup(nodeType, otherType) {
    if (nodeType === 'heatpump' && (otherType === 'chlorinator' || otherType === 'inlet' || otherType === 'tee')) return 'out';
    if (nodeType === 'chlorinator' && (otherType === 'inlet' || otherType === 'tee')) return 'out';
    if (nodeType === 'tee') return 'supply';
    return otherType;
  }

  function getStartPipeBlockReason(nodeType, nodeKey, nodeWorld) {
    var list = getPipesForNode(nodeKey, nodeWorld, nodeType);
    var limits = { skimmer: 1, inlet: 1, pump: 2, filter: 3, heatpump: 2, chlorinator: 2, tee: 1 };
    var maxP = limits[nodeType];
    if (maxP && list.length >= maxP) {
      if (nodeType === 'pump') return 'Cirkulationspump har redan max antal slangar (1 in, 1 ut).';
      if (nodeType === 'filter') return 'Filter har redan max antal slangar (pump, värmepump och backspolning).';
      if (nodeType === 'heatpump') return 'Värmepump har redan max antal slangar (1 in, 1 ut).';
      if (nodeType === 'chlorinator') return 'Klorinator har redan max antal slangar (1 in, 1 ut).';
      if (nodeType === 'tee') return 'T-koppling har redan en ansluten tillförselslang.';
      return getPipeComponentLabel(nodeType) + ' har redan en ansluten slang (max 1).';
    }
    return null;
  }

  function getConnectPipeBlockReason(srcType, srcKey, dstType, dstKey, dstWorld) {
    if (!isAllowedPipeConnection(srcType, dstType)) {
      return 'Kan ej ansluta mellan <strong>' + getPipeComponentLabel(srcType) + '</strong> och <strong>' + getPipeComponentLabel(dstType) + '</strong>';
    }
    var dstBlock = getStartPipeBlockReason(dstType, dstKey, dstWorld);
    if (dstBlock) return dstBlock;
    if (srcType === 'free') return null;
    var dstPipes = getPipesForNode(dstKey, dstWorld, dstType);
    var dstGrp = getPipePortGroup(dstType, srcType);
    for (var i = 0; i < dstPipes.length; i++) {
      var oT = getOtherNodeType(dstPipes[i], dstKey);
      if (oT && getPipePortGroup(dstType, oT) === dstGrp) {
        return getPipeComponentLabel(dstType) + ' har redan en anslutning mot ' + getPipeComponentLabel(oT) + '.';
      }
    }
    var srcPipes = getPipesForNode(srcKey, null, srcType);
    var srcGrp = getPipePortGroup(srcType, dstType);
    for (var j = 0; j < srcPipes.length; j++) {
      var sOT = getOtherNodeType(srcPipes[j], srcKey);
      if (sOT && getPipePortGroup(srcType, sOT) === srcGrp) {
        return getPipeComponentLabel(srcType) + ' har redan en anslutning mot ' + getPipeComponentLabel(sOT) + '.';
      }
    }
    return null;
  }

  var cells = {};
  var selectedModels = {
    skimmer: 'unik_std',
    inlet: 'std_50',
    light: 'flexipure',
    jetstream: 'pahlen_jet',
    stairs: 'gaveltrappa'
  };
  var stairsItems = [];
  var stairSeq = 1;

  // Persistent Three.js state
  var three = {
    initialized: false,
    renderer: null,
    scene: null,
    camera: null,
    controls: null,
    worldGroup: null,
    previewGroup: null,
    effectGroup: null,
    fixtureMeshes: [],
    stairMeshes: [],
    equipMeshes: [],
    pipeMeshes: [],
    centerOffset: { x: 0, z: 0 },
    anim: null // { startTime, duration, fromPos, toPos, fromTarget, toTarget, fromFov, toFov }
  };

  function keyOf(x, y) { return x + ',' + y; }

  function getColorHex(typeKey) {
    if (window.AIPoolRules && window.AIPoolRules.DATABASE[typeKey]) {
      return window.AIPoolRules.DATABASE[typeKey].colorHex;
    }
    return '#162e51';
  }

  function getBlockFootprint(x, y, orient) {
    var list = [];
    for (var i = 0; i < 4; i++) {
      list.push({ x: orient === 'h' ? x + i : x, y: orient === 'v' ? y + i : y });
    }
    return list;
  }

  /** Lazily initializes and returns the shared Web Audio context & cached pink water noise buffer (Zero-GC). */
  function getAudioEnv() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!three.audioCtx) three.audioCtx = new AC();
    var ctx = three.audioCtx;
    if (ctx.state === 'suspended') ctx.resume();
    if (!three.splashNoiseBuf) {
      var len = Math.floor(ctx.sampleRate * 0.85);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var ch = buf.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0;
      for (var s = 0; s < len; s++) {
        var white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        ch[s] = (b0 + b1 + b2 + white * 0.04) * 1.4;
      }
      three.splashNoiseBuf = buf;
    }
    return ctx;
  }

  /** Plays a soft, organic water splash with a rising bubble tone and filtered pink-noise shimmer. */
  function playSplashSound(intensity) {
    try {
      var ctx = getAudioEnv();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      var vol = Math.min(0.18, 0.11 * (intensity || 1));

      var src1 = ctx.createBufferSource();
      src1.buffer = three.splashNoiseBuf;
      var bp1 = ctx.createBiquadFilter();
      bp1.type = 'bandpass';
      bp1.frequency.setValueAtTime(780, t0);
      bp1.frequency.exponentialRampToValueAtTime(1420, t0 + 0.07);
      bp1.frequency.exponentialRampToValueAtTime(520, t0 + 0.28);
      bp1.Q.value = 1.1;
      var g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.001, t0);
      g1.gain.linearRampToValueAtTime(vol, t0 + 0.032);
      g1.gain.exponentialRampToValueAtTime(0.001, t0 + 0.29);
      src1.connect(bp1); bp1.connect(g1); g1.connect(ctx.destination);
      src1.start(t0, Math.random() * 0.35, 0.30);

      var osc = ctx.createOscillator();
      osc.type = 'sine';
      var baseF = 310 + Math.random() * 90;
      osc.frequency.setValueAtTime(baseF, t0 + 0.01);
      osc.frequency.exponentialRampToValueAtTime(baseF * 2.15, t0 + 0.085);
      var og = ctx.createGain();
      og.gain.setValueAtTime(0.001, t0 + 0.01);
      og.gain.linearRampToValueAtTime(vol * 0.42, t0 + 0.024);
      og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.095);
      osc.connect(og); og.connect(ctx.destination);
      osc.start(t0 + 0.01); osc.stop(t0 + 0.10);
    } catch (eAud) { }
  }

  /** Plays a gentle babbling/trickling water sound for draining or filling. */
  function playWaterBabble() {
    try {
      var nowMs = performance.now();
      if (three.lastBabbleAt && nowMs - three.lastBabbleAt < 250) return;
      three.lastBabbleAt = nowMs;
      var ctx = getAudioEnv();
      if (!ctx) return;
      var t0 = ctx.currentTime;

      var src = ctx.createBufferSource();
      src.buffer = three.splashNoiseBuf;
      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      var fCenter = 560 + Math.random() * 340;
      bp.frequency.setValueAtTime(fCenter, t0);
      bp.frequency.linearRampToValueAtTime(fCenter * (0.85 + Math.random() * 0.35), t0 + 0.26);
      bp.Q.value = 0.9;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.048, t0 + 0.085);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.31);
      src.connect(bp); bp.connect(gain); gain.connect(ctx.destination);
      src.start(t0, Math.random() * 0.45, 0.33);

      var dropOsc = ctx.createOscillator();
      dropOsc.type = 'sine';
      var df = 520 + Math.random() * 480;
      var dStart = t0 + 0.03 + Math.random() * 0.08;
      dropOsc.frequency.setValueAtTime(df, dStart);
      dropOsc.frequency.exponentialRampToValueAtTime(df * 1.45, dStart + 0.05);
      var dg = ctx.createGain();
      dg.gain.setValueAtTime(0.001, dStart);
      dg.gain.linearRampToValueAtTime(0.020, dStart + 0.014);
      dg.gain.exponentialRampToValueAtTime(0.001, dStart + 0.055);
      dropOsc.connect(dg); dg.connect(ctx.destination);
      dropOsc.start(dStart); dropOsc.stop(dStart + 0.06);
    } catch (eBab) { }
  }

  /** Plays a cheerful two-note UI pop when placing a component or equipment. */
  function playPlaceSound() {
    try {
      var nowMs = performance.now();
      if (three.lastPlaceSoundAt && nowMs - three.lastPlaceSoundAt < 70) return;
      three.lastPlaceSoundAt = nowMs;
      var ctx = getAudioEnv();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      var notes = [523.25, 659.25];
      for (var i = 0; i < 2; i++) {
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        var st = t0 + i * 0.042;
        osc.frequency.setValueAtTime(notes[i], st);
        var g = ctx.createGain();
        g.gain.setValueAtTime(0.001, st);
        g.gain.linearRampToValueAtTime(0.048, st + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, st + 0.075);
        osc.connect(g); g.connect(ctx.destination);
        osc.start(st); osc.stop(st + 0.08);
      }
    } catch (ePl) { }
  }

  /** Plays a soft descending blip when erasing an item. */
  function playEraseSound() {
    try {
      var nowMs = performance.now();
      if (three.lastEraseSoundAt && nowMs - three.lastEraseSoundAt < 75) return;
      three.lastEraseSoundAt = nowMs;
      var ctx = getAudioEnv();
      if (!ctx) return;
      var t0 = ctx.currentTime;
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, t0);
      osc.frequency.exponentialRampToValueAtTime(250, t0 + 0.075);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.042, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.08);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + 0.085);
    } catch (eEr) { }
  }

  function spawnActionEffect(cellPts, colorHex, kind) {
    if (!three.initialized || !three.effectGroup || !window.THREE) return;
    var courses = Math.round(heightM / 0.25);
    var yPos = courses * CELL_M + 0.04;
    var mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex || '#0f62fe'),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide
    });
    var geo = new THREE.BoxGeometry(CELL_M * 0.95, 0.08, CELL_M * 0.95);
    var group = new THREE.Group();
    for (var i = 0; i < cellPts.length; i++) {
      var w = cellToWorld(cellPts[i].x, cellPts[i].y);
      var m = new THREE.Mesh(geo, mat);
      m.position.set(w.x, yPos, w.z);
      group.add(m);
    }
    three.effectGroup.add(group);
    actionEffects.push({ group: group, mat: mat, kind: kind || 'place', startTime: performance.now(), duration: 320 });
    if ((kind || 'place') === 'erase') playEraseSound();
    else playPlaceSound();
    refreshRaycastTargets();
    requestRender();
  }

  function getCourseCount() {
    return Math.max(1, Math.round(heightM / 0.25));
  }

  function getFullCourseMask(courses) {
    return (1 << courses) - 1;
  }

  function getCellCourseMask(c, courses) {
    if (!c) return 0;
    var full = (1 << courses) - 1;
    return typeof c.courseMask === 'number' ? (c.courseMask & full) : full;
  }

  function hasCellCourse(c, course, courses) {
    return Boolean(getCellCourseMask(c, courses) & (1 << course));
  }

  function getEffectiveCellCourseMask(c, courses) {
    if (!c) return 0;
    var m = getCellCourseMask(c, courses);
    var dk = impactDamage[keyOf(c.x, c.y)];
    if (dk) m &= ~dk;
    return m;
  }

  function hasEffectiveCellCourse(c, course, courses) {
    return Boolean(getEffectiveCellCourseMask(c, courses) & (1 << course));
  }

  function clearImpactDamageAt(x, y, targetCourse) {
    var k = keyOf(x, y);
    if (!impactDamage[k]) return;
    if (typeof targetCourse === 'number') {
      impactDamage[k] &= ~(1 << targetCourse);
      if (!impactDamage[k]) delete impactDamage[k];
    } else {
      delete impactDamage[k];
    }
  }

  /** Knocks out struck wall block(s) transiently on heavy projectile impact without saving to the sketch. */
  function breakBlockAt(wx, wy, wz) {
    if (!three.initialized) return false;
    var courses = getCourseCount();
    var visC = Math.max(1, Math.min(courses, visibleCourses));
    var cr = Math.max(0, Math.min(visC - 1, Math.floor(Math.max(0, wy - 0.03) / CELL_M)));
    var cx = Math.round((wx + three.centerOffset.x) / CELL_M);
    var cz = Math.round((wz + three.centerOffset.z) / CELL_M);

    // Search struck cell & immediate 1-cell ring for an intact wall course
    var targetCell = null;
    var targetCr = cr;
    var offs = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    for (var oi = 0; oi < offs.length; oi++) {
      var ck = keyOf(cx + offs[oi][0], cz + offs[oi][1]);
      var c = cells[ck];
      if (!c || c.fixture === 'stairs') continue;
      if (hasEffectiveCellCourse(c, cr, courses)) {
        targetCell = c;
        targetCr = cr;
        break;
      }
      if (cr > 0 && hasEffectiveCellCourse(c, cr - 1, courses)) {
        targetCell = c;
        targetCr = cr - 1;
        break;
      }
    }
    if (!targetCell) return false;

    var bit = 1 << targetCr;
    var brokenPts = [];
    var tKey = keyOf(targetCell.x, targetCell.y);
    impactDamage[tKey] = (impactDamage[tKey] || 0) | bit;
    brokenPts.push({ x: targetCell.x, y: targetCell.y });

    // Punch a 2-cell (~50 cm) opening along the wall run when adjacent neighbor is intact
    var adjDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var ai = 0; ai < adjDirs.length; ai++) {
      var nk = keyOf(targetCell.x + adjDirs[ai][0], targetCell.y + adjDirs[ai][1]);
      var nc = cells[nk];
      if (nc && nc.fixture !== 'stairs' && hasEffectiveCellCourse(nc, targetCr, courses)) {
        impactDamage[nk] = (impactDamage[nk] || 0) | bit;
        brokenPts.push({ x: nc.x, y: nc.y });
        break;
      }
    }

    invalidateSegmentCache();
    spawnActionEffect(brokenPts, '#d4351c', 'erase');
    rebuildWorldGroup(false);
    if (three.fluid && three.fluid.core) three.fluid.core.wake();
    return true;
  }

  function countMaskBits(m) {
    var cnt = 0;
    while (m) { cnt += m & 1; m >>>= 1; }
    return cnt;
  }

  function placeBlock(x, y, orient, targetCourse) {
    var pts = getBlockFootprint(x, y, orient);
    var bid = 'b' + (blockSeq++);
    var added = [];
    var courses = getCourseCount();
    var fullMask = getFullCourseMask(courses);
    for (var j = 0; j < pts.length; j++) {
      var k = keyOf(pts[j].x, pts[j].y);
      clearImpactDamageAt(pts[j].x, pts[j].y, targetCourse);
      var existing = cells[k];
      if (!existing) {
        cells[k] = { x: pts[j].x, y: pts[j].y, blockId: bid, fixture: null };
        added.push(pts[j]);
      } else if (existing.fixture !== 'stairs') {
        var curMask = getCellCourseMask(existing, courses);
        if (curMask !== fullMask) {
          if (typeof targetCourse === 'number') {
            var nextMask = curMask | (1 << targetCourse);
            if (nextMask !== curMask) {
              if (nextMask === fullMask) delete existing.courseMask;
              else existing.courseMask = nextMask;
              added.push(pts[j]);
            }
          } else {
            delete existing.courseMask;
            added.push(pts[j]);
          }
        }
      }
    }
    if (added.length > 0) {
      invalidateSegmentCache();
      spawnActionEffect(added, '#162e51', 'place');
    }
    return added.length > 0;
  }

  function fixtureUsesCourse(fixType, course, courses) {
    if (fixType === 'skimmer') return course >= Math.max(0, courses - 2);
    if (fixType === 'inlet' || fixType === 'jetstream') return course === Math.max(0, courses - 2);
    if (fixType === 'light') return course === Math.max(0, courses - 3);
    return true;
  }

  function removeFixtureFromCell(ck, spawnFx) {
    var c = cells[ck];
    if (!c || !c.fixture) return false;
    var gKeys = getFixtureGroupKeys(ck);
    var fxPts = [];
    for (var gi = 0; gi < gKeys.length; gi++) {
      var gk = gKeys[gi];
      var gc = cells[gk];
      if (!gc) continue;
      fxPts.push({ x: gc.x, y: gc.y });
      gc.fixture = null;
      delete gc.model;
      delete gc.fixtureGroupId;
      removePipesForCellKey(gk);
    }
    if (spawnFx && fxPts.length > 0) spawnActionEffect(fxPts, '#d4351c', 'erase');
    return fxPts.length > 0;
  }

  function eraseCourseAt(pts, course) {
    if (!pts || pts.length === 0) return false;
    var courses = getCourseCount();
    var bit = 1 << course;
    var removedPts = [];
    for (var i = 0; i < pts.length; i++) {
      var ck = keyOf(pts[i].x, pts[i].y);
      var cell = cells[ck];
      if (!cell || cell.fixture === 'stairs') continue;
      var curMask = getCellCourseMask(cell, courses);
      if (!(curMask & bit)) continue;
      var nextMask = curMask & ~bit;
      removedPts.push({ x: cell.x, y: cell.y });
      if (nextMask === 0) {
        if (cell.fixture) removeFixtureFromCell(ck, false);
        delete cells[ck];
        delete selectedKeys[ck];
      } else {
        cell.courseMask = nextMask;
        if (cell.fixture && fixtureUsesCourse(cell.fixture, course, courses)) {
          removeFixtureFromCell(ck, false);
        }
      }
    }
    if (removedPts.length > 0) {
      invalidateSegmentCache();
      spawnActionEffect(removedPts, '#d4351c', 'erase');
      return true;
    }
    return false;
  }

  function placeStairBlock(x, y) {
    var k = keyOf(x, y);
    var maxCourses = Math.round(heightM / 0.25);
    if (!cells[k]) {
      cells[k] = { x: x, y: y, blockId: 'b' + (blockSeq++), fixture: 'stairs', stairCourses: 1, model: selectedModels.stairs };
    } else if (cells[k].fixture === 'stairs') {
      var nextH = (cells[k].stairCourses || 1) + 1;
      cells[k].stairCourses = nextH > maxCourses ? 1 : nextH;
      cells[k].model = selectedModels.stairs;
    } else {
      cells[k].fixture = 'stairs';
      cells[k].stairCourses = 1;
      cells[k].model = selectedModels.stairs;
    }
    spawnActionEffect([{ x: x, y: y }], getColorHex('stairs'), 'place');
    return true;
  }

  function getFixtureGroupKeys(cellKey) {
    var c = cells[cellKey];
    if (!c || !c.fixture) return [];
    if (c.fixtureGroupId) {
      var out = [];
      var allKeys = Object.keys(cells);
      for (var i = 0; i < allKeys.length; i++) {
        if (cells[allKeys[i]].fixtureGroupId === c.fixtureGroupId) out.push(allKeys[i]);
      }
      if (out.length > 0) return out;
    }
    if (c.fixture === 'skimmer') {
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var d = 0; d < dirs.length; d++) {
        var nk = keyOf(c.x + dirs[d][0], c.y + dirs[d][1]);
        var nc = cells[nk];
        if (nc && nc.fixture === 'skimmer' && !nc.fixtureGroupId) {
          return [cellKey, nk];
        }
      }
    }
    return [cellKey];
  }

  function getModelSpec3D(fixType, modelId) {
    var db = window.AIPOOL_COMPONENT_RULES && window.AIPOOL_COMPONENT_RULES[fixType];
    var mId = modelId || selectedModels[fixType];
    if (db && db.models) {
      if (mId && db.models[mId] && db.models[mId].spec3d) return db.models[mId].spec3d;
      var mKeys = Object.keys(db.models);
      if (mKeys.length > 0 && db.models[mKeys[0]].spec3d) return db.models[mKeys[0]].spec3d;
    }
    if (fixType === 'skimmer') return { shape: 'rect', widthMm: 415, heightMm: 200, trimWmm: 460, trimHmm: 245, housingWmm: 440, housingHmm: 340, housingDmm: 300, centerFromTopMm: 200 };
    if (fixType === 'light') return { shape: 'circle', diameterMm: 247, boreMm: 185, centerFromTopMm: 750 };
    if (fixType === 'jetstream') return { shape: 'rect', widthMm: 320, heightMm: 220, trimWmm: 360, trimHmm: 250, boreMm: 140, centerFromTopMm: 325, finish: 'steel' };
    return { shape: 'circle', diameterMm: 120, boreMm: 73, centerFromTopMm: 350 };
  }

  function getFixtureWallNormal(cx, cy, topo) {
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    if (topo && topo.inside) {
      for (var i = 0; i < 4; i++) {
        if (topo.inside[keyOf(cx + dirs[i][0], cy + dirs[i][1])]) {
          return { x: dirs[i][0], z: dirs[i][1] };
        }
      }
    }
    var cw = cellToWorld(cx, cy);
    var bestD = -Infinity, best = { x: 0, z: 1 };
    for (var j = 0; j < 4; j++) {
      if (cells[keyOf(cx + dirs[j][0], cy + dirs[j][1])]) continue;
      var dot = (-cw.x) * dirs[j][0] + (-cw.z) * dirs[j][1];
      if (dot > bestD) { bestD = dot; best = { x: dirs[j][0], z: dirs[j][1] }; }
    }
    return best;
  }

  function eraseAt(x, y, singleCellOnly, fixtureOnly) {
    var k = keyOf(x, y);
    var c = cells[k];
    if (!c) return;
    if (fixtureOnly) {
      if (removeFixtureFromCell(k, true)) delete selectedKeys[k];
      return;
    }
    if (singleCellOnly) {
      if (c.fixture) removeFixtureFromCell(k, false);
      delete cells[k];
      delete selectedKeys[k];
      invalidateSegmentCache();
      spawnActionEffect([{ x: x, y: y }], '#d4351c', 'erase');
      return;
    }
    var targetBid = c.blockId;
    var removed = [];
    var keys = Object.keys(cells);
    for (var i = 0; i < keys.length; i++) {
      if (cells[keys[i]].blockId === targetBid) {
        var delCell = cells[keys[i]];
        if (delCell.fixture) removeFixtureFromCell(keys[i], false);
        removed.push({ x: delCell.x, y: delCell.y });
        delete cells[keys[i]];
        delete selectedKeys[keys[i]];
      }
    }
    if (removed.length > 0) {
      invalidateSegmentCache();
      spawnActionEffect(removed, '#d4351c', 'erase');
    }
  }

  function hasSelection() {
    return Object.keys(selectedKeys).length > 0 || Object.keys(selectedEquipIds).length > 0;
  }

  function deleteSelectedCells() {
    var sKeys = Object.keys(selectedKeys);
    var eIds = Object.keys(selectedEquipIds);
    if (sKeys.length === 0 && eIds.length === 0) return;
    pushHistory();
    var removed = [];
    for (var i = 0; i < sKeys.length; i++) {
      if (cells[sKeys[i]]) {
        if (cells[sKeys[i]].fixture) removePipesForCellKey(sKeys[i]);
        removed.push({ x: cells[sKeys[i]].x, y: cells[sKeys[i]].y });
      }
      delete cells[sKeys[i]];
    }
    if (eIds.length > 0) {
      equip = equip.filter(function (q) { return !selectedEquipIds[q.id]; });
      pipes = pipes.filter(function (pp) { return !selectedEquipIds[pp.sourceKey]; });
    }
    if (removed.length > 0) spawnActionEffect(removed, '#d4351c', 'erase');
    selectedKeys = {};
    selectedEquipIds = {};
    selectBox = null;
    saveToCookie();
    renderAll(false);
  }

  function getSkimmerFootprint(x, y) {
    var hasL = Boolean(cells[keyOf(x - 1, y)]);
    var hasR = Boolean(cells[keyOf(x + 1, y)]);
    var hasU = Boolean(cells[keyOf(x, y - 1)]);
    var hasD = Boolean(cells[keyOf(x, y + 1)]);
    if (hasR && !hasU && !hasD) return [{ x: x, y: y }, { x: x + 1, y: y }];
    if (hasL && !hasU && !hasD) return [{ x: x - 1, y: y }, { x: x, y: y }];
    if (hasD && !hasL && !hasR) return [{ x: x, y: y }, { x: x, y: y + 1 }];
    if (hasU && !hasL && !hasR) return [{ x: x, y: y - 1 }, { x: x, y: y }];
    if (hasR) return [{ x: x, y: y }, { x: x + 1, y: y }];
    if (hasL) return [{ x: x - 1, y: y }, { x: x, y: y }];
    if (hasD) return [{ x: x, y: y }, { x: x, y: y + 1 }];
    if (hasU) return [{ x: x, y: y - 1 }, { x: x, y: y }];
    return [{ x: x, y: y }];
  }

  function isSkimmerFootprintTooClose(fp) {
    if (!window.AIPoolRules || !window.AIPoolRules.measureCornerDistanceCm) return false;
    var info = window.AIPoolRules.getComponentDetails('skimmer', selectedModels.skimmer);
    var minCm = (info && info.model && info.model.minCornerCm) ? info.model.minCornerCm : 60;
    for (var i = 0; i < fp.length; i++) {
      var cell = cells[keyOf(fp[i].x, fp[i].y)];
      if (cell && window.AIPoolRules.measureCornerDistanceCm(cell, cells) < minCm) return minCm;
    }
    return false;
  }

  function syncVisToggleEl(id, isOn) {
    var el = document.getElementById(id);
    if (!el) return;
    if (el.tagName === 'INPUT') {
      el.checked = Boolean(isOn);
    } else {
      applyBtnStyle(el, Boolean(isOn), el.getAttribute('data-active-color'), true);
      el.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    }
  }

  function ensureVisibility(category) {
    if (category === 'components' && !showComponents) {
      showComponents = true;
      syncVisToggleEl('d2-toggle-components', true);
    } else if (category === 'techroom' && !showTechRoom) {
      showTechRoom = true;
      syncVisToggleEl('d2-toggle-techroom', true);
    } else if (category === 'measures' && !showMeasures) {
      showMeasures = true;
      syncVisToggleEl('d2-toggle-measures', true);
    }
  }

  function placeFixtureAt(x, y, fixType) {
    var k = keyOf(x, y);
    var c = cells[k];
    if (!c) return false;
    if (fixType === 'skimmer') {
      var fp = getSkimmerFootprint(x, y);
      var allSame = true;
      for (var i = 0; i < fp.length; i++) {
        var fc = cells[keyOf(fp[i].x, fp[i].y)];
        if (!fc || fc.fixture !== 'skimmer') { allSame = false; break; }
      }
      var newGid = allSame ? null : ('fg' + (fixtureGroupSeq++));
      for (var j = 0; j < fp.length; j++) {
        var fpKey = keyOf(fp[j].x, fp[j].y);
        var tc = cells[fpKey];
        if (tc) {
          if (allSame) removePipesForCellKey(fpKey);
          tc.fixture = allSame ? null : 'skimmer';
          if (allSame) {
            delete tc.model;
            delete tc.fixtureGroupId;
          } else {
            tc.model = selectedModels.skimmer;
            tc.fixtureGroupId = newGid;
          }
        }
      }
      if (!allSame) ensureVisibility('components');
      spawnActionEffect(fp, allSame ? '#d4351c' : getColorHex('skimmer'), allSame ? 'erase' : 'place');
      var warnEl = document.getElementById('d2-save-status');
      if (!allSame && warnEl) {
        var minReq = isSkimmerFootprintTooClose(fp);
        if (minReq) {
          warnEl.textContent = '⚠️ Varning: Bräddavlopp placerat närmare hörn än ' + minReq + ' cm!';
          warnEl.className = 'text-xs font-bold text-red-700 ml-auto';
        }
      }
      return true;
    }
    var removing = c.fixture === fixType;
    if (removing) removePipesForCellKey(k);
    c.fixture = removing ? null : fixType;
    if (removing) delete c.model;
    else c.model = selectedModels[fixType];
    if (!removing) ensureVisibility('components');
    spawnActionEffect([{ x: x, y: y }], removing ? '#d4351c' : getColorHex(fixType), removing ? 'erase' : 'place');
    return true;
  }

  function addRectWithBlocks(x0, y0, innerW, innerH) {
    var x1 = x0 + innerW + 1;
    var y1 = y0 + innerH + 1;
    for (var x = x0; x <= x1; x += 4) {
      var span = Math.min(4, x1 - x + 1);
      var bidTop = 'b' + (blockSeq++);
      var bidBot = 'b' + (blockSeq++);
      for (var i = 0; i < span; i++) {
        cells[keyOf(x + i, y0)] = { x: x + i, y: y0, blockId: bidTop, fixture: null };
        cells[keyOf(x + i, y1)] = { x: x + i, y: y1, blockId: bidBot, fixture: null };
      }
    }
    for (var y = y0 + 1; y < y1; y += 4) {
      var spanY = Math.min(4, y1 - y);
      var bidL = 'b' + (blockSeq++);
      var bidR = 'b' + (blockSeq++);
      for (var j = 0; j < spanY; j++) {
        cells[keyOf(x0, y + j)] = { x: x0, y: y + j, blockId: bidL, fixture: null };
        cells[keyOf(x1, y + j)] = { x: x1, y: y + j, blockId: bidR, fixture: null };
      }
    }
  }

  function generateCustomRect(lenM, widM) {
    cells = {};
    invalidateSegmentCache();
    blockSeq = 1;
    resetFluidState('instant');
    addRectWithBlocks(6, 6, Math.max(4, Math.round(lenM / 0.25)), Math.max(4, Math.round(widM / 0.25)));
    saveToCookie();
    renderAll(true);
  }

  function loadPreset(name) {
    cells = {};
    invalidateSegmentCache();
    blockSeq = 1;
    resetFluidState('instant');
    if (name === 'rect4x8') {
      addRectWithBlocks(7, 7, 32, 16);
      placeFixtureAt(40, 14, 'skimmer');
      placeFixtureAt(7, 11, 'inlet');
      placeFixtureAt(7, 19, 'inlet');
      placeFixtureAt(23, 7, 'light');
    } else if (name === 'rect3x6') {
      addRectWithBlocks(11, 9, 24, 12);
      placeFixtureAt(36, 15, 'skimmer');
      placeFixtureAt(11, 13, 'inlet');
      placeFixtureAt(11, 17, 'inlet');
    } else if (name === 'lshape') {
      for (var x = 8; x <= 37; x += 4) {
        var b1 = 'b' + (blockSeq++);
        for (var i = 0; i < 4 && x + i <= 37; i++) cells[keyOf(x + i, 6)] = { x: x + i, y: 6, blockId: b1, fixture: null };
      }
      for (var y = 7; y <= 23; y += 4) {
        var b2 = 'b' + (blockSeq++);
        for (var j = 0; j < 4 && y + j <= 23; j++) cells[keyOf(8, y + j)] = { x: 8, y: y + j, blockId: b2, fixture: null };
      }
      for (var x2 = 9; x2 <= 21; x2 += 4) {
        var b3 = 'b' + (blockSeq++);
        for (var k = 0; k < 4 && x2 + k <= 21; k++) cells[keyOf(x2 + k, 23)] = { x: x2 + k, y: 23, blockId: b3, fixture: null };
      }
      for (var y2 = 15; y2 <= 22; y2 += 4) {
        var b4 = 'b' + (blockSeq++);
        for (var m = 0; m < 4 && y2 + m <= 22; m++) cells[keyOf(21, y2 + m)] = { x: 21, y: y2 + m, blockId: b4, fixture: null };
      }
      for (var x3 = 22; x3 <= 37; x3 += 4) {
        var b5 = 'b' + (blockSeq++);
        for (var n = 0; n < 4 && x3 + n <= 37; n++) cells[keyOf(x3 + n, 15)] = { x: x3 + n, y: 15, blockId: b5, fixture: null };
      }
      for (var y3 = 7; y3 <= 14; y3 += 4) {
        var b6 = 'b' + (blockSeq++);
        for (var p = 0; p < 4 && y3 + p <= 14; p++) cells[keyOf(37, y3 + p)] = { x: 37, y: y3 + p, blockId: b6, fixture: null };
      }
      placeFixtureAt(37, 10, 'skimmer');
      placeFixtureAt(8, 12, 'inlet');
      placeFixtureAt(8, 18, 'inlet');
    } else if (name === 'stairs') {
      addRectWithBlocks(7, 7, 32, 16);
      stairsItems = [{
        id: 'st' + (stairSeq++),
        model: 'gaveltrappa',
        x: (7 + 0.5) * CELL_M - ((7 + 32) / 2) * CELL_M,
        z: 0,
        wallDir: 1,
        spanM: (16 - 1) * CELL_M
      }];
      placeFixtureAt(38, 15, 'skimmer');
      placeFixtureAt(38, 11, 'inlet');
      placeFixtureAt(24, 7, 'light');
    }
    saveToCookie();
    renderAll(true);
  }

  function fixtureToCode(f) {
    if (f === 'skimmer') return 1;
    if (f === 'inlet') return 2;
    if (f === 'light') return 3;
    if (f === 'jetstream') return 4;
    if (f === 'stairs') return 5;
    return 0;
  }

  function codeToFixture(code) {
    if (code === 1) return 'skimmer';
    if (code === 2) return 'inlet';
    if (code === 3) return 'light';
    if (code === 4) return 'jetstream';
    if (code === 5) return 'stairs';
    return null;
  }

  function serializeDrawing() {
    var compact = [];
    var courseMasks = {};
    var hasCourseMasks = false;
    var blockIndexMap = {};
    var nextIdx = 1;
    var keys = Object.keys(cells);
    for (var i = 0; i < keys.length; i++) {
      var c = cells[keys[i]];
      if (!blockIndexMap[c.blockId]) blockIndexMap[c.blockId] = nextIdx++;
      var row = [c.x, c.y, blockIndexMap[c.blockId], fixtureToCode(c.fixture)];
      if (c.fixture === 'stairs' && c.stairCourses) row.push(c.stairCourses);
      else if (c.fixture && (c.model || c.fixtureGroupId)) row.push(0);
      if (c.fixture && (c.model || c.fixtureGroupId)) row.push(c.model || '');
      if (c.fixture && c.fixtureGroupId) row.push(c.fixtureGroupId);
      compact.push(row);
      if (typeof c.courseMask === 'number' && c.fixture !== 'stairs') {
        courseMasks[keys[i]] = c.courseMask;
        hasCourseMasks = true;
      }
    }
    return {
      n: loadedPoolName || null,
      h: heightM,
      m: selectedModels,
      c: compact,
      cm: hasCourseMasks ? courseMasks : undefined,
      p: pipes,
      e: equip,
      ht: hatches,
      st: stairsItems,
      ms: measurements,
      t: tool || 'info',
      v: {
        rebar: showRebarOverlay,
        birons: showBIrons,
        components: showComponents,
        techroom: showTechRoom,
        measures: showMeasures,
        water: showWater,
        animations: showAnimations,
        transparency: showTransparency,
        night: nightMode,
        courses: visibleCourses
      },
      cam: {
        mode: cameraMode,
        side: sideIndex,
        topYaw: topYawIndex,
        pYaw: perspectiveYawIndex,
        yaw: Math.round(getCurrentCameraAzimuth() * 10000) / 10000,
        pos: (three.initialized && three.camera) ? [
          Math.round(three.camera.position.x * 1000) / 1000,
          Math.round(three.camera.position.y * 1000) / 1000,
          Math.round(three.camera.position.z * 1000) / 1000
        ] : null,
        target: (three.initialized && three.controls) ? [
          Math.round(three.controls.target.x * 1000) / 1000,
          Math.round(three.controls.target.y * 1000) / 1000,
          Math.round(three.controls.target.z * 1000) / 1000
        ] : null
      }
    };
  }

  /** Restores serialized pool geometry, pipes, equipment, visibility flags, and camera state. */
  function applyDrawingData(saved) {
    if (three.camSaveTimer) {
      clearTimeout(three.camSaveTimer);
      three.camSaveTimer = null;
    }
    if (!saved || !Array.isArray(saved.c)) return false;
    resetFluidState('instant');
    loadedPoolName = (typeof saved.n === 'string' && saved.n) ? saved.n : null;
    heightM = Number(saved.h) || 1.5;
    document.getElementById('d2-height').value = String(heightM);
    if (saved.m && typeof saved.m === 'object') {
      selectedModels = saved.m;
      if (!selectedModels.stairs || selectedModels.stairs === 'straight_end') selectedModels.stairs = 'gaveltrappa';
      if (selectedModels.stairs === 'corner_stairs') selectedModels.stairs = 'horntrappa';
    }
    try {
      var storedOrient = localStorage.getItem('aipool_block_orientation');
      if (storedOrient === 'h' || storedOrient === 'v') orientation = storedOrient;
    } catch (eOrient) { }
    if (typeof saved.t === 'string' && saved.t && !isThrowTool(saved.t)) {
      tool = saved.t;
    } else {
      try {
        var storedTool = localStorage.getItem('aipool_last_tool');
        if (storedTool && !isThrowTool(storedTool)) tool = storedTool;
      } catch (eTool) { }
    }
    impactDamage = {};
    cells = {};
    invalidateSegmentCache();
    var cmMap = (saved.cm && typeof saved.cm === 'object') ? saved.cm : null;
    var maxBid = 1;
    for (var i = 0; i < saved.c.length; i++) {
      var item = saved.c[i];
      var bidNum = Number(item[2]) || (i + 1);
      if (bidNum >= maxBid) maxBid = bidNum + 1;
      var fix = codeToFixture(item[3] || 0);
      var modId = fix ? (typeof item[4] === 'string' && item[4] ? item[4] : (typeof item[5] === 'string' && item[5] ? item[5] : undefined)) : undefined;
      var fgId = fix && typeof item[6] === 'string' && item[6] ? item[6] : undefined;
      if (fgId) {
        var fgNum = parseInt(fgId.replace(/\D/g, ''), 10);
        if (!isNaN(fgNum) && fgNum >= fixtureGroupSeq) fixtureGroupSeq = fgNum + 1;
      }
      var cKey = keyOf(item[0], item[1]);
      var restoredCell = {
        x: item[0], y: item[1], blockId: 'b' + bidNum, fixture: fix,
        stairCourses: fix === 'stairs' ? (Number(item[4]) || 1) : undefined,
        model: modId,
        fixtureGroupId: fgId
      };
      if (cmMap && typeof cmMap[cKey] === 'number' && fix !== 'stairs') {
        restoredCell.courseMask = cmMap[cKey];
      }
      cells[cKey] = restoredCell;
    }
    blockSeq = maxBid;
    pipes = Array.isArray(saved.p) ? JSON.parse(JSON.stringify(saved.p)) : [];
    clearPipeDraft();
    for (var pi = 0; pi < pipes.length; pi++) {
      var num = parseInt(String(pipes[pi].id || '').replace(/\D/g, ''), 10);
      if (!isNaN(num) && num >= pipeSeq) pipeSeq = num + 1;
    }
    equip = Array.isArray(saved.e) ? JSON.parse(JSON.stringify(saved.e)) : [];
    for (var ei = 0; ei < equip.length; ei++) {
      var eNum = parseInt(String(equip[ei].id || '').replace(/\D/g, ''), 10);
      if (!isNaN(eNum) && eNum >= equipSeq) equipSeq = eNum + 1;
    }
    hatches = Array.isArray(saved.ht) ? JSON.parse(JSON.stringify(saved.ht)) : [];
    for (var hi = 0; hi < hatches.length; hi++) {
      var hNum = parseInt(String(hatches[hi].id || '').replace(/\D/g, ''), 10);
      if (!isNaN(hNum) && hNum >= hatchSeq) hatchSeq = hNum + 1;
    }
    stairsItems = Array.isArray(saved.st) ? JSON.parse(JSON.stringify(saved.st)) : [];
    for (var sti = 0; sti < stairsItems.length; sti++) {
      var stNum = parseInt(String(stairsItems[sti].id || '').replace(/\D/g, ''), 10);
      if (!isNaN(stNum) && stNum >= stairSeq) stairSeq = stNum + 1;
    }
    measurements = Array.isArray(saved.ms) ? JSON.parse(JSON.stringify(saved.ms)) : [];
    measureDraft = null;
    for (var mi = 0; mi < measurements.length; mi++) {
      var mNum = parseInt(String(measurements[mi].id || '').replace(/\D/g, ''), 10);
      if (!isNaN(mNum) && mNum >= measureSeq) measureSeq = mNum + 1;
    }
    var maxCourses = Math.max(1, Math.round(heightM / CELL_M));
    visibleCourses = maxCourses;
    if (saved.v && typeof saved.v === 'object') {
      if (typeof saved.v.rebar === 'boolean') showRebarOverlay = saved.v.rebar;
      if (typeof saved.v.birons === 'boolean') showBIrons = saved.v.birons;
      if (typeof saved.v.components === 'boolean') showComponents = saved.v.components;
      if (typeof saved.v.techroom === 'boolean') showTechRoom = saved.v.techroom;
      if (typeof saved.v.measures === 'boolean') showMeasures = saved.v.measures;
      if (typeof saved.v.water === 'boolean') showWater = saved.v.water;
      if (typeof saved.v.animations === 'boolean') showAnimations = saved.v.animations;
      if (typeof saved.v.transparency === 'boolean') showTransparency = saved.v.transparency;
      if (typeof saved.v.night === 'boolean') nightMode = saved.v.night;
      if (typeof saved.v.courses === 'number' && !isNaN(saved.v.courses)) {
        visibleCourses = Math.max(1, Math.min(maxCourses, Math.round(saved.v.courses)));
      }
      syncVisToggleEl('d2-toggle-rebar', showRebarOverlay);
      syncVisToggleEl('d2-toggle-birons', showBIrons);
      syncVisToggleEl('d2-toggle-components', showComponents);
      syncVisToggleEl('d2-toggle-techroom', showTechRoom);
      syncVisToggleEl('d2-toggle-measures', showMeasures);
      syncVisToggleEl('d2-toggle-water', showWater);
      syncVisToggleEl('d2-toggle-transparency', showTransparency);
      if (typeof syncAnimButton === 'function') syncAnimButton();
      applyDayNightTheme();
    }
    var inpCourses = document.getElementById('d2-toggle-courses');
    if (inpCourses) {
      inpCourses.max = String(maxCourses);
      inpCourses.value = String(visibleCourses);
    }
    if (typeof syncCoursesUI === 'function') syncCoursesUI();
    if (saved.cam && typeof saved.cam === 'object') {
      if (saved.cam.mode === 'top' || saved.cam.mode === 'side' || saved.cam.mode === '3d') {
        cameraMode = saved.cam.mode;
      }
      if (typeof saved.cam.side === 'number') sideIndex = ((saved.cam.side % 4) + 4) % 4;
      if (typeof saved.cam.topYaw === 'number') topYawIndex = ((saved.cam.topYaw % 4) + 4) % 4;
      if (typeof saved.cam.pYaw === 'number') perspectiveYawIndex = ((saved.cam.pYaw % 4) + 4) % 4;
      if (typeof saved.cam.yaw === 'number' && !isNaN(saved.cam.yaw)) {
        cameraYawRad = saved.cam.yaw;
      } else if (cameraMode === 'side') {
        cameraYawRad = sideIndex * (Math.PI / 2);
      } else if (cameraMode === 'top') {
        cameraYawRad = topYawIndex * (Math.PI / 2);
      } else {
        cameraYawRad = (Math.PI / 4) + perspectiveYawIndex * (Math.PI / 2);
      }
      pendingCamPose = (Array.isArray(saved.cam.pos) && Array.isArray(saved.cam.target)) ? saved.cam : null;
    } else {
      pendingCamPose = null;
    }
    return true;
  }

  var toastTimer = null;
  function showToast(message, variant) {
    var toast = document.getElementById('d2-toast');
    if (!toast || !message) return;
    toast.classList.remove('is-visible', 'aipool-toast--warn', 'aipool-toast--error');
    if (variant === 'warn') toast.classList.add('aipool-toast--warn');
    else if (variant === 'error') toast.classList.add('aipool-toast--error');
    toast.textContent = message;
    void toast.offsetWidth;
    toast.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove('is-visible');
    }, 2000);
  }

  function triggerAutosaveIndicator() {
    var bar = document.getElementById('d2-autosave-bar');
    if (!bar) return;
    bar.classList.remove('is-saving');
    void bar.offsetWidth;
    bar.classList.add('is-saving');
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(function () {
      bar.classList.remove('is-saving');
    }, 520);
  }

  function syncHistoryButtons() {
    var undoBtn = document.getElementById('d2-undo-btn');
    var redoBtn = document.getElementById('d2-redo-btn');
    if (undoBtn) {
      var canUndo = undoStack.length > 0;
      undoBtn.disabled = !canUndo;
      undoBtn.setAttribute('data-tooltip', canUndo ? 'Ångra [Ctrl+Z]' : 'Ångra [Ctrl+Z]');
    }
    if (redoBtn) {
      var canRedo = redoStack.length > 0;
      redoBtn.disabled = !canRedo;
      redoBtn.setAttribute('data-tooltip', canRedo ? 'Gör om [Ctrl+Y]' : 'Gör om [Ctrl+Y]');
    }
  }

  function syncAppUI() {
    var shell = document.getElementById('d2-designer-shell');
    var appBar = document.getElementById('d2-app-bar');
    var ws = document.getElementById('d2-workspace');
    var resultsWrap = document.getElementById('d2-results-wrap');
    var dimsBar = document.getElementById('d2-dimensions-bar');
    var newBtn = document.getElementById('d2-new-pool-btn');
    var saveBtn = document.getElementById('d2-save-pool-btn');
    var nameInput = document.getElementById('d2-save-name');
    var badge = document.getElementById('d2-active-pool-badge');
    var badgeDot = document.getElementById('d2-active-pool-dot');
    var badgeName = document.getElementById('d2-active-pool-name');
    var warnIcon = document.getElementById('d2-save-warn-icon');
    var hasPoolCells = hasActiveDrawing && Object.keys(cells).length > 0;
    var isNamed = Boolean(loadedPoolName);
    if (shell) shell.classList.toggle('hidden', !hasActiveDrawing);
    if (appBar) appBar.classList.toggle('hidden', !hasActiveDrawing);
    if (ws) ws.classList.toggle('hidden', !hasActiveDrawing);
    if (resultsWrap) resultsWrap.classList.toggle('hidden', !hasPoolCells);
    if (dimsBar) dimsBar.classList.toggle('hidden', hasActiveDrawing);
    if (newBtn) newBtn.classList.toggle('hidden', !hasActiveDrawing);
    if (nameInput) nameInput.classList.toggle('hidden', !hasActiveDrawing || isNamed);
    if (saveBtn) saveBtn.classList.toggle('hidden', !hasActiveDrawing || isNamed);
    if (badge) badge.classList.remove('hidden');
    if (badgeName) {
      badgeName.classList.toggle('hidden', !isNamed);
      badgeName.textContent = loadedPoolName || '';
    }
    if (badgeDot) {
      badgeDot.classList.toggle('bg-emerald-600', isNamed);
      badgeDot.classList.toggle('bg-[#0f62fe]', !isNamed);
    }
    if (warnIcon && !loadedPoolName) warnIcon.classList.add('hidden');
    updateDimOverlay();
    syncHistoryButtons();
    if (hasActiveDrawing) {
      resizeThreeScene();
      requestAnimationFrame(resizeThreeScene);
    }
  }

  function clearTempDrawing() {
    if (window.AIPoolCookies) window.AIPoolCookies.saveDesigner2D(null);
  }

  function setSaveWarningVisible(show) {
    var warnIcon = document.getElementById('d2-save-warn-icon');
    if (warnIcon) warnIcon.classList.toggle('hidden', !show);
  }

  function saveToCookie(markDirty) {
    if (window.AIPOOL_DISABLE_AUTOLOAD) return;
    var saveOk = true;
    if (markDirty !== false) {
      if (loadedPoolName) {
        isPoolDirty = false;
        try {
          if (!window.AIPoolCookies || !window.AIPoolCookies.cookiesAvailable()) {
            saveOk = false;
          } else {
            window.AIPoolCookies.saveNamedPool(loadedPoolName, serializeDrawing());
          }
        } catch (err) {
          saveOk = false;
        }
        setSaveWarningVisible(!saveOk);
      } else if (hasActiveDrawing) {
        isTempModified = true;
      }
    }
    if (window.AIPoolCookies && hasActiveDrawing) {
      try {
        window.AIPoolCookies.saveDesigner2D(serializeDrawing());
        triggerAutosaveIndicator();
      } catch (err2) {
        if (loadedPoolName) setSaveWarningVisible(true);
      }
    }
  }

  function pushHistory() {
    if (isApplyingHistory) return;
    var snap = JSON.stringify(serializeDrawing());
    if (undoStack.length > 0 && undoStack[undoStack.length - 1] === snap) return;
    undoStack.push(snap);
    if (undoStack.length > 50) undoStack.shift();
    redoStack = [];
    syncHistoryButtons();
  }

  function undo() {
    if (undoStack.length === 0) return;
    isApplyingHistory = true;
    redoStack.push(JSON.stringify(serializeDrawing()));
    var prev = JSON.parse(undoStack.pop());
    applyDrawingData(prev);
    selectedKeys = {};
    selectedEquipIds = {};
    selectBox = null;
    if (three.updateSelectOverlay) three.updateSelectOverlay();
    saveToCookie();
    renderAll(false);
    isApplyingHistory = false;
    syncHistoryButtons();
  }

  function redo() {
    if (redoStack.length === 0) return;
    isApplyingHistory = true;
    undoStack.push(JSON.stringify(serializeDrawing()));
    var next = JSON.parse(redoStack.pop());
    applyDrawingData(next);
    selectedKeys = {};
    selectedEquipIds = {};
    selectBox = null;
    if (three.updateSelectOverlay) three.updateSelectOverlay();
    saveToCookie();
    renderAll(false);
    isApplyingHistory = false;
    syncHistoryButtons();
  }

  function loadFromCookie() {
    if (!window.AIPoolCookies) return false;
    var saved = window.AIPoolCookies.getDesigner2D();
    if (!saved || !Array.isArray(saved.c) || saved.c.length === 0) return false;
    return applyDrawingData(saved);
  }

  /* ---------- Segment Analysis & Material Stats ---------- */
  function getBounds() {
    var keys = Object.keys(cells);
    if (keys.length === 0) return { minX: 0, maxX: 40, minY: 0, maxY: 24, empty: true };
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < keys.length; i++) {
      var c = cells[keys[i]];
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY, empty: false };
  }

  function isWallCell(c) {
    return Boolean(c && c.fixture !== 'stairs');
  }

  function analyzeWallSegments() {
    if (cachedWallSegments) return cachedWallSegments;
    var b = getBounds();
    if (b.empty) { cachedWallSegments = []; return cachedWallSegments; }
    var segments = [];
    for (var y = b.minY; y <= b.maxY; y++) {
      var x = b.minX;
      while (x <= b.maxX) {
        if (isWallCell(cells[keyOf(x, y)]) && isWallCell(cells[keyOf(x + 1, y)])) {
          var startX = x;
          while (x <= b.maxX && isWallCell(cells[keyOf(x, y)])) x++;
          var hPos = y === b.minY ? 'Topp' : (y === b.maxY ? 'Botten' : 'Mellanvägg');
          segments.push({
            id: '#' + (segments.length + 1), isHoriz: true, dir: 'Horisontell · ' + hPos,
            x1: startX, y1: y, x2: x - 1, y2: y,
            cellCount: x - startX, lengthM: (x - startX) * 0.25
          });
        } else { x++; }
      }
    }
    for (var cx = b.minX; cx <= b.maxX; cx++) {
      var cy = b.minY;
      while (cy <= b.maxY) {
        if (isWallCell(cells[keyOf(cx, cy)]) && isWallCell(cells[keyOf(cx, cy + 1)])) {
          var startY = cy;
          while (cy <= b.maxY && isWallCell(cells[keyOf(cx, cy)])) cy++;
          var vPos = cx === b.minX ? 'Vänster' : (cx === b.maxX ? 'Höger' : 'Mellanvägg');
          segments.push({
            id: '#' + (segments.length + 1), isHoriz: false, dir: 'Vertikal · ' + vPos,
            x1: cx, y1: startY, x2: cx, y2: cy - 1,
            cellCount: cy - startY, lengthM: (cy - startY) * 0.25
          });
        } else { cy++; }
      }
    }
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      var straightMm = Math.round(seg.lengthM * 1000);
      var barsPerLine = 1;
      var bendDesc = '';
      var spillMmPerLine = 0;

      if (straightMm <= 5400) {
        barsPerLine = 1;
        var legMm = Math.max(600, 6000 - straightMm);
        bendDesc = '1 okapad 6 000 mm per spår · 1 st 90°-bock vid ' + straightMm + ' mm → ' + legMm + ' mm hörnben (0 kap, 0 spill)';
      } else if (straightMm <= 6000) {
        barsPerLine = 1;
        bendDesc = '1 okapad 6 000 mm rak (0 bockningar) + överlapp ≥ 600 mm från anslutande hörnjärn (0 kap, 0 spill)';
      } else {
        // Longer than 6000 mm: uncut 6000 mm bars + max 1-bend bars with 600 mm splice overlap
        var remAfterFirst = straightMm - 5400; // första 6000 mm täcker 5400 mm + 600 mm skarvzon
        var extraFull = Math.floor(Math.max(0, remAfterFirst - 600) / 5400);
        var tailMm = straightMm - (1 + extraFull) * 5400;
        if (tailMm <= 0) {
          barsPerLine = 1 + extraFull;
          bendDesc = barsPerLine + ' st okapade 6 000 mm raka (600 mm skarvöverlapp) + anslutande hörnjärn';
        } else {
          barsPerLine = 2 + extraFull;
          var neededLastMm = tailMm + 600; // inkl. 600 mm skarv/hörnöverlapp
          if (neededLastMm <= 6000) {
            spillMmPerLine = 6000 - neededLastMm;
            bendDesc = (1 + extraFull) + ' st okapad 6 000 mm rak + 1 st kapad till ' + neededLastMm + ' mm (1 bock vid ' + tailMm + ' mm + 600 mm ben; rest ' + spillMmPerLine + ' mm)';
          } else {
            bendDesc = barsPerLine + ' st à 6 000 mm med 600 mm överlapp (max 1 bock/järn)';
          }
        }
      }
      seg.straightMm = straightMm;
      seg.barsPerLine = barsPerLine;
      seg.barsPerCourse = barsPerLine * 2;
      seg.spillMmPerCourse = spillMmPerLine * 2;
      seg.cutPlan = bendDesc;
      seg.bendKind = straightMm <= 5400 ? 'corner' : (straightMm <= 6000 ? 'straight' : 'splice');
      seg.legMm = straightMm <= 5400 ? Math.max(600, 6000 - straightMm) : 600;
      seg.tailMm = straightMm > 6000 ? (straightMm - (1 + Math.floor(Math.max(0, straightMm - 6000) / 5400)) * 5400) : straightMm;
    }
    cachedWallSegments = segments;
    return segments;
  }

  function planRebarBars() {
    if (cachedRebarBars) return cachedRebarBars;
    var b = getBounds();
    if (b.empty) { cachedRebarBars = []; return cachedRebarBars; }
    var wallSet = {};
    var allKeys = Object.keys(cells);
    var wallKeys = [];
    for (var i = 0; i < allKeys.length; i++) {
      var c = cells[allKeys[i]];
      if (isWallCell(c)) {
        wallSet[allKeys[i]] = c;
        wallKeys.push(allKeys[i]);
      }
    }
    if (wallKeys.length < 2) { cachedRebarBars = []; return cachedRebarBars; }

    var dirs = [
      { dx: 1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: -1 }
    ];
    function neighbors(x, y) {
      var res = [];
      for (var d = 0; d < 4; d++) {
        var nx = x + dirs[d].dx, ny = y + dirs[d].dy;
        if (wallSet[keyOf(nx, ny)]) res.push({ x: nx, y: ny, dx: dirs[d].dx, dy: dirs[d].dy });
      }
      return res;
    }

    // Build one or more contiguous chains of wall cells
    var visited = {};
    var chains = [];
    // Sort start candidates: degree 1 (open ends) first, otherwise top-left first
    var endpoints = [];
    var otherCells = [];
    for (var wi = 0; wi < wallKeys.length; wi++) {
      var wc = wallSet[wallKeys[wi]];
      var nb = neighbors(wc.x, wc.y);
      if (nb.length === 1) endpoints.push(wc);
      else if (nb.length >= 2) otherCells.push(wc);
    }
    endpoints.sort(function (a, c2) { return a.y !== c2.y ? a.y - c2.y : a.x - c2.x; });
    otherCells.sort(function (a, c2) { return a.y !== c2.y ? a.y - c2.y : a.x - c2.x; });
    var startCandidates = endpoints.concat(otherCells);

    for (var si = 0; si < startCandidates.length; si++) {
      var sc = startCandidates[si];
      var sk = keyOf(sc.x, sc.y);
      if (visited[sk]) continue;
      var chain = [{ x: sc.x, y: sc.y }];
      visited[sk] = true;
      var curX = sc.x, curY = sc.y;
      var prevDx = 0, prevDy = 0;
      var isClosed = false;
      while (true) {
        var nbs = neighbors(curX, curY);
        var next = null;
        // Prefer continuing straight ahead
        for (var ni = 0; ni < nbs.length; ni++) {
          if (!visited[keyOf(nbs[ni].x, nbs[ni].y)] && nbs[ni].dx === prevDx && nbs[ni].dy === prevDy) {
            next = nbs[ni];
            break;
          }
        }
        if (!next) {
          for (var ni2 = 0; ni2 < nbs.length; ni2++) {
            if (!visited[keyOf(nbs[ni2].x, nbs[ni2].y)]) {
              next = nbs[ni2];
              break;
            }
          }
        }
        if (!next) {
          // Kolla om vi kan sluta loopen tillbaka till chain[0]
          if (chain.length >= 4 && Math.abs(curX - chain[0].x) + Math.abs(curY - chain[0].y) === 1) {
            isClosed = true;
          }
          break;
        }
        visited[keyOf(next.x, next.y)] = true;
        chain.push({ x: next.x, y: next.y });
        prevDx = next.dx;
        prevDy = next.dy;
        curX = next.x;
        curY = next.y;
      }
      if (chain.length >= 2) chains.push({ cells: chain, closed: isClosed });
    }

    var bars = [];
    for (var ci = 0; ci < chains.length; ci++) {
      var ch = chains[ci];
      var pts = [];
      for (var k = 0; k < ch.cells.length; k++) {
        pts.push({ x: ch.cells[k].x + 0.5, y: ch.cells[k].y + 0.5 });
      }
      if (ch.closed) pts.push({ x: pts[0].x, y: pts[0].y });

      // Simplify into corner/straight leg segments (mm)
      var verts = [pts[0]];
      for (var vi = 1; vi < pts.length - 1; vi++) {
        var dx1 = pts[vi].x - pts[vi - 1].x, dy1 = pts[vi].y - pts[vi - 1].y;
        var dx2 = pts[vi + 1].x - pts[vi].x, dy2 = pts[vi + 1].y - pts[vi].y;
        if (Math.abs(dx1 - dx2) > 0.01 || Math.abs(dy1 - dy2) > 0.01) {
          verts.push(pts[vi]);
        }
      }
      verts.push(pts[pts.length - 1]);

      // Extend open ends by 0.4 cells (100 mm from cell center, ~25 mm concrete cover from outer edge)
      if (!ch.closed && verts.length >= 2) {
        var d0x = verts[1].x - verts[0].x, d0y = verts[1].y - verts[0].y;
        var l0 = Math.hypot(d0x, d0y) || 1;
        verts[0] = { x: verts[0].x - (d0x / l0) * 0.4, y: verts[0].y - (d0y / l0) * 0.4 };
        var lastI = verts.length - 1;
        var dLx = verts[lastI].x - verts[lastI - 1].x, dLy = verts[lastI].y - verts[lastI - 1].y;
        var lL = Math.hypot(dLx, dLy) || 1;
        verts[lastI] = { x: verts[lastI].x + (dLx / lL) * 0.4, y: verts[lastI].y + (dLy / lL) * 0.4 };
      }

      var legs = [];
      for (var li = 0; li < verts.length - 1; li++) {
        var dx = verts[li + 1].x - verts[li].x;
        var dy = verts[li + 1].y - verts[li].y;
        var lenCells = Math.hypot(dx, dy);
        legs.push({
          x1: verts[li].x, y1: verts[li].y,
          x2: verts[li + 1].x, y2: verts[li + 1].y,
          ux: dx / (lenCells || 1), uy: dy / (lenCells || 1),
          lenMm: Math.round(lenCells * 250)
        });
      }

      // Walk along legs and split into 6,000 mm bars with max 1 bend and 600 mm overlap
      var legIdx = 0;
      var offsetMm = 0;
      var isFirstInChain = true;
      var safety = 0;
      while (legIdx < legs.length && safety++ < 200) {
        var curLeg = legs[legIdx];
        var rem1 = curLeg.lenMm - offsetMm;
        if (rem1 <= 50) {
          legIdx++;
          offsetMm = 0;
          continue;
        }
        var overlapMm = isFirstInChain ? 0 : 600;
        var barStartPt = {
          x: curLeg.x1 + curLeg.ux * (offsetMm / 250),
          y: curLeg.y1 + curLeg.uy * (offsetMm / 250)
        };

        var barStartSign = (legIdx % 2 === 0) ? 1 : -1;
        if (rem1 >= 6000) {
          // Straight 6,000 mm bar along this wall
          var barEndOffset = offsetMm + 6000;
          var barEndPt = {
            x: curLeg.x1 + curLeg.ux * (barEndOffset / 250),
            y: curLeg.y1 + curLeg.uy * (barEndOffset / 250)
          };
          bars.push({
            id: '#' + (bars.length + 1),
            pts: [barStartPt, barEndPt],
            startSign: barStartSign,
            leg1Mm: 6000, leg2Mm: 0, totalMm: 6000,
            overlapMm: overlapMm,
            cutPlan: 'Okapad 6 000 mm rak' + (overlapMm ? ' (600 mm överlapp på föregående)' : '')
          });
          offsetMm = barEndOffset - 600;
          isFirstInChain = false;
        } else if (legIdx + 1 < legs.length) {
          // Reaches corner at rem1 mm -> max 1 bend into the next leg
          var nextLeg = legs[legIdx + 1];
          var maxAllowed2 = 6000 - rem1;
          var hasLegAfter = (legIdx + 2 < legs.length) || ch.closed;
          var take2 = Math.min(maxAllowed2, nextLeg.lenMm);
          // If the full next leg fits and the wall continues, terminate at the next corner (max 1 bend)
          var cornerPt = { x: curLeg.x2, y: curLeg.y2 };
          var endPt2 = {
            x: nextLeg.x1 + nextLeg.ux * (take2 / 250),
            y: nextLeg.y1 + nextLeg.uy * (take2 / 250)
          };
          var totMm = rem1 + take2;
          var spillMm = 6000 - totMm;
          var desc = (spillMm === 0 ? 'Okapad 6 000 mm' : 'Kapas till ' + totMm.toLocaleString('sv-SE') + ' mm') +
            ' · 1 st 90°-bock vid ' + rem1.toLocaleString('sv-SE') + ' mm → ' + take2.toLocaleString('sv-SE') + ' mm ben' +
            (overlapMm ? ' (600 mm överlapp)' : '');
          bars.push({
            id: '#' + (bars.length + 1),
            pts: [barStartPt, cornerPt, endPt2],
            startSign: barStartSign,
            leg1Mm: rem1, leg2Mm: take2, totalMm: totMm,
            overlapMm: overlapMm,
            cutPlan: desc
          });
          isFirstInChain = false;
          if (take2 >= nextLeg.lenMm && !hasLegAfter) {
            break;
          }
          if (take2 >= 600) {
            legIdx = legIdx + 1;
            offsetMm = Math.max(0, take2 - 600);
            if (take2 >= nextLeg.lenMm) {
              // Corner overlap sits at the end of nextLeg -> next bar starts 600 mm before the corner
              offsetMm = Math.max(0, nextLeg.lenMm - 600);
            }
          } else {
            // Short leg (< 600 mm): overlap 600 mm back into curLeg
            offsetMm = Math.max(0, curLeg.lenMm - (600 - take2));
            if (offsetMm >= curLeg.lenMm) { legIdx++; offsetMm = 0; }
          }
        } else {
          // Final straight leg (open end)
          var endPtLast = { x: curLeg.x2, y: curLeg.y2 };
          bars.push({
            id: '#' + (bars.length + 1),
            pts: [barStartPt, endPtLast],
            startSign: barStartSign,
            leg1Mm: rem1, leg2Mm: 0, totalMm: rem1,
            overlapMm: overlapMm,
            cutPlan: (rem1 >= 5400 ? 'Okapad 6 000 mm' : 'Kapas till ' + rem1.toLocaleString('sv-SE') + ' mm') +
              ' rak (avslut' + (overlapMm ? ', 600 mm överlapp' : '') + ')'
          });
          break;
        }
      }
      // If closed loop: ensure the final bar overlaps at least 600 mm onto the first bar
      if (ch.closed && bars.length > 0 && legs.length > 0) {
        var lastB = bars[bars.length - 1];
        if (lastB.leg2Mm === 0 && lastB.pts.length === 2) {
          // Extend the final bar by 600 mm if it ends exactly at the start
          var firstLeg = legs[0];
          var extra2 = Math.min(600, 6000 - lastB.totalMm);
          if (extra2 > 0) {
            lastB.pts.push({
              x: firstLeg.x1 + firstLeg.ux * (extra2 / 250),
              y: firstLeg.y1 + firstLeg.uy * (extra2 / 250)
            });
            lastB.leg2Mm = extra2;
            lastB.totalMm += extra2;
          }
        }
      }
    }
    cachedRebarBars = bars;
    return bars;
  }

  function buildSegmentBendSvg(bar, isLarge) {
    var b = getBounds();
    var w = 620, h = isLarge ? 340 : 220;
    var padX = isLarge ? 92 : 24;
    var padTop = isLarge ? 58 : 18;
    var padBot = isLarge ? 64 : 18;
    var spanX = Math.max(1, (b.empty ? 1 : b.maxX - b.minX + 1));
    var spanY = Math.max(1, (b.empty ? 1 : b.maxY - b.minY + 1));
    var cellPx = Math.min((w - padX * 2) / spanX, (h - padTop - padBot) / spanY);
    var ox = (w - spanX * cellPx) / 2;
    var oy = padTop + (h - padTop - padBot - spanY * cellPx) / 2;
    function cx2p(cx) { return ox + (cx - b.minX) * cellPx; }
    function cy2p(cy) { return oy + (cy - b.minY) * cellPx; }

    var cls = isLarge ? 'w-full h-auto block' : 'w-40 h-16 block';
    var svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" class="' + cls + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Bockskiss ' + escapeHtml(bar.id) + '">';
    svg += '<rect width="' + w + '" height="' + h + '" rx="6" fill="#f8fafc"/>';

    // 1. Overall pool wall silhouette (outer/inner outline without block subdivisions)
    if (!b.empty) {
      var fillRects = '';
      var edgeLines = '';
      var keysAll = Object.keys(cells);
      for (var ki = 0; ki < keysAll.length; ki++) {
        var c = cells[keysAll[ki]];
        if (!isWallCell(c)) continue;
        var rx = cx2p(c.x), ry = cy2p(c.y);
        fillRects += '<rect x="' + rx.toFixed(1) + '" y="' + ry.toFixed(1) + '" width="' + (cellPx + 0.4).toFixed(1) + '" height="' + (cellPx + 0.4).toFixed(1) + '" fill="#e2e8f0"/>';
        if (!isWallCell(cells[keyOf(c.x, c.y - 1)])) {
          edgeLines += '<line x1="' + rx.toFixed(1) + '" y1="' + ry.toFixed(1) + '" x2="' + (rx + cellPx).toFixed(1) + '" y2="' + ry.toFixed(1) + '"/>';
        }
        if (!isWallCell(cells[keyOf(c.x, c.y + 1)])) {
          edgeLines += '<line x1="' + rx.toFixed(1) + '" y1="' + (ry + cellPx).toFixed(1) + '" x2="' + (rx + cellPx).toFixed(1) + '" y2="' + (ry + cellPx).toFixed(1) + '"/>';
        }
        if (!isWallCell(cells[keyOf(c.x - 1, c.y)])) {
          edgeLines += '<line x1="' + rx.toFixed(1) + '" y1="' + ry.toFixed(1) + '" x2="' + rx.toFixed(1) + '" y2="' + (ry + cellPx).toFixed(1) + '"/>';
        }
        if (!isWallCell(cells[keyOf(c.x + 1, c.y)])) {
          edgeLines += '<line x1="' + (rx + cellPx).toFixed(1) + '" y1="' + ry.toFixed(1) + '" x2="' + (rx + cellPx).toFixed(1) + '" y2="' + (ry + cellPx).toFixed(1) + '"/>';
        }
      }
      svg += '<g>' + fillRects + '</g>';
      svg += '<g stroke="#162e51" stroke-width="' + (isLarge ? '1.8' : '2.4') + '" stroke-linecap="square">' + edgeLines + '</g>';
    }

    // 2. Draw the two rebar tracks for this cutlist entry (bar.pts)
    var pts = bar.pts || [];
    var offPx = cellPx * 0.2;
    var strokeW = isLarge ? 3.5 : 4.5;
    if (pts.length >= 2) {
      function offsetPolyline(polyPts, trackSign) {
        var res = [];
        var baseSign = (bar.startSign || 1) * trackSign;
        for (var pi = 0; pi < polyPts.length; pi++) {
          var pCur = { x: cx2p(polyPts[pi].x), y: cy2p(polyPts[pi].y) };
          if (pi === 0) {
            var pNext = { x: cx2p(polyPts[1].x), y: cy2p(polyPts[1].y) };
            var dx = pNext.x - pCur.x, dy = pNext.y - pCur.y;
            var l = Math.hypot(dx, dy) || 1;
            res.push({ x: pCur.x + (-dy / l) * offPx * baseSign, y: pCur.y + (dx / l) * offPx * baseSign });
          } else if (pi === polyPts.length - 1) {
            var pPrev = { x: cx2p(polyPts[pi - 1].x), y: cy2p(polyPts[pi - 1].y) };
            var dxL = pCur.x - pPrev.x, dyL = pCur.y - pPrev.y;
            var lL = Math.hypot(dxL, dyL) || 1;
            var endSign = (pi % 2 === 1) ? baseSign : -baseSign;
            res.push({ x: pCur.x + (-dyL / lL) * offPx * endSign, y: pCur.y + (dxL / lL) * offPx * endSign });
          } else {
            // Corner: switch slot (outer -> inner / inner -> outer)
            var pP = { x: cx2p(polyPts[pi - 1].x), y: cy2p(polyPts[pi - 1].y) };
            var pN = { x: cx2p(polyPts[pi + 1].x), y: cy2p(polyPts[pi + 1].y) };
            var d1x = pCur.x - pP.x, d1y = pCur.y - pP.y;
            var l1 = Math.hypot(d1x, d1y) || 1;
            var d2x = pN.x - pCur.x, d2y = pN.y - pCur.y;
            var l2 = Math.hypot(d2x, d2y) || 1;
            var n1x = -d1y / l1, n1y = d1x / l1;
            var n2x = -d2y / l2, n2y = d2x / l2;
            var sIn = (pi % 2 === 1) ? baseSign : -baseSign;
            var sOut = -sIn;
            res.push({
              x: pCur.x + (n1x * sIn + n2x * sOut) * offPx,
              y: pCur.y + (n1y * sIn + n2y * sOut) * offPx
            });
          }
        }
        return res;
      }
      function toPathD(arr) {
        if (!arr.length) return '';
        var dStr = 'M ' + arr[0].x.toFixed(1) + ' ' + arr[0].y.toFixed(1);
        for (var ai = 1; ai < arr.length - 1; ai++) {
          var prev = arr[ai - 1];
          var cur = arr[ai];
          var next = arr[ai + 1];
          var dx1 = cur.x - prev.x, dy1 = cur.y - prev.y;
          var dx2 = next.x - cur.x, dy2 = next.y - cur.y;
          var len1 = Math.hypot(dx1, dy1);
          var len2 = Math.hypot(dx2, dy2);
          var r = Math.min(cellPx * 0.48, len1 * 0.42, len2 * 0.42);
          if (r > 0.5 && len1 > 0.5 && len2 > 0.5) {
            var inX = cur.x - (dx1 / len1) * r;
            var inY = cur.y - (dy1 / len1) * r;
            var outX = cur.x + (dx2 / len2) * r;
            var outY = cur.y + (dy2 / len2) * r;
            dStr += ' L ' + inX.toFixed(1) + ' ' + inY.toFixed(1) +
              ' Q ' + cur.x.toFixed(1) + ' ' + cur.y.toFixed(1) + ' ' + outX.toFixed(1) + ' ' + outY.toFixed(1);
          } else {
            dStr += ' L ' + cur.x.toFixed(1) + ' ' + cur.y.toFixed(1);
          }
        }
        if (arr.length > 1) {
          var lastPt = arr[arr.length - 1];
          dStr += ' L ' + lastPt.x.toFixed(1) + ' ' + lastPt.y.toFixed(1);
        }
        return dStr;
      }
      var trackA = offsetPolyline(pts, 1);
      var trackB = offsetPolyline(pts, -1);
      svg += '<path d="' + toPathD(trackA) + '" fill="none" stroke="#0f62fe" stroke-width="' + strokeW + '" stroke-linecap="round" stroke-linejoin="round"/>';
      svg += '<path d="' + toPathD(trackB) + '" fill="none" stroke="#b34d00" stroke-width="' + strokeW + '" stroke-linecap="round" stroke-linejoin="round"/>';

      if (isLarge) {
        var placedBoxes = [];
        // Reserve the rebar's own line segments so dimension badges never overlap rebar
        for (var rbi = 0; rbi < pts.length - 1; rbi++) {
          var rAx = cx2p(pts[rbi].x), rAy = cy2p(pts[rbi].y);
          var rBx = cx2p(pts[rbi + 1].x), rBy = cy2p(pts[rbi + 1].y);
          var padBar = Math.max(10, cellPx * 0.65);
          placedBoxes.push({
            l: Math.min(rAx, rBx) - padBar,
            r: Math.max(rAx, rBx) + padBar,
            t: Math.min(rAy, rBy) - padBar,
            b: Math.max(rAy, rBy) + padBar
          });
        }
        function boxesOverlap(a, b2) {
          return !(a.r < b2.l || a.l > b2.r || a.b < b2.t || a.t > b2.b);
        }
        function drawMeasureTape(pA, pB, pOther, mmVal, bgCol) {
          var ax = cx2p(pA.x), ay = cy2p(pA.y);
          var bx = cx2p(pB.x), by = cy2p(pB.y);
          var lx = bx - ax, ly = by - ay;
          var lenPx = Math.hypot(lx, ly) || 1;
          // Unit normals perpendicular to the segment
          var nx = -ly / lenPx, ny = lx / lenPx;
          // Pick the side away from any adjacent corner leg so dimensions never collide
          if (pOther) {
            var ox2 = cx2p(pOther.x), oy2 = cy2p(pOther.y);
            var refX = (ax + bx) / 2, refY = (ay + by) / 2;
            var toOtherX = ox2 - refX, toOtherY = oy2 - refY;
            if (toOtherX * nx + toOtherY * ny > 0) {
              nx = -nx;
              ny = -ny;
            }
          } else {
            var midX = (ax + bx) / 2, midY = (ay + by) / 2;
            if ((midX - w / 2) * nx + (midY - h / 2) * ny < 0) {
              nx = -nx;
              ny = -ny;
            }
          }
          var txt = mmVal.toLocaleString('sv-SE') + ' mm';
          var pillW = Math.max(66, txt.length * 7.2 + 16);
          var pillH = 19;
          var minClearOff = (Math.abs(nx) * (pillW / 2)) + (Math.abs(ny) * (pillH / 2)) + Math.max(16, cellPx * 0.75);
          var dimOff = Math.max(28, minClearOff);
          var pillX = 0, pillY = 0, candBox = null;
          for (var step = 0; step < 8; step++) {
            var testOff = dimOff + step * 22;
            var dx1 = ax + nx * testOff, dy1 = ay + ny * testOff;
            var dx2 = bx + nx * testOff, dy2 = by + ny * testOff;
            pillX = Math.max(pillW / 2 + 8, Math.min(w - pillW / 2 - 8, (dx1 + dx2) / 2));
            pillY = Math.max(pillH / 2 + 6, Math.min(h - 32 - pillH / 2, (dy1 + dy2) / 2));
            candBox = { l: pillX - pillW / 2 - 4, r: pillX + pillW / 2 + 4, t: pillY - pillH / 2 - 4, b: pillY + pillH / 2 + 4 };
            var hitAny = false;
            for (var bi = 0; bi < placedBoxes.length; bi++) {
              if (boxesOverlap(candBox, placedBoxes[bi])) { hitAny = true; break; }
            }
            if (!hitAny) {
              dimOff = testOff;
              break;
            }
            if (step === 7) dimOff = testOff;
          }
          placedBoxes.push(candBox);

          var ex1 = ax + nx * dimOff, ey1 = ay + ny * dimOff;
          var ex2 = bx + nx * dimOff, ey2 = by + ny * dimOff;
          // Start and end point markers (matching the measure tape style)
          svg += '<circle cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="3" fill="' + bgCol + '"/>';
          svg += '<circle cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="3" fill="' + bgCol + '"/>';
          // Dashed extension lines to the dimension line
          svg += '<line x1="' + ax.toFixed(1) + '" y1="' + ay.toFixed(1) + '" x2="' + ex1.toFixed(1) + '" y2="' + ey1.toFixed(1) + '" stroke="#334155" stroke-width="1.2" stroke-dasharray="4,3"/>';
          svg += '<line x1="' + bx.toFixed(1) + '" y1="' + by.toFixed(1) + '" x2="' + ex2.toFixed(1) + '" y2="' + ey2.toFixed(1) + '" stroke="#334155" stroke-width="1.2" stroke-dasharray="4,3"/>';
          // Solid dimension line
          svg += '<line x1="' + ex1.toFixed(1) + '" y1="' + ey1.toFixed(1) + '" x2="' + ex2.toFixed(1) + '" y2="' + ey2.toFixed(1) + '" stroke="#0b0c0c" stroke-width="1.5"/>';
          // End ticks on the dimension line
          var tx = lx / lenPx, ty = ly / lenPx;
          svg += '<line x1="' + (ex1 - nx * 4).toFixed(1) + '" y1="' + (ey1 - ny * 4).toFixed(1) + '" x2="' + (ex1 + nx * 4).toFixed(1) + '" y2="' + (ey1 + ny * 4).toFixed(1) + '" stroke="#0b0c0c" stroke-width="1.6"/>';
          svg += '<line x1="' + (ex2 - nx * 4).toFixed(1) + '" y1="' + (ey2 - ny * 4).toFixed(1) + '" x2="' + (ex2 + nx * 4).toFixed(1) + '" y2="' + (ey2 + ny * 4).toFixed(1) + '" stroke="#0b0c0c" stroke-width="1.6"/>';
          // Dimension badge
          svg += '<rect x="' + (pillX - pillW / 2).toFixed(1) + '" y="' + (pillY - pillH / 2).toFixed(1) + '" width="' + pillW.toFixed(1) + '" height="' + pillH + '" rx="4" fill="' + bgCol + '"/>';
          svg += '<text x="' + pillX.toFixed(1) + '" y="' + (pillY + 4).toFixed(1) + '" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="10.5" font-weight="700" fill="#ffffff">' + txt + '</text>';
        }
        drawMeasureTape(pts[0], pts[1], pts.length >= 3 ? pts[2] : null, bar.leg1Mm, '#0b0c0c');
        if (pts.length >= 3 && bar.leg2Mm > 0) {
          drawMeasureTape(pts[1], pts[2], pts[0], bar.leg2Mm, '#1e3a8a');
        }
        var footerTxt = bar.leg2Mm > 0
          ? ('Total längd ' + bar.totalMm.toLocaleString('sv-SE') + ' mm · 90° bock vid ' + bar.leg1Mm.toLocaleString('sv-SE') + ' mm → ' + bar.leg2Mm.toLocaleString('sv-SE') + ' mm hörnben')
          : ('Rak sträcka ' + bar.totalMm.toLocaleString('sv-SE') + ' mm' + (bar.overlapMm ? ' (inkl. 600 mm överlapp)' : ''));
        svg += '<text x="' + (w / 2) + '" y="' + (h - 14) + '" text-anchor="middle" font-family="Public Sans, sans-serif" font-size="12" font-weight="700" fill="#162e51">' + footerTxt + '</text>';
      }
    }

    svg += '</svg>';
    return svg;
  }

  var bendModalBars = [];
  var bendModalIndex = 0;
  var bendModalFadeTimer = null;

  function renderBendModalAt(idx, animateFade) {
    var modal = document.getElementById('d2-bend-modal');
    if (!modal || !bendModalBars.length) return;
    if (bendModalFadeTimer) {
      clearTimeout(bendModalFadeTimer);
      bendModalFadeTimer = null;
    }
    bendModalIndex = Math.max(0, Math.min(bendModalBars.length - 1, idx));
    var bar = bendModalBars[bendModalIndex];
    var svgWrap = document.getElementById('d2-bend-modal-svg');
    var applyContent = function () {
      document.getElementById('d2-bend-modal-sub').textContent = 'Järn ' + bar.id + ' · ' + (bar.totalMm / 1000).toFixed(2).replace('.', ',') + ' m (2 spår/skift)';
      document.getElementById('d2-bend-modal-title').textContent = 'Kap- & bockskiss för ' + bar.id;
      svgWrap.innerHTML = buildSegmentBendSvg(bar, true);
      document.getElementById('d2-bend-modal-desc').textContent = bar.cutPlan || '';
      var counterEl = document.getElementById('d2-bend-modal-counter');
      if (counterEl) counterEl.textContent = (bendModalIndex + 1) + ' / ' + bendModalBars.length;
      var prevBtn = document.getElementById('d2-bend-modal-prev');
      var nextBtn = document.getElementById('d2-bend-modal-next');
      if (prevBtn) prevBtn.disabled = bendModalIndex <= 0;
      if (nextBtn) nextBtn.disabled = bendModalIndex >= bendModalBars.length - 1;
    };
    if (animateFade && svgWrap) {
      svgWrap.style.opacity = '0';
      svgWrap.style.transform = 'scale(0.985)';
      bendModalFadeTimer = setTimeout(function () {
        bendModalFadeTimer = null;
        applyContent();
        void svgWrap.offsetWidth;
        svgWrap.style.opacity = '1';
        svgWrap.style.transform = 'scale(1)';
      }, 115);
    } else {
      if (svgWrap) {
        svgWrap.style.opacity = '1';
        svgWrap.style.transform = 'scale(1)';
      }
      applyContent();
    }
    modal.classList.remove('hidden');
  }

  function buildBJarnBendSvg(isLarge, bPerRod) {
    if (!isLarge) {
      return '<svg viewBox="0 0 160 64" class="w-40 h-16 block" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="B-järn L-bock Ø12 mm i skala 1:1">' +
        '<rect width="160" height="64" rx="4" fill="#f8fafc"/>' +
        '<rect x="28" y="40" width="112" height="16" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1.2"/>' +
        '<line x1="34" y1="47" x2="134" y2="47" stroke="#64748b" stroke-width="1.4" stroke-dasharray="4 3"/>' +
        '<path d="M 40 10 L 40 41 Q 40 46 45 46 L 67 46" fill="none" stroke="#b34d00" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<text x="50" y="24" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="700" fill="#b34d00">800 mm</text>' +
        '<text x="74" y="36" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="700" fill="#162e51">600 mm (R64)</text>' +
        '</svg>';
    }
    return '<svg viewBox="0 0 560 315" class="w-full h-auto block" style="max-height:60vh" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Detaljerad bockskiss B-järn Ø12 mm i skala 1:1">' +
      '<rect width="560" height="315" rx="6" fill="#f8fafc"/>' +
      '<rect x="129" y="206" width="320" height="36" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>' +
      '<line x1="138" y1="230" x2="438" y2="230" stroke="#64748b" stroke-width="2.5" stroke-dasharray="9 5"/>' +
      '<path d="M 160 28 L 160 212 Q 160 228 176 228 L 310 228" fill="none" stroke="#b34d00" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<line x1="129" y1="186" x2="160" y2="186" stroke="#0f62fe" stroke-width="2"/>' +
      '<line x1="129" y1="178" x2="129" y2="206" stroke="#0f62fe" stroke-width="1.5"/>' +
      '<text x="120" y="190" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="700" fill="#0f62fe">125 mm</text>' +
      '<text x="178" y="68" font-family="IBM Plex Mono, monospace" font-size="15" font-weight="700" fill="#b34d00">800 mm uppstick</text>' +
      '<text x="178" y="90" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="700" fill="#162e51">Bockradie R64 mm</text>' +
      '<text x="182" y="192" font-family="IBM Plex Mono, monospace" font-size="14" font-weight="700" fill="#b34d00">600 mm fot (totalt 1 400 mm/st)</text>' +
      '<text x="280" y="264" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="12" font-weight="700" fill="#475569">Najas i armeringsnät (c/c 250 mm)</text>' +
      '<text x="280" y="294" text-anchor="middle" font-family="Public Sans, sans-serif" font-size="14" font-weight="700" fill="#162e51">Kapning: ' + (bPerRod || 4) + ' st à 1 400 mm per 6 000 mm stång (Ø12 mm)</text>' +
      '</svg>';
  }

  function openBJarnBendModal(bPerRod, totalBIrons, bRods6m, bFactor) {
    var modal = document.getElementById('d2-bend-modal');
    if (!modal) return;
    var subEl = document.getElementById('d2-bend-modal-sub');
    var titleEl = document.getElementById('d2-bend-modal-title');
    var svgWrap = document.getElementById('d2-bend-modal-svg');
    var descEl = document.getElementById('d2-bend-modal-desc');
    var counterEl = document.getElementById('d2-bend-modal-counter');
    var prevBtn = document.getElementById('d2-bend-modal-prev');
    var nextBtn = document.getElementById('d2-bend-modal-next');
    if (subEl) subEl.textContent = 'Platta · Kap- & bockskiss';
    if (titleEl) titleEl.textContent = 'B-järn (Ø12 mm L-bock)';
    if (counterEl) counterEl.textContent = '1 / 1';
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
    if (svgWrap) {
      svgWrap.style.opacity = '1';
      svgWrap.style.transform = 'scale(1)';
      svgWrap.innerHTML = buildBJarnBendSvg(true, bPerRod);
    }
    if (descEl) {
      descEl.textContent = 'Totalt ' + totalBIrons + ' st (' + bFactor + ' st/blockfack) = ' + bRods6m + ' st 6 m-stänger (' + bPerRod + ' st/stång). Placeras 125 mm från plattkant, c/c 250 mm.';
    }
    modal.classList.remove('hidden');
  }

  function openBendModal(idx) {
    renderBendModalAt(typeof idx === 'number' ? idx : 0, false);
  }

  function buildRebarBarWorldTracks(bar, rY) {
    if (!bar || !bar.pts || bar.pts.length < 2 || !three.centerOffset) return null;
    var off = 0.05;
    function toWorldXZ(pt) {
      return {
        x: (pt.x - 0.5) * CELL_M - three.centerOffset.x,
        z: (pt.y - 0.5) * CELL_M - three.centerOffset.z
      };
    }
    function offsetWorldPolyline(polyPts, trackSign) {
      var res = [];
      var baseSign = (bar.startSign || 1) * trackSign;
      for (var pi = 0; pi < polyPts.length; pi++) {
        var pCur = toWorldXZ(polyPts[pi]);
        if (pi === 0) {
          var pNext = toWorldXZ(polyPts[1]);
          var dx = pNext.x - pCur.x, dz = pNext.z - pCur.z;
          var l = Math.hypot(dx, dz) || 1;
          res.push(new THREE.Vector3(pCur.x + (-dz / l) * off * baseSign, rY, pCur.z + (dx / l) * off * baseSign));
        } else if (pi === polyPts.length - 1) {
          var pPrev = toWorldXZ(polyPts[pi - 1]);
          var dxL = pCur.x - pPrev.x, dzL = pCur.z - pPrev.z;
          var lL = Math.hypot(dxL, dzL) || 1;
          var endSign = (pi % 2 === 1) ? baseSign : -baseSign;
          res.push(new THREE.Vector3(pCur.x + (-dzL / lL) * off * endSign, rY, pCur.z + (dxL / lL) * off * endSign));
        } else {
          var pP = toWorldXZ(polyPts[pi - 1]);
          var pN = toWorldXZ(polyPts[pi + 1]);
          var d1x = pCur.x - pP.x, d1z = pCur.z - pP.z;
          var l1 = Math.hypot(d1x, d1z) || 1;
          var d2x = pN.x - pCur.x, d2z = pN.z - pCur.z;
          var l2 = Math.hypot(d2x, d2z) || 1;
          var n1x = -d1z / l1, n1z = d1x / l1;
          var n2x = -d2z / l2, n2z = d2x / l2;
          var sIn = (pi % 2 === 1) ? baseSign : -baseSign;
          var sOut = -sIn;
          res.push(new THREE.Vector3(
            pCur.x + (n1x * sIn + n2x * sOut) * off,
            rY,
            pCur.z + (n1z * sIn + n2z * sOut) * off
          ));
        }
      }
      if (res.length < 3) return res;
      var out = [res[0]];
      for (var ri = 1; ri < res.length - 1; ri++) {
        var prev = res[ri - 1], cur = res[ri], next = res[ri + 1];
        var d1 = new THREE.Vector3().subVectors(cur, prev);
        var d2 = new THREE.Vector3().subVectors(next, cur);
        var rad = Math.min(0.055, d1.length() * 0.4, d2.length() * 0.4);
        if (rad < 0.005) { out.push(cur); continue; }
        var pIn = cur.clone().addScaledVector(d1.normalize(), -rad);
        var pOut = cur.clone().addScaledVector(d2.normalize(), rad);
        var segPts = new THREE.QuadraticBezierCurve3(pIn, cur, pOut).getPoints(6);
        for (var bi = 0; bi < segPts.length; bi++) out.push(segPts[bi]);
      }
      out.push(res[res.length - 1]);
      return out;
    }
    return {
      trackA: offsetWorldPolyline(bar.pts, 1),
      trackB: offsetWorldPolyline(bar.pts, -1)
    };
  }

  function scrollToCutlistRow(barIdx) {
    var tbody = document.getElementById('d2-cutlist-body');
    if (!tbody) return;
    var rows = tbody.querySelectorAll('tr');
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.remove('bg-amber-100', 'ring-2', 'ring-inset', 'ring-amber-500');
    }
    var target = tbody.querySelector('tr[data-bar-idx="' + barIdx + '"]');
    if (target) {
      target.classList.add('bg-amber-100', 'ring-2', 'ring-inset', 'ring-amber-500');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function renderStats() {
    var keys = Object.keys(cells);
    var cellCount = keys.length;
    var rw = document.getElementById('d2-results-wrap');
    if (rw) rw.classList.toggle('hidden', !hasActiveDrawing || cellCount === 0);
    if (typeof syncToolButtons === 'function') syncToolButtons();
    var courses = Math.round(heightM / 0.25);
    var wallCells = 0;
    var wallCellCourses = 0;
    var stairCellCourses = 0;
    var wallConcrete = 0;

    var skimmers = 0, inlets = 0, lights = 0, jets = 0, stairs = 0;
    for (var i = 0; i < keys.length; i++) {
      var cItem = cells[keys[i]];
      var f = cItem.fixture;
      if (f === 'skimmer') skimmers++;
      else if (f === 'inlet') inlets++;
      else if (f === 'light') lights++;
      else if (f === 'jetstream') jets++;
      else if (f === 'stairs') stairs++;

      if (f === 'stairs') {
        var sc = Math.max(1, Math.min(courses, Number(cItem.stairCourses) || 1));
        stairCellCourses += sc;
        wallConcrete += 0.25 * 0.15 * (sc * 0.25);
      } else {
        wallCells++;
        var wcCnt = typeof cItem.courseMask === 'number' ? countMaskBits(getCellCourseMask(cItem, courses)) : courses;
        wallCellCourses += wcCnt;
        wallConcrete += 0.25 * 0.15 * (wcCnt * 0.25);
      }
    }

    var totalCellCourses = wallCellCourses + stairCellCourses;
    var wholeBlocks = Math.ceil(totalCellCourses / 4);
    var blocksPerCourse = Math.ceil(wallCells / 4);

    var bFactor = heightM > 1.501 ? 2 : 1;
    var totalBIrons = wallCells * bFactor;
    var bPerRod = heightM > 1.501 ? 3 : 4; // ~1,4 m vid 1,5 m (4 st/6 m) · ~1,75–2,0 m vid högre pool (3 st/6 m)
    var bRods6m = Math.ceil(totalBIrons / bPerRod);

    var segments = analyzeWallSegments();
    var plannedBars = planRebarBars();
    var totalRebarMm = 0;
    for (var pb = 0; pb < plannedBars.length; pb++) {
      totalRebarMm += plannedBars[pb].totalMm;
    }
    var wallLengthM = wallCells * 0.25;
    var baseRebarPerCourseM = wallLengthM * 2;
    var totalRebarM = (totalRebarMm / 1000) * 2 * courses;
    var totalWallRods = Math.ceil(totalRebarM / 6);
    var planBox = document.getElementById('d2-rebar-plan');
    if (planBox) {
      if (plannedBars.length === 0) {
        planBox.innerHTML = 'Rita eller välj en pooldimension ovan för att beräkna exakt materialåtgång och bockningsordning.';
      } else {
        var totalOrderedM = totalWallRods * 6;
        var baseTotalM = baseRebarPerCourseM * courses;
        var totalOverlapM = Math.max(0, totalRebarM - baseTotalM);
        planBox.innerHTML =
          '<div class="font-bold text-[#162e51] mb-1.5">Sammanfattning av skiftarmering (' + totalWallRods + ' st à 6 000 mm Ø10 mm · ' + courses + ' skift)</div>' +
          '<ul class="list-disc pl-5 space-y-1 text-xs sm:text-sm">' +
          '<li><strong>Verklig stållängd:</strong> ' + baseTotalM.toFixed(1).replace('.', ',') + ' m grundlängd (' + wallLengthM.toFixed(1).replace('.', ',') + ' m × 2 spår × ' + courses + ' skift) + ' + totalOverlapM.toFixed(1).replace('.', ',') + ' m för 600 mm skarvöverlapp = <strong>' + totalRebarM.toFixed(1).replace('.', ',') + ' m</strong> (' + totalWallRods + ' st 6 m-stänger = ' + totalOrderedM + ' m).</li>' +
          '<li><strong>Max 1 bockning per järn &amp; 600 mm överlapp:</strong> ' + plannedBars.length + ' st järnlägen per spår och skift — inga onödiga dubbelöverlapp runt hörn.</li>' +
          '<li><strong>Korsande hörn:</strong> I varje hörn byter järnen spår (ytterspår → innerspår och innerspår → ytterspår).</li>' +
          '</ul>';
      }
    }

    document.getElementById('d2-kpi-cells').textContent = wholeBlocks + ' st block';
    document.getElementById('d2-kpi-blocks').textContent = stairCellCourses > 0
      ? (blocksPerCourse + ' st/skift × ' + courses + ' skift + ' + Math.ceil(stairCellCourses / 4) + ' trappblock')
      : (blocksPerCourse + ' st/skift × ' + courses + ' skift');
    document.getElementById('d2-kpi-birons').innerHTML = totalBIrons + ' st <span style="font-size:0.85rem;font-weight:600;color:#64748b;white-space:nowrap;">(' + bRods6m + ' stänger)</span>';
    document.getElementById('d2-kpi-birons-sub').textContent = bFactor + ' st/25 cm · ' + bPerRod + ' st per 6 m-stång';
    document.getElementById('d2-kpi-wallrods').textContent = totalWallRods + ' stänger';
    document.getElementById('d2-kpi-wallrods-sub').textContent = baseRebarPerCourseM.toFixed(1).replace('.', ',') + ' m/skift × ' + courses + ' skift + överlapp (' + Math.round(totalRebarM) + ' m)';
    var fixEl = document.getElementById('d2-kpi-fixtures');
    if (fixEl) {
      var fixItems = [
        { key: 'skimmer', label: 'Bräddavlopp', count: Math.ceil(skimmers / 2) },
        { key: 'inlet', label: 'Inlopp', count: inlets },
        { key: 'light', label: 'Lampa', count: lights },
        { key: 'jetstream', label: 'Jetstream', count: jets },
        { key: 'stairs', label: 'Trappa', count: stairsItems.length + stairs }
      ];
      var fixTotal = 0;
      var fixHtml = '';
      for (var fi = 0; fi < fixItems.length; fi++) {
        var fItem = fixItems[fi];
        fixTotal += fItem.count;
        var fBtnSvg = document.querySelector('[data-tool="' + fItem.key + '"] svg');
        var fIcon = fBtnSvg ? fBtnSvg.outerHTML.replace(/class="[^"]*"/, 'class="w-3 h-3 shrink-0"') : '';
        fixHtml += '<span class="d2-fixture-chip' + (fItem.count === 0 ? ' is-zero' : '') + '">' + fIcon +
          '<span class="d2-fixture-count">' + fItem.count + '</span> ' + escapeHtml(fItem.label) + '</span>';
      }
      var fixTotalEl = document.getElementById('d2-kpi-fixtures-total');
      if (fixTotalEl) fixTotalEl.textContent = fixTotal + ' st';
      fixEl.innerHTML = fixHtml;
    }

    // Slab concrete (C30/37 S4), wall concrete (S5, 150 mm core), and rebar mesh (+15% overlap)
    var slabEl = document.getElementById('d2-kpi-slab');
    if (slabEl) {
      var slabConcrete = 0;
      var meshArea = 0;
      var formDesc = '0,00 × 0,00 m (12 cm platta)';
      if (cellCount > 0) {
        var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (var kIdx = 0; kIdx < keys.length; kIdx++) {
          var cObj = cells[keys[kIdx]];
          if (cObj.x < minX) minX = cObj.x;
          if (cObj.x > maxX) maxX = cObj.x;
          if (cObj.y < minY) minY = cObj.y;
          if (cObj.y > maxY) maxY = cObj.y;
        }
        var formL = (maxX - minX + 1) * 0.25;
        var formW = (maxY - minY + 1) * 0.25;
        var formArea = formL * formW;
        slabConcrete = formArea * 0.12;
        meshArea = formArea * 1.15;
        formDesc = formL.toFixed(2).replace('.', ',') + ' × ' + formW.toFixed(2).replace('.', ',') + ' m form';
      }
      slabEl.textContent = slabConcrete.toFixed(2).replace('.', ',') + ' m³';
      document.getElementById('d2-kpi-slab-sub').textContent = 'C30/37 S4 · ' + formDesc;
      document.getElementById('d2-kpi-wallconcrete').textContent = wallConcrete.toFixed(2).replace('.', ',') + ' m³';
      document.getElementById('d2-kpi-wallconcrete-sub').textContent = 'S5 pumpbetong (150 mm kärna) · Totalt ' + (slabConcrete + wallConcrete).toFixed(2).replace('.', ',') + ' m³';
      document.getElementById('d2-kpi-mesh').textContent = Math.ceil(meshArea) + ' m²';
      document.getElementById('d2-kpi-mesh-sub').textContent = 'Inkl. 15 % överlapp (platta)';
    }

    var bTbody = document.getElementById('d2-bjarn-cutlist-body');
    if (bTbody) {
      bTbody.innerHTML = '';
      if (totalBIrons === 0) {
        bTbody.innerHTML = '<tr><td colspan="6" class="px-3.5 py-3 text-slate-500">Placera väggblock på rutnätet för att beräkna antal B-järn.</td></tr>';
      } else {
        var bTotalOrderedM = bRods6m * 6;
        var bTr = document.createElement('tr');
        bTr.className = 'group cursor-pointer hover:bg-blue-50 transition-colors';
        bTr.title = 'Klicka på raden för att förstora bockskiss';
        bTr.innerHTML =
          '<td class="px-3.5 py-3 border-b border-slate-200 font-bold text-[#162e51]">B-järn (Ø12 mm L-bock)</td>' +
          '<td class="px-3.5 py-3 border-b border-slate-200"><strong>1 400 mm</strong> (800 mm uppstick + 600 mm fot, R64 mm)</td>' +
          '<td class="px-3.5 py-3 border-b border-slate-200 font-mono font-bold">' + totalBIrons + ' st <span class="text-xs font-normal text-slate-500">(' + bFactor + ' st/blockfack)</span></td>' +
          '<td class="px-3.5 py-3 border-b border-slate-200 font-mono font-bold text-[#0f62fe]">' + bRods6m + ' st <span class="text-xs font-normal text-slate-600">(' + bTotalOrderedM + ' m · ' + bPerRod + ' st/stång)</span></td>' +
          '<td class="px-3.5 py-3 border-b border-slate-200 text-xs text-slate-700">125 mm från plattkant, c/c 250 mm (najas i nät)</td>' +
          '<td class="px-3.5 py-2 border-b border-slate-200"><div class="border border-slate-300 rounded bg-white p-1 inline-block group-hover:border-[#0f62fe] group-hover:shadow-sm transition-all">' + buildBJarnBendSvg(false, bPerRod) + '</div></td>';
        bTr.addEventListener('click', function () {
          openBJarnBendModal(bPerRod, totalBIrons, bRods6m, bFactor);
        });
        bTbody.appendChild(bTr);
      }
    }

    var tbody = document.getElementById('d2-cutlist-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    bendModalBars = plannedBars.slice();
    if (plannedBars.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="px-3.5 py-3 text-slate-500">Placera väggblock på rutnätet för att beräkna kap- och bocklista.</td></tr>';
    } else {
      for (var j = 0; j < plannedBars.length; j++) {
        (function (bar, barIdx) {
          var barM = bar.totalMm / 1000;
          var barCountTotal = courses * 2;
          var barPerCourseM = barM * 2;
          var barTotalM = barPerCourseM * courses;
          var tr = document.createElement('tr');
          tr.setAttribute('data-bar-idx', String(barIdx));
          tr.className = 'group cursor-pointer hover:bg-blue-50 transition-colors';
          tr.title = 'Klicka på raden för att förstora bockskiss';
          tr.innerHTML =
            '<td class="px-3.5 py-2.5 border-b border-slate-200"><strong>Järn ' + bar.id + '</strong></td>' +
            '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + barM.toFixed(2).replace('.', ',') + ' m</td>' +
            '<td class="px-3.5 py-2.5 border-b border-slate-200 font-mono font-bold">' + barCountTotal + ' st</td>' +
            '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col">' + barPerCourseM.toFixed(1).replace('.', ',') + ' m/skift</td>' +
            '<td class="px-3.5 py-2.5 border-b border-slate-200 num-col"><strong>' + barTotalM.toFixed(1).replace('.', ',') + ' m</strong></td>' +
            '<td class="px-3.5 py-2.5 border-b border-slate-200">' + bar.cutPlan + '</td>' +
            '<td class="px-3.5 py-2 border-b border-slate-200"><div class="border border-slate-300 rounded bg-white p-1 inline-block group-hover:border-[#0f62fe] group-hover:shadow-sm transition-all">' + buildSegmentBendSvg(bar, false) + '</div></td>';
          tr.addEventListener('click', function () {
            openBendModal(barIdx);
          });
          tbody.appendChild(tr);
        })(plannedBars[j], j);
      }
    }

    var rulesOverlay = document.getElementById('d2-rules-overlay');
    var rulesPill = document.getElementById('d2-rules-pill');
    var rulesPopover = document.getElementById('d2-rules-popover');
    var rulesList = document.getElementById('d2-rules-list');
    if (rulesOverlay && rulesPill && rulesList && window.AIPoolRules) {
      var allIssues = window.AIPoolRules.validatePlacement(cells, selectedModels);
      var errCount = 0;
      var warnCount = 0;
      for (var r = 0; r < allIssues.length; r++) {
        if (allIssues[r].level === 'error') errCount++;
        else if (allIssues[r].level === 'warn') warnCount++;
      }
      if (allIssues.length === 0) {
        rulesOverlay.classList.add('hidden');
        if (rulesPopover) rulesPopover.classList.remove('is-open');
      } else {
        rulesOverlay.classList.remove('hidden');
        rulesPill.removeAttribute('data-tooltip');
        if (errCount > 0) {
          rulesPill.style.backgroundColor = '#dc2626';
          rulesPill.style.border = '2px solid #991b1b';
          rulesPill.style.color = '#ffffff';
          rulesPill.textContent = String(errCount + warnCount);
          rulesPill.style.setProperty('--aipool-rules-pulse-color', 'rgba(220, 38, 38, 0.55)');
          rulesPill.classList.add('aipool-rules-pulse');
        } else if (warnCount > 0) {
          rulesPill.style.backgroundColor = '#f59e0b';
          rulesPill.style.border = '2px solid #b45309';
          rulesPill.style.color = '#ffffff';
          rulesPill.textContent = String(warnCount);
          rulesPill.style.setProperty('--aipool-rules-pulse-color', 'rgba(245, 158, 11, 0.55)');
          rulesPill.classList.add('aipool-rules-pulse');
        } else {
          rulesPill.style.backgroundColor = '#059669';
          rulesPill.style.border = '2px solid #047857';
          rulesPill.style.color = '#ffffff';
          rulesPill.textContent = '✓';
          rulesPill.classList.remove('aipool-rules-pulse');
        }
        var levelOrder = { error: 0, warn: 1, ok: 2 };
        var sortedIssues = allIssues.slice().sort(function (a, b) {
          var ra = Object.prototype.hasOwnProperty.call(levelOrder, a.level) ? levelOrder[a.level] : 3;
          var rb = Object.prototype.hasOwnProperty.call(levelOrder, b.level) ? levelOrder[b.level] : 3;
          return ra - rb;
        });
        rulesList.innerHTML = '';
        for (var ai = 0; ai < sortedIssues.length; ai++) {
          var iss = sortedIssues[ai];
          var cls = iss.level === 'error'
            ? 'bg-red-50 border-l-4 border-red-600 text-red-950'
            : iss.level === 'warn'
              ? 'bg-amber-50 border-l-4 border-amber-500 text-amber-950'
              : iss.level === 'ok'
                ? 'bg-emerald-50 border-l-4 border-emerald-600 text-emerald-950'
                : 'bg-slate-50 border-l-4 border-slate-400 text-slate-800';
          var div = document.createElement('div');
          div.className = 'p-2.5 rounded-r text-xs ' + cls;
          div.innerHTML = '<strong>' + escapeHtml(iss.title) + ':</strong> ' + escapeHtml(iss.detail);
          rulesList.appendChild(div);
        }
      }
    }

    var selCount = Object.keys(selectedKeys).length;
    var delSelBtn = document.getElementById('d2-delete-selected');
    var clrSelBtn = document.getElementById('d2-clear-selected');
    if (delSelBtn && clrSelBtn) {
      if (selCount > 0) {
        delSelBtn.textContent = 'Radera markerade (' + selCount + ')';
        delSelBtn.classList.remove('hidden');
        clrSelBtn.classList.remove('hidden');
      } else {
        delSelBtn.classList.add('hidden');
        clrSelBtn.classList.add('hidden');
      }
    }

    if (typeof renderObjectsDrawer === 'function') renderObjectsDrawer();
  }

  /* ---------- 3D WebGL Scene (shared across 2D Top, 2D Side & 3D Perspective) ---------- */
  function isCellFrontOnSide(cell, sIdx) {
    var keys = Object.keys(cells);
    for (var i = 0; i < keys.length; i++) {
      var other = cells[keys[i]];
      if (sIdx === 0 && other.x === cell.x && other.y > cell.y) return false;
      if (sIdx === 1 && other.y === cell.y && other.x > cell.x) return false;
      if (sIdx === 2 && other.x === cell.x && other.y < cell.y) return false;
      if (sIdx === 3 && other.y === cell.y && other.x < cell.x) return false;
    }
    return true;
  }

  function cellToWorld(cx, cy) {
    return {
      x: cx * CELL_M - three.centerOffset.x,
      z: cy * CELL_M - three.centerOffset.z
    };
  }

  function worldToCell(wx, wz) {
    return {
      x: Math.round((wx + three.centerOffset.x) / CELL_M),
      y: Math.round((wz + three.centerOffset.z) / CELL_M)
    };
  }

  function worldToCorner(wx, wz) {
    return {
      x: Math.round((wx + three.centerOffset.x) / CELL_M + 0.5),
      y: Math.round((wz + three.centerOffset.z) / CELL_M + 0.5)
    };
  }

  function cornerToWorld(kx, ky) {
    return {
      x: (kx - 0.5) * CELL_M - three.centerOffset.x,
      z: (ky - 0.5) * CELL_M - three.centerOffset.z
    };
  }

  function getCurrentCameraAzimuth() {
    if (three.initialized && three.camera && three.controls) {
      var pos = three.anim ? three.anim.toPos : three.camera.position;
      var tgt = three.anim ? three.anim.toTarget : three.controls.target;
      var dx = pos.x - tgt.x;
      var dz = pos.z - tgt.z;
      if (Math.hypot(dx, dz) > 0.001) {
        return Math.atan2(dx, dz);
      }
      if (typeof three.camera.updateMatrixWorld === 'function') three.camera.updateMatrixWorld();
      var me = three.camera.matrixWorld && three.camera.matrixWorld.elements;
      if (me && me.length >= 11) {
        var bx = -me[4];
        var bz = -me[6];
        if (Math.hypot(bx, bz) > 0.05) return Math.atan2(bx, bz);
      }
    }
    return cameraYawRad;
  }

  function getCameraPose(mode, keepTargetXZ) {
    var courses = Math.round(heightM / 0.25);
    var topY = courses * CELL_M;
    var midY = topY / 2;
    var b3 = getBounds();
    var asp = (three.initialized && three.camera && three.camera.aspect > 0) ? three.camera.aspect : 1.5;
    var lenM = !b3.empty ? (b3.maxX - b3.minX + 1) * CELL_M : 8;
    var widM = !b3.empty ? (b3.maxY - b3.minY + 1) * CELL_M : 4;
    var tx = (keepTargetXZ && three.initialized && three.controls) ? three.controls.target.x : 0;
    var tz = (keepTargetXZ && three.initialized && three.controls) ? three.controls.target.z : 0;

    if (mode === 'top') {
      var tAng = cameraYawRad;
      var topHorizM = (Math.abs(Math.sin(tAng)) > 0.5) ? widM : lenM;
      var topVertM = (Math.abs(Math.sin(tAng)) > 0.5) ? lenM : widM;
      var reqVTop = Math.max(topVertM * 1.25, (topHorizM * 1.22) / Math.max(0.4, asp));
      var topDist = Math.max(190, (reqVTop * 0.5) / Math.tan(THREE.MathUtils.degToRad(3 / 2)));
      return {
        pos: new THREE.Vector3(tx + Math.sin(tAng) * 0.25, topDist, tz + Math.cos(tAng) * 0.25),
        target: new THREE.Vector3(tx, topY * 0.5, tz),
        fov: 3
      };
    }
    if (mode === 'side') {
      var sideSpanM = (sideIndex === 1 || sideIndex === 3) ? widM : lenM;
      var reqVS = Math.max(topY * 2.2, (sideSpanM * 1.22) / Math.max(0.4, asp));
      var dist = Math.max(157, (reqVS * 0.5) / Math.tan(THREE.MathUtils.degToRad(3 / 2)));
      var sx = sideIndex === 1 ? dist : sideIndex === 3 ? -dist : 0;
      var sz = sideIndex === 0 ? dist : sideIndex === 2 ? -dist : 0;
      return {
        pos: new THREE.Vector3(tx + sx, midY, tz + sz),
        target: new THREE.Vector3(tx, midY, tz),
        fov: 3
      };
    }
    var pAng = cameraYawRad;
    var targetDist = 16.4;
    if (!b3.empty) {
      var diag = Math.hypot(lenM, widM);
      var minFitDist = Math.max(14, (diag * 0.72) / Math.tan(THREE.MathUtils.degToRad(45 / 2)) / Math.min(1, asp));
      if (keepTargetXZ && three.initialized && three.camera && three.controls) {
        var curD = three.camera.position.distanceTo(three.controls.target);
        var curH = curD * Math.tan(THREE.MathUtils.degToRad(three.camera.fov / 2));
        var sameScaleDist = curH / Math.tan(THREE.MathUtils.degToRad(45 / 2));
        targetDist = Math.max(sameScaleDist, minFitDist);
      } else {
        targetDist = Math.max(16.4, minFitDist);
      }
    }
    var pRad = targetDist * 0.866;
    var pY = midY + targetDist * 0.5;
    return {
      pos: new THREE.Vector3(tx + Math.sin(pAng) * pRad, pY, tz + Math.cos(pAng) * pRad),
      target: new THREE.Vector3(tx, midY, tz),
      fov: 45
    };
  }

  function animateToMode(mode, instant, keepTargetXZ) {
    if (!three.initialized) return;
    var pose = getCameraPose(mode, keepTargetXZ);
    three.controls.enableRotate = true;
    three.controls.enablePan = true;
    syncOrbitMouseButtons();

    if (instant) {
      three.camera.position.copy(pose.pos);
      three.controls.target.copy(pose.target);
      three.camera.fov = pose.fov;
      three.camera.updateProjectionMatrix();
      three.controls.update();
      three.anim = null;
      return;
    }

    three.anim = {
      startTime: performance.now(),
      duration: 280,
      fromPos: three.camera.position.clone(),
      toPos: pose.pos,
      fromTarget: three.controls.target.clone(),
      toTarget: pose.target,
      fromFov: three.camera.fov,
      toFov: pose.fov
    };
  }

  function updateDimOverlay() {
    var el = document.getElementById('d2-pool-outer-dims');
    if (!el) return;
    var b = getBounds();
    var textEl = document.getElementById('d2-outer-dims-text');
    if (!hasActiveDrawing || b.empty) {
      el.classList.add('hidden');
      if (textEl) textEl.textContent = '';
      else el.textContent = '';
      return;
    }
    var lenMm = (b.maxX - b.minX + 1) * 250;
    var widMm = (b.maxY - b.minY + 1) * 250;
    var dimStr = 'Yttermått: ' + lenMm.toLocaleString('sv-SE') + ' × ' + widMm.toLocaleString('sv-SE') + ' mm';
    if (textEl) {
      textEl.textContent = dimStr;
      var hSel = document.getElementById('d2-height');
      if (hSel) hSel.value = String(heightM);
    } else {
      var hMm = Math.round(heightM * 1000);
      el.textContent = dimStr + '  ·  Höjd: ' + hMm.toLocaleString('sv-SE') + ' mm';
    }
    el.classList.remove('hidden');
  }

  function getCurrentMeasureViewKey() {
    if (cameraMode === 'side') return 'side-' + sideIndex;
    return cameraMode; // 'top' | '3d'
  }

  function measurePointToWorld(pt, topY) {
    if (pt && typeof pt.wx === 'number') {
      return { x: pt.wx, y: pt.wy, z: pt.wz };
    }
    var w = cornerToWorld(pt.x, pt.y);
    return { x: w.x, y: topY, z: w.z };
  }

  var _tmpMeasureVec = null;
  var measureOverlayCache = { sig: '', items: [] };

  function updateMeasureOverlay() {
    var wrap = document.getElementById('d2-measure-overlay');
    if (!wrap || !three.initialized) return;
    if (!showMeasures) {
      if (measureOverlayCache.sig !== 'off') {
        wrap.innerHTML = '';
        measureOverlayCache.sig = 'off';
        measureOverlayCache.items = [];
      }
      return;
    }

    var curView = getCurrentMeasureViewKey();
    var w = three.renderer.domElement.clientWidth;
    var h = three.renderer.domElement.clientHeight;
    var courses = Math.round(heightM / 0.25);
    var topY = courses * CELL_M + 0.04;

    var sig = curView + '|' + selectedMeasureId + '|' + courses + '|' + measurements.length;
    for (var si = 0; si < measurements.length; si++) {
      var sm = measurements[si];
      if ((sm.view || 'top') === curView) {
        sig += ';' + sm.id + ':' + sm.p1.x + ',' + sm.p1.y + ':' + sm.p2.x + ',' + sm.p2.y + ':' + (sm.offsetPx || 0);
      }
    }

    if (sig !== measureOverlayCache.sig) {
      wrap.innerHTML = '';
      measureOverlayCache.items = [];
      measureOverlayCache.sig = sig;
      for (var i = 0; i < measurements.length; i++) {
        var m = measurements[i];
        if ((m.view || 'top') !== curView) continue;
        var p1 = measurePointToWorld(m.p1, topY);
        var p2 = measurePointToWorld(m.p2, topY);
        var dx = p2.x - p1.x, dy = p2.y - p1.y, dz = p2.z - p1.z;
        var len = Math.hypot(dx, dy, dz);
        var nx = 0, ny = 0, nz = 0;
        if (cameraMode === 'side') {
          ny = 1;
        } else {
          var lenXZ = Math.hypot(dx, dz);
          nx = lenXZ > 0.01 ? -dz / lenXZ : 0;
          nz = lenXZ > 0.01 ? dx / lenXZ : -1;
        }
        var offM = (m.offsetPx || 0) * 0.015;
        var distMm = Math.round(len * 1000);
        var pill = document.createElement('div');
        pill.setAttribute('data-measure-id', m.id);
        var isSelPill = m.id === selectedMeasureId;
        pill.className = 'absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded text-white font-mono text-[11px] font-bold shadow pointer-events-auto cursor-grab select-none';
        pill.style.backgroundColor = isSelPill ? '#0f62fe' : 'rgba(11, 12, 12, 0.8)';
        pill.textContent = distMm.toLocaleString('sv-SE') + ' mm';
        wrap.appendChild(pill);
        measureOverlayCache.items.push({
          pill: pill,
          wx: (p1.x + p2.x) / 2 + nx * offM,
          wy: (p1.y + p2.y) / 2 + ny * offM,
          wz: (p1.z + p2.z) / 2 + nz * offM
        });
      }
    }

    if (!_tmpMeasureVec) _tmpMeasureVec = new THREE.Vector3();
    for (var pi = 0; pi < measureOverlayCache.items.length; pi++) {
      var item = measureOverlayCache.items[pi];
      _tmpMeasureVec.set(item.wx, item.wy, item.wz).project(three.camera);
      item.pill.style.left = ((_tmpMeasureVec.x * 0.5 + 0.5) * w) + 'px';
      item.pill.style.top = ((-_tmpMeasureVec.y * 0.5 + 0.5) * h) + 'px';
    }
    needsMeasureProj = false;
  }

  function addMeasure3DToGroup(targetGroup, m, isDraft, topY) {
    var p1 = measurePointToWorld(m.p1, topY);
    var p2 = measurePointToWorld(m.p2, topY);
    var dx = p2.x - p1.x, dz = p2.z - p1.z;
    var nx = 0, ny = 0, nz = 0;
    if (cameraMode === 'side') {
      ny = 1;
    } else {
      var lenXZ = Math.hypot(dx, dz);
      nx = lenXZ > 0.01 ? -dz / lenXZ : 0;
      nz = lenXZ > 0.01 ? dx / lenXZ : -1;
    }
    var offM = (m.offsetPx || 0) * 0.015;
    var ox1 = p1.x + nx * offM, oy1 = p1.y + ny * offM, oz1 = p1.z + nz * offM;
    var ox2 = p2.x + nx * offM, oy2 = p2.y + ny * offM, oz2 = p2.z + nz * offM;

    if (!three.measureCache) {
      three.measureCache = {
        matBlack: new THREE.LineBasicMaterial({ color: 0x0b0c0c }),
        matBlue: new THREE.LineBasicMaterial({ color: 0x0f62fe }),
        dashBlack: new THREE.LineDashedMaterial({ color: 0x0b0c0c, dashSize: 0.08, gapSize: 0.05 }),
        dashBlue: new THREE.LineDashedMaterial({ color: 0x0f62fe, dashSize: 0.08, gapSize: 0.05 }),
        ptGeo: new THREE.SphereGeometry(0.055, 12, 12),
        ptMat: new THREE.MeshBasicMaterial({ color: 0x0f62fe }),
        sphGeo: new THREE.SphereGeometry(0.06, 12, 12),
        sphMat: new THREE.MeshBasicMaterial({ color: 0x0b0c0c }),
        triBlack: new THREE.MeshBasicMaterial({ color: 0x0b0c0c, side: THREE.DoubleSide }),
        triBlue: new THREE.MeshBasicMaterial({ color: 0x0f62fe, side: THREE.DoubleSide })
      };
    }
    var mc = three.measureCache;
    var isSelMeasure = !isDraft && m.id === selectedMeasureId;
    var vO1 = new THREE.Vector3(ox1, oy1, oz1);
    var vO2 = new THREE.Vector3(ox2, oy2, oz2);
    var gMain = new THREE.BufferGeometry().setFromPoints([vO1, vO2]);
    var mainLine = new THREE.Line(gMain, isSelMeasure ? mc.matBlue : mc.matBlack);
    mainLine.userData.disposeGeo = true;
    targetGroup.add(mainLine);

    var segDir = new THREE.Vector3().subVectors(vO2, vO1);
    var segLen = segDir.length();
    if (segLen > 0.05) {
      var uDir = segDir.clone().divideScalar(segLen);
      var perpDir;
      if (cameraMode === 'side') {
        var viewNorm = (sideIndex === 0 || sideIndex === 2) ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        perpDir = new THREE.Vector3().crossVectors(uDir, viewNorm);
        if (perpDir.lengthSq() < 0.0001) perpDir.set(0, 1, 0);
        else perpDir.normalize();
      } else {
        perpDir = new THREE.Vector3(nx, 0, nz);
        if (perpDir.lengthSq() < 0.0001) perpDir.set(1, 0, 0);
        else perpDir.normalize();
      }
      var arrowLen = Math.min(0.18, segLen * 0.25);
      var arrowHalfW = arrowLen * 0.38;
      var a1BaseL = vO1.clone().addScaledVector(uDir, arrowLen).addScaledVector(perpDir, arrowHalfW);
      var a1BaseR = vO1.clone().addScaledVector(uDir, arrowLen).addScaledVector(perpDir, -arrowHalfW);
      var a2BaseL = vO2.clone().addScaledVector(uDir, -arrowLen).addScaledVector(perpDir, arrowHalfW);
      var a2BaseR = vO2.clone().addScaledVector(uDir, -arrowLen).addScaledVector(perpDir, -arrowHalfW);
      var arrowGeo = new THREE.BufferGeometry().setFromPoints([
        vO1, a1BaseL, a1BaseR,
        vO2, a2BaseR, a2BaseL
      ]);
      var arrowMesh = new THREE.Mesh(arrowGeo, isSelMeasure ? mc.triBlue : mc.triBlack);
      arrowMesh.userData.disposeGeo = true;
      targetGroup.add(arrowMesh);
    }

    if (Math.abs(offM) > 0.03) {
      var dashMat = isSelMeasure ? mc.dashBlue : mc.dashBlack;
      var g1 = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p1.x, p1.y, p1.z), new THREE.Vector3(ox1, oy1, oz1)]);
      var l1 = new THREE.Line(g1, dashMat); l1.computeLineDistances(); l1.userData.disposeGeo = true;
      var g2 = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p2.x, p2.y, p2.z), new THREE.Vector3(ox2, oy2, oz2)]);
      var l2 = new THREE.Line(g2, dashMat); l2.computeLineDistances(); l2.userData.disposeGeo = true;
      targetGroup.add(l1, l2);
    }

    if (isSelMeasure) {
      var mPt1 = new THREE.Mesh(mc.ptGeo, mc.ptMat);
      mPt1.position.set(p1.x, p1.y + 0.01, p1.z);
      var mPt2 = new THREE.Mesh(mc.ptGeo, mc.ptMat);
      mPt2.position.set(p2.x, p2.y + 0.01, p2.z);
      targetGroup.add(mPt1, mPt2);
    }
  }

  function disposeObjectTree(obj) {
    if (!obj) return;
    if (obj.children && obj.children.length > 0) {
      for (var i = obj.children.length - 1; i >= 0; i--) {
        disposeObjectTree(obj.children[i]);
      }
    }
    if (obj.isInstancedMesh && obj.dispose) {
      obj.dispose();
    }
    if (obj.userData && obj.userData.disposeGeo && obj.geometry) {
      obj.geometry.dispose();
    }
  }

  function clearGroupDisposing(grp) {
    if (!grp) return;
    while (grp.children.length > 0) {
      var ch = grp.children[0];
      disposeObjectTree(ch);
      grp.remove(ch);
    }
  }

  function getFluidMaskBuf(name, nCells) {
    if (!three._fluidMasks) three._fluidMasks = {};
    var buf = three._fluidMasks[name];
    if (!buf || buf.length !== nCells) {
      buf = new Uint8Array(nCells);
      three._fluidMasks[name] = buf;
    } else {
      buf.fill(0);
    }
    return buf;
  }

  function getFluidFloatBuf(name, nCells) {
    if (!three._fluidFloats) three._fluidFloats = {};
    var buf = three._fluidFloats[name];
    if (!buf || buf.length !== nCells) {
      buf = new Float32Array(nCells);
      three._fluidFloats[name] = buf;
    } else {
      buf.fill(0);
    }
    return buf;
  }

  function rebuildMeasures3D() {
    if (!three.initialized || !three.measureGroup) return;
    if (!showMeasures && three.measureGroup.children.length === 0) return;
    clearGroupDisposing(three.measureGroup);
    if (showMeasures) {
      var curView = getCurrentMeasureViewKey();
      var topY = Math.round(heightM / 0.25) * CELL_M + 0.02;
      for (var mi = 0; mi < measurements.length; mi++) {
        if ((measurements[mi].view || 'top') === curView) {
          addMeasure3DToGroup(three.measureGroup, measurements[mi], false, topY);
        }
      }
    }
    refreshRaycastTargets();
    requestRender();
  }

  /** Rebuilds transient hover previews, active pipe draft, selection highlights, and handles. */
  function rebuildPreviewGroup() {
    if (!three.initialized) return;
    clearGroupDisposing(three.previewGroup);
    three.hlPulseMats = [];
    function regPulseMat(mat) {
      if (mat && mat.transparent) {
        mat._baseOpacity = mat.opacity;
        three.hlPulseMats.push(mat);
      }
      return mat;
    }

    var courses = Math.round(heightM / 0.25);
    var topY = courses * CELL_M + 0.02;

    if (showMeasures && measureDraft && hoverCorner) {
      addMeasure3DToGroup(three.previewGroup, { p1: measureDraft.p1, p2: hoverCorner, offsetPx: 0 }, true, topY);
    }
    if (tool === 'measure' && hoverCorner) {
      var mw = measurePointToWorld(hoverCorner, topY);
      if (!three.measureCache) addMeasure3DToGroup(three.previewGroup, { p1: hoverCorner, p2: hoverCorner, offsetPx: 0 }, true, topY);
      var mSph = new THREE.Mesh(three.measureCache.sphGeo, three.measureCache.sphMat);
      mSph.position.set(mw.x, mw.y + 0.01, mw.z);
      three.previewGroup.add(mSph);
    }
    if (tool === 'stairs' && hoverWorld) {
      var stPrev = snapStairToPoolWall(hoverWorld.x, hoverWorld.z, selectedModels.stairs || 'gaveltrappa');
      if (stPrev) three.previewGroup.add(buildStairGroup(stPrev, true));
    }
    if (hoverTarget && hoverTarget.kind === 'stair') {
      for (var hsi = 0; hsi < stairsItems.length; hsi++) {
        if (stairsItems[hsi].id === hoverTarget.id) {
          var stHlGrp = buildStairGroup(stairsItems[hsi], true);
          stHlGrp.traverse(function (ch) {
            if (ch.isMesh && ch.material && ch.material.transparent) regPulseMat(ch.material);
          });
          three.previewGroup.add(stHlGrp);
          break;
        }
      }
    }

    if (!three.previewCache) {
      three.previewCache = {
        selGeoCache: {},
        selMat: new THREE.MeshBasicMaterial({ color: 0x0f62fe, transparent: true, opacity: 0.28, depthWrite: false }),
        eqSelGeo: new THREE.RingGeometry(0.32, 0.42, 24),
        eqSelMat: new THREE.MeshBasicMaterial({ color: 0x0f62fe, side: THREE.DoubleSide }),
        hdlGeo: new THREE.CylinderGeometry(0.08, 0.08, 0.08, 12),
        hdlMat: new THREE.MeshBasicMaterial({ color: 0x0f62fe }),
        draftPipeMat: new THREE.MeshBasicMaterial({ color: 0x0f62fe, transparent: true, opacity: 0.7 })
      };
    }
    var pvc = three.previewCache;

    // Selected cells & equipment (always prune keys that no longer exist)
    var selKeys = Object.keys(selectedKeys);
    var renderCoursesSel = Math.max(1, Math.min(courses, visibleCourses));
    var selH = Math.max(CELL_M, renderCoursesSel * CELL_M) + 0.03;
    if (selKeys.length > 0 && !pvc.selGeoCache[selH]) {
      pvc.selGeoCache[selH] = new THREE.BoxGeometry(CELL_M * 1.01, selH, CELL_M * 1.01);
    }
    var selGeoCur = pvc.selGeoCache[selH];
    for (var si = 0; si < selKeys.length; si++) {
      var sc = cells[selKeys[si]];
      if (!sc) { delete selectedKeys[selKeys[si]]; continue; }
      var sw = cellToWorld(sc.x, sc.y);
      var sm = new THREE.Mesh(selGeoCur, pvc.selMat);
      sm.position.set(sw.x, selH * 0.5, sw.z);
      three.previewGroup.add(sm);
    }
    for (var eqSi = 0; eqSi < equip.length; eqSi++) {
      if (!selectedEquipIds[equip[eqSi].id]) continue;
      var eqSelMesh = new THREE.Mesh(pvc.eqSelGeo, pvc.eqSelMat);
      eqSelMesh.rotation.x = -Math.PI / 2;
      eqSelMesh.position.set(equip[eqSi].x, 0.03, equip[eqSi].z);
      three.previewGroup.add(eqSelMesh);
    }

    // Pipe handles & active pipe draft
    if (showTechRoom) {
      if (tool === 'pipe' || tool === 'move') {
        for (var pi = 0; pi < pipes.length; pi++) {
          var pObj = pipes[pi];
          for (var pti = 1; pti < pObj.pts.length; pti++) {
            if (pti === pObj.pts.length - 1 && pObj.teeAt) continue;
            var nearAnyTee = false;
            for (var tk = 0; tk < pipes.length; tk++) {
              var tat = pipes[tk].teeAt;
              if (tat && tat.pt && Math.hypot(pObj.pts[pti].x - tat.pt.x, pObj.pts[pti].z - tat.pt.z) < 0.25) {
                nearAnyTee = true;
                break;
              }
            }
            if (nearAnyTee) continue;
            var hm = new THREE.Mesh(pvc.hdlGeo, pvc.hdlMat);
            hm.position.set(pObj.pts[pti].x, 0.14, pObj.pts[pti].z);
            three.previewGroup.add(hm);
          }
        }
      }
      if (pipeDraft && pipeDraft.pts.length >= 1) {
        var draftPts = pipeDraft.pts.slice();
        if (hoverWorld) draftPts.push({ x: hoverWorld.x, z: hoverWorld.z });
        if (draftPts.length >= 2) {
          var draftCurve = buildRoundedPipeCurve(draftPts, 0.14);
          if (draftCurve) {
            var draftGeo = new THREE.TubeGeometry(draftCurve, Math.max(20, draftPts.length * 14), 0.032, 8, false);
            var draftMesh = new THREE.Mesh(draftGeo, pvc.draftPipeMat);
            draftMesh.userData.disposeGeo = true;
            three.previewGroup.add(draftMesh);
          }
        }
      }
    }

    // Hover preview in the active tool color
    if (tool === 'measure' && hoverCorner) {
      var cw = cornerToWorld(hoverCorner.x, hoverCorner.y);
      var ring = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.09, 20), new THREE.MeshBasicMaterial({ color: 0x0b0c0c, side: THREE.DoubleSide }));
      ring.userData.disposeGeo = true;
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(cw.x, topY + 0.01, cw.z);
      three.previewGroup.add(ring);
    } else if (hoverPt && tool !== 'measure') {
      var hColor = 0xca8a04;
      if (tool === 'block') hColor = 0x162e51;
      else if (tool === 'move') hColor = dragState && dragState.kind === 'fixture' ? new THREE.Color(getColorHex(dragState.fixture)).getHex() : 0x0f62fe;
      else if (tool === 'erase') hColor = 0xd4351c;
      else if (tool !== 'info' && tool !== null) hColor = new THREE.Color(getColorHex(tool)).getHex();

      if (tool === 'hatch' && hoverWorld) {
        var hx = hoverWorld.x, hz = hoverWorld.z;
        var hPrevGeo = new THREE.BoxGeometry(1.0, 0.04, 1.0);
        var hPrevMesh = new THREE.Mesh(hPrevGeo, new THREE.MeshBasicMaterial({ color: 0xfee2e2, transparent: true, opacity: 0.55 }));
        hPrevMesh.userData.disposeGeo = true;
        hPrevMesh.position.set(hx, 0.02, hz);
        var hDashPts = [
          new THREE.Vector3(hx - 0.5, 0.05, hz - 0.5),
          new THREE.Vector3(hx + 0.5, 0.05, hz - 0.5),
          new THREE.Vector3(hx + 0.5, 0.05, hz + 0.5),
          new THREE.Vector3(hx - 0.5, 0.05, hz + 0.5),
          new THREE.Vector3(hx - 0.5, 0.05, hz - 0.5)
        ];
        var hDashLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(hDashPts), new THREE.LineDashedMaterial({ color: 0xdc2626, dashSize: 0.10, gapSize: 0.06 }));
        hDashLine.userData.disposeGeo = true;
        hDashLine.computeLineDistances();
        three.previewGroup.add(hPrevMesh, hDashLine);
      } else if (EQUIP_META[tool] && hoverWorld) {
        var em = EQUIP_META[tool];
        var eqPrevGeo = new THREE.BoxGeometry(em.w, em.h, em.d);
        var eqPrevMat = new THREE.MeshBasicMaterial({ color: em.color, transparent: true, opacity: 0.45 });
        var eqPrevMesh = new THREE.Mesh(eqPrevGeo, eqPrevMat);
        eqPrevMesh.userData.disposeGeo = true;
        eqPrevMesh.rotation.y = equipOrientation;
        eqPrevMesh.position.set(hoverWorld.x, em.h / 2, hoverWorld.z);
        three.previewGroup.add(eqPrevMesh);
      } else if (tool === 'stairs' && hoverWorld) {
        // Already rendered above for all camera views
      } else if (tool === 'skimmer') {
        var sFp = getSkimmerFootprint(hoverPt.x, hoverPt.y);
        var tooClose = cells[keyOf(hoverPt.x, hoverPt.y)] ? isSkimmerFootprintTooClose(sFp) : false;
        var sGeo = new THREE.BoxGeometry(CELL_M * 0.96, 0.06, CELL_M * 0.96);
        var sMat = new THREE.MeshBasicMaterial({ color: tooClose ? 0xd4351c : hColor, transparent: true, opacity: 0.52 });
        for (var sp = 0; sp < sFp.length; sp++) {
          var sw = cellToWorld(sFp[sp].x, sFp[sp].y);
          var sm = new THREE.Mesh(sGeo, sMat);
          sm.userData.disposeGeo = true;
          sm.position.set(sw.x, topY, sw.z);
          three.previewGroup.add(sm);
        }
      } else if (tool === 'block') {
        var pts = getBlockFootprint(hoverPt.x, hoverPt.y, orientation);
        var isHolePreview = hoverTarget && hoverTarget.kind === 'hole' && typeof hoverTarget.course === 'number';
        var blkH = isHolePreview ? CELL_M : Math.max(CELL_M, visibleCourses * CELL_M);
        var blkCenterY = isHolePreview ? (hoverTarget.course * CELL_M + CELL_M * 0.5) : (blkH * 0.5);
        var bGeo = new THREE.BoxGeometry(CELL_M * 0.96, blkH, CELL_M * 0.96);
        var bMat = new THREE.MeshBasicMaterial({ color: hColor, transparent: true, opacity: isHolePreview ? 0.58 : 0.4 });
        for (var p = 0; p < pts.length; p++) {
          var pw = cellToWorld(pts[p].x, pts[p].y);
          var pm = new THREE.Mesh(bGeo, bMat);
          pm.userData.disposeGeo = true;
          pm.position.set(pw.x, blkCenterY, pw.z);
          three.previewGroup.add(pm);
        }
      } else if (tool === 'move' && dragState && dragState.kind === 'block') {
        var dx = hoverPt.x - dragState.originPt.x;
        var dy = hoverPt.y - dragState.originPt.y;
        var mBlkH = Math.max(CELL_M, visibleCourses * CELL_M);
        var mGeo = new THREE.BoxGeometry(CELL_M * 0.98, mBlkH, CELL_M * 0.98);
        var mMat = new THREE.MeshBasicMaterial({ color: 0x0f62fe, transparent: true, opacity: 0.42 });
        for (var di = 0; di < dragState.items.length; di++) {
          var mw = cellToWorld(dragState.items[di].x + dx, dragState.items[di].y + dy);
          var mm = new THREE.Mesh(mGeo, mMat);
          mm.userData.disposeGeo = true;
          mm.position.set(mw.x, mBlkH / 2, mw.z);
          three.previewGroup.add(mm);
        }
      } else if (tool === 'pan') {
        // No cell highlight in pan tool
      } else if (hoverTarget && (tool === 'info' || tool === null || tool === 'move' || tool === 'erase')) {
        var hlColor = tool === 'erase' ? 0xdc2626 : 0x0f62fe;
        if (hoverTarget.kind === 'blockCourse' && hoverTarget.pts && typeof hoverTarget.course === 'number') {
          var hcH = CELL_M + 0.015;
          var hcGeo = new THREE.BoxGeometry(CELL_M * 1.03, hcH, CELL_M * 1.03);
          var hcMat = new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.45, depthWrite: false });
          var hcCenterY = hoverTarget.course * CELL_M + CELL_M * 0.5;
          for (var hbi = 0; hbi < hoverTarget.pts.length; hbi++) {
            var hbw = cellToWorld(hoverTarget.pts[hbi].x, hoverTarget.pts[hbi].y);
            var hbm = new THREE.Mesh(hcGeo, hcMat);
            hbm.userData.disposeGeo = true;
            hbm.position.set(hbw.x, hcCenterY, hbw.z);
            three.previewGroup.add(hbm);
          }
        } else if (hoverTarget.kind === 'fixture' && hoverTarget.cellKey && cells[hoverTarget.cellKey]) {
          var fxGroupKeys = getFixtureGroupKeys(hoverTarget.cellKey);
          var fxKeySet = {};
          for (var fki = 0; fki < fxGroupKeys.length; fki++) fxKeySet[fxGroupKeys[fki]] = true;
          var fxHlMat = regPulseMat(new THREE.MeshBasicMaterial({
            color: hlColor,
            transparent: true,
            opacity: tool === 'erase' ? 0.56 : 0.44,
            depthWrite: false,
            depthTest: false
          }));
          var fxMatched = 0;
          var _fxWp = new THREE.Vector3(), _fxWq = new THREE.Quaternion(), _fxWs = new THREE.Vector3();
          if (three.fixtureMeshes && three.fixtureMeshes.length > 0) {
            for (var fmi = 0; fmi < three.fixtureMeshes.length; fmi++) {
              var fMesh = three.fixtureMeshes[fmi];
              var fUd = fMesh.userData || (fMesh.parent && fMesh.parent.userData) || {};
              if (fUd.cellKey && fxKeySet[fUd.cellKey] && fMesh.geometry) {
                fMesh.updateWorldMatrix(true, false);
                fMesh.matrixWorld.decompose(_fxWp, _fxWq, _fxWs);
                var fxHl = new THREE.Mesh(fMesh.geometry, fxHlMat);
                fxHl.position.copy(_fxWp);
                fxHl.quaternion.copy(_fxWq);
                fxHl.scale.copy(_fxWs).multiplyScalar(1.06);
                fxHl.renderOrder = 26;
                three.previewGroup.add(fxHl);
                fxMatched++;
              }
            }
          }
          if (fxMatched === 0) {
            var fxFallbackPts = collectFixtureCellsPts(hoverTarget.cellKey);
            var hlBlkH2 = Math.max(CELL_M, visibleCourses * CELL_M) + 0.02;
            var hlGeo2 = new THREE.BoxGeometry(CELL_M * 1.02, hlBlkH2, CELL_M * 1.02);
            var hlMat2 = new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.36, depthWrite: false });
            for (var hfi = 0; hfi < fxFallbackPts.length; hfi++) {
              var hfw = cellToWorld(fxFallbackPts[hfi].x, fxFallbackPts[hfi].y);
              var hfm = new THREE.Mesh(hlGeo2, hlMat2);
              hfm.userData.disposeGeo = true;
              hfm.position.set(hfw.x, hlBlkH2 / 2, hfw.z);
              three.previewGroup.add(hfm);
            }
          }
        } else if (hoverTarget.kind === 'cells' && hoverTarget.pts) {
          var hlBlkH = Math.max(CELL_M, visibleCourses * CELL_M) + 0.02;
          var hlGeo = new THREE.BoxGeometry(CELL_M * 1.02, hlBlkH, CELL_M * 1.02);
          var hlMat = new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.36, depthWrite: false });
          for (var hci = 0; hci < hoverTarget.pts.length; hci++) {
            var hcw = cellToWorld(hoverTarget.pts[hci].x, hoverTarget.pts[hci].y);
            var hcm = new THREE.Mesh(hlGeo, hlMat);
            hcm.userData.disposeGeo = true;
            hcm.position.set(hcw.x, hlBlkH / 2, hcw.z);
            three.previewGroup.add(hcm);
          }
        } else if (hoverTarget.kind === 'tee' && hoverTarget.pt) {
          var htBox = new THREE.Mesh(
            new THREE.BoxGeometry(0.30, 0.14, 0.30),
            new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.38 })
          );
          htBox.userData.disposeGeo = true;
          htBox.position.set(hoverTarget.pt.x, (hoverTarget.pt.y || 0.12), hoverTarget.pt.z);
          three.previewGroup.add(htBox);
        } else if (hoverTarget.kind === 'pipe') {
          for (var hpi = 0; hpi < pipes.length; hpi++) {
            if (pipes[hpi].id === hoverTarget.id && pipes[hpi].pts && pipes[hpi].pts.length >= 2) {
              var hpCurve = buildRoundedPipeCurve(pipes[hpi].pts, 0.12);
              if (hpCurve) {
                var hpGeo = new THREE.TubeGeometry(hpCurve, Math.max(24, pipes[hpi].pts.length * 18), 0.052, 10, false);
                var hpMat = regPulseMat(new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.48 }));
                var hpMesh = new THREE.Mesh(hpGeo, hpMat);
                hpMesh.userData.disposeGeo = true;
                three.previewGroup.add(hpMesh);
              }
              break;
            }
          }
        } else if (hoverTarget.kind === 'hatch') {
          for (var hhi = 0; hhi < hatches.length; hhi++) {
            if (hatches[hhi].id === hoverTarget.id) {
              var hhMesh = new THREE.Mesh(
                new THREE.BoxGeometry(1.06, 0.06, 1.06),
                regPulseMat(new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.42 }))
              );
              hhMesh.userData.disposeGeo = true;
              hhMesh.position.set(hatches[hhi].x, 0.03, hatches[hhi].z);
              three.previewGroup.add(hhMesh);
              break;
            }
          }
        } else if (hoverTarget.kind === 'equip') {
          for (var hei = 0; hei < equip.length; hei++) {
            if (equip[hei].id === hoverTarget.id) {
              var heMeta = EQUIP_META[equip[hei].type];
              var heRad = heMeta ? (heMeta.w / 2 + 0.08) : 0.35;
              var heRing = new THREE.Mesh(
                new THREE.RingGeometry(heRad - 0.06, heRad + 0.06, 28),
                regPulseMat(new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.85, side: THREE.DoubleSide }))
              );
              heRing.userData.disposeGeo = true;
              heRing.rotation.x = -Math.PI / 2;
              heRing.position.set(equip[hei].x, 0.035, equip[hei].z);
              three.previewGroup.add(heRing);
              if (heMeta) {
                var heBox = new THREE.Mesh(
                  new THREE.BoxGeometry(heMeta.w + 0.08, heMeta.h + 0.06, heMeta.d + 0.08),
                  regPulseMat(new THREE.MeshBasicMaterial({ color: hlColor, transparent: true, opacity: 0.28, depthWrite: false }))
                );
                heBox.userData.disposeGeo = true;
                heBox.rotation.y = equip[hei].rot || 0;
                heBox.position.set(equip[hei].x, heMeta.h / 2 + 0.02, equip[hei].z);
                three.previewGroup.add(heBox);
              }
              break;
            }
          }
        } else if (hoverTarget.kind === 'rebar' && typeof hoverTarget.barIdx === 'number') {
          var hBar = bendModalBars[hoverTarget.barIdx];
          if (hBar) {
            var hTracks = buildRebarBarWorldTracks(hBar, topY + 0.036);
            if (hTracks) {
              var hlRebarMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.92 });
              [hTracks.trackA, hTracks.trackB].forEach(function (trk) {
                if (trk && trk.length >= 2) {
                  var rCurve = new THREE.CatmullRomCurve3(trk, false, 'centripetal', 0.1);
                  var rTube = new THREE.TubeGeometry(rCurve, Math.max(16, trk.length * 3), 0.018, 6, false);
                  var rMesh = new THREE.Mesh(rTube, hlRebarMat);
                  rMesh.userData.disposeGeo = true;
                  three.previewGroup.add(rMesh);
                }
              });
            }
          }
        }
      } else if (tool !== 'info' && tool !== null && tool !== 'move' && tool !== 'erase' && tool !== 'select' && tool !== 'measure' && tool !== 'pipe') {
        var hw = cellToWorld(hoverPt.x, hoverPt.y);
        var hMesh = new THREE.Mesh(
          new THREE.BoxGeometry(CELL_M * 0.98, 0.06, CELL_M * 0.98),
          new THREE.MeshBasicMaterial({ color: hColor, transparent: true, opacity: 0.48 })
        );
        hMesh.userData.disposeGeo = true;
        hMesh.position.set(hw.x, topY, hw.z);
        three.previewGroup.add(hMesh);
      }
    }
    refreshRaycastTargets();
    requestRender();
  }

  /** Flood-fills from outside the bounds to identify closed interior cells and inner wall segments. */
  function getInnerWallTopology() {
    if (cachedTopology && cachedTopology._ox === three.centerOffset.x && cachedTopology._oz === three.centerOffset.z) {
      return cachedTopology;
    }
    var b = getBounds();
    if (b.empty) {
      cachedTopology = { segments: [], corners: [], inside: {}, _ox: three.centerOffset.x, _oz: three.centerOffset.z };
      return cachedTopology;
    }
    var minX = b.minX - 1, maxX = b.maxX + 1;
    var minY = b.minY - 1, maxY = b.maxY + 1;
    var ext = {};
    var q = [[minX, minY]];
    var qHead = 0;
    ext[keyOf(minX, minY)] = true;
    while (qHead < q.length) {
      var cur = q[qHead++];
      var cx = cur[0], cy = cur[1];
      var nbs = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
      for (var ni = 0; ni < nbs.length; ni++) {
        var nx = nbs[ni][0], ny = nbs[ni][1];
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
        var nk = keyOf(nx, ny);
        if (ext[nk] || cells[nk]) continue;
        ext[nk] = true;
        q.push([nx, ny]);
      }
    }
    var inside = {};
    for (var ix = b.minX; ix <= b.maxX; ix++) {
      for (var iy = b.minY; iy <= b.maxY; iy++) {
        var ik = keyOf(ix, iy);
        if (!cells[ik] && !ext[ik]) inside[ik] = true;
      }
    }

    var segments = [];
    // Horizontal inner walls (wallDir 0: +Z inward, wallDir 2: -Z inward)
    for (var hy = b.minY; hy <= b.maxY; hy++) {
      var xRun0 = null, xRun2 = null;
      for (var hx = b.minX; hx <= b.maxX + 1; hx++) {
        var hasW = hx <= b.maxX && Boolean(cells[keyOf(hx, hy)]);
        var in0 = hasW && Boolean(inside[keyOf(hx, hy + 1)]);
        var in2 = hasW && Boolean(inside[keyOf(hx, hy - 1)]);
        if (in0) { if (xRun0 === null) xRun0 = hx; }
        else if (xRun0 !== null) {
          segments.push({
            wallDir: 0,
            fixed: (hy + 0.5) * CELL_M - three.centerOffset.z,
            minAlong: (xRun0 - 0.5) * CELL_M - three.centerOffset.x,
            maxAlong: (hx - 0.5) * CELL_M - three.centerOffset.x
          });
          xRun0 = null;
        }
        if (in2) { if (xRun2 === null) xRun2 = hx; }
        else if (xRun2 !== null) {
          segments.push({
            wallDir: 2,
            fixed: (hy - 0.5) * CELL_M - three.centerOffset.z,
            minAlong: (xRun2 - 0.5) * CELL_M - three.centerOffset.x,
            maxAlong: (hx - 0.5) * CELL_M - three.centerOffset.x
          });
          xRun2 = null;
        }
      }
    }
    // Vertical inner walls (wallDir 1: +X inward, wallDir 3: -X inward)
    for (var vx = b.minX; vx <= b.maxX; vx++) {
      var yRun1 = null, yRun3 = null;
      for (var vy = b.minY; vy <= b.maxY + 1; vy++) {
        var hasVW = vy <= b.maxY && Boolean(cells[keyOf(vx, vy)]);
        var in1 = hasVW && Boolean(inside[keyOf(vx + 1, vy)]);
        var in3 = hasVW && Boolean(inside[keyOf(vx - 1, vy)]);
        if (in1) { if (yRun1 === null) yRun1 = vy; }
        else if (yRun1 !== null) {
          segments.push({
            wallDir: 1,
            fixed: (vx + 0.5) * CELL_M - three.centerOffset.x,
            minAlong: (yRun1 - 0.5) * CELL_M - three.centerOffset.z,
            maxAlong: (vy - 0.5) * CELL_M - three.centerOffset.z
          });
          yRun1 = null;
        }
        if (in3) { if (yRun3 === null) yRun3 = vy; }
        else if (yRun3 !== null) {
          segments.push({
            wallDir: 3,
            fixed: (vx - 0.5) * CELL_M - three.centerOffset.x,
            minAlong: (yRun3 - 0.5) * CELL_M - three.centerOffset.z,
            maxAlong: (vy - 0.5) * CELL_M - three.centerOffset.z
          });
          yRun3 = null;
        }
      }
    }

    var corners = [];
    var insideKeys = Object.keys(inside);
    for (var ci = 0; ci < insideKeys.length; ci++) {
      var pts = insideKeys[ci].split(',');
      var gx = Number(pts[0]), gy = Number(pts[1]);
      var wL = Boolean(cells[keyOf(gx - 1, gy)]);
      var wR = Boolean(cells[keyOf(gx + 1, gy)]);
      var wT = Boolean(cells[keyOf(gx, gy - 1)]);
      var wB = Boolean(cells[keyOf(gx, gy + 1)]);
      if (wL && wT) corners.push({ x: (gx - 0.5) * CELL_M - three.centerOffset.x, z: (gy - 0.5) * CELL_M - three.centerOffset.z, dir: 0 });
      if (wR && wT) corners.push({ x: (gx + 0.5) * CELL_M - three.centerOffset.x, z: (gy - 0.5) * CELL_M - three.centerOffset.z, dir: 1 });
      if (wR && wB) corners.push({ x: (gx + 0.5) * CELL_M - three.centerOffset.x, z: (gy + 0.5) * CELL_M - three.centerOffset.z, dir: 2 });
      if (wL && wB) corners.push({ x: (gx - 0.5) * CELL_M - three.centerOffset.x, z: (gy + 0.5) * CELL_M - three.centerOffset.z, dir: 3 });
    }
    cachedTopology = { segments: segments, corners: corners, inside: inside, _ox: three.centerOffset.x, _oz: three.centerOffset.z };
    return cachedTopology;
  }

  function snapStairToPoolWall(wx, wz, modelKey) {
    var topo = getInnerWallTopology();
    if (topo.segments.length === 0) return null;

    if (modelKey === 'horntrappa' || modelKey === 'horntrappa_bank') {
      if (topo.corners.length === 0) return null;
      var bestC = topo.corners[0], bestCD = Infinity;
      for (var ci = 0; ci < topo.corners.length; ci++) {
        var cd = Math.hypot(wx - topo.corners[ci].x, wz - topo.corners[ci].z);
        if (cd < bestCD) { bestCD = cd; bestC = topo.corners[ci]; }
      }
      return { model: modelKey, x: bestC.x, z: bestC.z, wallDir: bestC.dir, spanM: 1.85 };
    }

    var halfW = 0.5;
    if (modelKey === 'trappa_1m_bank') halfW = 1.25;
    else if (modelKey === 'sittbank') halfW = 0.75;
    else if (modelKey === 'pahangstrappa') halfW = 0.375;
    else if (modelKey === 'poolstege') halfW = 0.25;
    var minSegLen = modelKey === 'gaveltrappa' ? 1.0 : (halfW * 2);

    var bestSeg = null, bestDist = Infinity, bestAlong = 0;
    for (var si = 0; si < topo.segments.length; si++) {
      var seg = topo.segments[si];
      var segLen = seg.maxAlong - seg.minAlong;
      if (segLen + 0.001 < minSegLen) continue;
      var isHoriz = (seg.wallDir === 0 || seg.wallDir === 2);
      var alongRaw = isHoriz ? wx : wz;
      var perpRaw = isHoriz ? wz : wx;
      var alongClamped = Math.max(seg.minAlong + halfW, Math.min(seg.maxAlong - halfW, alongRaw));
      var dist = Math.hypot(perpRaw - seg.fixed, alongRaw - alongClamped);
      if (dist < bestDist) {
        bestDist = dist;
        bestSeg = seg;
        bestAlong = alongClamped;
      }
    }
    if (!bestSeg) return null;

    var segSpan = Math.round((bestSeg.maxAlong - bestSeg.minAlong) * 100) / 100;
    var finalAlong = modelKey === 'gaveltrappa' ? (bestSeg.minAlong + bestSeg.maxAlong) / 2 : bestAlong;
    var isH = (bestSeg.wallDir === 0 || bestSeg.wallDir === 2);
    return {
      model: modelKey,
      x: isH ? finalAlong : bestSeg.fixed,
      z: isH ? bestSeg.fixed : finalAlong,
      wallDir: bestSeg.wallDir,
      spanM: modelKey === 'gaveltrappa' ? segSpan : (halfW * 2)
    };
  }

  function buildStairGroup(st, isPreview) {
    var grp = new THREE.Group();
    var courses = Math.round(heightM / 0.25);
    var topY = courses * CELL_M;
    var y1 = Math.max(0.65, topY - 0.27);
    var y2 = Math.max(0.45, topY - 0.59);
    var y3 = Math.max(0.25, Math.min(y2 - 0.18, 0.54));

    if (!three.stairCache) {
      var stFadeUniforms = {
        uFadeStartY: { value: 1.0 },
        uFadeEndY: { value: 1.5 },
        uFadeMinAlpha: { value: 0.04 }
      };
      three.stairCache = {
        fadeUniforms: stFadeUniforms,
        matStepPrev: new THREE.MeshBasicMaterial({ color: 0x0f62fe, transparent: true, opacity: 0.42 }),
        matTrimPrev: new THREE.MeshBasicMaterial({ color: 0x0f62fe, transparent: true, opacity: 0.55 }),
        matEdgePrev: new THREE.LineBasicMaterial({ color: 0x0f62fe }),
        matStep: applyPoolCausticShader(new THREE.MeshStandardMaterial({ color: 0xd9e4ec, roughness: 0.45 })),
        matTrim: applyPoolCausticShader(new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.5 })),
        matSteel: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.72, roughness: 0.25 }),
        matEdge: new THREE.LineBasicMaterial({ color: 0x334155 }),
        matStepFade: applyPoolCausticShader(new THREE.MeshStandardMaterial({ color: 0xd9e4ec, roughness: 0.45, transparent: true, depthWrite: true, alphaTest: 0.06 }), stFadeUniforms),
        matTrimFade: applyPoolCausticShader(new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.5, transparent: true, depthWrite: true, alphaTest: 0.06 }), stFadeUniforms),
        matSteelFade: applyWorldYFadeShader(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.72, roughness: 0.25, transparent: true, depthWrite: true, alphaTest: 0.06 }), stFadeUniforms),
        matEdgeFade: applyWorldYFadeShader(new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, alphaTest: 0.06 }), stFadeUniforms)
      };
    }
    var scMat = three.stairCache;
    var renderCourses = Math.max(1, Math.min(courses, visibleCourses));
    var hasHiddenStairCourses = !isPreview && renderCourses < courses;
    if (hasHiddenStairCourses) {
      var stVisTopY = renderCourses * CELL_M;
      scMat.fadeUniforms.uFadeStartY.value = stVisTopY;
      scMat.fadeUniforms.uFadeEndY.value = Math.max(stVisTopY + 0.12, (courses - 0.35) * CELL_M);
      scMat.fadeUniforms.uFadeMinAlpha.value = showTransparency ? 0.18 : 0.04;
    }
    var matStep = isPreview ? scMat.matStepPrev : (hasHiddenStairCourses ? scMat.matStepFade : scMat.matStep);
    var matTrim = isPreview ? scMat.matTrimPrev : (hasHiddenStairCourses ? scMat.matTrimFade : scMat.matTrim);
    var matSteel = isPreview ? scMat.matStepPrev : (hasHiddenStairCourses ? scMat.matSteelFade : scMat.matSteel);
    var matEdge = isPreview ? scMat.matEdgePrev : (hasHiddenStairCourses ? scMat.matEdgeFade : scMat.matEdge);

    var isCorner = (st.model === 'horntrappa' || st.model === 'horntrappa_bank');
    var ud = { stairId: st.id || null, stairModel: st.model, disposeGeo: true };

    function addBox(w, h, d, lx, ly, lz, mat) {
      var geo = new THREE.BoxGeometry(w, h, d);
      var mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(lx, ly, lz);
      mesh.userData = ud;
      grp.add(mesh);
      if (matEdge) {
        var eLine = new THREE.LineSegments(new THREE.EdgesGeometry(geo), matEdge);
        eLine.position.set(lx, ly, lz);
        eLine.userData = { disposeGeo: true };
        grp.add(eLine);
      }
      if (!isPreview) {
        mesh.receiveShadow = true;
        three.stairMeshes.push(mesh);
      }
    }

    function addCornerPrism(legLen, h, mat) {
      var shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(legLen, 0);
      shape.lineTo(0, legLen);
      shape.closePath();
      var geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      geo.rotateX(Math.PI / 2);
      var mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, h, 0);
      mesh.userData = ud;
      grp.add(mesh);
      if (matEdge) {
        var eLine = new THREE.LineSegments(new THREE.EdgesGeometry(geo), matEdge);
        eLine.position.set(0, h, 0);
        eLine.userData = { disposeGeo: true };
        grp.add(eLine);
      }
      if (!isPreview) {
        mesh.receiveShadow = true;
        three.stairMeshes.push(mesh);
      }
    }

    if (st.model === 'gaveltrappa' || st.model === 'trappa_1m' || st.model === 'trappa_1m_bank') {
      var wSt = st.model === 'gaveltrappa' ? (st.spanM || 3.5) : 1.0;
      var xOff = st.model === 'trappa_1m_bank' ? -0.75 : 0;
      addBox(wSt, y1, 0.40, xOff, y1 / 2, 0.20, matStep);
      addBox(wSt, y2, 0.40, xOff, y2 / 2, 0.60, matStep);
      addBox(wSt, y3, 0.30, xOff, y3 / 2, 0.95, matStep);
      if (st.model === 'trappa_1m_bank') {
        addBox(1.50, y1, 0.40, 0.50, y1 / 2, 0.20, matStep);
      }
    } else if (st.model === 'sittbank') {
      addBox(1.50, y1, 0.40, 0, y1 / 2, 0.20, matStep);
    } else if (isCorner) {
      addCornerPrism(1.85, y3, matStep);
      addCornerPrism(1.30, y2, matStep);
      addCornerPrism(0.75, y1, matStep);
      if (st.model === 'horntrappa_bank') {
        addBox(1.50, y1, 0.40, 1.85 + 0.75, y1 / 2, 0.20, matStep);
      }
    } else if (st.model === 'pahangstrappa') {
      addBox(0.75, 0.14, 0.28, 0, topY + 0.04, 0.05, matTrim);
      for (var ps = 0; ps < 4; ps++) {
        var py = topY - 0.25 - ps * 0.26;
        if (py > 0.12) addBox(0.72, 0.06, 0.26, 0, py, 0.22 + ps * 0.24, matStep);
      }
    } else if (st.model === 'poolstege') {
      addBox(0.045, topY + 0.42, 0.045, -0.24, (topY + 0.42) / 2 + 0.12, 0.14, matSteel);
      addBox(0.045, topY + 0.42, 0.045, 0.24, (topY + 0.42) / 2 + 0.12, 0.14, matSteel);
      addBox(0.045, 0.045, 0.36, -0.24, topY + 0.52, -0.02, matSteel);
      addBox(0.045, 0.045, 0.36, 0.24, topY + 0.52, -0.02, matSteel);
      for (var ls = 0; ls < 3; ls++) {
        var ly = topY - 0.30 - ls * 0.28;
        if (ly > 0.15) addBox(0.46, 0.035, 0.09, 0, ly, 0.14, matSteel);
      }
    }

    grp.position.set(st.x, 0, st.z);
    if (isCorner) {
      grp.rotation.y = st.wallDir === 1 ? -Math.PI / 2 : st.wallDir === 2 ? Math.PI : st.wallDir === 3 ? Math.PI / 2 : 0;
    } else {
      grp.rotation.y = st.wallDir === 1 ? Math.PI / 2 : st.wallDir === 2 ? Math.PI : st.wallDir === 3 ? -Math.PI / 2 : 0;
    }
    return grp;
  }

  /** Rebuilds all 3D pool walls, rebar, equipment, hatches, stairs, water shader mesh, and raycast cache. */
  function rebuildWorldGroup(recenter, opts) {
    if (!three.initialized) return;
    opts = opts || {};
    invalidateSegmentCache();
    clearGroupDisposing(three.worldGroup);
    three.fixtureMeshes = [];
    three.stairMeshes = [];
    three.blockMeshes = [];
    three.bIronMeshes = [];
    three.rebarMeshes = [];

    if (!three.worldCache) {
      three.worldCache = {
        matWallEven: applyPoolCausticShader(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.75 })),
        matWallOdd: applyPoolCausticShader(new THREE.MeshStandardMaterial({ color: 0xd0d9e4, roughness: 0.75 })),
        edgeMat: new THREE.LineBasicMaterial({ color: 0x162e51 }),
        bIronMat: new THREE.MeshStandardMaterial({ color: 0x8c3b00, roughness: 0.5 }),
        cutInnerMat: new THREE.MeshBasicMaterial({ color: 0xffffff }),
        cutOuterGeo: new THREE.BoxGeometry(CELL_M * 0.92, 0.025, CELL_M * 0.92),
        cutInnerGeo: new THREE.BoxGeometry(CELL_M * 0.42, 0.032, CELL_M * 0.42),
        bIronGeo: new THREE.CylinderGeometry(0.011, 0.011, 0.80, 10),
        matRebarBlue: new THREE.LineBasicMaterial({ color: 0x0f62fe }),
        matRebarBrown: new THREE.LineBasicMaterial({ color: 0xb34d00 }),
        hatchGeo: new THREE.BoxGeometry(1.0, 0.04, 1.0),
        hatchMat: new THREE.MeshStandardMaterial({ color: 0xfef2f2, roughness: 0.7 }),
        hatchBorderMat: new THREE.LineDashedMaterial({ color: 0xdc2626, dashSize: 0.10, gapSize: 0.06 }),
        eqMats: {
          dark: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 }),
          black: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 }),
          grey: new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.42 }),
          pipeGrey: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4 }),
          blueValve: new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35 }),
          hpBody: new THREE.MeshStandardMaterial({ color: 0x292d1e, roughness: 0.5 }),
          clear: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, transparent: true, opacity: 0.78 }),
          chlorinator: new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.35 })
        },
        blockGeoCache: {},
        fixGeoCache: {},
        eqGeos: {},
        tmpMat4: new THREE.Matrix4(),
        matWallGhost: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.75, transparent: true, opacity: 0.07, depthWrite: false }),
        edgeGhostMat: new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.05 }),
        compMats: {
          whiteAbs: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.34 }),
          steel: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.62, roughness: 0.26 }),
          darkBore: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 }),
          housing: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.48 }),
          nozzleBlue: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35 }),
          ledGlow: new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.72, roughness: 0.22 }),
          ghostWhite: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, transparent: true, opacity: 0.18, depthWrite: false }),
          ghostSteel: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, transparent: true, opacity: 0.18, depthWrite: false }),
          ghostDark: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6, transparent: true, opacity: 0.18, depthWrite: false }),
          ghostHousing: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.48, transparent: true, opacity: 0.18, depthWrite: false }),
          ghostBlue: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35, transparent: true, opacity: 0.22, depthWrite: false }),
          ghostLed: new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.22, roughness: 0.22, transparent: true, opacity: 0.22, depthWrite: false }),
          xray: {
            skimmer: new THREE.MeshBasicMaterial({ color: getColorHex('skimmer'), transparent: true, opacity: 0.45, depthTest: false, depthWrite: false }),
            inlet: new THREE.MeshBasicMaterial({ color: getColorHex('inlet'), transparent: true, opacity: 0.45, depthTest: false, depthWrite: false }),
            light: new THREE.MeshBasicMaterial({ color: getColorHex('light'), transparent: true, opacity: 0.48, depthTest: false, depthWrite: false }),
            jetstream: new THREE.MeshBasicMaterial({ color: getColorHex('jetstream'), transparent: true, opacity: 0.45, depthTest: false, depthWrite: false })
          },
          xrayLine: {
            skimmer: new THREE.LineBasicMaterial({ color: getColorHex('skimmer'), depthTest: false, transparent: true, opacity: 0.92 }),
            inlet: new THREE.LineBasicMaterial({ color: getColorHex('inlet'), depthTest: false, transparent: true, opacity: 0.92 }),
            light: new THREE.LineBasicMaterial({ color: '#b45309', depthTest: false, transparent: true, opacity: 0.92 }),
            jetstream: new THREE.LineBasicMaterial({ color: getColorHex('jetstream'), depthTest: false, transparent: true, opacity: 0.92 })
          }
        },
        matMap: {
          skimmer: new THREE.MeshStandardMaterial({ color: getColorHex('skimmer'), roughness: 0.45 }),
          inlet: new THREE.MeshStandardMaterial({ color: getColorHex('inlet'), roughness: 0.45 }),
          light: new THREE.MeshStandardMaterial({ color: getColorHex('light'), roughness: 0.4 }),
          jetstream: new THREE.MeshStandardMaterial({ color: getColorHex('jetstream'), roughness: 0.45 }),
          stairs: new THREE.MeshStandardMaterial({ color: getColorHex('stairs'), roughness: 0.55 })
        }
      };
    }
    var wc = three.worldCache;

    function getBlockGeoPair(spanX, spanZ, isFix) {
      var gk = (isFix ? 'f_' : 'b_') + spanX + 'x' + spanZ;
      if (!wc.blockGeoCache[gk]) {
        var proud = isFix ? 0.008 : 0;
        var wM = spanX * CELL_M - 0.008 + proud;
        var dM = spanZ * CELL_M - 0.008 + proud;
        var hM = CELL_M - 0.008 + (isFix ? 0.004 : 0);
        var box = new THREE.BoxGeometry(wM, hM, dM);
        var edge = new THREE.EdgesGeometry(box);
        wc.blockGeoCache[gk] = { box: box, edge: edge };
      }
      return wc.blockGeoCache[gk];
    }

    function getCachedCylGeo(rt, rb, h, seg) {
      var k = 'c_' + rt + '_' + rb + '_' + h + '_' + seg;
      if (!wc.fixGeoCache[k]) wc.fixGeoCache[k] = new THREE.CylinderGeometry(rt, rb, h, seg);
      return wc.fixGeoCache[k];
    }
    function getCachedSphGeo(r, wS, hS) {
      var k = 's_' + r + '_' + wS + '_' + hS;
      if (!wc.fixGeoCache[k]) wc.fixGeoCache[k] = new THREE.SphereGeometry(r, wS, hS);
      return wc.fixGeoCache[k];
    }
    function getCachedBoxGeo(w, h, d, withEdge) {
      var k = 'x_' + w + '_' + h + '_' + d;
      if (!wc.fixGeoCache[k]) {
        var bx = new THREE.BoxGeometry(w, h, d);
        wc.fixGeoCache[k] = bx;
        wc.fixGeoCache[k + '_e'] = new THREE.EdgesGeometry(bx);
      }
      return withEdge ? wc.fixGeoCache[k + '_e'] : wc.fixGeoCache[k];
    }
    function getCachedCylEdgeGeo(rt, rb, h, seg) {
      var k = 'c_' + rt + '_' + rb + '_' + h + '_' + seg;
      var cGeo = getCachedCylGeo(rt, rb, h, seg);
      if (!wc.fixGeoCache[k + '_e']) wc.fixGeoCache[k + '_e'] = new THREE.EdgesGeometry(cGeo);
      return wc.fixGeoCache[k + '_e'];
    }

    var keys = Object.keys(cells);
    var b = getBounds();
    if (recenter && !b.empty) {
      three.centerOffset.x = ((b.minX + b.maxX) / 2) * CELL_M;
      three.centerOffset.z = ((b.minY + b.maxY) / 2) * CELL_M;
    }

    updateDimOverlay();

    var courses = Math.round(heightM / 0.25);
    var isDoubleB = heightM > 1.501;
    var needTopo = Boolean(showWater || showComponents || stairsItems.length > 0 || !opts.deferFluid);
    var wTopo = needTopo ? getInnerWallTopology() : { segments: [], corners: [], inside: {} };

    var matWallEven = wc.matWallEven;
    var matWallOdd = wc.matWallOdd;
    var edgeMat = wc.edgeMat;
    var matMap = wc.matMap;

    if (keys.length > 0) {
      // Collect block runs into batched buckets (InstancedMesh per kind/span + 2 batched LineSegments)
      var buckets = {};
      if (!three._edgeBufSolid) three._edgeBufSolid = new Float32Array(72 * 512);
      if (!three._edgeBufGhost) three._edgeBufGhost = new Float32Array(72 * 256);
      var eSolidPtr = 0;
      var eGhostPtr = 0;

      function pushBoxEdges(x0, y0, spanX, spanZ, course, isFix, isGhost) {
        var proud = isFix ? 0.008 : 0;
        var hx = (spanX * CELL_M - 0.008 + proud) * 0.5;
        var hz = (spanZ * CELL_M - 0.008 + proud) * 0.5;
        var hy = (CELL_M - 0.008 + (isFix ? 0.004 : 0)) * 0.5;
        var wp = cellToWorld(x0 + (spanX - 1) / 2, y0 + (spanZ - 1) / 2);
        var cx = wp.x, cy = course * CELL_M + CELL_M * 0.5, cz = wp.z;
        var ax = cx - hx, bx2 = cx + hx;
        var ay = cy - hy, by2 = cy + hy;
        var az = cz - hz, bz2 = cz + hz;
        var arr = isGhost ? three._edgeBufGhost : three._edgeBufSolid;
        var p = isGhost ? eGhostPtr : eSolidPtr;
        if (p + 72 > arr.length) {
          var grown = new Float32Array(arr.length * 2);
          grown.set(arr);
          if (isGhost) three._edgeBufGhost = grown;
          else three._edgeBufSolid = grown;
          arr = grown;
        }
        // Bottom 4 edges
        arr[p++] = ax; arr[p++] = ay; arr[p++] = az; arr[p++] = bx2; arr[p++] = ay; arr[p++] = az;
        arr[p++] = bx2; arr[p++] = ay; arr[p++] = az; arr[p++] = bx2; arr[p++] = ay; arr[p++] = bz2;
        arr[p++] = bx2; arr[p++] = ay; arr[p++] = bz2; arr[p++] = ax; arr[p++] = ay; arr[p++] = bz2;
        arr[p++] = ax; arr[p++] = ay; arr[p++] = bz2; arr[p++] = ax; arr[p++] = ay; arr[p++] = az;
        // Top 4 edges
        arr[p++] = ax; arr[p++] = by2; arr[p++] = az; arr[p++] = bx2; arr[p++] = by2; arr[p++] = az;
        arr[p++] = bx2; arr[p++] = by2; arr[p++] = az; arr[p++] = bx2; arr[p++] = by2; arr[p++] = bz2;
        arr[p++] = bx2; arr[p++] = by2; arr[p++] = bz2; arr[p++] = ax; arr[p++] = by2; arr[p++] = bz2;
        arr[p++] = ax; arr[p++] = by2; arr[p++] = bz2; arr[p++] = ax; arr[p++] = by2; arr[p++] = az;
        // Vertical 4 edges
        arr[p++] = ax; arr[p++] = ay; arr[p++] = az; arr[p++] = ax; arr[p++] = by2; arr[p++] = az;
        arr[p++] = bx2; arr[p++] = ay; arr[p++] = az; arr[p++] = bx2; arr[p++] = by2; arr[p++] = az;
        arr[p++] = bx2; arr[p++] = ay; arr[p++] = bz2; arr[p++] = bx2; arr[p++] = by2; arr[p++] = bz2;
        arr[p++] = ax; arr[p++] = ay; arr[p++] = bz2; arr[p++] = ax; arr[p++] = by2; arr[p++] = bz2;
        if (isGhost) eGhostPtr = p;
        else eSolidPtr = p;
      }

      function addBlockMesh(x0, y0, spanX, spanZ, course, fixMat, fixType, isGhost) {
        var bKind = isGhost ? 'g' : (fixType ? 's' : (course % 2 === 0 ? 'e' : 'o'));
        var bk = bKind + '_' + spanX + 'x' + spanZ + (fixType ? '_f' : '');
        var bucket = buckets[bk];
        if (!bucket) {
          bucket = { spanX: spanX, spanZ: spanZ, isFix: Boolean(fixType), fixType: fixType || null, isGhost: Boolean(isGhost), mat: isGhost ? wc.matWallGhost : (fixMat || (course % 2 === 0 ? matWallEven : matWallOdd)), items: [] };
          buckets[bk] = bucket;
        }
        bucket.items.push({ x0: x0, y0: y0, spanX: spanX, spanZ: spanZ, course: course });
        pushBoxEdges(x0, y0, spanX, spanZ, course, Boolean(fixType), Boolean(isGhost));
      }

      function emitStaggeredRun(startIdx, endIdx, takeCorner, emitFn) {
        var cur = startIdx;
        var first = true;
        while (cur < endIdx) {
          var span = (first && takeCorner) ? Math.min(3, endIdx - cur) : Math.min(4, endIdx - cur);
          first = false;
          emitFn(cur, span);
          cur += span;
        }
      }

      var renderCourses = Math.max(1, Math.min(courses, visibleCourses));
      var loopCourses = showTransparency ? courses : renderCourses;
      for (var course = 0; course < loopCourses; course++) {
        var isCourseGhost = course >= renderCourses;
        var used = {};
        var preferXFirst = (course % 2 === 0);

        function buildHorizontalRuns(takeCorner) {
          for (var y = b.minY; y <= b.maxY; y++) {
            var x = b.minX;
            while (x <= b.maxX) {
              var ck0 = keyOf(x, y), ck1 = keyOf(x + 1, y);
              if (hasEffectiveCellCourse(cells[ck0], course, courses) && !used[ck0] && hasEffectiveCellCourse(cells[ck1], course, courses) && !used[ck1]) {
                var startX = x;
                while (x <= b.maxX && hasEffectiveCellCourse(cells[keyOf(x, y)], course, courses) && !used[keyOf(x, y)]) x++;
                emitStaggeredRun(startX, x, takeCorner, function (pos, span) {
                  for (var u = 0; u < span; u++) used[keyOf(pos + u, y)] = true;
                  addBlockMesh(pos, y, span, 1, course, null, null, isCourseGhost);
                });
              } else { x++; }
            }
          }
        }

        function buildVerticalRuns(takeCorner) {
          for (var vx = b.minX; vx <= b.maxX; vx++) {
            var vy = b.minY;
            while (vy <= b.maxY) {
              var vk0 = keyOf(vx, vy), vk1 = keyOf(vx, vy + 1);
              if (hasEffectiveCellCourse(cells[vk0], course, courses) && !used[vk0] && hasEffectiveCellCourse(cells[vk1], course, courses) && !used[vk1]) {
                var startY = vy;
                while (vy <= b.maxY && hasEffectiveCellCourse(cells[keyOf(vx, vy)], course, courses) && !used[keyOf(vx, vy)]) vy++;
                emitStaggeredRun(startY, vy, takeCorner, function (posY, spanY) {
                  for (var uy = 0; uy < spanY; uy++) used[keyOf(vx, posY + uy)] = true;
                  addBlockMesh(vx, posY, 1, spanY, course, null, null, isCourseGhost);
                });
              } else { vy++; }
            }
          }
        }

        if (preferXFirst) {
          buildHorizontalRuns(true);
          buildVerticalRuns(false);
        } else {
          buildVerticalRuns(true);
          buildHorizontalRuns(false);
        }

        for (var sk = 0; sk < keys.length; sk++) {
          var sc = cells[keys[sk]];
          if (hasEffectiveCellCourse(sc, course, courses) && !used[keyOf(sc.x, sc.y)]) {
            used[keyOf(sc.x, sc.y)] = true;
            addBlockMesh(sc.x, sc.y, 1, 1, course, null, null, isCourseGhost);
          }
        }

        for (var fk = 0; fk < keys.length; fk++) {
          if (!showComponents) break;
          var fc = cells[keys[fk]];
          if (fc.fixture === 'stairs') {
            var sMax = fc.stairCourses || 1;
            if (course < sMax) addBlockMesh(fc.x, fc.y, 1, 1, course, matMap.stairs, 'stairs', isCourseGhost);
          }
        }
      }

      // Flush instanced block meshes + batched edge lines
      var bucketKeys = Object.keys(buckets);
      for (var bki = 0; bki < bucketKeys.length; bki++) {
        var bObj = buckets[bucketKeys[bki]];
        var bItems = bObj.items;
        if (!bItems.length) continue;
        var gp = getBlockGeoPair(bObj.spanX, bObj.spanZ, bObj.isFix);
        var inst = new THREE.InstancedMesh(gp.box, bObj.mat, bItems.length);
        var metaArr = bObj.isGhost ? null : new Array(bItems.length);
        for (var ii = 0; ii < bItems.length; ii++) {
          var biItem = bItems[ii];
          var bwp = cellToWorld(biItem.x0 + (biItem.spanX - 1) / 2, biItem.y0 + (biItem.spanZ - 1) / 2);
          wc.tmpMat4.makeTranslation(bwp.x, biItem.course * CELL_M + CELL_M * 0.5, bwp.z);
          inst.setMatrixAt(ii, wc.tmpMat4);
          if (metaArr) {
            metaArr[ii] = {
              x: biItem.x0, y: biItem.y0,
              spanX: biItem.spanX, spanZ: biItem.spanZ,
              course: biItem.course,
              fixture: bObj.fixType || undefined,
              cellKey: bObj.fixType ? keyOf(biItem.x0, biItem.y0) : undefined
            };
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        if (bObj.isGhost) {
          inst.renderOrder = 2;
        } else if (bObj.fixType) {
          inst.receiveShadow = true;
          inst.userData = { isInstancedBlocks: true, fixture: bObj.fixType, instanceMeta: metaArr };
          three.fixtureMeshes.push(inst);
        } else {
          inst.receiveShadow = true;
          inst.userData = { isInstancedBlocks: true, instanceMeta: metaArr };
          three.blockMeshes.push(inst);
        }
        three.worldGroup.add(inst);
      }
      if (eSolidPtr > 0) {
        var sEdgeGeo = new THREE.BufferGeometry();
        sEdgeGeo.setAttribute('position', new THREE.BufferAttribute(three._edgeBufSolid.slice(0, eSolidPtr), 3));
        var sEdgeLines = new THREE.LineSegments(sEdgeGeo, edgeMat);
        sEdgeLines.userData = { disposeGeo: true };
        three.worldGroup.add(sEdgeLines);
      }
      if (eGhostPtr > 0) {
        var gEdgeGeo = new THREE.BufferGeometry();
        gEdgeGeo.setAttribute('position', new THREE.BufferAttribute(three._edgeBufGhost.slice(0, eGhostPtr), 3));
        var gEdgeLines = new THREE.LineSegments(gEdgeGeo, wc.edgeGhostMat);
        gEdgeLines.userData = { disposeGeo: true };
        three.worldGroup.add(gEdgeLines);
      }

      // Realistic 1:1 3D wall components (inlets, skimmers, lights, jetstreams) with X-ray pass in Top/Side
      if (showComponents) {
        var cm = wc.compMats;
        var seenFixGroups = {};
        var wallHeightM = courses * CELL_M;
        var visCeilingM = renderCourses * CELL_M + 0.02;
        var isXrayCam = (cameraMode === 'top' || cameraMode === 'side');

        function addFixPart(grp, geo, mat, lx, ly, lz, rx, ry, rz, ud, isXrayOverlay) {
          var m = new THREE.Mesh(geo, mat);
          m.position.set(lx, ly, lz);
          if (rx) m.rotation.x = rx;
          if (ry) m.rotation.y = ry;
          if (rz) m.rotation.z = rz;
          m.userData = ud;
          if (isXrayOverlay) {
            m.renderOrder = 60;
          }
          grp.add(m);
          three.fixtureMeshes.push(m);
          return m;
        }

        for (var fxk = 0; fxk < keys.length; fxk++) {
          var fKey = keys[fxk];
          var fxCell = cells[fKey];
          if (!fxCell || !fxCell.fixture || fxCell.fixture === 'stairs') continue;
          var gKeys = getFixtureGroupKeys(fKey);
          var grpSig = fxCell.fixtureGroupId || gKeys.slice().sort().join('|');
          if (seenFixGroups[grpSig]) continue;
          seenFixGroups[grpSig] = true;

          var spec = getModelSpec3D(fxCell.fixture, fxCell.model);
          var centerY = Math.max(0.06, wallHeightM - (spec.centerFromTopMm || 350) / 1000);
          var isHiddenByCourses = centerY > visCeilingM;
          if (isHiddenByCourses && !showTransparency) continue;

          var avgX = 0, avgY = 0, validCnt = 0;
          for (var gki = 0; gki < gKeys.length; gki++) {
            var gc = cells[gKeys[gki]];
            if (gc) { avgX += gc.x; avgY += gc.y; validCnt++; }
          }
          if (validCnt === 0) continue;
          avgX /= validCnt;
          avgY /= validCnt;
          var fpW = cellToWorld(avgX, avgY);
          var anchorKey = gKeys[0];
          var anchorCell = cells[anchorKey] || fxCell;
          var nrm = getFixtureWallNormal(anchorCell.x, anchorCell.y, wTopo);
          var rotY = Math.atan2(nrm.x, nrm.z);

          var fGrp = new THREE.Group();
          fGrp.position.set(fpW.x, 0, fpW.z);
          fGrp.rotation.y = rotY;
          var fUd = {
            cellKey: anchorKey,
            fixture: fxCell.fixture,
            model: fxCell.model || selectedModels[fxCell.fixture],
            fixtureGroupKeys: gKeys,
            disposeGeo: false
          };

          var bodyMat = isHiddenByCourses
            ? (spec.finish === 'steel' ? cm.ghostSteel : cm.ghostWhite)
            : (spec.finish === 'steel' ? cm.steel : cm.whiteAbs);
          var boreMat = isHiddenByCourses ? cm.ghostDark : cm.darkBore;
          var housingMat = isHiddenByCourses ? cm.ghostHousing : cm.housing;
          var nozzleMat = isHiddenByCourses ? cm.ghostBlue : cm.nozzleBlue;
          var ledMat = isHiddenByCourses ? cm.ghostLed : cm.ledGlow;

          if (fxCell.fixture === 'inlet') {
            var rad = (spec.diameterMm || 120) / 2000;
            var boreR = (spec.boreMm || 73) / 2000;
            // Round front flange facing into the pool (+Z = +0.125)
            addFixPart(fGrp, getCachedCylGeo(rad, rad, 0.024, 24), bodyMat, 0, centerY, 0.126, Math.PI / 2, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedCylGeo(boreR, boreR * 0.72, 0.032, 20), boreMat, 0, centerY, 0.130, Math.PI / 2, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedSphGeo(boreR * 0.68, 16, 12), nozzleMat, 0, centerY, 0.138, 0, 0, 0, fUd, false);
            // Embedded sleeve + rear pipe stub (-Z)
            addFixPart(fGrp, getCachedCylGeo(0.034, 0.034, 0.27, 16), housingMat, 0, centerY, -0.005, Math.PI / 2, 0, 0, fUd, false);
          } else if (fxCell.fixture === 'light') {
            var lRad = (spec.diameterMm || 247) / 2000;
            var lBore = (spec.boreMm || 185) / 2000;
            addFixPart(fGrp, getCachedCylGeo(lRad, lRad, 0.022, 28), bodyMat, 0, centerY, 0.126, Math.PI / 2, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedCylGeo(lBore, lBore, 0.028, 24), ledMat, 0, centerY, 0.129, Math.PI / 2, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedCylGeo(lBore * 0.92, lBore * 0.85, 0.14, 20), housingMat, 0, centerY, 0.05, Math.PI / 2, 0, 0, fUd, false);
          } else if (fxCell.fixture === 'jetstream') {
            var jW = (spec.trimWmm || 360) / 1000;
            var jH = (spec.trimHmm || 250) / 1000;
            var jNoz = (spec.boreMm || 140) / 2000;
            addFixPart(fGrp, getCachedBoxGeo(jW, jH, 0.026, false), bodyMat, 0, centerY, 0.126, 0, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedCylGeo(jNoz, jNoz * 0.8, 0.036, 20), boreMat, 0, centerY, 0.132, Math.PI / 2, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedBoxGeo(jW * 0.82, jH * 0.78, 0.24, false), housingMat, 0, centerY, -0.02, 0, 0, 0, fUd, false);
          } else if (fxCell.fixture === 'skimmer') {
            var skW = (spec.widthMm || 415) / 1000;
            var skH = (spec.heightMm || 200) / 1000;
            var trimW = (spec.trimWmm || 460) / 1000;
            var trimH = (spec.trimHmm || 245) / 1000;
            var hW = (spec.housingWmm || 440) / 1000;
            var hH = (spec.housingHmm || 340) / 1000;
            var hD = (spec.housingDmm || 300) / 1000;
            // Pool-side trim frame + dark mouth opening
            addFixPart(fGrp, getCachedBoxGeo(trimW, trimH, 0.024, false), bodyMat, 0, centerY, 0.125, 0, 0, 0, fUd, false);
            addFixPart(fGrp, getCachedBoxGeo(skW, skH, 0.032, false), boreMat, 0, centerY, 0.128, 0, 0, 0, fUd, false);
            // Outer skimmer housing + round inspection lid at top edge
            addFixPart(fGrp, getCachedBoxGeo(hW, hH, hD, false), housingMat, 0, Math.min(wallHeightM - hH / 2, centerY - 0.04), -hD / 2 - 0.02, 0, 0, 0, fUd, false);
            var isLidHidden = (wallHeightM + 0.008) > visCeilingM;
            if (!isLidHidden || showTransparency) {
              var lidMat = (isHiddenByCourses || isLidHidden) ? (spec.finish === 'steel' ? cm.ghostSteel : cm.ghostWhite) : bodyMat;
              addFixPart(fGrp, getCachedCylGeo(0.115, 0.115, 0.018, 22), lidMat, 0, wallHeightM + 0.008, -hD * 0.55 - 0.02, 0, 0, 0, fUd, false);
            }
          }

          // Top/Side X-ray highlight overlay so components shine through walls/blocks and stay easy to grab
          if (isXrayCam && !isHiddenByCourses) {
            var xMat = cm.xray[fxCell.fixture] || cm.xray.inlet;
            var xlMat = cm.xrayLine[fxCell.fixture] || cm.xrayLine.inlet;
            var xGeo = null;
            var xEdgeGeo = null;
            var xY = centerY;
            var xZ = 0;
            if (fxCell.fixture === 'skimmer') {
              var sW = Math.max(0.42, (spec.widthMm || 415) / 1000);
              var sH = Math.max(0.14, (spec.heightMm || 200) / 1000);
              xGeo = getCachedBoxGeo(sW, sH, 0.34, false);
              xEdgeGeo = getCachedBoxGeo(sW, sH, 0.34, true);
              xZ = -0.04;
            } else if (fxCell.fixture === 'jetstream') {
              xGeo = getCachedBoxGeo((spec.trimWmm || 360) / 1000, (spec.trimHmm || 250) / 1000, 0.30, false);
              xEdgeGeo = getCachedBoxGeo((spec.trimWmm || 360) / 1000, (spec.trimHmm || 250) / 1000, 0.30, true);
            } else {
              var xR = Math.max(0.08, (spec.diameterMm || 120) / 2000);
              xGeo = getCachedCylGeo(xR, xR, 0.30, 20);
              xEdgeGeo = getCachedCylEdgeGeo(xR, xR, 0.30, 20);
            }
            var xMesh = addFixPart(fGrp, xGeo, xMat, 0, xY, xZ, (fxCell.fixture === 'inlet' || fxCell.fixture === 'light') ? Math.PI / 2 : 0, 0, 0, fUd, true);
            var xEdges = new THREE.LineSegments(xEdgeGeo, xlMat);
            xEdges.position.copy(xMesh.position);
            xEdges.rotation.copy(xMesh.rotation);
            xEdges.renderOrder = 61;
            fGrp.add(xEdges);
          }

          three.worldGroup.add(fGrp);
        }
      }

      // Vertical B-irons (1 or 2 brown rods/dots per wall cell, excluding stairs, via InstancedMesh)
      if (showBIrons && keys.length > 0) {
        var bWallKeys = [];
        for (var bki = 0; bki < keys.length; bki++) {
          if (isWallCell(cells[keys[bki]])) bWallKeys.push(keys[bki]);
        }
        if (bWallKeys.length > 0) {
          var bCount = bWallKeys.length * (isDoubleB ? 2 : 1);
          var bInst = new THREE.InstancedMesh(wc.bIronGeo, wc.bIronMat, bCount);
          var bIdx = 0;
          for (var bi = 0; bi < bWallKeys.length; bi++) {
            var bc = cells[bWallKeys[bi]];
            var bw = cellToWorld(bc.x, bc.y);
            if (isDoubleB) {
              wc.tmpMat4.makeTranslation(bw.x - 0.04, 0.40, bw.z);
              bInst.setMatrixAt(bIdx++, wc.tmpMat4);
              wc.tmpMat4.makeTranslation(bw.x + 0.04, 0.40, bw.z);
              bInst.setMatrixAt(bIdx++, wc.tmpMat4);
            } else {
              wc.tmpMat4.makeTranslation(bw.x, 0.40, bw.z);
              bInst.setMatrixAt(bIdx++, wc.tmpMat4);
            }
          }
          bInst.instanceMatrix.needsUpdate = true;
          bInst.userData = { bIron: true };
          three.worldGroup.add(bInst);
          three.bIronMeshes.push(bInst);
        }
      }

      // Horizontal course rebar on top of the highest visible course (matching the cut & bend list)
      if (showRebarOverlay) {
        var planned3D = planRebarBars();
        var rY = renderCourses * CELL_M + 0.028;
        var matBlue = wc.matRebarBlue;
        var matBrown = wc.matRebarBrown;
        for (var pbIdx = 0; pbIdx < planned3D.length; pbIdx++) {
          var bar3D = planned3D[pbIdx];
          var tracks3D = buildRebarBarWorldTracks(bar3D, rY);
          if (!tracks3D) continue;
          var lineA = new THREE.Line(new THREE.BufferGeometry().setFromPoints(tracks3D.trackA), matBlue);
          var lineB = new THREE.Line(new THREE.BufferGeometry().setFromPoints(tracks3D.trackB), matBrown);
          var rUdA = { rebarBarIdx: pbIdx, rebarBarId: bar3D.id, rebarCutPlan: bar3D.cutPlan, rebarTotalMm: bar3D.totalMm, disposeGeo: true };
          var rUdB = { rebarBarIdx: pbIdx, rebarBarId: bar3D.id, rebarCutPlan: bar3D.cutPlan, rebarTotalMm: bar3D.totalMm, disposeGeo: true };
          lineA.userData = rUdA;
          lineB.userData = rUdB;
          three.worldGroup.add(lineA, lineB);
          three.rebarMeshes.push(lineA, lineB);
        }
      }
    } // end if (keys.length > 0)

    function isPipeConnectedToTechRoom(pipeObj, ptsArr) {
      if (pipeObj.sourceKey) {
        for (var qi = 0; qi < equip.length; qi++) {
          if (equip[qi].id === pipeObj.sourceKey) return true;
        }
      }
      var checkPts = [];
      if (ptsArr && ptsArr.length > 0) {
        checkPts.push(ptsArr[0], ptsArr[ptsArr.length - 1]);
      }
      for (var ci = 0; ci < checkPts.length; ci++) {
        var cp = checkPts[ci];
        if (!cp) continue;
        if (findEquipNear(cp, 0.56)) return true;
      }
      return false;
    }

    if (!showTechRoom) {
      // Equip already skipped below
    }
    rebuildPipesOnly(false);

    // Pool equipment (Circulation pump, Sand filter, Heat pump with bypass, Chlorinator)
    three.equipMeshes = [];
    if (showTechRoom) {
      function addEqPart(grp, geo, mat, lx, ly, lz, rx, ry, rz, ud) {
        var m = new THREE.Mesh(geo, mat);
        m.position.set(lx, ly, lz);
        if (rx) m.rotation.x = rx;
        if (ry) m.rotation.y = ry;
        if (rz) m.rotation.z = rz;
        m.userData = ud;
        grp.add(m);
        three.equipMeshes.push(m);
      }
      var eqDarkMat = wc.eqMats.dark;
      var eqBlackMat = wc.eqMats.black;
      var eqGreyMat = wc.eqMats.grey;
      var eqPipeGreyMat = wc.eqMats.pipeGrey;
      var eqBlueValveMat = wc.eqMats.blueValve;
      var eqHpBodyMat = wc.eqMats.hpBody;
      var eqClearMat = wc.eqMats.clear;

      for (var eqIdx = 0; eqIdx < equip.length; eqIdx++) {
        var eq = equip[eqIdx];
        var meta = EQUIP_META[eq.type];
        if (!meta) continue;
        var eqGrp = new THREE.Group();
        var eqUd = { equipId: eq.id, equipType: eq.type, disposeGeo: false };

        if (eq.type === 'pump') {
          addEqPart(eqGrp, getCachedBoxGeo(0.56, 0.04, 0.26, false), eqBlackMat, 0, 0.02, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.11, 0.11, 0.26, 18), eqDarkMat, 0.10, 0.17, 0, 0, 0, Math.PI / 2, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.10, 0.10, 0.20, 18), eqClearMat, -0.14, 0.16, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.105, 0.105, 0.03, 18), eqBlackMat, -0.14, 0.27, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.036, 0.036, 0.14, 12), eqPipeGreyMat, -0.26, 0.16, 0, 0, 0, Math.PI / 2, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.07, 0.025, 0.03, false), eqBlueValveMat, -0.27, 0.21, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.036, 0.036, 0.12, 12), eqPipeGreyMat, -0.04, 0.30, 0, 0, 0, 0, eqUd);
        } else if (eq.type === 'filter') {
          addEqPart(eqGrp, getCachedCylGeo(0.24, 0.27, 0.08, 22), eqDarkMat, 0, 0.04, 0, 0, 0, 0, eqUd);
          if (!wc.eqGeos.filterTank) {
            var tankGeo = new THREE.SphereGeometry(0.30, 24, 18);
            tankGeo.scale(1, 1.12, 1);
            wc.eqGeos.filterTank = tankGeo;
          }
          addEqPart(eqGrp, wc.eqGeos.filterTank, eqGreyMat, 0, 0.36, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.305, 0.305, 0.03, 24), eqPipeGreyMat, 0, 0.36, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.09, 0.10, 0.13, 16), eqBlackMat, 0, 0.72, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.18, 0.03, 0.04, false), eqBlackMat, 0.06, 0.81, 0, 0, 0, -0.25, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.032, 0.032, 0.14, 10), eqPipeGreyMat, -0.09, 0.72, 0.06, 0.4, 0, 0.5, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.032, 0.032, 0.14, 10), eqPipeGreyMat, 0.09, 0.72, 0.06, 0.4, 0, -0.5, eqUd);
        } else if (eq.type === 'heatpump') {
          addEqPart(eqGrp, getCachedBoxGeo(0.88, 0.58, 0.36, false), eqHpBodyMat, 0, 0.29, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.90, 0.04, 0.38, false), eqBlackMat, 0, 0.59, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.20, 0.20, 0.02, 24), eqDarkMat, -0.14, 0.30, 0.185, Math.PI / 2, 0, 0, eqUd);
          // 3-valve bypass on the side
          addEqPart(eqGrp, getCachedCylGeo(0.028, 0.028, 0.22, 10), eqPipeGreyMat, 0.55, 0.16, 0, 0, 0, Math.PI / 2, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.028, 0.028, 0.22, 10), eqPipeGreyMat, 0.55, 0.40, 0, 0, 0, Math.PI / 2, eqUd);
          addEqPart(eqGrp, getCachedCylGeo(0.028, 0.028, 0.26, 10), eqPipeGreyMat, 0.64, 0.28, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.06, 0.03, 0.03, false), eqBlueValveMat, 0.54, 0.20, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.06, 0.03, 0.03, false), eqBlueValveMat, 0.54, 0.44, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.03, 0.06, 0.03, false), eqBlueValveMat, 0.68, 0.28, 0, 0, 0, 0, eqUd);
        } else {
          addEqPart(eqGrp, getCachedBoxGeo(0.36, 0.36, 0.22, false), eqDarkMat, 0, 0.18, 0, 0, 0, 0, eqUd);
          addEqPart(eqGrp, getCachedBoxGeo(0.28, 0.06, 0.23, false), wc.eqMats.chlorinator, 0, 0.28, 0, 0, 0, 0, eqUd);
        }

        eqGrp.position.set(eq.x, 0, eq.z);
        if (typeof eq.rot === 'number') eqGrp.rotation.y = eq.rot;
        three.worldGroup.add(eqGrp);
      }
    }

    // Inspection hatches (4x4 cells = 1.00 x 1.00 m with red dashed border) — Poolteknik
    if (showTechRoom) {
      for (var hIdx = 0; hIdx < hatches.length; hIdx++) {
        var ht = hatches[hIdx];
        var hPlate = new THREE.Mesh(wc.hatchGeo, wc.hatchMat);
        hPlate.position.set(ht.x, 0.02, ht.z);
        hPlate.userData = { hatchId: ht.id, hatchLabel: 'Inspektionslucka (4×4)' };
        var hBorderPts = [
          new THREE.Vector3(ht.x - 0.5, 0.045, ht.z - 0.5),
          new THREE.Vector3(ht.x + 0.5, 0.045, ht.z - 0.5),
          new THREE.Vector3(ht.x + 0.5, 0.045, ht.z + 0.5),
          new THREE.Vector3(ht.x - 0.5, 0.045, ht.z + 0.5),
          new THREE.Vector3(ht.x - 0.5, 0.045, ht.z - 0.5)
        ];
        var hBorder = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(hBorderPts),
          wc.hatchBorderMat
        );
        hBorder.userData = { disposeGeo: true };
        hBorder.computeLineDistances();
        three.worldGroup.add(hPlate, hBorder);
        three.equipMeshes.push(hPlate);
      }
    }

    // Pre-built pool stairs & ladders (snapped to inner pool walls)
    if (showComponents && stairsItems.length > 0) {
      for (var stIdx = 0; stIdx < stairsItems.length; stIdx++) {
        var stGrp = buildStairGroup(stairsItems[stIdx], false);
        three.worldGroup.add(stGrp);
      }
    }

    // White concrete slab floor inside closed pool (covers grey GridHelper)
    var slabKeys = Object.keys(wTopo.inside || {});
    if (slabKeys.length > 0) {
      var slabPos = new Float32Array(slabKeys.length * 18);
      var sPtr = 0;
      var sHalf = CELL_M * 0.5;
      var slabY = 0.030;
      for (var si = 0; si < slabKeys.length; si++) {
        var spParts = slabKeys[si].split(',');
        var sx0 = Number(spParts[0]) * CELL_M - three.centerOffset.x - sHalf;
        var sz0 = Number(spParts[1]) * CELL_M - three.centerOffset.z - sHalf;
        var sx1 = sx0 + CELL_M, sz1 = sz0 + CELL_M;
        slabPos[sPtr++] = sx0; slabPos[sPtr++] = slabY; slabPos[sPtr++] = sz0;
        slabPos[sPtr++] = sx0; slabPos[sPtr++] = slabY; slabPos[sPtr++] = sz1;
        slabPos[sPtr++] = sx1; slabPos[sPtr++] = slabY; slabPos[sPtr++] = sz1;
        slabPos[sPtr++] = sx0; slabPos[sPtr++] = slabY; slabPos[sPtr++] = sz0;
        slabPos[sPtr++] = sx1; slabPos[sPtr++] = slabY; slabPos[sPtr++] = sz1;
        slabPos[sPtr++] = sx1; slabPos[sPtr++] = slabY; slabPos[sPtr++] = sz0;
      }
      var slabGeo = new THREE.BufferGeometry();
      slabGeo.setAttribute('position', new THREE.BufferAttribute(slabPos, 3));
      slabGeo.computeVertexNormals();
      if (!three.slabMat) {
        three.slabMat = applyPoolCausticShader(new THREE.MeshStandardMaterial({
          color: 0xffffff, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide,
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
        }));
      }
      var slabMesh = new THREE.Mesh(slabGeo, three.slabMat);
      slabMesh.receiveShadow = true;
      slabMesh.userData = { disposeGeo: true, isPoolSlab: true };
      three.worldGroup.add(slabMesh);
      three.slabGeo = slabGeo;
    }

    // Always update underwater pool light uniforms, interior light mask, and volumetric beam cones
    var puWorld = ensurePoolLightUniforms();
    var pLightCount = 0;
    if (puWorld && three.poolInteriorBuf) {
      three.poolInteriorBuf.fill(0);
      var maskStep = 24.0 / POOL_MASK_RES;
      var inMKeys = Object.keys(wTopo.inside || {});
      for (var imk = 0; imk < inMKeys.length; imk++) {
        var ipP = inMKeys[imk].split(',');
        var iW = cellToWorld(Number(ipP[0]), Number(ipP[1]));
        var mx0 = Math.max(0, Math.floor((iW.x - 0.125 + 12.0) / maskStep));
        var mx1 = Math.min(POOL_MASK_RES - 1, Math.ceil((iW.x + 0.125 + 12.0) / maskStep) - 1);
        var mz0 = Math.max(0, Math.floor((iW.z - 0.125 + 12.0) / maskStep));
        var mz1 = Math.min(POOL_MASK_RES - 1, Math.ceil((iW.z + 0.125 + 12.0) / maskStep) - 1);
        for (var mzz = mz0; mzz <= mz1; mzz++) {
          var mRow = mzz * POOL_MASK_RES;
          for (var mxx = mx0; mxx <= mx1; mxx++) {
            var mOff = (mRow + mxx) * 4;
            three.poolInteriorBuf[mOff] = 255;
            three.poolInteriorBuf[mOff + 1] = 255;
            three.poolInteriorBuf[mOff + 2] = 255;
            three.poolInteriorBuf[mOff + 3] = 255;
          }
        }
      }
      puWorld.uPoolInteriorTex.value.needsUpdate = true;
      puWorld.uPoolWallTopY.value = courses * CELL_M;
    }
    if (!three.poolLightPool && three.poolLightsGroup) {
      var realPtLights = [];
      for (var rli = 0; rli < 4; rli++) {
        var rPtL = new THREE.PointLight(0x7dd3fc, 0, 10.5, 1.35);
        rPtL.castShadow = false;
        three.poolLightsGroup.add(rPtL);
        realPtLights.push(rPtL);
      }
      var beamGeo = new THREE.CylinderGeometry(1.38, 0.09, 3.6, 28, 1, true);
      beamGeo.translate(0, 1.8, 0);
      beamGeo.rotateX(Math.PI / 2);
      var beamMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uLightTime: puWorld.uLightTime,
          uWaterLit: puWorld.uWaterLit,
          uWaterLevelY: puWorld.uWaterLevelY,
          uNightMix: puWorld.uNightMix,
          uPoolInteriorTex: puWorld.uPoolInteriorTex,
          uPoolWallTopY: puWorld.uPoolWallTopY
        },
        vertexShader: [
          'varying vec2 vBeamUv;',
          'varying vec3 vBeamWorld;',
          'varying vec3 vBeamNormal;',
          'void main() {',
          '  vBeamUv = uv;',
          '  vec4 wp = modelMatrix * vec4(position, 1.0);',
          '  vBeamWorld = wp.xyz;',
          '  vBeamNormal = normalize(mat3(modelMatrix) * normal);',
          '  gl_Position = projectionMatrix * viewMatrix * wp;',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform float uLightTime;',
          'uniform float uWaterLit;',
          'uniform float uWaterLevelY;',
          'uniform float uNightMix;',
          'uniform sampler2D uPoolInteriorTex;',
          'uniform float uPoolWallTopY;',
          'varying vec2 vBeamUv;',
          'varying vec3 vBeamWorld;',
          'varying vec3 vBeamNormal;',
          'void main() {',
          '  vec2 bUv = (vBeamWorld.xz + 12.0) / 24.0;',
          '  float bIn = step(0.0, bUv.x) * step(bUv.x, 1.0) * step(0.0, bUv.y) * step(bUv.y, 1.0);',
          '  float bInterior = smoothstep(0.15, 0.65, texture2D(uPoolInteriorTex, clamp(bUv, 0.0, 1.0)).r * bIn);',
          '  float bBelowTop = 1.0 - smoothstep(uPoolWallTopY - 0.04, uPoolWallTopY + 0.01, vBeamWorld.y);',
          '  if (bInterior * bBelowTop < 0.01) discard;',
          '  float axial = pow(clamp(1.0 - vBeamUv.y, 0.0, 1.0), 1.55) * smoothstep(0.0, 0.05, vBeamUv.y);',
          '  vec3 V = normalize(cameraPosition - vBeamWorld);',
          '  float viewRim = pow(abs(dot(normalize(vBeamNormal), V)), 1.55);',
          '  float subMask = uWaterLit > 0.05 ? (1.0 - smoothstep(uWaterLevelY - 0.10, uWaterLevelY + 0.03, vBeamWorld.y)) : 1.0;',
          '  float shimmer = 0.80 + 0.20 * sin(vBeamWorld.x * 4.2 + uLightTime * 1.3) * cos(vBeamWorld.z * 4.2 - uLightTime * 1.1);',
          '  float gain = mix(0.22, 0.46, uNightMix);',
          '  float alpha = axial * viewRim * subMask * shimmer * gain * bInterior * bBelowTop;',
          '  if (alpha < 0.004) discard;',
          '  gl_FragColor = vec4(vec3(0.45, 0.92, 1.0), alpha);',
          '}'
        ].join('\n')
      });
      var beamMeshes = [];
      for (var bmi = 0; bmi < MAX_POOL_LIGHTS; bmi++) {
        var bm = new THREE.Mesh(beamGeo, beamMat);
        bm.visible = false;
        bm.renderOrder = 6;
        bm.frustumCulled = false;
        three.poolLightsGroup.add(bm);
        beamMeshes.push(bm);
      }
      three.poolLightPool = { pointLights: realPtLights, beams: beamMeshes, beamGeo: beamGeo, beamMat: beamMat };
    }
    if (showComponents && !b.empty && puWorld) {
      var seenPL = {};
      var wallHmL = courses * CELL_M;
      var visCeilL = renderCourses * CELL_M + 0.02;
      for (var pli = 0; pli < keys.length && pLightCount < MAX_POOL_LIGHTS; pli++) {
        var plk = keys[pli];
        var plc = cells[plk];
        if (!plc || plc.fixture !== 'light') continue;
        var plGKeys = getFixtureGroupKeys(plk);
        var plSig = plc.fixtureGroupId || plGKeys.slice().sort().join('|');
        if (seenPL[plSig]) continue;
        seenPL[plSig] = true;
        var plSpec = getModelSpec3D('light', plc.model);
        var plY = Math.max(0.08, wallHmL - (plSpec.centerFromTopMm || 750) / 1000);
        if (plY > visCeilL) continue;
        var plW = cellToWorld(plc.x, plc.y);
        var plN = getFixtureWallNormal(plc.x, plc.y, wTopo);
        puWorld.uPoolLights.value[pLightCount].set(plW.x + plN.x * 0.20, plY, plW.z + plN.z * 0.20, 11.5);
        puWorld.uPoolLightDirs.value[pLightCount].set(plN.x, 0, plN.z, 1.0);
        if (three.poolLightPool) {
          if (pLightCount < three.poolLightPool.pointLights.length) {
            var rpL = three.poolLightPool.pointLights[pLightCount];
            rpL.position.set(plW.x + plN.x * 0.52, plY, plW.z + plN.z * 0.52);
            rpL.intensity = 0;
            rpL.castShadow = false;
          }
          if (pLightCount < three.poolLightPool.beams.length) {
            var bmL = three.poolLightPool.beams[pLightCount];
            bmL.position.set(plW.x + plN.x * 0.13, plY, plW.z + plN.z * 0.13);
            bmL.rotation.set(0, Math.atan2(plN.x, plN.z), 0);
            bmL.visible = true;
          }
        }
        pLightCount++;
      }
    }
    if (three.poolLightPool) {
      for (var pliOff = pLightCount; pliOff < three.poolLightPool.pointLights.length; pliOff++) {
        three.poolLightPool.pointLights[pliOff].intensity = 0;
        three.poolLightPool.pointLights[pliOff].castShadow = false;
      }
      for (var bmiOff = pLightCount; bmiOff < three.poolLightPool.beams.length; bmiOff++) {
        three.poolLightPool.beams[bmiOff].visible = false;
      }
    }
    if (puWorld) {
      puWorld.uPoolLightCount.value = pLightCount;
    }

    // Single unified fluid simulation (deferred during active paintMode block dragging for 60 FPS)
    var fluid = ensureFluid();
    if (fluid && puWorld) {
      fluid.setLighting(puWorld.uPoolLights.value, puWorld.uPoolLightDirs.value, pLightCount, puWorld.uNightMix.value);
    }
    var isDrainingToggle = Boolean(!showWater && fluid && fluid.active && fluid.isDrainingOff());
    if (opts.deferFluid) {
      // Preserve existing fluid masks/fixtures during drag; final configure runs on pointerup
    } else if (fluid && !b.empty && (showWater || isDrainingToggle)) {
      three.flowFixtures = [];
      var wfKeys = keys;
      var cardDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      var rawFlowSkimmers = [];
      var rawFlowInlets = [];
      var seenFlowFix = {};
      for (var wfi = 0; wfi < wfKeys.length; wfi++) {
        var wfKey = wfKeys[wfi];
        var wfc = cells[wfKey];
        if (!wfc || (wfc.fixture !== 'inlet' && wfc.fixture !== 'skimmer' && wfc.fixture !== 'jetstream')) continue;
        var fGKeys = getFixtureGroupKeys(wfKey);
        var fSig = wfc.fixtureGroupId || fGKeys.slice().sort().join('|');
        if (seenFlowFix[fSig]) continue;
        seenFlowFix[fSig] = true;
        var fAvgX = 0, fAvgY = 0;
        for (var fgi = 0; fgi < fGKeys.length; fgi++) {
          var fgc = cells[fGKeys[fgi]];
          if (fgc) { fAvgX += fgc.x; fAvgY += fgc.y; }
        }
        fAvgX /= fGKeys.length;
        fAvgY /= fGKeys.length;
        var wfw = cellToWorld(fAvgX, fAvgY);
        var fNrm = getFixtureWallNormal(wfc.x, wfc.y, wTopo);
        var fSpec = getModelSpec3D(wfc.fixture, wfc.model);
        var wallHm = courses * CELL_M;
        var defDrop = wfc.fixture === 'jetstream' ? 325 : 350;
        var itemObj = {
          key: wfKey,
          x: wfw.x,
          z: wfw.z,
          dirX: fNrm.x,
          dirZ: fNrm.z,
          flowDirX: fNrm.x,
          flowDirZ: fNrm.z,
          inletY: Math.max(0.08, wallHm - (fSpec.centerFromTopMm || defDrop) / 1000),
          kind: wfc.fixture
        };
        if (wfc.fixture === 'skimmer') rawFlowSkimmers.push(itemObj);
        else if (wfc.fixture === 'jetstream') three.flowFixtures.push(itemObj);
        else rawFlowInlets.push(itemObj);
      }
      for (var rii = 0; rii < rawFlowInlets.length; rii++) {
        var inIt = rawFlowInlets[rii];
        if (rawFlowSkimmers.length > 0) {
          var bestSk = null, bestSkD2 = Infinity;
          for (var rski = 0; rski < rawFlowSkimmers.length; rski++) {
            var skC = rawFlowSkimmers[rski];
            var d2s = (skC.x - inIt.x) * (skC.x - inIt.x) + (skC.z - inIt.z) * (skC.z - inIt.z);
            if (d2s < bestSkD2) { bestSkD2 = d2s; bestSk = skC; }
          }
          if (bestSk && bestSkD2 > 0.04) {
            var distS = Math.sqrt(bestSkD2);
            var toSkX = (bestSk.x - inIt.x) / distS;
            var toSkZ = (bestSk.z - inIt.z) / distS;
            var bx = inIt.dirX * 0.40 + toSkX * 0.60;
            var bz = inIt.dirZ * 0.40 + toSkZ * 0.60;
            var blen = Math.hypot(bx, bz) || 1;
            inIt.flowDirX = bx / blen;
            inIt.flowDirZ = bz / blen;
          }
        }
        three.flowFixtures.push(inIt);
      }
      for (var rkj = 0; rkj < rawFlowSkimmers.length; rkj++) {
        three.flowFixtures.push(rawFlowSkimmers[rkj]);
      }
      var PAD_CELLS = 16;
      var spanX = (b.maxX - b.minX + 1) + 2 * PAD_CELLS;
      var spanY = (b.maxY - b.minY + 1) + 2 * PAD_CELLS;
      var sub = (spanX > 96 || spanY > 96) ? 1 : 2;
      var dx = CELL_M / sub;
      var gMinX = b.minX - PAD_CELLS, gMinY = b.minY - PAD_CELLS;
      var cols = spanX * sub, rows = spanY * sub;
      var ox = (gMinX - 0.5) * CELL_M, oz = (gMinY - 0.5) * CELL_M;
      var nCells = cols * rows;
      var solidMask = getFluidMaskBuf('solid', nCells);
      var bedMask = getFluidFloatBuf('bed', nCells);
      var holeTopMask = getFluidFloatBuf('holeTop', nCells);
      var seedMask = getFluidMaskBuf('seed', nCells);
      var poolMask = getFluidMaskBuf('pool', nCells);
      if (!three.fluidRegionKeys) three.fluidRegionKeys = {};
      var visCourses = Math.max(1, Math.min(courses, visibleCourses));
      var visCourseMask = (1 << visCourses) - 1;
      var ckArr = keys;
      for (var sci = 0; sci < ckArr.length; sci++) {
        var sc = cells[ckArr[sci]];
        var sfx = (sc.x - gMinX) * sub, sfz = (sc.y - gMinY) * sub;
        if (sc.fixture === 'stairs') {
          var stairH = Math.min(visCourses * CELL_M, (sc.stairCourses || 1) * CELL_M);
          for (var sxS = 0; sxS < sub; sxS++) {
            for (var szS = 0; szS < sub; szS++) {
              var stIdx = (sfz + szS) * cols + (sfx + sxS);
              solidMask[stIdx] = 0;
              if (stairH > bedMask[stIdx]) bedMask[stIdx] = stairH;
            }
          }
          continue;
        }
        var cm = getEffectiveCellCourseMask(sc, courses) & visCourseMask;
        if (cm === visCourseMask) {
          for (var sx = 0; sx < sub; sx++) {
            for (var sz = 0; sz < sub; sz++) {
              solidMask[(sfz + sz) * cols + (sfx + sx)] = 1;
            }
          }
        } else {
          // Find lowest missing course (sill) and contiguous ceiling height of the mid-wall opening
          var lowMiss = 0;
          while (lowMiss < visCourses && (cm & (1 << lowMiss))) lowMiss++;
          var highMiss = lowMiss;
          while (highMiss < visCourses && !(cm & (1 << highMiss))) highMiss++;
          var sillY = lowMiss * CELL_M;
          var ceilY = highMiss * CELL_M;
          for (var sxH = 0; sxH < sub; sxH++) {
            for (var szH = 0; szH < sub; szH++) {
              var hidx = (sfz + szH) * cols + (sfx + sxH);
              solidMask[hidx] = 0;
              bedMask[hidx] = sillY;
              holeTopMask[hidx] = ceilY;
            }
          }
        }
      }
      var inKeys = wTopo.inside ? Object.keys(wTopo.inside) : [];
      for (var ik = 0; ik < inKeys.length; ik++) {
        var inK = inKeys[ik];
        three.fluidRegionKeys[inK] = true;
        var ip = inK.split(',');
        var ifx = (Number(ip[0]) - gMinX) * sub, ifz = (Number(ip[1]) - gMinY) * sub;
        for (var isx = 0; isx < sub; isx++) {
          for (var isz = 0; isz < sub; isz++) {
            var pidx = (ifz + isz) * cols + (ifx + isx);
            if (!solidMask[pidx]) seedMask[pidx] = 1;
          }
        }
      }
      // Stamp prebuilt pool stairs / benches into bedMask strictly inside closed pool basins so water cascades down each step without leaking outside
      if (showComponents && stairsItems.length > 0) {
        var stTopY = courses * CELL_M;
        var stY1 = Math.max(0.65, stTopY - 0.27);
        var stY2 = Math.max(0.45, stTopY - 0.59);
        var stY3 = Math.max(0.25, Math.min(stY2 - 0.18, 0.54));
        var visCeilM = visCourses * CELL_M;
        for (var sti = 0; sti < stairsItems.length; sti++) {
          var stObj = stairsItems[sti];
          var isCornerSt = (stObj.model === 'horntrappa' || stObj.model === 'horntrappa_bank');
          var rotSt = isCornerSt
            ? (stObj.wallDir === 1 ? -Math.PI / 2 : stObj.wallDir === 2 ? Math.PI : stObj.wallDir === 3 ? Math.PI / 2 : 0)
            : (stObj.wallDir === 1 ? Math.PI / 2 : stObj.wallDir === 2 ? Math.PI : stObj.wallDir === 3 ? -Math.PI / 2 : 0);
          var cosT = Math.cos(rotSt), sinT = Math.sin(rotSt);
          var maxReach = isCornerSt ? 3.5 : Math.max(2.0, (stObj.spanM || 3.5) * 0.6 + 1.2);
          var minStX = Math.max(0, Math.floor((stObj.x + three.centerOffset.x - maxReach - ox) / dx));
          var maxStX = Math.min(cols - 1, Math.ceil((stObj.x + three.centerOffset.x + maxReach - ox) / dx));
          var minStZ = Math.max(0, Math.floor((stObj.z + three.centerOffset.z - maxReach - oz) / dx));
          var maxStZ = Math.min(rows - 1, Math.ceil((stObj.z + three.centerOffset.z + maxReach - oz) / dx));
          var stHalfW = stObj.model === 'gaveltrappa' ? (stObj.spanM || 3.5) * 0.5 : (stObj.model === 'sittbank' ? 0.75 : 0.5);
          var stXOff = stObj.model === 'trappa_1m_bank' ? -0.75 : 0;
          for (var szc = minStZ; szc <= maxStZ; szc++) {
            var wz = oz + (szc + 0.5) * dx - three.centerOffset.z - stObj.z;
            for (var sxc = minStX; sxc <= maxStX; sxc++) {
              var sIdx = szc * cols + sxc;
              if (solidMask[sIdx] || (inKeys.length > 0 && !seedMask[sIdx])) continue;
              var wx = ox + (sxc + 0.5) * dx - three.centerOffset.x - stObj.x;
              // Inverse of Three.js Y-rotation (rotation.y = rotSt)
              var lx = wx * cosT - wz * sinT;
              var lz = wx * sinT + wz * cosT;
              var stepH = 0;
              if (stObj.model === 'gaveltrappa' || stObj.model === 'trappa_1m' || stObj.model === 'trappa_1m_bank') {
                if (lx >= stXOff - stHalfW && lx <= stXOff + stHalfW && lz >= 0) {
                  if (lz <= 0.40) stepH = stY1;
                  else if (lz <= 0.80) stepH = stY2;
                  else if (lz <= 1.10) stepH = stY3;
                }
                if (stObj.model === 'trappa_1m_bank' && lx >= -0.25 && lx <= 1.25 && lz >= 0 && lz <= 0.40) {
                  stepH = Math.max(stepH, stY1);
                }
              } else if (stObj.model === 'sittbank') {
                if (lx >= -0.75 && lx <= 0.75 && lz >= 0 && lz <= 0.40) stepH = stY1;
              } else if (isCornerSt) {
                if (lx >= 0 && lz >= 0) {
                  var sumL = lx + lz;
                  if (sumL <= 0.75) stepH = stY1;
                  else if (sumL <= 1.30) stepH = stY2;
                  else if (sumL <= 1.85) stepH = stY3;
                }
                if (stObj.model === 'horntrappa_bank' && lx >= 1.85 && lx <= 3.35 && lz >= 0 && lz <= 0.40) {
                  stepH = Math.max(stepH, stY1);
                }
              }
              if (stepH > 0) {
                var cappedH = Math.min(visCeilM, stepH);
                if (cappedH > bedMask[sIdx]) {
                  bedMask[sIdx] = cappedH;
                  holeTopMask[sIdx] = 0;
                }
              }
            }
          }
        }
      }
      var regKeys = Object.keys(three.fluidRegionKeys);
      for (var rki = 0; rki < regKeys.length; rki++) {
        var rp = regKeys[rki].split(',');
        var rx = Number(rp[0]), ry = Number(rp[1]);
        if (rx < b.minX || rx > b.maxX || ry < b.minY || ry > b.maxY) continue;
        var rfx = (rx - gMinX) * sub, rfz = (ry - gMinY) * sub;
        for (var rsx = 0; rsx < sub; rsx++) {
          for (var rsz = 0; rsz < sub; rsz++) {
            var ridx = (rfz + rsz) * cols + (rfx + rsx);
            if (!solidMask[ridx]) poolMask[ridx] = 1;
          }
        }
      }
      var activeWaterY = Math.max(0.12, visCourses * CELL_M - 0.14);
      var setMask = null, riseMask = null;
      var fillInlets = null;
      if (!isDrainingToggle && three.flowFixtures && three.flowFixtures.length > 0) {
        if (!three._fluidInlets) three._fluidInlets = [];
        fillInlets = three._fluidInlets;
        fillInlets.length = 0;
        for (var fli = 0; fli < three.flowFixtures.length; fli++) {
          var flItem = three.flowFixtures[fli];
          if (flItem.kind === 'inlet') {
            fillInlets.push({
              x: flItem.x + three.centerOffset.x,
              z: flItem.z + three.centerOffset.z,
              dirX: flItem.dirX,
              dirZ: flItem.dirZ,
              flowDirX: flItem.flowDirX,
              flowDirZ: flItem.flowDirZ,
              inletY: flItem.inletY
            });
          }
        }
      }
      var ensureOpenPoolMask = function () {
        var hasMask = false;
        for (var pmi = 0; pmi < nCells; pmi++) {
          if (poolMask[pmi]) { hasMask = true; break; }
        }
        if (!hasMask) {
          for (var bx = b.minX + 1; bx <= b.maxX - 1; bx++) {
            for (var bz = b.minY + 1; bz <= b.maxY - 1; bz++) {
              var bfx = (bx - gMinX) * sub, bfz = (bz - gMinY) * sub;
              for (var bsx = 0; bsx < sub; bsx++) for (var bsz = 0; bsz < sub; bsz++) {
                var bidx = (bfz + bsz) * cols + (bfx + bsx);
                if (!solidMask[bidx]) { poolMask[bidx] = 1; hasMask = true; }
              }
            }
          }
        }
        return hasMask;
      };
      if (!isDrainingToggle) {
        if (three.fluidSeedMode === 'rise') {
          if (inKeys.length > 0) {
            riseMask = seedMask;
          } else {
            if (ensureOpenPoolMask()) {
              riseMask = poolMask;
              three.fluidHasHoleLeak = true;
            }
          }
        } else if (three.fluidSeedMode === 'instant' || !fluid.active) {
          if (inKeys.length > 0) {
            setMask = seedMask;
          } else if (ensureOpenPoolMask()) {
            setMask = poolMask;
            three.fluidHasHoleLeak = true;
          }
        }
      }
      fluid.configure({
        ox: ox, oz: oz, cols: cols, rows: rows, dx: dx,
        wallTop: visCourses * CELL_M,
        solid: solidMask,
        bed: bedMask,
        holeTop: holeTopMask,
        poolMask: poolMask,
        setMask: setMask,
        riseMask: riseMask,
        inlets: fillInlets,
        level: activeWaterY,
        rootX: -three.centerOffset.x,
        rootZ: -three.centerOffset.z
      });
      if (!isDrainingToggle && inKeys.length === 0) {
        three.fluidHasHoleLeak = true;
      }
      if (!isDrainingToggle && three.fluidSeedMode === 'none' && inKeys.length > 0) {
        // Fill newly enclosed dry basins or newly sealed breached basins up to max while leaving intact divided basins conserved
        var dryMask = null;
        var visitedIn = {};
        var fullCMask = (1 << visCourses) - 1;
        var anyOpenHole = false;
        for (var vi = 0; vi < inKeys.length; vi++) {
          var vk = inKeys[vi];
          if (visitedIn[vk]) continue;
          visitedIn[vk] = true;
          var cq = [vk], comp = [];
          var maxD = 0, minElev = Infinity;
          var hasOpenWallHole = false;
          while (cq.length > 0) {
            var curKey = cq.pop();
            comp.push(curKey);
            var cp = curKey.split(',');
            var cx = Number(cp[0]), cy = Number(cp[1]);
            var cfx = (cx - gMinX) * sub, cfz = (cy - gMinY) * sub;
            var cIdxF = cfz * cols + cfx;
            var cd = fluid.core.d[cIdxF];
            var cElev = fluid.core.bed[cIdxF] + cd;
            if (cd > maxD) maxD = cd;
            if (cElev < minElev) minElev = cElev;
            for (var cd2 = 0; cd2 < 4; cd2++) {
              var nk = keyOf(cx + cardDirs[cd2][0], cy + cardDirs[cd2][1]);
              if (wTopo.inside[nk] && !visitedIn[nk]) {
                visitedIn[nk] = true; cq.push(nk);
              } else if (cells[nk] && cells[nk].fixture !== 'stairs') {
                if ((getEffectiveCellCourseMask(cells[nk], courses) & fullCMask) !== fullCMask) {
                  hasOpenWallHole = true;
                }
              }
            }
          }
          if (hasOpenWallHole) anyOpenHole = true;
          if (!hasOpenWallHole && (maxD < 0.005 || (minElev < activeWaterY - 0.025 && (fluid.core.streamContinuous || fluid.hadBreachDrain || three.fluidHasHoleLeak || fluid.core.lostTotal > 0)))) {
            fluid.hadBreachDrain = false;
            fluid.core.drainOff = false;
            fluid.core.lostTotal = 0;
            fluid.core.breachOpenToGround = false;
            if (!dryMask) dryMask = getFluidMaskBuf('dry', nCells);
            for (var mi = 0; mi < comp.length; mi++) {
              var mp = comp[mi].split(',');
              var mfx = (Number(mp[0]) - gMinX) * sub, mfz = (Number(mp[1]) - gMinY) * sub;
              for (var msx = 0; msx < sub; msx++) for (var msz = 0; msz < sub; msz++) {
                var midx = (mfz + msz) * cols + (mfx + msx);
                if (!solidMask[midx]) dryMask[midx] = 1;
              }
            }
          } else if (hasOpenWallHole) {
            fluid.core.wake();
          } else if (!hasOpenWallHole && (fluid.core.streamContinuous || fluid.core.streamHasBreach || fluid.hadBreachDrain)) {
            fluid.hadBreachDrain = false;
            fluid.core.lostTotal = 0;
            fluid.core.breachOpenToGround = false;
            fluid.core.streamContinuous = false;
            fluid.core.streamHasBreach = false;
            fluid.core.streamActive = false;
            fluid.core.inletFillActive = false;
          }
        }
        three.fluidHasHoleLeak = anyOpenHole;
        if (dryMask) {
          if (fillInlets && fillInlets.length > 0) fluid.core.riseFromInlets(dryMask, fillInlets, activeWaterY);
          else fluid.core.riseMask(dryMask, activeWaterY);
        }
      } else if (!isDrainingToggle && three.fluidSeedMode === 'heightSync') {
        if (inKeys.length > 0) {
          var syncMask = getFluidMaskBuf('sync', nCells);
          var hasSync = false;
          for (var si = 0; si < nCells; si++) {
            if (seedMask[si] && fluid.core.d[si] > 0.05) { syncMask[si] = 1; hasSync = true; }
          }
          if (hasSync) fluid.core.setDepthMask(syncMask, activeWaterY);
        }
        // Clamp any remaining water so cutaway views never show water floating above visible courses
        var clampedAny = false;
        for (var ci2 = 0; ci2 < nCells; ci2++) {
          if (!solidMask[ci2] && fluid.core.d[ci2] > activeWaterY) {
            fluid.core.d[ci2] = activeWaterY;
            clampedAny = true;
          }
        }
        if (clampedAny) { fluid.core.version++; fluid.core.wake(); }
      }
      three.fluidSeedMode = 'none';
      fluid.setVisible(showWater || fluid.isDrainingOff());
      three.fluidPoolMask = poolMask;
      three.colliderGrid = fluid;
    } else if (!opts.deferFluid && fluid) {
      fluid.reset();
      fluid.setActive(false);
      three.fluidPoolMask = null;
      three.fluidSeedMode = showWater ? 'instant' : 'none';
      if (!b.empty) {
        var dcW = (b.maxX - b.minX + 1) + 2;
        var dcH = (b.maxY - b.minY + 1) + 2;
        var dcN = dcW * dcH;
        var dcMinX = b.minX - 1, dcMinY = b.minY - 1;
        if (!three._dryCollider || three._dryCollider.n !== dcN) {
          three._dryCollider = {
            n: dcN,
            solid: new Uint8Array(dcN),
            bed: new Float32Array(dcN),
            holeTop: new Float32Array(dcN),
            poolMask: new Uint8Array(dcN),
            d: null,
            vx: null,
            vz: null
          };
        }
        var dCore = three._dryCollider;
        dCore.W = dcW;
        dCore.H = dcH;
        dCore.dx = CELL_M;
        dCore.ox = (dcMinX - 0.5) * CELL_M;
        dCore.oz = (dcMinY - 0.5) * CELL_M;
        var visCMax = Math.max(1, Math.min(courses, visibleCourses));
        var visCMaskDry = (1 << visCMax) - 1;
        dCore.wallTop = visCMax * CELL_M;
        dCore.solid.fill(0);
        dCore.bed.fill(0);
        dCore.holeTop.fill(0);
        dCore.poolMask.fill(0);
        for (var dci = 0; dci < keys.length; dci++) {
          var dcCell = cells[keys[dci]];
          var dcx = dcCell.x - dcMinX, dcy = dcCell.y - dcMinY;
          if (dcx < 0 || dcx >= dcW || dcy < 0 || dcy >= dcH) continue;
          var dcIdx = dcy * dcW + dcx;
          if (dcCell.fixture === 'stairs') {
            dCore.bed[dcIdx] = Math.min(visCMax * CELL_M, (dcCell.stairCourses || 1) * CELL_M);
            continue;
          }
          var dcm = getEffectiveCellCourseMask(dcCell, courses) & visCMaskDry;
          if (dcm === visCMaskDry) {
            dCore.solid[dcIdx] = 1;
          } else {
            var lowM = 0;
            while (lowM < visCMax && (dcm & (1 << lowM))) lowM++;
            var highM = lowM;
            while (highM < visCMax && !(dcm & (1 << highM))) highM++;
            dCore.bed[dcIdx] = lowM * CELL_M;
            dCore.holeTop[dcIdx] = highM * CELL_M;
          }
        }
        var inK = wTopo.inside ? Object.keys(wTopo.inside) : [];
        for (var ikD = 0; ikD < inK.length; ikD++) {
          var ipD = inK[ikD].split(',');
          var ixD = Number(ipD[0]) - dcMinX, izD = Number(ipD[1]) - dcMinY;
          if (ixD >= 0 && ixD < dcW && izD >= 0 && izD < dcH) {
            var pidD = izD * dcW + ixD;
            if (!dCore.solid[pidD]) dCore.poolMask[pidD] = 1;
          }
        }
        three.colliderGrid = { core: dCore, offX: -three.centerOffset.x, offZ: -three.centerOffset.z };
      } else {
        three.colliderGrid = null;
      }
    }

    refreshRaycastTargets();

    rebuildMeasures3D();
    updateMeasureOverlay();
    rebuildPreviewGroup();
  }

  function refreshRaycastTargets() {
    if (!three.initialized) return;
    three.raycastTargets = [].concat(
      three.fixtureMeshes || [],
      three.stairMeshes || [],
      three.equipMeshes || [],
      three.pipeMeshes || [],
      three.bIronMeshes || [],
      three.blockMeshes || []
    );
    three.raycastTargetsWithRebar = three.raycastTargets.concat(three.rebarMeshes || []);
  }

  /** Updates start/end points of all pipes connected to a moved equipment item. */
  function syncPipesForEquip(eq, oldX, oldZ) {
    if (!eq) return;
    var yPort = (EQUIP_META[eq.type] && typeof EQUIP_META[eq.type].yPort === 'number') ? EQUIP_META[eq.type].yPort : 0.25;
    for (var i = 0; i < pipes.length; i++) {
      var p = pipes[i];
      if (!p.pts || p.pts.length < 2) continue;
      if (p.sourceKey === eq.id) {
        p.pts[0].x = eq.x;
        p.pts[0].y = yPort;
        p.pts[0].z = eq.z;
      }
      var lastIdx = p.pts.length - 1;
      if (p.targetKey === eq.id) {
        p.pts[lastIdx].x = eq.x;
        p.pts[lastIdx].y = yPort;
        p.pts[lastIdx].z = eq.z;
      } else if (!p.targetKey && p.targetType === eq.type && oldX !== undefined && oldZ !== undefined) {
        if (Math.hypot(p.pts[lastIdx].x - oldX, p.pts[lastIdx].z - oldZ) < 0.35) {
          p.targetKey = eq.id;
          p.pts[lastIdx].x = eq.x;
          p.pts[lastIdx].y = yPort;
          p.pts[lastIdx].z = eq.z;
        }
      }
    }
  }

  function simplifyPipePoints(pts) {
    if (!pts || pts.length <= 2) return pts ? pts.slice() : [];
    var dedup = [pts[0]];
    for (var i = 1; i < pts.length; i++) {
      var prev = dedup[dedup.length - 1];
      var cur = pts[i];
      if (i === pts.length - 1 || Math.hypot(cur.x - prev.x, cur.z - prev.z) >= 0.06) {
        dedup.push(cur);
      }
    }
    if (dedup.length <= 2) return dedup;
    var out = [dedup[0]];
    for (var j = 1; j < dedup.length - 1; j++) {
      var a = out[out.length - 1];
      var b = dedup[j];
      var c = dedup[j + 1];
      var dx = c.x - a.x, dz = c.z - a.z;
      var len = Math.hypot(dx, dz);
      if (len > 0.001) {
        var dist = Math.abs((b.x - a.x) * dz - (b.z - a.z) * dx) / len;
        if (dist < 0.05) continue;
      }
      out.push(b);
    }
    out.push(dedup[dedup.length - 1]);
    return out;
  }

  function mergeRemainingInletWithSupply(inletPipe, supplyPipe) {
    if (!inletPipe || !supplyPipe) return;
    if (supplyPipe.sourceType === 'tee') {
      var mergedPts = [inletPipe.pts[0]].concat(supplyPipe.pts.slice(1));
      inletPipe.pts = simplifyPipePoints(mergedPts);
      inletPipe.targetType = supplyPipe.targetType;
      inletPipe.targetKey = supplyPipe.targetKey;
      pipes = pipes.filter(function (pp) { return pp.id !== supplyPipe.id; });
    } else if (supplyPipe.targetType === 'tee') {
      var mergedPts2 = supplyPipe.pts.slice(0, -1).concat([inletPipe.pts[0]]);
      supplyPipe.pts = simplifyPipePoints(mergedPts2);
      supplyPipe.targetType = inletPipe.sourceType;
      supplyPipe.targetKey = inletPipe.sourceKey;
      pipes = pipes.filter(function (pp) { return pp.id !== inletPipe.id; });
    }
  }

  /** Removes a pipe by ID and dissolves any connected T-junction by merging the remaining inlet and supply pipe. */
  function removePipeById(pipeId) {
    var pDel = null;
    for (var i = 0; i < pipes.length; i++) {
      if (pipes[i].id === pipeId) { pDel = pipes[i]; break; }
    }
    if (!pDel) return;
    var remainingInlet = null;
    if (pDel.teeAt && pDel.teeAt.pipeId) {
      for (var h = 0; h < pipes.length; h++) {
        if (pipes[h].id === pDel.teeAt.pipeId) { remainingInlet = pipes[h]; break; }
      }
    } else {
      for (var j = 0; j < pipes.length; j++) {
        if (pipes[j].teeAt && pipes[j].teeAt.pipeId === pDel.id) {
          pipes[j].teeAt = null;
          remainingInlet = pipes[j];
          break;
        }
      }
    }
    pipes = pipes.filter(function (pp) { return pp.id !== pDel.id; });
    if (remainingInlet) {
      var supplyPipe = null;
      for (var s = 0; s < pipes.length; s++) {
        if (pipes[s].sourceType === 'tee' || pipes[s].targetType === 'tee') {
          supplyPipe = pipes[s];
          break;
        }
      }
      if (supplyPipe) mergeRemainingInletWithSupply(remainingInlet, supplyPipe);
    }
  }

  function removePipesForCellKey(cellKey) {
    if (!cellKey || pipes.length === 0) return;
    var parts = cellKey.split(',');
    var cellW = (parts.length === 2 && three.initialized) ? cellToWorld(Number(parts[0]), Number(parts[1])) : null;
    var toRemoveIds = [];
    for (var i = 0; i < pipes.length; i++) {
      var p = pipes[i];
      if (p.sourceKey === cellKey || p.targetKey === cellKey) {
        toRemoveIds.push(p.id);
      } else if (cellW && !p.targetKey && (p.targetType === 'inlet' || p.targetType === 'skimmer') && p.pts && p.pts.length >= 2) {
        var lp = p.pts[p.pts.length - 1];
        if (Math.hypot(lp.x - cellW.x, lp.z - cellW.z) < 0.30) toRemoveIds.push(p.id);
      }
    }
    for (var r = 0; r < toRemoveIds.length; r++) {
      removePipeById(toRemoveIds[r]);
    }
  }

  function syncPipesForCellMove(oldKey, newKey, newX, newZ) {
    var parts = oldKey ? oldKey.split(',') : [];
    var oldW = (parts.length === 2 && three.initialized) ? cellToWorld(Number(parts[0]), Number(parts[1])) : null;
    for (var i = 0; i < pipes.length; i++) {
      var p = pipes[i];
      if (!p.pts || p.pts.length < 2) continue;
      if (p.sourceKey === oldKey) {
        p.sourceKey = newKey;
        p.pts[0].x = newX;
        p.pts[0].z = newZ;
      }
      var lastIdx = p.pts.length - 1;
      if (p.targetKey === oldKey) {
        p.targetKey = newKey;
        p.pts[lastIdx].x = newX;
        p.pts[lastIdx].z = newZ;
      } else if (oldW && !p.targetKey && (p.targetType === 'inlet' || p.targetType === 'skimmer')) {
        if (Math.hypot(p.pts[lastIdx].x - oldW.x, p.pts[lastIdx].z - oldW.z) < 0.30) {
          p.targetKey = newKey;
          p.pts[lastIdx].x = newX;
          p.pts[lastIdx].z = newZ;
        }
      }
    }
  }

  var _tmpPipeVIn = null;
  var _tmpPipeVOut = null;
  function buildRoundedPipeCurve(pts, yDefault) {
    if (!pts || pts.length < 2) return null;
    if (!_tmpPipeVIn) {
      _tmpPipeVIn = new THREE.Vector3();
      _tmpPipeVOut = new THREE.Vector3();
    }
    var path = new THREE.CurvePath();
    var vecs = [];
    for (var i = 0; i < pts.length; i++) {
      var py = typeof pts[i].y === 'number' ? pts[i].y : yDefault;
      vecs.push(new THREE.Vector3(pts[i].x, py, pts[i].z));
    }
    if (vecs.length === 2) {
      path.add(new THREE.LineCurve3(vecs[0], vecs[1]));
      return path;
    }
    var curStart = vecs[0];
    for (var j = 1; j < vecs.length - 1; j++) {
      var prev = vecs[j - 1];
      var corner = vecs[j];
      var next = vecs[j + 1];
      _tmpPipeVIn.subVectors(corner, prev);
      _tmpPipeVOut.subVectors(next, corner);
      var lenIn = _tmpPipeVIn.length();
      var lenOut = _tmpPipeVOut.length();
      if (lenIn < 0.05 || lenOut < 0.05) continue;
      var rad = Math.min(0.45, lenIn * 0.4, lenOut * 0.4);
      var pEnter = corner.clone().addScaledVector(_tmpPipeVIn.normalize(), -rad);
      var pExit = corner.clone().addScaledVector(_tmpPipeVOut.normalize(), rad);
      if (curStart.distanceTo(pEnter) > 0.01) {
        path.add(new THREE.LineCurve3(curStart, pEnter));
      }
      path.add(new THREE.QuadraticBezierCurve3(pEnter, corner, pExit));
      curStart = pExit;
    }
    var last = vecs[vecs.length - 1];
    if (curStart.distanceTo(last) > 0.01) {
      path.add(new THREE.LineCurve3(curStart, last));
    }
    return path;
  }

  function findEquipNear(worldPt, maxDist) {
    for (var i = 0; i < equip.length; i++) {
      if (Math.hypot(equip[i].x - worldPt.x, equip[i].z - worldPt.z) <= maxDist) return equip[i];
    }
    return null;
  }

  /** Rebuilds pipe TubeGeometry meshes, T-junction collars, and flow curve metadata; refreshes raycast cache. */
  function rebuildPipesOnly(isDragging) {
    if (!three.initialized || !three.pipeGroup) return;
    while (three.pipeGroup.children.length > 0) {
      var child = three.pipeGroup.children[0];
      if (child.userData && child.userData.isTube && child.geometry) child.geometry.dispose();
      three.pipeGroup.remove(child);
    }
    three.pipeMeshes = [];
    three.pipeCurves = [];
    if (!showTechRoom || pipes.length === 0) {
      refreshRaycastTargets();
      requestRender();
      return;
    }

    if (!three.pipeCache) {
      var fadeUniforms = {
        uFadeStartY: { value: 1.0 },
        uFadeEndY: { value: 1.5 },
        uFadeMinAlpha: { value: 0.05 }
      };
      function makePipeFadeMat(hexCol) {
        var mat = new THREE.MeshStandardMaterial({
          color: hexCol,
          roughness: 0.45,
          transparent: true,
          depthWrite: true
        });
        mat.onBeforeCompile = function (shader) {
          shader.uniforms.uFadeStartY = fadeUniforms.uFadeStartY;
          shader.uniforms.uFadeEndY = fadeUniforms.uFadeEndY;
          shader.uniforms.uFadeMinAlpha = fadeUniforms.uFadeMinAlpha;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying float vPipeWorldY;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPipeWorldY = (modelMatrix * vec4(transformed, 1.0)).y;');
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uFadeStartY;\nuniform float uFadeEndY;\nuniform float uFadeMinAlpha;\nvarying float vPipeWorldY;')
            .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\nfloat fadeT = clamp((vPipeWorldY - uFadeStartY) / max(0.05, uFadeEndY - uFadeStartY), 0.0, 1.0);\ndiffuseColor.a *= mix(1.0, uFadeMinAlpha, fadeT);');
        };
        return mat;
      }
      three.pipeCache = {
        pipeMat: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45 }),
        pipeColdMat: new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.42 }),
        pipeWarmMat: new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42 }),
        pipeBackwashMat: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5 }),
        pipeFadeMat: makePipeFadeMat(0x111827),
        pipeColdFadeMat: makePipeFadeMat(0x2563eb),
        pipeWarmFadeMat: makePipeFadeMat(0xdc2626),
        pipeBackwashFadeMat: makePipeFadeMat(0x475569),
        fadeUniforms: fadeUniforms,
        teeMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35 }),
        fitMat: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.16 }),
        fitNutMat: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.20 }),
        fitFadeMat: makePipeFadeMat(0x334155),
        fitNutFadeMat: makePipeFadeMat(0x0f172a),
        fitBodyGeo: new THREE.CylinderGeometry(0.048, 0.048, 0.092, 14),
        fitNutGeo: new THREE.CylinderGeometry(0.056, 0.056, 0.030, 14),
        tCollarGeo: new THREE.SphereGeometry(0.072, 12, 12),
        tCyl1Geo: new THREE.CylinderGeometry(0.064, 0.064, 0.28, 14),
        tCyl2Geo: new THREE.CylinderGeometry(0.064, 0.064, 0.20, 14)
      };
    }
    var pc = three.pipeCache;
    var wEmNow = nightMode ? 0xef4444 : 0x000000;
    var cEmNow = nightMode ? 0x2563eb : 0x000000;
    var bEmNow = nightMode ? 0x64748b : 0x000000;
    var wIntNow = nightMode ? 0.68 : 0;
    var bIntNow = nightMode ? 0.42 : 0;
    pc.pipeWarmMat.emissive.setHex(wEmNow); pc.pipeWarmMat.emissiveIntensity = wIntNow;
    pc.pipeWarmFadeMat.emissive.setHex(wEmNow); pc.pipeWarmFadeMat.emissiveIntensity = wIntNow;
    pc.pipeColdMat.emissive.setHex(cEmNow); pc.pipeColdMat.emissiveIntensity = wIntNow;
    pc.pipeColdFadeMat.emissive.setHex(cEmNow); pc.pipeColdFadeMat.emissiveIntensity = wIntNow;
    pc.pipeBackwashMat.emissive.setHex(bEmNow); pc.pipeBackwashMat.emissiveIntensity = bIntNow;
    pc.pipeBackwashFadeMat.emissive.setHex(bEmNow); pc.pipeBackwashFadeMat.emissiveIntensity = bIntNow;
    var courses = Math.round(heightM / 0.25);
    var renderCourses = Math.max(1, Math.min(courses, visibleCourses));
    var hasHiddenCourses = renderCourses < courses;
    var visibleTopY = renderCourses * CELL_M;
    if (hasHiddenCourses) {
      pc.fadeUniforms.uFadeStartY.value = visibleTopY;
      pc.fadeUniforms.uFadeEndY.value = Math.max(visibleTopY + 0.12, (courses - 0.5) * CELL_M);
    }
    var pipeYDefault = 0.12;

    function computeTeeYaw(teePipe) {
      var tPt = teePipe.teeAt.pt;
      var stemDx = 0, stemDz = 0;
      for (var outIdx = 0; outIdx < pipes.length; outIdx++) {
        var op = pipes[outIdx];
        if (op.sourceType === 'tee' && op.pts && op.pts.length >= 2 && Math.hypot(op.pts[0].x - tPt.x, op.pts[0].z - tPt.z) < 0.25) {
          stemDx = op.pts[1].x - tPt.x;
          stemDz = op.pts[1].z - tPt.z;
          break;
        }
      }
      if (Math.hypot(stemDx, stemDz) < 0.01) {
        var inX = 0, inZ = 0;
        if (teePipe.pts && teePipe.pts.length >= 2) {
          var pPrev2 = teePipe.pts[teePipe.pts.length - 2];
          var d2x = pPrev2.x - tPt.x, d2z = pPrev2.z - tPt.z;
          var l2 = Math.hypot(d2x, d2z) || 1;
          inX += d2x / l2;
          inZ += d2z / l2;
        }
        for (var tip = 0; tip < pipes.length; tip++) {
          if (pipes[tip].id === teePipe.teeAt.pipeId && pipes[tip].pts && pipes[tip].pts.length >= 2) {
            var tpPrev = pipes[tip].pts[pipes[tip].pts.length - 2];
            var d1x = tpPrev.x - tPt.x, d1z = tpPrev.z - tPt.z;
            var l1 = Math.hypot(d1x, d1z) || 1;
            inX += d1x / l1;
            inZ += d1z / l1;
            break;
          }
        }
        if (Math.hypot(inX, inZ) > 0.01) {
          stemDx = -inX;
          stemDz = -inZ;
        } else if (teePipe.pts && teePipe.pts.length >= 2) {
          var pLast = teePipe.pts[teePipe.pts.length - 1];
          var pPrev = teePipe.pts[teePipe.pts.length - 2];
          stemDx = pPrev.z - pLast.z;
          stemDz = pLast.x - pPrev.x;
        }
      }
      return Math.hypot(stemDx, stemDz) > 0.01 ? Math.atan2(stemDx, stemDz) : 0;
    }

    var pipeTopo = getInnerWallTopology();
    function getFixturePipePort3D(cellKey) {
      var c = cells[cellKey];
      if (!c || !c.fixture) return null;
      var gKeys = getFixtureGroupKeys(cellKey);
      var avgX = 0, avgY = 0, cnt = 0;
      for (var gi = 0; gi < gKeys.length; gi++) {
        var gc = cells[gKeys[gi]];
        if (gc) { avgX += gc.x; avgY += gc.y; cnt++; }
      }
      if (cnt === 0) return null;
      var fpW = cellToWorld(avgX / cnt, avgY / cnt);
      var anchorCell = cells[gKeys[0]] || c;
      var nrm = getFixtureWallNormal(anchorCell.x, anchorCell.y, pipeTopo);
      var wallHmP = courses * CELL_M;
      var spec = getModelSpec3D(c.fixture, c.model);
      var centerY = Math.max(0.06, wallHmP - (spec.centerFromTopMm || 350) / 1000);
      if (c.fixture === 'skimmer') {
        var hH = (spec.housingHmm || 340) / 1000;
        var hD = (spec.housingDmm || 300) / 1000;
        var housingCenterY = Math.min(wallHmP - hH / 2, centerY - 0.04);
        var bottomY = Math.max(0.05, housingCenterY - hH / 2);
        return {
          key: gKeys[0] || cellKey,
          x: fpW.x - nrm.x * (hD / 2 + 0.02),
          y: bottomY,
          z: fpW.z - nrm.z * (hD / 2 + 0.02),
          axis: { x: 0, y: -1, z: 0 }
        };
      }
      if (c.fixture === 'inlet') {
        return {
          key: gKeys[0] || cellKey,
          x: fpW.x - nrm.x * 0.14,
          y: centerY,
          z: fpW.z - nrm.z * 0.14,
          axis: { x: -nrm.x, y: 0, z: -nrm.z }
        };
      }
      return {
        key: gKeys[0] || cellKey,
        x: fpW.x - nrm.x * 0.14,
        y: centerY,
        z: fpW.z - nrm.z * 0.14,
        axis: { x: -nrm.x, y: 0, z: -nrm.z }
      };
    }

    var _fitUp = new THREE.Vector3(0, 1, 0);
    var _fitDir = new THREE.Vector3();
    function addCompressionFitting(px, py, pz, dx, dy, dz) {
      var len = Math.hypot(dx, dy, dz);
      if (len < 1e-4) return;
      _fitDir.set(dx / len, dy / len, dz / len);
      var useFadeFit = Boolean(hasHiddenCourses && py > visibleTopY - 0.12);
      var fGrp = new THREE.Group();
      var bodyM = new THREE.Mesh(pc.fitBodyGeo, useFadeFit ? pc.fitFadeMat : pc.fitMat);
      bodyM.position.y = 0.044;
      var nutM = new THREE.Mesh(pc.fitNutGeo, useFadeFit ? pc.fitNutFadeMat : pc.fitNutMat);
      nutM.position.y = 0.072;
      fGrp.add(bodyM, nutM);
      fGrp.quaternion.setFromUnitVectors(_fitUp, _fitDir);
      fGrp.position.set(px, py, pz);
      three.pipeGroup.add(fGrp);
    }

    var segMult = isDragging ? 9 : 18;
    var segMin = isDragging ? 12 : 24;
    var radSegs = isDragging ? 7 : 10;

    for (var pIdx = 0; pIdx < pipes.length; pIdx++) {
      var pipeObj = pipes[pIdx];
      if (!pipeObj.pts || pipeObj.pts.length < 2) continue;
      var renderPts = pipeObj.pts.slice();
      var srcPort = null;
      var dstPort = null;
      var srcEqObj = null;
      var dstEqObj = null;
      if (pipeObj.sourceKey && cells[pipeObj.sourceKey]) {
        srcPort = getFixturePipePort3D(pipeObj.sourceKey);
        if (srcPort) {
          renderPts[0] = { x: srcPort.x, y: srcPort.y, z: srcPort.z };
          if (renderPts.length >= 2) {
            var lead1 = {
              x: srcPort.x + srcPort.axis.x * 0.11,
              y: Math.max(0.05, srcPort.y + srcPort.axis.y * 0.11),
              z: srcPort.z + srcPort.axis.z * 0.11
            };
            if (Math.hypot(renderPts[1].x - srcPort.x, (renderPts[1].y || pipeYDefault) - srcPort.y, renderPts[1].z - srcPort.z) > 0.16) {
              renderPts.splice(1, 0, lead1);
            }
          }
        }
      } else if (pipeObj.sourceKey) {
        var foundSource = false;
        for (var qIdx = 0; qIdx < equip.length; qIdx++) {
          if (equip[qIdx].id === pipeObj.sourceKey) {
            srcEqObj = equip[qIdx];
            var qMeta = EQUIP_META[srcEqObj.type];
            renderPts[0] = { x: srcEqObj.x, y: qMeta ? qMeta.yPort : 0.25, z: srcEqObj.z };
            foundSource = true;
            break;
          }
        }
        if (!foundSource) {
          for (var hqIdx = 0; hqIdx < hatches.length; hqIdx++) {
            if (hatches[hqIdx].id === pipeObj.sourceKey) {
              renderPts[0] = { x: hatches[hqIdx].x, y: 0.06, z: hatches[hqIdx].z };
              break;
            }
          }
        }
      }
      if (pipeObj.targetKey && cells[pipeObj.targetKey]) {
        dstPort = getFixturePipePort3D(pipeObj.targetKey);
        if (dstPort) {
          renderPts[renderPts.length - 1] = { x: dstPort.x, y: dstPort.y, z: dstPort.z };
          if (renderPts.length >= 2) {
            var prevEnd = renderPts[renderPts.length - 2];
            var leadEnd = {
              x: dstPort.x + dstPort.axis.x * 0.11,
              y: Math.max(0.05, dstPort.y + dstPort.axis.y * 0.11),
              z: dstPort.z + dstPort.axis.z * 0.11
            };
            if (Math.hypot(prevEnd.x - dstPort.x, (prevEnd.y || pipeYDefault) - dstPort.y, prevEnd.z - dstPort.z) > 0.16) {
              renderPts.splice(renderPts.length - 1, 0, leadEnd);
            }
          }
        }
      } else if (pipeObj.targetKey) {
        for (var dqIdx = 0; dqIdx < equip.length; dqIdx++) {
          if (equip[dqIdx].id === pipeObj.targetKey) {
            dstEqObj = equip[dqIdx];
            var dqMeta = EQUIP_META[dstEqObj.type];
            renderPts[renderPts.length - 1] = { x: dstEqObj.x, y: dqMeta ? dqMeta.yPort : 0.25, z: dstEqObj.z };
            break;
          }
        }
      }
      if (srcPort) {
        addCompressionFitting(srcPort.x, srcPort.y, srcPort.z, srcPort.axis.x, srcPort.axis.y, srcPort.axis.z);
      } else if (srcEqObj && renderPts.length >= 2) {
        var se0 = renderPts[0], se1 = renderPts[1];
        addCompressionFitting(se0.x, se0.y, se0.z, se1.x - se0.x, (se1.y || pipeYDefault) - se0.y, se1.z - se0.z);
      }
      if (dstPort) {
        addCompressionFitting(dstPort.x, dstPort.y, dstPort.z, dstPort.axis.x, dstPort.axis.y, dstPort.axis.z);
      } else if (dstEqObj && renderPts.length >= 2) {
        var deLast = renderPts[renderPts.length - 1], dePrev = renderPts[renderPts.length - 2];
        addCompressionFitting(deLast.x, deLast.y, deLast.z, dePrev.x - deLast.x, (dePrev.y || pipeYDefault) - deLast.y, dePrev.z - deLast.z);
      }

      if (pipeObj.teeAt && pipeObj.teeAt.pt && renderPts.length >= 2) {
        var tPtA = pipeObj.teeAt.pt;
        var tyA = typeof tPtA.y === 'number' ? tPtA.y : pipeYDefault;
        var yawA = computeTeeYaw(pipeObj);
        var sxA = Math.cos(yawA), szA = -Math.sin(yawA);
        var prevA = renderPts[renderPts.length - 2];
        var signA = ((prevA.x - tPtA.x) * sxA + (prevA.z - tPtA.z) * szA) >= 0 ? 1 : -1;
        renderPts[renderPts.length - 1] = { x: tPtA.x + signA * sxA * 0.28, y: tyA, z: tPtA.z + signA * szA * 0.28 };
        renderPts.push({ x: tPtA.x + signA * sxA * 0.13, y: tyA, z: tPtA.z + signA * szA * 0.13 });
      } else if (pipeObj.sourceType === 'tee' && renderPts.length >= 2) {
        for (var tkOut = 0; tkOut < pipes.length; tkOut++) {
          if (pipes[tkOut].teeAt && pipes[tkOut].teeAt.pt && Math.hypot(pipes[tkOut].teeAt.pt.x - renderPts[0].x, pipes[tkOut].teeAt.pt.z - renderPts[0].z) < 0.25) {
            var tPtO = pipes[tkOut].teeAt.pt;
            var tyO = typeof tPtO.y === 'number' ? tPtO.y : pipeYDefault;
            var yawO = computeTeeYaw(pipes[tkOut]);
            var stxO = Math.sin(yawO), stzO = Math.cos(yawO);
            renderPts[0] = { x: tPtO.x + stxO * 0.14, y: tyO, z: tPtO.z + stzO * 0.14 };
            renderPts.splice(1, 0, { x: tPtO.x + stxO * 0.28, y: tyO, z: tPtO.z + stzO * 0.28 });
            break;
          }
        }
      } else {
        for (var tkIn = 0; tkIn < pipes.length; tkIn++) {
          var joiner = pipes[tkIn];
          if (joiner.teeAt && joiner.teeAt.pipeId === pipeObj.id && joiner.teeAt.pt && renderPts.length >= 2) {
            var tPtB = joiner.teeAt.pt;
            var lastB = renderPts[renderPts.length - 1];
            if (Math.hypot(lastB.x - tPtB.x, lastB.z - tPtB.z) < 0.35) {
              var tyB = typeof tPtB.y === 'number' ? tPtB.y : pipeYDefault;
              var yawB = computeTeeYaw(joiner);
              var sxB = Math.cos(yawB), szB = -Math.sin(yawB);
              var prevB = renderPts[renderPts.length - 2];
              var signB = ((prevB.x - tPtB.x) * sxB + (prevB.z - tPtB.z) * szB) >= 0 ? 1 : -1;
              renderPts[renderPts.length - 1] = { x: tPtB.x + signB * sxB * 0.28, y: tyB, z: tPtB.z + signB * szB * 0.28 };
              renderPts.push({ x: tPtB.x + signB * sxB * 0.13, y: tyB, z: tPtB.z + signB * szB * 0.13 });
            }
            break;
          }
        }
      }

      var curve = buildRoundedPipeCurve(renderPts, pipeYDefault);
      if (curve) {
        var reachesHidden = false;
        if (hasHiddenCourses) {
          for (var rpi = 0; rpi < renderPts.length; rpi++) {
            var rpy = typeof renderPts[rpi].y === 'number' ? renderPts[rpi].y : pipeYDefault;
            if (rpy > visibleTopY + 0.001) {
              reachesHidden = true;
              break;
            }
          }
        }
        var tubeGeo = new THREE.TubeGeometry(curve, Math.max(segMin, renderPts.length * segMult), 0.036, radSegs, false);
        var isBackwash = Boolean(pipeObj.isBackwash || pipeObj.targetType === 'backwash');
        var isWarm = !isBackwash && (pipeObj.sourceType === 'inlet' || pipeObj.sourceType === 'tee' || pipeObj.targetType === 'inlet' || pipeObj.targetType === 'tee' || (pipeObj.sourceType === 'heatpump' && pipeObj.targetType !== 'filter'));
        var basePipeMat = showAnimations
          ? (isBackwash ? pc.pipeBackwashMat : (isWarm ? pc.pipeWarmMat : pc.pipeColdMat))
          : pc.pipeMat;
        var fadePipeMat = showAnimations
          ? (isBackwash ? pc.pipeBackwashFadeMat : (isWarm ? pc.pipeWarmFadeMat : pc.pipeColdFadeMat))
          : pc.pipeFadeMat;
        var tubeMesh = new THREE.Mesh(tubeGeo, reachesHidden ? fadePipeMat : basePipeMat);
        tubeMesh.userData = { pipeId: pipeObj.id, pipeLabel: isBackwash ? 'Backspolning 50 mm' : 'Slang 50 mm', isTube: true };
        three.pipeGroup.add(tubeMesh);
        three.pipeMeshes.push(tubeMesh);
        function flowRank(t) {
          if (t === 'skimmer') return 0;
          if (t === 'pump') return 1;
          if (t === 'filter') return 2;
          if (t === 'heatpump') return 3;
          if (t === 'chlorinator') return 3.5;
          if (t === 'tee') return 4;
          if (t === 'inlet') return 5;
          if (t === 'backwash') return 6;
          return -1;
        }
        var inferredDst = pipeObj.targetType || (pipeObj.teeAt ? 'tee' : '');
        if (!inferredDst && renderPts.length >= 2) {
          var endPt = renderPts[renderPts.length - 1];
          var endEq = findEquipNear(endPt, 0.7);
          if (endEq) inferredDst = endEq.type;
          else {
            var hasTeeEnd = false;
            for (var tiChk = 0; tiChk < pipes.length; tiChk++) {
              var tChk = pipes[tiChk].teeAt;
              if (tChk && tChk.pt && Math.hypot(tChk.pt.x - endPt.x, tChk.pt.z - endPt.z) <= 0.5) {
                hasTeeEnd = true;
                break;
              }
            }
            if (hasTeeEnd) inferredDst = 'tee';
            else {
              var endC = worldToCell(endPt.x, endPt.z);
              var endCellObj = cells[keyOf(endC.x, endC.y)];
              if (endCellObj && (endCellObj.fixture === 'inlet' || endCellObj.fixture === 'skimmer')) {
                inferredDst = endCellObj.fixture;
              }
            }
          }
        }
        var rSrc = flowRank(pipeObj.sourceType);
        var rDst = flowRank(inferredDst);
        var flowDir = 1;
        if (isBackwash) {
          flowDir = (pipeObj.sourceType === 'filter') ? 1 : -1;
        } else if (rSrc !== -1 && rDst !== -1) {
          flowDir = (rSrc > rDst) ? -1 : 1;
        } else if (pipeObj.sourceType === 'inlet' || pipeObj.sourceType === 'tee') {
          flowDir = -1;
        } else if (pipeObj.sourceType === 'skimmer') {
          flowDir = 1;
        }
        var curveLen = Math.max(0.2, curve.getLength());
        three.pipeCurves.push({ curve: curve, len: curveLen, flowDir: flowDir, isWarm: isWarm, isBackwash: isBackwash });
      }
      if (pipeObj.teeAt && pipeObj.teeAt.pt) {
        var ty = typeof pipeObj.teeAt.pt.y === 'number' ? pipeObj.teeAt.pt.y : pipeYDefault;
        var teeGrp = new THREE.Group();
        var tCollar = new THREE.Mesh(pc.tCollarGeo, pc.teeMat);
        tCollar.userData = { teePipeId: pipeObj.id, pipeId: pipeObj.id, pipeLabel: 'T-koppling 50 mm' };
        var tCyl1 = new THREE.Mesh(pc.tCyl1Geo, pc.teeMat);
        tCyl1.rotation.z = Math.PI / 2;
        tCyl1.userData = { teePipeId: pipeObj.id, pipeId: pipeObj.id, pipeLabel: 'T-koppling 50 mm' };
        var tCyl2 = new THREE.Mesh(pc.tCyl2Geo, pc.teeMat);
        tCyl2.rotation.x = Math.PI / 2;
        tCyl2.position.z = 0.05;
        tCyl2.userData = { teePipeId: pipeObj.id, pipeId: pipeObj.id, pipeLabel: 'T-koppling 50 mm' };
        teeGrp.add(tCollar, tCyl1, tCyl2);
        teeGrp.rotation.y = computeTeeYaw(pipeObj);
        teeGrp.position.set(pipeObj.teeAt.pt.x, ty, pipeObj.teeAt.pt.z);
        three.pipeGroup.add(teeGrp);
        three.pipeMeshes.push(tCollar, tCyl1, tCyl2);
      }
    }
    refreshRaycastTargets();
    requestRender();
  }

  function getThreeCanvasHeight() {
    var vw = window.innerWidth || 1024;
    if (vw < 640) {
      return Math.max(260, Math.min(340, Math.round((window.innerHeight || 720) * 0.42)));
    }
    if (vw < 1024) return 420;
    return 520;
  }

  function resizeThreeScene() {
    var wrap = document.getElementById('d2-webgl-container');
    if (!wrap || !three.initialized || !three.renderer || !three.camera) return;
    var w = wrap.clientWidth;
    var h = getThreeCanvasHeight();
    if (w <= 0) return;
    three.camera.aspect = w / h;
    three.camera.updateProjectionMatrix();
    three.renderer.setSize(w, h);
    requestRender();
    needsMeasureProj = true;
  }

  function initThreeScene() {
    var wrap = document.getElementById('d2-webgl-container');
    if (!window.THREE || three.initialized) return;

    var width = wrap.clientWidth || 800;
    var height = getThreeCanvasHeight();
    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf1f5f9);

    var camera = new THREE.PerspectiveCamera(3, width / height, 0.5, 5000);
    var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    wrap.appendChild(renderer.domElement);
    window.addEventListener('resize', resizeThreeScene);

    var controls = THREE.OrbitControls ? new THREE.OrbitControls(camera, renderer.domElement) : null;
    if (controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.14;
      controls.rotateSpeed = 0.42;
      controls.minDistance = 2;
      controls.maxDistance = 1200;
      if (THREE.TOUCH) {
        controls.touches = {
          ONE: THREE.TOUCH.PAN,
          TWO: THREE.TOUCH.DOLLY_ROTATE
        };
      }
      controls.addEventListener('change', function () {
        requestRender();
        needsMeasureProj = true;
        if (hasActiveDrawing && !three.anim) {
          if (three.camSaveTimer) clearTimeout(three.camSaveTimer);
          three.camSaveTimer = setTimeout(function () {
            three.camSaveTimer = null;
            if (hasActiveDrawing && !three.anim) saveToCookie(false);
          }, 300);
        }
      });
      controls.addEventListener('end', function () {
        if (three.camSaveTimer) {
          clearTimeout(three.camSaveTimer);
          three.camSaveTimer = null;
        }
        if (hasActiveDrawing && !three.anim) saveToCookie(false);
      });
      // Center camera toward cursor position when zooming in
      var _zoomRay = new THREE.Raycaster();
      var _zoomMouse = new THREE.Vector2();
      var _zoomPlane = new THREE.Plane();
      var _zoomHit = new THREE.Vector3();
      var _zoomFwd = new THREE.Vector3();
      var _zoomDelta = new THREE.Vector3();
      renderer.domElement.addEventListener('wheel', function (e) {
        if (!controls.enableZoom || e.deltaY >= 0 || three.anim) return;
        var rect = renderer.domElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        _zoomMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _zoomMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        _zoomRay.setFromCamera(_zoomMouse, camera);
        if (cameraMode === 'side') {
          camera.getWorldDirection(_zoomFwd);
          _zoomPlane.setFromNormalAndCoplanarPoint(_zoomFwd, controls.target);
        } else {
          _zoomPlane.set(THREE.Object3D.DefaultUp, -controls.target.y);
        }
        if (!_zoomRay.ray.intersectPlane(_zoomPlane, _zoomHit)) {
          camera.getWorldDirection(_zoomFwd);
          _zoomPlane.setFromNormalAndCoplanarPoint(_zoomFwd, controls.target);
          if (!_zoomRay.ray.intersectPlane(_zoomPlane, _zoomHit)) return;
        }
        _zoomDelta.subVectors(_zoomHit, controls.target);
        var dLen = _zoomDelta.length();
        if (dLen < 0.001) return;
        var shiftFrac = Math.min(0.065, Math.max(0.012, Math.abs(e.deltaY) * 0.0005));
        if (dLen * shiftFrac > 1.2) shiftFrac = 1.2 / dLen;
        _zoomDelta.multiplyScalar(shiftFrac);
        controls.target.add(_zoomDelta);
        camera.position.add(_zoomDelta);
        requestRender();
      }, { capture: true, passive: true });
    }

    var ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
    scene.add(ambientLight);
    var dir = new THREE.DirectionalLight(0xffffff, 0.56);
    dir.position.set(1.0, 24, 0.8);
    dir.castShadow = true;
    dir.shadow.mapSize.set(2048, 2048);
    dir.shadow.radius = 2.4;
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 55;
    dir.shadow.camera.left = -15;
    dir.shadow.camera.right = 15;
    dir.shadow.camera.top = 15;
    dir.shadow.camera.bottom = -15;
    dir.shadow.bias = -0.0005;
    dir.shadow.normalBias = 0.02;
    scene.add(dir);
    var fillDir = new THREE.DirectionalLight(0xffffff, 0.28);
    fillDir.position.set(12, 16, 10);
    fillDir.castShadow = false;
    scene.add(fillDir);
    var shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.34, transparent: true, depthWrite: false });
    var shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.002;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);
    three.shadowPlaneMat = shadowPlaneMat;
    var dayGrid = new THREE.GridHelper(24, 96, 0x94a3b8, 0xe2e8f0);
    var nightGrid = new THREE.GridHelper(24, 96, 0x334155, 0x131d31);
    nightGrid.visible = false;
    scene.add(dayGrid, nightGrid);

    var worldGroup = new THREE.Group();
    var poolLightsGroup = new THREE.Group();
    var pipeGroup = new THREE.Group();
    var measureGroup = new THREE.Group();
    var previewGroup = new THREE.Group();
    var effectGroup = new THREE.Group();
    scene.add(worldGroup, poolLightsGroup, pipeGroup, measureGroup, previewGroup, effectGroup);

    three.initialized = true;
    three.renderer = renderer;
    three.scene = scene;
    three.camera = camera;
    three.controls = controls;
    three.ambientLight = ambientLight;
    three.dirLight = dir;
    three.fillLight = fillDir;
    three.dayGrid = dayGrid;
    three.nightGrid = nightGrid;
    three.worldGroup = worldGroup;
    three.poolLightsGroup = poolLightsGroup;
    three.pipeGroup = pipeGroup;
    three.measureGroup = measureGroup;
    three.previewGroup = previewGroup;
    three.effectGroup = effectGroup;
    three.requestRender = requestRender;
    three.getHitOnGrid = getHitOnGrid;
    three.raycastFluidPointer = raycastFluidPointer;
    applyDayNightTheme();

    // Capture-phase Ctrl (orbit around pool) or Alt (pan) across all tools and camera modes
    var ctrlOrbit = null;
    function startCtrlOrbit(e) {
      if (cameraMode !== '3d') enterFree3DFromCurrentView();
      controls.enableRotate = true;
      controls.enablePan = true;
      controls.mouseButtons.LEFT = null;
      ctrlOrbit = { lastX: e.clientX, lastY: e.clientY, pointerId: e.pointerId };
      renderer.domElement.style.cursor = 'grabbing';
      if (renderer.domElement.setPointerCapture && e.pointerId !== undefined) {
        try { renderer.domElement.setPointerCapture(e.pointerId); } catch (err) { }
      }
      e.stopImmediatePropagation();
      e.preventDefault();
    }

    renderer.domElement.addEventListener('pointerdown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.button === 0) {
        startCtrlOrbit(e);
        return;
      }
      if (e.altKey && e.button === 0) {
        controls.enableRotate = true;
        controls.enablePan = true;
        controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
        renderer.domElement.style.cursor = 'grabbing';
      }
    }, true);

    window.addEventListener('pointermove', function (e) {
      if (!ctrlOrbit) return;
      var dx = e.clientX - ctrlOrbit.lastX;
      var dy = e.clientY - ctrlOrbit.lastY;
      ctrlOrbit.lastX = e.clientX;
      ctrlOrbit.lastY = e.clientY;
      var offset = new THREE.Vector3().subVectors(camera.position, controls.target);
      var sph = new THREE.Spherical().setFromVector3(offset);
      var rotSpeed = 0.0065;
      sph.theta -= dx * rotSpeed;
      sph.phi = Math.max(0.05, Math.min(Math.PI / 2 - 0.02, sph.phi - dy * rotSpeed));
      offset.setFromSpherical(sph);
      camera.position.copy(controls.target).add(offset);
      var prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
      cameraYawRad = getCurrentCameraAzimuth();
      requestRender();
      needsMeasureProj = true;
    });

    function endCtrlOrbit() {
      if (!ctrlOrbit) return;
      if (renderer.domElement.releasePointerCapture && ctrlOrbit.pointerId !== undefined) {
        try { renderer.domElement.releasePointerCapture(ctrlOrbit.pointerId); } catch (err) { }
      }
      ctrlOrbit = null;
      syncOrbitMouseButtons();
      if (hasActiveDrawing) saveToCookie(false);
    }

    window.addEventListener('pointerup', function () {
      endCtrlOrbit();
      syncOrbitMouseButtons();
    });
    window.addEventListener('pointercancel', endCtrlOrbit);

    var raycaster = new THREE.Raycaster();
    var mouse = new THREE.Vector2();
    var topPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    var paintMode = null;

    var _sidePlane = new THREE.Plane();
    var _sideNorm = new THREE.Vector3();
    var _sideHitVec = new THREE.Vector3();
    function getSideDragHit(evt, anchorPt) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      camera.getWorldDirection(_sideNorm);
      _sidePlane.setFromNormalAndCoplanarPoint(_sideNorm, anchorPt);
      if (!raycaster.ray.intersectPlane(_sidePlane, _sideHitVec)) return null;
      return { pt: worldToCell(_sideHitVec.x, _sideHitVec.z), corner: worldToCorner(_sideHitVec.x, _sideHitVec.z), world: _sideHitVec };
    }

    function resolveBlockHitMeta(hit) {
      if (!hit || !hit.object || !hit.object.userData) return null;
      var ud = hit.object.userData;
      var meta = null;
      if (hit.instanceId !== undefined && ud.instanceMeta) {
        meta = ud.instanceMeta[hit.instanceId] || null;
      } else {
        meta = ud.blockCell || null;
      }
      if (!meta) return null;
      var subX = meta.x, subY = meta.y;
      if (hit.point && (meta.spanX > 1 || meta.spanZ > 1)) {
        var rDir = raycaster.ray.direction;
        var sc = worldToCell(hit.point.x + rDir.x * 0.02, hit.point.z + rDir.z * 0.02);
        subX = Math.max(meta.x, Math.min(meta.x + (meta.spanX || 1) - 1, sc.x));
        subY = Math.max(meta.y, Math.min(meta.y + (meta.spanZ || 1) - 1, sc.y));
      }
      return {
        x: meta.x,
        y: meta.y,
        subX: subX,
        subY: subY,
        spanX: meta.spanX || 1,
        spanZ: meta.spanZ || 1,
        course: meta.course
      };
    }

    function resolveFixtureMeta(hit) {
      if (!hit || !hit.object || !hit.object.userData) return {};
      var ud = hit.object.userData;
      if (hit.instanceId !== undefined && ud.instanceMeta) {
        return ud.instanceMeta[hit.instanceId] || ud;
      }
      return ud;
    }

    var _tmpHoleMin = new THREE.Vector3();
    var _tmpHoleMax = new THREE.Vector3();
    var _tmpHoleBox = new THREE.Box3();
    var _tmpHoleHit = new THREE.Vector3();
    function pickMidWallHole(ray) {
      var courses = getCourseCount();
      var fullMask = getFullCourseMask(courses);
      var visC = Math.max(1, Math.min(courses, visibleCourses));
      var ro = ray.origin;
      var keys = Object.keys(cells);
      var best = null, bestD2 = Infinity;
      for (var i = 0; i < keys.length; i++) {
        var c = cells[keys[i]];
        if (!c || c.fixture === 'stairs' || typeof c.courseMask !== 'number') continue;
        var cm = getEffectiveCellCourseMask(c, courses);
        if (cm === fullMask) continue;
        var cw = cellToWorld(c.x, c.y);
        for (var cr = 0; cr < visC; cr++) {
          if (cm & (1 << cr)) continue;
          var minY = cr * CELL_M;
          _tmpHoleMin.set(cw.x - CELL_M * 0.5, minY, cw.z - CELL_M * 0.5);
          _tmpHoleMax.set(cw.x + CELL_M * 0.5, minY + CELL_M, cw.z + CELL_M * 0.5);
          _tmpHoleBox.set(_tmpHoleMin, _tmpHoleMax);
          if (ray.intersectBox(_tmpHoleBox, _tmpHoleHit)) {
            var d2 = ro.distanceToSquared(_tmpHoleHit);
            if (d2 < bestD2) {
              bestD2 = d2;
              best = { x: c.x, y: c.y, course: cr, d2: d2, world: _tmpHoleHit.clone() };
            }
          }
        }
      }
      if (best && three.blockMeshes && three.blockMeshes.length > 0) {
        var blkHits = raycaster.intersectObjects(three.blockMeshes, false);
        if (blkHits.length > 0 && blkHits[0].distance * blkHits[0].distance + 0.005 < best.d2) {
          return null;
        }
      }
      return best;
    }

    function buildBlockCoursePts(meta, singleCellOnly) {
      if (singleCellOnly) return [{ x: meta.subX, y: meta.subY }];
      var pts = [];
      for (var dx = 0; dx < (meta.spanX || 1); dx++) {
        for (var dz = 0; dz < (meta.spanZ || 1); dz++) {
          pts.push({ x: meta.x + dx, y: meta.y + dz });
        }
      }
      return pts;
    }

    /** Resolves column vs single-course erase target from pointer elevation on the topmost vs lower part of a block. */
    function resolveEraseBlockIntent(hit, meta, singleCellOnly) {
      var courses = getCourseCount();
      var visC = Math.max(1, Math.min(courses, visibleCourses));
      var c = cells[keyOf(meta.subX, meta.subY)];
      var cm = c ? (getEffectiveCellCourseMask(c, courses) & ((1 << visC) - 1)) : ((1 << visC) - 1);
      var topCourse = 0;
      for (var cr = visC - 1; cr >= 0; cr--) {
        if (cm & (1 << cr)) { topCourse = cr; break; }
      }
      var pts = buildBlockCoursePts(meta, singleCellOnly);
      if (cameraMode === 'top' || typeof meta.course !== 'number') {
        return { mode: 'column', course: topCourse, topCourse: topCourse, pts: pts };
      }
      var hitY = (hit && hit.point) ? hit.point.y : (meta.course * CELL_M + CELL_M * 0.5);
      if (meta.course === topCourse && hitY >= topCourse * CELL_M + CELL_M * 0.52) {
        return { mode: 'column', course: topCourse, topCourse: topCourse, pts: pts };
      }
      return { mode: 'course', course: meta.course, topCourse: topCourse, pts: pts };
    }

    /** Locks continuous paint/erase drag along the initial X or Z axis with clean corner switching. */
    function applyPaintAxisLock(pm, tx, ty, tieOrient) {
      var adx = Math.abs(tx - pm.startX);
      var ady = Math.abs(ty - pm.startY);
      if (!pm.lockAxis && (adx >= 1 || ady >= 1)) {
        if (adx > ady) pm.lockAxis = 'x';
        else if (ady > adx) pm.lockAxis = 'z';
        else pm.lockAxis = (tieOrient === 'h') ? 'x' : 'z';
      }
      if (pm.lockAxis === 'x') {
        if (ady <= 1) ty = pm.startY;
        else if (ady >= 3) {
          pm.startY = ty;
          pm.lockAxis = (ady > adx) ? 'z' : 'x';
        }
      } else if (pm.lockAxis === 'z') {
        if (adx <= 1) tx = pm.startX;
        else if (adx >= 3) {
          pm.startX = tx;
          pm.lockAxis = (adx > ady) ? 'x' : 'z';
        }
      }
      return { x: tx, y: ty };
    }

    var _sideDefaultAnchor = new THREE.Vector3(0, 0.5, 0);
    function getSidePlacementHit(evt) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      if (tool === 'block') {
        var sHole = pickMidWallHole(raycaster.ray);
        if (sHole) {
          return {
            pt: { x: sHole.x, y: sHole.y },
            corner: worldToCorner(sHole.world.x, sHole.world.z),
            world: sHole.world,
            hitEquipId: null,
            holeCourse: sHole.course
          };
        }
      }
      var sHits = raycaster.intersectObjects(three.raycastTargets || [], false);
      for (var i = 0; i < sHits.length; i++) {
        var sMeta = resolveBlockHitMeta(sHits[i]);
        if (sMeta) {
          return {
            pt: { x: sMeta.subX, y: sMeta.subY },
            corner: worldToCorner(sHits[i].point.x, sHits[i].point.z),
            world: sHits[i].point.clone(),
            hitEquipId: null
          };
        }
        var ud = sHits[i].object.userData || {};
        if (ud.equipId || ud.pipeId || ud.teePipeId || ud.hatchId) {
          return {
            pt: worldToCell(sHits[i].point.x, sHits[i].point.z),
            corner: worldToCorner(sHits[i].point.x, sHits[i].point.z),
            world: sHits[i].point.clone(),
            hitEquipId: ud.equipId || null
          };
        }
      }
      var anchor = (three.controls && three.controls.target) ? three.controls.target : _sideDefaultAnchor;
      var sPlaneHit = getSideDragHit(evt, anchor);
      if (!sPlaneHit) return null;
      return {
        pt: sPlaneHit.pt,
        corner: sPlaneHit.corner,
        world: new THREE.Vector3(sPlaneHit.world.x, (EQUIP_META[tool] || tool === 'hatch') ? 0 : Math.max(0.12, sPlaneHit.world.y), sPlaneHit.world.z),
        hitEquipId: null
      };
    }

    var _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    var _groundHitVec = new THREE.Vector3();
    function getGroundHit(evt, yLevel) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      _groundPlane.constant = -(yLevel || 0);
      return raycaster.ray.intersectPlane(_groundPlane, _groundHitVec) ? _groundHitVec : null;
    }

    /** Projects pointer coordinates onto the active ground/wall plane or raycasts existing blocks for fixture tools. */
    function getHitOnGrid(evt) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      if (tool === 'block' && cameraMode === '3d') {
        var hole3D = pickMidWallHole(raycaster.ray);
        if (hole3D) {
          return {
            pt: { x: hole3D.x, y: hole3D.y },
            corner: worldToCorner(hole3D.world.x, hole3D.world.z),
            world: hole3D.world,
            holeCourse: hole3D.course
          };
        }
      }
      if ((tool === 'skimmer' || tool === 'inlet' || tool === 'light' || tool === 'jetstream' || tool === 'erase') && three.blockMeshes && three.blockMeshes.length > 0) {
        var bHits = raycaster.intersectObjects(three.blockMeshes, false);
        if (bHits.length > 0) {
          var bc = resolveBlockHitMeta(bHits[0]);
          if (bc && cells[keyOf(bc.subX, bc.subY)]) {
            return { pt: { x: bc.subX, y: bc.subY }, corner: worldToCorner(bHits[0].point.x, bHits[0].point.z), world: bHits[0].point };
          }
        }
      }
      topPlane.constant = (EQUIP_META[tool] || tool === 'hatch' || tool === 'block') ? 0 : -(Math.round(heightM / 0.25) * CELL_M);
      var hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(topPlane, hit)) return null;
      return { pt: worldToCell(hit.x, hit.z), corner: worldToCorner(hit.x, hit.z), world: hit };
    }

    function pickDirectFixtureHit() {
      if (!showComponents || !three.fixtureMeshes || three.fixtureMeshes.length === 0) return null;
      var fxHits = raycaster.intersectObjects(three.fixtureMeshes, false);
      if (!fxHits.length) return null;
      var fh = fxHits[0];
      var ud = resolveFixtureMeta(fh);
      if (!ud.cellKey || !cells[ud.cellKey]) return null;
      if (cameraMode === '3d' && three.blockMeshes && three.blockMeshes.length > 0) {
        var blkHits = raycaster.intersectObjects(three.blockMeshes, false);
        if (blkHits.length > 0 && blkHits[0].distance + 0.04 < fh.distance) {
          var bud = resolveBlockHitMeta(blkHits[0]);
          var fxKeys = ud.fixtureGroupKeys || [ud.cellKey];
          var sameWallBlock = false;
          if (bud) {
            for (var fki = 0; fki < fxKeys.length; fki++) {
              var fkc = cells[fxKeys[fki]];
              if (fkc && fkc.x >= bud.x && fkc.x < bud.x + (bud.spanX || 1) && fkc.y >= bud.y && fkc.y < bud.y + (bud.spanZ || 1)) {
                sameWallBlock = true;
                break;
              }
            }
          }
          if (!sameWallBlock) return null;
        }
      }
      return { hit: fh, ud: ud };
    }

    function beginFixtureDrag(cellKey, sideAnchorPt) {
      var anchorCell = cells[cellKey];
      if (!anchorCell || !anchorCell.fixture) return false;
      var gKeys = getFixtureGroupKeys(cellKey);
      dragState = {
        kind: 'fixture',
        fromKey: cellKey,
        fromKeys: gKeys,
        anchorPt: { x: anchorCell.x, y: anchorCell.y },
        fixture: anchorCell.fixture,
        model: anchorCell.model || selectedModels[anchorCell.fixture],
        fixtureGroupId: anchorCell.fixtureGroupId || null,
        sideAnchor: sideAnchorPt || null
      };
      return true;
    }

    function collectBlockGroupPts(blockId) {
      var pts = [];
      var allK = Object.keys(cells);
      for (var i = 0; i < allK.length; i++) {
        var c = cells[allK[i]];
        if (c && c.blockId === blockId) pts.push({ x: c.x, y: c.y });
      }
      return pts;
    }

    function collectBlockGroupCells(blockId) {
      var items = [];
      var allK = Object.keys(cells);
      for (var i = 0; i < allK.length; i++) {
        var c = cells[allK[i]];
        if (c && c.blockId === blockId) items.push(c);
      }
      return items;
    }

    function collectFixtureCellsPts(cellKey) {
      var fKeys = getFixtureGroupKeys(cellKey);
      var fPts = [];
      for (var i = 0; i < fKeys.length; i++) {
        var fc = cells[fKeys[i]];
        if (fc) fPts.push({ x: fc.x, y: fc.y });
      }
      return fPts;
    }

    function syncRaycasterPointer(evt) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      if (raycaster.params && raycaster.params.Line) raycaster.params.Line.threshold = 0.032;
    }

    // Single source of truth for picking the interactive target under the pointer.
    // Guarantees tooltip, hover highlight, move, and erase always target the exact same object.
    function resolveInteractiveTarget(evt, actionMode, gHit, isCtrlPressed) {
      if (!actionMode) return null;
      syncRaycasterPointer(evt);

      if (window.AIPoolWaterToys && window.AIPoolWaterToys.pickAtRay) {
        var toyHit = window.AIPoolWaterToys.pickAtRay(raycaster.ray);
        if (toyHit) {
          return {
            kind: 'toy',
            toyId: toyHit.toyId,
            toyType: toyHit.toyType,
            toyLabel: toyHit.label,
            toyHint: toyHit.hint,
            toyMass: toyHit.mass,
            toyBuoyant: toyHit.buoyant,
            toyInWater: toyHit.inWater,
            toySkips: toyHit.skips,
            anchorPt: toyHit.hit.point.clone()
          };
        }
      }

      var fxPrio = pickDirectFixtureHit();
      if (fxPrio) {
        return { kind: 'fixture', cellKey: fxPrio.ud.cellKey, anchorPt: fxPrio.hit.point.clone() };
      }

      if (actionMode === 'info' && showRebarOverlay && three.rebarMeshes && three.rebarMeshes.length > 0) {
        var rebarHits = raycaster.intersectObjects(three.rebarMeshes, false);
        if (rebarHits.length > 0 && rebarHits[0].object.userData && rebarHits[0].object.userData.rebarBarIdx !== undefined) {
          return { kind: 'rebar', barIdx: rebarHits[0].object.userData.rebarBarIdx, ud: rebarHits[0].object.userData };
        }
      }

      var rHits = raycaster.intersectObjects(three.raycastTargets || [], false);
      for (var hi = 0; hi < rHits.length; hi++) {
        var ud = resolveFixtureMeta(rHits[hi]);
        var blkMeta = resolveBlockHitMeta(rHits[hi]);
        var anchorPt = rHits[hi].point ? rHits[hi].point.clone() : null;

        if ((ud.stairId || ud.stairModel) && showComponents) {
          return { kind: 'stair', id: ud.stairId || null, stairModel: ud.stairModel || null, anchorPt: anchorPt };
        }
        if (ud.teePipeId && showTechRoom) {
          var tPipeObj = null;
          for (var tpi = 0; tpi < pipes.length; tpi++) {
            if (pipes[tpi].id === ud.teePipeId) { tPipeObj = pipes[tpi]; break; }
          }
          return { kind: 'tee', id: ud.teePipeId, pt: tPipeObj && tPipeObj.teeAt ? tPipeObj.teeAt.pt : (anchorPt || (gHit && gHit.world) || null), anchorPt: anchorPt };
        }
        if ((ud.pipeId || ud.pipeLabel) && showTechRoom) {
          return { kind: 'pipe', id: ud.pipeId || null, pipeLabel: ud.pipeLabel || null, anchorPt: anchorPt };
        }
        if ((ud.hatchId || ud.hatchLabel) && showTechRoom) {
          return { kind: 'hatch', id: ud.hatchId || null, hatchLabel: ud.hatchLabel || 'Inspektionslucka', anchorPt: anchorPt };
        }
        if ((ud.equipId || ud.equipType) && showTechRoom) {
          return { kind: 'equip', id: ud.equipId || null, equipType: ud.equipType || null, anchorPt: anchorPt };
        }
        if (ud.cellKey && ud.fixture && showComponents && cells[ud.cellKey]) {
          return { kind: 'fixture', cellKey: ud.cellKey, anchorPt: anchorPt };
        }
        if (ud.bIron && showBIrons && actionMode === 'info') {
          var visTopY = Math.max(1, Math.min(Math.round(heightM / 0.25), visibleCourses)) * CELL_M;
          if (anchorPt && anchorPt.y >= visTopY - 0.02) {
            return { kind: 'bIron' };
          }
        }
        if (blkMeta) {
          var rCell = cells[keyOf(blkMeta.subX, blkMeta.subY)];
          if (!rCell) return null;
          if (rCell.fixture && showComponents && (actionMode === 'move' || (actionMode === 'info' && cameraMode !== 'side'))) {
            return { kind: 'fixture', cellKey: keyOf(rCell.x, rCell.y), anchorPt: anchorPt };
          }
          return {
            kind: 'block',
            cell: rCell,
            pt: { x: rCell.x, y: rCell.y },
            blkMeta: blkMeta,
            hit: rHits[hi],
            anchorPt: anchorPt,
            eraseIntent: actionMode === 'delete' ? resolveEraseBlockIntent(rHits[hi], blkMeta, Boolean(isCtrlPressed)) : null
          };
        }
      }

      var wFallback = gHit ? gHit.world : null;
      if (wFallback) {
        if (showTechRoom) {
          var eqNearH = findEquipNear(wFallback, 0.5);
          if (eqNearH) return { kind: 'equip', id: eqNearH.id, equipType: eqNearH.type, anchorPt: null };
          var htNearH = findHatchNear(wFallback, 0.55);
          if (htNearH) return { kind: 'hatch', id: htNearH.id, hatchLabel: htNearH.label || 'Inspektionslucka', anchorPt: null };
          if (actionMode === 'move' || actionMode === 'delete') {
            var teeNearF = findTeePipeNear(wFallback, 0.45);
            if (teeNearF) return { kind: 'tee', id: teeNearF.id, pt: teeNearF.teeAt ? teeNearF.teeAt.pt : wFallback, anchorPt: null };
            var pNearF = findPipeHandleNear(wFallback, actionMode === 'delete' ? 0.35 : 0.45);
            if (pNearF) return { kind: 'pipe', id: pNearF.pipe.id, pipeHandle: pNearF, pipeLabel: '50 mm PEM-slang', anchorPt: null };
          }
        }
      }

      if (cameraMode !== 'side' && gHit && gHit.pt) {
        var cFall = cells[keyOf(gHit.pt.x, gHit.pt.y)];
        if (cFall) {
          if (cFall.fixture && showComponents) {
            return { kind: 'fixture', cellKey: keyOf(cFall.x, cFall.y), anchorPt: null };
          }
          return { kind: 'block', cell: cFall, pt: { x: cFall.x, y: cFall.y }, blkMeta: null, hit: null, anchorPt: null };
        }
      }
      return null;
    }

    function buildHoverTargetFromResolved(target) {
      if (window.AIPoolWaterToys && window.AIPoolWaterToys.setHovered) {
        window.AIPoolWaterToys.setHovered(target && target.kind === 'toy' ? target.toyId : null, tool === 'erase' ? 'delete' : (tool === 'move' ? 'move' : 'info'));
      }
      if (!target) return null;
      if (target.kind === 'toy') return null;
      if (target.kind === 'rebar') return { kind: 'rebar', barIdx: target.barIdx };
      if (target.kind === 'stair') return target.id ? { kind: 'stair', id: target.id } : null;
      if (target.kind === 'tee') return { kind: 'tee', id: target.id, pt: target.pt || target.anchorPt };
      if (target.kind === 'pipe') return target.id ? { kind: 'pipe', id: target.id } : null;
      if (target.kind === 'hatch') return target.id ? { kind: 'hatch', id: target.id } : null;
      if (target.kind === 'equip') return target.id ? { kind: 'equip', id: target.id } : null;
      if (target.kind === 'fixture') {
        return target.cellKey ? { kind: 'fixture', cellKey: target.cellKey } : null;
      }
      if (target.kind === 'block') {
        if (target.eraseIntent) {
          if (target.eraseIntent.mode === 'course') {
            return { kind: 'blockCourse', pts: target.eraseIntent.pts, course: target.eraseIntent.course };
          }
          return { kind: 'cells', pts: target.eraseIntent.pts };
        }
        var blkPts = collectBlockGroupPts(target.cell.blockId);
        return { kind: 'cells', pts: blkPts.length ? blkPts : [{ x: target.cell.x, y: target.cell.y }] };
      }
      return null;
    }

    function buildTooltipFromResolved(target, actionMode) {
      if (!target || !actionMode) return null;
      if (target.kind === 'toy') {
        var tData = (window.AIPoolWaterToys && window.AIPoolWaterToys.getTooltipData)
          ? window.AIPoolWaterToys.getTooltipData(target.toyType)
          : null;
        var tBullets = tData ? tData.bullets.slice() : [
          '<strong>Vikt:</strong> ' + String(target.toyMass).replace('.', ',') + ' kg',
          '<strong>Flyter:</strong> ' + (target.toyBuoyant ? 'Ja' : 'Nej')
        ];
        if (actionMode === 'delete') tBullets.push('Klicka för att radera objektet');
        else if (actionMode === 'move') tBullets.push('Dra för att flytta objektet');
        var toyBtn = document.querySelector('[data-tool="toy:' + target.toyType + '"]');
        var toySvgEl = toyBtn ? toyBtn.querySelector('svg') : null;
        var toyIcon = toySvgEl ? toySvgEl.outerHTML.replace(/class="[^"]*"/, 'width="22" height="22"') : 'block';
        return buildTooltipPayload(tData ? tData.title : target.toyLabel, null, tBullets, toyIcon, '', actionMode);
      }
      if (target.kind === 'rebar') {
        return buildTooltipPayload('Skiftarmering Ø10 mm', 'Järn ' + target.ud.rebarBarId, [
          target.ud.rebarCutPlan,
          'Klicka för att visa och markera raden i kap- & bocklistan'
        ], 'block', '', 'info');
      }
      if (target.kind === 'bIron') return formatBIronTooltip();
      if (target.kind === 'stair') {
        var stModel = target.stairModel;
        if (!stModel && target.id) {
          for (var si = 0; si < stairsItems.length; si++) {
            if (stairsItems[si].id === target.id) { stModel = stairsItems[si].model; break; }
          }
        }
        return formatComponentTooltip('stairs', { model: stModel || 'gaveltrappa' }, actionMode);
      }
      if (target.kind === 'fixture') {
        var fxCell = cells[target.cellKey];
        if (!fxCell || !fxCell.fixture) return null;
        var fixNames = { skimmer: 'bräddavlopp', inlet: 'inlopp', light: 'lampa', jetstream: 'jetstream', stairs: 'trappblock' };
        var fixNote = actionMode === 'move' ? ('Dra för att flytta ' + fixNames[fxCell.fixture]) :
          (actionMode === 'delete' ? ('Klicka för att radera ' + fixNames[fxCell.fixture]) : undefined);
        return formatComponentTooltip(fxCell.fixture, fxCell, actionMode, fixNote);
      }
      if (target.kind === 'equip') {
        return EQUIP_META[target.equipType] ? formatEquipTooltip(target.equipType, actionMode) : null;
      }
      if (target.kind === 'hatch') return formatHatchTooltip(target.hatchLabel, actionMode);
      if (target.kind === 'tee') return formatTeeTooltip(actionMode);
      if (target.kind === 'pipe') return formatPipeTooltip(target.pipeLabel, actionMode, target.id);
      if (target.kind === 'block') {
        if (actionMode === 'info') {
          if (cameraMode === 'side' && target.hit) return formatThermoBlockTooltip();
          return formatBlockRebarTooltip(target.pt, 'info');
        }
        if (actionMode === 'move') return formatBlockRebarTooltip(target.pt, 'move', 'Dra för att flytta block');
        if (actionMode === 'delete') {
          if (target.cell && target.cell.fixture && showComponents) {
            var dFixNames = { skimmer: 'bräddavlopp', inlet: 'inlopp', light: 'lampa', jetstream: 'jetstream', stairs: 'trappblock' };
            return formatComponentTooltip(target.cell.fixture, target.cell, 'delete', 'Klicka för att radera ' + dFixNames[target.cell.fixture]);
          }
          return formatBlockRebarTooltip(target.pt, 'delete', 'Klicka för att radera block (Ctrl = enstaka cell)');
        }
      }
      return null;
    }

    function beginMoveFromTarget(target, moveGround, isSide) {
      if (!target) return false;
      var anchor = target.anchorPt || null;
      if (target.kind === 'toy') {
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.pickupObject) {
          return window.AIPoolWaterToys.pickupObject(target.toyId);
        }
        return false;
      }
      if (target.kind === 'fixture') {
        if (!cells[target.cellKey]) return false;
        pushHistory();
        beginFixtureDrag(target.cellKey, anchor);
        rebuildPreviewGroup();
        return true;
      }
      if (target.kind === 'hatch') {
        for (var hi = 0; hi < hatches.length; hi++) {
          if (hatches[hi].id === target.id) {
            pushHistory();
            dragState = isSide ? { kind: 'hatch', hatch: hatches[hi], sideAnchor: anchor } : { kind: 'hatch', hatch: hatches[hi] };
            return true;
          }
        }
      }
      if (target.kind === 'equip') {
        for (var qi = 0; qi < equip.length; qi++) {
          if (equip[qi].id === target.id) {
            pushHistory();
            dragState = isSide ? { kind: 'equip', eq: equip[qi], sideAnchor: anchor } : { kind: 'equip', eq: equip[qi] };
            return true;
          }
        }
      }
      if (target.kind === 'stair') {
        for (var si = 0; si < stairsItems.length; si++) {
          if (stairsItems[si].id === target.id) {
            pushHistory();
            dragState = isSide ? { kind: 'stair', stair: stairsItems[si], sideAnchor: anchor } : { kind: 'stair', stair: stairsItems[si] };
            return true;
          }
        }
      }
      if (target.kind === 'tee') {
        for (var tpi = 0; tpi < pipes.length; tpi++) {
          if (pipes[tpi].id === target.id) {
            pushHistory();
            dragState = isSide ? { kind: 'tee', pipe: pipes[tpi], sideAnchor: anchor } : { kind: 'tee', pipe: pipes[tpi] };
            return true;
          }
        }
      }
      if (target.kind === 'pipe') {
        var pipeHit = target.pipeHandle || (moveGround ? findPipeHandleNear(moveGround, isSide ? 0.55 : 0.45) : null);
        if (pipeHit) {
          if (isSide) pushHistory();
          dragState = isSide
            ? { kind: 'pipePt', pipe: pipeHit.pipe, ptIdx: pipeHit.ptIdx, sideAnchor: anchor }
            : { kind: 'pipePt', pipe: pipeHit.pipe, ptIdx: pipeHit.ptIdx };
          return true;
        }
      }
      if (target.kind === 'block' && target.cell) {
        var c = target.cell;
        var group = collectBlockGroupCells(c.blockId);
        dragState = isSide
          ? { kind: 'block', blockId: c.blockId, originPt: { x: c.x, y: c.y }, items: group, sideAnchor: anchor }
          : { kind: 'block', blockId: c.blockId, originPt: { x: c.x, y: c.y }, items: group };
        rebuildPreviewGroup();
        return true;
      }
      return false;
    }

    function raycastComponentTooltip(evt) {
      if (tool === 'pan' || tool === 'select') return null;
      var actionMode = tool === 'erase' ? 'delete' : (tool === 'move' ? 'move' : (tool === 'info' || tool === null ? 'info' : null));
      if (!actionMode) return null;
      var resolved = resolveInteractiveTarget(evt, actionMode, null, Boolean(evt && (evt.ctrlKey || evt.metaKey)));
      return buildTooltipFromResolved(resolved, actionMode);
    }

    var _tmpSelProj = new THREE.Vector3();
    function updateSelectOverlay() {
      var ov = document.getElementById('d2-select-overlay');
      if (!ov) return;
      if (!selectBox) {
        ov.style.display = 'none';
        return;
      }
      var rect = renderer.domElement.getBoundingClientRect();
      var x0 = Math.max(0, Math.min(selectBox.startClientX, selectBox.curClientX) - rect.left);
      var y0 = Math.max(0, Math.min(selectBox.startClientY, selectBox.curClientY) - rect.top);
      var x1 = Math.min(rect.width, Math.max(selectBox.startClientX, selectBox.curClientX) - rect.left);
      var y1 = Math.min(rect.height, Math.max(selectBox.startClientY, selectBox.curClientY) - rect.top);
      ov.style.left = x0 + 'px';
      ov.style.top = y0 + 'px';
      ov.style.width = Math.max(2, x1 - x0) + 'px';
      ov.style.height = Math.max(2, y1 - y0) + 'px';
      ov.style.display = 'block';
    }
    three.updateSelectOverlay = updateSelectOverlay;

    renderer.domElement.addEventListener('pointermove', function (e) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);

      if (selectBox) {
        selectBox.curClientX = e.clientX;
        selectBox.curClientY = e.clientY;
        updateSelectOverlay();
        return;
      }

      var rayTip = (!dragState && !measureDrag && !selectBox) ? raycastComponentTooltip(e) : null;

      if (dragState && dragState.kind === 'hatch') {
        var dragCorner = getMeasureCornerHit(e);
        var dragHit = getHitOnGrid(e);
        for (var mi = 0; mi < measurements.length; mi++) {
          if (measurements[mi].id === measureDrag.id) {
            var m = measurements[mi];
            if (measureDrag.which === 'p1' || measureDrag.which === 'p2') {
              if (dragCorner) m[measureDrag.which] = dragCorner;
            } else if (dragHit) {
              var p1 = measurePointToWorld(m.p1, Math.round(heightM / 0.25) * CELL_M);
              var p2 = measurePointToWorld(m.p2, Math.round(heightM / 0.25) * CELL_M);
              if (cameraMode === 'side') {
                m.offsetPx = Math.round((dragHit.world.y - (p1.y + p2.y) / 2) / 0.015);
              } else {
                var dx = p2.x - p1.x, dz = p2.z - p1.z;
                var len = Math.hypot(dx, dz);
                if (len > 0.01) {
                  var nx = -dz / len, nz = dx / len;
                  var offM = (dragHit.world.x - (p1.x + p2.x) / 2) * nx + (dragHit.world.z - (p1.z + p2.z) / 2) * nz;
                  m.offsetPx = Math.round(offM / 0.015);
                }
              }
            }
            break;
          }
        }
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
        return;
      }

      if (cameraMode !== 'top') {
        if (tool === 'measure') {
          hoverCorner = getMeasureCornerHit(e);
          rebuildPreviewGroup();
          showTooltipText(e, rayTip || (measureDraft ? 'Klicka för att sätta slutpunkt för mätning' : 'Klicka för att mäta avstånd'));
          return;
        }
        if (cameraMode === 'side' && dragState) {
          if (true) {
            var sAnchor = dragState.sideAnchor || new THREE.Vector3(0, 0.5, 0);
            var sHit = getSideDragHit(e, sAnchor);
            if (sHit) {
              var moveXAxis = (sideIndex === 0 || sideIndex === 2);
              if (dragState.kind === 'toy') {
                if (window.AIPoolWaterToys && window.AIPoolWaterToys.dragMove) {
                  window.AIPoolWaterToys.dragMove(dragState.toyId, sHit.world.x, sHit.world.y, sHit.world.z);
                }
              } else if (dragState.kind === 'hatch') {
                if (moveXAxis) dragState.hatch.x = sHit.world.x;
                else dragState.hatch.z = sHit.world.z;
                rebuildWorldGroup(false);
              } else if (dragState.kind === 'equip') {
                var sOldX = dragState.eq.x, sOldZ = dragState.eq.z;
                if (moveXAxis) dragState.eq.x = sHit.world.x;
                else dragState.eq.z = sHit.world.z;
                syncPipesForEquip(dragState.eq, sOldX, sOldZ);
                rebuildWorldGroup(false);
              } else if (dragState.kind === 'stair') {
                var stX = moveXAxis ? sHit.world.x : dragState.stair.x;
                var stZ = moveXAxis ? dragState.stair.z : sHit.world.z;
                var sSnapped = snapStairToPoolWall(stX, stZ, dragState.stair.model);
                if (sSnapped) {
                  dragState.stair.x = sSnapped.x;
                  dragState.stair.z = sSnapped.z;
                  dragState.stair.wallDir = sSnapped.wallDir;
                  dragState.stair.spanM = sSnapped.spanM;
                  rebuildWorldGroup(false);
                }
              } else if (dragState.kind === 'tee') {
                var sOldTX = dragState.pipe.teeAt.pt.x, sOldTZ = dragState.pipe.teeAt.pt.z;
                moveTeeJunction(dragState.pipe, moveXAxis ? sHit.world.x : sOldTX, moveXAxis ? sOldTZ : sHit.world.z);
                rebuildPipesOnly(true);
              } else if (dragState.kind === 'pipePt') {
                var pPt = dragState.pipe.pts[dragState.ptIdx];
                if (moveXAxis) pPt.x = sHit.world.x;
                else pPt.z = sHit.world.z;
                pPt.y = Math.max(0.06, sHit.world.y);
                rebuildPipesOnly(true);
              } else if (dragState.kind === 'block' || dragState.kind === 'fixture') {
                hoverPt = sHit.pt;
                hoverWorld = sHit.world;
                rebuildPreviewGroup();
              }
            }
            return;
          }
        }
      }

      if (tool === 'pan') {
        showTooltipText(e, rayTip);
        return;
      }
      if (isThrowTool(tool) || (tool === 'move' && window.AIPoolWaterToys && window.AIPoolWaterToys.hasHeldObject && window.AIPoolWaterToys.hasHeldObject())) {
        hoverTarget = null;
        showTooltipText(e, null);
        renderer.domElement.style.cursor = 'crosshair';
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.onPointerMove) {
          window.AIPoolWaterToys.onPointerMove(e);
        }
        return;
      }

      var gHit = cameraMode === 'side' ? getSidePlacementHit(e) : getHitOnGrid(e);
      if (!gHit) {
        showTooltipText(e, rayTip);
        return;
      }

      if (measureDrag) {
        for (var mi = 0; mi < measurements.length; mi++) {
          if (measurements[mi].id === measureDrag.id) {
            var m = measurements[mi];
            if (measureDrag.which === 'p1' || measureDrag.which === 'p2') {
              m[measureDrag.which] = gHit.corner;
            } else {
              var p1 = cornerToWorld(m.p1.x, m.p1.y);
              var p2 = cornerToWorld(m.p2.x, m.p2.y);
              var dx = p2.x - p1.x, dz = p2.z - p1.z;
              var len = Math.hypot(dx, dz);
              if (len > 0.01) {
                var nx = -dz / len, nz = dx / len;
                var offM = (gHit.world.x - (p1.x + p2.x) / 2) * nx + (gHit.world.z - (p1.z + p2.z) / 2) * nz;
                m.offsetPx = Math.round(offM / 0.015);
              }
            }
            break;
          }
        }
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
        return;
      }

      if (dragState && dragState.kind === 'toy') {
        var tGroundMove = getGroundHit(e, dragState.lastPt ? dragState.lastPt.y : 1.0) || (gHit ? gHit.world : null);
        if (tGroundMove && window.AIPoolWaterToys && window.AIPoolWaterToys.dragMove) {
          dragState.lastPt.set(tGroundMove.x, dragState.lastPt.y, tGroundMove.z);
          window.AIPoolWaterToys.dragMove(dragState.toyId, tGroundMove.x, tGroundMove.y, tGroundMove.z);
        }
        return;
      }

      if (dragState && dragState.kind === 'hatch') {
        dragState.hatch.x = gHit.world.x;
        dragState.hatch.z = gHit.world.z;
        rebuildWorldGroup(false);
        return;
      }

      if (dragState && dragState.kind === 'equip') {
        var eqGround = getGroundHit(e, 0) || gHit.world;
        var oldEqX = dragState.eq.x;
        var oldEqZ = dragState.eq.z;
        dragState.eq.x = eqGround.x;
        dragState.eq.z = eqGround.z;
        syncPipesForEquip(dragState.eq, oldEqX, oldEqZ);
        rebuildWorldGroup(false);
        return;
      }

      if (dragState && dragState.kind === 'stair') {
        var snapped = snapStairToPoolWall(gHit.world.x, gHit.world.z, dragState.stair.model);
        if (snapped) {
          dragState.stair.x = snapped.x;
          dragState.stair.z = snapped.z;
          dragState.stair.wallDir = snapped.wallDir;
          dragState.stair.spanM = snapped.spanM;
          rebuildWorldGroup(false);
        }
        return;
      }

      if (dragState && dragState.kind === 'tee') {
        moveTeeJunction(dragState.pipe, gHit.world.x, gHit.world.z);
        rebuildPipesOnly(true);
        rebuildPreviewGroup();
        return;
      }

      if (dragState && dragState.kind === 'pipePt') {
        dragState.pipe.pts[dragState.ptIdx] = { x: gHit.world.x, y: 0.12, z: gHit.world.z };
        if (dragState.ptIdx === dragState.pipe.pts.length - 1) {
          dragState.pipe.teeAt = null;
          var dragSnap = dragState.pipe.sourceType === 'inlet' ? findInletPipeSnap(gHit.world, dragState.pipe.id) : null;
          if (dragSnap) {
            showTooltipText(e, buildTooltipPayload('T-koppling', null, ['T-koppla dessa slangar genom att dra samman ändpunkterna'], 'pipe', '', 'place'));
          } else {
            showTooltipText(e, null);
          }
        }
        rebuildPipesOnly(true);
        rebuildPreviewGroup();
        return;
      }

      if (paintMode && (e.buttons & 1) === 1) {
        if (paintMode.tool === 'block') {
          var snappedB = applyPaintAxisLock(paintMode, gHit.pt.x, gHit.pt.y, orientation);
          var tx = snappedB.x;
          var ty = snappedB.y;
          var pk = keyOf(tx, ty);
          if (pk !== paintMode.lastKey) {
            var steps = Math.max(1, Math.max(Math.abs(tx - paintMode.lastX), Math.abs(ty - paintMode.lastY)));
            var placedAny = false;
            for (var st = 1; st <= steps; st++) {
              var sx = Math.round(paintMode.lastX + ((tx - paintMode.lastX) * st) / steps);
              var sy = Math.round(paintMode.lastY + ((ty - paintMode.lastY) * st) / steps);
              if (placeBlock(sx, sy, orientation)) placedAny = true;
            }
            paintMode.lastX = tx;
            paintMode.lastY = ty;
            paintMode.lastKey = pk;
            if (placedAny) {
              paintMode.dirtyStats = true;
              if (!paintMode.rafPending) {
                paintMode.rafPending = true;
                requestAnimationFrame(function () {
                  if (paintMode) paintMode.rafPending = false;
                  rebuildWorldGroup(false);
                  needsRender = true;
                });
              }
            }
          }
          return;
        }
        if (paintMode.tool === 'erase') {
          if (window.AIPoolWaterToys && window.AIPoolWaterToys.pickAtRay) {
            syncRaycasterPointer(e);
            var toyDragHit = window.AIPoolWaterToys.pickAtRay(raycaster.ray);
            if (toyDragHit && window.AIPoolWaterToys.removeById(toyDragHit.toyId)) {
              playEraseSound();
              dismissTooltipErase();
            }
          }
          var dragWorldE = null;
          if (cameraMode === 'side' || Math.abs(raycaster.ray.direction.y) < 0.18) {
            var sdDrag = getSideDragHit(e, paintMode.anchorWorld || _sideDefaultAnchor);
            if (sdDrag) dragWorldE = sdDrag.world;
          } else {
            dragWorldE = getGroundHit(e, paintMode.planeY || 0);
          }
          var rawEPt = dragWorldE ? worldToCell(dragWorldE.x, dragWorldE.z) : gHit.pt;
          var snappedE = applyPaintAxisLock(paintMode, rawEPt.x, rawEPt.y, orientation);
          var ex = snappedE.x;
          var ey = snappedE.y;
          var pkE = keyOf(ex, ey);
          if (pkE !== paintMode.lastKey) {
            var eSteps = Math.max(1, Math.max(Math.abs(ex - paintMode.lastX), Math.abs(ey - paintMode.lastY)));
            var erasedAny = false;
            for (var es = 1; es <= eSteps; es++) {
              var esx = Math.round(paintMode.lastX + ((ex - paintMode.lastX) * es) / eSteps);
              var esy = Math.round(paintMode.lastY + ((ey - paintMode.lastY) * es) / eSteps);
              var esk = keyOf(esx, esy);
              if (cells[esk]) {
                if (paintMode.eraseMode === 'course' && typeof paintMode.eraseCourse === 'number') {
                  if (eraseCourseAt([{ x: esx, y: esy }], paintMode.eraseCourse)) {
                    dismissTooltipErase();
                    erasedAny = true;
                  }
                } else {
                  eraseAt(esx, esy, paintMode.singleCell);
                  dismissTooltipErase();
                  erasedAny = true;
                }
              }
            }
            if (!erasedAny) {
              var wProbe = dragWorldE || gHit.world;
              var eqDragDel = findEquipNear(wProbe, 0.55);
              if (eqDragDel) {
                equip = equip.filter(function (q) { return q.id !== eqDragDel.id; });
                pipes = pipes.filter(function (pp) { return pp.sourceKey !== eqDragDel.id; });
                dismissTooltipErase();
                erasedAny = true;
              } else {
                var pDragDel = findPipeHandleNear(wProbe, 0.35);
                if (pDragDel) {
                  removePipeById(pDragDel.pipe.id);
                  dismissTooltipErase();
                  erasedAny = true;
                }
              }
            }
            paintMode.lastX = ex;
            paintMode.lastY = ey;
            paintMode.lastKey = pkE;
            if (erasedAny) {
              paintMode.dirtyStats = true;
              if (!paintMode.rafPending) {
                paintMode.rafPending = true;
                requestAnimationFrame(function () {
                  if (paintMode) paintMode.rafPending = false;
                  rebuildWorldGroup(false);
                  needsRender = true;
                });
              }
            }
          }
        }
        return;
      }

      hoverPt = gHit.pt;
      hoverCorner = gHit.corner;
      hoverWorld = gHit.world;
      if (three.fluid && three.fluid.active && three.fluid.visible && showWater) {
        var wHovHit = raycastFluidPointer(e);
        if (wHovHit) {
          var fmx = wHovHit.x + three.centerOffset.x;
          var fmz = wHovHit.z + three.centerOffset.z;
          var nowRip = performance.now();
          var isDraggingWater = (e.buttons & 1) === 1;
          if (isDraggingWater) {
            if (nowRip - lastHoverRippleAt > 28) {
              lastHoverRippleAt = nowRip;
              var wdx = _lastFluidDrag.active ? (fmx - _lastFluidDrag.x) : 0;
              var wdz = _lastFluidDrag.active ? (fmz - _lastFluidDrag.z) : 0;
              var wlen = Math.hypot(wdx, wdz);
              if (wlen > 0.004) three.fluid.drag(fmx, fmz, wdx / wlen, wdz / wlen);
              else three.fluid.hover(fmx, fmz);
              _lastFluidDrag.x = fmx;
              _lastFluidDrag.z = fmz;
              _lastFluidDrag.active = true;
              needsRender = true;
            }
          } else {
            _lastFluidDrag.active = false;
            if (nowRip - lastHoverRippleAt > 55) {
              lastHoverRippleAt = nowRip;
              three.fluid.hover(fmx, fmz);
              needsRender = true;
            }
          }
        } else {
          _lastFluidDrag.active = false;
        }
      }
      hoverTarget = null;
      if (tool === 'block' && typeof gHit.holeCourse === 'number') {
        hoverTarget = { kind: 'hole', x: gHit.pt.x, y: gHit.pt.y, course: gHit.holeCourse };
      }
      var actionModeHov = tool === 'erase' ? 'delete' : (tool === 'move' ? 'move' : ((tool === 'info' || tool === null) ? 'info' : null));
      if (actionModeHov && !dragState && !measureDrag && !selectBox) {
        var resolvedHov = resolveInteractiveTarget(e, actionModeHov, gHit, Boolean(e.ctrlKey || e.metaKey));
        hoverTarget = buildHoverTargetFromResolved(resolvedHov);
        rayTip = buildTooltipFromResolved(resolvedHov, actionModeHov);
      } else if (actionModeHov) {
        var fxHovCell = cells[keyOf(hoverPt.x, hoverPt.y)];
        if (fxHovCell) {
          if (fxHovCell.fixture && showComponents) {
            var hgPts = collectFixtureCellsPts(keyOf(fxHovCell.x, fxHovCell.y));
            hoverTarget = { kind: 'cells', pts: hgPts.length ? hgPts : [{ x: fxHovCell.x, y: fxHovCell.y }] };
          } else {
            var blkPts = collectBlockGroupPts(fxHovCell.blockId);
            hoverTarget = { kind: 'cells', pts: blkPts.length ? blkPts : [{ x: fxHovCell.x, y: fxHovCell.y }] };
          }
        }
      }
      if (tool === 'pan' || tool === 'select') {
        showTooltipText(e, null);
      } else if (tool === 'pipe') {
        var pipeGround = (cameraMode === 'side' ? gHit.world : getGroundHit(e, 0.12)) || gHit.world;
        hoverWorld = pipeGround;
        var pTeeH = findTeeNear(pipeGround, 0.45);
        var pEqH = findEquipNear(pipeGround, 0.65);
        var pCellH = cells[keyOf(hoverPt.x, hoverPt.y)];
        var pFixH = (pCellH && (pCellH.fixture === 'inlet' || pCellH.fixture === 'skimmer')) ? pCellH : null;
        var pSnapH = (pipeDraft && pipeDraft.sourceType === 'inlet') ? findInletPipeSnap(pipeGround, pipeDraft.id) : null;
        var pOpenTeeH = null;
        if (pipeDraft && (pipeDraft.sourceType === 'heatpump' || pipeDraft.sourceType === 'chlorinator')) {
          var pOpenTeeCand = findPipeHandleNear(pipeGround, 0.45);
          if (pOpenTeeCand && pOpenTeeCand.pipe.sourceType === 'tee' && !pOpenTeeCand.pipe.targetType && !pOpenTeeCand.pipe.teeAt && !pOpenTeeCand.pipe.isBackwash) {
            pOpenTeeH = pOpenTeeCand;
          }
        }
        var isPipeHoverValid = Boolean(pTeeH || pEqH || pFixH || pSnapH || pOpenTeeH);
        if (isPipeHoverValid) {
          var targetType = pSnapH ? 'inlet' : (pOpenTeeH ? 'tee' : (pTeeH ? 'tee' : (pEqH ? pEqH.type : pFixH.fixture)));
          var targetLabel = pSnapH ? 'Inloppsslang (T-koppling)' : getPipeComponentLabel(targetType);
          var targetKey = pEqH ? pEqH.id : (pFixH ? keyOf(hoverPt.x, hoverPt.y) : null);
          var targetWorld = pEqH ? pEqH : (pTeeH ? pTeeH : (pOpenTeeH ? pOpenTeeH.pipe.pts[0] : null));
          var isSameSrc = pipeDraft && (
            (pEqH && pEqH.id === pipeDraft.sourceKey) ||
            (pFixH && keyOf(hoverPt.x, hoverPt.y) === pipeDraft.sourceKey)
          );
          if (pipeDraft && !isSameSrc) {
            var srcLabel = getPipeComponentLabel(pipeDraft.sourceType);
            var blockMsg = (pSnapH || pOpenTeeH) ? null : getConnectPipeBlockReason(pipeDraft.sourceType, pipeDraft.sourceKey, targetType, targetKey, targetWorld);
            if (!blockMsg) {
              renderer.domElement.style.cursor = getCursorForTool('block');
              showTooltipText(e, buildTooltipPayload('Slangdragning', '50 mm PEM-slang', [
                'Klicka för att dra slang mellan <strong>' + srcLabel + '</strong> till <strong>' + targetLabel + '</strong>'
              ], 'pipe', '', 'place'));
            } else {
              renderer.domElement.style.cursor = getCursorForTool('warning');
              showTooltipText(e, buildTooltipPayload('Otillåten koppling', '50 mm PEM-slang', [
                blockMsg
              ], 'pipe', '', 'warning'));
            }
          } else {
            var startBlock = pSnapH ? null : getStartPipeBlockReason(targetType, targetKey, targetWorld);
            if (startBlock) {
              renderer.domElement.style.cursor = getCursorForTool('warning');
              showTooltipText(e, buildTooltipPayload('Max antal slangar', '50 mm PEM-slang', [
                startBlock
              ], 'pipe', '', 'warning'));
            } else {
              renderer.domElement.style.cursor = getCursorForTool('block');
              showTooltipText(e, buildTooltipPayload('Slangdragning', '50 mm PEM-slang', [
                'Klicka för att dra slang från <strong>' + targetLabel + '</strong>'
              ], 'pipe', '', 'place'));
            }
          }
        } else {
          var pOpenH = !pipeDraft ? findPipeHandleNear(pipeGround, 0.45) : null;
          var isOpenEndHover = Boolean(pOpenH && pOpenH.ptIdx === pOpenH.pipe.pts.length - 1 && !pOpenH.pipe.targetType && !pOpenH.pipe.teeAt && !pOpenH.pipe.isBackwash);
          if (isOpenEndHover) {
            renderer.domElement.style.cursor = getCursorForTool('block');
            showTooltipText(e, buildTooltipPayload('Slangdragning', '50 mm PEM-slang', [
              'Klicka för att fortsätta dra slang från <strong>' + getPipeComponentLabel(pOpenH.pipe.sourceType) + '</strong>'
            ], 'pipe', '', 'place'));
          } else {
            renderer.domElement.style.cursor = 'default';
            showTooltipText(e, buildTooltipPayload('Slangdragning', '50 mm PEM-slang', [
              pipeDraft ? ('Drar slang från <strong>' + getPipeComponentLabel(pipeDraft.sourceType) + '</strong> — klicka ut nästa slangsväng (dubbelklick / Enter avslutar)') : 'Klicka på Inlopp, Bräddavlopp, T-koppling eller Poolteknik'
            ], 'pipe', '', 'info'));
          }
        }
      } else if (actionModeHov && !dragState && !measureDrag && !selectBox) {
        showTooltipText(e, rayTip);
        syncCanvasCursorForPayload(rayTip);
      } else if (rayTip) {
        showTooltipText(e, rayTip);
        syncCanvasCursorForPayload(rayTip);
      } else {
        var eqHover = (showTechRoom && (tool === 'info' || tool === null || tool === 'erase' || tool === 'move')) ? findEquipNear(gHit.world, 0.5) : null;
        if (eqHover && EQUIP_META[eqHover.type]) {
          var eqAction = tool === 'erase' ? 'delete' : (tool === 'move' ? 'move' : 'info');
          var eqTip = formatEquipTooltip(eqHover.type, eqAction);
          showTooltipText(e, eqTip);
          syncCanvasCursorForPayload(eqTip);
        } else {
          var tipPayload = hoverPt ? getTooltipText(hoverPt) : null;
          showTooltipText(e, tipPayload);
          syncCanvasCursorForPayload(tipPayload);
        }
      }
      rebuildPreviewGroup();
    });

    renderer.domElement.addEventListener('pointerleave', function (e) {
      hoverPt = null;
      hoverCorner = null;
      hoverWorld = null;
      hoverTarget = null;
      _lastFluidDrag.active = false;
      showTooltipText(e, null);
      if (three.renderer) three.renderer.domElement.style.cursor = getCursorForTool(tool);
      rebuildPreviewGroup();
    });

    function getMeasureCornerHit(evt) {
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      if (cameraMode === 'side') {
        var b = getBounds();
        var plane;
        if (sideIndex === 0) plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), (b.maxY + 0.5) * CELL_M - three.centerOffset.z);
        else if (sideIndex === 2) plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -((b.minY - 0.5) * CELL_M - three.centerOffset.z));
        else if (sideIndex === 1) plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), (b.maxX + 0.5) * CELL_M - three.centerOffset.x);
        else plane = new THREE.Plane(new THREE.Vector3(1, 0, 0), -((b.minX - 0.5) * CELL_M - three.centerOffset.x));
        var sHit = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(plane, sHit)) return null;
        var sx = Math.round((sHit.x + three.centerOffset.x) / CELL_M + 0.5);
        var sy = Math.round(sHit.y / CELL_M);
        var sz = Math.round((sHit.z + three.centerOffset.z) / CELL_M + 0.5);
        var wx = (sideIndex === 0 || sideIndex === 2) ? (sx - 0.5) * CELL_M - three.centerOffset.x : sHit.x;
        var wz = (sideIndex === 1 || sideIndex === 3) ? (sz - 0.5) * CELL_M - three.centerOffset.z : sHit.z;
        var wy = Math.max(0, sy * CELL_M);
        return { x: sx, y: sy, wx: wx, wy: wy, wz: wz };
      }
      var gHit = getHitOnGrid(evt);
      if (!gHit) return null;
      var w = cornerToWorld(gHit.corner.x, gHit.corner.y);
      var topY = Math.round(heightM / 0.25) * CELL_M + 0.02;
      return { x: gHit.corner.x, y: gHit.corner.y, wx: w.x, wy: topY, wz: w.z };
    }

    function findMeasurePointNear(worldPt, maxDist) {
      var curView = getCurrentMeasureViewKey();
      var topY = Math.round(heightM / 0.25) * CELL_M + 0.02;
      for (var i = 0; i < measurements.length; i++) {
        var m = measurements[i];
        if ((m.view || 'top') !== curView) continue;
        var w1 = measurePointToWorld(m.p1, topY);
        if (Math.hypot(w1.x - worldPt.x, w1.y - worldPt.y, w1.z - worldPt.z) <= maxDist) return { id: m.id, which: 'p1' };
        var w2 = measurePointToWorld(m.p2, topY);
        if (Math.hypot(w2.x - worldPt.x, w2.y - worldPt.y, w2.z - worldPt.z) <= maxDist) return { id: m.id, which: 'p2' };
      }
      return null;
    }

    function findHatchNear(worldPt, maxDist) {
      for (var i = 0; i < hatches.length; i++) {
        if (Math.hypot(hatches[i].x - worldPt.x, hatches[i].z - worldPt.z) <= maxDist) return hatches[i];
      }
      return null;
    }

    function findStairNear(worldPt, maxDist) {
      if (three.stairMeshes && three.stairMeshes.length > 0) {
        var stHits = raycaster.intersectObjects(three.stairMeshes, false);
        if (stHits.length > 0 && stHits[0].object.userData && stHits[0].object.userData.stairId) {
          var hitId = stHits[0].object.userData.stairId;
          for (var j = 0; j < stairsItems.length; j++) {
            if (stairsItems[j].id === hitId) return stairsItems[j];
          }
        }
      }
      for (var i = 0; i < stairsItems.length; i++) {
        if (Math.hypot(stairsItems[i].x - worldPt.x, stairsItems[i].z - worldPt.z) <= maxDist) return stairsItems[i];
      }
      return null;
    }

    function findTeeNear(worldPt, maxDist) {
      for (var i = 0; i < pipes.length; i++) {
        var t = pipes[i].teeAt;
        if (t && t.pt && Math.hypot(t.pt.x - worldPt.x, t.pt.z - worldPt.z) <= maxDist) {
          return t.pt;
        }
      }
      return null;
    }

    function findTeePipeNear(worldPt, maxDist) {
      for (var i = 0; i < pipes.length; i++) {
        var t = pipes[i].teeAt;
        if (t && t.pt && Math.hypot(t.pt.x - worldPt.x, t.pt.z - worldPt.z) <= maxDist) {
          return pipes[i];
        }
      }
      return null;
    }

    function findPipeHandleNear(worldPt, maxDist) {
      for (var i = 0; i < pipes.length; i++) {
        var p = pipes[i];
        for (var j = p.pts.length - 1; j >= 1; j--) {
          var d = Math.hypot(p.pts[j].x - worldPt.x, p.pts[j].z - worldPt.z);
          if (d <= maxDist) return { pipe: p, ptIdx: j };
        }
      }
      return null;
    }

    function findInletPipeSnap(worldPt, excludePipeId) {
      for (var i = 0; i < pipes.length; i++) {
        var p = pipes[i];
        if (p.id === excludePipeId || p.sourceType !== 'inlet') continue;
        for (var j = 1; j < p.pts.length; j++) {
          var a = p.pts[j - 1], b = p.pts[j];
          var abx = b.x - a.x, abz = b.z - a.z;
          var lenSq = abx * abx + abz * abz;
          var t = lenSq > 0.0001 ? Math.max(0, Math.min(1, ((worldPt.x - a.x) * abx + (worldPt.z - a.z) * abz) / lenSq)) : 0;
          var px = a.x + abx * t, pz = a.z + abz * t;
          if (Math.hypot(worldPt.x - px, worldPt.z - pz) <= 0.45) {
            var ay = typeof a.y === 'number' ? a.y : 0.12;
            var by = typeof b.y === 'number' ? b.y : 0.12;
            return { pipeId: p.id, pt: { x: px, y: ay + (by - ay) * t, z: pz } };
          }
        }
      }
      return null;
    }

    function moveTeeJunction(pipeObj, nx, nz) {
      if (!pipeObj || !pipeObj.teeAt || !pipeObj.teeAt.pt) return;
      var oldX = pipeObj.teeAt.pt.x;
      var oldZ = pipeObj.teeAt.pt.z;
      pipeObj.teeAt.pt.x = nx;
      pipeObj.teeAt.pt.z = nz;
      if (pipeObj.pts && pipeObj.pts.length >= 1) {
        pipeObj.pts[pipeObj.pts.length - 1].x = nx;
        pipeObj.pts[pipeObj.pts.length - 1].z = nz;
      }
      for (var ti = 0; ti < pipes.length; ti++) {
        var tp = pipes[ti];
        if (!tp.pts || tp.pts.length === 0) continue;
        if (tp.id === pipeObj.teeAt.pipeId) {
          var movedHostPt = false;
          for (var hi = tp.pts.length - 1; hi >= 1; hi--) {
            if (Math.hypot(tp.pts[hi].x - oldX, tp.pts[hi].z - oldZ) < 0.85) {
              tp.pts[hi].x = nx;
              tp.pts[hi].z = nz;
              movedHostPt = true;
              break;
            }
          }
          if (!movedHostPt && !tp.targetType) {
            tp.pts[tp.pts.length - 1].x = nx;
            tp.pts[tp.pts.length - 1].z = nz;
          }
        }
        if (tp.sourceType === 'tee' && Math.hypot(tp.pts[0].x - oldX, tp.pts[0].z - oldZ) < 0.85) {
          tp.pts[0].x = nx;
          tp.pts[0].z = nz;
        }
        var lastTp = tp.pts[tp.pts.length - 1];
        if (tp.targetType === 'tee' && Math.hypot(lastTp.x - oldX, lastTp.z - oldZ) < 0.85) {
          lastTp.x = nx;
          lastTp.z = nz;
        }
      }
    }

    var _fluidHit = { x: 0, y: 0, z: 0 };
    var _lastFluidDrag = { x: 0, z: 0, active: false };
    function raycastFluidPointer(evt) {
      var f = three.fluid;
      if (!f || !f.active || !f.visible) return null;
      var rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      return f.raycastWorld(raycaster.ray.origin, raycaster.ray.direction, _fluidHit) >= 0 ? _fluidHit : null;
    }
    three.triggerSplash = function (wx, wz, strength) {
      var f = three.fluid;
      if (!f || !f.active || !f.visible) return;
      f.splash(wx + three.centerOffset.x, wz + three.centerOffset.z, strength || 1.0);
      playSplashSound(1.0);
      needsRender = true;
    };

    function finishLoosePipeDraft() {
      if (!pipeDraft) return false;
      while (pipeDraft.pts.length > 2) {
        var aPt = pipeDraft.pts[pipeDraft.pts.length - 1];
        var bPt = pipeDraft.pts[pipeDraft.pts.length - 2];
        if (Math.hypot(aPt.x - bPt.x, aPt.z - bPt.z) < 0.04) pipeDraft.pts.pop();
        else break;
      }
      if (pipeDraft.pts.length === 1 && pipeDraft.sourceType === 'tee') {
        var t0 = pipeDraft.pts[0];
        var sxT = 0, szT = 0;
        for (var tiS = 0; tiS < pipes.length; tiS++) {
          var tpS = pipes[tiS];
          if (tpS.teeAt && tpS.teeAt.pt && Math.hypot(tpS.teeAt.pt.x - t0.x, tpS.teeAt.pt.z - t0.z) < 0.25 && tpS.pts && tpS.pts.length >= 2) {
            var pvS = tpS.pts[tpS.pts.length - 2];
            var dxS = t0.x - pvS.x, dzS = t0.z - pvS.z;
            var lnS = Math.hypot(dxS, dzS) || 1;
            sxT += dxS / lnS; szT += dzS / lnS;
          }
        }
        var sLen = Math.hypot(sxT, szT);
        if (sLen < 0.05) { sxT = 0; szT = 1; sLen = 1; }
        pipeDraft.pts.push({ x: t0.x + (sxT / sLen) * 0.30, y: typeof t0.y === 'number' ? t0.y : 0.12, z: t0.z + (szT / sLen) * 0.30 });
      }
      if (pipeDraft.pts.length < 2) return false;
      if (pipeDraft.sourceType !== 'filter' && pipeDraft.sourceType !== 'inlet' && pipeDraft.sourceType !== 'tee') {
        showToast('Endast backspolning från Filter, inloppsslang eller T-koppling kan avslutas löst. Anslut till nästa komponent.', 'warn');
        return false;
      }
      if (pipeDraft.sourceType === 'filter') {
        var fPipes = getPipesForNode(pipeDraft.sourceKey, null);
        for (var fb = 0; fb < fPipes.length; fb++) {
          if (fPipes[fb].isBackwash || fPipes[fb].targetType === 'backwash') {
            showToast('Filter har redan en backspolningsslang (max 1).', 'warn');
            return false;
          }
        }
      }
      pushHistory();
      if (pipeDraft.sourceType === 'filter') {
        pipeDraft.isBackwash = true;
        pipeDraft.targetType = 'backwash';
      } else {
        pipeDraft.isBackwash = false;
        pipeDraft.targetType = null;
      }
      var finishedSrc = pipeDraft.sourceType;
      pipes.push(pipeDraft);
      clearPipeDraft();
      ensureVisibility('techroom');
      saveToCookie();
      renderAll(false);
      showToast(finishedSrc === 'filter'
        ? 'Backspolningsslang tillagd'
        : (finishedSrc === 'tee'
          ? 'T-koppling avslutad — anslut till Värmepump eller Klorinator senare'
          : 'Inloppsslang placerad — dra från nästa inlopp till denna slang för T-koppling'));
      return true;
    }
    three.finishLoosePipeDraft = finishLoosePipeDraft;

    renderer.domElement.addEventListener('dblclick', function () {
      if (tool === 'pipe' && pipeDraft && pipeDraft.pts.length >= 2) {
        finishLoosePipeDraft();
      }
    });

    var activeTouchPts = {};
    var touchTapState = null;

    function onCanvasPointerDown(e) {
      if (e.pointerType === 'touch' && !e.__fromTouchTap) {
        activeTouchPts[e.pointerId] = { x: e.clientX, y: e.clientY };
        if (Object.keys(activeTouchPts).length >= 2) {
          if (touchTapState) touchTapState.cancelled = true;
          if (cameraMode !== '3d') enterFree3DFromCurrentView();
        } else {
          touchTapState = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), cancelled: false };
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.button === 0) {
        renderer.domElement.style.cursor = 'grabbing';
        return;
      }
      if (selectedMeasureId && e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey && tool !== 'measure' && tool !== 'move') {
        selectedMeasureId = null;
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
      }
      if (tool === 'pan' && e.button === 0 && !e.altKey) {
        renderer.domElement.style.cursor = 'grabbing';
        return;
      }
      if (isThrowTool(tool) && e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.onPointerDown) {
          window.AIPoolWaterToys.onPointerDown(e);
        }
        return;
      }
      if (tool === 'move' && e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey &&
        window.AIPoolWaterToys && window.AIPoolWaterToys.hasHeldObject && window.AIPoolWaterToys.hasHeldObject()) {
        window.AIPoolWaterToys.shootHeld(e);
        return;
      }
      if (three.fluid && three.fluid.active && three.fluid.visible && showWater && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var wClickHit = raycastFluidPointer(e);
        if (wClickHit && three.triggerSplash) {
          three.triggerSplash(wClickHit.x, wClickHit.z, 1.0);
        }
      }
      if ((tool === 'info' || tool === null) && e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey) {
        var iRect = renderer.domElement.getBoundingClientRect();
        mouse.x = ((e.clientX - iRect.left) / iRect.width) * 2 - 1;
        mouse.y = -((e.clientY - iRect.top) / iRect.height) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);
        var iPrioFx = pickDirectFixtureHit();
        if (iPrioFx && cells[iPrioFx.ud.cellKey]) {
          showInspector(cells[iPrioFx.ud.cellKey]);
          return;
        }
        if (showRebarOverlay && three.rebarMeshes && three.rebarMeshes.length > 0) {
          if (raycaster.params && raycaster.params.Line) raycaster.params.Line.threshold = 0.08;
          var iRebarHits = raycaster.intersectObjects(three.rebarMeshes, false);
          if (iRebarHits.length > 0 && iRebarHits[0].object.userData && iRebarHits[0].object.userData.rebarBarIdx !== undefined) {
            scrollToCutlistRow(iRebarHits[0].object.userData.rebarBarIdx);
            return;
          }
        }
        var iTargets = (three.fixtureMeshes || []).concat(three.stairMeshes || [], three.blockMeshes || []);
        var iHits = raycaster.intersectObjects(iTargets, false);
        for (var ihi = 0; ihi < iHits.length; ihi++) {
          var iud = resolveFixtureMeta(iHits[ihi]);
          var iBlk = resolveBlockHitMeta(iHits[ihi]);
          if ((iud.fixture || iud.stairModel) && !showComponents) continue;
          if (iud.stairModel) {
            showInspector({ fixture: 'stairs', model: iud.stairModel });
            return;
          }
          if (iud.cellKey && cells[iud.cellKey]) {
            showInspector(cells[iud.cellKey]);
            return;
          }
          if (iBlk) {
            var bCell = cells[keyOf(iBlk.subX, iBlk.subY)];
            if (bCell) { showInspector(bCell); return; }
          }
        }
        if (cameraMode === 'top') {
          var igHit = getHitOnGrid(e);
          showInspector(igHit ? cells[keyOf(igHit.pt.x, igHit.pt.y)] : null);
        } else {
          showInspector(null);
        }
        return;
      }
      if (e.button !== 0 || e.altKey) return;
      if (tool === 'erase') {
        var eRect = renderer.domElement.getBoundingClientRect();
        mouse.x = ((e.clientX - eRect.left) / eRect.width) * 2 - 1;
        mouse.y = -((e.clientY - eRect.top) / eRect.height) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);
        var ePrioFx = pickDirectFixtureHit();
        if (ePrioFx && cells[ePrioFx.ud.cellKey]) {
          var eFxC = cells[ePrioFx.ud.cellKey];
          pushHistory();
          eraseAt(eFxC.x, eFxC.y, true, true);
          dismissTooltipErase();
          saveToCookie();
          renderAll(false);
          return;
        }
        var eHits = raycaster.intersectObjects(three.raycastTargets || [], false);
        for (var ehi = 0; ehi < eHits.length; ehi++) {
          var eud = resolveFixtureMeta(eHits[ehi]);
          var eBlk = resolveBlockHitMeta(eHits[ehi]);
          if (eud.cellKey && eud.fixture && showComponents && cells[eud.cellKey]) {
            var eCellF = cells[eud.cellKey];
            pushHistory();
            eraseAt(eCellF.x, eCellF.y, true, true);
            dismissTooltipErase();
            saveToCookie();
            renderAll(false);
            return;
          }
          if (eud.stairId && showComponents) {
            pushHistory();
            stairsItems = stairsItems.filter(function (ss) { return ss.id !== eud.stairId; });
            dismissTooltipErase();
            saveToCookie();
            renderAll(false);
            return;
          }
          if (eud.hatchId && showTechRoom) {
            pushHistory();
            hatches = hatches.filter(function (hh) { return hh.id !== eud.hatchId; });
            pipes = pipes.filter(function (pp) { return pp.sourceKey !== eud.hatchId && pp.targetKey !== eud.hatchId; });
            dismissTooltipErase();
            saveToCookie();
            renderAll(false);
            return;
          }
          if (eud.equipId && showTechRoom) {
            pushHistory();
            equip = equip.filter(function (q) { return q.id !== eud.equipId; });
            pipes = pipes.filter(function (pp) { return pp.sourceKey !== eud.equipId && pp.targetKey !== eud.equipId; });
            dismissTooltipErase();
            saveToCookie();
            renderAll(false);
            return;
          }
          if (eud.teePipeId && showTechRoom) {
            for (var tpiE = 0; tpiE < pipes.length; tpiE++) {
              if (pipes[tpiE].id === eud.teePipeId) {
                pushHistory();
                pipes[tpiE].teeAt = null;
                dismissTooltipErase();
                saveToCookie();
                renderAll(false);
                return;
              }
            }
          }
          if (eud.pipeId && showTechRoom) {
            pushHistory();
            removePipeById(eud.pipeId);
            dismissTooltipErase();
            saveToCookie();
            renderAll(false);
            return;
          }
          if (eBlk) {
            pushHistory();
            var singleCellE = Boolean(e.ctrlKey || e.metaKey);
            var eIntent = resolveEraseBlockIntent(eHits[ehi], eBlk, singleCellE);
            var planeYE = ((eIntent.mode === 'course' ? eIntent.course : eIntent.topCourse) + 0.5) * CELL_M;
            var eAnchorW = eHits[ehi].point ? eHits[ehi].point.clone() : new THREE.Vector3(cellToWorld(eBlk.subX, eBlk.subY).x, planeYE, cellToWorld(eBlk.subX, eBlk.subY).z);
            paintMode = {
              tool: 'erase',
              eraseMode: eIntent.mode,
              eraseCourse: eIntent.course,
              planeY: planeYE,
              anchorWorld: eAnchorW,
              startX: eBlk.subX,
              startY: eBlk.subY,
              lastX: eBlk.subX,
              lastY: eBlk.subY,
              lastKey: keyOf(eBlk.subX, eBlk.subY),
              lockAxis: null,
              singleCell: singleCellE,
              dirtyStats: false,
              rafPending: false
            };
            if (eIntent.mode === 'course') {
              eraseCourseAt(eIntent.pts, eIntent.course);
            } else {
              for (var epi = 0; epi < eIntent.pts.length; epi++) {
                eraseAt(eIntent.pts[epi].x, eIntent.pts[epi].y, true);
              }
            }
            dismissTooltipErase();
            saveToCookie();
            renderAll(false);
            return;
          }
        }
      }
      if (cameraMode === 'side' && tool === 'move') {
        var sMoveTarget = resolveInteractiveTarget(e, 'move', null, false);
        beginMoveFromTarget(sMoveTarget, sMoveTarget && sMoveTarget.anchorPt ? sMoveTarget.anchorPt : null, true);
        return;
      }
      if (tool === 'erase') {
        var toyPreErase = resolveInteractiveTarget(e, 'delete', null, false);
        if (toyPreErase && toyPreErase.kind === 'toy') {
          if (window.AIPoolWaterToys && window.AIPoolWaterToys.removeById && window.AIPoolWaterToys.removeById(toyPreErase.toyId)) {
            playEraseSound();
            dismissTooltipErase();
          }
          return;
        }
      }
      if (tool === 'pan') {
        showTooltipText(e, null);
        return;
      }

      if (tool === 'select') {
        if (!e.shiftKey) { selectedKeys = {}; selectedEquipIds = {}; }
        selectBox = { startClientX: e.clientX, startClientY: e.clientY, curClientX: e.clientX, curClientY: e.clientY };
        updateSelectOverlay();
        rebuildPreviewGroup();
        return;
      }

      var gHit = cameraMode === 'side' ? getSidePlacementHit(e) : getHitOnGrid(e);
      if (tool === 'measure') {
        var mCornerPre = getMeasureCornerHit(e);
        if (mCornerPre) gHit = { pt: { x: 0, y: 0 }, corner: mCornerPre, world: new THREE.Vector3(mCornerPre.wx, mCornerPre.wy, mCornerPre.wz) };
      }
      if (!gHit) return;
      var pt = gHit.pt;

      if (tool === 'hatch') {
        pushHistory();
        ensureVisibility('techroom');
        hatches.push({ id: 'h' + (hatchSeq++), x: gHit.world.x, z: gHit.world.z });
        playPlaceSound();
        saveToCookie();
        renderAll(false);
        return;
      }

      if (EQUIP_META[tool]) {
        pushHistory();
        ensureVisibility('techroom');
        var newEq = { id: 'eq' + (equipSeq++), type: tool, x: gHit.world.x, z: gHit.world.z, rot: equipOrientation };
        equip.push(newEq);
        playPlaceSound();
        saveToCookie();
        renderAll(false);
        return;
      }

      if (tool === 'pipe') {
        ensureVisibility('techroom');
        var pipeGround = (cameraMode === 'side' ? gHit.world : getGroundHit(e, 0.12)) || gHit.world;
        var coursesNow = Math.round(heightM / 0.25);
        if (!pipeDraft) {
          var teeStart = findTeeNear(pipeGround, 0.45);
          if (teeStart) {
            var teeBlk = getStartPipeBlockReason('tee', null, teeStart);
            if (teeBlk) { showToast(teeBlk, 'warn'); return; }
            pipeDraft = {
              id: 'p' + (pipeSeq++),
              sourceKey: 'tee_' + pipeSeq,
              sourceType: 'tee',
              pts: [{ x: teeStart.x, y: typeof teeStart.y === 'number' ? teeStart.y : 0.12, z: teeStart.z }],
              teeAt: null
            };
            setPipeFinishBtnVisible(true);
            rebuildPreviewGroup();
            return;
          }
          var eqStart = findEquipNear(pipeGround, 0.65);
          if (eqStart) {
            var eqBlk = getStartPipeBlockReason(eqStart.type, eqStart.id, eqStart);
            if (eqBlk) { showToast(eqBlk, 'warn'); return; }
            var eqMeta = EQUIP_META[eqStart.type];
            pipeDraft = {
              id: 'p' + (pipeSeq++),
              sourceKey: eqStart.id,
              sourceType: eqStart.type,
              pts: [{ x: eqStart.x, y: eqMeta ? eqMeta.yPort : 0.25, z: eqStart.z }],
              teeAt: null
            };
            setPipeFinishBtnVisible(true);
            rebuildPreviewGroup();
            return;
          }
          var handle = findPipeHandleNear(pipeGround, 0.55);
          if (handle) {
            var isOpenEnd = handle.ptIdx === handle.pipe.pts.length - 1 && !handle.pipe.targetType && !handle.pipe.teeAt && !handle.pipe.isBackwash;
            if (isOpenEnd) {
              pushHistory();
              pipes = pipes.filter(function (pp) { return pp.id !== handle.pipe.id; });
              pipeDraft = handle.pipe;
              setPipeFinishBtnVisible(true);
              renderAll(false);
              return;
            }
            dragState = { kind: 'pipePt', pipe: handle.pipe, ptIdx: handle.ptIdx };
            return;
          }
          if (three.pipeMeshes && three.pipeMeshes.length > 0) {
            var pMeshHits = raycaster.intersectObjects(three.pipeMeshes, false);
            for (var phi = 0; phi < pMeshHits.length; phi++) {
              var pud = pMeshHits[phi].object.userData || {};
              if (pud.pipeId) {
                for (var ppi = 0; ppi < pipes.length; ppi++) {
                  var candP = pipes[ppi];
                  if (candP.id === pud.pipeId && !candP.targetType && !candP.teeAt && !candP.isBackwash) {
                    pushHistory();
                    pipes = pipes.filter(function (pp) { return pp.id !== candP.id; });
                    pipeDraft = candP;
                    setPipeFinishBtnVisible(true);
                    renderAll(false);
                    return;
                  }
                }
              }
            }
          }
          var scKey = keyOf(pt.x, pt.y);
          var scCell = cells[scKey];
          if (!scCell || (scCell.fixture !== 'inlet' && scCell.fixture !== 'skimmer')) {
            if (!pipeGround) return;
            pipeDraft = {
              id: 'p' + (pipeSeq++),
              sourceKey: 'free_' + pipeSeq,
              sourceType: 'free',
              pts: [{ x: pipeGround.x, y: 0.12, z: pipeGround.z }],
              teeAt: null
            };
            setPipeFinishBtnVisible(true);
            rebuildPreviewGroup();
            return;
          }
          var cellBlk = getStartPipeBlockReason(scCell.fixture, scKey, null);
          if (cellBlk) {
            showToast(cellBlk, 'warn');
            return;
          }
          var startPortInfo = (function () {
            var gkS = getFixtureGroupKeys(scKey);
            var axS = 0, ayS = 0, cnS = 0;
            for (var giS = 0; giS < gkS.length; giS++) {
              var gCS = cells[gkS[giS]];
              if (gCS) { axS += gCS.x; ayS += gCS.y; cnS++; }
            }
            var wS = cellToWorld(cnS ? axS / cnS : pt.x, cnS ? ayS / cnS : pt.y);
            var nS = getFixtureWallNormal((cells[gkS[0]] || scCell).x, (cells[gkS[0]] || scCell).y, getInnerWallTopology());
            var spS = getModelSpec3D(scCell.fixture, scCell.model);
            var wHS = coursesNow * CELL_M;
            var cYS = Math.max(0.06, wHS - (spS.centerFromTopMm || 350) / 1000);
            if (scCell.fixture === 'skimmer') {
              var hHS = (spS.housingHmm || 340) / 1000, hDS = (spS.housingDmm || 300) / 1000;
              return { x: wS.x - nS.x * (hDS / 2 + 0.02), y: Math.max(0.05, Math.min(wHS - hHS / 2, cYS - 0.04) - hHS / 2), z: wS.z - nS.z * (hDS / 2 + 0.02) };
            }
            return { x: wS.x - nS.x * 0.14, y: cYS, z: wS.z - nS.z * 0.14 };
          })();
          pipeDraft = { id: 'p' + (pipeSeq++), sourceKey: scKey, sourceType: scCell.fixture, pts: [startPortInfo], teeAt: null };
          setPipeFinishBtnVisible(true);
          rebuildPreviewGroup();
          return;
        }

        // Terminate against an existing pool equipment component
        var eqEnd = findEquipNear(pipeGround, 0.65);
        if (eqEnd && eqEnd.id !== pipeDraft.sourceKey) {
          var eqConnBlk = getConnectPipeBlockReason(pipeDraft.sourceType, pipeDraft.sourceKey, eqEnd.type, eqEnd.id, eqEnd);
          if (eqConnBlk) {
            showToast(eqConnBlk.replace(/<[^>]+>/g, ''), 'warn');
            return;
          }
          pushHistory();
          var endMeta = EQUIP_META[eqEnd.type];
          pipeDraft.targetType = eqEnd.type;
          pipeDraft.targetKey = eqEnd.id;
          if (pipeDraft.sourceType === 'free' && eqEnd.type === 'filter') {
            var fExisting = getPipesForNode(eqEnd.id, eqEnd, 'filter');
            if (fExisting.length >= 2) pipeDraft.isBackwash = true;
          }
          pipeDraft.pts.push({ x: eqEnd.x, y: endMeta ? endMeta.yPort : 0.25, z: eqEnd.z });
          pipes.push(pipeDraft);
          clearPipeDraft();
          saveToCookie();
          renderAll(false);
          return;
        }

        // Terminate against Inlet, Skimmer, or Tee junction
        var endKey = keyOf(pt.x, pt.y);
        var endCell = cells[endKey];
        if (endCell && (endCell.fixture === 'inlet' || endCell.fixture === 'skimmer') && endKey !== pipeDraft.sourceKey) {
          var cellConnBlk = getConnectPipeBlockReason(pipeDraft.sourceType, pipeDraft.sourceKey, endCell.fixture, endKey, null);
          if (cellConnBlk) {
            showToast(cellConnBlk.replace(/<[^>]+>/g, ''), 'warn');
            return;
          }
          pushHistory();
          var endCw = cellToWorld(pt.x, pt.y);
          var endPortY = endCell.fixture === 'skimmer' ? (coursesNow - 0.5) * CELL_M : (coursesNow - 1.5) * CELL_M;
          pipeDraft.targetType = endCell.fixture;
          pipeDraft.targetKey = endKey;
          pipeDraft.pts.push({ x: endCw.x, y: endPortY, z: endCw.z });
          pipes.push(pipeDraft);
          clearPipeDraft();
          saveToCookie();
          renderAll(false);
          return;
        }

        var teeEnd = findTeeNear(pipeGround, 0.45);
        if (!teeEnd && (pipeDraft.sourceType === 'heatpump' || pipeDraft.sourceType === 'chlorinator')) {
          var openTeeH = findPipeHandleNear(pipeGround, 0.45);
          if (openTeeH && openTeeH.pipe.sourceType === 'tee' && !openTeeH.pipe.targetType && !openTeeH.pipe.teeAt && !openTeeH.pipe.isBackwash) {
            pushHistory();
            var eqFwdPts = pipeDraft.pts.slice().reverse();
            openTeeH.pipe.targetType = pipeDraft.sourceType;
            openTeeH.pipe.targetKey = pipeDraft.sourceKey;
            for (var oqi = 0; oqi < eqFwdPts.length; oqi++) {
              openTeeH.pipe.pts.push(eqFwdPts[oqi]);
            }
            clearPipeDraft();
            saveToCookie();
            renderAll(false);
            return;
          }
        }
        if (teeEnd && !isAllowedPipeConnection(pipeDraft.sourceType, 'tee')) {
          showToast('Otillåten koppling! Endast Värmepump, Klorinator eller Inlopp kan anslutas till T-koppling.', 'warn');
          return;
        }
        if (teeEnd) {
          pushHistory();
          pipeDraft.targetType = 'tee';
          pipeDraft.pts.push({ x: teeEnd.x, y: typeof teeEnd.y === 'number' ? teeEnd.y : 0.12, z: teeEnd.z });
          pipes.push(pipeDraft);
          clearPipeDraft();
          saveToCookie();
          renderAll(false);
          return;
        }

        var snap = pipeDraft.sourceType === 'inlet' ? findInletPipeSnap(pipeGround, pipeDraft.id) : null;
        if (snap) {
          pushHistory();
          pipeDraft.pts.push({ x: snap.pt.x, y: snap.pt.y, z: snap.pt.z });
          pipeDraft.teeAt = snap;
          pipes.push(pipeDraft);
          clearPipeDraft();
          saveToCookie();
          renderAll(false);
          return;
        }
        var lastDraftPt = pipeDraft.pts[pipeDraft.pts.length - 1];
        if (!lastDraftPt || Math.hypot(pipeGround.x - lastDraftPt.x, pipeGround.z - lastDraftPt.z) >= 0.04) {
          pipeDraft.pts.push({ x: pipeGround.x, y: 0.12, z: pipeGround.z });
        }
        rebuildPreviewGroup();
        return;
      }

      if (tool === 'info' || tool === null) {
        showInspector(cells[keyOf(pt.x, pt.y)]);
        return;
      }

      if (tool === 'select') {
        if (!e.shiftKey) { selectedKeys = {}; selectedEquipIds = {}; }
        selectBox = { startPt: pt, endPt: pt };
        rebuildPreviewGroup();
        return;
      }

      if (tool === 'measure') {
        var mCorner = getMeasureCornerHit(e) || gHit.corner;
        var mWorld = new THREE.Vector3(mCorner.wx, mCorner.wy, mCorner.wz);
        if (!measureDraft && selectedMeasureId) {
          var mpHit = findMeasurePointNear(mWorld, 0.35);
          if (mpHit && mpHit.id === selectedMeasureId) {
            measureDrag = mpHit;
            return;
          }
        }
        selectedMeasureId = null;
        ensureVisibility('measures');
        if (!measureDraft) measureDraft = { p1: mCorner };
        else {
          if (mCorner.x !== measureDraft.p1.x || mCorner.y !== measureDraft.p1.y || mCorner.wx !== measureDraft.p1.wx || mCorner.wy !== measureDraft.p1.wy || mCorner.wz !== measureDraft.p1.wz) {
            pushHistory();
            var newMId = 'm' + (measureSeq++);
            measurements.push({ id: newMId, view: getCurrentMeasureViewKey(), p1: measureDraft.p1, p2: mCorner, offsetPx: 0 });
            selectedMeasureId = newMId;
            saveToCookie();
          }
          measureDraft = null;
        }
        renderStats();
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
        return;
      }

      if (tool === 'move') {
        if (selectedMeasureId) {
          var mpMove = findMeasurePointNear(gHit.world, 0.25);
          if (mpMove && mpMove.id === selectedMeasureId) {
            measureDrag = mpMove;
            return;
          }
          selectedMeasureId = null;
          rebuildMeasures3D();
          rebuildPreviewGroup();
          updateMeasureOverlay();
        }
        if (hasSelection()) {
          var selGroup = [];
          var sKeys = Object.keys(selectedKeys);
          for (var si = 0; si < sKeys.length; si++) {
            if (cells[sKeys[si]]) selGroup.push(cells[sKeys[si]]);
          }
          var selEqGroup = equip.filter(function (q) { return Boolean(selectedEquipIds[q.id]); });
          dragState = { kind: 'block', isSelection: true, originPt: pt, items: selGroup, equipItems: selEqGroup };
          rebuildPreviewGroup();
          return;
        }
        var moveGround = getGroundHit(e, 0) || gHit.world;
        var moveTarget = resolveInteractiveTarget(e, 'move', { pt: pt, corner: gHit.corner, world: moveGround }, false);
        beginMoveFromTarget(moveTarget, moveGround, false);
        return;
      }

      if (tool === 'block') {
        pushHistory();
        placeBlock(pt.x, pt.y, orientation, typeof gHit.holeCourse === 'number' ? gHit.holeCourse : undefined);
        if (typeof gHit.holeCourse !== 'number') {
          paintMode = { tool: 'block', startX: pt.x, startY: pt.y, lastX: pt.x, lastY: pt.y, lastKey: keyOf(pt.x, pt.y), lockAxis: null, singleCell: false, dirtyStats: false, rafPending: false };
        }
      }
      else if (tool === 'stairs') {
        var stNew = snapStairToPoolWall(gHit.world.x, gHit.world.z, selectedModels.stairs || 'gaveltrappa');
        if (!stNew) {
          showToast('Trappan måste placeras mot en sluten innervägg i poolen.', 'warn');
          return;
        }
        ensureVisibility('components');
        pushHistory();
        stNew.id = 'st' + (stairSeq++);
        stairsItems.push(stNew);
        hideModelPicker(true);
        playPlaceSound();
        saveToCookie();
        renderAll(false);
        showToast('Placerade trappa längs innervägg (' + (stNew.spanM ? stNew.spanM.toFixed(2).replace('.', ',') + ' m' : '') + ')');
        return;
      }
      else if (tool === 'erase') {
        var singleCellTop = Boolean(e.ctrlKey || e.metaKey);
        var eraseTarget = resolveInteractiveTarget(e, 'delete', gHit, singleCellTop);
        if (eraseTarget && eraseTarget.kind === 'toy') {
          if (window.AIPoolWaterToys && window.AIPoolWaterToys.removeById(eraseTarget.toyId)) {
            playEraseSound();
            dismissTooltipErase();
          }
          return;
        }
        if (eraseTarget && eraseTarget.kind === 'fixture' && cells[eraseTarget.cellKey]) {
          var eFxCell = cells[eraseTarget.cellKey];
          pushHistory();
          eraseAt(eFxCell.x, eFxCell.y, singleCellTop, true);
          dismissTooltipErase();
          saveToCookie();
          renderAll(false);
          return;
        }
        if (eraseTarget && eraseTarget.kind === 'stair' && eraseTarget.id) {
          pushHistory();
          stairsItems = stairsItems.filter(function (ss) { return ss.id !== eraseTarget.id; });
          dismissTooltipErase();
          saveToCookie();
          renderAll(false);
          return;
        }
        if (eraseTarget && eraseTarget.kind === 'hatch' && eraseTarget.id) {
          pushHistory();
          hatches = hatches.filter(function (hh) { return hh.id !== eraseTarget.id; });
          pipes = pipes.filter(function (pp) { return pp.sourceKey !== eraseTarget.id && pp.targetKey !== eraseTarget.id; });
          dismissTooltipErase();
          saveToCookie();
          renderAll(false);
          return;
        }
        if (eraseTarget && eraseTarget.kind === 'equip' && eraseTarget.id) {
          pushHistory();
          equip = equip.filter(function (q) { return q.id !== eraseTarget.id; });
          pipes = pipes.filter(function (pp) { return pp.sourceKey !== eraseTarget.id && pp.targetKey !== eraseTarget.id; });
          dismissTooltipErase();
          saveToCookie();
          renderAll(false);
          return;
        }
        if (eraseTarget && eraseTarget.kind === 'tee' && eraseTarget.id) {
          for (var tpiTop = 0; tpiTop < pipes.length; tpiTop++) {
            if (pipes[tpiTop].id === eraseTarget.id) {
              pushHistory();
              pipes[tpiTop].teeAt = null;
              if (pipes[tpiTop].pts && pipes[tpiTop].pts.length >= 2) {
                var lp = pipes[tpiTop].pts[pipes[tpiTop].pts.length - 1];
                var pp = pipes[tpiTop].pts[pipes[tpiTop].pts.length - 2];
                var dxT = lp.x - pp.x, dzT = lp.z - pp.z;
                var lenT = Math.hypot(dxT, dzT);
                if (lenT > 0.45) {
                  lp.x -= (dxT / lenT) * 0.35;
                  lp.z -= (dzT / lenT) * 0.35;
                }
              }
              dismissTooltipErase();
              saveToCookie();
              renderAll(false);
              return;
            }
          }
        }
        if (eraseTarget && eraseTarget.kind === 'pipe' && eraseTarget.id) {
          pushHistory();
          removePipeById(eraseTarget.id);
          dismissTooltipErase();
          saveToCookie();
          renderAll(false);
          return;
        }
        var cellUnder = (eraseTarget && eraseTarget.kind === 'block' && eraseTarget.cell) ? eraseTarget.cell : cells[keyOf(pt.x, pt.y)];
        if (!cellUnder) {
          paintMode = {
            tool: 'erase',
            eraseMode: 'column',
            eraseCourse: 0,
            planeY: Math.max(CELL_M * 0.5, (Math.max(1, visibleCourses) - 0.5) * CELL_M),
            anchorWorld: gHit.world ? gHit.world.clone() : new THREE.Vector3(0, 0.5, 0),
            startX: pt.x,
            startY: pt.y,
            lastX: pt.x,
            lastY: pt.y,
            lastKey: keyOf(pt.x, pt.y),
            lockAxis: null,
            singleCell: singleCellTop,
            dirtyStats: false,
            rafPending: false
          };
          return;
        }
        pushHistory();
        paintMode = {
          tool: 'erase',
          eraseMode: 'column',
          eraseCourse: 0,
          planeY: Math.max(CELL_M * 0.5, (Math.max(1, visibleCourses) - 0.5) * CELL_M),
          anchorWorld: gHit.world ? gHit.world.clone() : new THREE.Vector3(0, 0.5, 0),
          startX: cellUnder.x,
          startY: cellUnder.y,
          lastX: cellUnder.x,
          lastY: cellUnder.y,
          lastKey: keyOf(cellUnder.x, cellUnder.y),
          lockAxis: null,
          singleCell: singleCellTop,
          dirtyStats: false,
          rafPending: false
        };
        eraseAt(cellUnder.x, cellUnder.y, singleCellTop);
        dismissTooltipErase();
      }
      else {
        pushHistory();
        if (!placeFixtureAt(pt.x, pt.y, tool)) return;
        hideModelPicker(true);
      }

      saveToCookie();
      renderAll(false);
    }
    renderer.domElement.addEventListener('pointerdown', onCanvasPointerDown);
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'touch' || !touchTapState || touchTapState.id !== e.pointerId || touchTapState.cancelled) return;
      if (Math.hypot(e.clientX - touchTapState.x, e.clientY - touchTapState.y) > 10) {
        touchTapState.cancelled = true;
      }
    });
    function onTouchEndOrCancel(e) {
      if (e.pointerType !== 'touch') return;
      delete activeTouchPts[e.pointerId];
      if (e.type === 'pointerup' && touchTapState && touchTapState.id === e.pointerId && !touchTapState.cancelled && (performance.now() - touchTapState.t) < 350) {
        onCanvasPointerDown({
          clientX: e.clientX,
          clientY: e.clientY,
          button: 0,
          pointerType: 'touch',
          __fromTouchTap: true,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          target: renderer.domElement
        });
        paintMode = null;
        dragState = null;
      }
      if (touchTapState && touchTapState.id === e.pointerId) touchTapState = null;
    }
    window.addEventListener('pointerup', onTouchEndOrCancel);
    window.addEventListener('pointercancel', onTouchEndOrCancel);

    window.addEventListener('pointerup', function (e) {
      _lastFluidDrag.active = false;
      if (dragState && dragState.kind === 'pipePt' && dragState.ptIdx === dragState.pipe.pts.length - 1 && dragState.pipe.sourceType === 'inlet') {
        var endPt = dragState.pipe.pts[dragState.ptIdx];
        var dropSnap = findInletPipeSnap(endPt, dragState.pipe.id);
        if (dropSnap) {
          dragState.pipe.pts[dragState.ptIdx] = { x: dropSnap.pt.x, y: dropSnap.pt.y, z: dropSnap.pt.z };
          dragState.pipe.teeAt = dropSnap;
          for (var dp = 0; dp < pipes.length; dp++) {
            if (pipes[dp].id === dropSnap.pipeId && pipes[dp].teeAt && pipes[dp].teeAt.pipeId === dragState.pipe.id) {
              pipes[dp].teeAt = null;
            }
          }
          showTooltipText(e, null);
        }
      }
      if (paintMode) {
        var wasDirty = paintMode.dirtyStats;
        paintMode = null;
        if (wasDirty) renderAll(false);
        saveToCookie();
      }
      if (tool === 'pan' && three.renderer) {
        three.renderer.domElement.style.cursor = 'grab';
      }
      if (measureDrag) {
        measureDrag = null;
        selectedMeasureId = null;
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
        saveToCookie();
        return;
      }
      if (selectBox) {
        var box = selectBox;
        selectBox = null;
        updateSelectOverlay();
        var sRect = renderer.domElement.getBoundingClientRect();
        var dragPx = Math.hypot(box.curClientX - box.startClientX, box.curClientY - box.startClientY);
        if (dragPx < 5) {
          // Single-click selection works across Topp, Sida, and Perspektiv via 3D raycast
          mouse.x = ((box.curClientX - sRect.left) / sRect.width) * 2 - 1;
          mouse.y = -((box.curClientY - sRect.top) / sRect.height) * 2 + 1;
          raycaster.setFromCamera(mouse, camera);
          var cHits = raycaster.intersectObjects(three.raycastTargets || [], false);
          for (var chi = 0; chi < cHits.length; chi++) {
            var cud = resolveFixtureMeta(cHits[chi]);
            var cBlk = resolveBlockHitMeta(cHits[chi]);
            if (cud.equipId) {
              selectedEquipIds[cud.equipId] = true;
              break;
            }
            if (cud.cellKey && cells[cud.cellKey]) {
              selectedKeys[cud.cellKey] = true;
              break;
            }
            if (cBlk) {
              var ckHit = keyOf(cBlk.subX, cBlk.subY);
              var cObj = cells[ckHit];
              if (cObj) {
                if (e.shiftKey) {
                  selectedKeys[ckHit] = true;
                } else {
                  var allCKeys = Object.keys(cells);
                  for (var bi2 = 0; bi2 < allCKeys.length; bi2++) {
                    if (cells[allCKeys[bi2]].blockId === cObj.blockId) selectedKeys[allCKeys[bi2]] = true;
                  }
                }
              }
              break;
            }
          }
        } else {
          // Marquee selection projects 3D block/equipment centers into viewport coordinates
          var minPx = Math.min(box.startClientX, box.curClientX) - sRect.left;
          var maxPx = Math.max(box.startClientX, box.curClientX) - sRect.left;
          var minPy = Math.min(box.startClientY, box.curClientY) - sRect.top;
          var maxPy = Math.max(box.startClientY, box.curClientY) - sRect.top;
          var selCourses = Math.max(1, Math.min(Math.round(heightM / CELL_M), visibleCourses));
          var midWallY = selCourses * CELL_M * 0.5;
          var cAll = Object.keys(cells);
          for (var ci3 = 0; ci3 < cAll.length; ci3++) {
            var cItem = cells[cAll[ci3]];
            var cwPos = cellToWorld(cItem.x, cItem.y);
            _tmpSelProj.set(cwPos.x, midWallY, cwPos.z).project(camera);
            if (_tmpSelProj.z < -1 || _tmpSelProj.z > 1) continue;
            var px = (_tmpSelProj.x * 0.5 + 0.5) * sRect.width;
            var py = (-_tmpSelProj.y * 0.5 + 0.5) * sRect.height;
            if (px >= minPx && px <= maxPx && py >= minPy && py <= maxPy) {
              selectedKeys[cAll[ci3]] = true;
            }
          }
          for (var eqi = 0; eqi < equip.length; eqi++) {
            var q = equip[eqi];
            _tmpSelProj.set(q.x, 0.25, q.z).project(camera);
            if (_tmpSelProj.z < -1 || _tmpSelProj.z > 1) continue;
            var qx = (_tmpSelProj.x * 0.5 + 0.5) * sRect.width;
            var qy = (-_tmpSelProj.y * 0.5 + 0.5) * sRect.height;
            if (qx >= minPx && qx <= maxPx && qy >= minPy && qy <= maxPy) {
              selectedEquipIds[q.id] = true;
            }
          }
        }
        renderStats();
        rebuildPreviewGroup();
        return;
      }
      if (dragState && dragState.kind === 'toy') {
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.endMove) {
          window.AIPoolWaterToys.endMove(dragState.toyId);
        }
        dragState = null;
        return;
      }
      if (dragState && (dragState.kind === 'pipePt' || dragState.kind === 'tee' || dragState.kind === 'equip' || dragState.kind === 'hatch' || dragState.kind === 'stair')) {
        dragState = null;
        saveToCookie();
        renderAll(false);
        return;
      }
      if (!dragState) return;
      if (tool === 'pan') {
        showTooltipText(e, null);
        return;
      }

      var gHit = (cameraMode === 'side' && dragState.sideAnchor) ? getSideDragHit(e, dragState.sideAnchor) : getHitOnGrid(e);
      if (gHit) {
        var pt = gHit.pt;
        if (dragState.kind === 'fixture') {
          var srcKeys = dragState.fromKeys && dragState.fromKeys.length > 0 ? dragState.fromKeys : [dragState.fromKey];
          var anchor = dragState.anchorPt || { x: pt.x, y: pt.y };
          var dxF = pt.x - anchor.x;
          var dyF = pt.y - anchor.y;
          if (dxF !== 0 || dyF !== 0) {
            var destKeys = [];
            var allDestValid = true;
            for (var fi2 = 0; fi2 < srcKeys.length; fi2++) {
              var scF = cells[srcKeys[fi2]];
              if (!scF) { allDestValid = false; break; }
              var dkF = keyOf(scF.x + dxF, scF.y + dyF);
              if (!cells[dkF]) { allDestValid = false; break; }
              destKeys.push(dkF);
            }
            if (!allDestValid && dragState.fixture === 'skimmer' && cells[keyOf(pt.x, pt.y)]) {
              var fpAlt = getSkimmerFootprint(pt.x, pt.y);
              if (fpAlt.length === srcKeys.length) {
                destKeys = fpAlt.map(function (fpC) { return keyOf(fpC.x, fpC.y); });
                allDestValid = destKeys.every(function (dkA) { return Boolean(cells[dkA]); });
              }
            }
            if (allDestValid && destKeys.length === srcKeys.length) {
              for (var siClean = 0; siClean < srcKeys.length; siClean++) {
                var scC = cells[srcKeys[siClean]];
                if (scC) {
                  scC.fixture = null;
                  delete scC.model;
                  delete scC.fixtureGroupId;
                }
              }
              for (var diSet = 0; diSet < destKeys.length; diSet++) {
                var dcF = cells[destKeys[diSet]];
                if (dcF) {
                  dcF.fixture = dragState.fixture;
                  if (dragState.model) dcF.model = dragState.model;
                  if (dragState.fixtureGroupId) dcF.fixtureGroupId = dragState.fixtureGroupId;
                  var dcW = cellToWorld(dcF.x, dcF.y);
                  syncPipesForCellMove(srcKeys[diSet], destKeys[diSet], dcW.x, dcW.z);
                }
              }
            }
          }
        } else if (dragState.kind === 'block') {
          var dx = pt.x - dragState.originPt.x;
          var dy = pt.y - dragState.originPt.y;
          if (dx !== 0 || dy !== 0) {
            pushHistory();
            for (var i = 0; i < dragState.items.length; i++) {
              var ok = keyOf(dragState.items[i].x, dragState.items[i].y);
              delete cells[ok];
              if (dragState.isSelection) delete selectedKeys[ok];
            }
            for (var j = 0; j < dragState.items.length; j++) {
              var it = dragState.items[j];
              var okMove = keyOf(it.x, it.y);
              var nk = keyOf(it.x + dx, it.y + dy);
              var movedCell = { x: it.x + dx, y: it.y + dy, blockId: it.blockId, fixture: it.fixture, stairCourses: it.stairCourses };
              if (typeof it.courseMask === 'number') movedCell.courseMask = it.courseMask;
              cells[nk] = movedCell;
              if (it.fixture) {
                var nkW = cellToWorld(it.x + dx, it.y + dy);
                syncPipesForCellMove(okMove, nk, nkW.x, nkW.z);
              }
              if (dragState.isSelection) selectedKeys[nk] = true;
            }
            if (dragState.equipItems && dragState.equipItems.length > 0) {
              for (var ei = 0; ei < dragState.equipItems.length; ei++) {
                var eqIt = dragState.equipItems[ei];
                var oldEx = eqIt.x, oldEz = eqIt.z;
                eqIt.x += dx * CELL_M;
                eqIt.z += dy * CELL_M;
                syncPipesForEquip(eqIt, oldEx, oldEz);
              }
            }
          }
        }
      }
      dragState = null;
      saveToCookie();
      renderAll(false);
    });

    // Click/drag on dimension tape labels
    document.getElementById('d2-measure-overlay').addEventListener('pointerdown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.button === 0) {
        startCtrlOrbit(e);
        return;
      }
      var mTarget = e.target && e.target.closest ? e.target.closest('[data-measure-id]') : null;
      if (measureDrag && e.button === 0) {
        measureDrag = null;
        selectedMeasureId = null;
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
        saveToCookie();
        return;
      }
      if (!mTarget) return;
      e.stopPropagation();
      var mid = mTarget.getAttribute('data-measure-id');
      if (tool === 'erase') {
        measurements = measurements.filter(function (m) { return m.id !== mid; });
        if (selectedMeasureId === mid) selectedMeasureId = null;
        saveToCookie();
        renderStats();
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
      } else {
        selectedMeasureId = mid;
        measureDrag = { id: mid, which: 'offset' };
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
      }
    });

    var FLOW_OFFS = [[0.28, 0], [-0.28, 0], [0, 0.28], [0, -0.28]];
    var _tmpFromOff = new THREE.Vector3();
    var _tmpToOff = new THREE.Vector3();
    var _tmpCurOff = new THREE.Vector3();
    function loop(now) {
      requestAnimationFrame(loop);
      if (three.anim) {
        var t = Math.min(1, (now - three.anim.startTime) / three.anim.duration);
        var ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        controls.target.lerpVectors(three.anim.fromTarget, three.anim.toTarget, ease);
        _tmpFromOff.subVectors(three.anim.fromPos, three.anim.fromTarget);
        _tmpToOff.subVectors(three.anim.toPos, three.anim.toTarget);
        var fromLen = _tmpFromOff.length() || 0.001;
        var toLen = _tmpToOff.length() || 0.001;
        var curFov = three.anim.fromFov + (three.anim.toFov - three.anim.fromFov) * ease;
        var fromH = fromLen * Math.tan(THREE.MathUtils.degToRad(three.anim.fromFov / 2));
        var toH = toLen * Math.tan(THREE.MathUtils.degToRad(three.anim.toFov / 2));
        var curH = fromH + (toH - fromH) * ease;
        var curDist = curH / Math.max(0.0001, Math.tan(THREE.MathUtils.degToRad(curFov / 2)));

        var fromTheta = Math.atan2(_tmpFromOff.x, _tmpFromOff.z);
        var toTheta = Math.atan2(_tmpToOff.x, _tmpToOff.z);
        var dTheta = ((toTheta - fromTheta + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        var curTheta = fromTheta + dTheta * ease;

        var fromPhi = Math.acos(THREE.MathUtils.clamp(_tmpFromOff.y / fromLen, -1, 1));
        var toPhi = Math.acos(THREE.MathUtils.clamp(_tmpToOff.y / toLen, -1, 1));
        var curPhi = fromPhi + (toPhi - fromPhi) * ease;
        var sinPhi = Math.sin(curPhi);

        camera.position.set(
          controls.target.x + curDist * sinPhi * Math.sin(curTheta),
          controls.target.y + curDist * Math.cos(curPhi),
          controls.target.z + curDist * sinPhi * Math.cos(curTheta)
        );
        camera.fov = curFov;
        camera.updateProjectionMatrix();
        if (t >= 1) {
          three.anim = null;
          if (hasActiveDrawing) saveToCookie(false);
        }
        needsRender = true;
        needsMeasureProj = true;
      }
      if (actionEffects.length > 0) {
        for (var ei = actionEffects.length - 1; ei >= 0; ei--) {
          var ef = actionEffects[ei];
          var et = Math.min(1, (now - ef.startTime) / ef.duration);
          var sc = ef.kind === 'erase' ? (1.15 - et * 0.75) : (0.85 + et * 0.45);
          for (var ci = 0; ci < ef.group.children.length; ci++) {
            ef.group.children[ci].scale.set(sc, 1, sc);
          }
          ef.mat.opacity = (1 - et) * 0.85;
          if (et >= 1) {
            three.effectGroup.remove(ef.group);
            actionEffects.splice(ei, 1);
          }
        }
        needsRender = true;
      }

      // Unified fluid simulation: steps whenever active across all camera modes (top, side, perspective)
      var fluid = three.fluid;
      if (fluid && fluid.active) {
        var shouldShowFluid = showWater || fluid.isDrainingOff();
        fluid.setVisible(shouldShowFluid);
        if (shouldShowFluid) {
          var fDtJet = Math.min(0.05, Math.max(0.001, (now - (three.fluidJetLastAt || now)) * 0.001));
          three.fluidJetLastAt = now;
          if (three.flowFixtures && three.flowFixtures.length > 0 && fluid.hasWater()) {
            var fullCoursesNow = Math.max(1, Math.round(heightM / CELL_M));
            var visCoursesNow = Math.max(1, Math.min(fullCoursesNow, visibleCourses));
            var bedOffY = window.AIPoolFluid ? window.AIPoolFluid.BED_Y : 0.015;
            if (!three.inletDrainState) three.inletDrainState = {};
            for (var ffi = 0; ffi < three.flowFixtures.length; ffi++) {
              var ff = three.flowFixtures[ffi];
              var fmx = ff.x + three.centerOffset.x + ff.dirX * 0.28;
              var fmz = ff.z + three.centerOffset.z + ff.dirZ * 0.28;
              var localD = fluid.core.depthAt(fmx, fmz);
              var localWaterY = bedOffY + localD;
              if (ff.kind === 'inlet') {
                var stIn = three.inletDrainState[ff.key] || (three.inletDrainState[ff.key] = { wasSubmerged: false, drainRem: 0 });
                var nozX = ff.x + three.centerOffset.x + ff.dirX * 0.14;
                var nozZ = ff.z + three.centerOffset.z + ff.dirZ * 0.14;
                if (!fluid.isDrainingOff() && showWater && fluid.isInletFilling() && (visCoursesNow >= Math.max(1, fullCoursesNow - 1))) {
                  fluid.sprayInletFill(nozX, nozZ, ff.inletY, ff.dirX, ff.dirZ, ff.flowDirX, ff.flowDirZ, localWaterY, fDtJet);
                  if (localWaterY >= ff.inletY - 0.04) {
                    stIn.wasSubmerged = true;
                    stIn.drainRem = 3.8;
                  }
                }
                var isSub = !fluid.isDrainingOff() && showWater && (visCoursesNow >= Math.max(1, fullCoursesNow - 1)) && (localWaterY >= ff.inletY - 0.04);
                if (isSub) {
                  stIn.wasSubmerged = true;
                  stIn.drainRem = 3.8;
                  fluid.jet(fmx, fmz, ff.flowDirX, ff.flowDirZ, 3.85, fDtJet, 0.44);
                } else if (!fluid.isFilling() && stIn.wasSubmerged && stIn.drainRem > 0) {
                  stIn.drainRem = Math.max(0, stIn.drainRem - fDtJet);
                  var spStr = stIn.drainRem / 3.8;
                  fluid.sputterInlet(nozX, nozZ, ff.inletY, ff.dirX, ff.dirZ, spStr, fDtJet);
                }
              } else if (ff.kind === 'jetstream' && !fluid.isDrainingOff() && showWater && (visCoursesNow >= Math.max(1, fullCoursesNow - 1)) && localWaterY >= ff.inletY - 0.14) {
                fluid.jetstream(fmx, fmz, ff.flowDirX, ff.flowDirZ, fDtJet);
              } else if (ff.kind === 'skimmer' && !fluid.isDrainingOff() && showWater && (visCoursesNow >= fullCoursesNow) && localWaterY >= ff.inletY - 0.14) {
                fluid.suction(fmx, fmz, ff.dirX, ff.dirZ, 1.25, fDtJet);
              }
            }
          }
          var movedFluid = fluid.update(now, camera, renderer.domElement.clientHeight || 600);
          var puLoop = ensurePoolLightUniforms();
          if (puLoop) {
            puLoop.uLightTime.value = now * 0.001;
            var hasLitWater = Boolean(showWater && fluid.hasWater());
            puLoop.uWaterLit.value = hasLitWater ? Math.min(1, fluid.core.maxDepth / 0.25) : 0;
            puLoop.uWaterLevelY.value = hasLitWater ? ((window.AIPoolFluid ? window.AIPoolFluid.BED_Y : 0.032) + Math.max(0.12, fluid.core.maxDepth)) : 0;
            fluid.setLighting(puLoop.uPoolLights.value, puLoop.uPoolLightDirs.value, puLoop.uPoolLightCount.value, puLoop.uNightMix.value);
            if (hasLitWater && puLoop.uPoolLightCount.value > 0) needsRender = true;
          }
          if (fluid.drainDone) {
            fluid.drainDone = false;
            fluid.setActive(false);
            if (showWater) {
              showWater = false;
              syncVisToggleEl('d2-toggle-water', false);
              saveToCookie(false);
            }
            needsRender = true;
          }
          if (movedFluid && (!fluid.core.sleeping || fluid.view.dropCount > 0 || fluid.isFilling() || fluid.isDrainingOff())) {
            if (fluid.core.flow > 0.04 || fluid.isFilling() || fluid.isDrainingOff()) {
              if (now - lastFlowRippleAt > 240) {
                lastFlowRippleAt = now;
                playWaterBabble();
              }
            }
            needsRender = true;
          }
        } else {
          three.fluidJetLastAt = now;
        }
      }
      var puOff = ensurePoolLightUniforms();
      if (puOff && (!fluid || !fluid.active || !fluid.visible)) {
        puOff.uLightTime.value = now * 0.001;
        puOff.uWaterLit.value = 0;
        puOff.uWaterLevelY.value = 0;
      }

      // Animated pipe flow beads (lighter red/blue pulses matching pipe polarity, Zero-GC)
      if (!three.flowBeadGroup) {
        three.flowBeadGroup = new THREE.Group();
        three.effectGroup.add(three.flowBeadGroup);
        three.flowDashGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.14, 10);
        three.flowDashWarmMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5, transparent: true, opacity: 0.92 });
        three.flowDashColdMat = new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.92 });
        three.flowDashBackwashMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.88 });
        three._tmpFlowPt = new THREE.Vector3();
        three._tmpFlowTan = new THREE.Vector3();
        three._tmpFlowUp = new THREE.Vector3(0, 1, 0);
        three._tmpFlowQuat = new THREE.Quaternion();
      }
      if (showAnimations && three.pipeCurves && three.pipeCurves.length > 0) {
        var STEP_M = 0.45;
        var offsetM = (now * 0.00075) % STEP_M;
        var bIdx = 0;
        for (var pci = 0; pci < three.pipeCurves.length; pci++) {
          var pcObj = three.pipeCurves[pci];
          var dashMat = pcObj.isBackwash ? three.flowDashBackwashMat : (pcObj.isWarm ? three.flowDashWarmMat : three.flowDashColdMat);
          var segCount = Math.max(1, Math.floor(pcObj.len / STEP_M) + 1);
          for (var bi = 0; bi < segCount; bi++) {
            var u = (offsetM + bi * STEP_M) / pcObj.len;
            if (u < 0.02 || u > 0.98) continue;
            if (pcObj.flowDir < 0) u = 1 - u;
            pcObj.curve.getPointAt(u, three._tmpFlowPt);
            pcObj.curve.getTangentAt(u, three._tmpFlowTan);
            if (pcObj.flowDir < 0) three._tmpFlowTan.negate();
            three._tmpFlowQuat.setFromUnitVectors(three._tmpFlowUp, three._tmpFlowTan);
            if (bIdx >= three.flowBeadGroup.children.length) {
              three.flowBeadGroup.add(new THREE.Mesh(three.flowDashGeo, dashMat));
            }
            var dash = three.flowBeadGroup.children[bIdx++];
            if (dash.material !== dashMat) dash.material = dashMat;
            dash.position.copy(three._tmpFlowPt);
            dash.quaternion.copy(three._tmpFlowQuat);
            dash.visible = true;
          }
        }
        for (var hi = bIdx; hi < three.flowBeadGroup.children.length; hi++) {
          three.flowBeadGroup.children[hi].visible = false;
        }
        needsRender = true;
      } else if (three.flowBeadGroup && three.flowBeadGroup.children.length > 0) {
        for (var hOff = 0; hOff < three.flowBeadGroup.children.length; hOff++) {
          three.flowBeadGroup.children[hOff].visible = false;
        }
      }
      if (window.AIPoolWaterToys && window.AIPoolWaterToys.step) {
        if (window.AIPoolWaterToys.step(now, three)) {
          needsRender = true;
        }
      }
      if (controls && controls.update()) {
        needsRender = true;
        needsMeasureProj = true;
      }
      if (hoverTarget && three.hlPulseMats && three.hlPulseMats.length > 0) {
        var pWave = 0.58 + 0.42 * Math.sin(now * 0.0065);
        for (var hpi2 = 0; hpi2 < three.hlPulseMats.length; hpi2++) {
          var hpm = three.hlPulseMats[hpi2];
          hpm.opacity = (typeof hpm._baseOpacity === 'number' ? hpm._baseOpacity : 0.45) * pWave;
        }
        needsRender = true;
      }
      if (needsRender) {
        renderer.render(scene, camera);
        needsRender = false;
      }
      if (needsMeasureProj) {
        updateMeasureOverlay();
        needsMeasureProj = false;
      }
    }
    requestAnimationFrame(loop);
  }

  function renderAll(recenter) {
    rebuildWorldGroup(Boolean(recenter));
    renderStats();
  }

  /* ---------- Tooltips & Inspector Panel ---------- */
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getTooltipIconSvg(kind) {
    var icons = {
      skimmer: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="14" rx="2" stroke="#162e51" stroke-width="1.8" fill="#e0f2fe"/><rect x="6" y="8" width="12" height="5" rx="1" fill="#0284c7"/><path d="M5 16h14" stroke="#0369a1" stroke-width="1.6" stroke-linecap="round"/></svg>',
      inlet: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="#0284c7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="#0369a1" stroke-width="1.5" stroke-linecap="round"/></svg>',
      light: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="6" fill="#fef08a" stroke="#ca8a04" stroke-width="1.8"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" stroke="#eab308" stroke-width="1.6" stroke-linecap="round"/></svg>',
      jetstream: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3" y="7" width="6" height="10" rx="1.5" fill="#1d4ed8"/><path d="M10 9l9-2M10 12h11M10 15l9 2" stroke="#2563eb" stroke-width="1.8" stroke-linecap="round"/></svg>',
      stairs: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 19h16v-4h-4v-4h-4V7H4v12z" fill="#cbd5e1" stroke="#334155" stroke-width="1.7" stroke-linejoin="round"/></svg>',
      hatch: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2" fill="#e2e8f0" stroke="#475569" stroke-width="1.8"/><path d="M4 12h16M12 4v16" stroke="#64748b" stroke-width="1.2"/><circle cx="15" cy="9" r="1.5" fill="#334155"/></svg>',
      pipe: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 17c0-6 4-10 10-10h6" stroke="#0284c7" stroke-width="4" stroke-linecap="round"/><path d="M4 17c0-6 4-10 10-10h6" stroke="#bae6fd" stroke-width="1.3" stroke-linecap="round"/></svg>',
      pump: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="13" r="6" fill="#fee2e2" stroke="#dc2626" stroke-width="1.8"/><path d="M11 4v3M16 13h5" stroke="#dc2626" stroke-width="2" stroke-linecap="round"/><circle cx="11" cy="13" r="2" fill="#dc2626"/></svg>',
      filter: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="6" y="7" width="12" height="13" rx="5" fill="#ffedd5" stroke="#ea580c" stroke-width="1.8"/><rect x="9" y="3" width="6" height="4" rx="1" fill="#ea580c"/></svg>',
      heatpump: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="14" rx="2" fill="#dcfce7" stroke="#16a34a" stroke-width="1.8"/><circle cx="10" cy="12" r="4" stroke="#15803d" stroke-width="1.6"/><path d="M10 8v8M6 12h8M17 8v8" stroke="#15803d" stroke-width="1.4" stroke-linecap="round"/></svg>',
      chlorinator: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="5" y="4" width="14" height="16" rx="2" fill="#ede9fe" stroke="#7c3aed" stroke-width="1.8"/><path d="M9 9h6M9 12h6M9 15h4" stroke="#6d28d9" stroke-width="1.6" stroke-linecap="round"/></svg>',
      block: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="3" y="7" width="18" height="10" rx="1.5" fill="#f1f5f9" stroke="#162e51" stroke-width="1.8"/><path d="M6 10h12M6 14h12" stroke="#0284c7" stroke-width="1.5" stroke-linecap="round"/><circle cx="9" cy="12" r="1.4" fill="#b45309"/><circle cx="15" cy="12" r="1.4" fill="#b45309"/></svg>',
      biron: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M8 4v12q0 4 4 4h7" stroke="#8c3b00" stroke-width="2.6" stroke-linecap="round"/><text x="14" y="11" font-size="7" font-weight="700" fill="#8c3b00">Ø12</text></svg>',
      measure: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M3 15l12-12 6 6-12 12H3v-6z" fill="#e0f2fe" stroke="#162e51" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 9l2 2M12 6l2 2" stroke="#162e51" stroke-width="1.5" stroke-linecap="round"/></svg>'
    };
    return icons[kind] || '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" fill="#f1f5f9" stroke="#162e51" stroke-width="1.8"/><path d="M12 10v6M12 7.5v.5" stroke="#162e51" stroke-width="2" stroke-linecap="round"/></svg>';
  }

  function getActionBadgeSvg(actionType) {
    if (actionType === 'delete') {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>';
    }
    if (actionType === 'place') {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
    }
    if (actionType === 'move') {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/></svg>';
    }
    if (actionType === 'warning') {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    }
    return '';
  }

  function buildTooltipPayload(category, name, bullets, iconKind, extraHtml, actionType, statusPill) {
    var mode = actionType || 'info';
    var badgeSvg = statusPill ? '' : getActionBadgeSvg(mode);
    var statusMarkup = statusPill
      ? '<span class="aipool-tooltip-status ' + (statusPill.isOn ? 'is-on' : 'is-off') + '">' + escapeHtml(statusPill.label) + '</span>'
      : '';
    var iconMarkup = (typeof iconKind === 'string' && iconKind.indexOf('<svg') === 0) ? iconKind : getTooltipIconSvg(iconKind);
    var html = '<div class="aipool-tooltip-head">' +
      '<div class="aipool-tooltip-icon">' + iconMarkup + '</div>' +
      '<div class="aipool-tooltip-title">' + escapeHtml(category) + '</div>' +
      statusMarkup +
      (badgeSvg ? '<div class="aipool-tooltip-action">' + badgeSvg + '</div>' : '') +
      '</div>';
    if (name) {
      html += '<div class="aipool-tooltip-name">' + escapeHtml(name) + '</div>';
    }
    if (bullets && bullets.length) {
      html += '<ul class="aipool-tooltip-list">';
      for (var i = 0; i < bullets.length; i++) {
        if (!bullets[i]) continue;
        html += '<li>' + escapeHtml(bullets[i]).replace(/&lt;strong&gt;(.*?)&lt;\/strong&gt;/g, '<strong>$1</strong>') + '</li>';
      }
      html += '</ul>';
    }
    if (extraHtml) html += extraHtml;
    return { html: html, actionType: mode };
  }

  function findSegmentForCell(x, y) {
    var segs = analyzeWallSegments();
    var best = null;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (x >= s.x1 && x <= s.x2 && y >= s.y1 && y <= s.y2) {
        if (!best || s.cellCount > best.cellCount) best = s;
      }
    }
    return best;
  }

  function buildRebarTooltipDiagram(seg) {
    var straightMm = seg ? seg.straightMm : 250;
    var legMm = straightMm <= 5400 ? Math.max(600, 6000 - straightMm) : 600;
    var cutLabel = '';
    var barSvg = '';
    if (!seg || straightMm <= 5400) {
      cutLabel = 'Kapas 6 000 mm · 1 st 90°-bock vid ' + straightMm + ' mm → ' + legMm + ' mm hörnben';
      barSvg =
        '<path d="M16 26 H185 Q192 26 192 33 V54" fill="none" stroke="#0284c7" stroke-width="3" stroke-linecap="round"/>' +
        '<text x="100" y="18" text-anchor="middle" font-size="9.5" font-weight="700" fill="#162e51">' + straightMm + ' mm</text>' +
        '<text x="200" y="45" font-size="9.5" font-weight="700" fill="#0284c7">90° → ' + legMm + ' mm</text>';
    } else if (straightMm <= 6000) {
      cutLabel = '6 000 mm rak stång (0 kap, 0 bock) + 600 mm överlapp';
      barSvg =
        '<line x1="16" y1="30" x2="260" y2="30" stroke="#0284c7" stroke-width="3" stroke-linecap="round"/>' +
        '<text x="138" y="21" text-anchor="middle" font-size="9.5" font-weight="700" fill="#162e51">6 000 mm (rak, 0 bockningar)</text>';
    } else {
      var remAfterFirst = straightMm - 5400;
      var extraFull = Math.floor(Math.max(0, remAfterFirst - 600) / 5400);
      var tailMm = Math.max(0, straightMm - (1 + extraFull) * 5400);
      var neededLastMm = tailMm > 0 ? Math.min(6000, tailMm + 600) : 6000;
      cutLabel = '6 000 mm + kap ' + neededLastMm + ' mm (600 mm skarvöverlapp)';
      barSvg =
        '<line x1="16" y1="26" x2="142" y2="26" stroke="#0284c7" stroke-width="3" stroke-linecap="round"/>' +
        '<line x1="114" y1="34" x2="220" y2="34" stroke="#d97706" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M220 34 Q227 34 227 41 V54" fill="none" stroke="#d97706" stroke-width="3" stroke-linecap="round"/>' +
        '<text x="79" y="18" text-anchor="middle" font-size="9" font-weight="700" fill="#162e51">6 000 mm</text>' +
        '<text x="168" y="48" text-anchor="middle" font-size="9" font-weight="700" fill="#b45309">600 mm skarv · ' + neededLastMm + ' mm</text>';
    }

    return '<div class="aipool-tooltip-svg">' +
      '<svg width="286" height="74" viewBox="0 0 286 74" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="0" y="0" width="286" height="74" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
      barSvg +
      '<text x="14" y="67" font-size="8.5" fill="#475569">' + escapeHtml(cutLabel) + '</text>' +
      '</svg>' +
      '</div>';
  }

  function buildComponentDiagramSvg(typeKey, cellObj) {
    var wallMm = Math.round(heightM * 1000);
    var topLabels = {
      skimmer: { drop: '200 mm', boxW: 62, boxH: 22, color: '#0284c7', dim: 'Urtag 415 × 200 mm' },
      inlet: { drop: '375 mm', boxW: 20, boxH: 20, color: '#1e3a8a', dim: 'Hål Ø60–75 mm' },
      light: { drop: '750 mm', boxW: 26, boxH: 26, color: '#eab308', dim: 'Urtag Ø175–220 mm' },
      jetstream: { drop: '375 mm', boxW: 34, boxH: 24, color: '#2563eb', dim: 'Nisch Ø240 mm' },
      stairs: { drop: ((cellObj && cellObj.stairCourses) || 1) * 250 + ' mm', boxW: 54, boxH: 28, color: '#0f766e', dim: 'Steghöjd 250 mm/skift' }
    };
    var cfg = topLabels[typeKey];
    if (cfg) {
      return '<div class="aipool-tooltip-svg">' +
        '<svg width="286" height="68" viewBox="0 0 286 68" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="0" y="0" width="286" height="68" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
        '<rect x="24" y="10" width="16" height="48" fill="#cbd5e1" stroke="#475569" stroke-width="1.2"/>' +
        '<line x1="12" y1="10" x2="170" y2="10" stroke="#0284c7" stroke-width="1" stroke-dasharray="3 2"/>' +
        '<rect x="52" y="20" width="' + cfg.boxW + '" height="' + cfg.boxH + '" rx="3" fill="' + cfg.color + '" opacity="0.22" stroke="' + cfg.color + '" stroke-width="1.6"/>' +
        '<text x="148" y="26" font-size="9" font-weight="700" fill="#162e51">Placering: ' + escapeHtml(cfg.drop) + '</text>' +
        '<text x="148" y="40" font-size="8.5" fill="#475569">' + escapeHtml(cfg.dim) + '</text>' +
        '<text x="148" y="54" font-size="8" fill="#64748b">Vägghöjd: ' + wallMm + ' mm</text>' +
        '</svg></div>';
    }
    if (typeKey === 'hatch') {
      return '<div class="aipool-tooltip-svg">' +
        '<svg width="286" height="66" viewBox="0 0 286 66" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="0" y="0" width="286" height="66" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
        '<rect x="22" y="13" width="40" height="40" rx="2" fill="#fef2f2" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="4 2"/>' +
        '<text x="76" y="28" font-size="9" font-weight="700" fill="#162e51">1 000 × 1 000 mm (4×4 celler)</text>' +
        '<text x="76" y="43" font-size="8.5" fill="#475569">Markplan · 50 mm kopplingspunkt</text>' +
        '</svg></div>';
    }
    if (typeKey === 'pipe') {
      return '<div class="aipool-tooltip-svg">' +
        '<svg width="286" height="62" viewBox="0 0 286 62" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="0" y="0" width="286" height="62" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
        '<path d="M20 44 C20 22, 42 20, 68 20 H108" fill="none" stroke="#111827" stroke-width="6" stroke-linecap="round"/>' +
        '<text x="122" y="27" font-size="9" font-weight="700" fill="#162e51">Ø50 mm PEM-slang</text>' +
        '<text x="122" y="42" font-size="8.5" fill="#475569">T-koppling / anslutning i schakt</text>' +
        '</svg></div>';
    }
    var eqMeta = EQUIP_META[typeKey];
    if (eqMeta) {
      var diaMm = Math.round(eqMeta.w * 1000);
      var hMm = Math.round(eqMeta.h * 1000);
      return '<div class="aipool-tooltip-svg">' +
        '<svg width="286" height="66" viewBox="0 0 286 66" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="0" y="0" width="286" height="66" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
        '<circle cx="44" cy="33" r="18" fill="#ffffff" stroke="#162e51" stroke-width="2"/>' +
        '<text x="44" y="36" text-anchor="middle" font-size="8" font-weight="700" fill="#162e51">Ø' + diaMm + '</text>' +
        '<text x="76" y="28" font-size="9" font-weight="700" fill="#162e51">Mått: Ø' + diaMm + ' × ' + hMm + ' mm</text>' +
        '<text x="76" y="43" font-size="8.5" fill="#475569">Anslutning: 50 mm PVC-slang</text>' +
        '</svg></div>';
    }
    return '';
  }

  function buildThermoBlockDiagramSvg() {
    return '<div class="aipool-tooltip-svg">' +
      '<svg width="286" height="72" viewBox="0 0 286 72" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="0" y="0" width="286" height="72" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
      '<rect x="18" y="20" width="160" height="30" rx="2" fill="#e2e8f0" stroke="#162e51" stroke-width="1.6"/>' +
      '<line x1="58" y1="20" x2="58" y2="50" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="3 2"/>' +
      '<line x1="98" y1="20" x2="98" y2="50" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="3 2"/>' +
      '<line x1="138" y1="20" x2="138" y2="50" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="3 2"/>' +
      '<text x="98" y="13" text-anchor="middle" font-size="8.5" font-weight="700" fill="#162e51">1 000 × 250 × 250 mm (4 celler)</text>' +
      '<text x="38" y="63" text-anchor="middle" font-size="7.5" fill="#dc2626">25%</text>' +
      '<text x="98" y="63" text-anchor="middle" font-size="7.5" fill="#dc2626">50%</text>' +
      '<text x="138" y="63" text-anchor="middle" font-size="7.5" fill="#dc2626">75%</text>' +
      '<text x="188" y="32" font-size="8.5" font-weight="700" fill="#162e51">Luxe (EPS)</text>' +
      '<text x="188" y="46" font-size="8.5" font-weight="700" fill="#0f62fe">Dura (förstärkt)</text>' +
      '</svg></div>';
  }

  function formatThermoBlockTooltip() {
    return buildTooltipPayload('ThermoBlock', 'Thermopool Luxe (EPS) & Dura', [
      'Mått: 100 × 25 × 25 cm (plats för två Ø10 mm armeringsjärn/skift)',
      'Kapning: Kan kapas till 75 % (3 delar), 50 % (2 delar) och 25 % (1 del)',
      'Utförande: Vanlig cellplast/EPS (Luxe) samt Dura (förstärkt insida)'
    ], 'block', buildThermoBlockDiagramSvg(), 'info');
  }

  function buildBIronDiagramSvg(isDoubleB) {
    return '<div class="aipool-tooltip-svg">' +
      '<svg width="286" height="72" viewBox="0 0 286 72" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="0" y="0" width="286" height="72" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
      '<path d="M46 14 V48 Q46 56 54 56 H112" fill="none" stroke="#8c3b00" stroke-width="3.2" stroke-linecap="round"/>' +
      '<text x="56" y="34" font-size="9" font-weight="700" fill="#8c3b00">800 mm</text>' +
      '<text x="82" y="67" text-anchor="middle" font-size="8.5" font-weight="700" fill="#8c3b00">600 mm fot (R64)</text>' +
      '<text x="148" y="28" font-size="9" font-weight="700" fill="#162e51">Ø12 mm · ' + (isDoubleB ? '2 st/blockfack' : '1 st/blockfack') + '</text>' +
      '<text x="148" y="44" font-size="8.5" fill="#475569">Slutar 50 mm ovanför skift 3</text>' +
      '</svg></div>';
  }

  function formatBIronTooltip() {
    var isDoubleB = heightM > 1.501;
    return buildTooltipPayload('B-järn', 'Vertikalt L-järn Ø12 mm', [
      'Antal: ' + (isDoubleB ? '2 st per cell (vägg > 1 500 mm)' : '1 st per cell') + ' · c/c 250 mm',
      'Mått: 800 mm höjd + 600 mm fot (bockradie R64 mm)',
      'Placering: 125 mm från ytterkant, slutar 50 mm ovanför skift 3 (750 mm)'
    ], 'biron', buildBIronDiagramSvg(isDoubleB), 'info');
  }

  function formatBlockRebarTooltip(pt, actionType, actionNote) {
    var mode = actionType || 'info';
    if (mode !== 'info') {
      var actText = actionNote || (mode === 'delete' ? 'Klicka för att radera block (Ctrl = enstaka cell)' : mode === 'move' ? 'Dra för att flytta block' : 'Klicka för att placera poolblock');
      return buildTooltipPayload('Poolblock', '1 000 × 250 mm', [actText], 'block', '', mode);
    }
    if (!showRebarOverlay) {
      if (showBIrons && cameraMode !== 'side') return formatBIronTooltip();
      return formatThermoBlockTooltip();
    }
    var seg = pt ? findSegmentForCell(pt.x, pt.y) : null;
    var courses = Math.round(heightM / CELL_M);
    var bullets = [
      'Montering: 2 spår per skift × ' + courses + ' skift',
      seg ? ('Vägg ' + seg.id + ' (' + seg.straightMm + ' mm): ' + seg.cutPlan) : 'Enstaka cell (250 mm): ansluts till väggarmering'
    ];
    return buildTooltipPayload('Poolblock', 'Skiftarmering Ø10 mm', bullets, 'block', buildRebarTooltipDiagram(seg), 'info');
  }

  function formatComponentTooltip(typeKey, cellObj, actionType, actionNote) {
    var mode = actionType || 'info';
    if (typeKey === 'block') {
      return formatBlockRebarTooltip(cellObj ? { x: cellObj.x, y: cellObj.y } : hoverPt, mode, actionNote);
    }
    if (!window.AIPoolRules) return buildTooltipPayload(String(typeKey || ''), null, actionNote ? [actionNote] : [], typeKey, '', mode);
    var activeModelId = (cellObj && cellObj.model) ? cellObj.model : selectedModels[typeKey];
    var info = window.AIPoolRules.getComponentDetails(typeKey, activeModelId);
    if (!info) return buildTooltipPayload(String(typeKey || ''), null, actionNote ? [actionNote] : [], typeKey, '', mode);
    if (mode !== 'info') {
      var actMsg = actionNote || (mode === 'delete' ? 'Klicka för att radera komponent' : mode === 'move' ? 'Dra för att flytta komponent' : 'Klicka för att placera');
      return buildTooltipPayload(info.categoryLabel, info.model.name, [actMsg], typeKey, '', mode);
    }
    var bullets = [
      'Montering: ' + info.model.heightFromTopMm + (info.model.note ? ' · ' + info.model.note : '')
    ];
    if (typeKey === 'stairs' && cellObj) {
      bullets.push('Höjd: ' + (cellObj.stairCourses || 1) + ' skift (' + ((cellObj.stairCourses || 1) * 250) + ' mm)');
    }
    bullets.push('Urtag insida: ' + info.model.cutoutInside);
    bullets.push('Urtag utsida: ' + info.model.cutoutOutside);
    return buildTooltipPayload(info.categoryLabel, info.model.name, bullets, typeKey, buildComponentDiagramSvg(typeKey, cellObj), 'info');
  }

  function formatEquipTooltip(equipType, actionType) {
    var meta = EQUIP_META[equipType];
    if (!meta) return null;
    var mode = actionType || 'info';
    if (mode !== 'info') {
      var actMsg = mode === 'delete' ? 'Klicka för att radera från poolteknik' : mode === 'move' ? 'Dra för att flytta' : 'Klicka för att placera på marken';
      return buildTooltipPayload('Poolteknik', meta.label, [actMsg], equipType, '', mode);
    }
    return buildTooltipPayload('Poolteknik', meta.label, [
      'Montering: Markplan i anslutning till pool',
      'Anslutning: 50 mm PEM-/PVC-slang'
    ], equipType, buildComponentDiagramSvg(equipType), 'info');
  }

  function formatHatchTooltip(label, actionType) {
    var mode = actionType || 'info';
    if (mode !== 'info') {
      var actMsg = mode === 'delete' ? 'Klicka för att radera inspektionslucka' : mode === 'move' ? 'Dra för att flytta' : 'Klicka för att placera (4×4 celler)';
      return buildTooltipPayload('Poolteknik', label || 'Inspektionslucka', [actMsg], 'hatch', '', mode);
    }
    return buildTooltipPayload('Poolteknik', label || 'Inspektionslucka', [
      'Montering: Markplan (4×4 celler = 1 000 × 1 000 mm)',
      'Funktion: Kopplingspunkt för 50 mm-slang'
    ], 'hatch', buildComponentDiagramSvg('hatch'), 'info');
  }

  function describePipeConnection(pipeId) {
    if (!pipeId) return null;
    var p = null;
    for (var i = 0; i < pipes.length; i++) {
      if (pipes[i].id === pipeId) { p = pipes[i]; break; }
    }
    if (!p) return null;
    if (p.isBackwash || p.targetType === 'backwash') {
      return 'Backspolningsslang ansluten från <strong>' + getPipeComponentLabel(p.sourceType).toLowerCase() + '</strong> (WASTE).';
    }
    var joiner = null;
    for (var j = 0; j < pipes.length; j++) {
      if (pipes[j].teeAt && pipes[j].teeAt.pipeId === p.id) { joiner = pipes[j]; break; }
    }
    var hasTee = Boolean(p.teeAt || joiner || p.sourceType === 'tee' || p.targetType === 'tee');
    if (hasTee) {
      var inletCount = 0;
      var teeHostId = p.teeAt ? p.teeAt.pipeId : (joiner ? p.id : null);
      if (!teeHostId) {
        for (var k = 0; k < pipes.length; k++) {
          if (pipes[k].teeAt) { teeHostId = pipes[k].teeAt.pipeId; break; }
        }
      }
      if (teeHostId) {
        for (var m = 0; m < pipes.length; m++) {
          if (pipes[m].id === teeHostId || (pipes[m].teeAt && pipes[m].teeAt.pipeId === teeHostId)) {
            if (pipes[m].sourceType === 'inlet' || pipes[m].targetType === 'inlet') inletCount++;
          }
        }
      }
      var upstreamType = null;
      if (p.sourceType === 'tee' && p.targetType) upstreamType = p.targetType;
      else if (p.targetType === 'tee' && p.sourceType) upstreamType = p.sourceType;
      else {
        for (var u = 0; u < pipes.length; u++) {
          if (pipes[u].sourceType === 'tee' && pipes[u].targetType && pipes[u].targetType !== 'inlet') {
            upstreamType = pipes[u].targetType; break;
          }
          if (pipes[u].targetType === 'tee' && pipes[u].sourceType && pipes[u].sourceType !== 'inlet') {
            upstreamType = pipes[u].sourceType; break;
          }
        }
      }
      if (upstreamType && inletCount > 0) {
        return 'Slang ansluten från <strong>' + getPipeComponentLabel(upstreamType).toLowerCase() + '</strong> till <strong>' + inletCount + ' st inlopp</strong>, via en t-koppling.';
      }
      if (inletCount >= 2) {
        return 'Slang ansluten mellan <strong>' + inletCount + ' st inlopp</strong>, via en t-koppling.';
      }
      if (p.sourceType && p.targetType) {
        return 'Slang ansluten mellan <strong>' + getPipeComponentLabel(p.sourceType).toLowerCase() + '</strong> och <strong>' + getPipeComponentLabel(p.targetType).toLowerCase() + '</strong>, via en t-koppling.';
      }
    }
    if (p.sourceType && p.targetType) {
      return 'Slang ansluten från <strong>' + getPipeComponentLabel(p.sourceType).toLowerCase() + '</strong> till <strong>' + getPipeComponentLabel(p.targetType).toLowerCase() + '</strong>.';
    }
    if (p.sourceType) {
      return 'Slang ansluten från <strong>' + getPipeComponentLabel(p.sourceType).toLowerCase() + '</strong>.';
    }
    return null;
  }

  function formatPipeTooltip(label, actionType, pipeId) {
    var mode = actionType || 'info';
    var connDesc = describePipeConnection(pipeId);
    if (mode !== 'info') {
      var actMsg = mode === 'delete' ? 'Klicka för att radera slangdragning' : mode === 'move' ? 'Dra hörn/knutpunkt för att flytta' : 'Klicka för att dra slang';
      var lines = connDesc ? [connDesc, actMsg] : [actMsg];
      return buildTooltipPayload('Slangdragning', label || '50 mm PEM-slang', lines, 'pipe', '', mode);
    }
    var infoLines = connDesc ? [connDesc, 'Dimension: 50 mm flexibel poolslang'] : [
      'Montering: Schakt/mark mellan komponent och poolteknik',
      'Dimension: 50 mm flexibel poolslang'
    ];
    return buildTooltipPayload('Slangdragning', label || '50 mm PEM-slang', infoLines, 'pipe', buildComponentDiagramSvg('pipe'), 'info');
  }

  function formatTeeTooltip(actionType) {
    var mode = actionType || 'info';
    if (mode === 'delete') {
      return buildTooltipPayload('T-koppling', '50 mm (2-in-1-ut)', [
        'Klicka för att koppla loss slangarna från varandra (slangarna förblir intakta)'
      ], 'pipe', '', 'delete');
    }
    if (mode !== 'info') {
      return buildTooltipPayload('T-koppling', '50 mm (2-in-1-ut)', ['Samlar 2 inloppsslangar till 1 utgående slang'], 'pipe', '', mode);
    }
    var teeSvg = '<div class="aipool-tooltip-svg">' +
      '<svg width="286" height="68" viewBox="0 0 286 68" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="0" y="0" width="286" height="68" rx="4" fill="#f8fafc" stroke="#e2e8f0"/>' +
      '<path d="M22 20 H66 M22 48 H66 M66 20 V48 M66 34 H104" fill="none" stroke="#111827" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="66" cy="34" r="6" fill="#0f62fe"/>' +
      '<text x="118" y="28" font-size="9" font-weight="700" fill="#162e51">T-koppling Ø50 mm (2-in-1-ut)</text>' +
      '<text x="118" y="43" font-size="8.5" fill="#475569">2 inlopp in → 1 utgående slang till värmepump/poolteknik</text>' +
      '</svg></div>';
    return buildTooltipPayload('T-koppling', '50 mm (2-in-1-ut)', [
      'Funktion: Kopplar samman två 50 mm inloppsslangar till en gemensam utgående slang',
      'Tips: Välj PEM-slang och klicka på T-kopplingen för att dra tredje slangen'
    ], 'pipe', teeSvg, 'info');
  }

  function getTooltipText(pt) {
    if (tool === 'pan' || tool === 'select') return null;
    var c = cells[keyOf(pt.x, pt.y)];
    var effFixture = (c && c.fixture && showComponents) ? c.fixture : null;
    if (tool === 'info' || tool === null) {
      if (!c) return null;
      return effFixture ? formatComponentTooltip(effFixture, c, 'info') : formatBlockRebarTooltip(pt, 'info');
    }
    var fixNames = { skimmer: 'bräddavlopp', inlet: 'inlopp', light: 'lampa', jetstream: 'jetstream', stairs: 'trappblock' };
    if (tool === 'move') {
      if (dragState) {
        if (dragState.kind === 'fixture') {
          return c ? buildTooltipPayload('Flytta', fixNames[dragState.fixture], ['Släpp för att placera på blocket'], dragState.fixture, '', 'move') :
            buildTooltipPayload('Flytta', fixNames[dragState.fixture], ['Kräver befintligt poolblock'], dragState.fixture, '', 'warning');
        }
        return buildTooltipPayload('Flytta', 'Poolblock', ['Släpp för att placera blocket här'], 'block', '', 'move');
      }
      if (!c) return null;
      if (effFixture) return formatComponentTooltip(effFixture, c, 'move', 'Dra för att flytta ' + fixNames[effFixture]);
      return formatBlockRebarTooltip(pt, 'move', 'Dra för att flytta block');
    }
    if (tool === 'erase') {
      if (!c) return null;
      if (effFixture) return formatComponentTooltip(effFixture, c, 'delete', 'Klicka för att radera ' + fixNames[effFixture]);
      return formatBlockRebarTooltip(pt, 'delete', 'Klicka för att radera block (Ctrl = enstaka cell)');
    }
    if (tool === 'measure') {
      return buildTooltipPayload('Måttband', null, [measureDraft ? 'Klicka för att sätta slutpunkt' : 'Klicka för att mäta avstånd'], 'measure', '', 'place');
    }
    if (tool === 'pipe') {
      return buildTooltipPayload('Slangdragning', '50 mm PEM-slang', [pipeDraft ? 'Klicka ut nästa slangsväng (dubbelklick / Enter avslutar)' : 'Klicka på Inlopp, Bräddavlopp, T-koppling eller Poolteknik'], 'pipe', '', 'info');
    }
    if (tool === 'hatch') return buildTooltipPayload('Komponent', 'Inspektionslucka', ['Klicka för att placera inspektionslucka (4×4 celler)'], 'hatch', '', 'place');
    if (EQUIP_META[tool]) return buildTooltipPayload('Poolteknik', EQUIP_META[tool].label, ['Klicka för att placera på marken'], tool, '', 'place');
    if (tool === 'block') {
      return buildTooltipPayload('Poolblock', orientation === 'h' ? '4×1 celler (1 000 × 250 mm)' : '1×4 celler (250 × 1 000 mm)', ['Klicka för att placera poolblock'], 'block', '', 'place');
    }
    if (tool === 'stairs') {
      if (c && c.fixture === 'stairs' && showComponents) {
        var curH = (c.stairCourses || 1) * 250;
        return formatComponentTooltip('stairs', c, 'place', 'Klicka för +250 mm (nu ' + curH + ' mm)');
      }
      return buildTooltipPayload('Trappblock', '250 mm steg', ['Klicka för att placera trappblock'], 'stairs', '', 'place');
    }
    var targetNames = {
      skimmer: 'bräddavlopp',
      inlet: 'inlopp',
      light: 'lampa',
      jetstream: 'jetstream',
      stairs: 'trappblock',
      measure: 'mätning',
      pipe: 'slangdragning',
      pan: 'panorering',
      info: 'inspektion'
    };
    var targetLabel = targetNames[tool] || tool;
    if (!c) return buildTooltipPayload(targetLabel, null, ['Kräver befintligt block för ' + targetLabel], tool, '', 'warning');
    if (c.fixture === tool && showComponents) return formatComponentTooltip(tool, c, 'delete', 'Klicka för att ta bort ' + targetLabel);
    if (tool === 'skimmer') {
      var sFpTip = getSkimmerFootprint(pt.x, pt.y);
      var minTip = isSkimmerFootprintTooClose(sFpTip);
      var dimTip = (sFpTip.length === 2 && sFpTip[0].y === sFpTip[1].y) ? '2×1' : '1×2';
      if (minTip) {
        return buildTooltipPayload('Varning', 'Bräddavlopp (' + dimTip + ')', [
          'För nära hörn! Kräver minst ' + minTip + ' cm från hörn'
        ], 'skimmer', '', 'warning');
      }
      return buildTooltipPayload('Bräddavlopp', dimTip + ' celler', ['Klicka för att placera bräddavlopp på block'], 'skimmer', '', 'place');
    }
    return buildTooltipPayload(targetLabel, null, ['Klicka för att placera ' + targetLabel + ' på block'], tool, '', 'place');
  }

  var canvasPointerDown = false;
  var tooltipEraseTimer = null;
  function dismissTooltipErase() {
    playEraseSound();
    var tip = document.getElementById('d2-tooltip');
    if (!tip) return;
    if (tooltipEraseTimer) {
      clearTimeout(tooltipEraseTimer);
      tooltipEraseTimer = null;
    }
    if (!tip.classList.contains('is-visible')) {
      tip.classList.remove('is-erasing');
      return;
    }
    tip.classList.remove('is-visible');
    tip.classList.add('is-erasing');
    tooltipEraseTimer = setTimeout(function () {
      tip.classList.remove('is-erasing');
      tooltipEraseTimer = null;
    }, 190);
  }

  function showTooltipText(evt, content) {
    var tip = document.getElementById('d2-tooltip');
    if (!tip) return;
    if (tooltipEraseTimer) {
      clearTimeout(tooltipEraseTimer);
      tooltipEraseTimer = null;
    }
    tip.classList.remove('is-erasing');
    if (!content || canvasPointerDown) { tip.classList.remove('is-visible'); return; }
    tip.classList.remove('aipool-tooltip--info', 'aipool-tooltip--place', 'aipool-tooltip--move', 'aipool-tooltip--delete', 'aipool-tooltip--warning');
    var mode = 'info';
    if (typeof content === 'object' && content.html) {
      tip.innerHTML = content.html;
      if (content.actionType) mode = content.actionType;
    } else {
      var lines = String(content).split('\n').filter(function (l) { return l.trim() !== ''; });
      var title = lines[0] || '';
      var rest = lines.slice(1);
      tip.innerHTML = buildTooltipPayload(title, null, rest, tool || 'info', '', 'info').html;
    }
    tip.classList.add('aipool-tooltip--' + mode);
    var left = Math.min(window.innerWidth - 380, evt.clientX + 24);
    var top = Math.min(window.innerHeight - 160, evt.clientY + 22);
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
    tip.classList.add('is-visible');
  }

  function updateTooltip(evt, pt) {
    if (!pt) { showTooltipText(evt, null); return; }
    showTooltipText(evt, getTooltipText(pt));
  }

  function showInspector(cell) {
    var panel = document.getElementById('d2-inspector');
    if (!cell || !window.AIPoolRules) { if (panel) panel.classList.remove('is-open'); return; }
    var typeKey = cell.fixture || 'block';
    var info = window.AIPoolRules.getComponentDetails(typeKey, cell.model || selectedModels[typeKey]);
    if (!info) return;
    var badge = document.getElementById('d2-insp-badge');
    badge.textContent = info.categoryLabel;
    badge.style.backgroundColor = info.colorHex;
    document.getElementById('d2-insp-title').textContent = info.model.name;
    var guideLinkHtml = (typeKey === 'skimmer' || typeKey === 'inlet' || typeKey === 'light' || typeKey === 'jetstream' || typeKey === 'stairs')
      ? ' <a href="../handbooks/pool.html?comp=' + encodeURIComponent(typeKey) + '#armature-guide" target="_blank" rel="noopener" class="inline-flex items-center gap-1 ml-1.5 font-bold text-[#0f62fe] hover:underline">Monteringsanvisning →</a>'
      : '';
    document.getElementById('d2-insp-details').innerHTML =
      '<div class="p-2.5 bg-slate-50 border border-slate-200 rounded"><strong class="block text-slate-500 uppercase text-[10px]">Placeringshöjd</strong><span>' + info.model.heightFromTopMm + '</span></div>' +
      '<div class="p-2.5 bg-slate-50 border border-slate-200 rounded"><strong class="block text-slate-500 uppercase text-[10px]">Urtag insida pool</strong><span>' + info.model.cutoutInside + '</span></div>' +
      '<div class="p-2.5 bg-slate-50 border border-slate-200 rounded"><strong class="block text-slate-500 uppercase text-[10px]">Urtag utsida pool</strong><span>' + info.model.cutoutOutside + '</span></div>' +
      '<div class="p-2.5 bg-slate-50 border border-slate-200 rounded"><strong class="block text-slate-500 uppercase text-[10px]">Monteringsregel</strong><span>' + info.model.note + guideLinkHtml + '</span></div>';
    panel.classList.add('is-open');
  }

  function makeSvgCursor(svgBody, hotspotX, hotspotY, fallback) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' + svgBody + '</svg>';
    return 'url("data:image/svg+xml;utf8,' + encodeURIComponent(svg) + '") ' + hotspotX + ' ' + hotspotY + ', ' + fallback;
  }

  function setPipeFinishBtnVisible(vis) {
    var fpBtn = document.getElementById('d2-finish-pipe');
    if (fpBtn) fpBtn.classList.toggle('hidden', !vis);
  }

  function clearPipeDraft() {
    pipeDraft = null;
    setPipeFinishBtnVisible(false);
  }

  function setActiveTool(nextTool) {
    if (tool === 'pipe' && nextTool !== 'pipe' && pipeDraft) clearPipeDraft();
    selectBox = null;
    if (three.updateSelectOverlay) three.updateSelectOverlay();
    tool = nextTool || 'info';
    modelPickerDismissed = false;
    if (!window.AIPOOL_DISABLE_AUTOLOAD && !isThrowTool(tool)) {
      try { localStorage.setItem('aipool_last_tool', tool); } catch (eTool) { }
      saveToCookie(false);
    }
    syncToolButtons();
    if (window.AIPoolWaterToys && window.AIPoolWaterToys.onToolChange) {
      window.AIPoolWaterToys.onToolChange(tool);
    }
    if (tool !== 'info') {
      var insp = document.getElementById('d2-inspector');
      if (insp) insp.classList.remove('is-open');
    }
    rebuildPreviewGroup();
  }

  function getCursorForTool(t) {
    if (t === 'pan') return 'grab';
    if (t === 'info' || t === null) {
      return makeSvgCursor(
        '<circle cx="12" cy="12" r="9.5" fill="#ffffff" stroke="#162e51" stroke-width="1.8"/>' +
        '<path d="M9.7 9.4a2.4 2.4 0 0 1 4.6.8c0 1.6-2.3 2.1-2.3 3.4" fill="none" stroke="#162e51" stroke-width="2" stroke-linecap="round"/>' +
        '<circle cx="12" cy="16.8" r="1.1" fill="#162e51"/>',
        12, 12, 'help'
      );
    }
    if (t === 'erase') {
      return makeSvgCursor(
        '<circle cx="12" cy="12" r="9.5" fill="#fef2f2" stroke="#dc2626" stroke-width="1.8"/>' +
        '<path d="M7.5 12h9" stroke="#dc2626" stroke-width="2.4" stroke-linecap="round"/>',
        12, 12, 'not-allowed'
      );
    }
    if (t === 'measure' || t === 'select') {
      return makeSvgCursor(
        '<path d="M12 2v20M2 12h20" stroke="#0b0c0c" stroke-width="1.4" stroke-linecap="round"/>' +
        '<circle cx="12" cy="12" r="2.2" fill="none" stroke="#0f62fe" stroke-width="1.2"/>',
        12, 12, 'crosshair'
      );
    }
    if (t === 'move') {
      return makeSvgCursor(
        '<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" fill="none" stroke="#0f62fe" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
        12, 12, 'move'
      );
    }
    if (t === 'warning') {
      return makeSvgCursor(
        '<circle cx="12" cy="12" r="9.5" fill="#fffbeb" stroke="#d97706" stroke-width="1.8"/>' +
        '<path d="M12 7.5v5.5" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>' +
        '<circle cx="12" cy="16.3" r="1.15" fill="#d97706"/>',
        12, 12, 'not-allowed'
      );
    }
    if (t === 'pipe') return 'default';
    if (isThrowTool(t)) return 'crosshair';
    return makeSvgCursor(
      '<circle cx="12" cy="12" r="9.5" fill="#f0fdf4" stroke="#15803d" stroke-width="1.8"/>' +
      '<path d="M12 7.5v9M7.5 12h9" stroke="#15803d" stroke-width="2.4" stroke-linecap="round"/>',
      12, 12, 'crosshair'
    );
  }

  function syncCanvasCursorForPayload(payload) {
    if (!three.renderer) return;
    if (payload && typeof payload === 'object' && payload.actionType) {
      if (payload.actionType === 'warning') {
        three.renderer.domElement.style.cursor = getCursorForTool('warning');
        return;
      }
      if (payload.actionType === 'delete' && (tool === 'skimmer' || tool === 'inlet' || tool === 'light' || tool === 'jetstream')) {
        three.renderer.domElement.style.cursor = getCursorForTool('erase');
        return;
      }
      if (payload.actionType === 'place') {
        three.renderer.domElement.style.cursor = getCursorForTool('block');
        return;
      }
    }
    three.renderer.domElement.style.cursor = getCursorForTool(tool);
  }

  function syncOrbitMouseButtons() {
    if (!three.initialized || !three.controls || !window.THREE) return;
    three.controls.enableRotate = true;
    three.controls.enablePan = true;
    three.controls.mouseButtons.LEFT = (tool === 'pan') ? THREE.MOUSE.PAN : null;
    if (three.renderer) {
      three.renderer.domElement.style.cursor = getCursorForTool(tool);
    }
  }

  function hexToRgba(hex, alpha) {
    var clean = String(hex || '#162e51').replace('#', '');
    if (clean.length !== 6) return 'rgba(22, 46, 81, ' + alpha + ')';
    var r = parseInt(clean.slice(0, 2), 16);
    var g = parseInt(clean.slice(2, 4), 16);
    var b = parseInt(clean.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function applyBtnStyle(btn, isActive, accentHex, noInactiveBorderTint) {
    if (!btn) return;
    btn.classList.toggle('is-tool-active', Boolean(isActive));
    if (isActive) {
      btn.classList.remove('bg-slate-50', 'border-slate-300', 'border-t-2', 'border-t-[#162e51]', 'bg-slate-100', 'text-[#0b0c0c]', 'bg-white');
      btn.classList.add('border-t-4', 'text-[#0b0c0c]');
      if (accentHex) {
        btn.style.backgroundColor = hexToRgba(accentHex, 0.14);
        btn.style.borderColor = accentHex;
        btn.style.borderTopColor = accentHex;
      } else {
        btn.classList.add('bg-[#e5effd]', 'border-[#0f62fe]', 'border-t-[#0f62fe]');
      }
    } else {
      btn.classList.remove('bg-[#e5effd]', 'border-[#0f62fe]', 'border-t-4', 'border-t-[#0f62fe]', 'bg-slate-100', 'text-[#0b0c0c]');
      btn.classList.add('bg-slate-50', 'border-slate-300', 'border-t-2', 'text-[#162e51]');
      btn.style.backgroundColor = '';
      btn.style.borderColor = '';
      btn.style.borderTopColor = noInactiveBorderTint ? '' : (accentHex || '#162e51');
    }
  }

  function mixHexWithWhite(hex, ratio) {
    var clean = String(hex || '#162e51').replace('#', '');
    if (clean.length !== 6) return '#f1f5f9';
    var r = Math.round(parseInt(clean.slice(0, 2), 16) * ratio + 255 * (1 - ratio));
    var g = Math.round(parseInt(clean.slice(2, 4), 16) * ratio + 255 * (1 - ratio));
    var b = Math.round(parseInt(clean.slice(4, 6), 16) * ratio + 255 * (1 - ratio));
    return 'rgb(' + r + ', ' + g + ', ' + b + ')';
  }

  var modelPickerTool = null;
  var modelPickerTimer = null;
  var modelPickerAutoHideTimer = null;
  var modelPickerHovered = false;
  var modelPickerDismissed = false;

  function clearModelPickerAutoHide() {
    if (modelPickerAutoHideTimer) {
      clearTimeout(modelPickerAutoHideTimer);
      modelPickerAutoHideTimer = null;
    }
  }

  function scheduleModelPickerAutoHide() {
    clearModelPickerAutoHide();
    modelPickerAutoHideTimer = setTimeout(function () {
      modelPickerAutoHideTimer = null;
      if (!modelPickerHovered) hideModelPicker(true);
    }, 3000);
  }

  function hasModelPickerForTool(tName) {
    var db = (window.AIPoolRules && window.AIPoolRules.DATABASE) ? window.AIPoolRules.DATABASE : null;
    var cat = (db && (tName === 'skimmer' || tName === 'inlet' || tName === 'light' || tName === 'jetstream' || tName === 'stairs')) ? db[tName] : null;
    if (!cat || !cat.models) return false;
    var mKeys = Object.keys(cat.models).filter(function (k) {
      return !window.AIPoolRules || !window.AIPoolRules.isModelForPoolType ||
        window.AIPoolRules.isModelForPoolType(cat.models[k], activePoolType);
    });
    return mKeys.length > 0;
  }

  function hideModelPicker(markDismissed) {
    clearModelPickerAutoHide();
    if (modelPickerTimer) {
      clearTimeout(modelPickerTimer);
      modelPickerTimer = null;
    }
    if (markDismissed) modelPickerDismissed = true;
    var picker = document.getElementById('d2-model-picker');
    if (picker) picker.classList.remove('is-open');
    modelPickerTool = null;
  }

  function syncModelPicker() {
    var picker = document.getElementById('d2-model-picker');
    if (!picker) return;
    if (!picker.dataset.hoverBound) {
      picker.dataset.hoverBound = 'true';
      picker.addEventListener('pointerenter', function () {
        modelPickerHovered = true;
        clearModelPickerAutoHide();
      });
      picker.addEventListener('pointerleave', function () {
        modelPickerHovered = false;
        if (picker.classList.contains('is-open')) scheduleModelPickerAutoHide();
      });
    }
    if (modelPickerTimer) {
      clearTimeout(modelPickerTimer);
      modelPickerTimer = null;
    }
    var db = (window.AIPoolRules && window.AIPoolRules.DATABASE) ? window.AIPoolRules.DATABASE : null;
    var cat = (db && (tool === 'skimmer' || tool === 'inlet' || tool === 'light' || tool === 'jetstream' || tool === 'stairs')) ? db[tool] : null;
    if (!cat || !cat.models || modelPickerDismissed) {
      hideModelPicker(false);
      return;
    }
    var modelKeys = Object.keys(cat.models).filter(function (k) {
      return !window.AIPoolRules || !window.AIPoolRules.isModelForPoolType ||
        window.AIPoolRules.isModelForPoolType(cat.models[k], activePoolType);
    });
    if (modelKeys.length === 0) {
      hideModelPicker(false);
      return;
    }

    var targetTool = tool;
    var renderAndOpen = function (animateOpen) {
      if (tool !== targetTool || modelPickerDismissed) return;
      var accent = cat.colorHex || '#162e51';
      picker.style.background = mixHexWithWhite(accent, 0.14);
      picker.style.border = '1px solid ' + accent;

      var activeBtn = document.querySelector('[data-tool="' + targetTool + '"]');
      var arrowLeft = activeBtn ? (activeBtn.offsetLeft + activeBtn.offsetWidth / 2) : 24;

      picker.innerHTML = '<span id="d2-model-arrow" style="position:absolute;top:-9px;left:' + arrowLeft + 'px;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-top:8px solid ' + accent + ';transform:translateX(-50%);" aria-hidden="true"></span>';
      for (var i = 0; i < modelKeys.length; i++) {
        (function (mId) {
          var mObj = cat.models[mId];
          var isSel = (selectedModels[targetTool] || modelKeys[0]) === mId;
          var b = document.createElement('button');
          b.type = 'button';
          b.textContent = mObj.name;
          b.className = 'aipool-ripple ' + (isSel ? 'aipool-model-active ' : 'aipool-ripple--dark ') + 'w-full text-left px-2.5 py-1.5 text-[11px] font-bold rounded border transition-colors';
          if (isSel) {
            b.style.backgroundColor = accent;
            b.style.borderColor = accent;
            b.style.color = '#ffffff';
            b.style.setProperty('--aipool-pulse-color', hexToRgba(accent, 0.5));
          } else {
            b.style.backgroundColor = '#ffffff';
            b.style.borderColor = hexToRgba(accent, 0.45);
            b.style.color = '#0b0c0c';
          }
          b.addEventListener('click', function () {
            selectedModels[targetTool] = mId;
            saveToCookie(false);
            syncModelPicker();
            renderStats();
          });
          picker.appendChild(b);
        })(modelKeys[i]);
      }
      modelPickerTool = targetTool;
      if (animateOpen) {
        void picker.offsetWidth;
      }
      picker.classList.add('is-open');
      if (!modelPickerHovered) scheduleModelPickerAutoHide();
    };

    var isOpen = picker.classList.contains('is-open');
    if (isOpen && modelPickerTool === targetTool) {
      // Same category (model switch): update immediately without closing
      renderAndOpen(false);
    } else if (isOpen) {
      // Switch category: let the previous popup slide up before opening the new one
      picker.classList.remove('is-open');
      modelPickerTimer = setTimeout(function () {
        modelPickerTimer = null;
        renderAndOpen(true);
      }, 240);
    } else {
      // Closed: wait until button expands so the arrow aligns accurately
      modelPickerTimer = setTimeout(function () {
        modelPickerTimer = null;
        renderAndOpen(true);
      }, 240);
    }
  }

  function getToolDisableReason(tName) {
    var blockCount = Object.keys(cells).length;
    var hasPipeSource = false;
    var cKeys = Object.keys(cells);
    for (var ci = 0; ci < cKeys.length; ci++) {
      var fx = cells[cKeys[ci]].fixture;
      if (fx === 'inlet' || fx === 'skimmer') { hasPipeSource = true; break; }
    }
    if (!hasPipeSource) {
      for (var ei = 0; ei < equip.length; ei++) {
        var et = equip[ei].type;
        if (et === 'pump' || et === 'filter' || et === 'heatpump') { hasPipeSource = true; break; }
      }
    }
    var hasAnyItems = blockCount > 0 || equip.length > 0 || hatches.length > 0 || stairsItems.length > 0 || pipes.length > 0 || measurements.length > 0;
    if (tName === 'stairs' || tName === 'skimmer' || tName === 'inlet' || tName === 'light' || tName === 'jetstream' || tName === 'measure') {
      if (blockCount === 0) return 'Placera poolblock först';
    }
    if (tName === 'pipe') {
      if (!hasPipeSource) return 'Placera inlopp, bräddavlopp eller poolteknik först';
    }
    if (tName === 'select' || tName === 'move' || tName === 'erase') {
      if (!hasAnyItems) return 'Inget att redigera ännu';
    }
    return null;
  }

  function syncToolButtons() {
    if (getToolDisableReason(tool)) {
      tool = 'info';
    }
    var toolBtns = document.querySelectorAll('[data-tool]');
    for (var i = 0; i < toolBtns.length; i++) {
      var btn = toolBtns[i];
      var tName = btn.getAttribute('data-tool');
      if (!btn.dataset.baseTooltip) {
        btn.dataset.baseTooltip = btn.getAttribute('data-tooltip') || '';
      }
      var reason = getToolDisableReason(tName);
      if (reason) {
        btn.setAttribute('aria-disabled', 'true');
        btn.dataset.toolDisabled = 'true';
        btn.setAttribute('data-tooltip', btn.dataset.baseTooltip + ' (' + reason + ')');
      } else {
        btn.removeAttribute('aria-disabled');
        delete btn.dataset.toolDisabled;
        btn.setAttribute('data-tooltip', btn.dataset.baseTooltip);
      }
      var color = btn.getAttribute('data-active-color') || '#162e51';
      applyBtnStyle(btn, !reason && tName === tool, color);
      if (reason) {
        btn.style.backgroundColor = '#fffbeb';
        btn.style.borderColor = '#f59e0b';
        btn.style.borderTopColor = '#d97706';
        btn.style.color = '#92400e';
        btn.style.cursor = getCursorForTool('info');
      } else {
        btn.style.cursor = '';
      }
    }
    syncModelPicker();
    syncOrbitMouseButtons();
  }

  function syncPresetButtons() {
    var presetBtns = document.querySelectorAll('[data-d2-preset]');
    for (var i = 0; i < presetBtns.length; i++) {
      var name = presetBtns[i].getAttribute('data-d2-preset');
      if (name === 'clear') continue;
      applyBtnStyle(presetBtns[i], name === activePreset);
    }
    var customBtn = document.getElementById('d2-custom-toggle');
    if (customBtn) applyBtnStyle(customBtn, activePreset === 'custom');
  }

  function syncCameraButtons() {
    var camBtns = document.querySelectorAll('#d2-camera-bar button[data-camera]');
    for (var i = 0; i < camBtns.length; i++) {
      applyBtnStyle(camBtns[i], camBtns[i].getAttribute('data-camera') === cameraMode);
    }
  }

  function enterFree3DFromCurrentView() {
    if (!three.initialized || cameraMode === '3d') return;
    var curDir = new THREE.Vector3().subVectors(three.camera.position, three.controls.target);
    var curDist = curDir.length() || 1;
    var scale = Math.tan(THREE.MathUtils.degToRad(three.camera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(45 / 2));
    var newDist = Math.max(2, curDist * scale);
    curDir.normalize().multiplyScalar(newDist);
    three.camera.position.copy(three.controls.target).add(curDir);
    three.camera.fov = 45;
    three.camera.updateProjectionMatrix();
    cameraMode = '3d';
    three.controls.enableRotate = true;
    three.controls.enablePan = true;
    three.anim = null;
    syncCameraButtons();
    syncOrbitMouseButtons();
    // Sync OrbitControls internal spherical coordinates directly without damping jitter
    var prevDamp = three.controls.enableDamping;
    three.controls.enableDamping = false;
    three.controls.update();
    three.controls.enableDamping = prevDamp;
    cameraYawRad = getCurrentCameraAzimuth();
    updateDimOverlay();
    rebuildMeasures3D();
    rebuildPreviewGroup();
    updateMeasureOverlay();
    saveToCookie(false);
  }

  function applyPendingCamPose() {
    if (!pendingCamPose || !three.initialized || !three.camera || !three.controls) return false;
    three.camera.position.set(pendingCamPose.pos[0], pendingCamPose.pos[1], pendingCamPose.pos[2]);
    three.controls.target.set(pendingCamPose.target[0], pendingCamPose.target[1], pendingCamPose.target[2]);
    var prevInitDamp = three.controls.enableDamping;
    three.controls.enableDamping = false;
    three.controls.update();
    three.controls.enableDamping = prevInitDamp;
    cameraYawRad = getCurrentCameraAzimuth();
    pendingCamPose = null;
    requestRender();
    needsMeasureProj = true;
    updateMeasureOverlay();
    return true;
  }

  /** Switches active camera view ('top' | 'side' | '3d'), toggles water visibility, and animates smoothly. */
  function setCameraMode(mode, instant) {
    var prevMode = cameraMode;
    if (three.initialized && three.camera && three.controls) {
      cameraYawRad = getCurrentCameraAzimuth();
    }
    if (mode === 'side' && prevMode !== 'side') {
      var normYaw = ((cameraYawRad % (Math.PI * 2)) + (Math.PI * 2)) % (Math.PI * 2);
      sideIndex = ((Math.round(normYaw / (Math.PI / 2)) % 4) + 4) % 4;
      cameraYawRad = sideIndex * (Math.PI / 2);
    }
    cameraMode = mode;
    if (three.fluid) three.fluid.setVisible(showWater || three.fluid.isDrainingOff());
    syncCameraButtons();
    if (mode !== prevMode) {
      rebuildWorldGroup(false);
    }
    animateToMode(cameraMode, Boolean(instant), true);
    updateDimOverlay();
    rebuildMeasures3D();
    rebuildPreviewGroup();
    updateMeasureOverlay();
    saveToCookie(false);
  }

  function showConfirmModal(title, message, actions) {
    var modal = document.getElementById('d2-confirm-modal');
    var titleEl = document.getElementById('d2-confirm-title');
    var msgEl = document.getElementById('d2-confirm-msg');
    var actEl = document.getElementById('d2-confirm-actions');
    if (!modal || !titleEl || !msgEl || !actEl) return;
    titleEl.textContent = title;
    msgEl.textContent = message;
    actEl.innerHTML = '';
    for (var i = 0; i < actions.length; i++) {
      (function (act) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = act.label;
        b.className = act.cls || 'px-3.5 py-2 text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 rounded hover:bg-slate-100';
        b.addEventListener('click', function () {
          modal.classList.add('hidden');
          if (typeof act.onClick === 'function') act.onClick();
        });
        actEl.appendChild(b);
      })(actions[i]);
    }
    modal.classList.remove('hidden');
  }

  function getRecentPoolOrder() {
    try {
      var raw = localStorage.getItem('aipool_recent_pools_v1');
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function recordRecentPool(name) {
    if (!name) return;
    var arr = getRecentPoolOrder().filter(function (n) { return n !== name; });
    arr.unshift(name);
    if (arr.length > 12) arr.length = 12;
    try { localStorage.setItem('aipool_recent_pools_v1', JSON.stringify(arr)); } catch (e) { }
  }

  function refreshSavedPoolsDropdown() {
    var listEl = document.getElementById('d2-saved-list');
    var recentEl = document.getElementById('d2-recent-pools');
    if (!window.AIPoolCookies) return;
    var list = window.AIPoolCookies.getSavedPools();

    function buildSavedPoolActions(item, row, info, zebraCls, subLine, onEditStart) {
      var actionsWrap = document.createElement('div');
      actionsWrap.className = 'd2-pool-actions';

      var delB = document.createElement('button');
      delB.type = 'button';
      delB.title = 'Radera';
      delB.setAttribute('aria-label', 'Radera ' + item.name);
      var defaultDelCls = 'aipool-ripple aipool-ripple--dark d2-pool-action-btn d2-pool-action-btn--delete';
      var defaultDelSvg = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>';
      delB.className = defaultDelCls;
      delB.innerHTML = defaultDelSvg;
      var isConfirmingDelete = false;
      function resetDeleteState() {
        if (!isConfirmingDelete) return;
        isConfirmingDelete = false;
        row.classList.remove('bg-red-100');
        row.classList.add(zebraCls, 'hover:bg-[#e5effd]');
        delB.className = defaultDelCls;
        delB.innerHTML = defaultDelSvg;
      }
      delB.addEventListener('mouseleave', resetDeleteState);
      delB.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (!isConfirmingDelete) {
          isConfirmingDelete = true;
          row.classList.remove('bg-white', 'bg-slate-50', 'hover:bg-[#e5effd]');
          row.classList.add('bg-red-100');
          delB.className = 'aipool-ripple px-3 py-1.5 text-xs font-bold bg-red-600 text-white border border-red-700 rounded hover:bg-red-700 shrink-0 transition-colors';
          delB.textContent = 'Radera pool?';
          return;
        }
        window.AIPoolCookies.deleteNamedPool(item.name);
        if (loadedPoolName === item.name) { loadedPoolName = null; isPoolDirty = false; isTempModified = true; syncAppUI(); }
        refreshSavedPoolsDropdown();
        showToast('Raderade: ' + item.name, 'warn');
      });

      var editB = document.createElement('button');
      editB.type = 'button';
      editB.title = 'Byt namn';
      editB.setAttribute('aria-label', 'Byt namn på ' + item.name);
      editB.className = 'aipool-ripple aipool-ripple--dark d2-pool-action-btn d2-pool-action-btn--edit';
      editB.innerHTML = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
      editB.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (onEditStart && !onEditStart()) return;
        info.innerHTML = '';
        var editRow = document.createElement('div');
        editRow.className = 'flex items-center gap-1.5';
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.value = item.name;
        inp.className = 'px-2 py-1 text-sm font-bold text-[#162e51] border border-[#0f62fe] rounded bg-white w-full max-w-[220px] focus:outline-none';
        var okB = document.createElement('button');
        okB.type = 'button';
        okB.title = 'Spara namn';
        okB.className = 'px-2 py-1 text-xs font-bold bg-[#162e51] text-white rounded hover:bg-[#0f62fe] shrink-0';
        okB.textContent = 'Spara';
        var cancelB = document.createElement('button');
        cancelB.type = 'button';
        cancelB.title = 'Avbryt';
        cancelB.className = 'px-2 py-1 text-xs font-bold border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-100 shrink-0';
        cancelB.textContent = 'Avbryt';

        function commitRename() {
          var nextTitle = inp.value.trim();
          if (!nextTitle) { showToast('Ange ett giltigt namn.', 'warn'); return; }
          if (nextTitle === item.name) { refreshSavedPoolsDropdown(); return; }
          var res = window.AIPoolCookies.renameNamedPool(item.name, nextTitle);
          if (!res || !res.ok) {
            showToast((res && res.reason === 'duplicate') ? ('Det finns redan en pool med namnet "' + nextTitle + '".') : 'Kunde inte byta namn.', 'warn');
            return;
          }
          if (loadedPoolName === item.name) {
            loadedPoolName = res.name;
            syncAppUI();
          }
          try {
            var recentArr = getRecentPoolOrder();
            var rIdx = recentArr.indexOf(item.name);
            if (rIdx !== -1) {
              recentArr[rIdx] = res.name;
              localStorage.setItem('aipool_recent_pools', JSON.stringify(recentArr));
            }
          } catch (eRec) { }
          refreshSavedPoolsDropdown();
          showToast('Bytte namn till: ' + res.name);
        }

        inp.addEventListener('click', function (ce) { ce.stopPropagation(); });
        inp.addEventListener('keydown', function (ke) {
          if (ke.key === 'Enter') { ke.preventDefault(); ke.stopPropagation(); commitRename(); }
          if (ke.key === 'Escape') { ke.preventDefault(); ke.stopPropagation(); refreshSavedPoolsDropdown(); }
        });
        okB.addEventListener('click', function (oe) { oe.stopPropagation(); commitRename(); });
        cancelB.addEventListener('click', function (ce) { ce.stopPropagation(); refreshSavedPoolsDropdown(); });

        editRow.appendChild(inp);
        editRow.appendChild(okB);
        editRow.appendChild(cancelB);
        info.appendChild(editRow);
        if (subLine) info.appendChild(subLine);
        inp.focus();
        inp.select();
      });

      // Eraser first, pencil farthest to the right with generous gap
      actionsWrap.appendChild(delB);
      actionsWrap.appendChild(editB);
      return actionsWrap;
    }

    if (recentEl) {
      recentEl.innerHTML = '';
      if (list.length === 0) {
        recentEl.innerHTML = '<div class="text-xs text-slate-500 italic py-2">Inga sparade pooler ännu.</div>';
      } else {
        var order = getRecentPoolOrder();
        var sorted = list.slice().sort(function (a, b) {
          var ia = order.indexOf(a.name);
          var ib = order.indexOf(b.name);
          if (ia !== -1 && ib !== -1) return ia - ib;
          if (ia !== -1) return -1;
          if (ib !== -1) return 1;
          return (b.updatedAt || 0) - (a.updatedAt || 0);
        });
        var top3 = sorted.slice(0, 3);
        for (var ri = 0; ri < top3.length; ri++) {
          (function (rItem) {
            var rCells = (rItem.data && Array.isArray(rItem.data.c)) ? rItem.data.c : [];
            var rDim = 'Sparad ritning';
            if (rCells.length > 0) {
              var rMinX = Infinity, rMaxX = -Infinity, rMinY = Infinity, rMaxY = -Infinity;
              for (var rci = 0; rci < rCells.length; rci++) {
                var rcx = rCells[rci][0], rcy = rCells[rci][1];
                if (rcx < rMinX) rMinX = rcx;
                if (rcx > rMaxX) rMaxX = rcx;
                if (rcy < rMinY) rMinY = rcy;
                if (rcy > rMaxY) rMaxY = rcy;
              }
              var rLm = ((rMaxX - rMinX + 1) * 0.25).toLocaleString('sv-SE', { maximumFractionDigits: 2 });
              var rWm = ((rMaxY - rMinY + 1) * 0.25).toLocaleString('sv-SE', { maximumFractionDigits: 2 });
              rDim = rLm + ' × ' + rWm + ' m';
            }
            var rowRec = document.createElement('div');
            var rRowBg = (ri % 2 === 0) ? 'bg-white' : 'bg-slate-50';
            rowRec.className = 'aipool-ripple aipool-ripple--dark w-full flex items-center justify-between gap-3 px-3 py-2 text-left border border-slate-300 rounded ' + rRowBg + ' hover:border-[#0f62fe] hover:bg-[#e5effd] transition-colors cursor-pointer';
            var rInfo = document.createElement('div');
            rInfo.className = 'min-w-0 flex-1';
            var rTitle = document.createElement('span');
            rTitle.className = 'text-sm font-bold text-[#162e51] truncate block';
            rTitle.textContent = rItem.name;
            rInfo.appendChild(rTitle);

            var rEditing = false;
            rowRec.addEventListener('click', function () {
              if (rEditing) return;
              if (typeof window.__d2PerformLoadPool === 'function') window.__d2PerformLoadPool(rItem.name);
            });
            var rRight = document.createElement('div');
            rRight.className = 'flex items-center gap-3 shrink-0';
            var rDimEl = document.createElement('span');
            rDimEl.className = 'font-mono text-xs text-slate-500 shrink-0';
            rDimEl.textContent = rDim + ' →';
            rRight.appendChild(rDimEl);
            rRight.appendChild(buildSavedPoolActions(rItem, rowRec, rInfo, rRowBg, null, function () {
              if (rEditing) return false;
              rEditing = true;
              return true;
            }));
            rowRec.appendChild(rInfo);
            rowRec.appendChild(rRight);
            recentEl.appendChild(rowRec);
          })(top3[ri]);
        }
      }
    }

    if (!listEl) return;
    listEl.innerHTML = '';
    if (list.length === 0) {
      listEl.innerHTML = '<div class="py-6 text-center text-sm text-slate-500">Inga sparade pooler ännu.</div>';
      return;
    }
    for (var i = 0; i < list.length; i++) {
      (function (item, idx) {
        var row = document.createElement('div');
        var zebraCls = (idx % 2 === 0) ? 'bg-white' : 'bg-slate-50';
        row.className = 'aipool-ripple aipool-ripple--dark px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer ' + zebraCls + ' hover:bg-[#e5effd] transition-colors';
        var cellsArr = (item.data && Array.isArray(item.data.c)) ? item.data.c : [];
        var hVal = (item.data && item.data.h) ? String(item.data.h).replace('.', ',') : '1,5';
        var dimText = 'Tom ritning';
        if (cellsArr.length > 0) {
          var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (var ci = 0; ci < cellsArr.length; ci++) {
            var cx = cellsArr[ci][0], cy = cellsArr[ci][1];
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;
          }
          var outerLm = ((maxX - minX + 1) * 0.25).toLocaleString('sv-SE', { maximumFractionDigits: 2 });
          var outerWm = ((maxY - minY + 1) * 0.25).toLocaleString('sv-SE', { maximumFractionDigits: 2 });
          dimText = 'Yttermått ' + outerLm + ' × ' + outerWm + ' m';
        }
        var info = document.createElement('div');
        info.className = 'min-w-0 flex-1';
        var titleWrap = document.createElement('div');
        titleWrap.className = 'text-sm font-bold text-[#162e51] truncate';
        titleWrap.textContent = item.name;
        var subLine = document.createElement('div');
        subLine.className = 'text-xs text-slate-500';
        subLine.textContent = dimText + ' · Höjd ' + hVal + ' m';
        info.appendChild(titleWrap);
        info.appendChild(subLine);

        var isEditingTitle = false;
        row.addEventListener('click', function () {
          if (isEditingTitle) return;
          document.getElementById('d2-load-modal').classList.add('hidden');
          var doLoad = function () {
            if (typeof window.__d2PerformLoadPool === 'function') window.__d2PerformLoadPool(item.name);
          };
          if (typeof window.__d2ConfirmLeaveTemp === 'function') window.__d2ConfirmLeaveTemp(doLoad);
          else doLoad();
        });

        row.appendChild(info);
        row.appendChild(buildSavedPoolActions(item, row, info, zebraCls, subLine, function () {
          if (isEditingTitle) return false;
          isEditingTitle = true;
          return true;
        }));
        listEl.appendChild(row);
      })(list[i], i);
    }
  }

  function init() {
    initThreeScene();
    if (loadFromCookie()) {
      hasActiveDrawing = true;
      isTempModified = false;
      syncAppUI();
      resizeThreeScene();
      renderAll(true);
      animateToMode(cameraMode, true);
      applyPendingCamPose();
    } else {
      hasActiveDrawing = false;
      isTempModified = false;
      syncAppUI();
    }

    try {
      var initOrient = localStorage.getItem('aipool_block_orientation');
      if (initOrient === 'h' || initOrient === 'v') orientation = initOrient;
    } catch (eOrientInit) { }
    refreshSavedPoolsDropdown();
    syncToolButtons();
    syncPresetButtons();
    syncCameraButtons();

    var blockBtn = document.querySelector('[data-tool="block"]');
    function syncBlockOrientationBtn() {
      if (blockBtn) {
        var bLbl = blockBtn.querySelector('.aipool-tool-label');
        var dimTxt = (orientation === 'h' ? '4×1' : '1×4');
        if (bLbl) bLbl.textContent = 'Block ' + dimTxt;
        blockBtn.setAttribute('data-tooltip', 'Poolblock ' + dimTxt);
      }
    }
    syncBlockOrientationBtn();
    function toggleRotate() {
      orientation = orientation === 'h' ? 'v' : 'h';
      try { localStorage.setItem('aipool_block_orientation', orientation); } catch (eOrientSave) { }
      syncBlockOrientationBtn();
      rebuildPreviewGroup();
    }

    var activeTooltipState = { el: null, showFn: null, lastEvt: null };
    function refreshActiveBtnTooltip(targetEl) {
      if (!activeTooltipState.el || !activeTooltipState.showFn || !activeTooltipState.lastEvt) return;
      if (targetEl && activeTooltipState.el !== targetEl) return;
      activeTooltipState.showFn(activeTooltipState.lastEvt);
    }

    var tipButtons = document.querySelectorAll('[data-tooltip]');
    for (var tb = 0; tb < tipButtons.length; tb++) {
      (function (el) {
        var showBtnTip = function (ev) {
          if (el.classList.contains('is-tool-active') && el.classList.contains('aipool-tool-btn')) {
            activeTooltipState.el = null;
            showTooltipText(ev, null);
            return;
          }
          activeTooltipState.el = el;
          activeTooltipState.showFn = showBtnTip;
          activeTooltipState.lastEvt = ev;
          var tAttr = el.getAttribute('data-tool') || '';
          var txt = el.getAttribute('data-tooltip');
          var desc = el.getAttribute('data-tooltip-desc');
          var isDisabled = el.dataset.toolDisabled === 'true';
          var btnSvg = el.querySelector('svg');
          var tIcon = btnSvg ? btnSvg.outerHTML.replace(/class="[^"]*"/, 'width="18" height="18" style="color:' + (isDisabled ? '#d97706' : '#162e51') + '"') : (tAttr || 'info');
          if (tAttr.indexOf('toy:') === 0 && window.AIPoolWaterToys && window.AIPoolWaterToys.getTooltipData) {
            var toyInfo = window.AIPoolWaterToys.getTooltipData(tAttr.slice(4));
            if (toyInfo) {
              var bList = toyInfo.bullets.slice();
              showTooltipText(ev, buildTooltipPayload(toyInfo.title, null, bList, tIcon, '', 'info'));
              return;
            }
          }
          var inVisning = Boolean(el.closest && el.closest('#d2-visning-bar'));
          var hasToggleStatus = (inVisning && el.hasAttribute('aria-pressed')) || el.getAttribute('data-tooltip-toggle') === 'true';
          var statusPill = hasToggleStatus
            ? { label: el.getAttribute('aria-pressed') === 'true' ? 'På' : 'Av', isOn: el.getAttribute('aria-pressed') === 'true' }
            : null;
          showTooltipText(ev, buildTooltipPayload(txt, null, desc ? [desc] : [], tIcon, '', isDisabled ? 'warning' : 'info', statusPill));
        };
        el.addEventListener('pointerenter', showBtnTip);
        el.addEventListener('pointermove', showBtnTip);
        el.addEventListener('pointerleave', function (ev) {
          if (activeTooltipState.el === el) {
            activeTooltipState.el = null;
            activeTooltipState.showFn = null;
            activeTooltipState.lastEvt = null;
          }
          showTooltipText(ev, null);
        });
      })(tipButtons[tb]);
    }

    var toolBtns = document.querySelectorAll('[data-tool]');
    for (var i = 0; i < toolBtns.length; i++) {
      toolBtns[i].addEventListener('click', function (ev) {
        if (this.dataset.toolDisabled === 'true') return;
        var clicked = this.getAttribute('data-tool');
        if (clicked === 'erase' && hasSelection()) {
          deleteSelectedCells();
          return;
        }
        if (clicked === 'block' && tool === 'block') { toggleRotate(); return; }
        if (tool === clicked && hasModelPickerForTool(clicked)) {
          var pickerEl = document.getElementById('d2-model-picker');
          if (!pickerEl || !pickerEl.classList.contains('is-open')) {
            modelPickerDismissed = false;
            syncModelPicker();
            showTooltipText(ev, null);
            return;
          }
        }
        setActiveTool((clicked === 'info') ? 'info' : (tool === clicked ? 'info' : clicked));
        if (this.classList.contains('is-tool-active')) showTooltipText(ev, null);
      });
    }

    document.getElementById('d2-insp-details-btn').addEventListener('click', function () {
      document.getElementById('d2-inspector').classList.remove('is-open');
    });

    document.getElementById('d2-delete-selected').addEventListener('click', deleteSelectedCells);
    document.getElementById('d2-clear-selected').addEventListener('click', function () {
      selectedKeys = {};
      selectedEquipIds = {};
      renderStats();
      rebuildPreviewGroup();
    });
    var glWrapEl = document.getElementById('d2-webgl-container');
    if (glWrapEl) {
      glWrapEl.addEventListener('pointerdown', function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest('button')) return;
        canvasPointerDown = true;
        var tipNow = document.getElementById('d2-tooltip');
        if (tipNow) tipNow.classList.remove('is-visible');
      }, true);
    }
    var releaseCanvasTipLock = function () {
      canvasPointerDown = false;
    };
    window.addEventListener('pointerup', releaseCanvasTipLock, true);
    window.addEventListener('pointercancel', releaseCanvasTipLock, true);
    window.addEventListener('blur', releaseCanvasTipLock);

    var undoBtnEl = document.getElementById('d2-undo-btn');
    if (undoBtnEl) undoBtnEl.addEventListener('click', function () { undo(); });
    var redoBtnEl = document.getElementById('d2-redo-btn');
    if (redoBtnEl) redoBtnEl.addEventListener('click', function () { redo(); });

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
        var kLow = String(e.key || '').toLowerCase();
        if (kLow === 'z' && !e.shiftKey) {
          e.preventDefault();
          undo();
          return;
        }
        if (kLow === 'y' || (kLow === 'z' && e.shiftKey)) {
          e.preventDefault();
          redo();
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && Object.keys(selectedKeys).length > 0 && document.activeElement.tagName !== 'INPUT') {
        e.preventDefault();
        deleteSelectedCells();
        return;
      }
      if (e.key === 'Enter' && tool === 'pipe' && pipeDraft && (pipeDraft.pts.length >= 2 || pipeDraft.sourceType === 'tee')) {
        e.preventDefault();
        if (three.finishLoosePipeDraft) three.finishLoosePipeDraft();
        return;
      }
      if (e.key === 'Escape' && window.AIPoolWaterToys && window.AIPoolWaterToys.hasHeldObject && window.AIPoolWaterToys.hasHeldObject()) {
        window.AIPoolWaterToys.dropHeld();
        return;
      }
      if (e.key === 'Escape' && pipeDraft) {
        clearPipeDraft();
        rebuildPreviewGroup();
        return;
      }
      if (e.key === 'Escape' && (measureDraft || measurements.length > 0)) {
        if (measureDraft) measureDraft = null;
        else measurements.pop();
        renderStats();
        rebuildPreviewGroup();
      }
      if ((e.key === 'h' || e.key === 'H') && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
        setActiveTool((tool === 'pan') ? 'info' : 'pan');
        return;
      }
      if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
        if (tool === 'block') {
          toggleRotate();
        } else if (EQUIP_META[tool]) {
          equipOrientation = (equipOrientation + Math.PI / 2) % (Math.PI * 2);
          rebuildPreviewGroup();
        } else if (hoverTarget && hoverTarget.kind === 'equip') {
          for (var rqi = 0; rqi < equip.length; rqi++) {
            if (equip[rqi].id === hoverTarget.id) {
              pushHistory();
              equip[rqi].rot = ((equip[rqi].rot || 0) + Math.PI / 2) % (Math.PI * 2);
              saveToCookie();
              rebuildWorldGroup(false);
              break;
            }
          }
        }
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
        var keyMap = { q: 'info', a: 'select', m: 'move', x: 'erase', d: 'measure' };
        var mapped = keyMap[String(e.key || '').toLowerCase()];
        if (mapped && getToolDisableReason(mapped)) return;
        if (mapped === 'erase' && hasSelection()) {
          deleteSelectedCells();
          return;
        }
        if (mapped) {
          setActiveTool((tool === mapped && mapped !== 'info') ? 'info' : mapped);
        }
      }
    });

    document.getElementById('d2-finish-pipe').addEventListener('click', function () {
      if (three.finishLoosePipeDraft) three.finishLoosePipeDraft();
    });

    function confirmLeaveTempIfNeeded(onProceed) {
      if (hasActiveDrawing && !loadedPoolName && isTempModified) {
        var modal = document.getElementById('d2-confirm-modal');
        var titleEl = document.getElementById('d2-confirm-title');
        var msgEl = document.getElementById('d2-confirm-msg');
        var actEl = document.getElementById('d2-confirm-actions');
        if (!modal || !titleEl || !msgEl || !actEl) { onProceed(); return; }
        titleEl.textContent = 'Spara påbörjad pool?';
        var prefill = (document.getElementById('d2-save-name').value || '').trim();
        msgEl.innerHTML = 'Du har en osparad skiss. Vill du spara poolen innan du går vidare, eller radera den?<br><input id="d2-modal-pool-name" type="text" placeholder="Namn på pool…" value="' + escapeHtml(prefill) + '" class="mt-3 w-full px-2.5 py-2 text-sm border border-slate-300 rounded bg-white">';
        actEl.innerHTML = '';

        var bCancel = document.createElement('button');
        bCancel.type = 'button';
        bCancel.textContent = 'Avbryt';
        bCancel.className = 'px-3.5 py-2 text-xs font-bold border border-slate-300 bg-slate-50 text-slate-700 rounded hover:bg-slate-100';
        bCancel.addEventListener('click', function () { modal.classList.add('hidden'); });

        var bDiscard = document.createElement('button');
        bDiscard.type = 'button';
        bDiscard.textContent = 'Nej, radera temp';
        bDiscard.className = 'px-3.5 py-2 text-xs font-bold border border-red-300 bg-red-50 text-red-700 rounded hover:bg-red-100';
        bDiscard.addEventListener('click', function () {
          modal.classList.add('hidden');
          clearTempDrawing();
          isTempModified = false;
          onProceed();
        });

        var bSave = document.createElement('button');
        bSave.type = 'button';
        bSave.textContent = 'Ja, spara';
        bSave.className = 'px-4 py-2 text-xs font-bold bg-[#162e51] text-white rounded hover:bg-[#0f62fe]';
        bSave.addEventListener('click', function () {
          var inp = document.getElementById('d2-modal-pool-name');
          var nm = inp ? inp.value.trim() : '';
          if (!nm) {
            if (inp) { inp.style.borderColor = '#dc2626'; inp.focus(); }
            return;
          }
          if (window.AIPoolCookies) window.AIPoolCookies.saveNamedPool(nm, serializeDrawing());
          clearTempDrawing();
          isTempModified = false;
          refreshSavedPoolsDropdown();
          modal.classList.add('hidden');
          onProceed();
        });

        actEl.appendChild(bCancel);
        actEl.appendChild(bDiscard);
        actEl.appendChild(bSave);
        modal.classList.remove('hidden');
        return;
      }
      onProceed();
    }
    window.__d2ConfirmLeaveTemp = confirmLeaveTempIfNeeded;

    function resetToStartScreen() {
      cells = {};
      resetFluidState('instant');
      invalidateSegmentCache();
      pipes = [];
      equip = [];
      hatches = [];
      stairsItems = [];
      measurements = [];
      pipeDraft = null;
      measureDraft = null;
      blockSeq = 1;
      selectedKeys = {};
      activePreset = null;
      loadedPoolName = null;
      isPoolDirty = false;
      isTempModified = false;
      hasActiveDrawing = false;
      clearTempDrawing();
      document.getElementById('d2-save-name').value = '';
      document.getElementById('d2-custom-toggle').textContent = 'Egen';
      syncPresetButtons();
      syncAppUI();
    }

    document.getElementById('d2-new-pool-btn').addEventListener('click', function () {
      confirmLeaveTempIfNeeded(resetToStartScreen);
    });

    var presetBtns = document.querySelectorAll('[data-d2-preset]');
    for (var p = 0; p < presetBtns.length; p++) {
      presetBtns[p].addEventListener('click', function () {
        var name = this.getAttribute('data-d2-preset');
        if (name === 'clear') {
          showConfirmModal('Rensa ritning', 'Vill du verkligen rensa ritningen? Alla block, installationer och slangar tas bort.', [
            { label: 'Avbryt' },
            {
              label: 'Ja, rensa',
              cls: 'px-4 py-2 text-xs font-bold bg-red-600 text-white rounded hover:bg-red-700',
              onClick: resetToStartScreen
            }
          ]);
        } else {
          activePreset = name;
          loadedPoolName = null;
          isPoolDirty = false;
          pipes = [];
          equip = [];
          hatches = [];
          measurements = [];
          pipeDraft = null;
          hasActiveDrawing = true;
          document.getElementById('d2-save-name').value = '';
          document.getElementById('d2-custom-toggle').textContent = 'Egen';
          syncPresetButtons();
          syncAppUI();
          loadPreset(name);
          isTempModified = false;
          animateToMode(cameraMode, true);
        }
      });
    }

    var customModal = document.getElementById('d2-custom-modal');
    document.getElementById('d2-custom-toggle').addEventListener('click', function () {
      customModal.classList.remove('hidden');
    });
    document.getElementById('d2-custom-cancel').addEventListener('click', function () {
      customModal.classList.add('hidden');
    });
    customModal.addEventListener('click', function (e) {
      if (e.target === customModal) customModal.classList.add('hidden');
    });

    document.getElementById('d2-custom-apply').addEventListener('click', function () {
      var lenVal = parseFloat(document.getElementById('d2-custom-len').value) || 7;
      var widVal = parseFloat(document.getElementById('d2-custom-wid').value) || 3.5;
      pipes = [];
      equip = [];
      hatches = [];
      stairsItems = [];
      measurements = [];
      pipeDraft = null;
      loadedPoolName = null;
      isPoolDirty = false;
      hasActiveDrawing = true;
      document.getElementById('d2-save-name').value = '';
      syncAppUI();
      generateCustomRect(lenVal, widVal);
      isTempModified = false;
      activePreset = 'custom';
      var lenTxt = String(lenVal).replace('.', ',');
      var widTxt = String(widVal).replace('.', ',');
      document.getElementById('d2-custom-toggle').textContent = 'Egen: ' + lenTxt + '×' + widTxt + ' m';
      syncPresetButtons();
      customModal.classList.add('hidden');
      animateToMode(cameraMode, true);
    });

    document.getElementById('d2-height').addEventListener('change', function () {
      var prevMax = Math.max(1, Math.round(heightM / CELL_M));
      heightM = parseFloat(this.value) || 1.5;
      var newMax = Math.max(1, Math.round(heightM / CELL_M));
      if (visibleCourses >= prevMax) visibleCourses = newMax;
      else visibleCourses = Math.max(1, Math.min(newMax, visibleCourses));
      syncCoursesUI();
      if (showWater) three.fluidSeedMode = 'heightSync';
      saveToCookie();
      renderAll(false); // Preserve current camera zoom and pan when changing wall height
    });

    var coursesInput = document.getElementById('d2-toggle-courses');
    var coursesUpBtn = document.getElementById('d2-courses-up');
    var coursesDownBtn = document.getElementById('d2-courses-down');

    function syncTransparencyTooltip() {
      var trBtn = document.getElementById('d2-toggle-transparency');
      if (!trBtn) return;
      var maxC = Math.max(1, Math.round(heightM / CELL_M));
      var visC = Math.max(1, Math.min(maxC, visibleCourses));
      var hiddenC = Math.max(0, maxC - visC);
      trBtn.setAttribute('data-tooltip', 'Transparens');
      if (hiddenC > 0) {
        trBtn.setAttribute('data-tooltip-desc', showTransparency
          ? ('Aktiv nu: Visar ' + hiddenC + ' dolda blockskift och komponenter halvgenomskinliga (' + visC + '/' + maxC + ' skift synliga).')
          : ('Slå på för att visa de ' + hiddenC + ' dolda skiften och komponenterna halvgenomskinliga (' + visC + '/' + maxC + ' skift synliga).'));
      } else {
        trBtn.setAttribute('data-tooltip-desc', showTransparency
          ? ('Väntar på dolda skift: Blir aktiv så snart du sänker Skift under ' + maxC + ' (visar alla ' + maxC + ' skift nu).')
          : ('Visar dolda blockskift och komponenter halvgenomskinliga. Aktiveras när du döljer ett eller fler skift under Skift.'));
      }
      refreshActiveBtnTooltip(trBtn);
    }

    function syncCoursesUI() {
      var maxC = Math.max(1, Math.round(heightM / CELL_M));
      visibleCourses = Math.max(1, Math.min(maxC, visibleCourses));
      if (coursesInput) {
        coursesInput.max = String(maxC);
        coursesInput.value = String(visibleCourses);
      }
      if (coursesUpBtn) coursesUpBtn.disabled = (visibleCourses >= maxC);
      if (coursesDownBtn) coursesDownBtn.disabled = (visibleCourses <= 1);
      syncTransparencyTooltip();
    }

    function applyCourseStep(delta) {
      var maxC = Math.max(1, Math.round(heightM / CELL_M));
      var nextVal = Math.max(1, Math.min(maxC, visibleCourses + delta));
      if (nextVal === visibleCourses) return;
      visibleCourses = nextVal;
      syncCoursesUI();
      if (showWater) three.fluidSeedMode = 'heightSync';
      saveToCookie(false);
      rebuildWorldGroup(false);
    }

    if (coursesInput) {
      syncCoursesUI();
      var onCoursesChange = function () {
        var maxC = Math.max(1, Math.round(heightM / CELL_M));
        var val = parseInt(this.value, 10);
        if (isNaN(val)) return;
        visibleCourses = Math.max(1, Math.min(maxC, val));
        syncCoursesUI();
        if (showWater) three.fluidSeedMode = 'heightSync';
        saveToCookie(false);
        rebuildWorldGroup(false);
      };
      coursesInput.addEventListener('input', onCoursesChange);
      coursesInput.addEventListener('change', onCoursesChange);
    }
    if (coursesUpBtn) coursesUpBtn.addEventListener('click', function () { applyCourseStep(1); });
    if (coursesDownBtn) coursesDownBtn.addEventListener('click', function () { applyCourseStep(-1); });

    function bindVisToggle(id, getVal, onUpdate) {
      var el = document.getElementById(id);
      if (!el) return;
      syncVisToggleEl(id, getVal());
      if (el.tagName === 'INPUT') {
        el.addEventListener('change', function () {
          onUpdate(this.checked);
        });
      } else {
        el.addEventListener('click', function () {
          var next = !getVal();
          onUpdate(next);
          syncVisToggleEl(id, next);
          if (id === 'd2-toggle-transparency') syncTransparencyTooltip();
          refreshActiveBtnTooltip(el);
        });
      }
    }

    bindVisToggle('d2-toggle-rebar', function () { return showRebarOverlay; }, function (next) {
      showRebarOverlay = next;
      saveToCookie(false);
      rebuildWorldGroup(false);
    });

    bindVisToggle('d2-toggle-birons', function () { return showBIrons; }, function (next) {
      showBIrons = next;
      saveToCookie(false);
      rebuildWorldGroup(false);
    });

    bindVisToggle('d2-toggle-components', function () { return showComponents; }, function (next) {
      showComponents = next;
      saveToCookie(false);
      rebuildWorldGroup(false);
    });

    bindVisToggle('d2-toggle-techroom', function () { return showTechRoom; }, function (next) {
      showTechRoom = next;
      saveToCookie(false);
      rebuildWorldGroup(false);
    });

    bindVisToggle('d2-toggle-water', function () { return showWater; }, function (nextShow) {
      showWater = nextShow;
      if (nextShow) {
        three.fluidSeedMode = 'rise';
        if (three.fluid && three.fluid.core) {
          three.fluid.core.drainOff = false;
          three.fluid.drainDone = false;
        }
      } else {
        three.fluidSeedMode = 'none';
        three.fluidHasHoleLeak = false;
        if (three.fluid && three.fluid.active && three.fluid.hasWater()) {
          three.fluid.beginDrainOff();
        }
      }
      saveToCookie(false);
      rebuildWorldGroup(false);
      requestRender();
    });

    bindVisToggle('d2-toggle-transparency', function () { return showTransparency; }, function (next) {
      showTransparency = next;
      saveToCookie(false);
      rebuildWorldGroup(false);
      requestRender();
    });

    var animToggle = document.getElementById('d2-toggle-animations');
    function syncAnimButton() {
      if (!animToggle) return;
      applyBtnStyle(animToggle, showAnimations, '#0f62fe', true);
      animToggle.setAttribute('aria-pressed', showAnimations ? 'true' : 'false');
      animToggle.setAttribute('data-tooltip', 'Animera');
      animToggle.setAttribute('data-tooltip-desc', showAnimations
        ? 'Animerar flödespulser i slangar (trycksida, sugsida och backspolning) samt strömning från inlopp och jetstream.'
        : 'Slå på för att animera vattenflödet i slangar samt strömning från inlopp och jetstream.');
      animToggle.innerHTML = showAnimations
        ? '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/></svg>'
        : '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
      refreshActiveBtnTooltip(animToggle);
    }
    syncAnimButton();
    if (animToggle) {
      animToggle.addEventListener('click', function () {
        showAnimations = !showAnimations;
        syncAnimButton();
        saveToCookie(false);
        rebuildPipesOnly(false);
        requestRender();
      });
    }

    var dayNightBtn = document.getElementById('d2-daynight-btn');
    if (dayNightBtn) {
      applyDayNightTheme();
      dayNightBtn.addEventListener('click', function () {
        nightMode = !nightMode;
        applyDayNightTheme();
        refreshActiveBtnTooltip(dayNightBtn);
        if (hasActiveDrawing) saveToCookie(false);
      });
    }

    bindVisToggle('d2-toggle-measures', function () { return showMeasures; }, function (next) {
      showMeasures = next;
      saveToCookie(false);
      rebuildMeasures3D();
      rebuildPreviewGroup();
      updateMeasureOverlay();
    });

    var sideRotBtn = document.getElementById('d2-side-rotate');
    sideRotBtn.addEventListener('click', function () {
      if (cameraMode === 'top') {
        cameraYawRad = getCurrentCameraAzimuth() + (Math.PI / 2);
        topYawIndex = ((Math.round(cameraYawRad / (Math.PI / 2)) % 4) + 4) % 4;
        animateToMode('top', false, true);
        updateMeasureOverlay();
      } else if (cameraMode === 'side') {
        sideIndex = (sideIndex + 1) % 4;
        cameraYawRad = sideIndex * (Math.PI / 2);
        rebuildWorldGroup(false);
        animateToMode('side', false, true);
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
      } else if (cameraMode === '3d') {
        cameraYawRad = getCurrentCameraAzimuth() + (Math.PI / 2);
        perspectiveYawIndex = ((Math.round((cameraYawRad - Math.PI / 4) / (Math.PI / 2)) % 4) + 4) % 4;
        if (three.initialized && three.camera && three.controls) {
          var fromP = three.anim ? three.anim.toPos.clone() : three.camera.position.clone();
          var tgtP = three.anim ? three.anim.toTarget.clone() : three.controls.target.clone();
          var off = new THREE.Vector3().subVectors(fromP, tgtP);
          var rotOffX = off.z;
          var rotOffZ = -off.x;
          if (Math.hypot(rotOffX, rotOffZ) < 0.05) {
            rotOffX = Math.sin(cameraYawRad) * 0.25;
            rotOffZ = Math.cos(cameraYawRad) * 0.25;
          }
          three.anim = {
            startTime: performance.now(),
            duration: 280,
            fromPos: three.camera.position.clone(),
            toPos: new THREE.Vector3(tgtP.x + rotOffX, tgtP.y + off.y, tgtP.z + rotOffZ),
            fromTarget: three.controls.target.clone(),
            toTarget: tgtP,
            fromFov: three.camera.fov,
            toFov: 45
          };
          requestRender();
        } else {
          animateToMode('3d', false, true);
        }
        updateMeasureOverlay();
      }
      saveToCookie(false);
    });

    var resetCamBtn = document.getElementById('d2-reset-camera');
    if (resetCamBtn) {
      resetCamBtn.addEventListener('click', function () {
        topYawIndex = 0;
        sideIndex = 0;
        perspectiveYawIndex = 0;
        cameraYawRad = (cameraMode === '3d') ? (Math.PI / 4) : 0;
        rebuildWorldGroup(true);
        animateToMode(cameraMode, false, false);
        rebuildMeasures3D();
        rebuildPreviewGroup();
        updateMeasureOverlay();
        saveToCookie(false);
      });
    }

    window.addEventListener('pagehide', function () {
      if (!hasActiveDrawing || !three.initialized) return;
      if (three.anim && three.camera && three.controls) {
        three.camera.position.copy(three.anim.toPos);
        three.controls.target.copy(three.anim.toTarget);
        three.camera.fov = three.anim.toFov;
        three.camera.updateProjectionMatrix();
        three.anim = null;
      }
      saveToCookie(false);
    });

    var camBtns = document.querySelectorAll('#d2-camera-bar button[data-camera]');
    for (var cIdx = 0; cIdx < camBtns.length; cIdx++) {
      camBtns[cIdx].addEventListener('click', function () {
        setCameraMode(this.getAttribute('data-camera'), false);
      });
    }

    var rulesPillBtn = document.getElementById('d2-rules-pill');
    var rulesPopoverEl = document.getElementById('d2-rules-popover');
    if (rulesPillBtn && rulesPopoverEl) {
      rulesPillBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        rulesPopoverEl.classList.toggle('is-open');
      });
      document.addEventListener('click', function (ev) {
        var ov = document.getElementById('d2-rules-overlay');
        if (ov && !ov.contains(ev.target)) rulesPopoverEl.classList.remove('is-open');
      });
    }

    // ---------- Scene Object List Drawer (1/3 right overlay) ----------
    var objectsBtnEl = document.getElementById('d2-objects-btn');
    var objectsDrawerEl = document.getElementById('d2-objects-drawer');
    var objectsCloseEl = document.getElementById('d2-objects-close');
    var objectsListEl = document.getElementById('d2-objects-list');
    var objectsCountEl = document.getElementById('d2-objects-count');
    var objectsBadgeEl = document.getElementById('d2-objects-badge');
    var savedCamBeforeListHover = null;

    var ITEM_COLORS = {
      skimmer: '#7c2d12',
      inlet: '#1e3a8a',
      light: '#eab308',
      jetstream: '#064e3b',
      stairs: '#0f766e',
      pump: '#0284c7',
      filter: '#4f46e5',
      heatpump: '#ea580c',
      chlorinator: '#059669',
      hatch: '#dc2626',
      pipe: '#334155',
      duck: '#eab308',
      flamingo: '#ec4899',
      stone: '#475569',
      beachball: '#0284c7',
      cannonball: '#1f2937',
      brick: '#b45309',
      octopus: '#9333ea',
      fish: '#f97316'
    };

    var FIXTURE_LABELS = {
      skimmer: 'Bräddavlopp',
      inlet: 'Inlopp',
      light: 'Lampa',
      jetstream: 'Jetstream',
      stairs: 'Trappa'
    };

    function zoomCameraToWorldPoint(wx, wy, wz, focusDist, savePrev) {
      if (!three.initialized || !three.camera || !three.controls) return;
      if (savePrev && !savedCamBeforeListHover) {
        savedCamBeforeListHover = {
          pos: three.camera.position.clone(),
          target: three.controls.target.clone(),
          fov: three.camera.fov
        };
      }
      var dirVec = new THREE.Vector3().subVectors(three.camera.position, three.controls.target);
      var curDist = dirVec.length() || 1;
      dirVec.normalize();
      var wantDist = focusDist || 4.2;
      if (three.camera.fov < 10) {
        // Ortho-like top/side view (fov 3 deg): zoom distance controls framing width
        wantDist = Math.max(45, Math.min(curDist * 0.65, wantDist * 20));
      } else {
        wantDist = Math.max(3.2, Math.min(curDist, wantDist));
      }
      var toTarget = new THREE.Vector3(wx, wy, wz);
      var toPos = toTarget.clone().addScaledVector(dirVec, wantDist);
      three.anim = {
        startTime: performance.now(),
        duration: 240,
        fromPos: three.camera.position.clone(),
        toPos: toPos,
        fromTarget: three.controls.target.clone(),
        toTarget: toTarget,
        fromFov: three.camera.fov,
        toFov: three.camera.fov
      };
      requestRender();
    }

    function restoreCameraAfterListHover() {
      if (!savedCamBeforeListHover || !three.initialized || !three.camera || !three.controls) return;
      var prev = savedCamBeforeListHover;
      savedCamBeforeListHover = null;
      three.anim = {
        startTime: performance.now(),
        duration: 220,
        fromPos: three.camera.position.clone(),
        toPos: prev.pos,
        fromTarget: three.controls.target.clone(),
        toTarget: prev.target,
        fromFov: three.camera.fov,
        toFov: prev.fov
      };
      requestRender();
    }

    function closeObjectsDrawer(restoreCam) {
      if (objectsDrawerEl) objectsDrawerEl.classList.remove('is-open');
      if (objectsBtnEl) objectsBtnEl.setAttribute('aria-expanded', 'false');
      if (restoreCam) restoreCameraAfterListHover();
      savedCamBeforeListHover = null;
    }

    function collectSceneItems() {
      var groups = { components: [], tech: [], toys: [] };
      var coursesNow = Math.max(1, Math.round(heightM / CELL_M));
      var wallHm = coursesNow * CELL_M;

      // 1. Komponenter (fixtures deduplicated + stairs)
      var seenFx = {};
      var allKeys = Object.keys(cells);
      for (var i = 0; i < allKeys.length; i++) {
        var k = allKeys[i];
        var c = cells[k];
        if (!c || !c.fixture || c.fixture === 'stairs') continue;
        var gKeys = getFixtureGroupKeys(k);
        var sig = c.fixtureGroupId || gKeys.slice().sort().join('|');
        if (seenFx[sig]) continue;
        seenFx[sig] = true;
        var sx = 0, sy = 0, cnt = 0;
        for (var gi = 0; gi < gKeys.length; gi++) {
          var gc = cells[gKeys[gi]];
          if (gc) { sx += gc.x; sy += gc.y; cnt++; }
        }
        var wPt = cnt > 0 ? cellToWorld(sx / cnt, sy / cnt) : cellToWorld(c.x, c.y);
        var spec = getModelSpec3D(c.fixture, c.model);
        var fy = Math.max(0.15, wallHm - (spec.centerFromTopMm || 350) / 1000);
        var details = (window.AIPoolRules && window.AIPoolRules.getComponentDetails)
          ? window.AIPoolRules.getComponentDetails(c.fixture, c.model || selectedModels[c.fixture])
          : null;
        groups.components.push({
          kind: 'fixture',
          cellKey: k,
          cell: c,
          title: FIXTURE_LABELS[c.fixture] || c.fixture,
          sub: (details && details.model && details.model.name) ? details.model.name : (c.model || ''),
          color: ITEM_COLORS[c.fixture] || '#162e51',
          wx: wPt.x, wy: fy, wz: wPt.z,
          focusDist: 4.0
        });
      }
      for (var si = 0; si < stairsItems.length; si++) {
        var st = stairsItems[si];
        var stDet = (window.AIPoolRules && window.AIPoolRules.getComponentDetails)
          ? window.AIPoolRules.getComponentDetails('stairs', st.model)
          : null;
        groups.components.push({
          kind: 'stair',
          id: st.id,
          stairModel: st.model,
          title: 'Trappa',
          sub: (stDet && stDet.model && stDet.model.name) ? stDet.model.name : (st.model || ''),
          color: ITEM_COLORS.stairs,
          wx: st.x, wy: wallHm * 0.45, wz: st.z,
          focusDist: 5.5
        });
      }

      // 2. Poolteknik (equip + hatches + pipes)
      for (var ei = 0; ei < equip.length; ei++) {
        var eq = equip[ei];
        var meta = EQUIP_META[eq.type] || { label: eq.type };
        groups.tech.push({
          kind: 'equip',
          id: eq.id,
          equipType: eq.type,
          title: meta.label,
          sub: 'Poolteknik',
          color: ITEM_COLORS[eq.type] || '#0284c7',
          wx: eq.x, wy: 0.35, wz: eq.z,
          focusDist: 4.2
        });
      }
      for (var hi = 0; hi < hatches.length; hi++) {
        var ht = hatches[hi];
        groups.tech.push({
          kind: 'hatch',
          id: ht.id,
          title: 'Inspektionslucka',
          sub: '4×4 celler',
          color: ITEM_COLORS.hatch,
          wx: ht.x, wy: 0.08, wz: ht.z,
          focusDist: 4.2
        });
      }
      for (var pi = 0; pi < pipes.length; pi++) {
        var pp = pipes[pi];
        var pts = pp.pts || [];
        var mid = pts.length > 0 ? pts[Math.floor(pts.length / 2)] : { x: 0, y: 0.12, z: 0 };
        var pSub = pp.isBackwash ? 'Backspolning' : (pp.sourceType === 'tee' || pp.targetType === 'tee' || pp.teeAt ? 'Med T-koppling' : '50 mm PEM-slang');
        groups.tech.push({
          kind: 'pipe',
          id: pp.id,
          title: 'Slang ' + (pi + 1),
          sub: pSub,
          color: ITEM_COLORS.pipe,
          wx: mid.x, wy: typeof mid.y === 'number' ? mid.y : 0.15, wz: mid.z,
          focusDist: 5.0
        });
      }

      // 3. Kastade / levande objekt
      if (window.AIPoolWaterToys && window.AIPoolWaterToys.getList) {
        var tItems = window.AIPoolWaterToys.getList();
        for (var ti = 0; ti < tItems.length; ti++) {
          var t = tItems[ti];
          var tSub = t.living
            ? (t.alive ? (t.inWater ? 'Levande · i vattnet' : 'Levande · på land!') : 'Död')
            : (t.buoyant ? 'Flyter' : 'Sjunker');
          groups.toys.push({
            kind: 'toy',
            toyId: t.id,
            toyType: t.type,
            title: t.label,
            sub: tSub,
            color: ITEM_COLORS[t.type] || '#0f62fe',
            wx: t.x, wy: t.y, wz: t.z,
            focusDist: 3.8
          });
        }
      }
      return groups;
    }

    function setSceneHighlightForItem(item) {
      if (window.AIPoolWaterToys && window.AIPoolWaterToys.setHovered) {
        window.AIPoolWaterToys.setHovered(item && item.kind === 'toy' ? item.toyId : null, 'info');
      }
      if (!item) {
        hoverTarget = null;
      } else if (item.kind === 'fixture') {
        hoverTarget = { kind: 'fixture', cellKey: item.cellKey };
      } else if (item.kind === 'stair') {
        hoverTarget = { kind: 'stair', id: item.id };
      } else if (item.kind === 'equip') {
        hoverTarget = { kind: 'equip', id: item.id };
      } else if (item.kind === 'hatch') {
        hoverTarget = { kind: 'hatch', id: item.id };
      } else if (item.kind === 'pipe') {
        hoverTarget = { kind: 'pipe', id: item.id };
      } else {
        hoverTarget = null;
      }
      rebuildPreviewGroup();
    }

    function deleteSceneItem(item) {
      if (item.kind === 'toy') {
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.removeById) {
          window.AIPoolWaterToys.removeById(item.toyId);
        }
        playEraseSound();
        renderObjectsDrawer();
        return;
      }
      pushHistory();
      if (item.kind === 'fixture' && cells[item.cellKey]) {
        eraseAt(cells[item.cellKey].x, cells[item.cellKey].y, true, true);
      } else if (item.kind === 'stair') {
        stairsItems = stairsItems.filter(function (ss) { return ss.id !== item.id; });
      } else if (item.kind === 'equip') {
        equip = equip.filter(function (q) { return q.id !== item.id; });
        pipes = pipes.filter(function (pp) { return pp.sourceKey !== item.id && pp.targetKey !== item.id; });
      } else if (item.kind === 'hatch') {
        hatches = hatches.filter(function (hh) { return hh.id !== item.id; });
        pipes = pipes.filter(function (pp) { return pp.sourceKey !== item.id && pp.targetKey !== item.id; });
      } else if (item.kind === 'pipe') {
        removePipeById(item.id);
      }
      hoverTarget = null;
      playEraseSound();
      saveToCookie();
      renderAll(false);
    }

    var MOVE_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="22"/></svg>';
    var DEL_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

    function renderObjectsDrawer() {
      var groups = collectSceneItems();
      var total = groups.components.length + groups.tech.length + groups.toys.length;
      if (objectsCountEl) objectsCountEl.textContent = String(total);
      if (objectsBadgeEl) {
        objectsBadgeEl.textContent = String(total);
        objectsBadgeEl.classList.toggle('hidden', total === 0);
      }
      if (!objectsListEl) return;
      objectsListEl.innerHTML = '';
      if (total === 0) {
        var emptyEl = document.createElement('div');
        emptyEl.className = 'text-xs text-slate-500 p-3 text-center';
        emptyEl.textContent = 'Inga komponenter, poolteknik eller objekt placerade ännu.';
        objectsListEl.appendChild(emptyEl);
        return;
      }

      var sections = [
        { label: 'Komponenter', items: groups.components },
        { label: 'Poolteknik', items: groups.tech },
        { label: 'Objekt', items: groups.toys }
      ];
      for (var s = 0; s < sections.length; s++) {
        var sec = sections[s];
        if (sec.items.length === 0) continue;
        var wrap = document.createElement('div');
        var hdr = document.createElement('div');
        hdr.className = 'd2-obj-group-title';
        hdr.innerHTML = '<span>' + escapeHtml(sec.label) + '</span><span>' + sec.items.length + '</span>';
        wrap.appendChild(hdr);
        for (var j = 0; j < sec.items.length; j++) {
          (function (item) {
            var row = document.createElement('div');
            row.className = 'd2-obj-row';
            row.innerHTML =
              '<span class="d2-obj-dot" style="background:' + item.color + '"></span>' +
              '<div class="d2-obj-meta">' +
              '<div class="d2-obj-name">' + escapeHtml(item.title) + '</div>' +
              (item.sub ? '<div class="d2-obj-sub">' + escapeHtml(item.sub) + '</div>' : '') +
              '</div>' +
              '<div class="d2-obj-actions">' +
              '<button type="button" class="d2-obj-act-btn d2-obj-act-btn--move" title="Flytta" aria-label="Flytta ' + escapeHtml(item.title) + '">' + MOVE_ICON_SVG + '</button>' +
              '<button type="button" class="d2-obj-act-btn d2-obj-act-btn--del" title="Radera" aria-label="Radera ' + escapeHtml(item.title) + '">' + DEL_ICON_SVG + '</button>' +
              '</div>';

            row.addEventListener('pointerenter', function () {
              keepListSelectionHighlight = false;
              setSceneHighlightForItem(item);
              zoomCameraToWorldPoint(item.wx, item.wy, item.wz, item.focusDist, true);
            });
            row.addEventListener('click', function () {
              savedCamBeforeListHover = null;
              keepListSelectionHighlight = true;
              setActiveTool('info');
              setSceneHighlightForItem(item);
              zoomCameraToWorldPoint(item.wx, item.wy, item.wz, item.focusDist, false);
              if (item.kind === 'fixture' && cells[item.cellKey]) {
                showInspector(cells[item.cellKey]);
              } else if (item.kind === 'stair') {
                showInspector({ fixture: 'stairs', model: item.stairModel });
              } else if (item.kind === 'toy' && window.AIPoolWaterToys && window.AIPoolWaterToys.getTooltipData) {
                var tInf = window.AIPoolWaterToys.getTooltipData(item.toyType);
                if (tInf) showToast(tInf.title + ' — ' + tInf.weight + ', ' + tInf.dims + ' (' + tInf.material + ')');
              } else {
                showInspector(null);
              }
              closeObjectsDrawer(false);
            });
            var mBtn = row.querySelector('.d2-obj-act-btn--move');
            if (mBtn) {
              mBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                savedCamBeforeListHover = null;
                setActiveTool('move');
                if (item.kind === 'toy' && window.AIPoolWaterToys && window.AIPoolWaterToys.pickupObject) {
                  closeObjectsDrawer(false);
                  window.AIPoolWaterToys.pickupObject(item.toyId);
                } else {
                  setSceneHighlightForItem(item);
                  zoomCameraToWorldPoint(item.wx, item.wy, item.wz, item.focusDist, false);
                  closeObjectsDrawer(false);
                }
              });
            }
            var dBtn = row.querySelector('.d2-obj-act-btn--del');
            if (dBtn) {
              dBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                if (row.dataset.removing) return;
                row.dataset.removing = '1';
                row.style.maxHeight = row.offsetHeight + 'px';
                void row.offsetHeight;
                row.classList.add('is-removing');
                setTimeout(function () {
                  deleteSceneItem(item);
                }, 220);
              });
            }
            wrap.appendChild(row);
          })(sec.items[j]);
        }
        objectsListEl.appendChild(wrap);
      }
    }

    var keepListSelectionHighlight = false;
    if (objectsListEl) {
      objectsListEl.addEventListener('pointerleave', function () {
        if (keepListSelectionHighlight) {
          keepListSelectionHighlight = false;
          return;
        }
        setSceneHighlightForItem(null);
        restoreCameraAfterListHover();
      });
    }
    if (objectsBtnEl && objectsDrawerEl) {
      objectsBtnEl.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var willOpen = !objectsDrawerEl.classList.contains('is-open');
        if (willOpen) {
          renderObjectsDrawer();
          objectsDrawerEl.classList.add('is-open');
          objectsBtnEl.setAttribute('aria-expanded', 'true');
        } else {
          closeObjectsDrawer(true);
        }
      });
    }
    if (objectsCloseEl) {
      objectsCloseEl.addEventListener('click', function () {
        setSceneHighlightForItem(null);
        closeObjectsDrawer(true);
      });
    }
    if (window.AIPoolWaterToys && window.AIPoolWaterToys.onCountChange) {
      window.AIPoolWaterToys.onCountChange(function () {
        renderObjectsDrawer();
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && objectsDrawerEl && objectsDrawerEl.classList.contains('is-open')) {
        setSceneHighlightForItem(null);
        closeObjectsDrawer(true);
      }
    });
    renderObjectsDrawer();

    var saveNameEl = document.getElementById('d2-save-name');
    if (saveNameEl) {
      saveNameEl.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          var sBtn = document.getElementById('d2-save-pool-btn');
          if (sBtn) sBtn.click();
        }
      });
    }

    document.getElementById('d2-save-pool-btn').addEventListener('click', function () {
      if (!window.AIPoolCookies) return;
      var nameIn = document.getElementById('d2-save-name');
      var statusEl = document.getElementById('d2-save-status');
      var poolName = nameIn.value.trim();
      if (!poolName) {
        statusEl.textContent = 'Ange ett namn på poolen.';
        return;
      }
      statusEl.textContent = '';
      window.AIPoolCookies.saveNamedPool(poolName, serializeDrawing());
      loadedPoolName = poolName;
      isPoolDirty = false;
      isTempModified = false;
      refreshSavedPoolsDropdown();
      syncAppUI();
      triggerAutosaveIndicator();
      showToast('Sparade: ' + poolName);
    });

    function performLoadPool(selName) {
      var statusEl = document.getElementById('d2-save-status');
      if (statusEl) statusEl.textContent = '';
      var list = window.AIPoolCookies ? window.AIPoolCookies.getSavedPools() : [];
      var found = false;
      for (var i = 0; i < list.length; i++) {
        if (list[i].name === selName) {
          found = true;
          try {
            var ok = applyDrawingData(list[i].data);
            if (!ok) {
              showToast('Kunde inte ladda "' + selName + '": ogiltig ritningsdata.', 'error');
              return;
            }
            loadedPoolName = selName;
            recordRecentPool(selName);
            refreshSavedPoolsDropdown();
            isPoolDirty = false;
            isTempModified = false;
            hasActiveDrawing = true;
            activePreset = null;
            var customBtn = document.getElementById('d2-custom-toggle');
            if (customBtn) customBtn.textContent = 'Egen';
            syncPresetButtons();
            syncAppUI();
            renderAll(true);
            animateToMode(cameraMode, true);
            applyPendingCamPose();
            saveToCookie(false);
            var saveNameEl = document.getElementById('d2-save-name');
            if (saveNameEl) saveNameEl.value = selName;
            showToast('Laddade: ' + selName);
          } catch (err) {
            console.error('performLoadPool failed:', err);
            showToast('Fel vid laddning av "' + selName + '".', 'error');
          }
          break;
        }
      }
      if (!found) {
        showToast('Hittade inte sparad pool "' + selName + '".', 'warn');
      }
    }
    window.__d2PerformLoadPool = performLoadPool;

    var bendModal = document.getElementById('d2-bend-modal');
    var bendModalClose = document.getElementById('d2-bend-modal-close');
    var bendModalPrev = document.getElementById('d2-bend-modal-prev');
    var bendModalNext = document.getElementById('d2-bend-modal-next');
    if (bendModal && bendModalClose) {
      bendModalClose.addEventListener('click', function () {
        bendModal.classList.add('hidden');
      });
      bendModal.addEventListener('click', function (ev) {
        if (ev.target === bendModal) bendModal.classList.add('hidden');
      });
      if (bendModalPrev) {
        bendModalPrev.addEventListener('click', function () {
          if (bendModalIndex > 0) renderBendModalAt(bendModalIndex - 1, true);
        });
      }
      if (bendModalNext) {
        bendModalNext.addEventListener('click', function () {
          if (bendModalIndex < bendModalBars.length - 1) renderBendModalAt(bendModalIndex + 1, true);
        });
      }
      document.addEventListener('keydown', function (ev) {
        if (bendModal.classList.contains('hidden')) return;
        if (ev.key === 'ArrowLeft') {
          ev.preventDefault();
          if (bendModalIndex > 0) renderBendModalAt(bendModalIndex - 1, true);
        } else if (ev.key === 'ArrowRight') {
          ev.preventDefault();
          if (bendModalIndex < bendModalBars.length - 1) renderBendModalAt(bendModalIndex + 1, true);
        } else if (ev.key === 'Escape') {
          bendModal.classList.add('hidden');
        }
      });
    }

    var loadModal = document.getElementById('d2-load-modal');
    var confirmModal = document.getElementById('d2-confirm-modal');
    var customModalEl = document.getElementById('d2-custom-modal');
    if (confirmModal) {
      confirmModal.addEventListener('click', function (ev) {
        if (ev.target === confirmModal) confirmModal.classList.add('hidden');
      });
    }
    if (customModalEl) {
      customModalEl.addEventListener('click', function (ev) {
        if (ev.target === customModalEl) customModalEl.classList.add('hidden');
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (confirmModal && !confirmModal.classList.contains('hidden')) {
        confirmModal.classList.add('hidden');
        return;
      }
      if (loadModal && !loadModal.classList.contains('hidden')) {
        loadModal.classList.add('hidden');
        return;
      }
      if (customModalEl && !customModalEl.classList.contains('hidden')) {
        customModalEl.classList.add('hidden');
      }
    });
    var openLoadBtn = document.getElementById('d2-open-load-modal-btn');
    if (openLoadBtn) {
      openLoadBtn.addEventListener('click', function () {
        refreshSavedPoolsDropdown();
        if (loadModal) loadModal.classList.remove('hidden');
      });
    }
    var startLoadBtn = document.getElementById('d2-start-load-btn');
    if (startLoadBtn) {
      startLoadBtn.addEventListener('click', function () {
        refreshSavedPoolsDropdown();
        if (loadModal) loadModal.classList.remove('hidden');
      });
    }
    document.getElementById('d2-load-modal-close').addEventListener('click', function () {
      if (loadModal) loadModal.classList.add('hidden');
    });
    if (loadModal) {
      loadModal.addEventListener('click', function (ev) {
        if (ev.target === loadModal) loadModal.classList.add('hidden');
      });
    }

    function openWallBreach(side, widthCells, offsetCells) {
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      var cKeys = Object.keys(cells);
      for (var ci = 0; ci < cKeys.length; ci++) {
        var cc = cells[cKeys[ci]];
        if (cc.x < minX) minX = cc.x;
        if (cc.x > maxX) maxX = cc.x;
        if (cc.y < minY) minY = cc.y;
        if (cc.y > maxY) maxY = cc.y;
      }
      if (!isFinite(minX)) return;
      var midX = Math.round((minX + maxX) / 2) + (offsetCells || 0);
      var midY = Math.round((minY + maxY) / 2) + (offsetCells || 0);
      var isAll = (widthCells === 'all');
      var w = isAll ? 999 : Math.max(1, Number(widthCells) || 4);
      var half = Math.floor(w / 2);
      if (side === 'south' || side === 'north') {
        var wy = (side === 'south') ? maxY : minY;
        var sx0 = isAll ? (minX + 1) : Math.max(minX + 1, midX - half);
        var sx1 = isAll ? (maxX - 1) : Math.min(maxX - 1, sx0 + w - 1);
        for (var wx = sx0; wx <= sx1; wx++) {
          if (cells[keyOf(wx, wy)]) eraseAt(wx, wy, true);
        }
      } else if (side === 'east' || side === 'west') {
        var wxSide = (side === 'east') ? maxX : minX;
        var sy0 = isAll ? (minY + 1) : Math.max(minY + 1, midY - half);
        var sy1 = isAll ? (maxY - 1) : Math.min(maxY - 1, sy0 + w - 1);
        for (var wyi = sy0; wyi <= sy1; wyi++) {
          if (cells[keyOf(wxSide, wyi)]) eraseAt(wxSide, wyi, true);
        }
      }
      rebuildWorldGroup(false);
    }

    window.AIPoolWaterTest = {
      loadPool: function (lenM, widM, depthM, breaches) {
        var ix = Math.max(4, Math.round((Number(lenM) || 6) / CELL_M));
        var iy = Math.max(4, Math.round((Number(widM) || 3) / CELL_M));
        heightM = Number(depthM) || 1.5;
        var hEl = document.getElementById('d2-height');
        if (hEl) hEl.value = String(heightM);
        cells = {};
        pipes = [];
        equip = [];
        hatches = [];
        stairsItems = [];
        measurements = [];
        invalidateSegmentCache();
        resetFluidState('instant');
        showWater = true;
        hasActiveDrawing = true;
        addRectWithBlocks(8, 8, ix, iy);
        syncAppUI();
        renderAll(true);
        if (Array.isArray(breaches)) {
          for (var bi = 0; bi < breaches.length; bi++) {
            var b = breaches[bi];
            openWallBreach(b.side, b.widthCells, b.offsetCells);
          }
        }
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.clearAll) {
          window.AIPoolWaterToys.clearAll();
        }
      },
      openBreach: openWallBreach,
      loadDividedPool: function (lenM, widM, depthM) {
        this.loadPool(lenM, widM, depthM);
        var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        var cKeys = Object.keys(cells);
        for (var ci = 0; ci < cKeys.length; ci++) {
          var cc = cells[cKeys[ci]];
          if (cc.x < minX) minX = cc.x;
          if (cc.x > maxX) maxX = cc.x;
          if (cc.y < minY) minY = cc.y;
          if (cc.y > maxY) maxY = cc.y;
        }
        var midX = Math.round((minX + maxX) / 2);
        for (var dy = minY + 1; dy <= maxY - 1; dy++) {
          var dk = keyOf(midX, dy);
          if (!cells[dk]) {
            cells[dk] = { x: midX, y: dy, blockId: 'bdiv_' + dy };
          }
        }
        resetFluidState('instant');
        renderAll(true);
      },
      openDivider: function (widthCells) {
        var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        var cKeys = Object.keys(cells);
        for (var ci = 0; ci < cKeys.length; ci++) {
          var cc = cells[cKeys[ci]];
          if (cc.x < minX) minX = cc.x;
          if (cc.x > maxX) maxX = cc.x;
          if (cc.y < minY) minY = cc.y;
          if (cc.y > maxY) maxY = cc.y;
        }
        var midX = Math.round((minX + maxX) / 2);
        var midY = Math.round((minY + maxY) / 2);
        var w = Math.max(1, Number(widthCells) || 4);
        var y0 = Math.max(minY + 1, midY - Math.floor(w / 2));
        var y1 = Math.min(maxY - 1, y0 + w - 1);
        for (var dy = y0; dy <= y1; dy++) {
          if (cells[keyOf(midX, dy)]) eraseAt(midX, dy, true);
        }
        rebuildWorldGroup(false);
      },
      setCamera: function (mode) {
        setCameraMode(mode, false);
      },
      setTool: function (nextTool) {
        setActiveTool(nextTool);
        if (window.AIPoolWaterToys && window.AIPoolWaterToys.onToolChange) {
          window.AIPoolWaterToys.onToolChange(nextTool);
        }
      },
      getContext: function () {
        return {
          three: three,
          scene: three.scene,
          camera: three.camera,
          controls: three.controls,
          renderer: three.renderer,
          getHitOnGrid: three.getHitOnGrid,
          raycastFluid: three.raycastFluidPointer,
          requestRender: three.requestRender || function () { },
          getTool: function () { return tool; },
          getCameraMode: function () { return cameraMode; },
          getDepthM: function () { return heightM; },
          breakBlockAt: breakBlockAt
        };
      },
      splash: function () {
        if (!three.triggerSplash) return;
        var f = three.fluid;
        var sx = 0, sz = 0;
        if (f && f.core && f.core.isSolidAt(three.centerOffset.x, three.centerOffset.z)) {
          sx = -0.8;
        }
        three.triggerSplash(sx, sz, 1.25);
      },
      getTelemetry: function () {
        var f = three.fluid;
        var mask = three.fluidPoolMask;
        var depth = (f && mask && f.core) ? f.core.maxDepthIn(mask) : 0;
        var op = (f && mask) ? f.openingsOf(mask) : { count: 0, width: 0 };
        var qOut = (f && mask && f.core) ? f.core.fluxOut(mask) : 0;
        var vol = (f && mask && f.core) ? f.core.volumeIn(mask) : 0;
        var areaM2 = 0;
        if (mask && f && f.core) {
          var cellCount = 0;
          for (var mi = 0; mi < mask.length; mi++) if (mask[mi]) cellCount++;
          areaM2 = cellCount * f.core.dx * f.core.dx;
        }
        return {
          waterY: depth,
          courses: Math.round(heightM / 0.25),
          activeBreaches: op.count,
          breachWidth: op.width,
          areaM2: areaM2,
          qOut: Math.max(0, qOut),
          volumeM3: vol,
          draining: Boolean(f && f.core.flow > 0.02 && op.count > 0),
          puddlesActive: (f && f.core.volume > vol + 0.01) ? Math.max(1, op.count) : 0
        };
      }
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
