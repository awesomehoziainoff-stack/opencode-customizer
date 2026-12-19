/* ============================================================
   OpenCode Desktop Customizer — engine.js
   Живёт в папке:  ~/.config/opencode/desktop-custom/
   Загружается из патченного app.asar по адресу oc://renderer/__custom/engine.js
   Сам применяет config.json, custom.css, custom.js, рисует обои,
   эффекты, тему, шрифты и панель управления 🎨 (Alt+C).
   ============================================================ */
(function () {
  'use strict';

  if (window.__ocCustomizerEngine) return;
  window.__ocCustomizerEngine = true;

  var VERSION = '1.2.0';
  var BASE = 'oc://renderer/__custom/';
  var WRITE = BASE + '__write/';
  var STYLE_ID = 'oc-customizer-style';

  var DEFAULTS = {
    wallpaper: { enabled: true, file: 'auto', opacity: 0.9, blur: 0, brightness: 1, dim: 0.25, fit: 'cover', position: 'center' },
    theme: { enabled: true, background: '', backgroundAlpha: 0.62, accent: '', text: '', radius: null, vars: {} },
    effects: { enabled: true, glass: true, glassBlur: 14, glow: 0, scanlines: 0, grain: 0, vignette: 0, crt: 0 },
    fonts: { enabled: true, ui: '', mono: '' },
    ui: { zoom: 1 },
    layout: { hidden: [], moved: [] },
    customCss: 'custom.css',
    customJs: 'custom.js'
  };

  var WALLPAPER_CANDIDATES = [
    'wallpaper.jpg', 'wallpaper.jpeg', 'wallpaper.png', 'wallpaper.webp',
    'wallpaper.gif', 'wallpaper.avif', 'wallpaper.svg', 'wallpaper.bmp'
  ];

  // Токены темы, которые читаем из приложения (чтобы отталкиваться от активной темы).
  var READ_TOKENS = [
    '--background-base', '--background-weak', '--background-strong', '--background-stronger',
    '--surface-raised-stronger-non-alpha', '--text-base', '--text-weak', '--text-strong',
    '--text-interactive-base', '--icon-interactive-base', '--border-interactive-base',
    '--v2-background-bg-deep', '--v2-background-bg-base',
    '--v2-background-bg-layer-01', '--v2-background-bg-layer-02', '--v2-background-bg-layer-03', '--v2-background-bg-layer-04',
    '--v2-text-text-base', '--v2-text-text-muted', '--v2-text-text-faint'
  ];

  var ACCENT_TOKENS = [
    '--text-interactive-base', '--icon-interactive-base', '--icon-brand-base',
    '--border-interactive-base', '--border-interactive-hover', '--border-interactive-active',
    '--border-interactive-selected', '--border-interactive-focus',
    '--surface-interactive-base', '--surface-interactive-hover',
    '--surface-interactive-weak', '--surface-interactive-weak-hover',
    '--surface-brand-base', '--surface-brand-hover', '--surface-base-interactive-active'
  ];

  var GRAIN_SVG = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.6'/%3E%3C/svg%3E\")";

  var state = {
    config: null,
    configText: '',
    cssText: '',
    jsText: '',
    cfgHash: '',
    cssHash: '',
    jsHash: '',
    styleEl: null,
    wallpaper: { fileCfg: null, path: null, done: false },
    cleanups: [],
    panelEl: null,
    panelOpen: false,
    tab: 'bg',
    statusText: 'Готово',
    statusErr: false,
    statusTimer: null,
    pollBusy: false,
    applySeq: 0,
    pollTimer: null,
    ready: false,
    lastCssLoadError: '',
    lastJsError: '',
    controls: [],
    customJsLoadedHash: null,
    customJsWarned: false
  };

  /* ---------------------------------------------------------- utils */

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }
  function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

  function deepMerge(base, over) {
    var out = Array.isArray(base) ? base.slice() : {};
    if (isObj(base)) { out = {}; Object.keys(base).forEach(function (k) { out[k] = isObj(base[k]) ? deepMerge(base[k], {}) : (Array.isArray(base[k]) ? base[k].slice() : base[k]); }); }
    if (!isObj(over)) return out;
    Object.keys(over).forEach(function (k) {
      if (isObj(over[k]) && isObj(out[k])) out[k] = deepMerge(out[k], over[k]);
      else if (over[k] !== undefined) out[k] = over[k];
    });
    return out;
  }

  function getPath(obj, path) {
    var parts = path.split('.'), cur = obj;
    for (var i = 0; i < parts.length; i++) { if (cur == null) return undefined; cur = cur[parts[i]]; }
    return cur;
  }
  function setPath(obj, path, value) {
    var parts = path.split('.'), cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      if (!isObj(cur[parts[i]])) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
  }

  function parseColor(str) {
    if (str == null) return null;
    str = String(str).trim().toLowerCase();
    if (!str || str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    var m = /^#([0-9a-f]{3,8})$/.exec(str);
    if (m) {
      var h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(function (c) { return c + c; }).join('');
      if (h.length === 6 || h.length === 8) {
        return {
          r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
          a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
        };
      }
      return null;
    }
    m = /^rgba?\(([^)]+)\)$/.exec(str);
    if (m) {
      var p = m[1].split(/[,\s\/]+/).filter(Boolean).map(parseFloat);
      if (p.length >= 3 && p.slice(0, 3).every(isFinite)) {
        return { r: clamp(p[0], 0, 255), g: clamp(p[1], 0, 255), b: clamp(p[2], 0, 255), a: p.length > 3 && isFinite(p[3]) ? clamp(p[3], 0, 1) : 1 };
      }
    }
    return null;
  }
  function rgba(c, a) {
    if (!c) return 'transparent';
    var al = a == null ? (c.a == null ? 1 : c.a) : a;
    return 'rgba(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ',' + Math.round(clamp(al, 0, 1) * 1000) / 1000 + ')';
  }
  function hex(c) {
    if (!c) return '#000000';
    function h(v) { var s = Math.round(clamp(v, 0, 255)).toString(16); return s.length < 2 ? '0' + s : s; }
    return '#' + h(c.r) + h(c.g) + h(c.b);
  }
  function shade(c, f) {
    // f > 0 — светлее (к белому), f < 0 — темнее (к чёрному)
    if (!c) return c;
    var t = f >= 0 ? 255 : 0, k = Math.abs(f);
    return { r: c.r + (t - c.r) * k, g: c.g + (t - c.g) * k, b: c.b + (t - c.b) * k, a: c.a };
  }

  function urlFor(rel) {
    rel = String(rel || '').trim();
    if (/^(https?:|data:|blob:)/i.test(rel)) return rel;
    rel = rel.replace(/^\/+/, '').replace(/\\/g, '/');
    return BASE + rel.split('/').map(encodeURIComponent).join('/');
  }

  function isWriteable() { return /^oc:/.test(location.protocol); }

  /* ---------------------------------------------------------- network */

  function fetchText(rel) {
    return fetch(BASE + rel + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' (' + rel + ')');
      return r.text();
    });
  }

  function saveText(rel, text) {
    if (!isWriteable()) return Promise.reject(new Error('Сохранение доступно только внутри OpenCode Desktop'));
    return fetch(WRITE + rel.split('/').map(encodeURIComponent).join('/'), {
      method: 'POST', body: text, headers: { 'content-type': 'text/plain' }
    }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return true; });
  }

  function saveBytes(rel, bytes) {
    if (!isWriteable()) return Promise.reject(new Error('Сохранение доступно только внутри OpenCode Desktop'));
    return fetch(WRITE + rel.split('/').map(encodeURIComponent).join('/'), {
      method: 'POST', body: bytes, headers: { 'content-type': 'application/octet-stream' }
    }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return true; });
  }

  /* ---------------------------------------------------------- DOM scaffold */

  function ensureDom() {
    if (!state.styleEl) {
      var pst = document.getElementById('oc-customizer-panel-css');
      if (!pst) { pst = document.createElement('style'); pst.id = 'oc-customizer-panel-css'; pst.textContent = PANEL_STATIC_CSS; (document.head || document.documentElement).appendChild(pst); }
      var st = document.getElementById(STYLE_ID);
      if (!st) { st = document.createElement('style'); st.id = STYLE_ID; (document.head || document.documentElement).appendChild(st); }
      state.styleEl = st;
    }

    // wallpaper layer
    if (!document.getElementById('oc-customizer-bg')) {
      var bg = document.createElement('div');
      bg.id = 'oc-customizer-bg';
      bg.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(bg, document.body.firstChild);
    }

    // effects overlay
    if (!document.getElementById('oc-customizer-fx')) {
      var fx = document.createElement('div');
      fx.id = 'oc-customizer-fx';
      fx.setAttribute('aria-hidden', 'true');
      ['glow', 'scan', 'grain', 'vignette'].forEach(function (n) {
        var d = document.createElement('div');
        d.id = 'oc-customizer-fx-' + n;
        fx.appendChild(d);
      });
      document.body.appendChild(fx);
    }

    // hidden probe for reading theme tokens
    if (!document.getElementById('oc-cz-probe')) {
      var probe = document.createElement('div');
      probe.id = 'oc-cz-probe';
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'display:none!important;position:absolute!important;width:0!important;height:0!important;pointer-events:none!important;';
      document.documentElement.appendChild(probe);
    }
  }

  function readBaseColors() {
    var probe = document.getElementById('oc-cz-probe');
    var prev = state.styleEl ? state.styleEl.disabled : false;
    if (state.styleEl) state.styleEl.disabled = true;
    var colors = {};
    try {
      for (var i = 0; i < READ_TOKENS.length; i++) {
        var tok = READ_TOKENS[i];
        probe.style.color = '';
        probe.style.color = 'var(' + tok + ', transparent)';
        colors[tok] = parseColor(getComputedStyle(probe).color);
      }
    } catch (e) { /* ignore */ }
    if (state.styleEl) state.styleEl.disabled = prev;
    return colors;
  }

  /* ---------------------------------------------------------- wallpaper */

  function probeImage(url) {
    return new Promise(function (resolve) {
      var img = new Image(), done = false;
      function fin(ok) { if (!done) { done = true; resolve(ok); } }
      img.onload = function () { fin(true); };
      img.onerror = function () { fin(false); };
      img.src = url;
      setTimeout(function () { fin(false); }, 4000);
    });
  }

  function resolveWallpaper(cfg) {
    var file = String((cfg.wallpaper && cfg.wallpaper.file) || 'auto').trim();
    if (state.wallpaper.done && state.wallpaper.fileCfg === file) return Promise.resolve(state.wallpaper.path);
    if (file && file !== 'auto') {
      var p = urlFor(file);
      state.wallpaper = { fileCfg: file, path: p, done: true };
      return Promise.resolve(p);
    }
    // auto: ищем wallpapers/wallpaper.(jpg|png|webp|...)
    var chain = Promise.resolve(null);
    WALLPAPER_CANDIDATES.forEach(function (name) {
      chain = chain.then(function (found) {
        if (found) return found;
        var rel = 'wallpapers/' + name;
        return probeImage(urlFor(rel) + '?probe=' + Date.now()).then(function (ok) { return ok ? rel : null; });
      });
    });
    return chain.then(function (found) {
      var path = found ? urlFor(found) : null;
      state.wallpaper = { fileCfg: file, path: path, done: true };
      return path;
    });
  }

  /* ---------------------------------------------------------- CSS builder */

  function cssVars(vars, important) {
    var imp = important ? '!important;' : ';';
    var out = '';
    Object.keys(vars).forEach(function (k) {
      if (!/^--[a-zA-Z0-9_-]+$/.test(k)) return;
      var v = String(vars[k]).replace(/[;{}<>]/g, '');
      if (!v) return;
      out += k + ':' + v + imp;
    });
    return out;
  }

  function buildCss(cfg, base, wpPath) {
    var th = cfg.theme || {}, fx = cfg.effects || {}, wp = cfg.wallpaper || {};
    var fonts = cfg.fonts || {}, ui = cfg.ui || {};
    var hasWallpaper = !!(wp.enabled && wpPath);
    var out = [];

    // --- базовые стили страницы ---
    out.push('html{background:transparent!important;}' + 'body{background:transparent!important;}');
    out.push('#root{position:relative;z-index:1;background:transparent!important;}');

    var zoom = num(ui.zoom, 1);
    if (zoom !== 1 && zoom >= 0.5 && zoom <= 2) {
      out.push('#root{zoom:' + zoom + ';height:calc(100dvh / ' + zoom + ');width:calc(100vw / ' + zoom + ');}');
    }

    // --- слой обоев ---
    out.push('#oc-customizer-bg{display:' + (hasWallpaper ? 'block' : 'none') + ';position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;background:transparent;}');
    if (hasWallpaper) {
      var opacity = clamp(num(wp.opacity, 1), 0, 1);
      var blur = clamp(num(wp.blur, 0), 0, 100);
      var brightness = clamp(num(wp.brightness, 1), 0.1, 3);
      var dim = clamp(num(wp.dim, 0), 0, 1);
      var fit = String(wp.fit || 'cover');
      var size = 'cover', repeat = 'no-repeat', pos = 'center';
      if (fit === 'contain') size = 'contain';
      else if (fit === 'fill') size = '100% 100%';
      else if (fit === 'tile') { size = 'auto'; repeat = 'repeat'; pos = 'top left'; }
      if (fit !== 'tile') {
        var pm = { center: 'center', top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center', 'top left': 'left top', 'top right': 'right top', 'bottom left': 'left bottom', 'bottom right': 'right bottom' };
        pos = pm[String(wp.position || 'center')] || 'center';
      }
      var bgImg = String(wpPath).replace(/["\\\n\r]/g, encodeURIComponent);
      out.push('#oc-customizer-bg::before{content:"";position:absolute;inset:calc(var(--oc-wp-blur,0px) * -2);background-image:url("' + bgImg + '");background-size:' + size + ';background-position:' + pos + ';background-repeat:' + repeat + ';opacity:' + opacity + ';filter:blur(' + blur + 'px) brightness(' + brightness + ');transform:translateZ(0);}');
      out.push('#oc-customizer-bg::after{content:"";position:absolute;inset:0;background:#000;opacity:' + dim + ';}');
    }

    // --- эффекты на #root ---
    var rootRules = [];
    if (fx.enabled && fx.glass && hasWallpaper) {
      var gb = clamp(num(fx.glassBlur, 14), 0, 60);
      if (gb > 0) rootRules.push('backdrop-filter:blur(' + gb + 'px) saturate(125%)');
    }
    if (rootRules.length) out.push('#root{' + rootRules.join(';') + ';}');

    // --- тема: прозрачность, акцент, текст, радиус, произвольные vars ---
    var vars = {};
    var accent = th.accent ? parseColor(th.accent) : null;
    var tint = th.background ? parseColor(th.background) : null;
    if (tint === null && th.background) tint = parseColor('#101010');

    if (th.enabled !== false) {
      if (hasWallpaper) {
        var aa = clamp(num(th.backgroundAlpha, 0.62), 0, 1);
        var baseBg = base['--background-base'] || { r: 16, g: 16, b: 16, a: 1 };
        var seed = tint || baseBg;
        vars['--background-base'] = rgba(seed, aa);
        if (tint) {
          vars['--background-weak'] = rgba(shade(tint, -0.07), clamp(aa + 0.03, 0, 1));
          vars['--background-strong'] = rgba(shade(tint, 0.04), clamp(aa + 0.10, 0, 1));
          vars['--background-stronger'] = rgba(shade(tint, 0.07), clamp(aa + 0.13, 0, 1));
        } else {
          var w = base['--background-weak'], s = base['--background-strong'], sr = base['--background-stronger'];
          if (w) vars['--background-weak'] = rgba(w, clamp(aa + 0.03, 0, 1));
          if (s) vars['--background-strong'] = rgba(s, clamp(aa + 0.08, 0, 1));
          if (sr) vars['--background-stronger'] = rgba(sr, clamp(aa + 0.10, 0, 1));
        }
        // приподнятые поверхности (карточки, диалоги) — тоже полупрозрачные
        var sr2 = base['--surface-raised-stronger-non-alpha'];
        if (sr2) {
          vars['--surface-raised-stronger-non-alpha'] = rgba(tint ? shade(tint, 0.06) : sr2, clamp(aa + 0.24, 0, 1));
          vars['--surface-stronger-non-alpha'] = vars['--surface-raised-stronger-non-alpha'];
        }

        // v2-токены (новый интерфейс: bg-v2-background-bg-*)
        var v2deep = base['--v2-background-bg-deep'] || seed;
        var v2base = base['--v2-background-bg-base'] || v2deep;
        vars['--v2-background-bg-deep'] = rgba(tint ? shade(tint, -0.02) : v2deep, aa);
        vars['--v2-background-bg-base'] = rgba(tint ? shade(tint, 0.015) : v2base, clamp(aa + 0.04, 0, 1));
        var layers = ['--v2-background-bg-layer-01', '--v2-background-bg-layer-02', '--v2-background-bg-layer-03', '--v2-background-bg-layer-04'];
        layers.forEach(function (tok, i) {
          var c = tint ? shade(tint, 0.03 + i * 0.045) : base[tok];
          if (c) vars[tok] = rgba(c, clamp(aa + 0.05 + i * 0.06, 0, 1));
        });
      }

      if (accent) {
        vars['--text-interactive-base'] = hex(accent);
        vars['--icon-interactive-base'] = hex(accent);
        vars['--icon-brand-base'] = hex(accent);
        vars['--border-interactive-base'] = hex(accent);
        vars['--border-interactive-hover'] = hex(shade(accent, 0.14));
        vars['--border-interactive-active'] = hex(shade(accent, -0.10));
        vars['--border-interactive-selected'] = hex(accent);
        vars['--border-interactive-focus'] = rgba(accent, 0.42);
        vars['--surface-interactive-base'] = rgba(accent, 0.14);
        vars['--surface-interactive-hover'] = rgba(accent, 0.20);
        vars['--surface-interactive-weak'] = rgba(accent, 0.08);
        vars['--surface-interactive-weak-hover'] = rgba(accent, 0.14);
        vars['--surface-brand-base'] = rgba(accent, 0.14);
        vars['--surface-brand-hover'] = rgba(accent, 0.20);
        vars['--surface-base-interactive-active'] = rgba(accent, 0.12);
        // v2-токены акцента
        vars['--v2-background-bg-accent'] = hex(accent);
        vars['--v2-text-text-accent'] = hex(accent);
        vars['--v2-text-text-accent-hover'] = hex(shade(accent, 0.16));
        vars['--v2-icon-icon-accent'] = hex(accent);
        vars['--v2-icon-icon-accent-hover'] = hex(shade(accent, 0.16));
        vars['--v2-border-border-focus'] = hex(accent);
      }

      var textC = th.text ? parseColor(th.text) : null;
      if (textC) {
        vars['--text-base'] = hex(textC);
        vars['--text-strong'] = hex(textC);
        vars['--text-weak'] = rgba(textC, 0.72);
        vars['--text-weaker'] = rgba(textC, 0.48);
        vars['--v2-text-text-base'] = hex(textC);
        vars['--v2-text-text-contrast'] = hex(textC);
        vars['--v2-text-text-muted'] = rgba(textC, 0.74);
        vars['--v2-text-text-faint'] = rgba(textC, 0.5);
      }

      if (th.radius !== null && th.radius !== undefined && th.radius !== '' && isFinite(parseFloat(th.radius))) {
        var R = Math.max(0, parseFloat(th.radius));
        vars['--radius-xs'] = Math.round(R * 0.25) + 'px';
        vars['--radius-sm'] = Math.round(R * 0.5) + 'px';
        vars['--radius-md'] = Math.round(R * 0.75) + 'px';
        vars['--radius-lg'] = Math.round(R) + 'px';
        vars['--radius-xl'] = Math.round(R * 1.25) + 'px';
      }

      if (isObj(th.vars)) {
        Object.keys(th.vars).forEach(function (k) { if (/^--[a-zA-Z0-9_-]+$/.test(k)) vars[k] = th.vars[k]; });
      }
    }

    // --- шрифты ---
    if (fonts.enabled !== false) {
      if (fonts.ui && String(fonts.ui).trim()) vars['--font-family-sans'] = String(fonts.ui).trim();
      if (fonts.mono && String(fonts.mono).trim()) vars['--font-family-mono'] = String(fonts.mono).trim();
    }

    var varCss = cssVars(vars, true);
    if (varCss) out.push(':root{' + varCss + '}');

    // --- оверлейные эффекты (поверх интерфейса, не мешают кликам) ---
    var fxo = [];
    fxo.push('#oc-customizer-fx{display:' + (fx.enabled === false ? 'none' : 'block') + ';position:fixed;inset:0;z-index:2147482000;pointer-events:none;overflow:hidden;}');
    fxo.push('#oc-customizer-fx>div{position:absolute;inset:0;pointer-events:none;}');

    var glowA = accent ? clamp(num(fx.glow, 0), 0, 1) * 0.55 : 0;
    if (glowA > 0) {
      fxo.push('#oc-customizer-fx-glow{display:block;background:radial-gradient(110% 70% at 50% -8%,' + rgba(accent, glowA) + ',transparent 62%),radial-gradient(90% 60% at 50% 110%,' + rgba(accent, glowA * 0.5) + ',transparent 60%);}');
    } else fxo.push('#oc-customizer-fx-glow{display:none;}');

    var scan = clamp(num(fx.scanlines, 0), 0, 1);
    var crt = clamp(num(fx.crt, 0), 0, 1);
    if (scan > 0) {
      fxo.push('#oc-customizer-fx-scan{display:block;opacity:' + (scan * 0.55) + ';background:repeating-linear-gradient(to bottom,rgba(0,0,0,0.6) 0px,rgba(0,0,0,0.6) 1px,transparent 1px,transparent 3px);}');
      if (crt > 0) fxo.push('#oc-customizer-fx-scan{animation:oc-cz-flicker ' + (0.16 + (1 - crt) * 0.2).toFixed(2) + 's steps(2) infinite;}@keyframes oc-cz-flicker{0%{filter:brightness(1)}50%{filter:brightness(' + (1 + crt * 0.9).toFixed(2) + ')}100%{filter:brightness(1)}}');
    } else fxo.push('#oc-customizer-fx-scan{display:none;}');

    var grain = clamp(num(fx.grain, 0), 0, 1);
    if (grain > 0) {
      fxo.push('#oc-customizer-fx-grain{display:block;background-image:' + GRAIN_SVG + ';background-size:180px 180px;opacity:' + (grain * 0.32) + ';animation:oc-cz-grain 0.5s steps(3) infinite;}@keyframes oc-cz-grain{0%{transform:translate(0,0)}33%{transform:translate(-18px,11px)}66%{transform:translate(13px,-16px)}100%{transform:translate(0,0)}}');
    } else fxo.push('#oc-customizer-fx-grain{display:none;}');

    var vig = clamp(num(fx.vignette, 0), 0, 1);
    if (vig > 0) {
      fxo.push('#oc-customizer-fx-vignette{display:block;opacity:' + vig + ';background:radial-gradient(ellipse at center,transparent 52%,rgba(0,0,0,0.85) 100%);}');
    } else fxo.push('#oc-customizer-fx-vignette{display:none;}');

    out.push(fxo.join('\n'));

    // --- скрытие элементов и окон (config.layout.hidden) ---
    var hiddenRules = (cfg.layout && Array.isArray(cfg.layout.hidden)) ? cfg.layout.hidden : [];
    var hideCss = [];
    hiddenRules.forEach(function (r) {
      if (!r) return;
      var sel, enabled = true, mode = 'hide';
      if (typeof r === 'string') sel = r;
      else { sel = r.selector; enabled = r.enabled !== false; mode = r.mode || 'hide'; }
      if (!enabled) return;
      sel = String(sel || '').replace(/[{};]/g, '').replace(/[\r\n]+/g, ' ').trim();
      if (!sel) return;
      var decl = mode === 'invisible' ? 'visibility:hidden!important;pointer-events:none!important;'
        : mode === 'pass' ? 'pointer-events:none!important;'
        : 'display:none!important;';
      hideCss.push(sel + '{' + decl + '}');
    });
    if (hideCss.length) out.push(hideCss.join('\n'));

    // --- перемещение элементов (config.layout.moved) ---
    var movedRules = (cfg.layout && Array.isArray(cfg.layout.moved)) ? cfg.layout.moved : [];
    var moveCss = [];
    movedRules.forEach(function (r) {
      if (!r || typeof r !== 'object' || r.enabled === false) return;
      var sel = String(r.selector || '').replace(/[{};]/g, '').replace(/[\r\n]+/g, ' ').trim();
      if (!sel) return;
      var dx = Number(r.dx), dy = Number(r.dy);
      if (!isFinite(dx)) dx = 0;
      if (!isFinite(dy)) dy = 0;
      dx = Math.round(dx * 100) / 100;
      dy = Math.round(dy * 100) / 100;
      if (dx === 0 && dy === 0) return;
      moveCss.push(sel + '{translate:' + dx + 'px ' + dy + 'px!important;}');
    });
    if (moveCss.length) out.push(moveCss.join('\n'));

    return out.join('\n');
  }

  /* ---------------------------------------------------------- apply */

  function applyAll() {
    var seq = ++state.applySeq;
    var cfg = state.config || deepMerge(DEFAULTS, {});
    var wpEnabled = !!(cfg.wallpaper && cfg.wallpaper.enabled);
    return resolveWallpaper(cfg).then(function (wpPath) {
      if (seq !== state.applySeq) return;
      if (!ensureDomSafe()) return;
      var base = readBaseColors();
      var css = buildCss(cfg, base, wpEnabled ? wpPath : null);
      state.styleEl.textContent = css;
      document.documentElement.setAttribute('data-oc-customizer', VERSION);
    }).catch(function (e) {
      console.warn('[oc-customizer] apply error', e);
    });
  }

  function ensureDomSafe() {
    try { ensureDom(); return true; } catch (e) { console.warn('[oc-customizer] dom error', e); return false; }
  }

  /* ---------------------------------------------------------- custom css/js */

  function applyUserCss() {
    var cfg = state.config || {};
    var id = 'oc-customizer-user-css';
    var el = document.getElementById(id);
    var text = state.cssText || '';
    if (!el) { el = document.createElement('style'); el.id = id; (document.head || document.documentElement).appendChild(el); }
    // держим пользовательский CSS после основного
    el.textContent = text;
    return cfg;
  }

  function runCleanups() {
    while (state.cleanups.length) {
      var fn = state.cleanups.pop();
      try { fn(); } catch (e) { console.warn('[oc-customizer] cleanup error', e); }
    }
  }

  function runUserJs() {
    var text = state.jsText || '';
    var trimmed = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').trim();
    if (!trimmed) return;
    runCleanups();
    var api = {
      version: VERSION,
      config: state.config,
      onCleanup: function (fn) { if (typeof fn === 'function') state.cleanups.push(fn); },
      reload: function () { return reloadAll(true); },
      openPanel: openPanel, closePanel: closePanel, togglePanel: togglePanel,
      apply: applyAll
    };
    try {
      var fn = new Function('api', '"use strict";\n' + text + '\n//# sourceURL=oc-custom.js');
      fn(api);
    } catch (e) {
      console.warn('[oc-customizer] custom.js error:', e);
      setStatus('Ошибка в custom.js: ' + (e && e.message ? e.message : e), true);
    }
  }

  /* ---------------------------------------------------------- loading / polling */

  function applyConfigText(text) {
    var parsed;
    try { parsed = JSON.parse(text); }
    catch (e) { console.warn('[oc-customizer] config.json: ошибка JSON', e); setStatus('Ошибка в config.json (неверный JSON)', true); return false; }
    if (!isObj(parsed)) parsed = {};
    state.config = deepMerge(DEFAULTS, parsed);
    // сохраняем комментарий/неизвестные поля только в тексте файла; в памяти — смерженная конфигурация
    state.configText = text;
    state.cfgHash = text;
    return true;
  }

  function reloadAll(forceApply) {
    return Promise.all([
      fetchText('config.json').catch(function (e) { throw new Error('config.json: ' + e.message); }),
      fetchText((state.config && state.config.customCss) || 'custom.css').catch(function () { return null; }),
      fetchText((state.config && state.config.customJs) || 'custom.js').catch(function () { return null; })
    ]).then(function (res) {
      var cfgOk = applyConfigText(res[0]);
      var cssChanged = false, jsChanged = false;
      if (res[1] !== null) {
        if (res[1] !== state.cssText) { state.cssText = res[1]; cssChanged = true; }
      } else if (state.cssText !== '') { state.cssText = ''; cssChanged = true; }

      // если в config.json сменились имена файлов — перечитаем их
      var cssRel = (state.config && state.config.customCss) || 'custom.css';
      var jsRel = (state.config && state.config.customJs) || 'custom.js';
      var needRe = Promise.resolve(res);
      if (cssRel !== state.lastCssRel || jsRel !== state.lastJsRel) {
        state.lastCssRel = cssRel; state.lastJsRel = jsRel;
        needRe = Promise.all([
          Promise.resolve(res[0]),
          fetchText(cssRel).catch(function () { state.cssText = ''; return ''; }),
          fetchText(jsRel).catch(function () { state.jsText = ''; return ''; })
        ]);
      }
      return needRe;
    }).then(function (res) {
      var newCss = res[1] !== null && res[1] !== undefined ? res[1] : state.cssText;
      var newJs = res[2] !== null && res[2] !== undefined ? res[2] : state.jsText;
      var cssChanged = newCss !== state.cssText;
      var jsChanged = newJs !== state.jsText;
      state.cssText = newCss;
      state.jsText = newJs;
      applyUserCss();
      if (jsChanged || (state.customJsLoadedHash === null && state.jsText.trim())) { runUserJs(); state.customJsLoadedHash = state.jsText; }
      else if (!state.jsText.trim()) { runCleanups(); state.customJsLoadedHash = ''; }
      if (state.panelOpen && !panelHasFocus()) syncPanel();
      refreshCodeTab();
      return applyAll();
    }).catch(function (e) {
      console.warn('[oc-customizer] load error', e);
      setStatus(e.message || String(e), true);
    });
  }

  function pollTick() {
    if (document.hidden || state.pollBusy || !state.config) return;
    state.pollBusy = true;
    var cfgRel = 'config.json';
    var cssRel = (state.config && state.config.customCss) || 'custom.css';
    var jsRel = (state.config && state.config.customJs) || 'custom.js';
    Promise.all([
      fetchText(cfgRel).catch(function () { return null; }),
      fetchText(cssRel).catch(function () { return null; }),
      fetchText(jsRel).catch(function () { return null; })
    ]).then(function (r) {
      var changed = false;
      if (r[0] !== null && r[0] !== state.configText) {
        if (applyConfigText(r[0])) {
          changed = true;
          if (cssRel !== state.lastCssRel || jsRel !== state.lastJsRel) { state.lastCssRel = cssRel; state.lastJsRel = jsRel; return reloadAll(); }
        }
      }
      var css = r[1] === null ? '' : r[1];
      if (css !== state.cssText) { state.cssText = css; applyUserCss(); changed = true; }
      var js = r[2] === null ? '' : r[2];
      if (js !== state.jsText) { state.jsText = js; if (js.trim()) { runUserJs(); state.customJsLoadedHash = js; } else { runCleanups(); state.customJsLoadedHash = ''; } refreshCodeTab(); changed = true; }
      if (changed) {
        if (state.panelOpen && !panelHasFocus()) syncPanel();
        applyAll();
      }
    }).catch(function () {}).then(function () { state.pollBusy = false; });
  }

  /* ---------------------------------------------------------- status */

  function setStatus(text, isErr) {
    state.statusText = text; state.statusErr = !!isErr;
    var el = document.getElementById('oc-cz-status');
    if (el) { el.textContent = text; el.className = 'oc-cz-status' + (isErr ? ' oc-cz-err' : ''); }
  }

  /* ---------------------------------------------------------- panel */

  var PANEL_STATIC_CSS = [
    '#oc-cz-toggle{position:fixed;left:10px;bottom:10px;z-index:2147483647;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:15px/1 system-ui,sans-serif;background:rgba(24,24,30,.72);color:#fff;border:1px solid rgba(255,255,255,.16);box-shadow:0 4px 16px rgba(0,0,0,.35);cursor:pointer;opacity:.42;transition:opacity .15s,transform .15s;user-select:none;-webkit-app-region:no-drag;}',
    '#oc-cz-toggle:hover{opacity:1;transform:scale(1.08);}',
    '#oc-cz-panel{position:fixed;top:52px;left:12px;z-index:2147483647;width:372px;max-width:calc(100vw - 24px);max-height:calc(100vh - 76px);display:flex;flex-direction:column;background:rgba(18,18,24,.96);color:#e9e9ee;border:1px solid rgba(255,255,255,.14);border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.55),0 0 0 1px rgba(0,0,0,.4);font:13px/1.45 "Inter","Segoe UI",system-ui,sans-serif;overflow:hidden;user-select:none;}',
    '#oc-cz-panel[hidden]{display:none!important;}',
    '.oc-cz-head{display:flex;align-items:center;justify-content:space-between;padding:11px 12px 9px 14px;border-bottom:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.03);}',
    '.oc-cz-head b{font-weight:600;font-size:13px;letter-spacing:.01em;}',
    '.oc-cz-head-btns{display:flex;gap:4px;}',
    '.oc-cz-iconbtn{width:26px;height:26px;border-radius:8px;border:none;background:transparent;color:#b9b9c6;font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;}',
    '.oc-cz-iconbtn:hover{background:rgba(255,255,255,.1);color:#fff;}',
    '.oc-cz-tabs{display:flex;gap:4px;padding:8px 10px;border-bottom:1px solid rgba(255,255,255,.07);flex-wrap:wrap;}',
    '.oc-cz-tabs button{border:none;background:transparent;color:#a9a9b8;font:12px/1 inherit;padding:6px 9px;border-radius:8px;cursor:pointer;}',
    '.oc-cz-tabs button:hover{background:rgba(255,255,255,.07);color:#fff;}',
    '.oc-cz-tabs button[data-active="1"]{background:rgba(255,255,255,.13);color:#fff;font-weight:600;}',
    '.oc-cz-body{padding:12px 14px 6px;overflow-y:auto;flex:1;min-height:120px;}',
    '.oc-cz-body::-webkit-scrollbar{width:8px;}.oc-cz-body::-webkit-scrollbar-thumb{background:rgba(255,255,255,.18);border-radius:4px;}',
    '.oc-cz-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 0;}',
    '.oc-cz-row+.oc-cz-row{border-top:1px solid rgba(255,255,255,.045);}',
    '.oc-cz-label{flex:1;min-width:0;}',
    '.oc-cz-label small{display:block;color:#8b8b9c;font-size:11px;line-height:1.3;margin-top:1px;}',
    '.oc-cz-ctl{display:flex;align-items:center;gap:8px;flex-shrink:0;}',
    '.oc-cz-pane{display:none;}.oc-cz-pane[data-active="1"]{display:block;}',
    '.oc-cz-range{width:132px;accent-color:#8b7bff;height:16px;cursor:pointer;}',
    '.oc-cz-val{width:38px;text-align:right;color:#c9c9d6;font-variant-numeric:tabular-nums;font-size:12px;flex-shrink:0;}',
    'input.oc-cz-text,select.oc-cz-select{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);color:#ececf2;border-radius:8px;padding:5px 8px;font:12px/1.3 "Inter","Segoe UI",system-ui,sans-serif;outline:none;width:170px;user-select:text;}',
    'input.oc-cz-text:focus,select.oc-cz-select:focus{border-color:#8b7bff;}',
    'select.oc-cz-select{width:150px;cursor:pointer;}select.oc-cz-select option{background:#1b1b22;color:#eee;}',
    'input.oc-cz-color{width:30px;height:24px;padding:0;border:1px solid rgba(255,255,255,.16);border-radius:7px;background:transparent;cursor:pointer;}',
    '.oc-cz-switch{position:relative;width:36px;height:20px;border-radius:10px;background:rgba(255,255,255,.16);cursor:pointer;transition:background .15s;flex-shrink:0;border:none;padding:0;}',
    '.oc-cz-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s;}',
    '.oc-cz-switch[data-on="1"]{background:#7a68ff;}.oc-cz-switch[data-on="1"]::after{transform:translateX(16px);}',
    '.oc-cz-btn{background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.12);color:#ececf2;border-radius:8px;padding:6px 10px;font:12px/1.2 inherit;cursor:pointer;}',
    '.oc-cz-btn:hover{background:rgba(255,255,255,.16);}',
    '.oc-cz-btn.primary{background:#6c5ce7;border-color:#7a68ff;}.oc-cz-btn.primary:hover{background:#7d6ff0;}',
    '.oc-cz-btn.danger{color:#ff9c9c;border-color:rgba(255,120,120,.3);}',
    '.oc-cz-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 14px;border-top:1px solid rgba(255,255,255,.08);font-size:11px;color:#8b8b9c;flex-wrap:wrap;}',
    '.oc-cz-status{color:#9fdf9f;}.oc-cz-status.oc-cz-err{color:#ff9c9c;}',
    '.oc-cz-code{width:100%;box-sizing:border-box;min-height:210px;max-height:42vh;resize:vertical;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.12);border-radius:10px;color:#dfe3f0;font:12px/1.5 "OpenMono",Consolas,"Cascadia Mono",monospace;padding:10px;outline:none;user-select:text;tab-size:2;white-space:pre;}',
    '.oc-cz-code:focus{border-color:#8b7bff;}',
    '.oc-cz-toolbar{display:flex;gap:6px;align-items:center;margin:8px 0 2px;flex-wrap:wrap;}',
    '.oc-cz-note{color:#8b8b9c;font-size:11px;line-height:1.4;margin:2px 0 8px;}',
    '.oc-cz-presets{display:flex;gap:6px;flex-wrap:wrap;margin:2px 0 10px;}',
    '.oc-cz-presets button{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.06);color:#d8d8e6;border-radius:999px;padding:4px 10px;font:11px/1.2 inherit;cursor:pointer;}',
    '.oc-cz-presets button:hover{background:rgba(255,255,255,.14);color:#fff;}',
    '.oc-cz-hidden{display:none!important;}',
    '#oc-cz-picker-box{position:fixed;z-index:2147483646;pointer-events:none;display:none;border:2px solid #8b7bff;background:rgba(124,92,255,.18);border-radius:4px;box-shadow:0 0 0 1px rgba(0,0,0,.55),0 0 0 9999px rgba(0,0,0,.22);transition:none;}',
    '#oc-cz-picker-tip{position:fixed;z-index:2147483647;pointer-events:none;display:none;max-width:540px;background:rgba(15,15,22,.97);color:#f0f0f6;border:1px solid rgba(255,255,255,.16);border-radius:10px;padding:8px 11px;font:12px/1.4 "Inter","Segoe UI",system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.55);white-space:normal;word-break:break-word;}',
    '#oc-cz-picker-tip b{color:#c9c2ff;font-weight:600;display:block;}',
    '#oc-cz-picker-tip small{display:block;color:#9a9aae;font-size:11px;margin-top:3px;}',
    '.oc-cz-rules{display:flex;flex-direction:column;gap:6px;margin-top:8px;}',
    '.oc-cz-rule{display:flex;align-items:flex-start;gap:8px;padding:8px 9px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:10px;}',
    '.oc-cz-rule .oc-cz-switch{margin-top:1px;width:30px;height:18px;}.oc-cz-rule .oc-cz-switch::after{width:14px;height:14px;}.oc-cz-rule .oc-cz-switch[data-on="1"]::after{transform:translateX(12px);}',
    '.oc-cz-rule-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;align-items:flex-start;}',
    '.oc-cz-rule-label{font-size:12px;color:#e6e6ef;word-break:break-word;}',
    '.oc-cz-rule-sel{font:10.5px/1.35 "OpenMono",Consolas,monospace;color:#8b8b9c;word-break:break-all;user-select:text;}',
    '.oc-cz-rule select{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);color:#dcdce8;border-radius:7px;padding:3px 5px;font:11px/1.2 inherit;outline:none;cursor:pointer;}',
    '.oc-cz-rule select option{background:#1b1b22;}',
    '.oc-cz-rule-del{width:22px;height:22px;flex-shrink:0;border:none;background:transparent;color:#9a9aae;border-radius:6px;cursor:pointer;font-size:13px;line-height:1;}',
    '.oc-cz-rule-del:hover{background:rgba(255,90,90,.18);color:#ff9c9c;}',
    '.oc-cz-empty{color:#8b8b9c;font-size:12px;padding:10px 2px;text-align:center;}',
    '.oc-cz-rule-meta{font-size:11px;color:#b9b9d0;font-variant-numeric:tabular-nums;}',
    '.oc-cz-rule-btns{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:1px;}',
    '.oc-cz-mini{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);color:#dcdce8;border-radius:7px;padding:2px 7px;font:11px/1.2 inherit;cursor:pointer;}',
    '.oc-cz-mini:hover{background:rgba(255,255,255,.16);color:#fff;}',
    '#oc-cz-move-bar{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;display:none;align-items:center;gap:8px;padding:7px 9px 7px 14px;background:rgba(16,16,22,.97);color:#e9e9ee;border:1px solid rgba(255,255,255,.16);border-radius:16px;box-shadow:0 12px 34px rgba(0,0,0,.55);font:12px/1.3 "Inter","Segoe UI",system-ui,sans-serif;user-select:none;max-width:calc(100vw - 24px);flex-wrap:wrap;justify-content:center;}',
    '#oc-cz-move-bar .oc-cz-move-hint{color:#c9c2ff;font-weight:600;}',
    '#oc-cz-move-bar small{color:#9a9aae;font-size:11px;}',
    '#oc-cz-move-bar .oc-cz-btn{padding:5px 10px;}'
  ].join('\n');

  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.indexOf('on') === 0 && typeof attrs[k] === 'function') e.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
      else if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    });
    if (children) (Array.isArray(children) ? children : [children]).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }

  function row(label, hint, ctl) {
    return el('div', { class: 'oc-cz-row' }, [el('div', { class: 'oc-cz-label' }, [el('span', { text: label }), hint ? el('small', { text: hint }) : null]), el('div', { class: 'oc-cz-ctl' }, ctl)]);
  }

  function ctlToggle(path, label, hint) {
    var btn = el('button', { class: 'oc-cz-switch', type: 'button', title: label });
    btn.addEventListener('click', function () {
      var cur = !!getPath(state.config, path);
      setPath(state.config, path, !cur);
      btn.setAttribute('data-on', !cur ? '1' : '0');
      onConfigEdited();
    });
    state.controls.push({ type: 'toggle', path: path, el: btn });
    return row(label, hint, btn);
  }

  function ctlSlider(path, label, hint, min, max, step, fmt) {
    var range = el('input', { class: 'oc-cz-range', type: 'range', min: min, max: max, step: step });
    var val = el('span', { class: 'oc-cz-val' });
    function show(v) { val.textContent = fmt ? fmt(v) : String(Math.round(parseFloat(v) * 100) / 100); }
    range.addEventListener('input', function () {
      var v = parseFloat(range.value);
      setPath(state.config, path, v);
      show(v);
      onConfigEdited();
    });
    state.controls.push({ type: 'slider', path: path, el: range, val: val, show: show });
    return row(label, hint, [range, val]);
  }

  function ctlColor(path, label, hint, withClear) {
    var color = el('input', { class: 'oc-cz-color', type: 'color' });
    var box = el('div', { class: 'oc-cz-ctl' });
    var clearBtn = null;
    color.addEventListener('input', function () {
      setPath(state.config, path, color.value);
      onConfigEdited();
    });
    box.appendChild(color);
    if (withClear) {
      clearBtn = el('button', { class: 'oc-cz-btn', type: 'button', text: 'авто', title: 'Сбросить (использовать цвет темы)' });
      clearBtn.addEventListener('click', function () {
        setPath(state.config, path, '');
        onConfigEdited();
        syncPanel();
      });
      box.appendChild(clearBtn);
    }
    state.controls.push({ type: 'color', path: path, el: color });
    return row(label, hint, box);
  }

  function ctlText(path, label, hint, placeholder) {
    var inp = el('input', { class: 'oc-cz-text', type: 'text', placeholder: placeholder || '', spellcheck: 'false' });
    var t = null;
    inp.addEventListener('input', function () {
      if (t) clearTimeout(t);
      t = setTimeout(function () { setPath(state.config, path, inp.value); onConfigEdited(); }, 450);
    });
    state.controls.push({ type: 'text', path: path, el: inp });
    return row(label, hint, inp);
  }

  function ctlSelect(path, label, hint, options) {
    var sel = el('select', { class: 'oc-cz-select' });
    options.forEach(function (o) { sel.appendChild(el('option', { value: o[0], text: o[1] })); });
    sel.addEventListener('change', function () { setPath(state.config, path, sel.value); onConfigEdited(); });
    state.controls.push({ type: 'select', path: path, el: sel });
    return row(label, hint, sel);
  }

  function buildPanel() {
    if (state.panelEl) return state.panelEl;
    var toggle = el('div', { id: 'oc-cz-toggle', title: 'Кастомайзер OpenCode (Alt+C)', text: '🎨' });
    toggle.addEventListener('click', function (e) { e.stopPropagation(); togglePanel(); });

    var panel = el('div', { id: 'oc-cz-panel', hidden: 'hidden' });
    var body = el('div', { class: 'oc-cz-body' });
    var tabs = el('div', { class: 'oc-cz-tabs' });

    var head = el('div', { class: 'oc-cz-head' }, [
      el('b', { text: '🎨 Кастомайзер OpenCode' }),
      el('div', { class: 'oc-cz-head-btns' }, [
        el('button', { class: 'oc-cz-iconbtn', type: 'button', title: 'Перечитать файлы', text: '⟳', onclick: function () { reloadAll(true); } }),
        el('button', { class: 'oc-cz-iconbtn', type: 'button', title: 'Закрыть (Alt+C)', text: '✕', onclick: function () { closePanel(); } })
      ])
    ]);

    var TAB_DEFS = [
      ['bg', 'Фон'], ['theme', 'Тема'], ['fx', 'Эффекты'], ['style', 'Стиль'], ['hide', 'Окна'], ['move', 'Двигать'], ['code', 'CSS/JS']
    ];
    var panes = {};
    TAB_DEFS.forEach(function (t) {
      var b = el('button', { type: 'button', text: t[1], 'data-tab': t[0] });
      b.addEventListener('click', function () { showTab(t[0]); });
      tabs.appendChild(b);
      var p = el('div', { class: 'oc-cz-pane', 'data-pane': t[0] });
      panes[t[0]] = p;
      body.appendChild(p);
    });

    // --- Фон ---
    var bgPane = panes.bg;
    bgPane.appendChild(el('div', { class: 'oc-cz-note', text: 'Картинка берётся из папки wallpapers/. Назови файл wallpaper.jpg (или png/webp/gif/svg) — он подхватится сам. Или выбери файл кнопкой.' }));
    bgPane.appendChild(ctlToggle('wallpaper.enabled', 'Обои', 'Показывать фоновую картинку'));
    bgPane.appendChild(ctlText('wallpaper.file', 'Файл', 'auto = искать wallpapers/wallpaper.*; или имя файла в папке', 'auto'));
    var fileInput = el('input', { type: 'file', accept: 'image/*', class: 'oc-cz-hidden' });
    var pickBtn = el('button', { class: 'oc-cz-btn primary', type: 'button', text: 'Выбрать картинку…' });
    pickBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      var ext = (/(\.[a-z0-9]+)$/i.exec(f.name) || [0, '.png'])[1].toLowerCase();
      var rel = 'wallpapers/custom-' + Date.now() + ext;
      setStatus('Загружаю картинку…', false);
      f.arrayBuffer().then(function (buf) { return saveBytes(rel, new Uint8Array(buf)); }).then(function () {
        state.config.wallpaper.file = rel;
        state.config.wallpaper.enabled = true;
        state.wallpaper = { fileCfg: null, path: null, done: false };
        onConfigEdited();
        syncPanel();
        setStatus('Картинка установлена ✓', false);
      }).catch(function (e) { setStatus('Не удалось сохранить картинку: ' + e.message, true); });
      fileInput.value = '';
    });
    var pickRow = el('div', { class: 'oc-cz-toolbar' }, [pickBtn, fileInput]);
    bgPane.appendChild(pickRow);
    bgPane.appendChild(ctlSlider('wallpaper.opacity', 'Яркость картинки', 'Непрозрачность слоя обоев', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    bgPane.appendChild(ctlSlider('wallpaper.dim', 'Затемнение', 'Затемняющая плёнка поверх обоев', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    bgPane.appendChild(ctlSlider('wallpaper.blur', 'Размытие обоев', 'px', 0, 40, 1, function (v) { return Math.round(v) + 'px'; }));
    bgPane.appendChild(ctlSlider('wallpaper.brightness', 'Яркость', 'Множитель яркости', 0.3, 2, 0.01, function (v) { return Math.round(v * 100) / 100; }));
    bgPane.appendChild(ctlSelect('wallpaper.fit', 'Вписать', '', [['cover', 'Заполнить (cover)'], ['contain', 'Вместить (contain)'], ['fill', 'Растянуть (fill)'], ['tile', 'Плитка (tile)']]));
    bgPane.appendChild(ctlSelect('wallpaper.position', 'Позиция', '', [['center', 'По центру'], ['top', 'Сверху'], ['bottom', 'Снизу'], ['left', 'Слева'], ['right', 'Справа']]));

    // --- Тема ---
    var thPane = panes.theme;
    thPane.appendChild(el('div', { class: 'oc-cz-note', text: 'Прозрачность подложек работает, когда включены обои. Акцент меняет интерактивные элементы и подсветку.' }));
    thPane.appendChild(ctlToggle('theme.enabled', 'Кастомизация темы', 'Прозрачность, акцент, текст, радиус, vars'));
    thPane.appendChild(ctlSlider('theme.backgroundAlpha', 'Плотность подложек', '0% — интерфейс полностью прозрачный, 100% — плотный', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    thPane.appendChild(ctlColor('theme.background', 'Цвет подложки', 'Пусто = цвет текущей темы приложения', true));
    thPane.appendChild(ctlColor('theme.accent', 'Акцент', 'Пусто = акцент текущей темы', true));
    thPane.appendChild(ctlColor('theme.text', 'Цвет текста', 'Пусто = цвет текущей темы', true));
    var radiusRange = el('input', { class: 'oc-cz-range', type: 'range', min: 0, max: 24, step: 1 });
    var radiusVal = el('span', { class: 'oc-cz-val', text: 'авто' });
    radiusRange.addEventListener('input', function () {
      var v = parseFloat(radiusRange.value);
      setPath(state.config, 'theme.radius', v <= 0 ? null : v);
      radiusVal.textContent = v <= 0 ? 'авто' : v + 'px';
      onConfigEdited();
    });
    state.controls.push({ type: 'radius', path: 'theme.radius', el: radiusRange, val: radiusVal });
    thPane.appendChild(row('Скругление углов', 'Сдвинь, чтобы задать радиус; 0 = как в приложении', [radiusRange, radiusVal]));
    thPane.appendChild(el('div', { class: 'oc-cz-note', text: 'Пресеты акцента:' }));
    var presets = el('div', { class: 'oc-cz-presets' });
    [['', 'Авто'], ['#7c5cff', 'Фиолет'], ['#22d3ee', 'Циан'], ['#f472b6', 'Розовый'], ['#f97316', 'Оранж'], ['#22c55e', 'Зелёный'], ['#eab308', 'Золото'], ['#ef4444', 'Красный']].forEach(function (p) {
      var b = el('button', { type: 'button', text: p[1] });
      b.addEventListener('click', function () { state.config.theme.accent = p[0]; state.config.theme.enabled = true; onConfigEdited(); syncPanel(); });
      presets.appendChild(b);
    });
    thPane.appendChild(presets);

    // --- Эффекты ---
    var fxPane = panes.fx;
    fxPane.appendChild(ctlToggle('effects.enabled', 'Эффекты', 'Общий выключатель оверлейных эффектов'));
    fxPane.appendChild(ctlToggle('effects.glass', 'Стекло (blur)', 'Размытие обоев под интерфейсом (работает с обоями)'));
    fxPane.appendChild(ctlSlider('effects.glassBlur', 'Сила стекла', 'px', 0, 40, 1, function (v) { return Math.round(v) + 'px'; }));
    fxPane.appendChild(ctlSlider('effects.glow', 'Свечение акцента', '', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    fxPane.appendChild(ctlSlider('effects.scanlines', 'CRT-полосы', 'Тонкие горизонтальные линии', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    fxPane.appendChild(ctlSlider('effects.crt', 'Мерцание CRT', 'Работает вместе с полосами', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    fxPane.appendChild(ctlSlider('effects.grain', 'Плёнка / зерно', 'Шум поверх изображения', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    fxPane.appendChild(ctlSlider('effects.vignette', 'Виньетка', 'Затемнение краёв', 0, 1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));

    // --- Стиль ---
    var stPane = panes.style;
    stPane.appendChild(el('div', { class: 'oc-cz-note', text: 'Шрифты: можно указать любые установленные в системе (точные имена). Пусто = шрифт приложения.' }));
    stPane.appendChild(ctlToggle('fonts.enabled', 'Свои шрифты', 'Переопределять шрифт интерфейса и кода'));
    stPane.appendChild(ctlText('fonts.ui', 'Шрифт интерфейса', 'Например: Segoe UI Variable, Segoe UI, sans-serif', 'Inter, Segoe UI, sans-serif'));
    stPane.appendChild(ctlText('fonts.mono', 'Моно-шрифт (код)', 'Например: JetBrains Mono, Consolas, monospace', 'JetBrains Mono, Consolas, monospace'));
    var zoomRange = el('input', { class: 'oc-cz-range', type: 'range', min: 0.7, max: 1.3, step: 0.01 });
    var zoomVal = el('span', { class: 'oc-cz-val' });
    zoomRange.addEventListener('input', function () { var v = parseFloat(zoomRange.value); setPath(state.config, 'ui.zoom', v); zoomVal.textContent = Math.round(v * 100) + '%'; onConfigEdited(); });
    state.controls.push({ type: 'slider', path: 'ui.zoom', el: zoomRange, val: zoomVal, show: function (v) { zoomVal.textContent = Math.round(v * 100) + '%'; } });
    stPane.appendChild(row('Масштаб интерфейса', '100% — как обычно', [zoomRange, zoomVal]));
    var resetBtn = el('button', { class: 'oc-cz-btn', type: 'button', text: 'Сбросить всё к настройкам по умолчанию' });
    resetBtn.addEventListener('click', function () {
      var file = state.config.wallpaper && state.config.wallpaper.file;
      state.config = deepMerge(DEFAULTS, { wallpaper: { file: file || 'auto' } });
      state.wallpaper = { fileCfg: null, path: null, done: false };
      onConfigEdited(true); syncPanel();
    });
    var resetRow = el('div', { class: 'oc-cz-toolbar' }, [resetBtn]);
    stPane.appendChild(resetRow);

    // --- Окна (скрытие элементов) ---
    var hidePane = panes.hide;
    hidePane.appendChild(el('div', { class: 'oc-cz-note', text: 'Скрывай любые элементы и целые окна приложения. Нажми кнопку — панель свернётся, наведи курсор на элемент и кликни. Колесо мыши или ↑↓ выбирают родителя, Esc — отмена. Правила сохраняются в config.json → layout.hidden и действуют при каждом запуске.' }));
    var pickBtn2 = el('button', { class: 'oc-cz-btn primary', type: 'button', text: '🎯 Выбрать элемент на экране' });
    pickBtn2.addEventListener('click', function () { startPicker(); });
    var clearAllBtn = el('button', { class: 'oc-cz-btn danger', type: 'button', text: 'Показать всё' });
    clearAllBtn.addEventListener('click', function () {
      var r = getHiddenRules();
      if (!r.length) { setStatus('Список скрытого пуст', false); return; }
      if (window.confirm('Удалить все правила скрытия (' + r.length + ')?')) {
        state.config.layout.hidden = [];
        onConfigEdited();
        renderRules();
      }
    });
    hidePane.appendChild(el('div', { class: 'oc-cz-toolbar' }, [pickBtn2, clearAllBtn]));
    hidePane.appendChild(el('div', { id: 'oc-cz-rules', class: 'oc-cz-rules' }));

    // --- Двигать (перемещение элементов) ---
    var movePane = panes.move;
    movePane.appendChild(el('div', { class: 'oc-cz-note', text: 'Перемещай любые элементы и целые окна. Нажми кнопку — панель свернётся, наведи курсор и кликни по элементу, затем тяни его мышью или сдвигай стрелками (Shift — быстрее). Enter, Esc или «Готово» — сохранить. Смещения хранятся в config.json → layout.moved.' }));
    var moveBtn = el('button', { class: 'oc-cz-btn primary', type: 'button', text: '✥ Двигать элемент на экране' });
    moveBtn.addEventListener('click', function () { startPicker('move'); });
    var resetAllMoved = el('button', { class: 'oc-cz-btn danger', type: 'button', text: 'Вернуть всё на место' });
    resetAllMoved.addEventListener('click', function () {
      var r = getMovedRules();
      if (!r.length) { setStatus('Список перемещений пуст', false); return; }
      if (window.confirm('Вернуть все элементы на свои места (' + r.length + ')?')) {
        state.config.layout.moved = [];
        onConfigEdited();
        renderMoved();
      }
    });
    movePane.appendChild(el('div', { class: 'oc-cz-toolbar' }, [moveBtn, resetAllMoved]));
    movePane.appendChild(el('div', { id: 'oc-cz-moved', class: 'oc-cz-rules' }));

    // --- CSS/JS ---
    var cdPane = panes.code;
    var cssArea = el('textarea', { class: 'oc-cz-code', spellcheck: 'false', placeholder: '/* custom.css */' });
    var jsArea = el('textarea', { class: 'oc-cz-code', spellcheck: 'false', placeholder: '// custom.js' });
    state.cssArea = cssArea; state.jsArea = jsArea;
    var cssLabel = el('div', { class: 'oc-cz-note', text: 'custom.css — произвольный CSS поверх всего интерфейса' });
    var cssBar = el('div', { class: 'oc-cz-toolbar' }, [el('button', { class: 'oc-cz-btn primary', type: 'button', text: 'Сохранить CSS', onclick: function () { saveCode('custom.css', cssArea.value); } })]);
    var jsLabel = el('div', { class: 'oc-cz-note', text: 'custom.js — произвольный JavaScript в окне приложения (доступен объект api)' });
    var jsBar = el('div', { class: 'oc-cz-toolbar' }, [el('button', { class: 'oc-cz-btn primary', type: 'button', text: 'Сохранить JS и запустить', onclick: function () { saveCode('custom.js', jsArea.value); } })]);
    cdPane.appendChild(cssLabel); cdPane.appendChild(cssArea); cdPane.appendChild(cssBar);
    cdPane.appendChild(jsLabel); cdPane.appendChild(jsArea); cdPane.appendChild(jsBar);

    var status = el('span', { id: 'oc-cz-status', class: 'oc-cz-status', text: 'Готово' });
    var foot = el('div', { class: 'oc-cz-foot' }, [status, el('span', { text: 'v' + VERSION + ' · Alt+C' })]);
    state.statusEl = status;

    panel.appendChild(head); panel.appendChild(tabs); panel.appendChild(body); panel.appendChild(foot);

    // клики внутри панели не всплывают наружу
    panel.addEventListener('keydown', function (e) { e.stopPropagation(); });
    panel.addEventListener('keyup', function (e) { e.stopPropagation(); });

    document.body.appendChild(toggle);
    document.body.appendChild(panel);
    state.panelEl = panel;
    state.toggleEl = toggle;
    showTab(state.tab);
    return panel;
  }

  /* ---------------------------------------------------------- скрытие элементов и окон (picker) */

  var picker = { active: false, stack: [], depth: 0, x: 0, y: 0, action: 'hide' };

  function isOurs(node) {
    try {
      return !!(node && node.closest && node.closest('#oc-cz-panel, #oc-cz-toggle, #oc-cz-picker-box, #oc-cz-picker-tip, #oc-cz-rules, #oc-customizer-bg, #oc-customizer-fx, #oc-cz-probe, #oc-customizer-style, #oc-customizer-panel-css, #oc-customizer-user-css'));
    } catch (e) { return false; }
  }

  function getHiddenRules() {
    if (!state.config) return [];
    if (!isObj(state.config.layout)) state.config.layout = {};
    if (!Array.isArray(state.config.layout.hidden)) state.config.layout.hidden = [];
    return state.config.layout.hidden;
  }

  function pickerEls() {
    if (!state.pickerBox || !document.getElementById('oc-cz-picker-box')) {
      state.pickerBox = el('div', { id: 'oc-cz-picker-box' });
      state.pickerTip = el('div', { id: 'oc-cz-picker-tip' });
      document.body.appendChild(state.pickerBox);
      document.body.appendChild(state.pickerTip);
    }
    return { box: state.pickerBox, tip: state.pickerTip };
  }

  function attrSel(attr, v) {
    return '[' + attr + '="' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]';
  }

  function describeEl(node) {
    if (!node) return '';
    var tag = node.tagName.toLowerCase();
    var attrs = ['data-component', 'data-testid', 'data-slot', 'aria-label', 'role'].filter(function (a) { return node.getAttribute && node.getAttribute(a); });
    var s = '<' + tag + (node.id ? '#' + node.id : '') + (attrs.length ? ' ' + attrs.map(function (a) { return a + '="' + String(node.getAttribute(a)).slice(0, 40) + '"'; }).join(' ') : '') + '>';
    var text = '';
    try {
      var direct = Array.prototype.slice.call(node.childNodes).filter(function (n) { return n.nodeType === 3; }).map(function (n) { return n.textContent; }).join(' ').replace(/\s+/g, ' ').trim();
      if (!direct) direct = String(node.textContent || '').replace(/\s+/g, ' ').trim();
      if (direct) text = ' «' + direct.slice(0, 46) + (direct.length > 46 ? '…' : '') + '»';
    } catch (e) {}
    return s + text;
  }

  function isUniqueSel(sel, node) {
    try { var list = document.querySelectorAll(sel); return list.length === 1 && list[0] === node; } catch (e) { return false; }
  }

  function semanticSelector(node) {
    if (!node || node.nodeType !== 1) return null;
    if (node.id && !/^\d/.test(node.id) && isUniqueSel('#' + cssEscape(node.id), node)) return '#' + cssEscape(node.id);
    var attrs = ['data-component', 'data-testid', 'data-slot', 'data-panel', 'data-pane', 'data-kind', 'aria-label', 'name'];
    for (var i = 0; i < attrs.length; i++) {
      var a = attrs[i], v = node.getAttribute && node.getAttribute(a);
      if (v && v.length <= 80 && !/[\n\r]/.test(v)) {
        var sel = node.tagName.toLowerCase() + attrSel(a, v);
        if (isUniqueSel(sel, node)) return sel;
      }
    }
    return null;
  }

  function selectorFor(node) {
    if (!node || node.nodeType !== 1) return 'body';
    var own = semanticSelector(node);
    if (own) return own;
    var parts = [];
    var cur = node;
    var guard = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && guard++ < 80) {
      var sem = semanticSelector(cur);
      if (sem) { parts.unshift(sem); cur = null; break; }
      var tag = cur.tagName.toLowerCase();
      var idx = 1, sib = cur;
      while ((sib = sib.previousElementSibling)) { if (sib.tagName === cur.tagName) idx++; }
      parts.unshift(tag + ':nth-of-type(' + idx + ')');
      cur = cur.parentElement;
    }
    if (cur) parts.unshift('body');
    return parts.join(' > ');
  }

  function pickerStackAt(x, y) {
    var node = document.elementFromPoint(x, y);
    var stack = [];
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement && node.id !== 'root' && !isOurs(node)) {
      stack.push(node);
      node = node.parentElement;
    }
    return stack;
  }

  function paintPicker() {
    var els = pickerEls();
    var target = picker.stack[picker.depth];
    if (!target) { els.box.style.display = 'none'; els.tip.style.display = 'none'; return; }
    var r = target.getBoundingClientRect();
    els.box.style.display = 'block';
    els.box.style.left = Math.max(0, r.left) + 'px';
    els.box.style.top = Math.max(0, r.top) + 'px';
    els.box.style.width = Math.max(1, r.width) + 'px';
    els.box.style.height = Math.max(1, r.height) + 'px';

    els.tip.innerHTML = '';
    var b = document.createElement('b'); b.textContent = describeEl(target);
    var selLine = document.createElement('div');
    selLine.style.cssText = 'font:10.5px/1.35 Consolas,monospace;color:#9a9aae;word-break:break-all;margin-top:2px;';
    selLine.textContent = selectorFor(target);
    var hint = document.createElement('small');
    var actTxt = picker.action === 'move' ? 'Клик — выбрать для перемещения' : 'Клик — скрыть';
    hint.textContent = actTxt + ' · Колесо / ↑↓ — выбрать родителя (уровень ' + (picker.depth + 1) + ' из ' + picker.stack.length + ') · Esc — отмена';
    els.tip.appendChild(b); els.tip.appendChild(selLine); els.tip.appendChild(hint);
    els.tip.style.display = 'block';

    var tw = els.tip.offsetWidth || 340, th = els.tip.offsetHeight || 64;
    var tx = clamp(picker.x + 14, 8, Math.max(8, innerWidth - tw - 8));
    var ty = picker.y + 18;
    if (ty + th > innerHeight - 8) ty = Math.max(8, picker.y - th - 12);
    els.tip.style.left = tx + 'px';
    els.tip.style.top = ty + 'px';
  }

  function onPickerMove(e) {
    if (!picker.active) return;
    picker.x = e.clientX; picker.y = e.clientY;
    var stack = pickerStackAt(e.clientX, e.clientY);
    if (!picker.stack.length || stack[0] !== picker.stack[0]) picker.depth = 0;
    picker.stack = stack;
    if (picker.depth > picker.stack.length - 1) picker.depth = Math.max(0, picker.stack.length - 1);
    paintPicker();
  }

  function onPickerWheel(e) {
    if (!picker.active) return;
    e.preventDefault(); e.stopPropagation();
    var stack = pickerStackAt(e.clientX, e.clientY);
    if (!stack.length) return;
    var baseChanged = stack[0] !== picker.stack[0];
    picker.stack = stack;
    if (baseChanged) picker.depth = 0;
    picker.depth = clamp(picker.depth + (e.deltaY > 0 ? 1 : -1), 0, stack.length - 1);
    picker.x = e.clientX; picker.y = e.clientY;
    paintPicker();
  }

  function onPickerBlock(e) {
    if (!picker.active) return;
    e.preventDefault(); e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }

  function onPickerClick(e) {
    if (!picker.active) return;
    e.preventDefault(); e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    var target = picker.stack[picker.depth];
    if (!target) return;
    if (picker.action === 'move') { stopPicker(false); beginMove(target); return; }
    addHiddenRule(target);
    stopPicker();
  }

  function onPickerKey(e) {
    if (!picker.active) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopPicker(); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault(); e.stopPropagation();
      if (!picker.stack.length) return;
      picker.depth = clamp(picker.depth + (e.key === 'ArrowUp' ? 1 : -1), 0, picker.stack.length - 1);
      paintPicker();
    }
  }

  var PICKER_EVENTS = [
    ['mousemove', onPickerMove], ['wheel', onPickerWheel], ['click', onPickerClick],
    ['mousedown', onPickerBlock], ['pointerdown', onPickerBlock], ['mouseup', onPickerBlock],
    ['pointerup', onPickerBlock], ['dblclick', onPickerBlock], ['contextmenu', onPickerBlock],
    ['keydown', onPickerKey], ['keyup', onPickerBlock]
  ];

  function startPicker(action) {
    if (!state.config || picker.active || mover.active) return;
    picker.action = action === 'move' ? 'move' : 'hide';
    ensureDomSafe();
    pickerEls();
    picker.active = true; picker.stack = []; picker.depth = 0;
    if (state.panelEl) state.panelEl.hidden = true;
    state.panelOpen = false;
    if (state.toggleEl) state.toggleEl.style.display = 'none';
    PICKER_EVENTS.forEach(function (ev) { document.addEventListener(ev[0], ev[1], true); });
  }

  function stopPicker(reopen) {
    if (!picker.active) return;
    picker.active = false;
    PICKER_EVENTS.forEach(function (ev) { document.removeEventListener(ev[0], ev[1], true); });
    var els = pickerEls();
    els.box.style.display = 'none';
    els.tip.style.display = 'none';
    if (state.toggleEl) state.toggleEl.style.display = 'flex';
    if (reopen !== false) openPanel();
  }

  function addHiddenRule(target) {
    var rules = getHiddenRules();
    var sel = selectorFor(target);
    var label = describeEl(target);
    var existing = null;
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (typeof r === 'string') { r = normalizeRule(r, i); rules[i] = r; }
      if (r && r.selector === sel) { existing = r; break; }
    }
    if (existing) { existing.enabled = true; if (!existing.mode) existing.mode = 'hide'; }
    else rules.push({ id: 'h_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), selector: sel, label: label, enabled: true, mode: 'hide' });
    onConfigEdited();
    renderRules();
    setStatus('Элемент скрыт ✓', false);
  }

  function normalizeRule(r, i) {
    if (r && typeof r === 'object') {
      if (!r.id) r.id = 'h_' + i + '_' + Math.random().toString(36).slice(2, 6);
      if (!r.mode) r.mode = 'hide';
      if (r.enabled === undefined) r.enabled = true;
      if (!r.label) r.label = r.selector;
      return r;
    }
    return { id: 'h_' + i + '_' + Math.random().toString(36).slice(2, 6), selector: String(r || ''), label: String(r || ''), enabled: true, mode: 'hide' };
  }

  function renderRules() {
    var box = document.getElementById('oc-cz-rules');
    if (!box) return;
    var rules = getHiddenRules();
    for (var i = 0; i < rules.length; i++) rules[i] = normalizeRule(rules[i], i);
    box.innerHTML = '';
    if (!rules.length) {
      box.appendChild(el('div', { class: 'oc-cz-empty', text: 'Пока ничего не скрыто. Нажми «Выбрать элемент на экране» и кликни по тому, что хочешь убрать.' }));
      return;
    }
    rules.forEach(function (rule, index) {
      var sw = el('button', { class: 'oc-cz-switch', type: 'button', title: 'Вкл/выкл правило', 'data-on': rule.enabled !== false ? '1' : '0' });
      sw.addEventListener('click', function () {
        rule.enabled = !(rule.enabled !== false);
        sw.setAttribute('data-on', rule.enabled ? '1' : '0');
        onConfigEdited();
      });
      var main = el('div', { class: 'oc-cz-rule-main' }, [
        el('div', { class: 'oc-cz-rule-label', text: rule.label || rule.selector }),
        el('div', { class: 'oc-cz-rule-sel', text: rule.selector })
      ]);
      var sel = el('select', { title: 'Режим' });
      [['hide', 'Скрыть (без места)'], ['invisible', 'Невидимка (место остаётся)'], ['pass', 'Пропускать клики']].forEach(function (m) {
        sel.appendChild(el('option', { value: m[0], text: m[1] }));
      });
      sel.value = rule.mode || 'hide';
      sel.addEventListener('change', function () { rule.mode = sel.value; onConfigEdited(); });
      main.appendChild(sel);
      var del = el('button', { class: 'oc-cz-rule-del', type: 'button', title: 'Удалить правило', text: '✕' });
      del.addEventListener('click', function () { rules.splice(index, 1); onConfigEdited(); renderRules(); });
      box.appendChild(el('div', { class: 'oc-cz-rule' }, [sw, main, del]));
    });
  }

  /* ---------------------------------------------------------- перемещение элементов и окон (mover) */

  var mover = { active: false, dragging: false, target: null, selector: '', label: '', dx: 0, dy: 0, startX: 0, startY: 0, baseDx: 0, baseDy: 0, existing: null };

  function getMovedRules() {
    if (!state.config) return [];
    if (!isObj(state.config.layout)) state.config.layout = {};
    if (!Array.isArray(state.config.layout.moved)) state.config.layout.moved = [];
    return state.config.layout.moved;
  }

  function moveBarEls() {
    if (!state.moveBar || !document.getElementById('oc-cz-move-bar')) {
      var bar = el('div', { id: 'oc-cz-move-bar' });
      var hint = el('span', { class: 'oc-cz-move-hint', text: '✥ Двигай элемент' });
      var info = el('small', { id: 'oc-cz-move-info', text: 'тяни мышью · стрелки — 1px (Shift — 10px) · Enter / Esc — готово' });
      var reset = el('button', { class: 'oc-cz-btn', type: 'button', text: 'Сброс' });
      reset.addEventListener('click', function (e) { e.stopPropagation(); mover.dx = 0; mover.dy = 0; applyMovePreview(); });
      var done = el('button', { class: 'oc-cz-btn primary', type: 'button', text: 'Готово ✓' });
      done.addEventListener('click', function (e) { e.stopPropagation(); finishMove(true); });
      bar.appendChild(hint); bar.appendChild(info); bar.appendChild(reset); bar.appendChild(done);
      document.body.appendChild(bar);
      state.moveBar = bar; state.moveInfo = info;
    }
    return { bar: state.moveBar, info: state.moveInfo };
  }

  function findMovedRule(sel) {
    var rules = getMovedRules();
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r && typeof r === 'object' && r.selector === sel) return r;
    }
    return null;
  }

  function moverIsBar(e) {
    try { return !!(e.target && e.target.closest && e.target.closest('#oc-cz-move-bar')); } catch (_) { return false; }
  }

  function beginMove(target) {
    mover.active = true; mover.dragging = false; mover.target = target;
    mover.selector = selectorFor(target); mover.label = describeEl(target);
    mover.existing = findMovedRule(mover.selector);
    mover.dx = mover.existing ? (Number(mover.existing.dx) || 0) : 0;
    mover.dy = mover.existing ? (Number(mover.existing.dy) || 0) : 0;
    if (state.toggleEl) state.toggleEl.style.display = 'none';
    var b = moveBarEls(); b.bar.style.display = 'flex';
    var els = pickerEls();
    els.tip.style.display = 'none';
    MOVE_EVENTS.forEach(function (ev) { document.addEventListener(ev[0], ev[1], true); });
    applyMovePreview();
  }

  function applyMovePreview() {
    if (!mover.target) return;
    if (!document.contains(mover.target)) {
      try { var again = document.querySelector(mover.selector); if (again) mover.target = again; } catch (e) {}
    }
    var t = mover.target;
    if (t && t.style) t.style.setProperty('translate', mover.dx + 'px ' + mover.dy + 'px', 'important');
    var els = pickerEls();
    if (t && document.contains(t)) {
      var r = t.getBoundingClientRect();
      els.box.style.display = 'block';
      els.box.style.left = Math.max(0, r.left) + 'px';
      els.box.style.top = Math.max(0, r.top) + 'px';
      els.box.style.width = Math.max(1, r.width) + 'px';
      els.box.style.height = Math.max(1, r.height) + 'px';
    }
    var info = document.getElementById('oc-cz-move-info');
    if (info) {
      info.textContent = 'Δx: ' + Math.round(mover.dx) + 'px · Δy: ' + Math.round(mover.dy) + 'px · тяни мышью · стрелки — 1px (Shift — 10px) · Enter / Esc — готово';
    }
  }

  function onMoveMouseDown(e) {
    if (!mover.active || moverIsBar(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    mover.dragging = true;
    mover.startX = e.clientX; mover.startY = e.clientY;
    mover.baseDx = mover.dx; mover.baseDy = mover.dy;
    document.body.style.cursor = 'grabbing';
  }

  function onMoveMouseMove(e) {
    if (!mover.active) return;
    if (mover.dragging) {
      mover.dx = Math.round(mover.baseDx + (e.clientX - mover.startX));
      mover.dy = Math.round(mover.baseDy + (e.clientY - mover.startY));
      applyMovePreview();
    }
    if (!moverIsBar(e)) { e.preventDefault(); e.stopPropagation(); }
  }

  function onMoveMouseUp(e) {
    if (!mover.active || moverIsBar(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    if (mover.dragging) { mover.dragging = false; document.body.style.cursor = ''; }
  }

  function onMoveClick(e) {
    if (!mover.active || moverIsBar(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }

  function onMoveWheel(e) {
    if (!mover.active || moverIsBar(e)) return;
    e.preventDefault(); e.stopPropagation();
  }

  function onMoveKey(e) {
    if (!mover.active) return;
    var step = e.shiftKey ? 10 : 1;
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      finishMove(true);
      return;
    }
    if (e.key === 'ArrowLeft') mover.dx -= step;
    else if (e.key === 'ArrowRight') mover.dx += step;
    else if (e.key === 'ArrowUp') mover.dy -= step;
    else if (e.key === 'ArrowDown') mover.dy += step;
    else return;
    e.preventDefault(); e.stopPropagation();
    applyMovePreview();
  }

  var MOVE_EVENTS = [
    ['mousedown', onMoveMouseDown], ['mousemove', onMoveMouseMove], ['mouseup', onMoveMouseUp],
    ['click', onMoveClick], ['dblclick', onMoveClick], ['contextmenu', onMoveClick],
    ['wheel', onMoveWheel], ['keydown', onMoveKey]
  ];

  function finishMove(commit) {
    if (!mover.active) return;
    mover.active = false; mover.dragging = false;
    MOVE_EVENTS.forEach(function (ev) { document.removeEventListener(ev[0], ev[1], true); });
    document.body.style.cursor = '';
    var b = moveBarEls(); b.bar.style.display = 'none';
    var els = pickerEls(); els.box.style.display = 'none'; els.tip.style.display = 'none';
    if (state.toggleEl) state.toggleEl.style.display = 'flex';
    var target = mover.target, sel = mover.selector, label = mover.label;
    var dx = Math.round(mover.dx), dy = Math.round(mover.dy), existing = mover.existing;
    mover.target = null;
    if (commit) {
      var rules = getMovedRules();
      if (dx === 0 && dy === 0) {
        if (existing) { var idx = rules.indexOf(existing); if (idx >= 0) rules.splice(idx, 1); }
      } else if (existing) {
        existing.dx = dx; existing.dy = dy; existing.enabled = true;
        if (!existing.label) existing.label = label;
      } else {
        rules.push({ id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), selector: sel, label: label, dx: dx, dy: dy, enabled: true });
      }
    }
    // применяем CSS из конфига, затем снимаем инлайн-превью (чтобы не дублировать transform)
    applyAll().then(function () { try { if (target && target.style) target.style.removeProperty('translate'); } catch (e) {} });
    if (commit) {
      onConfigEdited();
      setStatus(dx === 0 && dy === 0 ? 'Возвращено на место' : 'Перемещено ✓ (' + dx + ', ' + dy + ' px)', false);
    }
    openPanel();
    showTab('move');
  }

  function renderMoved() {
    var box = document.getElementById('oc-cz-moved');
    if (!box) return;
    var rules = getMovedRules();
    box.innerHTML = '';
    if (!rules.length) {
      box.appendChild(el('div', { class: 'oc-cz-empty', text: 'Пока ничего не перемещено. Нажми «Двигать элемент на экране», выбери элемент и перетащи его мышью.' }));
      return;
    }
    rules.forEach(function (rule, index) {
      if (!rule || typeof rule !== 'object') return;
      var sw = el('button', { class: 'oc-cz-switch', type: 'button', title: 'Вкл/выкл', 'data-on': rule.enabled !== false ? '1' : '0' });
      sw.addEventListener('click', function () {
        rule.enabled = !(rule.enabled !== false);
        sw.setAttribute('data-on', rule.enabled ? '1' : '0');
        onConfigEdited();
      });
      var reset = el('button', { class: 'oc-cz-mini', type: 'button', title: 'Вернуть на место (0, 0)', text: '↺ на место' });
      reset.addEventListener('click', function () { rule.dx = 0; rule.dy = 0; onConfigEdited(); renderMoved(); });
      var main = el('div', { class: 'oc-cz-rule-main' }, [
        el('div', { class: 'oc-cz-rule-label', text: rule.label || rule.selector }),
        el('div', { class: 'oc-cz-rule-sel', text: rule.selector }),
        el('div', { class: 'oc-cz-rule-btns' }, [
          el('span', { class: 'oc-cz-rule-meta', text: 'Δx: ' + Math.round(Number(rule.dx) || 0) + ' px · Δy: ' + Math.round(Number(rule.dy) || 0) + ' px' }),
          reset
        ])
      ]);
      var del = el('button', { class: 'oc-cz-rule-del', type: 'button', title: 'Удалить правило', text: '✕' });
      del.addEventListener('click', function () { rules.splice(index, 1); onConfigEdited(); renderMoved(); });
      box.appendChild(el('div', { class: 'oc-cz-rule' }, [sw, main, del]));
    });
  }

  function saveCode(rel, text) {
    setStatus('Сохраняю ' + rel + '…', false);
    saveText(rel, text).then(function () {
      if (rel === (state.config.customCss || 'custom.css')) { state.cssText = text; state.cssHash = text; applyUserCss(); }
      else if (rel === (state.config.customJs || 'custom.js')) { state.jsText = text; runUserJs(); state.customJsLoadedHash = text; }
      setStatus('Сохранено ✓', false);
      applyAll();
    }).catch(function (e) { setStatus('Не сохранилось: ' + e.message, true); });
  }

  function refreshCodeTab() {
    if (!state.cssArea) return;
    if (document.activeElement !== state.cssArea) state.cssArea.value = state.cssText || '';
    if (document.activeElement !== state.jsArea) state.jsArea.value = state.jsText || '';
  }

  function showTab(name) {
    state.tab = name;
    var panel = state.panelEl;
    if (!panel) return;
    var buttons = panel.querySelectorAll('.oc-cz-tabs button');
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute('data-active', buttons[i].getAttribute('data-tab') === name ? '1' : '0');
    var panes = panel.querySelectorAll('.oc-cz-pane');
    for (var j = 0; j < panes.length; j++) panes[j].setAttribute('data-active', panes[j].getAttribute('data-pane') === name ? '1' : '0');
    if (name === 'code') refreshCodeTab();
  }

  function syncPanel() {
    if (!state.config) return;
    state.controls.forEach(function (c) {
      var v = getPath(state.config, c.path);
      if (c.type === 'toggle') { c.el.setAttribute('data-on', v ? '1' : '0'); }
      else if (c.type === 'slider') { var n = num(v, 0); c.el.value = n; if (c.show) c.show(n); }
      else if (c.type === 'radius') { var r = (v === null || v === undefined || v === '' || !isFinite(parseFloat(v))) ? 0 : parseFloat(v); c.el.value = r; c.val.textContent = parseFloat(c.el.value) <= 0 ? 'авто' : c.el.value + 'px'; }
      else if (c.type === 'color') {
        var col = v ? parseColor(v) : null;
        c.el.value = col ? hex(col) : '#808080';
        c.el.style.opacity = v ? '1' : '0.45';
      }
      else if (c.type === 'text') { if (document.activeElement !== c.el) c.el.value = v == null ? '' : String(v); }
      else if (c.type === 'select') { c.el.value = v == null ? '' : String(v); }
    });
    refreshCodeTab();
    renderRules();
    renderMoved();
  }

  function panelHasFocus() {
    var p = state.panelEl;
    var a = document.activeElement;
    if (!(p && a && p.contains(a))) return false;
    var t = a.tagName;
    return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || a.isContentEditable === true;
  }

  function onConfigEdited(skipDebounce) {
    var seq = ++state.applySeq;
    // мгновенное превью
    resolveWallpaper(state.config).then(function () { return applyAll(); });
    setStatus('Сохраняю…', false);
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      var text = JSON.stringify(state.config, null, 2) + '\n';
      saveText('config.json', text).then(function () {
        state.configText = text;
        state.cfgHash = text;
        setStatus('Сохранено ✓', false);
      }).catch(function (e) { setStatus('Не сохранилось: ' + e.message, true); });
    }, skipDebounce ? 60 : 450);
  }

  function openPanel() { buildPanel(); state.panelEl.hidden = false; state.toggleEl.style.display = 'none'; state.panelOpen = true; syncPanel(); refreshCodeTab(); }
  function closePanel() { if (state.panelEl) state.panelEl.hidden = true; if (state.toggleEl) state.toggleEl.style.display = 'flex'; state.panelOpen = false; }
  function togglePanel() { if (state.panelOpen) closePanel(); else openPanel(); }

  window.addEventListener('keydown', function (e) {
    if (picker.active || mover.active) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyC' || (e.key && e.key.toLowerCase() === 'c'))) {
      e.preventDefault(); e.stopPropagation(); togglePanel();
    }
  }, true);

  /* ---------------------------------------------------------- public API & boot */

  var publicApi = {
    version: VERSION,
    get config() { return state.config; },
    reload: function () { return reloadAll(true); },
    apply: applyAll,
    openPanel: openPanel, closePanel: closePanel, togglePanel: togglePanel,
    state: state
  };
  window.OCCustomizer = publicApi;

  /* ---------------------------------------------------------- diagnostics */

  var debugInfo = { errors: [] };
  window.addEventListener('error', function (e) { try { debugInfo.errors.push(String(e.message || e.error || e)); } catch (_) {} });
  window.addEventListener('unhandledrejection', function (e) { try { debugInfo.errors.push('rejection: ' + String(e.reason)); } catch (_) {} });

  function sendDebug() {
    try {
      if (!isWriteable()) return;
      var bg = document.getElementById('oc-customizer-bg');
      var root = document.getElementById('root');
      var toggle = document.getElementById('oc-cz-toggle');
      var cs = function (el) { return el ? getComputedStyle(el) : null; };
      var info = {
        time: new Date().toISOString(), href: location.href, version: VERSION,
        readyState: document.readyState, statusText: state.statusText,
        configLoaded: !!state.config, wallpaperResolved: state.wallpaper,
        hasStyle: !!(state.styleEl && state.styleEl.textContent.length), styleLen: state.styleEl ? state.styleEl.textContent.length : 0,
        cssLen: (state.cssText || '').length, jsLen: (state.jsText || '').length,
        backgroundAlphaNow: state.config && state.config.theme ? state.config.theme.backgroundAlpha : null,
        errors: debugInfo.errors.slice(-8),
        bgEl: bg ? { display: cs(bg).display, rect: bg.getBoundingClientRect().toJSON(), beforeBg: getComputedStyle(bg, '::before').backgroundImage.slice(0, 120), beforeOpacity: getComputedStyle(bg, '::before').opacity } : null,
        toggle: toggle ? { display: cs(toggle).display, rect: toggle.getBoundingClientRect().toJSON(), z: cs(toggle).zIndex } : null,
        htmlBg: document.documentElement.style.background + ' | ' + cs(document.documentElement).backgroundColor,
        bodyBg: cs(document.body).backgroundColor,
        root: root ? { tag: root.tagName, cls: String(root.className).slice(0, 120), bg: cs(root).backgroundColor, z: cs(root).zIndex, pos: cs(root).position, rect: root.getBoundingClientRect().toJSON(), backdrop: cs(root).backdropFilter, children: Array.prototype.slice.call(root.children, 0, 4).map(function (c) { return { tag: c.tagName, cls: String(c.className).slice(0, 100), bg: cs(c).backgroundColor, rect: c.getBoundingClientRect().toJSON() }; }) } : null,
        rootVarBg: cs(document.documentElement).getPropertyValue('--background-base'),
        rootVarText: cs(document.documentElement).getPropertyValue('--text-base'),
        sheets: document.styleSheets.length,
        env: { vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio, protocol: location.protocol }
      };
      saveText('debug.txt', JSON.stringify(info, null, 2)).catch(function () {});
    } catch (e) { /* ignore */ }
  }

  function boot() {
    if (state.ready) return;
    state.ready = true;
    state.lastCssRel = 'custom.css'; state.lastJsRel = 'custom.js';
    try { buildPanel(); } catch (e) { console.warn('[oc-customizer] panel build error', e); debugInfo.errors.push('panel: ' + e); }
    reloadAll(true).then(function () {
      if (!state.styleEl || !state.styleEl.textContent) applyAll();
      fetchText('debug.on').then(function () { setTimeout(sendDebug, 1200); setTimeout(sendDebug, 5000); }).catch(function () {});
      fetchText('open-tab.on').then(function (t) { setTimeout(function () { openPanel(); showTab(String(t || '').trim() || 'bg'); }, 400); }).catch(function () {});
    });
    state.pollTimer = setInterval(pollTick, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
