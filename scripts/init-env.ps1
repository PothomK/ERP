[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$destination = Join-Path $projectRoot '.env'
if (Test-Path -LiteralPath $destination) {
    Write-Host '.env already exists; existing configuration was preserved.'
    exit 0
}
function New-RandomSecret {
    param([int]$Length = 32)
    $bytes = New-Object byte[] $Length
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([Convert]::ToBase64String($bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}
$values = @(
    'MYSQL_DATABASE=erp'
    'MYSQL_USER=erp'
    "MYSQL_PASSWORD=$(New-RandomSecret)"
    "MYSQL_ROOT_PASSWORD=$(New-RandomSecret)"
    "JWT_SECRET=$(New-RandomSecret 48)"
    'ERP_DEMO_ENABLED=true'
    "ERP_DEMO_PASSWORD=$(New-RandomSecret 18)"
    'ERP_WEB_PORT=18080'
    'ERP_API_PORT=18081'
    'ERP_DB_PORT=13306'
)
[System.IO.File]::WriteAllLines($destination, $values, (New-Object System.Text.UTF8Encoding $false))
Write-Host 'Created .env with random local credentials. Demo usernames: admin, purchase, sales, warehouse, finance.'
Write-Host 'Read ERP_DEMO_PASSWORD from .env to sign in. Do not commit this file.'
