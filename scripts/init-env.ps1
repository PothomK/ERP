[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$destination = Join-Path $projectRoot '.env'
if (Test-Path -LiteralPath $destination) {
    Write-Host '.env already exists; existing configuration was preserved.'
    Write-Host 'For the standard demo, use ERP_DEMO_ENABLED=true, ERP_DEMO_DATA_ENABLED=true, and ERP_DEMO_PASSWORD=ErpDemo@2026! in a new database.'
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
    'ERP_DEMO_DATA_ENABLED=true'
    'ERP_DEMO_PASSWORD=ErpDemo@2026!'
    'ERP_WEB_PORT=18080'
    'ERP_API_PORT=18081'
    'ERP_DB_PORT=13306'
)
[System.IO.File]::WriteAllLines($destination, $values, (New-Object System.Text.UTF8Encoding $false))
Write-Host 'Created .env with random database passwords and JWT secret. Standard demo data will be initialized on first startup.'
Write-Host 'Demo usernames: admin, purchase, sales, warehouse, finance. Demo password: ErpDemo@2026!'
Write-Host 'Do not commit .env.'
