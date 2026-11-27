#requires -Version 7.0
<#
.SYNOPSIS
    使用真实 HTTP API 验证 ERP 第一阶段的资料、库存读取和权限。
.DESCRIPTION
    启动 Compose 后运行：pwsh -File scripts/smoke-test.ps1
    密码从 ERP_DEMO_PASSWORD 或项目 .env 读取，也可用 -Password 指定。
    每次创建独立 QA 前缀的资料并保留，脚本不删除数据、不修改库存。
    本脚本覆盖基础资料与鉴权；采购、销售及付款事务由各阶段专项脚本验收。
#>
[CmdletBinding()]
param(
    [string]$BaseUrl = 'http://localhost:18080',
    [string]$Password = $env:ERP_DEMO_PASSWORD
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ([string]::IsNullOrWhiteSpace($Password)) {
    $envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env'
    if (Test-Path -LiteralPath $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile) {
            if ($line -match '^\s*ERP_DEMO_PASSWORD\s*=\s*(.*?)\s*$') {
                $Password = $Matches[1].Trim('"', "'")
                break
            }
        }
    }
}
if ([string]::IsNullOrWhiteSpace($Password)) {
    throw '请设置 ERP_DEMO_PASSWORD，或先生成项目 .env；不要将真实密码提交到仓库。'
}

$BaseUrl = $BaseUrl.TrimEnd('/')
$prefix = 'QA-' + [guid]::NewGuid().ToString('N').Substring(0, 12).ToUpperInvariant()
$script:passed = 0

function Assert-Check {
    param([bool]$Condition, [string]$Description)
    if (-not $Condition) { throw "验收失败：$Description" }
    $script:passed++
    Write-Host "PASS $Description"
}

function Invoke-Api {
    param(
        [string]$Method,
        [string]$Path,
        [string]$Token = '',
        [object]$Body = $null,
        [int[]]$ExpectedStatus = @(200)
    )
    $parameters = @{
        Uri = "$BaseUrl/api$Path"
        Method = $Method
        SkipHttpErrorCheck = $true
        TimeoutSec = 30
        Headers = @{ Accept = 'application/json' }
    }
    if ($Token) { $parameters.Headers.Authorization = "Bearer $Token" }
    if ($null -ne $Body) {
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = [System.Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 10 -Compress))
    }
    $response = Invoke-WebRequest @parameters
    if ([int]$response.StatusCode -notin $ExpectedStatus) {
        # 不输出登录请求或响应，避免密码、令牌进入日志。
        throw "$Method $Path 返回 HTTP $($response.StatusCode)，预期 $($ExpectedStatus -join '/')。"
    }
    $data = $null
    if (-not [string]::IsNullOrWhiteSpace($response.Content)) {
        try { $data = $response.Content | ConvertFrom-Json -Depth 30 }
        catch { throw "$Method $Path 未返回有效 JSON。" }
    }
    if ([int]$response.StatusCode -ge 400) {
        Assert-Check ($null -ne $data -and -not [string]::IsNullOrWhiteSpace($data.code) -and -not [string]::IsNullOrWhiteSpace($data.message)) "$Method $Path 错误提供稳定错误码和可读提示"
    }
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Data = $data }
}

Write-Host "ERP 第一阶段接口验收：$BaseUrl；测试数据前缀 $prefix（运行后保留）。"

$health = Invoke-Api GET '/health'
Assert-Check ($health.Data.status -eq 'UP') '服务健康状态为 UP'
$null = Invoke-Api GET '/skus' -ExpectedStatus 401
$null = Invoke-Api GET '/auth/me' -Token 'invalid-token' -ExpectedStatus 401
$null = Invoke-Api POST '/auth/login' -Body @{ username = 'admin'; password = [guid]::NewGuid().ToString('N') } -ExpectedStatus 401
$null = Invoke-Api POST '/auth/login' -Body @{ username = 'admin'; password = ('密' * 25) } -ExpectedStatus 400

$tokens = @{}
$roles = @{ admin = 'ADMIN'; purchase = 'PURCHASE'; sales = 'SALES'; warehouse = 'WAREHOUSE'; finance = 'FINANCE' }
foreach ($username in @('admin', 'purchase', 'sales', 'warehouse', 'finance')) {
    $login = Invoke-Api POST '/auth/login' -Body @{ username = $username; password = $Password }
    Assert-Check (-not [string]::IsNullOrWhiteSpace($login.Data.token) -and $login.Data.user.role -eq $roles[$username]) "$username 登录并返回正确角色"
    $tokens[$username] = $login.Data.token
    $me = Invoke-Api GET '/auth/me' -Token $tokens[$username]
    Assert-Check ($me.Data.username -eq $username -and $me.Data.role -eq $roles[$username]) "$username 身份来自已验证令牌"
}

$admin = $tokens.admin
$skuBody = @{ code = "$prefix-A".ToLowerInvariant(); name = '验收商品甲'; unit = '件'; enabled = $true }
$sku = (Invoke-Api POST '/skus' -Token $admin -Body $skuBody -ExpectedStatus 201).Data
Assert-Check ($sku.code -ceq "$prefix-A" -and $sku.stockQuantity -eq 0 -and $sku.enabled) '创建商品：编码大写、库存初始为零、状态启用'
$skuBody.code = "$prefix-A"
$null = Invoke-Api POST '/skus' -Token $admin -Body $skuBody -ExpectedStatus 409
$found = (Invoke-Api GET "/skus/by-code/$($sku.code)" -Token $admin).Data
Assert-Check ($found.id -eq $sku.id) '按编码查询返回原商品'

$skuB = (Invoke-Api POST '/skus' -Token $admin -Body @{ code = "$prefix-B"; name = '验收商品乙'; unit = '盒'; enabled = $true } -ExpectedStatus 201).Data
$firstPage = (Invoke-Api GET "/skus?q=$prefix&page=1&size=1" -Token $admin).Data
$secondPage = (Invoke-Api GET "/skus?q=$prefix&page=2&size=1" -Token $admin).Data
Assert-Check ($firstPage.total -eq 2 -and $firstPage.page -eq 1 -and $firstPage.size -eq 1 -and @($firstPage.items).Count -eq 1) '搜索和第一页分页由服务端返回'
Assert-Check ($secondPage.total -eq 2 -and $secondPage.page -eq 2 -and @($secondPage.items).Count -eq 1 -and $firstPage.items[0].id -ne $secondPage.items[0].id) '第二页记录不重复'
$empty = (Invoke-Api GET "/skus?q=$prefix-NONE" -Token $admin).Data
Assert-Check ($empty.total -eq 0 -and @($empty.items).Count -eq 0) '无匹配搜索返回空列表'

$skuBody.name = '验收商品甲（已修改）'
$skuBody.unit = '包'
$edited = (Invoke-Api PUT "/skus/$($sku.id)" -Token $admin -Body $skuBody).Data
Assert-Check ($edited.name -eq $skuBody.name -and $edited.unit -eq '包' -and $edited.stockQuantity -eq 0) '编辑商品不改变库存'
$disabled = (Invoke-Api PATCH "/skus/$($sku.id)/status" -Token $admin -Body @{ enabled = $false }).Data
Assert-Check (-not $disabled.enabled -and $disabled.stockQuantity -eq 0) '停用商品保留零库存和记录'
$filtered = (Invoke-Api GET "/skus?q=$prefix&enabled=false" -Token $admin).Data
Assert-Check ($filtered.total -eq 1 -and $filtered.items[0].id -eq $sku.id) '商品启停状态过滤生效'
$null = Invoke-Api PATCH "/skus/$($sku.id)/status" -Token $admin -Body @{ enabled = $true }
$null = Invoke-Api GET '/skus?page=0' -Token $admin -ExpectedStatus 400
$null = Invoke-Api GET '/skus?size=101' -Token $admin -ExpectedStatus 400
$null = Invoke-Api GET '/skus?enabled=invalid' -Token $admin -ExpectedStatus 400
$invalidName = Invoke-Api POST '/skus' -Token $admin -Body @{ code = "$prefix-INVALID"; name = ''; unit = '件'; enabled = $true } -ExpectedStatus 400
Assert-Check (-not [string]::IsNullOrWhiteSpace($invalidName.Data.fieldErrors.name)) '必填校验返回对应字段错误'
$null = Invoke-Api POST '/skus' -Token $admin -Body @{ code = "$prefix-STOCK"; name = '库存注入'; unit = '件'; enabled = $true; stockQuantity = 99 } -ExpectedStatus 400
$null = Invoke-Api PATCH "/skus/$($sku.id)/status" -Token $admin -Body @{} -ExpectedStatus 400
$null = Invoke-Api GET "/skus/by-code/$prefix-NONE" -Token $admin -ExpectedStatus 404

$warehouseStock = (Invoke-Api GET "/inventory?q=$prefix" -Token $tokens.warehouse).Data
Assert-Check ($warehouseStock.total -eq 2 -and @($warehouseStock.items | Where-Object stockQuantity -ne 0).Count -eq 0) '仓库能查到两件新商品，库存均为零'
$salesStock = (Invoke-Api GET "/inventory?q=$prefix" -Token $tokens.sales).Data
Assert-Check ($salesStock.total -eq 2) '销售可查询库存'
$purchaseSkus = (Invoke-Api GET "/skus?q=$prefix" -Token $tokens.purchase).Data
Assert-Check ($purchaseSkus.total -eq 2 -and @($purchaseSkus.items | Where-Object { $null -ne $_.stockQuantity }).Count -eq 0) '采购可读商品，但不泄露库存余额'
$purchaseSku = (Invoke-Api GET "/skus/$($sku.id)" -Token $tokens.purchase).Data
$purchaseSkuByCode = (Invoke-Api GET "/skus/by-code/$($sku.code)" -Token $tokens.purchase).Data
Assert-Check ($null -eq $purchaseSku.stockQuantity -and $null -eq $purchaseSkuByCode.stockQuantity) '采购按ID或编码读取也不泄露库存'
$null = Invoke-Api GET '/inventory' -Token $tokens.purchase -ExpectedStatus 403
$null = Invoke-Api GET '/skus' -Token $tokens.finance -ExpectedStatus 403

$partners = @{}
foreach ($type in @('SUPPLIER', 'CUSTOMER', 'BOTH')) {
    $partners[$type] = (Invoke-Api POST '/partners' -Token $admin -Body @{
        code = "$prefix-$type"; name = "验收往来单位 $type"; type = $type
        contactName = '验收联系人'; phone = '13800000000'; enabled = $true
    } -ExpectedStatus 201).Data
    Assert-Check ($partners[$type].type -eq $type -and $partners[$type].enabled) "创建 $type 往来单位"
}
$null = Invoke-Api POST '/partners' -Token $admin -Body @{
    code = "$prefix-SUPPLIER"; name = '重复单位'; type = 'SUPPLIER'; enabled = $true
} -ExpectedStatus 409
$purchasePartners = (Invoke-Api GET "/partners?q=$prefix" -Token $tokens.purchase).Data
Assert-Check ($purchasePartners.total -eq 2 -and @($purchasePartners.items | Where-Object type -eq 'CUSTOMER').Count -eq 0) '采购只能看到供应商和两者兼有单位'
$salesPartners = (Invoke-Api GET "/partners?q=$prefix" -Token $tokens.sales).Data
Assert-Check ($salesPartners.total -eq 2 -and @($salesPartners.items | Where-Object type -eq 'SUPPLIER').Count -eq 0) '销售只能看到客户和两者兼有单位'
$null = Invoke-Api GET "/partners/$($partners.CUSTOMER.id)" -Token $tokens.purchase -ExpectedStatus 404
$null = Invoke-Api GET "/partners/$($partners.SUPPLIER.id)" -Token $tokens.sales -ExpectedStatus 404
$null = Invoke-Api GET "/partners/by-code/$prefix-CUSTOMER" -Token $tokens.purchase -ExpectedStatus 404
$null = Invoke-Api GET "/partners/by-code/$prefix-SUPPLIER" -Token $tokens.sales -ExpectedStatus 404
$purchaseByType = (Invoke-Api GET "/partners?q=$prefix&type=CUSTOMER" -Token $tokens.purchase).Data
$salesByType = (Invoke-Api GET "/partners?q=$prefix&type=SUPPLIER" -Token $tokens.sales).Data
Assert-Check ($purchaseByType.total -eq 0 -and @($purchaseByType.items).Count -eq 0 -and $salesByType.total -eq 0 -and @($salesByType.items).Count -eq 0) '手动指定跨类型筛选不能突破角色数据范围'
$supplier = (Invoke-Api PUT "/partners/$($partners.SUPPLIER.id)" -Token $admin -Body @{
    code = "$prefix-SUPPLIER"; name = '验收供应商（已修改）'; type = 'SUPPLIER'
    contactName = '修改后的联系人'; phone = '13900000000'; enabled = $true
}).Data
Assert-Check ($supplier.contactName -eq '修改后的联系人' -and $supplier.phone -eq '13900000000') '往来单位编辑返回新资料'
$null = Invoke-Api PATCH "/partners/$($supplier.id)/status" -Token $admin -Body @{ enabled = $false }
$disabledPartners = (Invoke-Api GET "/partners?q=$prefix&enabled=false" -Token $admin).Data
Assert-Check ($disabledPartners.total -eq 1 -and $disabledPartners.items[0].id -eq $supplier.id) '往来单位停用筛选生效'
$null = Invoke-Api PATCH "/partners/$($supplier.id)/status" -Token $admin -Body @{ enabled = $true }
$null = Invoke-Api POST '/partners' -Token $admin -Body @{ code = "$prefix-INVALID"; name = '非法类型'; type = 'INVALID'; enabled = $true } -ExpectedStatus 400
$null = Invoke-Api POST '/partners' -Token $admin -Body @{ code = "$prefix-NUMERIC"; name = '数字类型'; type = 0; enabled = $true } -ExpectedStatus 400

foreach ($role in @('purchase', 'sales', 'warehouse', 'finance')) {
    $null = Invoke-Api POST '/skus' -Token $tokens[$role] -Body $skuBody -ExpectedStatus 403
    $null = Invoke-Api PATCH "/skus/$($sku.id)/status" -Token $tokens[$role] -Body @{ enabled = $false } -ExpectedStatus 403
    $null = Invoke-Api POST '/partners' -Token $tokens[$role] -Body @{ code = "$prefix-FORBIDDEN"; name = '越权测试'; type = 'BOTH'; enabled = $true } -ExpectedStatus 403
}
$null = Invoke-Api GET '/partners' -Token $tokens.warehouse -ExpectedStatus 403
$null = Invoke-Api GET '/partners' -Token $tokens.finance -ExpectedStatus 403
$null = Invoke-Api POST '/payables/1/payments' -Token $tokens.warehouse -Body @{ requestId = "$prefix-PAY"; amount = 1.00 } -ExpectedStatus 403
$null = Invoke-Api POST '/payables/1/payments' -Token $tokens.admin -Body @{ requestId = "$prefix-PAY"; amount = 1.00 } -ExpectedStatus 403
$null = Invoke-Api POST '/payables/1/payments' -Token $tokens.finance -Body @{ requestId = "$prefix-PAY"; amount = 1.00 } -ExpectedStatus 400
$null = Invoke-Api POST '/payables/9223372036854775807/payments' -Token $tokens.finance -Body @{ requestId = "$prefix-MISSING"; amount = '1.00' } -ExpectedStatus 404

Write-Host "通过 $script:passed 项断言。保留 2 条商品和 3 条往来单位，前缀：$prefix。"
[pscustomobject]@{ Result = 'PASS'; Assertions = $script:passed; DataPrefix = $prefix; BaseUrl = $BaseUrl }
