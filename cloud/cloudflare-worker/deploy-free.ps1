$ErrorActionPreference = 'Stop'

$workerRoot = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $workerRoot '..\..')).Path
$nodePath = (Get-Command node -ErrorAction Stop).Source
$wranglerPath = Join-Path $workerRoot 'node_modules\wrangler\bin\wrangler.js'
$configPath = Join-Path $workerRoot 'wrangler.jsonc'
$deployConfigPath = Join-Path $workerRoot 'wrangler.deploy.jsonc'

if (-not (Test-Path -LiteralPath $deployConfigPath)) {
    Copy-Item -LiteralPath $configPath -Destination $deployConfigPath
}

if (-not (Test-Path -LiteralPath $wranglerPath)) {
    Push-Location $workerRoot
    try {
        & npm install
        if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
    }
    finally {
        Pop-Location
    }
}

$accountId = (Read-Host 'Cloudflare Account ID').Trim()
if ($accountId -notmatch '^[a-f0-9]{32}$') {
    throw 'Cloudflare Account ID must be the 32-character ID shown in the dashboard.'
}

$secureApiToken = Read-Host 'Short-lived Cloudflare API Token (hidden input)' -AsSecureString
if ($secureApiToken.Length -lt 20) { throw 'Cloudflare API Token is empty or too short.' }

$tokenPointer = [IntPtr]::Zero
$apiToken = $null
$previousApiToken = $env:CLOUDFLARE_API_TOKEN
$previousAccountId = $env:CLOUDFLARE_ACCOUNT_ID
$hadApiToken = Test-Path Env:CLOUDFLARE_API_TOKEN
$hadAccountId = Test-Path Env:CLOUDFLARE_ACCOUNT_ID
$syncToken = $null
$pushedLocation = $false

try {
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureApiToken)
    $apiToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
    $env:CLOUDFLARE_API_TOKEN = $apiToken
    $env:CLOUDFLARE_ACCOUNT_ID = $accountId

    Push-Location $workerRoot
    $pushedLocation = $true

    $config = Get-Content -LiteralPath $deployConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $database = @($config.d1_databases)[0]
    if (-not $database -or $database.database_id -eq '00000000-0000-0000-0000-000000000000') {
        & $nodePath $wranglerPath d1 create discover-amzn-data --binding DATA --update-config --config $deployConfigPath
        if ($LASTEXITCODE -ne 0) { throw 'D1 creation failed. Check the token permissions and account plan.' }
    }

    & $nodePath $wranglerPath d1 migrations apply discover-amzn-data --remote --config $deployConfigPath
    if ($LASTEXITCODE -ne 0) { throw 'D1 migration failed; the Worker has not been deployed.' }

    $deployOutput = @(& $nodePath $wranglerPath deploy --config $deployConfigPath 2>&1)
    $deployExitCode = $LASTEXITCODE
    foreach ($line in $deployOutput) { Write-Host $line }
    if ($deployExitCode -ne 0) { throw 'Worker deployment failed.' }

    $deployText = $deployOutput -join "`n"
    $urlMatch = [regex]::Match($deployText, 'https://discover-amzn-storage\.[a-z0-9-]+\.workers\.dev', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if (-not $urlMatch.Success) {
        throw 'Deployment succeeded, but Wrangler did not print the workers.dev URL. Find it in Cloudflare Workers & Pages, then rerun this script after confirming the account setup.'
    }
    $cloudUrl = $urlMatch.Value

    $syncToken = (& $nodePath -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))").Trim()
    if ($syncToken -notmatch '^[a-f0-9]{64}$') { throw 'Could not generate the local sync secret.' }
    $syncToken | & $nodePath $wranglerPath secret put DISCOVER_STORAGE_TOKEN --config $deployConfigPath
    if ($LASTEXITCODE -ne 0) { throw 'Worker secret upload failed; local sync settings were not changed.' }

    $envPath = Join-Path $repoRoot '.env'
    $lines = [System.Collections.Generic.List[string]]::new()
    if (Test-Path -LiteralPath $envPath) {
        foreach ($line in [System.IO.File]::ReadAllLines($envPath)) { $lines.Add($line) }
    }

    $settings = [ordered]@{
        DISCOVER_CLOUD_PROVIDER = 'http'
        DISCOVER_CLOUD_URL = $cloudUrl
        DISCOVER_CLOUD_TOKEN = $syncToken
        DISCOVER_CLOUD_SYNC_INTERVAL = '300'
    }
    foreach ($entry in $settings.GetEnumerator()) {
        $pattern = '^\s*' + [regex]::Escape($entry.Key) + '\s*='
        $foundIndex = -1
        for ($index = 0; $index -lt $lines.Count; $index += 1) {
            if ($lines[$index] -match $pattern) { $foundIndex = $index; break }
        }
        $replacement = "$($entry.Key)=$($entry.Value)"
        if ($foundIndex -ge 0) { $lines[$foundIndex] = $replacement }
        else { $lines.Add($replacement) }
    }

    [System.IO.File]::WriteAllLines($envPath, $lines, [System.Text.UTF8Encoding]::new($false))
    Write-Host ''
    Write-Host "Discover amzn cloud sync is deployed: $cloudUrl"
    Write-Host 'The generated sync secret is saved locally in the ignored repository .env file and in the Worker Secret.'
    Write-Host 'Restart Discover amzn, then click “立即同步与备份” to start the first sync.'
}
finally {
    if ($pushedLocation) { Pop-Location }
    if ($hadApiToken) { $env:CLOUDFLARE_API_TOKEN = $previousApiToken }
    else { Remove-Item Env:CLOUDFLARE_API_TOKEN -ErrorAction SilentlyContinue }
    if ($hadAccountId) { $env:CLOUDFLARE_ACCOUNT_ID = $previousAccountId }
    else { Remove-Item Env:CLOUDFLARE_ACCOUNT_ID -ErrorAction SilentlyContinue }
    if ($tokenPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer) }
    if ($secureApiToken) { $secureApiToken.Dispose() }
    $apiToken = $null
    $syncToken = $null
    $previousApiToken = $null
}


