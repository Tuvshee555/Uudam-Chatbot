@echo off
rem Uudam: copies the passport photos the admin page downloads, as files, so that Ctrl+V pastes them all.
rem It only looks at files named "Passport 1of4 ..." in Downloads and sends nothing anywhere.
rem To remove it: delete "Uudam zurag" from the Startup folder (Win+R, shell:startup).
set "UUDAM_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:UUDAM_SELF,[Text.Encoding]::UTF8); & ([ScriptBlock]::Create($t.Substring($t.LastIndexOf('#INSTALL#')+9)))"
exit /b
#INSTALL#
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$watch = @'
$ErrorActionPreference = 'SilentlyContinue'
$mutex = New-Object Threading.Mutex($false, 'UudamPhotoCopy')
if (-not $mutex.WaitOne(0)) { exit }
Add-Type -AssemblyName System.Windows.Forms
$pattern = '^Passport (\d+)of(\d+) ([a-z0-9]+) (.+)\.(jpg|png|webp|gif|heic|pdf)$'
$downloads = if ($env:UUDAM_DOWNLOADS) { $env:UUDAM_DOWNLOADS } else { (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path }
while ($true) {
  Start-Sleep -Milliseconds 300
  $files = @([IO.Directory]::GetFiles($downloads, 'Passport *of* *') | ForEach-Object {
    $match = [regex]::Match([IO.Path]::GetFileName($_), $pattern)
    # An older download is left where it is: only a press of the button may change the clipboard.
    if ($match.Success -and [IO.File]::GetLastWriteTime($_) -gt (Get-Date).AddMinutes(-3)) {
      [pscustomobject]@{ Path = $_; Index = [int]$match.Groups[1].Value; Total = [int]$match.Groups[2].Value; Batch = $match.Groups[3].Value; Name = $match.Groups[4].Value + '.' + $match.Groups[5].Value }
    }
  })
  foreach ($group in @($files | Group-Object Batch)) {
    $set = @($group.Group | Sort-Object Index)
    if ($set.Count -lt $set[0].Total) { continue }
    $folder = Join-Path $downloads ('Паспорт зураг\' + (Get-Date -Format 'yyyy-MM-dd HH.mm.ss') + ' ' + [IO.Path]::GetFileNameWithoutExtension($set[0].Name))
    [void][IO.Directory]::CreateDirectory($folder)
    $list = New-Object Collections.Specialized.StringCollection
    foreach ($file in $set) {
      $target = Join-Path $folder ([string]$file.Index + '. ' + $file.Name)
      # Still being written or scanned: tried again a little later.
      for ($try = 0; $try -lt 20; $try++) { try { [IO.File]::Move($file.Path, $target); break } catch { Start-Sleep -Milliseconds 100 } }
      if ([IO.File]::Exists($target)) { [void]$list.Add($target) }
    }
    if ($list.Count) { for ($try = 0; $try -lt 20; $try++) { try { [Windows.Forms.Clipboard]::SetFileDropList($list); break } catch { Start-Sleep -Milliseconds 100 } } }
  }
}
'@
try {
  $home2 = Join-Path $env:LOCALAPPDATA 'UudamZurag'
  [void][IO.Directory]::CreateDirectory($home2)
  $script = Join-Path $home2 'watch.ps1'
  # The older one stops first, so that installing again is also how it is updated.
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*UudamZurag\watch.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  [IO.File]::WriteAllText($script, $watch, (New-Object Text.UTF8Encoding($true)))
  $run = "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Uudam zurag.lnk'))
  $link.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $link.Arguments = $run
  $link.WindowStyle = 7
  $link.Save()
  Start-Process -FilePath $link.TargetPath -ArgumentList $run -WindowStyle Hidden
  if (-not $env:UUDAM_QUIET) { [void][Windows.Forms.MessageBox]::Show('Бэлэн боллоо. Одоо «Зургуудыг хуулах» дараад Ctrl+V дарна.', 'Уудам зураг') }
} catch {
  if ($env:UUDAM_QUIET) { throw }
  [void][Windows.Forms.MessageBox]::Show("Суулгаж чадсангүй: $($_.Exception.Message)", 'Уудам зураг')
}
