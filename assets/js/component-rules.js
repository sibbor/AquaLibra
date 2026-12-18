/* ==========================================================================
   AIPool — Kategoriserad databas & regelmotor för poolinstallationer
   Delas av verktyg och handböcker så alla mått och regler kommer från en källa.
   ========================================================================== */

(function (global) {
  'use strict';

  var DATABASE = {
    block: {
      categoryLabel: 'Väggblock',
      shortCode: '',
      colorHex: '#162e51',
      darkHex: '#162e51',
      models: {
        thermopool_25x100: {
          name: 'Thermopool Block (25×100 cm)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '0 mm (staplas i 250 mm skift)',
          cutoutInside: '4 celler à 250×250 mm (c/c 250 mm); spår för horisontell armering',
          cutoutOutside: '0 mm utstick; dräneringsspår på utsidan (ingen extra dräneringsmatta)',
          minCornerCm: 0,
          note: 'Tål montage i eller helt ovan mark. Botten- och väggarmering sammanfogas före gjutning.'
        },
        thermopool_luxe: {
          name: 'Thermopool Luxe (S400)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '0 mm (staplas i 250 mm skift)',
          cutoutInside: 'Hård insida motsvarande tryckhållfasthet S400; enkel snäpp-in list',
          cutoutOutside: 'Dräneringsspår på utsidan (ingen extra dräneringsmatta krävs)',
          minCornerCm: 0,
          note: 'Standardblock 250×1 000×250 mm. Botten- och väggarmering sammanfogas före gjutning.'
        },
        thermopool_dura: {
          name: 'Thermopool Dura (S600)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '0 mm (staplas i 250 mm skift)',
          cutoutInside: 'Extra hård insida motsvarande tryckhållfasthet S600; dubbel snäpp-in list',
          cutoutOutside: 'Dräneringsspår på utsidan (ingen extra dräneringsmatta krävs)',
          minCornerCm: 0,
          note: 'Extra skydd mot avtryck och skador på poolväggarna. Tål montage i eller helt ovan mark.'
        }
      }
    },
    skimmer: {
      categoryLabel: 'Bräddavlopp',
      shortCode: 'B',
      colorHex: '#7c2d12',
      darkHex: '#7c2d12',
      courseIndex: 5,
      models: {
        unik_std: {
          name: 'Unik (Thermopool, Art. 4752100)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '200 mm under överkant (normal) / 150 mm (extra hög)',
          cutoutInside: '415 × 200 mm i block (snäpp-in list: 393 × 445 mm, R30)',
          cutoutOutside: 'Urtag för bräddavloppshus + 2" anslutning i botten',
          minCornerCm: 60,
          requireOppositeInlet: true,
          spec3d: { shape: 'rect', widthMm: 415, heightMm: 200, trimWmm: 460, trimHmm: 245, housingWmm: 440, housingHmm: 340, housingDmm: 300, centerFromTopMm: 200 },
          note: 'Förskjuts minst 20 mm från centrumlinje, minst 600 mm från hörn. 12 h torktid efter limning.'
        },
        unik_trapool: {
          name: 'Unik Träpool (Quadra & Garden)',
          poolTypes: ['quadra'],
          heightFromTopMm: '45 mm till ovankant urtag (Quadra 158 mm / Garden 160 mm högt)',
          cutoutInside: '415 × 158 mm (Quadra) / 415 × 160 mm (Garden); regel B kapas vid Quadra',
          cutoutOutside: 'H-stöd av emballagevirke (600×45×120 mm) + 2" anslutning i botten',
          minCornerCm: 60,
          requireOppositeInlet: true,
          spec3d: { shape: 'rect', widthMm: 415, heightMm: 160, trimWmm: 455, trimHmm: 205, housingWmm: 430, housingHmm: 320, housingDmm: 280, centerFromTopMm: 125 },
          note: '12 h torktid efter PVC-limning av huvuddel & front. Dubbla självhäftande packningar.'
        },
        infinity_stainless: {
          name: 'Pahlén Skimmer Infinity (Rostfritt, Thermopool/Träpool)',
          poolTypes: ['thermopool', 'quadra'],
          heightFromTopMm: 'Vattenyta 30–40 mm under bräddavloppets överkant',
          cutoutInside: '435 × 85 mm öppning (ytterram 461 × 122 mm)',
          cutoutOutside: 'G 2½" (bussning till 2"), överbräddning, påfyllning & nivåvakt Ø12',
          minCornerCm: 60,
          requireOppositeInlet: true,
          spec3d: { shape: 'rect', widthMm: 435, heightMm: 85, trimWmm: 461, trimHmm: 122, housingWmm: 460, housingHmm: 240, housingDmm: 300, centerFromTopMm: 75, finish: 'steel' },
          note: 'Kräver nivåvakt (art. 11251) & potentialutjämning. Minst 50 mm armeringsavstånd; inga sargskarvar ovanpå.'
        },
        slim_wide: {
          name: 'Slimline Bredmodell (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '120–150 mm under överkant',
          cutoutInside: 'Bred öppning i översta skiftet enligt mall',
          cutoutOutside: 'Bakstycke med 2" / Ø50 mm anslutning',
          minCornerCm: 60,
          requireOppositeInlet: true,
          spec3d: { shape: 'rect', widthMm: 500, heightMm: 120, trimWmm: 530, trimHmm: 155, housingWmm: 510, housingHmm: 270, housingDmm: 280, centerFromTopMm: 135 },
          note: 'Minst 600 mm från hörn. Kräver anpassat urtag i översta skiftet.'
        }
      }
    },
    inlet: {
      categoryLabel: 'Inlopp',
      shortCode: 'I',
      colorHex: '#1e3a8a',
      darkHex: '#1e3a8a',
      courseIndex: 4,
      models: {
        std_50: {
          name: 'Standard Ø50 mm (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '350 mm centrummått under poolens överkant',
          cutoutInside: 'Ø75–90 mm för fläns/ingjutningsrör (tätas med fogskum)',
          cutoutOutside: 'Ø50 mm rörgenomföring',
          minCornerCm: 50,
          requireOppositeSkimmer: true,
          spec3d: { shape: 'circle', diameterMm: 115, boreMm: 60, centerFromTopMm: 350 },
          note: 'Placeras mittemot bräddavloppet. Minst 50 mm avstånd till armering vid rostfritt.'
        },
        hayward_thermopool: {
          name: 'Hayward (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '350 mm centrummått under poolens överkant',
          cutoutInside: 'Ø73 mm insida (Ø105 mm utsida genom block) med ingjutningsrör',
          cutoutOutside: '2" muff + bussning 2"–1½" tätas med gängsnöre & fogskum',
          minCornerCm: 50,
          requireOppositeSkimmer: true,
          spec3d: { shape: 'circle', diameterMm: 120, boreMm: 73, centerFromTopMm: 350 },
          note: 'Mutter används inte på Thermopool. Piggen på kroppen uppåt; ställbart kulmunstycke.'
        },
        hayward_trapool: {
          name: 'Hayward (Träpool Quadra/Garden)',
          poolTypes: ['quadra'],
          heightFromTopMm: 'Ca 300 mm under poolens överkant',
          cutoutInside: 'Ø78 mm håltagning i plywoodvägg (1 st packning mellan liner & kropp)',
          cutoutOutside: 'Kläms fast med 2" mutter från utsidan',
          minCornerCm: 50,
          requireOppositeSkimmer: true,
          spec3d: { shape: 'circle', diameterMm: 115, boreMm: 60, centerFromTopMm: 300 },
          note: 'Fäst packningen med lim eller silikon före linerläggning. Piggen på kroppen uppåt.'
        },
        adjustable: {
          name: 'Justerbart riktningsmunstycke (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '350 mm centrummått under poolens överkant',
          cutoutInside: 'Ø75–90 mm för ingjutningsrör (tätas med fogskum)',
          cutoutOutside: 'Ø50 mm PVC-limmuff',
          minCornerCm: 50,
          requireOppositeSkimmer: true,
          spec3d: { shape: 'circle', diameterMm: 125, boreMm: 64, centerFromTopMm: 350 },
          note: 'Riktas snett nedåt/mot bräddavlopp. Minst 500 mm från hörn.'
        }
      }
    },
    light: {
      categoryLabel: 'Lampa',
      shortCode: 'L',
      colorHex: '#f59e0b',
      darkHex: '#f59e0b',
      courseIndex: 3,
      models: {
        flexipure: {
          name: 'FlexiPure LED (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '700–800 mm centrummått under poolens överkant',
          cutoutInside: 'Ø247 mm hål (djup 150 mm) mellan vertikala B-järn',
          cutoutOutside: 'Ø30 mm hål (450 mm under ovankant) för kabelrör',
          minCornerCm: 50,
          spec3d: { shape: 'circle', diameterMm: 247, boreMm: 185, centerFromTopMm: 750 },
          note: 'TOP-märkning uppåt. Stötta nisch invändigt vid gjutning. Riktas bort från hus/uteplats.'
        },
        led_noria_thermopool: {
          name: 'LED Noria (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '800 mm centrummått under poolens överkant',
          cutoutInside: 'Ø73 mm (12 mm försänkning Ø120 mm vid infält), Ø105 mm utsida',
          cutoutOutside: 'Ingjutningsrör + 90° klämkoppling uppåt till PEL 50 kabelrör',
          minCornerCm: 50,
          spec3d: { shape: 'circle', diameterMm: 120, boreMm: 73, centerFromTopMm: 800 },
          note: '12 V AC (20 W kallvit / 30 W RGBW). Täta med gängsnöre & fogskum; kopplingsbox ovan vattenyta.'
        },
        led_noria_trapool: {
          name: 'LED Noria (Träpool Quadra/Garden)',
          poolTypes: ['quadra'],
          heightFromTopMm: 'Ca 870 mm (Quadra) / ca 680 mm (Garden) under överkant',
          cutoutInside: 'Ø60 mm håltagning i plywoodvägg (2 st självhäftande packningar)',
          cutoutOutside: '2" mutter + muff + 90° koppling till PEL 50 kabelrör',
          minCornerCm: 50,
          spec3d: { shape: 'circle', diameterMm: 120, boreMm: 60, centerFromTopMm: 870 },
          note: '12 V AC (IP-68). Spara extra kabel så lampan når upp på poolkanten vid lampbyte.'
        },
        par56: {
          name: 'Standard PAR56 Nisch (Thermopool)',
          poolTypes: ['thermopool'],
          heightFromTopMm: '650–750 mm centrummått under poolens överkant',
          cutoutInside: 'Ø260–280 mm nischurtag på insidan',
          cutoutOutside: 'Ø32 mm kabelrörsutgång på utsidan',
          minCornerCm: 60,
          spec3d: { shape: 'circle', diameterMm: 270, boreMm: 210, centerFromTopMm: 700 },
          note: 'Minst 600 mm från hörn och minst 50 mm fritt till armering.'
        }
      }
    },
    jetstream: {
      categoryLabel: 'Jetstream',
      shortCode: 'J',
      colorHex: '#064e3b',
      darkHex: '#064e3b',
      courseIndex: 4,
      models: {
        pahlen_jet: {
          name: 'Motströmsaggregat (Thermopool)',
          heightFromTopMm: '300–350 mm centrummått under poolens överkant',
          cutoutInside: 'Frontnisch enligt modellmall mellan B-järn',
          cutoutOutside: 'Ø63–75 mm sug-/tryckanslutning',
          minCornerCm: 75,
          minStraightCm: 100,
          spec3d: { shape: 'rect', widthMm: 320, heightMm: 220, trimWmm: 360, trimHmm: 250, boreMm: 140, centerFromTopMm: 325, finish: 'steel' },
          note: 'Kräver minst 1 000 mm rak vägg och minst 750 mm till närmaste hörn.'
        }
      }
    },
    stairs: {
      categoryLabel: 'Trappa',
      shortCode: 'T',
      colorHex: '#0f766e',
      darkHex: '#0f766e',
      courseIndex: 0,
      models: {
        gaveltrappa: {
          name: 'Gaveltrappa Relax (Helgavel, Thermopool)',
          heightFromTopMm: '3 steg: 27 cm, 59 cm, sista 54 cm från botten',
          cutoutInside: 'Spänner över hela gaveln (2,5–6,0 m), 110 cm djup (40+40+30 cm)',
          cutoutOutside: 'Cellplastblock under liner (tål > 2 000 kg/m²), kläs med akrylskiva',
          minCornerCm: 0,
          isBlockStair: true,
          note: 'Två översta stegen är 40 cm djupa. Hålrummen i de två nedre blocken fylls med ballast.'
        },
        horntrappa: {
          name: 'Hörntrappa Relax (1,85 m, Thermopool)',
          heightFromTopMm: '3 steg: 27 cm, 59 cm, sista 54 cm från botten',
          cutoutInside: 'Snedställd hörntrappa 1,85 × 1,85 m som snappar i innerhörn',
          cutoutOutside: 'Cellplastblock under liner med dräneringsspår på baksidan',
          minCornerCm: 0,
          isBlockStair: true,
          note: 'Tar mindre av poolens simyta än en helgaveltrappa.'
        },
        horntrappa_bank: {
          name: 'Hörntrappa med ansluten sittbänk (Thermopool)',
          heightFromTopMm: 'Trappa 3 steg + sittbänk i översta stegets nivå (ca 27 cm djup)',
          cutoutInside: 'Hörntrappa 1,85 m + ansluten sittbänk (1,5 m × 40 cm)',
          cutoutOutside: 'Cellplastblock under liner med anslutningssteg',
          minCornerCm: 0,
          isBlockStair: true,
          note: 'Kombinerar hörntrappa med en bekväm sittbänk längs väggen.'
        },
        trappa_1m: {
          name: 'Trappa 1 meter (Relax, Thermopool)',
          heightFromTopMm: '3 steg: 27 cm, 59 cm, sista 54 cm från botten',
          cutoutInside: 'Rak modul 1,00 m bred × 1,10 m djup (40+40+30 cm)',
          cutoutOutside: 'Cellplastblock under liner',
          minCornerCm: 0,
          isBlockStair: true,
          note: 'Smidig rak trappmodul som placeras längs valfri rak poolvägg.'
        },
        trappa_1m_bank: {
          name: 'Trappa 1 meter med ansluten sittbänk (Thermopool)',
          heightFromTopMm: '3 steg + ansluten sittbänk (ca 27 cm baddjup)',
          cutoutInside: '1,00 m trappa + 1,50 m sittbänk (totalt 2,50 m längs vägg)',
          cutoutOutside: 'Cellplastblock under liner',
          minCornerCm: 0,
          isBlockStair: true,
          note: 'Rak 1-meters trappa kombinerad med Relax sittbänk.'
        },
        sittbank: {
          name: 'Sittbänk Relax (1,5 m, Thermopool/Quadra)',
          heightFromTopMm: 'Baddjup ca 27 cm (Thermo) / 22 cm (Quadra)',
          cutoutInside: '1,50 m bred × 40 cm djup sittbänk under liner',
          cutoutOutside: 'Cellplastblock under liner',
          minCornerCm: 0,
          isBlockStair: true,
          note: 'Avkopplingsbänk som byggs under linern längs poolväggen.'
        },
        pahangstrappa: {
          name: 'Pooltrappa påhängsmodell (Universell)',
          heightFromTopMm: 'Hängs över poolsargen — 4 formgjutna steg',
          cutoutInside: '75 cm bred × ca 115 cm ut i poolen',
          cutoutOutside: 'Fästs ovanpå sarg/poolkant utan ingrepp i liner',
          minCornerCm: 25,
          isBlockStair: false,
          note: 'Färdig trappa som monteras i efterhand utan cellplastblock.'
        },
        poolstege: {
          name: 'Poolstege rostfri (3-steg / 4-steg, A316L, Universell)',
          heightFromTopMm: 'Syrafast rostfritt stål A316L — sargmontage',
          cutoutInside: '50 cm bred med 3–4 halkskyddade steg ner i poolen',
          cutoutOutside: 'Fällbar / sargmontage eller special för pooltak & ribcover',
          minCornerCm: 25,
          isBlockStair: false,
          note: 'Kompakt badstege som lämnar hela poolytan fri för simning.'
        }
      }
    }
  };

  function keyOf(x, y) {
    return x + ',' + y;
  }

  function isModelForPoolType(model, poolType) {
    if (!model) return false;
    if (!Array.isArray(model.poolTypes) || model.poolTypes.length === 0) return true;
    return model.poolTypes.indexOf(poolType || 'thermopool') !== -1;
  }

  function getComponentDetails(typeKey, modelKey, poolType) {
    var cat = DATABASE[typeKey];
    if (!cat) return null;
    var keys = Object.keys(cat.models).filter(function (k) {
      return isModelForPoolType(cat.models[k], poolType || 'thermopool');
    });
    if (keys.length === 0) keys = Object.keys(cat.models);
    var mKey = (modelKey && cat.models[modelKey] && isModelForPoolType(cat.models[modelKey], poolType || 'thermopool')) ? modelKey : keys[0];
    return {
      typeKey: typeKey,
      categoryLabel: cat.categoryLabel,
      shortCode: cat.shortCode,
      colorHex: cat.colorHex,
      modelKey: mKey,
      model: cat.models[mKey]
    };
  }

  function measureCornerDistanceCm(cell, cellsMap) {
    var hasLeft = Boolean(cellsMap[keyOf(cell.x - 1, cell.y)]);
    var hasRight = Boolean(cellsMap[keyOf(cell.x + 1, cell.y)]);
    var hasUp = Boolean(cellsMap[keyOf(cell.x, cell.y - 1)]);
    var hasDown = Boolean(cellsMap[keyOf(cell.x, cell.y + 1)]);

    var isHoriz = (hasLeft || hasRight) && !(hasUp && hasDown);
    var isVert = (hasUp || hasDown) && !(hasLeft && hasRight);
    if (!isHoriz && !isVert) return 0;

    var distA = 0;
    var distB = 0;

    if (isHoriz) {
      var lx = cell.x - 1;
      while (cellsMap[keyOf(lx, cell.y)] && !cellsMap[keyOf(lx, cell.y - 1)] && !cellsMap[keyOf(lx, cell.y + 1)]) {
        distA += 25;
        lx--;
      }
      var rx = cell.x + 1;
      while (cellsMap[keyOf(rx, cell.y)] && !cellsMap[keyOf(rx, cell.y - 1)] && !cellsMap[keyOf(rx, cell.y + 1)]) {
        distB += 25;
        rx++;
      }
    } else {
      var uy = cell.y - 1;
      while (cellsMap[keyOf(cell.x, uy)] && !cellsMap[keyOf(cell.x - 1, uy)] && !cellsMap[keyOf(cell.x + 1, uy)]) {
        distA += 25;
        uy--;
      }
      var dy = cell.y + 1;
      while (cellsMap[keyOf(cell.x, dy)] && !cellsMap[keyOf(cell.x - 1, dy)] && !cellsMap[keyOf(cell.x + 1, dy)]) {
        distB += 25;
        dy++;
      }
    }

    return Math.min(distA, distB) + 25;
  }

  function validatePlacement(cellsMap, selectedModels) {
    var issues = [];
    var skimmers = [], inlets = [], lights = [], jets = [];

    var keys = Object.keys(cellsMap);
    for (var i = 0; i < keys.length; i++) {
      var c = cellsMap[keys[i]];
      if (!c.fixture) continue;
      if (c.fixture === 'skimmer') skimmers.push(c);
      else if (c.fixture === 'inlet') inlets.push(c);
      else if (c.fixture === 'light') lights.push(c);
      else if (c.fixture === 'jetstream') jets.push(c);
    }

    function checkCorner(list, typeKey) {
      for (var k = 0; k < list.length; k++) {
        var info = getComponentDetails(typeKey, list[k].model || (selectedModels && selectedModels[typeKey]));
        if (!info || !info.model.minCornerCm) continue;
        var cm = measureCornerDistanceCm(list[k], cellsMap);
        if (cm < info.model.minCornerCm) {
          issues.push({
            level: 'warn',
            title: info.categoryLabel + ' (' + info.model.name + ') för nära hörn/kant',
            detail: 'Avstånd är ca ' + cm + ' cm — regel kräver minst ' + info.model.minCornerCm + ' cm från ytterkant/hörn.'
          });
        }
      }
    }

    checkCorner(skimmers, 'skimmer');
    checkCorner(inlets, 'inlet');
    checkCorner(lights, 'light');
    checkCorner(jets, 'jetstream');

    if (skimmers.length > 0 && inlets.length > 0) {
      var sameAxisClose = false;
      for (var s = 0; s < skimmers.length; s++) {
        for (var n = 0; n < inlets.length; n++) {
          var dx = Math.abs(skimmers[s].x - inlets[n].x);
          var dy = Math.abs(skimmers[s].y - inlets[n].y);
          if ((dx === 0 && dy < 6) || (dy === 0 && dx < 6)) sameAxisClose = true;
        }
      }
      if (sameAxisClose) {
        issues.push({
          level: 'warn',
          title: 'Inlopp och bräddavlopp på samma vägg',
          detail: 'Enligt handboken bör inloppen sitta mittemot bräddavloppet för att driva ytvattnet rätt.'
        });
      } else {
        issues.push({
          level: 'ok',
          title: 'Cirkulationsriktning OK',
          detail: 'Inlopp och bräddavlopp är placerade på motstående/åtskilda väggar.'
        });
      }
    }

    if (skimmers.length === 0 && inlets.length === 0 && lights.length === 0 && jets.length === 0) {
      issues.push({
        level: 'info',
        title: 'Inga komponenter utmärkta ännu',
        detail: 'Välj Bräddavlopp, Inlopp, Lampa eller Jetstream och klicka på ett utplacerat väggblock.'
      });
    } else if (issues.length === 0) {
      issues.push({
        level: 'ok',
        title: 'Alla placeringsregler uppfyllda',
        detail: 'Samtliga utmärkta komponenter klarar minimiavstånd till hörn.'
      });
    }

    return issues;
  }

  global.AIPoolRules = {
    DATABASE: DATABASE,
    isModelForPoolType: isModelForPoolType,
    getComponentDetails: getComponentDetails,
    validatePlacement: validatePlacement
  };
})(window);
