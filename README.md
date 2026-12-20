# Honk Dashboard v2

给 OpenWrt + Honk 用的完整版现代管理面板。Vue 3 + TypeScript + Vite，构建后是纯静态文件，由 Honk 在原来的 `:9099/ui/` 提供，路由器上不需要 Node、Python 或额外端口。

界面采用 Calm Indigo 设计，支持跟随系统、浅色、深色三档外观。主要功能：

- 总览：实时速率、真实流量/内存历史、出站分布、节点健康
- 代理：策略组、节点列表、延迟升序、一键测速、切换与固定
- 连接：搜索、协议筛选、排序、详情展开、断开
- 规则：当前路由规则、DNS 规则、离线路由模拟
- DNS：诊断查询、缓存查看/删除/清空、客户端解析日志
- 网络与系统：Honk Datapath 观测 + 可选的 OpenWrt 系统适配器
- 日志：原生 SSE 结构化日志流、等级/模块筛选
- 设置：明暗主题、Native API 能力、可选 Clash 兼容探测、运行时记录器、订阅 Provider、Geo 数据、dae 配置编辑

所有模块按 `GET /api/v1/capabilities` 决定是否显示，缺失能力不会伪造数据。

![总览](tests/screenshots/01-overview-light.png)

## 安装或更新

在运行 Honk 的 OpenWrt 路由器 SSH 终端（root）执行：

```sh
wget -O /tmp/honk-dashboard-v2.tar.gz https://github.com/Biuovo/honk-dashboard-v2/releases/latest/download/honk-dashboard-v2.tar.gz \
  && mkdir -p /tmp/honk-dashboard \
  && tar -xzf /tmp/honk-dashboard-v2.tar.gz -C /tmp/honk-dashboard \
  && sh /tmp/honk-dashboard/install-on-router.sh
```

完成后打开 `http://<路由器IP>:9099/ui/` 并强制刷新。安装器会备份原界面和 Honk 配置，验证失败会自动回滚。若 `wget` 报 HTTPS/证书错误，先执行 `opkg update && opkg install ca-bundle`。

想继续保留 lite 面板的话，不要用 v2 覆盖同一个 `ui:` 目录；可以另配静态 Web 服务与 `/api` 反向代理。

## 开发

```sh
pnpm install
pnpm dev      # http://127.0.0.1:5174，开发代理指向 127.0.0.1:19099
pnpm build    # 产物在 dist/
```

模拟后端：`python tests/mock_honk.py`。端到端测试：先启动模拟后端和 `pnpm preview`，再运行 `node tests/e2e.mjs http://127.0.0.1:5174/ tests/screenshots`。

## 数据边界

- **Honk Native API**：运行时、流量与内存历史、出站、节点/组/探测、连接、规则、DNS、Datapath、日志、配置。Native 是主接口。
- **Clash API**：仅作为可选兼容探测入口，凭据只存当前标签页 sessionStorage。
- **OpenWrt 系统数据**：每核 CPU、整机内存/温度/网卡由可选本地适配器提供 `GET /api/v1/system/overview`；未安装时页面会明确显示不可用，不把 Honk 进程 CPU 当作整机负载。当前 Release 的模拟后端覆盖了该协议，真实路由器的 shell 适配器尚未包含在本包中。

MIT License。
