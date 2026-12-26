@echo off
rem Uudam: lets the admin page copy several passport photos at once, as files, so that Ctrl+V pastes them all.
rem It answers only this computer and only the Uudam and Magnai admin pages, and sends nothing anywhere.
rem To remove it: delete "Uudam zurag" from the Startup folder (Win+R, shell:startup) and restart.
set "UUDAM_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:UUDAM_SELF,[Text.Encoding]::UTF8); & ([ScriptBlock]::Create($t.Substring($t.LastIndexOf('#INSTALL#')+9)))"
exit /b
#INSTALL#
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$watch = @'
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$origins = @('https://uudam-chatbot.vercel.app', 'https://magnai-chatbot.vercel.app') + @($env:UUDAM_ORIGIN | Where-Object { $_ })
$root = Join-Path $env:LOCALAPPDATA 'UudamZurag\photos'
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add('http://localhost:47631/')
# Already running: one is enough.
try { $listener.Start() } catch { exit }
function Read-Field($url, $name) { $found = [regex]::Match($url, '[?&]' + $name + '=([^&]*)'); if ($found.Success) { [Uri]::UnescapeDataString($found.Groups[1].Value) } else { '' } }
while ($true) {
  $context = $listener.GetContext()
  $request = $context.Request; $response = $context.Response
  $response.StatusCode = 403
  try {
    $origin = $request.Headers['Origin']
    if ($origins -ccontains $origin) {
      $response.Headers['Access-Control-Allow-Origin'] = $origin
      $response.Headers['Access-Control-Allow-Private-Network'] = 'true'
      $response.Headers['Access-Control-Allow-Headers'] = 'content-type'
      $path = $request.Url.AbsolutePath; $batch = Read-Field $request.RawUrl 'batch'
      $response.StatusCode = 400
      if ($request.HttpMethod -eq 'OPTIONS' -or $path -eq '/hello') { $response.StatusCode = 200 }
      elseif ($request.HttpMethod -eq 'POST' -and $batch -cmatch '^[a-z0-9]{1,20}$') {
        $folder = Join-Path $root $batch
        if ($path -eq '/photo' -and $request.ContentLength64 -gt 0 -and $request.ContentLength64 -le 60MB) {
          $name = (Read-Field $request.RawUrl 'name') -replace '[\\/:*?"<>|\x00-\x1f]', ' '
          if ($name -match '^\d+\. .+\.(jpg|png|webp|gif|heic|pdf)$') {
            [void][IO.Directory]::CreateDirectory($folder)
            $file = [IO.File]::Create((Join-Path $folder $name))
            try { $request.InputStream.CopyTo($file) } finally { $file.Close() }
            $response.StatusCode = 200
          }
        } elseif ($path -eq '/copy' -and [IO.Directory]::Exists($folder)) {
          $files = @([IO.Directory]::GetFiles($folder) | Sort-Object { [int][regex]::Match([IO.Path]::GetFileName($_), '^\d+').Value })
          if ([string]$files.Count -eq (Read-Field $request.RawUrl 'total')) {
            $list = New-Object Collections.Specialized.StringCollection
            $list.AddRange([string[]]$files)
            # Another program may hold the clipboard for a moment.
            for ($try = 0; $try -lt 30; $try++) { try { [Windows.Forms.Clipboard]::SetFileDropList($list); $response.StatusCode = 200; break } catch { Start-Sleep -Milliseconds 100 } }
          }
          # Passports do not stay on the computer: only what was copied within a day.
          Get-ChildItem $root -Directory | Where-Object { $_.CreationTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        }
      }
    }
  } catch { $response.StatusCode = 500 }
  try { $response.Close() } catch { }
}
'@
try {
  $place = Join-Path $env:LOCALAPPDATA 'UudamZurag'
  [void][IO.Directory]::CreateDirectory($place)
  $script = Join-Path $place 'watch.ps1'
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
  if (-not $env:UUDAM_QUIET) { [void][Windows.Forms.MessageBox]::Show('Бэлэн боллоо. Chrome руу буцна уу.', 'Уудам зураг') }
} catch {
  if ($env:UUDAM_QUIET) { throw }
  [void][Windows.Forms.MessageBox]::Show("Суулгаж чадсангүй: $($_.Exception.Message)", 'Уудам зураг')
}
