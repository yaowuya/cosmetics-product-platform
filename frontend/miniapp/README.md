# 微信原生企业展示小程序

四个原生 Tab（首页、产品目录、品牌案例、联系我们）及两个独立详情页均要求访客登录。使用获发的手机号和六位数字密码登录；案例及产品分享链接登录后返回原详情。没有 `web-view`、草稿入口或本地商品数据；与 H5 读取同一套后台已发布内容。无需 npm 安装或打包，微信开发者工具直接编译原生源码。

## 开发者工具导入

1. 如果本目录还没有 `project.config.json`，先把[工程模板](project.config.example.json)复制为 `project.config.json`；已有本机配置就直接保留。打开微信开发者工具，选择 **导入项目 → 小程序**，项目目录选本目录（`frontend/miniapp`，不是仓库根目录）。模板里的 `touristappid` 是占位值，请在工具内选择自己有权限的小程序 AppID，不填 AppSecret。Git 忽略本机的 `project.config.json` 和 `project.private.config.json`，团队共用设置修改模板。
2. 开发版（`develop`）默认直连 `https://www.zhongwuya.site`，无需启动本机 API 或转发工具。在微信开发者工具的「设置 → 项目设置 → 本地设置」中取消勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。见 [环境配置](lib/config.js#L2-L6)。
3. 编译后登录并检查原有六个内容页。空配置会显示未配置，尚未发布的数据会显示空态，服务失败可重试。

需要测试数据时，先将 `lib/config.js` 中的 `develop` 改为获准使用的独立 QA HTTPS 域名。该域名须登记为小程序的 `request` 和 `downloadFile` 合法域名。再通过同一 QA 环境的管理后台发布合成海报、分类、商品、案例和联系方式，重新编译并用该环境的访客账号登录。

本机服务与自动化联调可使用 `https://127.0.0.1:5145` 转发。启动本机 API 后，在仓库根目录运行 `node frontend/tools/miniapp-local.cjs`。转发需有覆盖 `127.0.0.1` 且受系统信任的 HTTPS 证书，可用 `SHOWCASE_TLS_CERT_FILE`、`SHOWCASE_TLS_KEY_FILE` 指定证书和私钥。启用合法域名校验的模拟器和真机使用已登记的 HTTPS 域名。见 [开发部署手册](../../docs/开发部署手册.md#L17-L35)和 [本机转发脚本](../tools/miniapp-local.cjs)。

## 接现有腾讯云服务器

1. DNS 给 API 主机名添加 A 记录，指向服务器公网 IP（或现有网关）。如使用中国大陆服务，按要求完成网站 ICP 备案，并另行核对小程序主体、服务类目和微信备案。
2. 让现有网关在该域名的 **HTTPS 443** 提供受信任的完整证书链，把 `/api/public/`（包含 `/api/public/media/`）原样转发到现有公开服务。不要把后台路由、FastAPI 端口或数据库一并暴露；现有 H5/PC 的入口不必更换。参见 [原部署边界](../../deploy/runbook.md#L5-L10)。
3. 在微信公众平台的小程序「开发管理 → 开发设置 → 服务器域名」确认 `https://www.zhongwuya.site` 同时登记为 **request 合法域名** 和 **downloadFile 合法域名**。原生 JSON 和媒体下载使用访客 Bearer 会话；`wx.previewImage` 使用当前会话下载的临时文件，不加载远程地址。不要登记服务器 IP 或用 WebView 业务域名替代。见 [微信网络文档](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)。
4. 体验版（`trial`）和正式版（`release`）均显式配置为 `https://www.zhongwuya.site`。更换来源时，在对应环境填写获准的公网 HTTPS 地址，格式为 `https://主机名`，使用默认 443 端口。体验版和正式版保持校验开启。正式发布前请从手机网络和 Wi-Fi 分别访问，排查证书链、DNS、域名白名单及网关路径。

## 验证与发布前检查

域名就绪后，先在电脑上对自己的测试域名执行以下只读检查。把 `miniapi.example.com` 换成已授权域名；不要加 `-k` 或 `-L`，以便看见证书问题和 30x 跳转。

```bash
curl -i https://miniapi.example.com/api/public/pages/home
curl -i https://miniapi.example.com/api/public/catalog
```

预期匿名请求直接返回 `401`，而非 HTML、媒体或重定向。随后在已批准的 QA 环境登录并验证内容和媒体端点。命令通过不代表微信域名白名单或真机媒体通过。

本地在仓库根目录运行 `npm --prefix frontend/miniapp test`（Node 24）。参数 `--test-isolation=none` 避免受限 Windows 环境无法启动测试子进程。此命令检查原生入口文件、网络契约及以受控 `wx` 回调运行的页面脚本；本机有 OpenSSL 时，另用临时证书验证纯回环 HTTPS 转发。它不是微信编译、模拟器或真机验收。

| 场景 | 模拟器 / iOS / Android 验收 |
| --- | --- |
| 首页 | 至少两张发布长海报；纵向读完整图、横向翻页，阅读、按住或隐藏 Tab 时不自动跳页；空/断图有正确反馈。 |
| 产品目录 | 至少两个板块、三层分类和超过 20 件商品；计数、搜索、分页和失败重试；详情返回恢复列表与滚动，主动刷新时更新。 |
| 品牌案例 | 标签、搜索、精选与双列布局；超过 20 条可追加；进详情再返回不重置。 |
| 详情与联系 | 校验详情长图和公开媒体；复制配方编号/微信号/邮箱、电话、二维码预览与拒绝/缺字段反馈；用 QA 后台撤下产品/案例后重开旧详情应不可用，私有图不可读。 |

细化场景见 [执行记录](../../fp-docs/changes/wechat-native-miniapp/.fp-execute/progress.md)。正式 AppID、域名、真机体验和微信提审均与本地代码交付分开；由小程序管理员授权后上传、提审、发布。本次未操作腾讯云或微信公众平台。
