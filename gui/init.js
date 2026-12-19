"use strict";

// OpenCode Customizer 2.2 — официальный GUI-плагин для OpenCode Desktop (Rune, contract 1.22).
// Обои (WGSL-шейдер + t_tex0), эффекты CRT / зерно / виньетка, цветовые темы, панель с вкладками,
// страница настроек, плавающее окно и команды. Без патчинга файлов приложения.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const DEFAULTS = {
  fx: { enabled: true, crt: 0.35, grain: 0.18, vignette: 0.28, wallpaper: 0.85, wallpaperPreset: "custom" },
  appearance: { titlebar: true, sidebarSection: true },
};

const WALLPAPER_OPTIONS = [
  { value: "off", label: "Выключены", short: "Выкл" },
  { value: "neon", label: "Неон (фиолетовый)", short: "Неон" },
  { value: "sunset", label: "Закат (тёплый)", short: "Закат" },
  { value: "custom", label: "Своя картинка (wallpapers/wallpaper.jpg)", short: "Своя" },
];

const EFFECT_PRESETS = [
  { id: "clean", label: "Чисто", crt: 0, grain: 0, vignette: 0 },
  { id: "soft", label: "Мягкий", crt: 0.12, grain: 0.08, vignette: 0.2 },
  { id: "crt", label: "CRT", crt: 0.55, grain: 0.12, vignette: 0.35 },
  { id: "film", label: "Кино", crt: 0, grain: 0.35, vignette: 0.55 },
];

function palette(neutral, ink, primary, success, warning, error, info, accent, interactive, diffAdd, diffDelete) {
  return {
    neutral: neutral, ink: ink, primary: primary, success: success, warning: warning,
    error: error, info: info, accent: accent, interactive: interactive, diffAdd: diffAdd, diffDelete: diffDelete,
  };
}

const THEMES = [
  {
    id: "neon",
    name: "Customizer: Neon",
    light: { palette: palette("#f4f1ff", "#241a3a", "#7c5cff", "#16a34a", "#d97706", "#dc2626", "#0ea5e9", "#7c5cff", "#5b3df5", "#bbf7d0", "#fecaca") },
    dark: { palette: palette("#0d0b1a", "#ece9ff", "#7c5cff", "#34d399", "#fbbf24", "#f87171", "#22d3ee", "#7c5cff", "#a78bfa", "#064e3b", "#7f1d1d") },
  },
  {
    id: "sakura",
    name: "Customizer: Sakura",
    light: { palette: palette("#fff5f8", "#3a1d2b", "#ec4899", "#16a34a", "#d97706", "#e11d48", "#0ea5e9", "#ec4899", "#db2777", "#bbf7d0", "#fecdd3") },
    dark: { palette: palette("#1a1216", "#ffe4ef", "#f472b6", "#34d399", "#fbbf24", "#fb7185", "#38bdf8", "#f472b6", "#f9a8d4", "#3f1d2e", "#6b1d3a") },
  },
  {
    id: "matrix",
    name: "Customizer: Matrix",
    light: { palette: palette("#f0fff4", "#0b2413", "#16a34a", "#15803d", "#ca8a04", "#dc2626", "#0891b2", "#16a34a", "#15803d", "#bbf7d0", "#fecaca") },
    dark: { palette: palette("#050d08", "#c8ffd4", "#22c55e", "#4ade80", "#facc15", "#f87171", "#2dd4bf", "#22c55e", "#86efac", "#064e3b", "#7f1d1d") },
  },
  {
    id: "sunset",
    name: "Customizer: Sunset",
    light: { palette: palette("#fff7ed", "#3b1d0f", "#f97316", "#16a34a", "#d97706", "#dc2626", "#0ea5e9", "#f97316", "#ea580c", "#bbf7d0", "#fecaca") },
    dark: { palette: palette("#170f0c", "#ffeedd", "#fb923c", "#34d399", "#fbbf24", "#f87171", "#38bdf8", "#fb923c", "#fdba74", "#4a2412", "#6b1d1d") },
  },
  {
    id: "ocean",
    name: "Customizer: Ocean",
    light: { palette: palette("#f0f9ff", "#0c2233", "#0284c7", "#16a34a", "#d97706", "#dc2626", "#0891b2", "#0284c7", "#0369a1", "#bbf7d0", "#fecaca") },
    dark: { palette: palette("#071521", "#e0f2fe", "#38bdf8", "#34d399", "#fbbf24", "#fb7185", "#22d3ee", "#38bdf8", "#7dd3fc", "#0c3b4a", "#4c1d2e") },
  },
];

function clamp01(v, fallback) {
  const n = Number(v);
  if (!isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function readNumber(ev, fallback) {
  if (ev && typeof ev.numberValue === "number" && isFinite(ev.numberValue)) return ev.numberValue;
  if (ev && ev.value !== undefined) {
    const n = parseFloat(ev.value);
    if (isFinite(n)) return n;
  }
  return fallback;
}

function parseRgb01(hex) {
  const out = [0, 0, 0];
  try {
    const s = String(hex || "").trim();
    const h = s.charAt(0) === "#" ? s.slice(1) : s;
    if (h.length >= 6) {
      out[0] = parseInt(h.slice(0, 2), 16) / 255;
      out[1] = parseInt(h.slice(2, 4), 16) / 255;
      out[2] = parseInt(h.slice(4, 6), 16) / 255;
    }
  } catch (e) {}
  return out;
}

const TABS = [
  { id: "wallpaper", label: "Обои" },
  { id: "effects", label: "Эффекты" },
  { id: "theme", label: "Тема" },
  { id: "windows", label: "Окна" },
];

module.exports = plugin.defineWindow((ctx) => {
  const Store = ctx.GetService("Store");
  const Layout = ctx.GetService("Layout");
  const Theme = ctx.GetService("Theme");
  const Windows = ctx.GetService("Windows");
  const Shaders = ctx.GetService("Shaders");
  const Images = ctx.GetService("Images");
  const Toast = ctx.GetService("Toast");

  const changed = ctx.CreateSignal();
  const store = Store.Value("settings", DEFAULTS);
  let activeTab = "wallpaper";

  function read() {
    const raw = store.Get() || {};
    const fx = Object.assign({}, DEFAULTS.fx, raw.fx || {});
    const appearance = Object.assign({}, DEFAULTS.appearance, raw.appearance || {});
    fx.crt = clamp01(fx.crt, DEFAULTS.fx.crt);
    fx.grain = clamp01(fx.grain, DEFAULTS.fx.grain);
    fx.vignette = clamp01(fx.vignette, DEFAULTS.fx.vignette);
    fx.wallpaper = clamp01(fx.wallpaper, DEFAULTS.fx.wallpaper);
    let presetOk = false;
    for (let i = 0; i < WALLPAPER_OPTIONS.length; i++) if (WALLPAPER_OPTIONS[i].value === fx.wallpaperPreset) presetOk = true;
    if (!presetOk) fx.wallpaperPreset = "off";
    fx.enabled = fx.enabled !== false;
    appearance.titlebar = appearance.titlebar !== false;
    appearance.sidebarSection = appearance.sidebarSection !== false;
    return { fx: fx, appearance: appearance };
  }

  /* ------------------------------------------------------------ shaders & wallpaper engine */

  let shaderId = null;
  let uniformId = null;
  let transparentId = null;
  let attachments = [];
  let attachedKey = null;

  try { shaderId = Shaders.Load("customizer.wgsl"); } catch (e) { console.warn("[oc-customizer] shader load failed: " + e); }
  try { if (shaderId) uniformId = Shaders.Uniforms([0.35, 0.18, 0.28, 0, 0, 0, 0]); } catch (e) { console.warn("[oc-customizer] uniforms failed: " + e); }
  try { transparentId = Images.FromRgba(new Uint8Array([0, 0, 0, 0]), 1, 1); } catch (e) { transparentId = null; }

  function withdrawAttachments() {
    for (let i = 0; i < attachments.length; i++) {
      try { attachments[i].Withdraw(); } catch (e) {}
    }
    attachments = [];
  }

  function bgColor() {
    let hex = "#101010";
    try { hex = Theme.Resolve("bg-base"); } catch (e) {}
    return parseRgb01(hex);
  }

  function wallpaperRel(preset) {
    if (preset === "custom") return "wallpapers/wallpaper.jpg";
    if (preset === "neon") return "wallpapers/neon.svg";
    if (preset === "sunset") return "wallpapers/sunset.svg";
    return null;
  }

  function wallpaperTex(preset) {
    const rel = wallpaperRel(preset);
    if (!rel) return transparentId;
    try {
      const id = Images.Load(rel, { maxSize: 2560 });
      return id || transparentId;
    } catch (e) {
      return transparentId;
    }
  }

  function currentParams() {
    const fx = read().fx;
    const wpOn = fx.wallpaperPreset !== "off" && fx.wallpaper > 0;
    const bg = bgColor();
    const params = [
      fx.enabled ? fx.crt : 0,
      fx.enabled ? fx.grain : 0,
      fx.enabled ? fx.vignette : 0,
      wpOn ? fx.wallpaper : 0,
      bg[0], bg[1], bg[2],
      0,
    ];
    let any = wpOn;
    if (fx.enabled && (fx.crt > 0 || fx.grain > 0 || fx.vignette > 0)) any = true;
    return { any: any, wpOn: wpOn, key: wpOn ? fx.wallpaperPreset : "none", params: params };
  }

  function reattach() {
    withdrawAttachments();
    const info = currentParams();
    if (!info.any) return;
    let tex = transparentId;
    if (info.wpOn) tex = wallpaperTex(info.key);
    const targets = ["content", "sidebar", "timeline"];
    for (let i = 0; i < targets.length; i++) {
      try {
        const spec = { shader: shaderId, textures: tex ? [tex] : [], clock: false, order: 0 };
        if (uniformId) spec.uniformId = uniformId;
        else spec.uniforms = info.params;
        attachments.push(Shaders.SetWindowShader(targets[i], spec));
      } catch (e) {
        console.warn("[oc-customizer] attach failed: " + e);
      }
    }
    if (uniformId) {
      try { Shaders.SetUniforms(uniformId, info.params); } catch (e) {}
    }
    attachedKey = info.key;
    if (info.wpOn && tex && tex !== transparentId) {
      const presetAtCall = info.key;
      task.delay(1.8, () => {
        try {
          const st = Images.State(tex);
          if (st && st.status === "failed" && read().fx.wallpaperPreset === presetAtCall) {
            Toast.Info("OpenCode Customizer", "Не удалось загрузить обои. Для своей картинки положи файл wallpapers/wallpaper.jpg в папку плагина.");
            write((n) => { if (n.fx.wallpaperPreset === presetAtCall) n.fx.wallpaperPreset = "off"; });
          }
        } catch (e) {}
      });
    }
  }

  function applyEffects() {
    if (!shaderId || !uniformId) return;
    const info = currentParams();
    if (!info.any) {
      withdrawAttachments();
      attachedKey = "none";
      return;
    }
    if (attachments.length > 0 && attachedKey === info.key) {
      try { Shaders.SetUniforms(uniformId, info.params); } catch (e) {}
      return;
    }
    reattach();
  }

  /* ------------------------------------------------------------ actions */

  let titlebarHandle = null;

  function write(mutator) {
    const next = read();
    mutator(next);
    store.Set({ fx: next.fx, appearance: next.appearance });
    applyEffects();
    try { if (titlebarHandle && titlebarHandle.Refresh) titlebarHandle.Refresh(); } catch (e) {}
    changed.Fire();
  }

  function toggleFloat() {
    try {
      if (Windows.IsOpen("float")) Windows.Close("float");
      else Windows.Open("float", { title: "OpenCode Customizer", width: 400, height: 560 });
    } catch (e) {
      console.warn("[oc-customizer] window error: " + e);
    }
    changed.Fire();
  }

  function safeScheme() {
    try { return Theme.Scheme(); } catch (e) { return "system"; }
  }

  function themeLabel() {
    try {
      const t = Theme.Current();
      return t && t.name ? t.name : "";
    } catch (e) { return ""; }
  }

  function shaderStatus() {
    if (!shaderId) return { text: "Шейдер эффектов недоступен на этой сборке.", variant: "warning" };
    let st = "missing";
    try { st = Shaders.Status(shaderId); } catch (e) {}
    if (st === "failed") return { text: "Шейдер не скомпилировался на этом GPU — эффекты отключены.", variant: "danger" };
    if (st === "pending") return { text: "Шейдер компилируется…", variant: "subtle" };
    return { text: "Шейдер готов", variant: "success" };
  }

  /* ------------------------------------------------------------ tabs UI */

  function renderWallpaperTab(view, fx, onSlider) {
    const rel = wallpaperRel(fx.wallpaperPreset);
    const presetButtons = [];
    for (let i = 0; i < WALLPAPER_OPTIONS.length; i++) {
      const o = WALLPAPER_OPTIONS[i];
      presetButtons.push(ui.button({
        key: "oc-wp-" + o.value,
        text: o.short,
        size: "small",
        pressed: fx.wallpaperPreset === o.value,
        onPress: view.Handler(() => write((n) => {
          n.fx.wallpaperPreset = o.value;
          if (o.value !== "off" && n.fx.wallpaper <= 0) n.fx.wallpaper = 0.85;
        })),
      }));
    }

    const preview = rel
      ? ui.image(
          { key: "oc-wp-preview", src: rel, w: "full", h: 132, fit: "cover", radius: 12, placeholder: "surface-1" },
          ui.col({ w: "full", h: "full", center: true, gap: 4, fill: "surface-1", radius: 12 }, [
            ui.text("Картинка не найдена", { size: 12, color: "text-weak" }),
            ui.text("положи JPG в wallpapers/wallpaper.jpg", { size: 11, color: "text-weaker" }),
          ])
        )
      : ui.box({ w: "full", h: 132, radius: 12, fill: "surface-1", border: "border-weak", center: true }, [
          ui.col({ gap: 6, align: "center" }, [
            ui.icon("appearance", { size: 22, color: "text-weaker" }),
            ui.text("Обои выключены", { size: 12, color: "text-weak" }),
            ui.text("Выбери пресет или свою картинку ниже", { size: 11, color: "text-weaker" }),
          ]),
        ]);

    const notes = [];
    if (fx.wallpaperPreset === "custom") {
      notes.push(ui.text("Файл: %USERPROFILE%\\.config\\opencode\\plugins\\oc-customizer\\wallpapers\\wallpaper.jpg", { size: 11, color: "text-weak", wrap: true }));
      notes.push(ui.text("Замени этот файл своей картинкой (JPG, 1920×1080+) и перезапусти OpenCode.", { size: 11, color: "text-weaker", wrap: true }));
    } else if (fx.wallpaperPreset !== "off") {
      notes.push(ui.text("Встроенный пресет из папки wallpapers. Свою картинку можно выбрать кнопкой «Своя».", { size: 11, color: "text-weaker", wrap: true }));
    }

    return ui.col({ gap: 12, w: "full" }, [
      preview,
      ui.row({ gap: 6, wrap: true }, presetButtons),
      ui.settingsList({ title: "Обои" }, [
        ui.settingsRow(
          { id: "oc-customizer-wallpaper-strength", title: "Сила обоев", description: "0 — выключено, 1 — полностью" },
          ui.slider({ value: fx.wallpaper, min: 0, max: 1, step: 0.01, showValue: true, w: 150, disabled: fx.wallpaperPreset === "off", onChange: onSlider((n, v) => { n.fx.wallpaper = clamp01(v, n.fx.wallpaper); }) })
        ),
      ]),
    ].concat(notes));
  }

  function renderEffectsTab(view, fx, onSwitch, onSlider) {
    const presetButtons = [];
    for (let i = 0; i < EFFECT_PRESETS.length; i++) {
      const p = EFFECT_PRESETS[i];
      const active = Math.abs((fx.crt || 0) - p.crt) < 0.006 && Math.abs((fx.grain || 0) - p.grain) < 0.006 && Math.abs((fx.vignette || 0) - p.vignette) < 0.006;
      presetButtons.push(ui.button({
        key: "oc-fx-" + p.id,
        text: p.label,
        size: "small",
        pressed: active,
        onPress: view.Handler(() => write((n) => {
          n.fx.enabled = true;
          n.fx.crt = p.crt;
          n.fx.grain = p.grain;
          n.fx.vignette = p.vignette;
        })),
      }));
    }

    return ui.col({ gap: 12, w: "full" }, [
      ui.settingsList({ title: "Быстрые пресеты" }, [
        ui.settingsRow(
          { id: "oc-customizer-fx-presets", title: "Пресеты эффектов", description: "Одним нажатием задать набор и интенсивность" },
          ui.row({ gap: 6, wrap: true }, presetButtons)
        ),
      ]),
      ui.settingsList({ title: "Эффекты" }, [
        ui.settingsRow(
          { id: "oc-customizer-fx-on", title: "Эффекты включены", description: "Общий выключатель для CRT, зерна и виньетки" },
          ui.switch({ checked: fx.enabled, onChange: onSwitch((n, v) => { n.fx.enabled = v; }) })
        ),
        ui.settingsRow(
          { id: "oc-customizer-crt", title: "CRT-полосы", description: "Горизонтальные линии как у старого монитора" },
          ui.slider({ value: fx.crt, min: 0, max: 1, step: 0.01, showValue: true, w: 150, onChange: onSlider((n, v) => { n.fx.crt = clamp01(v, n.fx.crt); }) })
        ),
        ui.settingsRow(
          { id: "oc-customizer-grain", title: "Плёнка / зерно", description: "Шум поверх изображения" },
          ui.slider({ value: fx.grain, min: 0, max: 1, step: 0.01, showValue: true, w: 150, onChange: onSlider((n, v) => { n.fx.grain = clamp01(v, n.fx.grain); }) })
        ),
        ui.settingsRow(
          { id: "oc-customizer-vignette", title: "Виньетка", description: "Затемнение краёв окна" },
          ui.slider({ value: fx.vignette, min: 0, max: 1, step: 0.01, showValue: true, w: 150, onChange: onSlider((n, v) => { n.fx.vignette = clamp01(v, n.fx.vignette); }) })
        ),
      ]),
    ]);
  }

  function renderThemeTab(view, scheme, tName) {
    const schemes = [
      { value: "system", label: "Как в системе" },
      { value: "light", label: "Светлая" },
      { value: "dark", label: "Тёмная" },
    ];
    const schemeButtons = [];
    for (let i = 0; i < schemes.length; i++) {
      const sc = schemes[i];
      schemeButtons.push(ui.button({
        key: "oc-scheme-" + sc.value,
        text: sc.label,
        size: "small",
        pressed: scheme === sc.value,
        onPress: view.Handler(() => {
          try { Theme.SetScheme(sc.value); } catch (e) {}
          changed.Fire();
        }),
      }));
    }
    const themeBadges = [];
    for (let i = 0; i < THEMES.length; i++) {
      const nm = THEMES[i].name.replace("Customizer: ", "");
      themeBadges.push(ui.badge({ key: "oc-theme-" + THEMES[i].id, text: nm, variant: "accent" }));
    }
    return ui.col({ gap: 12, w: "full" }, [
      ui.settingsList({ title: "Цветовая схема" }, [
        ui.settingsRow(
          { id: "oc-customizer-scheme", title: "Схема приложения", description: "Сейчас: " + (scheme === "dark" ? "тёмная" : scheme === "light" ? "светлая" : "как в системе") },
          ui.row({ gap: 6, wrap: true }, schemeButtons)
        ),
        ui.settingsRow(
          { id: "oc-customizer-theme-current", title: "Активная тема", description: "Тема оформления OpenCode" },
          ui.badge({ text: tName || "—", variant: "subtle" })
        ),
      ]),
      ui.settingsList({ title: "Темы Customizer" }, [
        ui.settingsRow(
          { id: "oc-customizer-themes", title: "5 готовых тем", description: "Выбери в Settings → Appearance → Customizer: …" },
          ui.row({ gap: 6, wrap: true }, themeBadges)
        ),
        ui.settingsRow(
          { id: "oc-customizer-open-appearance", title: "Открыть настройки", description: "Settings → Appearance" },
          ui.button({ text: "Открыть", icon: "settings", size: "small", onPress: view.Handler(() => { try { Layout.OpenSettings(); } catch (e) {} }) })
        ),
      ]),
    ]);
  }

  function renderWindowsTab(view, app, onSwitch, ctxKind, floatOpen) {
    const actions = [
      ui.button({
        key: "oc-win-float",
        text: floatOpen ? "Закрыть плавающее окно" : "Плавающее окно",
        icon: "window",
        size: "small",
        pressed: floatOpen,
        onPress: view.Handler(() => toggleFloat()),
      }),
      ui.button({ key: "oc-win-settings", text: "Настройки", icon: "settings", size: "small", onPress: view.Handler(() => { try { Layout.OpenSettings("customizer"); } catch (e) {} }) }),
    ];
    if (ctxKind !== "settings") {
      actions.push(ui.button({ key: "oc-win-hide", text: "Скрыть панель", icon: "eye", size: "small", onPress: view.Handler(() => { try { Layout.HidePanel("oc-customizer:studio"); } catch (e) {} }) }));
      actions.push(ui.button({ key: "oc-win-close", text: "Закрыть вкладку", icon: "close", size: "small", onPress: view.Handler(() => { try { Layout.ClosePanel("oc-customizer:studio"); } catch (e) {} }) }));
    } else {
      actions.push(ui.button({ key: "oc-win-panel", text: "Открыть панель", icon: "appearance", size: "small", onPress: view.Handler(() => { try { Layout.OpenPanel("studio"); } catch (e) {} }) }));
    }
    const rows = [
      ui.settingsRow(
        { id: "oc-customizer-titlebar", title: "Кнопка Customizer в заголовке", description: "Быстрый доступ к панели (Alt+C)" },
        ui.switch({ checked: app.titlebar, onChange: onSwitch((n, v) => { n.appearance.titlebar = v; }) })
      ),
      ui.settingsRow(
        { id: "oc-customizer-sidebar", title: "Секция в боковой панели", description: "Блок Customizer в левом сайдбаре" },
        ui.switch({ checked: app.sidebarSection, onChange: onSwitch((n, v) => { n.appearance.sidebarSection = v; }) })
      ),
    ];
    return ui.col({ gap: 12, w: "full" }, [
      ui.settingsList({ title: "Интерфейс" }, rows),
      ui.settingsList({ title: "Окна и панели" }, [
        ui.settingsRow(
          { id: "oc-customizer-windows", title: "Окна кастомайзера", description: "Плавающее окно перетаскивается за заголовок, меняется в размере и закрепляется поверх других окон" },
          ui.row({ gap: 6, wrap: true }, actions)
        ),
      ]),
    ]);
  }

  function buildStudio(view, memoKey, ctxKind) {
    const scheme = safeScheme();
    const tName = themeLabel();
    const sh = shaderStatus();
    let floatOpen = false;
    try { floatOpen = !!Windows.IsOpen("float"); } catch (e) {}
    const version = String(changed.Version()) + "|" + scheme + "|" + tName + "|" + sh.text + "|" + activeTab + "|" + (floatOpen ? "1" : "0") + "|" + ctxKind;
    return view.Memo(memoKey, version, () => {
      const s = read();
      const fx = s.fx;
      const app = s.appearance;
      const onSwitch = (setter) => view.Handler((ev) => write((n) => setter(n, !!ev.checked)));
      const onSlider = (setter) => view.Handler((ev) => write((n) => setter(n, readNumber(ev, 0))));

      let tab = activeTab;
      const tabIds = ["wallpaper", "effects", "theme", "windows"];
      if (tabIds.indexOf(tab) < 0) tab = "wallpaper";

      let body;
      if (tab === "wallpaper") body = renderWallpaperTab(view, fx, onSlider);
      else if (tab === "effects") body = renderEffectsTab(view, fx, onSwitch, onSlider);
      else if (tab === "theme") body = renderThemeTab(view, scheme, tName);
      else body = renderWindowsTab(view, app, onSwitch, ctxKind, floatOpen);

      const tabsNode = ui.tabs({
        key: "oc-studio-tabs",
        items: TABS,
        value: tab,
        variant: "pill",
        onChange: view.Handler((ev) => {
          const v = ev && ev.value ? String(ev.value) : "wallpaper";
          if (v !== activeTab) {
            activeTab = v;
            changed.Fire();
          }
        }),
      });

      return ui.col({ gap: 12, w: "full" }, [
        ui.row({ gap: 8, align: "center", wrap: true }, [
          ui.icon("appearance", { size: 18, color: "text-strong" }),
          ui.text("OpenCode Customizer", { size: 16, weight: "semibold", color: "text-strong" }),
          ui.badge({ text: "v2.2", variant: "accent" }),
          ui.badge({ text: sh.text, variant: sh.variant }),
        ]),
        ui.text("Выбери раздел и настрой под себя — изменения применяются сразу и сохраняются автоматически.", { size: 12, color: "text-weak", wrap: true }),
        tabsNode,
        ui.col({ gap: 12, w: "full", pt: 2 }, [body]),
      ]);
    });
  }

  try {
    // Страница настроек: Settings → Customizer
    ctx.AddSettingsPage({
      id: "customizer",
      title: "Customizer",
      description: "Обои, эффекты, темы и окна кастомайзера.",
      icon: "appearance",
      render: (view) => ui.col({ gap: 14, w: "full", maxW: 680 }, [
        buildStudio(view, "oc-studio-settings", "settings"),
      ]),
    });

    // Панель в боковой области сессии
    ctx.AddPanel({
      id: "studio",
      title: "Customizer",
      description: "Обои, эффекты и окна кастомайзера",
      icon: "appearance",
      order: 40,
      width: 420,
      mobile: { title: "Customizer", order: 30, kind: "menu", icon: "appearance" },
      render: (view) => ui.col({ gap: 12, pad: 14, w: "full", h: "full", scrollY: true, fill: "bg-base" }, [
        ui.col({ gap: 12, w: "full", maxW: 560 }, [
          buildStudio(view, "oc-studio-panel", "panel"),
        ]),
      ]),
    });

    // Секция в левом сайдбаре (её можно скрыть переключателем «Секция в боковой панели»)
    ctx.AddSlot({
      id: "sidebar-customizer",
      at: "sidebar.section",
      order: 50,
      render: (view) => view.Memo("oc-customizer-sidebar", String(changed.Version()), () => {
        if (!read().appearance.sidebarSection) return null;
        return ui.col({ gap: 6, px: 10, py: 8 }, [
          ui.text("OpenCode Customizer", { size: 12, weight: "semibold", color: "text-strong" }),
          ui.text("Обои, эффекты, темы и плавающее окно", { size: 11, color: "text-weak" }),
          ui.button({ key: "oc-customizer-sidebar-open", text: "Открыть панель", icon: "appearance", size: "small", onPress: view.Handler(() => { try { Layout.TogglePanel("studio"); } catch (e) {} }) }),
        ]);
      }),
    });

    // Плавающее окно (перетаскивается за заголовок, закрепляется поверх других окон)
    ctx.AddWindow({
      id: "float",
      title: "OpenCode Customizer",
      width: 400,
      height: 560,
      minWidth: 320,
      minHeight: 380,
      resizable: true,
      alwaysOnTop: false,
      render: (view) => ui.col({ gap: 10, pad: 12, w: "full", h: "full", fill: "bg-base", scrollY: true }, [
        buildStudio(view, "oc-studio-float", "float"),
        ui.settingsList({ title: "Окно" }, [
          ui.settingsRow(
            { id: "oc-float-controls", title: "Плавающее окно", description: "Перетаскивай за заголовок, меняй размер за край" },
            ui.row({ gap: 6, wrap: true }, [
              ui.button({ key: "oc-float-ontop", text: "Поверх всех окон", icon: "window", size: "small", onPress: view.Handler(() => { try { Windows.SetAlwaysOnTop("float", true); } catch (e) {} }) }),
              ui.button({ key: "oc-float-notontop", text: "Не поверх", icon: "layout", size: "small", onPress: view.Handler(() => { try { Windows.SetAlwaysOnTop("float", false); } catch (e) {} }) }),
              ui.button({ key: "oc-float-close", text: "Закрыть окно", icon: "close", size: "small", onPress: view.Handler(() => { try { Windows.Close("float"); } catch (e) {} }) }),
            ])
          ),
        ]),
      ]),
    });

    // Кнопка в заголовке
    titlebarHandle = ctx.AddTitlebarItem({
      id: "open",
      alwaysInTitlebar: true,
      show: () => {
        if (!read().appearance.titlebar) return null;
        return { icon: "appearance", label: "Customizer", title: "OpenCode Customizer — обои, эффекты, окна" };
      },
      run: () => { try { Layout.TogglePanel("studio"); } catch (e) { console.warn("[oc-customizer] toggle panel failed: " + e); } },
    });

    // Команды
    ctx.AddCommand({
      id: "open",
      title: "Customizer: открыть панель",
      description: "Панель кастомайзера: обои, эффекты, темы, окна",
      group: "Customizer",
      order: 10,
      bind: "mod+alt+c",
      slash: { name: "customizer" },
      run: () => { try { Layout.TogglePanel("studio"); } catch (e) {} },
    });
    ctx.AddCommand({
      id: "settings",
      title: "Customizer: настройки",
      description: "Открыть страницу настроек кастомайзера",
      group: "Customizer",
      order: 11,
      run: () => { try { Layout.OpenSettings("customizer"); } catch (e) {} },
    });
    ctx.AddCommand({
      id: "float",
      title: "Customizer: плавающее окно",
      description: "Открыть или закрыть плавающее окно кастомайзера",
      group: "Customizer",
      order: 12,
      run: () => toggleFloat(),
    });
    ctx.AddCommand({
      id: "hide-panel",
      title: "Customizer: скрыть панель",
      description: "Скрыть боковую панель кастомайзера, не закрывая вкладку",
      group: "Customizer",
      order: 13,
      run: () => { try { Layout.HidePanel("oc-customizer:studio"); } catch (e) {} },
    });
    ctx.AddCommand({
      id: "close-panel",
      title: "Customizer: закрыть вкладку панели",
      description: "Закрыть вкладку кастомайзера в боковой области",
      group: "Customizer",
      order: 14,
      run: () => { try { Layout.ClosePanel("oc-customizer:studio"); } catch (e) {} },
    });

    // Цветовые темы (Settings → Appearance)
    for (let i = 0; i < THEMES.length; i++) {
      const t = THEMES[i];
      try {
        ctx.AddTheme({ id: t.id, name: t.name, light: t.light, dark: t.dark });
      } catch (e) {
        console.warn("[oc-customizer] theme " + t.id + " failed: " + e);
      }
    }

    // Пересчитывать цвет фона при смене темы/схемы
    try { Theme.Changed.Connect(() => { applyEffects(); }); } catch (e) {}

    // Первичное применение эффектов и обоев
    applyEffects();
  } catch (err) {
    console.error("[oc-customizer] setup failed: " + (err && err.stack ? err.stack : err));
  }
});
