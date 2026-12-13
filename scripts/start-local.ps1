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
& $nodePath --import tsx server/index.ts
exit $LASTEXITCODE
