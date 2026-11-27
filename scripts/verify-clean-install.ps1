#requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateRange(1024,65535)][int]$WebPort = 28080,
    [ValidateRange(1024,65535)][int]$ApiPort = 28081,
    [ValidateRange(1024,65535)][int]$DatabasePort = 23306,
    [switch]$KeepRunning
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$project = 'erp-clean-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,6)
$cache = Join-Path $projectRoot '.cache'
New-Item -ItemType Directory -Path $cache -Force | Out-Null
$cleanEnv = Join-Path $cache "$project.env"
$override = Join-Path $cache "$project.compose.yaml"
$resultPath = Join-Path $projectRoot 'docs/verification/stage4-artifacts'
New-Item -ItemType Directory -Path $resultPath -Force | Out-Null
if (!(Test-Path -LiteralPath (Join-Path $projectRoot '.env'))) { throw 'Run scripts/init-env.ps1 first.' }
$values = Get-Content -LiteralPath (Join-Path $projectRoot '.env') | Where-Object { $_ -notmatch '^(ERP_WEB_PORT|ERP_API_PORT|ERP_DB_PORT|ERP_DEMO_ENABLED|ERP_DEMO_DATA_ENABLED)=' }
$values += @("ERP_WEB_PORT=$WebPort", "ERP_API_PORT=$ApiPort", "ERP_DB_PORT=$DatabasePort", 'ERP_DEMO_ENABLED=true', 'ERP_DEMO_DATA_ENABLED=false')
[IO.File]::WriteAllLines($cleanEnv, $values, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($override, "services:`n  api:`n    image: erp-api:latest`n    environment:`n      ERP_DEMO_DATA_ENABLED: 'false'`n  web:`n    image: erp-web:latest`n", [Text.UTF8Encoding]::new($false))
$compose = @('compose','--env-file',$cleanEnv,'-p',$project,'-f',(Join-Path $projectRoot 'compose.yaml'),'-f',$override)
$previous = @{}
foreach ($key in @('ERP_TEST_URL','ERP_ENV_FILE','ERP_REQUIRE_EMPTY')) { $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }
Push-Location $projectRoot
try {
    # Exercise manual entry from an empty business database, separate from the standard demo.
    # A unique project name creates a fresh data volume; existing ERP volumes are never reset.
    docker @compose up -d --no-build --wait --wait-timeout 180
    if ($LASTEXITCODE -ne 0) { throw 'Clean Compose startup failed. Build api/web images first and check the selected ports.' }
    $env:ERP_TEST_URL = "http://127.0.0.1:$WebPort"
    $env:ERP_ENV_FILE = $cleanEnv
    $env:ERP_REQUIRE_EMPTY = 'true'
    node frontend/e2e/verify-release.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Clean-install browser acceptance failed.' }
    $sql = @'
SET NAMES utf8mb4;
SELECT version,description,success FROM flyway_schema_history ORDER BY installed_rank;
SELECT sku_id,quantity FROM stock_balance ORDER BY sku_id;
SELECT type,quantity,source_no FROM stock_movement ORDER BY id;
SELECT id,purchase_order_id,total_amount,paid_amount,status FROM payable ORDER BY id;
SELECT payable_id,amount,registered_by_name FROM payable_payment ORDER BY id;
'@
    $sql | docker @compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 --batch --raw -u"$MYSQL_USER" "$MYSQL_DATABASE"' > (Join-Path $resultPath 'clean-install-database.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Clean-install SQL verification failed.' }
    @{ project=$project; url=$env:ERP_TEST_URL; status='passed'; keptRunning=[bool]$KeepRunning; envFile=$cleanEnv; composeOverride=$override; timestamp=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $resultPath 'clean-install.json')
    Write-Host "PASS Empty Compose installation and complete browser workflow: $project"
} finally {
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
    if (!$KeepRunning) { docker @compose stop }
    Pop-Location
}
