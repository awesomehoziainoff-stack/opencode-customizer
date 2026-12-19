param(
  [Parameter(Position=0)][string]$Action = 'install'
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$Root = Split-Path -Parent $PSScriptRoot
$SourceDir = Join-Path $Root 'gui'
$UserHome = $env:USERPROFILE
if (-not $UserHome) { $UserHome = [Environment]::GetFolderPath('UserProfile') }
$PluginDir = Join-Path $UserHome '.config\opencode\plugins\oc-customizer'

function Say($t, $c) {
  if ($c) { Write-Host $t -ForegroundColor $c } else { Write-Host $t }
}

function Find-OpenCodeDesktop {
  $cands = New-Object System.Collections.Generic.List[string]
  if ($env:LOCALAPPDATA) {
    $cands.Add((Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop\opencode-desktop.exe'))
    $cands.Add((Join-Path $env:LOCALAPPDATA 'Programs\OpenCode\opencode-desktop.exe'))
    $cands.Add((Join-Path $env:LOCALAPPDATA 'Programs\OpenCode\OpenCode.exe'))
  }
  if ($env:ProgramFiles) {
    $cands.Add((Join-Path $env:ProgramFiles 'OpenCode\opencode-desktop.exe'))
    $cands.Add((Join-Path $env:ProgramFiles 'OpenCode\OpenCode.exe'))
  }
  $regRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($root in $regRoots) {
    try {
      $apps = @(Get-ItemProperty $root -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and ($_.DisplayName -match '^OpenCode(\s|$)') -and ($_.DisplayName -notmatch 'Go\b') })
      foreach ($app in $apps) {
        foreach ($raw in @($app.DisplayIcon, $app.UninstallString, $app.InstallLocation)) {
          if (-not $raw) { continue }
          $s = [string]$raw
          $m = [regex]::Match($s, '([A-Za-z]:\\[^"]*?\.exe)')
          if ($m.Success) {
            $dir = Split-Path -Parent $m.Groups[1].Value
            $cands.Add((Join-Path $dir 'opencode-desktop.exe'))
            $cands.Add($m.Groups[1].Value)
          } else {
            $d = ($s -replace ',\d+\s*$', '').Trim().Trim('"')
            if ($d) {
              $cands.Add((Join-Path $d 'opencode-desktop.exe'))
              $cands.Add((Join-Path $d 'OpenCode.exe'))
            }
          }
        }
      }
    } catch { }
  }
  try {
    Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^(opencode-desktop|OpenCode)$' -and $_.Path } | ForEach-Object { $cands.Add($_.Path) }
  } catch { }
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  return $null
}

function Invoke-Install {
  Say '============================================================' DarkGray
  Say '  OpenCode Customizer 2.0 — установка плагина' Cyan
  Say '============================================================' DarkGray
  Say ''
  if (-not (Test-Path -LiteralPath (Join-Path $SourceDir 'plugin.toml'))) {
    Say ('Повреждён установочный пакет: нет ' + (Join-Path $SourceDir 'plugin.toml')) Red
    exit 1
  }
  $exe = Find-OpenCodeDesktop
  if ($exe) { Say ('OpenCode Desktop найден: ' + $exe) }
  else { Say 'OpenCode Desktop не найден в стандартных местах — плагин всё равно будет установлен в папку плагинов OpenCode.' Yellow }

  New-Item -ItemType Directory -Force -Path $PluginDir | Out-Null
  Copy-Item -Path (Join-Path $SourceDir '*') -Destination $PluginDir -Recurse -Force
  # Если пользователь ранее положил свою картинку wallpapers\wallpaper.jpg, она сохраняется: установщик не удаляет лишние файлы.
  Say ('Плагин установлен в ' + $PluginDir) Green

  $running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^opencode-desktop$' })
  Say ''
  if ($running.Count -gt 0) {
    Say 'OpenCode Desktop сейчас запущен.' Yellow
    Say 'Закрой и заново открой его — плагин загрузится сам.' Yellow
    Say 'Если приложение спросит, включить ли OpenCode Customizer, — подтверди.'
  } else {
    Say 'Что дальше:' Cyan
    Say '  • Запусти OpenCode Desktop.'
    Say '  • Если приложение спросит, включить ли OpenCode Customizer, — подтверди.'
    Say '  • В заголовке окна появится кнопка «Customizer» (или нажми Alt+C): панель с обоями, эффектами и темами.'
    Say '  • Настройки: Settings → Customizer; темы: Settings → Appearance → «Customizer: …».'
    if ($exe) {
      try { Start-Process -FilePath $exe | Out-Null; Say 'Запускаю OpenCode Desktop…' Cyan } catch { }
    }
  }
  Say ''
  Say 'Готово ✓' Green
}

function Invoke-Uninstall {
  Say '=== Удаление OpenCode Customizer ===' Cyan
  if (Test-Path -LiteralPath $PluginDir) {
    Remove-Item -LiteralPath $PluginDir -Recurse -Force
    Say ('Плагин удалён: ' + $PluginDir) Green
    Say 'Перезапусти OpenCode Desktop, чтобы изменения применились.'
  } else {
    Say ('Плагин не найден: ' + $PluginDir) Yellow
  }
}

switch ($Action.ToLowerInvariant()) {
  'install' { Invoke-Install }
  'uninstall' { Invoke-Uninstall }
  default { Say 'Используй Install.cmd или Uninstall.cmd' Yellow; exit 1 }
}
