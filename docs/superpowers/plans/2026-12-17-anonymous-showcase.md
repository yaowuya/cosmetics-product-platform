# 图册免登录与原图保真提速 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Check the written contract and implement each isolated scope test-first; review the integrated changes before release. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 H5 和原生小程序的已发布目录、轮播和产品详情匿名可看，保留后台权限并降低 5 Mbps 下重复下图的流量。

**Architecture:** 公开接口移除访客会话依赖，仍使用发布可见性服务。客户端沿用现有 API 数据和加载顺序，删去访客登录链路。原图按当前发布状态重验证，不调整文件压缩和尺寸。

**Tech Stack:** Python 3.12、FastAPI、SQLAlchemy、MySQL 8、Vue/uni-app、微信原生小程序、Node 24。

## Global Constraints

- 只开放已发布内容；保持后台权限、用户管理和预览隔离。
- 原图字节和 Range 行为不变，不引入数据库迁移、外部缓存或新版对旧接口的依赖。
- 不触碰真实业务数据库，不把 .env、私有小程序配置、构建产物或无关工作区改动提交。
- 只更新用户确认的现有图册环境。

---

### Task 1: 公开 API 和图片重验证

**Files:** `app/application.py`, `app/controllers/public/catalog.py`, `app/controllers/public/media.py`, `tests/test_public_media.py`, `tests/test_visitor_published.py` 及相关公开副本测试。

**Interface:** `GET /api/public/...` 的 JSON schema 不变，不要求访客凭据；媒体匹配验证器时返回 304，未匹配时返回当前文件。

- [ ] 调整回归测试，断言匿名发布内容 200、原图响应内容等于 `original_bytes`、当前 ETag 重验 304、Range 206、撤回与缺失 404，并检查后台仍要求权限。
- [ ] 运行 `python -m pytest tests/test_public_media.py -k 'not last_reference'` 看匿名与重验规范在旧代码上的预期失败。
- [ ] 移除两个公开内容路由的 `Depends(require_visitor)`。在响应文件前保留发布可见性判断；只对有效原图、变体和重验响应允许 `private, no-cache`。保留旧登录及后台路由。
- [ ] 在隔离 MySQL 8 库运行后端回归；核对管理员、访客账号管理、私有素材和撤回行为。

### Task 2: H5 新访客路径

**Files:** `frontend/h5/src/main.ts`, `frontend/h5/src/public-api.ts`, `frontend/h5/src/pages/`, `frontend/h5/src/visitor-access.ts` 的调用方、`frontend/tests/h5-visitor.test.mjs` 和公开前端回归。

**Interface:** 保留已发布 GET 的 URL、数据、加载和重试契约。旧登录书签不渲染访客表单。保留管理员预览和私有图片加载。

- [ ] 先测试未登录直达轮播、详情和目录，断言页面没有登录拦截、公开 GET 不请求 `/access/me` 或重定向到登录。
- [ ] 对旧代码运行对应 Node 回归，确认缺少匿名访问行为导致失败。
- [ ] 清理 public 页面的 Gate、会话检查、访客退出、401 跳转、访问状态复查与失效监听；不改当前轮播单张和详情懒加载逻辑。
- [ ] 运行 `npm --prefix frontend run typecheck`、`npm --prefix frontend run build`、`npm --prefix frontend test`，浏览器验收公开首屏和后台登录。

### Task 3: 小程序新访客路径

**Files:** `frontend/miniapp/app.json`, `frontend/miniapp/lib/public-api.js`, `frontend/miniapp/pages/`, `frontend/miniapp/components/access-image/`, 对应 `frontend/miniapp/tests/`。

**Interface:** 公开请求保持合法 HTTPS 源和已发布 URL 校验；不带旧令牌；直接进入首页或详情时按原生命周期启动。

- [ ] 先测试无账号、无本地令牌直入公开页，使用经过源校验的匿名 GET 与原图下载；示例断言出站请求没有 Authorization 并且没有跳转登录。
- [ ] 运行 `npm --prefix frontend/miniapp test` 确认旧客户端在公开访问断言中失败。
- [ ] 去掉登录页注册、页面访问守卫和 WXML 门控，连接原生公开请求和图片下载，保留现有取消、错误、清理、原图和预取策略。
- [ ] 重跑完整小程序测试；不把本地单测当作微信正式版已更新。

### Task 4: 集成与发布

- [ ] 核对匿名/后台边界和原图字节，更新项目公开访问和微信交付说明，检查 diff 未夹带私有配置或用户工作区改动。
- [ ] 合并验证通过后只提交本次文件。按 `docs/开发部署手册.md` 与 `deploy/runbook.md` 确认现有图册部署仓库、原版本及兼容回退点，后端先兼容生效再上 H5。
- [ ] 检查目标站就绪、匿名页面和图片响应、已知后台无凭据被拒绝，以及已上线版本与提交一致。正式小程序如无法代上传、提审、发布，报告当前交付状态和缺少的授权，不声称发布成功。
