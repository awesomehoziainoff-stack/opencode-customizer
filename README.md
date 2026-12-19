# 🎨 OpenCode Customizer 2.1

**GitHub:** https://github.com/awesomehoziainoff-stack/opencode-customizer · **Скачать:** https://github.com/awesomehoziainoff-stack/opencode-customizer/releases/latest

Официальный GUI-плагин для **OpenCode Desktop 2.6.x (Rune)** (контракт плагинов `1.22`). Не патчит файлы приложения — ставится в папку плагинов OpenCode, переживает автообновления и не требует Node.js.

## Возможности

- **Кастомные обои** 🖼 — своя картинка за интерфейсом (как в прошлой версии): шейдер подменяет фон темы на обои, текст и элементы остаются читаемыми. Пресеты `Неон`, `Закат` и **своя картинка** `wallpapers\wallpaper.jpg`. Ползунок «Сила обоев» 0..1.
- **Эффекты** поверх интерфейса (WGSL-шейдер на `content`, `sidebar`, `timeline`): CRT-полосы, плёнка/зерно, виньетка. Ползунки 0..1, применяются на лету.
- **5 цветовых тем** в Settings → Appearance: `Customizer: Neon`, `Sakura`, `Matrix`, `Sunset`, `Ocean` (светлая и тёмная палитры).
- **Панель Customizer** в боковой области сессии и **страница настроек** Settings → Customizer.
- **Плавающее окно Customizer** — отдельное окно: перетаскивается за заголовок, меняется в размере, закрепляется «поверх всех окон», закрывается.
- **Кнопка «Customizer» в заголовке** (можно скрыть переключателем), команда **Alt+C** и `/customizer`.
- **Секция Customizer в левом сайдбаре** (можно скрыть переключателем).
- **Управление окнами кастомайзера**: скрыть панель, закрыть вкладку панели, закрыть/закрепить плавающее окно — кнопками или командами `Customizer: …` в палитре (`Ctrl+P`).
- Настройки сохраняются автоматически.

## Как поставить свою картинку (обои)

1. Подготовь картинку в формате **JPG** (лучше горизонтальную, например 1920×1080 или больше) и назови её `wallpaper.jpg`.
2. Положи файл в папку плагина:

   ```text
   %USERPROFILE%\.config\opencode\plugins\oc-customizer\wallpapers\wallpaper.jpg
   ```

   (папку `wallpapers` при необходимости создай; в ней же лежат примеры `neon.svg` и `sunset.svg`).
3. В панели Customizer (Alt+C) или в Settings → Customizer выбери в списке **«Обои»** пункт **«Своя картинка (wallpapers/wallpaper.jpg)»** и при желании подвигай ползунок **«Сила обоев»**.
4. Перезапуск не нужен: картинка подхватится сразу. Если файла нет — плагин сообщит об этом и выключит обои, чтобы фон не почернел.

## Установка

1. Скачай архив `OpenCode-Customizer-v2.1.0.zip` из раздела **Releases** (или папку репозитория) и распакуй в любое место.
2. Запусти **`Install.cmd`** двойным кликом. Node.js не нужен.
3. Установщик скопирует плагин в `%USERPROFILE%\.config\opencode\plugins\oc-customizer\` (твои файлы в `wallpapers\` сохраняются).
4. Если OpenCode Desktop был запущен — закрой и заново открой его. Если приложение спросит про плагин — подтверди.
5. В заголовке окна появится кнопка **Customizer** (или нажми **Alt+C**). Настройки — **Settings → Customizer**, темы — **Settings → Appearance**.

**Удалить:** закрой OpenCode и запусти `Uninstall.cmd` (удаляет папку плагина).
**Обновление OpenCode Desktop:** ничего переустанавливать не нужно — плагин лежит в пользовательской папке и загружается сам.
**Вручную:** скопируй содержимое папки `gui\` в `%USERPROFILE%\.config\opencode\plugins\oc-customizer\` и перезапусти OpenCode Desktop.

## Требования

- Windows 10/11 (папка `%USERPROFILE%\.config\opencode\plugins\oc-customizer`; на других ОС — `~/.config/opencode/plugins/oc-customizer`).
- OpenCode Desktop **2.6.x** с поддержкой GUI-плагинов (проверено на **2.6.4**, контракт `1.22`). В manifest указаны capabilities `shaders` и `windows`.
- Для OpenCode Desktop 2.4.x (Electron) остаётся старый релиз **v1.2.0** с патчем `app.asar`.

## Ограничения Rune-версии

Официальный плагинный API `1.22` не позволяет скрывать или перетаскивать произвольные встроенные элементы чужого интерфейса (кнопки, вкладки, панели самого приложения) — это работало только в Electron-версии через DOM/`app.asar` (релиз v1.2.0). В v2.x доступны обои, эффекты, темы и собственные окна/панели/команды плагина.

## Структура репозитория

```text
OpenCode-Customizer/
├─ Install.cmd              установка плагина в OpenCode Desktop 2.6.x
├─ Uninstall.cmd            удаление плагина
├─ package.json             npm-метаданные (./gui-experimental → gui/plugin.toml)
├─ gui/
│  ├─ plugin.toml           манифест плагина (id oc-customizer, contract 1.22)
│  ├─ init.js               окно-часть: панель, настройки, окно, команды, темы, обои, эффекты
│  ├─ customizer.wgsl       WGSL-шейдер: обои (t_tex0) + CRT / зерно / виньетка
│  └─ wallpapers/           примеры обоев (neon.svg, sunset.svg)
└─ tools/install.ps1        установщик/удалитель (PowerShell)
```

## Для разработчика

- Плагин кладётся в `~/.config/opencode/plugins/oc-customizer/` (`plugin.toml`, `init.js`, `customizer.wgsl`, `wallpapers/`). OpenCode Desktop сам обнаруживает такие локальные папки, подтверждает плагин (Settings → Extensions → Plugins) и загружает его.
- Шейдер получает параметры `rune_param(0..6)`: CRT, зерно, виньетка, сила обоев, R/G/B фона темы (`Theme.Resolve("bg-base")`); текстура обоев передаётся в `t_tex0` через `Shaders.SetWindowShader` c `textures: [imageId]`. Пиксели, совпадающие с фоном темы, заменяются на обои; текст и элементы остаются нетронутыми.
- При смене темы/схемы цвета фона пересчитываются (`Theme.Changed`), при смене пресета обоев шейдер перепривязывается с новой текстурой.
