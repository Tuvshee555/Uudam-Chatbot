@echo off
rem Uudam: puts the Chrome panel that fills in China's arrival card on this computer and keeps it up to date.
rem It only downloads that panel from uudam-chatbot.vercel.app and sends nothing anywhere.
rem To remove it: delete "Uudam khyatad kart" from the Startup folder (Win+R, shell:startup) and restart.
set "UUDAM_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:UUDAM_SELF,[Text.Encoding]::UTF8); & ([ScriptBlock]::Create($t.Substring($t.LastIndexOf('#INSTALL#')+9)))"
exit /b %errorlevel%
#INSTALL#
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$update = @'
param([switch]$Once)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem
$from = if ($env:UUDAM_KART_FROM) { $env:UUDAM_KART_FROM } else { 'https://uudam-chatbot.vercel.app' }
$place = Join-Path $env:LOCALAPPDATA 'UudamKart'
$panel = Join-Path $place 'khyatad-kart'
function Read-Version($text) { if ($text -match '"version":\s*"([\d.]+)"') { $Matches[1] } else { '' } }
function Update-Panel {
  $web = New-Object Net.WebClient
  $web.Headers['Cache-Control'] = 'no-cache'
  $new = $web.DownloadString("$from/khyatad-kart.json?t=$([DateTime]::UtcNow.Ticks)")
  $version = Read-Version $new
  $manifest = Join-Path $panel 'manifest.json'
  $have = if ([IO.File]::Exists($manifest)) { Read-Version ([IO.File]::ReadAllText($manifest)) } else { '' }
  if (-not $version -or $version -eq $have) { return }
  $zip = Join-Path $place 'new.zip'; $fresh = Join-Path $place 'new'
  $web.DownloadFile("$from/khyatad-kart.zip?v=$version", $zip)
  # A download cut short, or one of another version, is left alone until the next time.
  if ($new -notmatch '"sha256":\s*"([0-9a-f]{64})"' -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $Matches[1]) { throw 'The downloaded file is not complete.' }
  if (Test-Path $fresh) { Remove-Item $fresh -Recurse -Force }
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $fresh)
  [void][IO.Directory]::CreateDirectory($panel)
  # The manifest goes last: Chrome takes the new files when the version in it changes.
  Get-ChildItem $fresh | Where-Object { $_.Name -ne 'manifest.json' } | Copy-Item -Destination $panel -Recurse -Force
  Copy-Item (Join-Path $fresh 'manifest.json') $manifest -Force
  Remove-Item $fresh -Recurse -Force; Remove-Item $zip -Force
}
if ($Once) { Update-Panel; exit }
while ($true) {
  try { Update-Panel } catch { }
  [GC]::Collect()
  Start-Sleep -Seconds 600
}
'@
try {
  $place = Join-Path $env:LOCALAPPDATA 'UudamKart'
  [void][IO.Directory]::CreateDirectory($place)
  $script = Join-Path $place 'update.ps1'
  # The older one stops first, so that installing again is also how it is updated.
  if (-not $env:UUDAM_QUIET) { Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*UudamKart\update.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force } }
  [IO.File]::WriteAllText($script, $update, (New-Object Text.UTF8Encoding($true)))
  & $script -Once
  if ($env:UUDAM_QUIET) { exit }
  $run = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Uudam khyatad kart.lnk'))
  $link.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $link.Arguments = $run
  $link.WindowStyle = 7
  $link.Save()
  Start-Process -FilePath $link.TargetPath -ArgumentList $run -WindowStyle Hidden
  Set-Clipboard -Value (Join-Path $place 'khyatad-kart')
  [void][Windows.Forms.MessageBox]::Show("Татаж дууслаа. Одоо Chrome дээр нэг удаа:`n`n1. Хаягийн мөрөнд chrome://extensions гэж бичээд Enter дарна.`n2. Баруун дээд буланд Developer mode-г асаана. Дараа нь унтрааж болохгүй.`n3. Load unpacked дарна.`n4. Гарсан цонхны доод талын Folder нүдэнд Ctrl+V дараад Select Folder дарна.`n`nХавтасны зам хуулагдсан байгаа. Дууссаны дараа OK дарна.", 'Хятадын ирэх карт')
} catch {
  if ($env:UUDAM_QUIET) { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
  [void][Windows.Forms.MessageBox]::Show("Суулгаж чадсангүй. Интернэтээ шалгаад дахин нээнэ үү.`n`n$($_.Exception.Message)", 'Хятадын ирэх карт')
}
