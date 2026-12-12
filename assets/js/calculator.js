/* ==========================================================================
   AIPool — Gemensam Gjut- & Armeringskalkylator (Thermopool)
   Delas mellan Handbok_-_Pool.html och kalkylator.html via cookies.
   ========================================================================== */

(function (global) {
  'use strict';

  function formatSv(num, decimals) {
    return Number(num).toLocaleString('sv-SE', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function formatIntSv(num) {
    return Math.round(Number(num)).toLocaleString('sv-SE');
  }

  function computeStraightSideBars(sideMidMeters, cornerCoverageMeters) {
    if (cornerCoverageMeters - 0.60 >= sideMidMeters) {
      var directOverlapMm = Math.round((cornerCoverageMeters - sideMidMeters) * 1000);
      return { barsPerLine: 0, overlapMm: Math.max(600, directOverlapMm) };
    }
    var k = 1;
    while (k < 10) {
      var totalCovered = cornerCoverageMeters + k * 6.0 - (k + 1) * 0.60;
      if (totalCovered >= sideMidMeters) {
        var totalSteel = cornerCoverageMeters + k * 6.0;
        var avgOverlapMm = Math.round(((totalSteel - sideMidMeters) / (k + 1)) * 1000);
        return { barsPerLine: k, overlapMm: avgOverlapMm };
      }
      k++;
    }
    return { barsPerLine: k, overlapMm: 600 };
  }

  function calculate(rawL, rawW, height) {
    var length = Math.max(rawL, rawW);
    var width = Math.min(rawL, rawW);

    var formL = rawL + 0.50;
    var formW = rawW + 0.50;
    var formArea = formL * formW;
    var slabConcrete = formArea * 0.12;
    var meshArea = formArea * 1.15;

    var perimeterMid = 2 * (rawL + 0.25) + 2 * (rawW + 0.25);
    var baysCount = Math.round(perimeterMid / 0.25);
    var isElevatedWall = height > 1.501;
    var bFactor = isElevatedWall ? 2 : 1;
    var totalBIrons = baysCount * bFactor;
    var bIronRods6m = Math.ceil(totalBIrons / 4);

    var courses = Math.round(height / 0.25);
    var cornerBarsPerCourse = 8;
    var totalCornerBars = cornerBarsPerCourse * courses;

    var longMid = length + 0.25;
    var shortMid = width + 0.25;

    var cornerCoverageOnLongM = 6.0;
    var cornerCoverageOnShortM = 6.0;
    var bendText = '5 400 + 600 mm (±50 mm för korsande spår i hörn)';

    if (shortMid <= 5.40) {
      var shortCornerLongLegMm = Math.round(shortMid * 1000);
      var shortCornerReturnMm = 6000 - shortCornerLongLegMm;
      // Crossing rebar slots: outer->inner bends 50 mm earlier, inner->outer bends 50 mm longer (100 mm slot spacing)
      var shortOuterToInnerMm = shortCornerLongLegMm - 50;
      var shortInnerToOuterMm = shortCornerLongLegMm + 50;
      cornerCoverageOnShortM = shortMid + 0.60 - 0.05; // conservative minimum coverage past corner crossing
      cornerCoverageOnLongM = 5.40 + (shortCornerReturnMm / 1000) - 0.05;
      bendText = 'Långsida: 5 400+600 mm • Kortsida (korsande spår): ' +
        formatIntSv(shortOuterToInnerMm) + '+' + formatIntSv(6000 - shortOuterToInnerMm) + ' mm (yttre→inre) / ' +
        formatIntSv(shortInnerToOuterMm) + '+' + formatIntSv(6000 - shortInnerToOuterMm) + ' mm (inre→yttre)';
    }

    var longStraight = computeStraightSideBars(longMid, cornerCoverageOnLongM);
    var shortStraight = computeStraightSideBars(shortMid, cornerCoverageOnShortM);

    var straightBarsPerCourse = 4 * (longStraight.barsPerLine + shortStraight.barsPerLine);
    var totalStraightBars = straightBarsPerCourse * courses;
    var totalWallRods = totalCornerBars + totalStraightBars;

    var wallConcrete = 0.15 * perimeterMid * height;
    var totalConcrete = slabConcrete + wallConcrete;
    var rodsPerCourse = cornerBarsPerCourse + straightBarsPerCourse;

    var straightDesc = '0 raka stänger behövs — hörnjärnen når omlott';
    if (straightBarsPerCourse > 0) {
      var parts = [];
      if (longStraight.barsPerLine > 0) {
        parts.push((longStraight.barsPerLine * 2) + ' st/långsida (överlapp ' + formatIntSv(longStraight.overlapMm) + ' mm)');
      }
      if (shortStraight.barsPerLine > 0) {
        parts.push((shortStraight.barsPerLine * 2) + ' st/kortsida (överlapp ' + formatIntSv(shortStraight.overlapMm) + ' mm)');
      }
      straightDesc = parts.join(' + ');
    }

    return {
      rawL: rawL,
      rawW: rawW,
      height: height,
      formL: formL,
      formW: formW,
      formArea: formArea,
      slabConcrete: slabConcrete,
      meshArea: meshArea,
      perimeterMid: perimeterMid,
      baysCount: baysCount,
      isElevatedWall: isElevatedWall,
      totalBIrons: totalBIrons,
      bIronRods6m: bIronRods6m,
      courses: courses,
      cornerBarsPerCourse: cornerBarsPerCourse,
      totalCornerBars: totalCornerBars,
      bendText: bendText,
      straightBarsPerCourse: straightBarsPerCourse,
      totalStraightBars: totalStraightBars,
      totalWallRods: totalWallRods,
      rodsPerCourse: rodsPerCourse,
      straightDesc: straightDesc,
      wallConcrete: wallConcrete,
      totalConcrete: totalConcrete
    };
  }

  function renderToDom(res) {
    var setTxt = function (id, text) {
      var el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    setTxt('kpi-form-dims', formatSv(res.formW, 2) + ' × ' + formatSv(res.formL, 2) + ' m');
    setTxt('kpi-form-dims-mm', formatIntSv(res.formW * 1000) + ' × ' + formatIntSv(res.formL * 1000) + ' mm (+500 mm)');
    setTxt('kpi-b-irons', formatIntSv(res.totalBIrons) + ' st (' + formatIntSv(res.bIronRods6m) + ' stänger)');
    setTxt('kpi-b-irons-sub', (res.isElevatedWall ? 'Dubbla B-järn (2/fack)' : 'Enkla B-järn (1/fack)') + ' • 4 st/6m-stång');
    setTxt('kpi-wall-bars', formatIntSv(res.totalWallRods) + ' stänger');
    setTxt('kpi-wall-bars-sub', res.rodsPerCourse + ' st/skift × ' + res.courses + ' skift (Ø10 mm, 6 m)');
    setTxt('kpi-concrete-total', formatSv(res.totalConcrete, 2) + ' m³');
    setTxt('kpi-concrete-split', formatSv(res.slabConcrete, 2) + ' m³ S4 + ' + formatSv(res.wallConcrete, 2) + ' m³ S5');

    setTxt('res-form-size', formatSv(res.formL, 2) + ' × ' + formatSv(res.formW, 2) + ' m (' + formatSv(res.formArea, 2) + ' m²)');
    setTxt('res-slab-concrete', formatSv(res.slabConcrete, 2) + ' m³');
    setTxt('res-mesh-area', formatSv(res.meshArea, 2) + ' m²');
    setTxt('res-bays-count', formatIntSv(res.baysCount) + ' fack');
    setTxt('res-b-rule', res.isElevatedWall ? '2 st per fack (förhöjd vägg > 1,50 m)' : '1 st per fack (standardvägg ≤ 1,50 m)');
    setTxt('res-b-count', formatIntSv(res.totalBIrons) + ' st');
    setTxt('res-b-rods', formatIntSv(res.bIronRods6m) + ' st (à 6 m)');

    setTxt('res-courses', res.courses + ' skift (' + formatSv(res.height, 2) + ' m)');
    setTxt('res-corner-bars', res.cornerBarsPerCourse + ' st/skift (' + formatIntSv(res.totalCornerBars) + ' st tot.)');
    setTxt('res-corner-bend', res.bendText);
    setTxt('res-straight-detail', res.straightDesc);
    setTxt('res-straight-bars', res.straightBarsPerCourse + ' st/skift (' + formatIntSv(res.totalStraightBars) + ' st tot.)');
    setTxt('res-total-wall-rods', formatIntSv(res.totalWallRods) + ' st (à 6 m)');
    setTxt('res-wall-concrete', formatSv(res.wallConcrete, 2) + ' m³');

    setTxt(
      'calc-wall-rule-note',
      res.isElevatedWall
        ? 'Förhöjd vägg (' + formatSv(res.height, 2) + ' m, ' + res.courses + ' skift): Kräver DUBBLA B-järn (2 st/fack = ' + res.totalBIrons + ' st) samt ' + res.rodsPerCourse + ' st 6 m Ø10 mm stänger per skift.'
        : 'Standardhöjd 1,50 m (6 skift): 1 st B-järn per blockfack (c/c 250 mm = ' + res.totalBIrons + ' st) samt ' + res.rodsPerCourse + ' st 6 m Ø10 mm stänger per skift.'
    );

    setTxt('bp-form-len', 'Form: ' + formatIntSv(res.formL * 1000) + ' mm (' + formatSv(res.formL, 2) + ' m)');
    setTxt('bp-form-wid-1', formatIntSv(res.formW * 1000) + ' mm');
    setTxt('bp-form-wid-2', '(' + formatSv(res.formW, 2) + ' m)');
    setTxt('bp-inner-dims', 'Innermått: ' + formatSv(res.rawL, 2) + ' × ' + formatSv(res.rawW, 2) + ' m');
    setTxt('bp-b-summary', 'B-järnslinje: 125 mm från kant • ' + formatIntSv(res.totalBIrons) + ' st (' + (res.isElevatedWall ? '2/fack' : 'c/c 250 mm') + ')');
    setTxt('bp-wall-rods-note', 'Väggarmering: ' + res.courses + ' skift × 2 järn Ø10 mm (totalt ' + res.totalWallRods + ' st 6 m stänger, korsas i hörn).');
    setTxt('bp-wall-height', formatSv(res.height, 2) + ' m');
    setTxt('bp-wall-courses', res.courses + ' skift');
  }

  global.AIPoolCalc = {
    formatSv: formatSv,
    formatIntSv: formatIntSv,
    computeStraightSideBars: computeStraightSideBars,
    calculate: calculate,
    renderToDom: renderToDom
  };
})(window);
