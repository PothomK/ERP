# ERP

面向中小企业的进销存管理系统，基于 Spring Boot、MyBatis、React 和 Ant Design。
从采购入库、销售出库到供应商付款，通过业务单据追踪库存和应付变化。

## 功能

- 维护商品、供应商和客户资料，支持启停、搜索和分页。
- 创建并审核采购单，确认收货后同步增加库存、生成供应商应付。
- 创建并审核销售单，出库时校验库存，缺货则整单回滚。
- 查询库存余额和出入库流水，追溯原采购单、销售单及收发货记录。
- 登记供应商分次付款，查询剩余应付和付款记录，处理重复提交与并发超额。
- 使用管理员、采购、销售、仓库和财务五种角色，按角色控制页面与接口权限。
- 通过 Docker Compose 在本机运行，首次启动自动创建统一账号和完整演示数据。

适用于单公司、单仓库、人民币和整数库存，支持整单收发货。
付款功能用于登记实际发生的供应商付款，记录付款金额、操作人和时间。

## 快速启动

下载本项目，在 `ERP` 目录执行以下命令。需要 Docker 和 Docker Compose；使用 Docker Desktop 时选择 Linux 容器模式。

Windows PowerShell：

```powershell
.\scripts\init-env.ps1
docker compose up -d --build --wait
```

Linux / macOS（初始化脚本需要 OpenSSL）：

```sh
sh scripts/init-env.sh
docker compose up -d --build --wait
```

打开 [http://localhost:18080](http://localhost:18080)，使用下方账号登录。
Compose 启动 Nginx 前端、Spring Boot API 和 MySQL，自动执行数据库迁移并初始化演示数据；初始化完成后才报告服务就绪。
宿主机无需安装 Java、Maven 或 Node.js，也无需另外运行演示资料脚本。

**首次构建需要网络访问**，用于下载基础镜像和应用依赖。后续构建可以复用本地缓存。
初始化脚本生成 `.env`：演示登录密码固定，数据库密码和 JWT 密钥随机生成。已有 `.env` 会原样保留。

| 服务 | 本机地址 |
| --- | --- |
| 管理后台 | [http://localhost:18080](http://localhost:18080) |
| API 健康检查 | [http://localhost:18081/api/health](http://localhost:18081/api/health) |
| MySQL | `127.0.0.1:13306` |

端口仅绑定本机，可在 `.env` 中通过 `ERP_WEB_PORT`、`ERP_API_PORT`、`ERP_DB_PORT` 调整。

## 登录账号

默认演示环境使用以下固定账号密码：

| 角色 | 账号 | 密码 | 登录后页面 |
| --- | --- | --- | --- |
| 管理员 | `admin` | `ErpDemo@2026!` | 商品 |
| 采购 | `purchase` | `ErpDemo@2026!` | 采购单 |
| 销售 | `sales` | `ErpDemo@2026!` | 销售单 |
| 仓库 | `warehouse` | `ErpDemo@2026!` | 待收货 |
| 财务 | `finance` | `ErpDemo@2026!` | 未结清供应商应付 |

管理员维护基础资料并查询业务；采购、销售、收发货和付款操作使用对应的业务角色账号。
公开演示凭据仅用于本机体验。已有账号不会因为修改 `.env` 或重新构建而自动更换密码。

## 初始数据与体验

新演示库包含 3 件商品、2 个供应商、2 个客户、5 张采购单、3 张销售单、3 笔应付和 3 条付款记录。

| 商品 | 编码 | 初始库存 | 已完成的业务 |
| --- | --- | --- | --- |
| 标准周转箱 | `DEMO-BOX` | 7 件 | 采购入库 10 件、销售出库 3 件；200 元应付经 80 元和 120 元两笔付款结清 |
| 封箱胶带 | `DEMO-TAPE` | 20 卷 | 采购入库 20 卷；100 元应付已付 40 元，剩余 60 元 |
| 包装袋 | `DEMO-BAG` | 15 包 | 采购入库 15 包；45 元应付尚未付款 |

登录后可以直接操作：

1. 用 `purchase` 查看包装袋采购草稿，编辑后审核。
2. 用 `warehouse` 在待收货列表确认封箱胶带 10 卷的收货，查看库存和应付变化。
3. 用 `sales` 查看包装袋销售草稿，或录入新的销售单。
4. 用 `warehouse` 在待出库列表确认封箱胶带 4 卷的出库，查看出库单和库存流水。
5. 用 `finance` 打开封箱胶带应付，登记剩余 60 元；也可查看包装袋未付应付和周转箱已结清记录。

这些操作会改变演示数据。重启或重新构建保留操作结果，不会重复创建订单、收发货或付款。
不同安装的样例内容、金额、库存和状态一致，单据编号及创建时间由各次初始化生成。
付款页面需要支持 Web Locks 和持久存储的浏览器，可使用 Chrome，通过 `localhost`、`127.0.0.1` 或 HTTPS 访问。

## 配置与运行

- [使用指南](docs/usage.md)：演示数据、角色操作、付款恢复、重置和测试命令。
- [接口集合](docs/erp.postman_collection.json)：导入 Apifox / Postman，配置 `baseUrl` 和 `demoPassword` 后运行。

演示配置由 `.env` 提供，变量说明见 [.env.example](.env.example)：

```dotenv
ERP_DEMO_ENABLED=true
ERP_DEMO_DATA_ENABLED=true
ERP_DEMO_PASSWORD=ErpDemo@2026!
```

`ERP_DEMO_ENABLED` 控制演示账号初始化，`ERP_DEMO_DATA_ENABLED` 控制完整样例初始化。
样例仅在新建的空业务库中写入一次；失败时全部回滚，可在排除错误后重新启动。
已有业务数据且没有样例初始化记录的数据库不会自动混入样例，处理方式见 [使用指南](docs/usage.md)。

查看启动状态、日志，或在更新源码后重新构建：

```sh
docker compose ps
docker compose logs --tail=100 api web
docker compose up -d --build --wait
```

停止服务使用 `docker compose stop`，再次启动使用 `docker compose up -d --wait`。
`docker compose down` 移除容器但保留数据库卷。恢复初始演示状态需要明确删除演示数据库卷，步骤见 [使用指南](docs/usage.md)。

后端集成测试使用 Docker 中的独立 MySQL，需要 PowerShell 7：

```powershell
.\scripts\test-backend.ps1
```

测试的环境要求和命令见 [使用指南](docs/usage.md)。标准演示检查只读取数据；业务流程测试会写入测试资料及单据。从空业务库手工录单的验证脚本使用独立 Compose 项目和数据卷，并关闭自动样例初始化。
