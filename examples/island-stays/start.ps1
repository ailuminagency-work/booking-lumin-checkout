param([switch] $TestDatabase)
$ErrorActionPreference='Stop'
$repoRoot=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$listenPort=if ($TestDatabase) {4198} else {4197}
$arguments=@('--import','tsx','examples/island-stays/server.mjs')
if ($TestDatabase) { $arguments+='--test' }
$stateDir=Join-Path ([Environment]::GetFolderPath('UserProfile')) '.booking-lumin-local/island-stays-v1'
[void][IO.Directory]::CreateDirectory($stateDir)
$address='http://127.0.0.1:'+$listenPort
try { $catalog=Invoke-RestMethod -TimeoutSec 2 -Uri ($address+'/api/catalog') } catch { $catalog=$null }
if ($catalog.homes.slug -contains 'aruba') { Write-Output $address; exit 0 }
$node=(Get-Command node -ErrorAction Stop).Source
$process=Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $repoRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stateDir "web-$listenPort.out") -RedirectStandardError (Join-Path $stateDir "web-$listenPort.err")
for ($i=0;$i -lt 200;$i++) {
  Start-Sleep -Milliseconds 600
  $process.Refresh()
  if ($process.HasExited) {throw "Island Stays exited. See web-$listenPort.err in the private local runtime folder."}
  try { $catalog=Invoke-RestMethod -TimeoutSec 2 -Uri ($address+'/api/catalog'); if ($catalog.homes.slug -contains 'aruba') { Write-Output $address; exit 0 } } catch {}
}
throw "Island Stays has not reported ready yet. See web-$listenPort.err in the private local runtime folder."
