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
- 通过 Docker Compose 在本机运行，自动构建前后端并执行数据库迁移。

适用于单公司、单仓库、人民币和整数库存，支持整单收发货。
付款功能用于登记实际发生的供应商付款，记录付款金额、操作人和时间。

## 快速启动

安装并启动 Docker Desktop，使用 Linux 容器模式。在 `ERP` 目录打开 PowerShell，执行：

```powershell
.\scripts\init-env.ps1
docker compose up -d --build --wait
docker compose ps
```

打开 [http://localhost:18080](http://localhost:18080)。
Compose 启动 Nginx 前端、Spring Boot API 和 MySQL，使用数据卷保存数据库，并由 Flyway 自动校验和应用迁移。
宿主机无需为容器构建安装 Java、Maven 或 Node.js。

**首次构建需要网络访问**，用于下载基础镜像和应用依赖。后续构建可以复用本地缓存。
初始化脚本会生成 `.env`，已有文件会原样保留。

| 服务 | 本机地址 |
| --- | --- |
| 管理后台 | [http://localhost:18080](http://localhost:18080) |
| API 健康检查 | [http://localhost:18081/api/health](http://localhost:18081/api/health) |
| MySQL | `127.0.0.1:13306` |

端口仅绑定本机，可在 `.env` 中通过 `ERP_WEB_PORT`、`ERP_API_PORT`、`ERP_DB_PORT` 调整。

## 登录账号

以下是当前本机部署的账号密码，可在管理后台直接登录：

| 角色 | 账号 | 密码 | 登录后页面 |
| --- | --- | --- | --- |
| 管理员 | `admin` | `kZAyqb2YqiDTkZY1fs-8KFlJ` | 商品 |
| 采购 | `purchase` | `kZAyqb2YqiDTkZY1fs-8KFlJ` | 采购单 |
| 销售 | `sales` | `kZAyqb2YqiDTkZY1fs-8KFlJ` | 销售单 |
| 仓库 | `warehouse` | `kZAyqb2YqiDTkZY1fs-8KFlJ` | 待收货 |
| 财务 | `finance` | `kZAyqb2YqiDTkZY1fs-8KFlJ` | 未结清供应商应付 |

管理员维护基础资料并查询业务；采购、销售、收发货和付款操作使用对应的业务角色账号。

上表是当前部署的登录凭据。**全新部署会生成新的随机密码**，以该环境 `.env` 的 `ERP_DEMO_PASSWORD` 为准。
演示账号仅在 `ERP_DEMO_ENABLED=true` 时初始化；已有账号不会因修改 `.env` 或重新构建而自动更换密码。
这些凭据已在本文件中明文公开，仅用于本机演示，不应沿用到存放真实业务数据或对外开放的环境。

## 体验一笔完整业务

本机安装 Node.js 后，在 `ERP` 目录创建演示商品、供应商和客户：

```powershell
node scripts/seed-demo.mjs
```

脚本复用同编码资料，不生成订单或改变库存。首次体验使用零库存商品，依次切换账号：

1. 用 `purchase` 创建采购单：10 件商品、单价 20 元，保存并审核。
2. 用 `warehouse` 确认收货：库存变为 10，生成 200 元供应商应付。
3. 用 `sales` 创建销售单：同一商品 3 件、单价 30 元，保存并审核。
4. 用 `warehouse` 确认出库：库存变为 7，可从流水追溯出入库单据。
5. 用 `finance` 登记 80 元付款：应付变为部分付款，剩余 120 元。
6. 核对后再登记 120 元：应付结清，并保留两笔付款记录。

结清后，在应付列表选择“已付”或“全部状态”查看记录。
重复体验时使用新的 `ERP_DEMO_PREFIX` 隔离商品和往来单位，操作细节见 [使用指南](docs/usage.md)。
付款页面需要支持 Web Locks 和持久存储的浏览器，可使用 Chrome，通过 `localhost`、`127.0.0.1` 或 HTTPS 访问。

## 开发与配置

- [使用指南](docs/usage.md)：角色操作、演示资料、付款恢复、运行和测试命令。
- [接口集合](docs/erp.postman_collection.json)：导入 Apifox / Postman，配置 `baseUrl` 和 `demoPassword` 后运行。

后端位于 `backend/`，使用 Java 17、Spring Boot 3.5 和 MyBatis；前端位于 `frontend/`，使用 React 18、TypeScript 和 Ant Design 5。
`compose.yaml` 管理服务，`scripts/` 保存初始化及验证脚本，数据库迁移位于 `backend/src/main/resources/db/migration/`。
数据库连接、JWT 密钥和演示初始化选项由 `.env` 提供，变量说明见 [.env.example](.env.example)。

保持 Docker 后端运行，在本机开发前端：

```powershell
npm ci --prefix frontend
npm run dev --prefix frontend
```

开发服务默认代理 API 到 `localhost:18081`。构建前端使用 `npm run build --prefix frontend`。

查看启动状态、日志，或在更新源码后重新构建：

```powershell
docker compose ps
docker compose logs --tail=100 api web
docker compose up -d --build --wait
```

停止服务使用 `docker compose stop`，再次启动使用 `docker compose up -d --wait`。
`docker compose down` 移除容器但保留数据库卷。更新已有安装时保留 `.env` 和数据库卷；不要使用 `down -v`，它会删除数据库卷。

后端集成测试使用 Docker 中的独立 MySQL，需要 PowerShell 7：

```powershell
.\scripts\test-backend.ps1
```

接口与浏览器测试的环境要求和命令见 [使用指南](docs/usage.md)。
接口和浏览器测试会写入测试资料及业务单据；空库测试脚本使用独立 Compose 项目和数据卷。
