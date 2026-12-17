# 企业产品图册

`cosmetics-product-platform` 是给同一家企业用的产品图册。H5 和微信小程序无需登录即可浏览已发布的产品、海报和联系资料。后台仍需企业账号登录，可管理用户、编辑草稿、检查发布及恢复版本。公开图片按当前发布引用校验，原图不重新编码，重复读取可通过重验证避免传输同一文件。

新部署没有演示产品、示例二维码或默认密码。项目名、线上 API 容器名和数据库名都是 `cosmetics-product-platform`。

| 入口 | 用途 |
| --- | --- |
| `/`、`/hot-new`、`/catalog`、`/contact` | 公开 H5 的首页、热门新品、产品目录和联系我们 |
| `/products?id=…` | 公开产品详情 |
| `/admin/` | 企业账号登录；编辑、检查、发布、历史和账号治理 |
| `/preview?id=…&revision=…` | 只有当前有编辑权的人能看已保存的指定修订 |
| `/health/ready` | 检查 API 能否访问当前迁移版本的数据库 |

后端是 Python 3.12、FastAPI、SQLAlchemy 2、Alembic 和 MySQL 8。前端是 Vue：H5 用 uni-app，管理端用 Vite。线上在仓库根目录用 Compose 启动。API 不对外发布端口；5000 提供 H5，5001 提供管理后台，两边都走同源 HTTPS。

本地怎么跑、线上怎么拉代码和手动启动，见 [开发部署手册](docs/开发部署手册.md)。
