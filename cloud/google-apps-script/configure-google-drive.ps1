$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $scriptRoot '..\..')).Path
$envPath = Join-Path $repoRoot '.env'
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$syncToken = $null

try {
    $rng.GetBytes($bytes)
    $syncToken = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

    Write-Host ''
    Write-Host 'One-time Google Drive setup'
    Write-Host '1. Copy this 64-character token into Apps Script Project Settings > Script Properties.'
    Write-Host '   Property name: DISCOVER_SYNC_TOKEN'
    Write-Host '   Keep this value private; do not send it in chat.'
    Write-Host ''
    Write-Host $syncToken
    Write-Host ''
    Write-Host '2. In Apps Script, run initializeDriveStorage(), approve Drive access, then deploy as a Web app.'
    Write-Host '   Execute as: Me. Who has access: Anyone.'
    Write-Host '3. Paste the deployed /exec URL here. This window must stay open during setup.'
    $webAppUrl = (Read-Host 'Google Apps Script Web App URL').Trim()
    if ($webAppUrl -notmatch '^https://script\.google\.com/macros/s/[^/]+/exec/?$') {
        throw 'Expected a deployed URL like https://script.google.com/macros/s/DEPLOYMENT_ID/exec'
    }

    $lines = [System.Collections.Generic.List[string]]::new()
    if (Test-Path -LiteralPath $envPath) {
        foreach ($line in [System.IO.File]::ReadAllLines($envPath)) { $lines.Add($line) }
    }
    $settings = [ordered]@{
        DISCOVER_CLOUD_PROVIDER = 'google-apps-script'
        DISCOVER_CLOUD_URL = $webAppUrl.TrimEnd('/')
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
    Write-Host 'Google Drive live sync settings were saved in the ignored repository .env file.'
    Write-Host 'Restart Discover amzn, then use the sidebar sync button for the first sync.'
}
finally {
    if ($rng) { $rng.Dispose() }
    if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
    $syncToken = $null
    $webAppUrl = $null
}

