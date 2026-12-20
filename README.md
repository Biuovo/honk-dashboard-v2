# Honk Dashboard v2

给 OpenWrt + Honk 用的完整版现代管理面板。Vue 3 + TypeScript + Vite，构建后是纯静态文件，由 Honk 在原来的 `:9099/ui/` 提供，路由器上不需要 Node、Python 或额外端口。

配色系统参考 Honk 官方 doona 的主题族，在「设置 → 外观与连接」提供 7 套可持久化方案：Rosé Pine（默认）、Catppuccin、Nord、Arco Design、Semi Design、Ant Design、Kary；每套都有相应的浅色与深色色板，跟随系统/浅色/深色切换独立生效。主要功能：

- 总览：实时速率与内存；均衡的「流量去向」工作台（左侧累计构成与各路由出口近 5 秒新增，右侧活跃会话路径）；「常用服务分流与出口延迟」矩阵覆盖 ChatGPT、Claude、Gemini、Google、GitHub、YouTube、Netflix、TikTok、哔哩哔哩、Spotify、Telegram、Discord、X、微信、Steam，按分类筛选，显示路由策略、当前出口、该出口节点最近实测延迟与 LIVE 活跃标记
- 代理与节点：策略组改为路由甲板（当前出口聚光卡 + 带地区旗帜/协议图标/延迟的候选路径卡），自动策略组、固定/恢复、原生一键测速；节点卡片显示真实地区旗帜、协议图标、链路质量条、来源标签、所属策略组与真实延迟观测
- 连接：搜索、协议筛选、排序、详情展开、断开
- 规则：当前路由规则、DNS 规则、离线路由模拟
- DNS：诊断查询、缓存查看/删除/清空、客户端解析日志
- 日志：原生 SSE 结构化日志流、等级/模块筛选
- 设置：明暗主题、Native API 能力、可选 Clash 兼容探测、运行时记录器、订阅 Provider、Geo 数据、dae 配置编辑

「出口 IP 体检」从首页常驻内容移到常用服务面板的按需弹窗，是次要手动工具：调用 ip.net.coffee 的免费公开 API，显示当前浏览器出口 IP 的纯净度、类型、黑名单、扣分因素，以及 ChatGPT、Claude、Grok、TikTok、Meta 的 IP 风控信号。只在点击时请求，不需要 Key，不发送 Honk 凭据；它检测的是第三方看到的浏览器出口 IP，不是逐个 Honk 节点，也不是实际账号解锁测试。WebRTC / DNS 泄漏、浏览器指纹等完整检测链接属于 ip.net.coffee 的付费额度能力，面板提供原站入口但不嵌入。

「常用服务分流与出口延迟」的路由策略/当前出口来自 Honk 离线 `routing/trace`；延迟取当前所选出口节点最近一次真实探测 RTT，**不是软件服务器端到端延迟**。Honk Native API 不提供逐应用 RTT；面板不会把节点延迟伪装成应用延迟或解锁结果。

所有模块按 `GET /api/v1/capabilities` 决定是否显示，缺失能力不会伪造数据。

总览排版以可读性为先：主要标签与数值 12–19px，KPI 28–30px，辅助文字不小于约 11px；同时收紧卡片内边距、状态舱高度与说明文字，避免“大卡片装小字”。E2E 对关键字号与卡片高度设了回归断言。

总览的累计账本以 Honk 运行累计流量（upload + download）为准。按官方 doona 的同一口径，流量归属取路由实际命名的 `group` / `builtin` 行；Honk 同时会把同一份字节记到所选 `node`，所以 `node` 行是重复明细，必须排除在占比之外。若运行累计仍大于这些路由出口的账本，差额才列为「未归属」，其 5 秒新增标记为无法归因。右侧实时路径只来自当前活跃会话。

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
从 v2.0.3 起移除了“网络与系统”页和可选系统适配器，让面板专注 Honk 自身数据。升级安装时会备份并移除旧版安装的 `/www/cgi-bin/honk-sysinfo`。

MIT License。

节点地区旗帜来自 [flag-icons](https://github.com/lipis/flag-icons)（MIT），常见服务图标来自 [Simple Icons](https://github.com/simple-icons/simple-icons)（CC0），全部本地打包；ChatGPT 使用自绘「AI」字标。配色色值参考 [doona](https://github.com/Zakkaus/doona) 的官方色板，仅映射颜色 token，不包含其源代码。
