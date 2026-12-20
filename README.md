# Honk Dashboard v2

给 OpenWrt + Honk 用的完整版现代管理面板。Vue 3 + TypeScript + Vite，构建后是纯静态文件，由 Honk 在原来的 `:9099/ui/` 提供，路由器上不需要 Node、Python 或额外端口。

界面采用 Calm Indigo 设计，支持跟随系统、浅色、深色三档外观。主要功能：

- 总览：实时速率、真实流量/内存历史、累计出站分布（辅以近 5 秒增速）、实时流量路径图；节点健康压成状态舱里的一个小指标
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
- **OpenWrt 系统数据**：每核 CPU、整机内存/温度/网卡由可选的纯 shell CGI 适配器提供，安装位置 `/www/cgi-bin/honk-sysinfo`，由 OpenWrt uhttpd 执行。安装器在存在 `/www` 时自动创建 `/www/cgi-bin` 并安装；前端只向该地址发送 `Accept`，不携带 Honk 会话令牌。CORS 默认只允许同一 LAN IP 的 `:9099` 页面，可通过环境变量 `HONK_SYSINFO_ALLOW_ORIGIN` 覆盖。系统适配器未安装、uhttpd CGI 未启用或地址不通时，页面会用紧凑卡片说明原因与请求地址，不把 Honk 进程 CPU 当作整机负载。

系统适配器在设置页“外观与连接”底部可单独配置地址和探测。它读取 Linux `/proc` 与 `/sys`，使用设备实际核数；大小核按 CPU 最大频率区分，普通同构 CPU 只显示逻辑核心。可通过 `HONK_INSTALL_SYSTEM_ADAPTER=0` 跳过安装。

MIT License。
