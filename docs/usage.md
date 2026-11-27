# 运行与使用指南

## 启动服务

需要 Docker 和 Docker Compose。使用 Docker Desktop 时选择 Linux 容器模式，并先启动 Docker。在项目根目录执行：

Windows PowerShell：

```powershell
.\scripts\init-env.ps1
docker compose up -d --build --wait
```

Linux / macOS（需要 OpenSSL 生成数据库密码和 JWT 密钥）：

```sh
sh scripts/init-env.sh
docker compose up -d --build --wait
```

打开 [管理后台](http://localhost:18080)。首次构建需要联网下载镜像和依赖；启动和自动准备样例均不要求宿主机安装 Java、Maven 或 Node.js。

初始化脚本生成 `.env`，其中数据库密码和 JWT 密钥随机生成，演示登录密码固定。已有 `.env` 会保留，脚本不会覆盖旧配置。

| 服务 | 默认地址 |
| --- | --- |
| 管理后台 | [http://localhost:18080](http://localhost:18080) |
| API 健康检查 | [http://localhost:18081/api/health](http://localhost:18081/api/health) |
| MySQL | `127.0.0.1:13306` |

端口仅绑定本机。可通过 `.env` 的 `ERP_WEB_PORT`、`ERP_API_PORT`、`ERP_DB_PORT` 调整。
付款页面需要支持 Web Locks 和持久存储的浏览器，可使用 Chrome，通过 `localhost`、`127.0.0.1` 或 HTTPS 访问。

## 账号与演示配置

五个账号共用公开演示密码 `ErpDemo@2026!`：

| 账号 | 角色 | 操作 |
| --- | --- | --- |
| `admin` | 管理员 | 维护商品和往来单位，查询业务单据、库存及付款记录 |
| `purchase` | 采购 | 创建、编辑、审核和取消采购单 |
| `sales` | 销售 | 创建、编辑、审核和取消销售单，查询库存余额 |
| `warehouse` | 仓库 | 确认收货和出库，查询库存余额及流水 |
| `finance` | 财务 | 查询供应商应付并登记付款 |

管理员的业务查询权限不包含采购、销售、收发货或付款的写入权限。办理这些业务时，使用对应角色账号。

默认演示配置为：

```dotenv
ERP_DEMO_ENABLED=true
ERP_DEMO_DATA_ENABLED=true
ERP_DEMO_PASSWORD=ErpDemo@2026!
```

`ERP_DEMO_ENABLED` 控制演示账号初始化，`ERP_DEMO_DATA_ENABLED` 控制完整业务样例初始化。只需要账号及空业务库时，将后者设为 `false`。不需要任何演示初始化时，将两项都设为 `false`；关闭选项不会删除已创建的账号或数据。

修改 `.env` 的密码不会更改已有账号的密码。使用旧配置或旧数据库时，应按下面的已有数据处理或重置说明操作。

## 初始数据

第一次启动默认演示环境会建立 3 件商品、2 个供应商、2 个客户、5 张采购单和 3 张销售单。供应商编码为 `DEMO-SUP-1`、`DEMO-SUP-2`，客户编码为 `DEMO-CUS-1`、`DEMO-CUS-2`。

| 商品 | 库存 | 采购与应付 | 销售 |
| --- | --- | --- | --- |
| `DEMO-BOX` 标准周转箱 | 7 件 | 收货 10 件 × 20 元；200 元应付经 80 元、120 元两笔付款结清 | 出库 3 件 × 30 元 |
| `DEMO-TAPE` 封箱胶带 | 20 卷 | 收货 20 卷 × 5 元；100 元应付已付 40 元、剩余 60 元；另有 10 卷 × 5 元待收货采购单 | 4 卷 × 8 元待出库 |
| `DEMO-BAG` 包装袋 | 15 包 | 收货 15 包 × 3 元，45 元应付未付；另有 5 包 × 3 元采购草稿 | 2 包 × 5 元销售草稿 |

初始共有 3 张收货单、1 张出库单、4 条库存流水、3 笔应付和 3 条付款记录。样例内容和业务状态固定，单据编号及创建时间由各次初始化生成。

初始化会在一个事务中写入账号、样例和完成标记，成功后才报告服务就绪。失败时整笔回滚，排除错误后可重试启动。完成标记保存在数据库中，重启和重新构建会跳过初始化，保留用户的后续操作。

## 直接体验业务

首次登录即可查看已完成的周转箱采购、销售及付款闭环，也可以继续办理待处理业务：

1. 用 `purchase` 打开包装袋采购草稿，编辑后审核。
2. 用 `warehouse` 打开待收货列表，确认封箱胶带 10 卷的收货。胶带库存由 20 增至 30，新增一笔 50 元未付应付。
3. 用 `sales` 打开包装袋销售草稿，编辑后审核；也可创建新的销售单。
4. 用 `warehouse` 打开待出库列表，确认封箱胶带 4 卷的出库。若先完成上面的收货，胶带库存由 30 减至 26；直接出库则由 20 减至 16。
5. 用 `finance` 打开胶带原有的 100 元应付，登记剩余 60 元付款，查看结清状态及两笔付款记录。

应付列表默认显示未结清项。结清后，选择“已付”或“全部状态”查看记录。从应付详情可以打开原采购单，从库存流水可以追溯对应收发货单。

这些操作会修改演示数据，重启不会恢复原样。需要重新从统一初始状态体验时，使用下面的显式重置步骤。

## 核对付款结果

付款功能记录已经发生的供应商付款。登记前核对实际金额和当前应付余额。

请求超时或连接中断时，页面会锁定本笔金额并显示“核对付款结果”。先核对服务端结果；需要再次提交时，使用“重试本笔登记”，系统会沿用同一请求编号，避免重复登记。关闭标签页后，使用同一浏览器和账号登录仍可恢复待确认记录。

若付款已成功但余额刷新失败，页面保留成功记录并暂停新付款；刷新恢复后再继续操作。清除浏览器网站数据或更换设备会丢失本地待确认信息，应先查看服务端付款记录，核对后再操作。

## 停止、更新与重置

查看状态和启动日志：

```sh
docker compose ps
docker compose logs --tail=100 api web
```

停止、再次启动或更新源码后重新构建：

```sh
docker compose stop
docker compose up -d --wait
docker compose up -d --build --wait
```

保留 `.env` 和数据库数据卷即可保留现有记录。应用启动时自动校验并执行数据库迁移。
`docker compose down` 移除容器但保留数据库卷，不会恢复初始演示数据。

如果已有业务数据而没有样例初始化记录，开启 `ERP_DEMO_DATA_ENABLED=true` 会拒绝初始化，避免混入一套新样例。要继续使用已有数据，将它设为 `false` 后重新启动；要统一为全新演示状态，则使用下方重置步骤。

**重置会永久删除当前 Compose 项目的全部数据库数据，包括自行录入的商品、订单和付款。仅在确定需要清空本演示环境时执行。**

先确认 `.env` 中的三项演示配置与本文一致，再在该演示项目根目录执行：

```sh
docker compose down -v
docker compose up -d --build --wait
```

已有 `.env` 不会随数据卷删除而改变。初始化脚本也不会覆盖它，因此使用过旧密码或关闭过演示选项的环境，应先调整相应配置。重置后退出旧登录会话；若浏览器仍有原数据库的待确认付款信息，清除该站点的浏览器数据后重新登录。

## 可选：新增零库存练习资料

默认样例已经就绪，不需要运行此步骤。需要使用独立的新商品从零库存开始录单时，可以由 `admin` 在页面创建资料；也可在宿主机安装 Node.js 后运行脚本。

PowerShell：

```powershell
$env:ERP_DEMO_PREFIX = 'PRACTICE-' + (Get-Date -Format 'yyyyMMddHHmmss')
node scripts/seed-demo.mjs
Remove-Item Env:\ERP_DEMO_PREFIX
```

Linux / macOS：

```sh
ERP_DEMO_PREFIX="PRACTICE-$(date +%Y%m%d%H%M%S)" node scripts/seed-demo.mjs
```

脚本使用管理员账号创建带本次前缀的商品、供应商和客户。同编码资料会被复用，不改变既有库存、订单或付款记录。在页面中搜索该前缀即可选择本次生成的资料。

## 验证运行结果

日常使用不需要执行测试。以下 Node.js 命令都需要在宿主机安装 Node.js，并在项目根目录运行。

刚初始化的标准演示库可以进行只读检查：

```sh
node scripts/verify-demo.mjs
```

浏览器只读检查还需安装本机 Chrome 和前端依赖：

```sh
npm ci --prefix frontend
node frontend/e2e/verify-demo.mjs
```

这些检查核对统一账号及初始数据。手工办理样例单据后，数据已不再是初始状态，对初始库存或状态的断言可能失败。

后端集成测试需要 Docker Desktop 和 PowerShell 7，使用独立 MySQL 测试容器：

```powershell
.\scripts\test-backend.ps1
```

接口集合以及业务浏览器测试会创建测试资料、订单和付款记录，运行后保留这些数据：

```sh
node scripts/verify-api-collection.mjs
node frontend/e2e/verify-payments-edge.mjs
node frontend/e2e/verify-auto-filters.mjs
```

也可将 [接口集合](erp.postman_collection.json) 导入 Apifox / Postman，设置 `baseUrl` 和 `demoPassword`，按集合顺序执行。

如需从空业务库验证手工录单流程，先完成 Compose 构建并安装 Chrome 和前端依赖，再使用 PowerShell 7 执行：

```powershell
.\scripts\verify-clean-install.ps1
```

该脚本为自身隔离环境设置 `ERP_DEMO_DATA_ENABLED=false`，保留演示账号但不自动生成业务样例，然后从空业务库完成录单。它不用于检查默认样例，也不会清空当前 ERP 数据。每次使用独立 Compose 项目和数据卷，默认端口为 `28080`、`28081`、`23306`；可用 `-WebPort`、`-ApiPort`、`-DatabasePort` 调整。结束后默认停止隔离容器并保留数据，添加 `-KeepRunning` 可保留服务运行。
