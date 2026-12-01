$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } elseif ($env:MOTION_NODE) { $env:MOTION_NODE } else {
    Get-Process node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -Unique |
        Where-Object { $_ -match 'CodexPrimaryRuntime.*dependencies\\node\\bin\\node.exe$' } | Select-Object -First 1
}
if (!$nodePath) { throw 'Install Node.js 22.12 or newer, reopen PowerShell, and run this script again.' }
if (!(Test-Path node_modules/tsx)) { throw 'Dependencies are missing. Run npm ci first.' }
if (!(Test-Path dist/index.html)) { throw 'Build the frontend with npm run build first.' }
$env:Path = (Split-Path $nodePath) + ';' + $env:Path
& $nodePath scripts/local-ai.mjs
if ($LASTEXITCODE -ne 0) { Write-Warning 'Local AI is unavailable; manual and deterministic workflows remain available.' }
New-Item -ItemType Directory -Force -Path data | Out-Null
$registry = Join-Path $repo 'data/motion-processes.json'
if (Test-Path -LiteralPath $registry) {
    foreach ($entry in (Get-Content -LiteralPath $registry -Raw | ConvertFrom-Json)) {
        $running = Get-Process -Id $entry.id -ErrorAction SilentlyContinue
        if ($running -and $running.StartTime.ToUniversalTime().ToString('o') -eq $entry.started -and $running.Path -eq $nodePath) {
            Stop-Process -Id $entry.id
            $running.WaitForExit(5000) | Out-Null
        }
    }
}
foreach ($port in 3001,5173) {
    $socket = New-Object System.Net.Sockets.TcpClient
    try { $socket.Connect('127.0.0.1',$port); throw "Port $port is already in use. Stop its existing MotionAI process before launching; no second API writer was started." }
    catch [System.Net.Sockets.SocketException] { }
    finally { $socket.Dispose() }
}
$processes = @()
try {
    foreach ($spec in @(
        @{name='api'; arguments='--import tsx server/index.ts'},
        @{name='web'; arguments='node_modules/vite/bin/vite.js --host 127.0.0.1 --strictPort'}
    )) {
        $process = Start-Process -FilePath $nodePath -ArgumentList $spec.arguments -WorkingDirectory $repo -WindowStyle Hidden -PassThru -RedirectStandardOutput "data/$($spec.name).stdout.log" -RedirectStandardError "data/$($spec.name).stderr.log"
        $processes += @{id=$process.Id; started=$process.StartTime.ToUniversalTime().ToString('o'); name=$spec.name}
    }
    ConvertTo-Json -InputObject @($processes) | Set-Content -LiteralPath $registry
    Write-Host 'MotionAI: http://127.0.0.1:5173 | API: http://127.0.0.1:3001'
    Write-Host 'Run this script again to restart these processes. Logs: data/*.log'
} catch {
    foreach ($entry in $processes) { Stop-Process -Id $entry.id -ErrorAction SilentlyContinue }
    throw
}
