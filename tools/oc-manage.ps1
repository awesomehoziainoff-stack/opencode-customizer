param(
  [Parameter(Position=0)][string]$Action = 'status',
  [string]$Asar = '',
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$ScriptsDir = $PSScriptRoot
$Root = Split-Path -Parent $ScriptsDir
$UserProfile = $env:USERPROFILE
if (-not $UserProfile) { $UserProfile = [Environment]::GetFolderPath('UserProfile') }
$TargetDir = Join-Path $UserProfile '.config\opencode\desktop-custom'
$BackupDir = Join-Path $TargetDir '.backup'
$BackupFile = Join-Path $BackupDir 'app.asar.original'
$MetaFile = Join-Path $BackupDir 'meta.json'

function Fail([string]$msg) {
  Write-Host ''
  Write-Host ('✗ ' + $msg) -ForegroundColor Red
  exit 1
}

function Get-InnerMessage($err) {
  $m = $err
  while ($m.InnerException -and ($m -is [System.Management.Automation.MethodInvocationException] -or $m -is [System.Reflection.TargetInvocationException])) {
    $m = $m.InnerException
  }
  return $m.Message
}

function Normalize-AsarCandidate([string]$p) {
  if (-not $p) { return $null }
  $p = $p.Trim().Trim('"').Trim()
  if (-not $p) { return $null }
  try {
    if (Test-Path -LiteralPath $p -PathType Container) {
      $p2 = Join-Path $p 'resources\app.asar'
      if (Test-Path -LiteralPath $p2) { $p = $p2 }
      else {
        $p3 = Join-Path $p 'app.asar'
        if (Test-Path -LiteralPath $p3) { $p = $p3 }
      }
    }
    if (Test-Path -LiteralPath $p -PathType Leaf) {
      $item = Get-Item -LiteralPath $p
      if ($item.Extension -ieq '.exe') {
        $p2 = Join-Path $item.DirectoryName 'resources\app.asar'
        if (Test-Path -LiteralPath $p2) { $p = $p2 }
      }
      if (Test-Path -LiteralPath $p -PathType Leaf) {
        $fi = Get-Item -LiteralPath $p
        if ($fi.Name -ieq 'app.asar' -and $fi.Length -gt 20MB) { return $fi.FullName }
      }
    }
  } catch { }
  return $null
}

function Add-AsarCandidate([System.Collections.Generic.List[string]]$list, [string]$raw) {
  if (-not $raw) { return }
  $n = Normalize-AsarCandidate $raw
  if ($n -and -not $list.Contains($n)) { $list.Add($n) }
}

function Get-ExeFromCommandLine([string]$raw) {
  if (-not $raw) { return $null }
  $m = [regex]::Match($raw, '"([^"]+\.exe)"')
  if ($m.Success) { return $m.Groups[1].Value }
  $m = [regex]::Match($raw, '([A-Za-z]:\\[^"]*?\.exe)')
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

function Find-AsarCandidates {
  $list = New-Object System.Collections.Generic.List[string]

  # 1) Стандартные пути установки
  $paths = New-Object System.Collections.Generic.List[string]
  if ($env:LOCALAPPDATA) {
    $paths.Add((Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop\resources\app.asar'))
    $paths.Add((Join-Path $env:LOCALAPPDATA 'Programs\OpenCode\resources\app.asar'))
    $paths.Add((Join-Path $env:LOCALAPPDATA 'Programs\opencode-desktop\resources\app.asar'))
    $paths.Add((Join-Path $env:LOCALAPPDATA 'Programs\OpenCode Desktop\resources\app.asar'))
    $paths.Add((Join-Path $env:LOCALAPPDATA 'Programs\opencode\resources\app.asar'))
    $paths.Add((Join-Path $env:LOCALAPPDATA 'OpenCode\resources\app.asar'))
  }
  if ($env:ProgramFiles) {
    $paths.Add((Join-Path $env:ProgramFiles 'OpenCode\resources\app.asar'))
    $paths.Add((Join-Path $env:ProgramFiles 'OpenCode Desktop\resources\app.asar'))
  }
  $pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
  if ($pf86) {
    $paths.Add((Join-Path $pf86 'OpenCode\resources\app.asar'))
    $paths.Add((Join-Path $pf86 'OpenCode Desktop\resources\app.asar'))
  }
  if ($env:LOCALAPPDATA) {
    $paths.Add((Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop\OpenCode.exe'))
  }
  foreach ($p in $paths) { Add-AsarCandidate $list $p }

  # 2) Реестр Windows (установленные программы)
  $regRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($root in $regRoots) {
    try {
      $apps = @(Get-ItemProperty $root -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and ($_.DisplayName -match '^OpenCode(\s|$)') -and ($_.DisplayName -notmatch 'Go\b') })
      foreach ($app in $apps) {
        $raws = @($app.DisplayIcon, $app.UninstallString, $app.InstallLocation)
        foreach ($raw in $raws) {
          if (-not $raw) { continue }
          $s = [string]$raw
          $exe = Get-ExeFromCommandLine $s
          if ($exe) { Add-AsarCandidate $list $exe; continue }
          $dir = ($s -replace ',\d+\s*$', '').Trim().Trim('"')
          if ($dir -and (Test-Path -LiteralPath $dir)) { Add-AsarCandidate $list $dir }
        }
      }
    } catch { }
  }

  # 3) Запущенные процессы OpenCode
  try {
    Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^(OpenCode|opencode-desktop)$' } | ForEach-Object {
      if ($_.Path) { Add-AsarCandidate $list $_.Path }
    }
  } catch { }

  # 4) Поиск по папкам с именем opencode в LOCALAPPDATA
  if ($env:LOCALAPPDATA) {
    foreach ($base in @($env:LOCALAPPDATA, (Join-Path $env:LOCALAPPDATA 'Programs'))) {
      if (-not (Test-Path -LiteralPath $base)) { continue }
      try {
        Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'opencode' -and $_.Name -notmatch 'prestage|update-|opencode-go|go-limits' } | ForEach-Object {
          Add-AsarCandidate $list (Join-Path $_.FullName 'resources\app.asar')
          Add-AsarCandidate $list (Join-Path $_.FullName 'OpenCode.exe')
        }
      } catch { }
    }
  }

  # 5) Ярлыки в меню «Пуск» и на рабочем столе
  $lnkDirs = New-Object System.Collections.Generic.List[string]
  if ($env:APPDATA) { $lnkDirs.Add((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')) }
  if ($env:ProgramData) { $lnkDirs.Add((Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')) }
  if ($env:PUBLIC) { $lnkDirs.Add((Join-Path $env:PUBLIC 'Desktop')) }
  try { $desk = [Environment]::GetFolderPath('Desktop'); if ($desk) { $lnkDirs.Add($desk) } } catch { }
  try {
    $shell = New-Object -ComObject WScript.Shell
    foreach ($d in $lnkDirs) {
      if (-not (Test-Path -LiteralPath $d)) { continue }
      Get-ChildItem -LiteralPath $d -Recurse -Filter '*OpenCode*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
        try {
          $sc = $shell.CreateShortcut($_.FullName)
          if ($sc.TargetPath -and ($sc.TargetPath -match '\.exe$')) { Add-AsarCandidate $list $sc.TargetPath }
        } catch { }
      }
    }
  } catch { }

  return $list
}

function Resolve-AsarPath([string]$requested) {
  if ($requested) {
    $n = Normalize-AsarCandidate $requested
    if ($n) { return $n }
    return $null
  }
  if ($env:OC_CUSTOMIZER_ASAR) {
    $n = Normalize-AsarCandidate $env:OC_CUSTOMIZER_ASAR
    if ($n) { return $n }
  }
  foreach ($c in (Find-AsarCandidates)) {
    if (Test-Path -LiteralPath $c) { return $c }
  }
  return $null
}

function Load-Patcher {
  if (-not ('OcCustomizerPatcher' -as [type])) {
    $cs = Join-Path $ScriptsDir 'Patcher.cs'
    if (-not (Test-Path -LiteralPath $cs)) { Fail ('Не найден файл патчера: ' + $cs) }
    Add-Type -Path $cs -ErrorAction Stop
  }
}

function Wait-OpenCodeClosed([string]$asarPath) {
  $resDir = Split-Path -Parent $asarPath
  $appDir = Split-Path -Parent $resDir
  $announced = $false
  while ($true) {
    $procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^(OpenCode|opencode-desktop)$' -and $_.Path -and $_.Path.StartsWith($appDir, [System.StringComparison]::OrdinalIgnoreCase) })
    if ($procs.Count -eq 0) { break }
    if (-not $announced) {
      Write-Host ''
      Write-Host 'OpenCode Desktop сейчас запущен. Закрой все его окна (программа должна полностью выйти),' -ForegroundColor Yellow
      Write-Host 'я подожду и продолжу автоматически…' -ForegroundColor Yellow
      $announced = $true
    }
    Start-Sleep -Milliseconds 800
  }
  if ($announced) {
    Write-Host 'OpenCode закрыт — продолжаю.' -ForegroundColor Green
    Start-Sleep -Milliseconds 500
  }
}

function Start-OpenCodeIfPossible([string]$asarPath) {
  if ($NoLaunch) { return }
  $resDir = Split-Path -Parent $asarPath
  $appDir = Split-Path -Parent $resDir
  $exe = Join-Path $appDir 'OpenCode.exe'
  if (Test-Path -LiteralPath $exe) {
    Write-Host 'Запускаю OpenCode Desktop…' -ForegroundColor Cyan
    try { Start-Process -FilePath $exe | Out-Null }
    catch { Write-Host ('Не удалось запустить автоматически: ' + $_.Exception.Message + ' — запусти OpenCode вручную.') -ForegroundColor Yellow }
  }
}

function Invoke-ApplyCore([string]$asarPath) {
  Wait-OpenCodeClosed $asarPath
  Load-Patcher
  Write-Host 'Применяю патч к app.asar…'
  $res = ''
  try { $res = [OcCustomizerPatcher]::Apply($asarPath, $BackupFile) }
  catch { Fail (Get-InnerMessage $_.Exception) }

  if ($res -like 'already|*') {
    $ver = $res.Substring(8)
    Write-Host ('✅ Патч уже установлен в OpenCode Desktop ' + $ver + '.') -ForegroundColor Green
    return $ver
  }
  if ($res -like 'patched|*') {
    $ver = $res.Substring(8)
    Write-Host ('✅ Готово! Кастомайзер установлен в OpenCode Desktop ' + $ver + '.') -ForegroundColor Green
    try {
      New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
      $fi = Get-Item -LiteralPath $BackupFile
      $hash = (Get-FileHash -LiteralPath $BackupFile -Algorithm SHA256).Hash.ToLower()
      $meta = @{ version = $ver; date = (Get-Date).ToString('s'); sha256 = $hash; size = $fi.Length; asarPath = $asarPath } | ConvertTo-Json
      Set-Content -LiteralPath $MetaFile -Value $meta -Encoding UTF8
    } catch { }
    return $ver
  }
  Fail ('Неожиданный ответ патчера: ' + $res)
  return ''
}

function Copy-Payload([string]$sourceRoot) {
  New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
  Copy-Item -LiteralPath (Join-Path $sourceRoot 'engine.js') -Destination (Join-Path $TargetDir 'engine.js') -Force
  if (Test-Path -LiteralPath (Join-Path $sourceRoot 'README.md')) {
    Copy-Item -LiteralPath (Join-Path $sourceRoot 'README.md') -Destination (Join-Path $TargetDir 'README.md') -Force
  }
  foreach ($f in @('config.json', 'custom.css', 'custom.js')) {
    $dst = Join-Path $TargetDir $f
    if (-not (Test-Path -LiteralPath $dst)) {
      Copy-Item -LiteralPath (Join-Path $sourceRoot $f) -Destination $dst -Force
    }
  }
  $wDst = Join-Path $TargetDir 'wallpapers'
  New-Item -ItemType Directory -Force -Path $wDst | Out-Null
  $wSrc = Join-Path $sourceRoot 'wallpapers'
  if (Test-Path -LiteralPath $wSrc) {
    Get-ChildItem -LiteralPath $wSrc -File | ForEach-Object {
      $dst = Join-Path $wDst $_.Name
      if (-not (Test-Path -LiteralPath $dst)) { Copy-Item -LiteralPath $_.FullName -Destination $dst -Force }
    }
  }
  $tDst = Join-Path $TargetDir 'tools'
  New-Item -ItemType Directory -Force -Path $tDst | Out-Null
  Copy-Item -Path (Join-Path $Root 'tools\*') -Destination $tDst -Recurse -Force
  $wrapSrc = Join-Path $Root 'tools\wrappers'
  if (Test-Path -LiteralPath $wrapSrc) {
    Copy-Item -Path (Join-Path $wrapSrc '*.cmd') -Destination $TargetDir -Force
  }
}

function Invoke-Install {
  Write-Host '============================================================' -ForegroundColor DarkGray
  Write-Host '  OpenCode Customizer — установка' -ForegroundColor Cyan
  Write-Host '============================================================' -ForegroundColor DarkGray
  Write-Host ''
  $asarPath = Resolve-AsarPath $Asar
  if (-not $asarPath) {
    Write-Host ''
    Write-Host 'OpenCode Desktop не найден в стандартных местах.' -ForegroundColor Yellow
    Write-Host ('  Пользователь: ' + $env:USERNAME + ' · LOCALAPPDATA: ' + $env:LOCALAPPDATA)
    Write-Host '  Проверены: стандартные папки установки, реестр Windows, запущенные процессы, ярлыки.'
    Write-Host '  Если OpenCode Desktop установлен в другое место — вставь путь к нему ниже.'
    Write-Host '  (можно указать папку установки, OpenCode.exe или resources\app.asar)'
    Write-Host ''
    $manual = Read-Host 'Путь к OpenCode Desktop (или просто Enter — выход)'
    if ($manual) { $asarPath = Normalize-AsarCandidate $manual }
    if (-not $asarPath) {
      Fail ("OpenCode Desktop не найден.`n  Если он ещё не установлен — скачай с https://opencode.ai и запусти Install.cmd снова.`n  Либо укажи путь вручную: Install.cmd -Asar `"путь\к\resources\app.asar`"")
    }
  }
  Write-Host ('OpenCode Desktop найден: ' + $asarPath)
  $payload = Join-Path $Root 'app'
  if (-not (Test-Path -LiteralPath (Join-Path $payload 'engine.js'))) {
    Fail ('Повреждён установочный пакет: нет ' + (Join-Path $payload 'engine.js'))
  }
  Copy-Payload $payload
  Write-Host ('Файлы кастомайзера установлены в ' + $TargetDir) -ForegroundColor Green
  $null = Invoke-ApplyCore $asarPath
  Write-Host ''
  Write-Host 'Что дальше:' -ForegroundColor Cyan
  Write-Host '  • В окне OpenCode слева внизу появится кнопка 🎨 (или нажми Alt+C) — это панель кастомайзера.'
  Write-Host '  • Вкладка «Фон» — обои (положи картинку в wallpapers\ или выбери кнопкой).'
  Write-Host '  • «Тема», «Эффекты», «Стиль» — цвета, стекло, свечение, CRT, шрифты, масштаб.'
  Write-Host '  • «Окна» — скрытие любых элементов; «Двигать» — перемещение любого элемента.'
  Write-Host '  • «CSS/JS» — свой CSS и JavaScript.'
  Write-Host ('  • Подробная инструкция: ' + (Join-Path $TargetDir 'README.md'))
  Write-Host ''
  Start-OpenCodeIfPossible $asarPath
  Write-Host 'Готово ✓' -ForegroundColor Green
}

function Invoke-ApplyAction {
  $asarPath = Resolve-AsarPath $Asar
  if (-not $asarPath) { Fail 'OpenCode Desktop не найден. Укажи путь вручную: apply-customizer.cmd -Asar "путь\app.asar"' }
  $null = Invoke-ApplyCore $asarPath
  Start-OpenCodeIfPossible $asarPath
}

function Invoke-RestoreAction {
  $asarPath = Resolve-AsarPath $Asar
  if (-not $asarPath) { Fail 'OpenCode Desktop не найден.' }
  Wait-OpenCodeClosed $asarPath
  Load-Patcher
  $res = ''
  try { $res = [OcCustomizerPatcher]::Restore($asarPath, $BackupFile) }
  catch { Fail (Get-InnerMessage $_.Exception) }
  if ($res -like 'clean|*') {
    Write-Host 'ℹ Патч не обнаружен — app.asar уже оригинальный, восстанавливать нечего.' -ForegroundColor Yellow
  }
  elseif ($res -like 'restored|*') {
    Write-Host ('✅ Оригинальный app.asar восстановлен (версия ' + $res.Substring(9) + ').') -ForegroundColor Green
    Write-Host 'Теперь можно запустить OpenCode как обычно.'
  }
  else { Fail ('Неожиданный ответ патчера: ' + $res) }
}

function Invoke-StatusAction {
  $asarPath = Resolve-AsarPath $Asar
  if (-not $asarPath) { Fail 'OpenCode Desktop не найден.' }
  Load-Patcher
  try { Write-Host ([OcCustomizerPatcher]::Status($asarPath)) }
  catch { Fail (Get-InnerMessage $_.Exception) }
  Write-Host ''
  Write-Host 'Файлы кастомайзера:'
  foreach ($f in @('engine.js', 'config.json', 'custom.css', 'custom.js')) {
    $p = Join-Path $TargetDir $f
    $state = 'НЕТ'
    if (Test-Path -LiteralPath $p) { $state = 'ok' }
    Write-Host ('  ' + $f + ': ' + $state)
  }
  $bk = Join-Path $BackupDir 'app.asar.original'
  if (Test-Path -LiteralPath $bk) {
    Write-Host ('  Бэкап оригинала: ' + $bk + ' (' + [math]::Round((Get-Item -LiteralPath $bk).Length / 1MB) + ' МБ)')
  } else {
    Write-Host '  Бэкап оригинала: ещё не создавался'
  }
}

function Invoke-UninstallAction {
  Write-Host '=== Удаление OpenCode Customizer ===' -ForegroundColor Cyan
  $asarPath = Resolve-AsarPath $Asar
  if ($asarPath) { Invoke-RestoreAction }
  if (Test-Path -LiteralPath $TargetDir) {
    $ans = Read-Host ('Удалить папку с настройками, обоями и бэкапом (' + $TargetDir + ')? [y/N]')
    if ($ans -match '^(y|yes|д|да)$') {
      Remove-Item -LiteralPath $TargetDir -Recurse -Force
      Write-Host 'Папка удалена.' -ForegroundColor Green
    } else {
      Write-Host 'Папка оставлена (можно удалить вручную позже).'
    }
  }
  Write-Host 'Готово.' -ForegroundColor Green
}

try {
  switch ($Action.ToLowerInvariant()) {
    'install' { Invoke-Install }
    'apply' { Invoke-ApplyAction }
    'restore' { Invoke-RestoreAction }
    'status' { Invoke-StatusAction }
    'uninstall' { Invoke-UninstallAction }
    default {
      Write-Host 'Неизвестное действие. Доступно: install | apply | restore | status | uninstall'
      exit 1
    }
  }
} catch {
  Write-Host ''
  Write-Host ('✗ Ошибка: ' + (Get-InnerMessage $_.Exception)) -ForegroundColor Red
  exit 1
}
