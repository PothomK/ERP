# 运行与使用指南

## 启动服务

安装并启动 Docker Desktop，使用 Linux 容器模式。在项目根目录打开 PowerShell，执行：

```powershell
.\scripts\init-env.ps1
docker compose up -d --build --wait
docker compose ps
```

打开 [管理后台](http://localhost:18080)。前端、API 和数据库均由 Compose 启动；首次构建需要联网下载镜像和依赖。

初始化脚本生成 `.env`，已有文件会保留。演示账号为 `admin`、`purchase`、`sales`、`warehouse`、`finance`，密码取自该环境的 `ERP_DEMO_PASSWORD`。设置 `ERP_DEMO_ENABLED=true` 才会初始化缺失的演示账号；修改 `.env` 不会更改已有账号的密码，关闭初始化也不会删除已有账号。

| 服务 | 默认地址 |
| --- | --- |
| 管理后台 | [http://localhost:18080](http://localhost:18080) |
| API 健康检查 | [http://localhost:18081/api/health](http://localhost:18081/api/health) |
| MySQL | `127.0.0.1:13306` |

端口仅绑定本机。可通过 `.env` 的 `ERP_WEB_PORT`、`ERP_API_PORT`、`ERP_DB_PORT` 调整。
付款页面需要支持 Web Locks 和持久存储的浏览器，可使用 Chrome，通过 `localhost`、`127.0.0.1` 或 HTTPS 访问。

## 准备演示资料

本机安装 Node.js 后，在项目根目录执行：

```powershell
node scripts/seed-demo.mjs
```

脚本通过管理员账号创建 `DEMO-BOX` 商品、`DEMO-SUP` 供应商和 `DEMO-CUS` 客户。重复运行会复用同编码资料，不改变库存、订单或付款记录。若已有资料被停用或类型不匹配，脚本会提示核对资料。

需要重复体验完整业务时，使用新前缀创建零库存商品：

```powershell
$env:ERP_DEMO_PREFIX = 'DEMO-' + (Get-Date -Format 'yyyyMMddHHmmss')
node scripts/seed-demo.mjs
Remove-Item Env:\ERP_DEMO_PREFIX
```

在页面中搜索该前缀，选择本次生成的商品和往来单位。

## 账号与操作

| 账号 | 角色 | 操作 |
| --- | --- | --- |
| `admin` | 管理员 | 维护商品和往来单位，查询业务单据、库存及付款记录 |
| `purchase` | 采购 | 创建、编辑、审核和取消采购单 |
| `sales` | 销售 | 创建、编辑、审核和取消销售单，查询库存余额 |
| `warehouse` | 仓库 | 确认收货和出库，查询库存余额及流水 |
| `finance` | 财务 | 查询供应商应付并登记付款 |

管理员的业务查询权限不包含采购、销售、收发货或付款的写入权限。办理这些业务时，使用对应角色账号。

从零库存商品开始，依次完成以下操作：

1. 用 `purchase` 创建采购单，选择演示供应商和商品，数量为 10、单价为 20 元，保存并审核。采购金额为 200 元，库存仍为 0。
2. 用 `warehouse` 打开待收货列表，进入该采购单并确认收货。库存变为 10，生成入库流水和 200 元供应商应付。
3. 用 `sales` 创建销售单，选择演示客户和同一商品，数量为 3、单价为 30 元，保存并审核。销售金额为 90 元。
4. 用 `warehouse` 打开出库列表，进入该销售单并确认出库。库存变为 7，生成出库流水。
5. 用 `finance` 打开供应商应付，进入对应采购应付并登记 80 元付款。状态变为部分付款，剩余 120 元。
6. 核对实际付款后，再登记 120 元。应付结清，付款记录保留两笔。

应付列表默认显示未结清项。结清后，选择“已付”或“全部状态”查看记录。从应付详情可以打开原采购单，从库存流水可以追溯对应收发货单。

## 核对付款结果

付款功能记录已经发生的供应商付款。登记前核对实际金额和当前应付余额。

请求超时或连接中断时，页面会锁定本笔金额并显示“核对付款结果”。先核对服务端结果；需要再次提交时，使用“重试本笔登记”，系统会沿用同一请求编号，避免重复登记。关闭标签页后，使用同一浏览器和账号登录仍可恢复待确认记录。

若付款已成功但余额刷新失败，页面保留成功记录并暂停新付款；刷新恢复后再继续操作。清除浏览器网站数据或更换设备会丢失本地待确认信息，应先查看服务端付款记录，核对后再操作。

## 停止与更新

查看状态和启动日志：

```powershell
docker compose ps
docker compose logs --tail=100 api web
```

停止、再次启动或更新源码后重新构建：

```powershell
docker compose stop
docker compose up -d --wait
docker compose up -d --build --wait
```

更新前备份数据库，并保留 `.env` 和数据库数据卷。应用启动时自动校验并执行数据库迁移。
`docker compose down` 移除容器但保留数据库卷；`docker compose down -v` 会删除数据卷，不用于保留现有数据的更新。

## 运行测试

以下命令均在项目根目录执行。Node.js 脚本读取 `.env` 中的演示密码；对已启动服务运行的接口和浏览器测试会创建测试资料、订单及付款记录，运行后保留这些数据。

后端集成测试需要 Docker Desktop 和 PowerShell 7，使用独立 MySQL 测试容器：

```powershell
.\scripts\test-backend.ps1
```

服务启动、演示账号可登录且本机安装 Node.js 后，可运行接口集合：

```powershell
node scripts/verify-api-collection.mjs
```

也可将 [接口集合](erp.postman_collection.json) 导入 Apifox / Postman，设置 `baseUrl` 和 `demoPassword`，按集合顺序执行。

浏览器测试还需安装本机 Chrome 和前端依赖：

```powershell
npm ci --prefix frontend
node frontend/e2e/verify-payments-edge.mjs
node frontend/e2e/verify-auto-filters.mjs
```

如需在全新数据库中验证完整页面流程，先完成 Compose 构建并安装上述浏览器依赖，再执行：

```powershell
.\scripts\verify-clean-install.ps1
```

该脚本需要 PowerShell 7，每次使用独立 Compose 项目和数据卷，不清空现有 ERP 数据。默认端口为 `28080`、`28081`、`23306`，运行前确保端口空闲；可通过 `-WebPort`、`-ApiPort`、`-DatabasePort` 指定其他端口。结束后默认停止隔离容器并保留数据，添加 `-KeepRunning` 可保留服务运行。
