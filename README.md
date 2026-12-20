# Honk Dashboard v2

给 OpenWrt + Honk 用的现代管理面板。Vue 3 + TypeScript + Vite，构建后是纯静态文件，由 Honk 在原来的 `:9099/ui/` 提供，路由器上不需要 Node、Python 或额外端口。

默认主题是原创的「极简云控」：云灰画布、半透明白色侧栏、白色平面卡片与 1px 细边框，云控蓝作主色；去掉环境光球、彩色光晕与旧靛紫硬编码，图表改用蓝 / 天青 / 翠绿 / 琥珀 / 青绿 / 石板色。另有 7 套参考 Honk 官方 doona 的可持久化色系：Rosé Pine、Catppuccin、Nord、Arco Design、Semi Design、Ant Design、Kary，各有独立浅色与深色 tokens，并保留原有暖纸 / 深色外观。极简云控专属规则集中在最后加载、以 `html[data-palette="cloud"]` 限定作用域的 `src/styles/cloud.css`，不覆盖其它主题。主要功能：

- 总览：运行状态、实时下载/上传、Honk 内存、活跃连接数，以及一个「流量去向 + 活跃连接曲线」大区块——上半部分是累计圆环与可鼠标滚轮横向滑动的路由出口卡，下半部分由真实活跃连接绘制 **来源 → 最终出口** 两列彩色流带与流动虚线。Honk 中策略组与最终出口常常同名，因此不再重复画两列；只有策略与出口不同时（如 Proxy → HK 01）才在出口卡上标注「策略 · Proxy」。曲线读取已渲染节点的实际边缘坐标，按主导策略聚类排列来源，多来源时自动进入紧凑模式且不截断路径；出站状态、活跃来源、访问目标、节点健康四块独立模块已移除
- 代理与节点：单列可读规则列表，每个策略组默认只占一行：圆形组图标、组名、策略类型、带旗帜的当前出口、实测延迟与质量条同一行呈现；默认全部收起，点击行尾箭头才在下方展开更大的成员卡（自适应铺满整行），再次点击收起。旗帜放在 Honk 静态服务允许的 `icons/flags` 目录，全部本地打包
- 连接：搜索、协议筛选、排序、详情展开、断开
- 规则：当前路由规则、DNS 规则、离线路由模拟
- DNS：诊断查询、缓存查看/删除/清空、客户端解析日志
- 日志：原生 SSE 结构化日志流、等级/模块筛选
- 设置：明暗主题、Native API 能力、可选 Clash 兼容探测、运行时记录器、订阅 Provider、Geo 数据、dae 配置编辑



所有模块按 `GET /api/v1/capabilities` 决定是否显示，缺失能力不会伪造数据。

总览排版以可读性为先：主要标签与数值 12–19px，KPI 28–30px，辅助文字不小于约 11px；同时收紧卡片内边距、状态舱高度与说明文字，避免“大卡片装小字”。E2E 对关键字号与卡片高度设了回归断言。

总览累计账本以 Honk 运行累计流量为准。按官方 doona 的同一口径，取路由命名的 `group` / `builtin` 行，排除重复的 `node` 行；所有路由出口逐条列出，不折叠成“其他”。真实未归属差额才单列。

![总览](tests/screenshots/01-overview-light.png)

![流量去向与活跃连接曲线](tests/screenshots/02-overview-bottom-light.png)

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

节点地区旗帜来自 [flag-icons](https://github.com/lipis/flag-icons)（MIT），全部本地打包。配色色值参考 [doona](https://github.com/Zakkaus/doona) 的官方色板，仅映射颜色 token，不包含其源代码。
