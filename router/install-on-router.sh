#!/bin/sh
# Install Honk Dashboard v2 static UI on an OpenWrt router running Honk Native API.
# Re-runnable. Backs up the old UI and Honk config under /root, rolls back on failed verification.
set -eu
DEST="${HONK_DASHBOARD_DEST:-/usr/share/honk-dashboard}"
SOURCE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ALLOW_NONROOT="${HONK_PANEL_ALLOW_NONROOT:-0}"
SKIP_VERIFY="${HONK_PANEL_SKIP_VERIFY:-0}"
say() { printf '%s\n' "$*"; }
fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
if [ "$ALLOW_NONROOT" != "1" ] && [ "$(id -u)" != "0" ]; then fail "请以 root 身份在 OpenWrt Shell 中运行这个脚本。"; fi
[ -r "$SOURCE_DIR/index.html" ] && [ -r "$SOURCE_DIR/sha256.js" ] && [ -d "$SOURCE_DIR/assets" ] || fail "安装包不完整，请重新解压。"

find_config() {
  if [ -n "${HONK_CONFIG:-}" ]; then [ -f "$HONK_CONFIG" ] || fail "HONK_CONFIG 指定的文件不存在：$HONK_CONFIG"; printf '%s\n' "$HONK_CONFIG"; return 0; fi
  for candidate in /etc/honk/config.dae /etc/honk/honk.dae /etc/honk/main.dae /etc/honk/config.d/honk.dae /etc/honk.dae; do
    if [ -f "$candidate" ] && grep -q 'native_api' "$candidate" 2>/dev/null; then printf '%s\n' "$candidate"; return 0; fi
  done
  if [ -d /etc/honk ]; then found=$(grep -rl --include='*.dae' 'native_api' /etc/honk 2>/dev/null | head -n 1 || true); if [ -n "$found" ]; then printf '%s\n' "$found"; return 0; fi; fi
  return 1
}
CONFIG=$(find_config || true)
if [ -z "$CONFIG" ]; then say "面板文件已放入 $DEST，但没有自动找到含 native_api 的 Honk 配置文件。"; say "请手动把 native_api.ui 改成：ui: '$DEST'，然后重启 Honk。"; exit 2; fi
CONFIG=$(readlink -f "$CONFIG" 2>/dev/null || printf '%s' "$CONFIG")
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP_ROOT="${HONK_PANEL_BACKUP_ROOT:-/root}"
BACKUP="$BACKUP_ROOT/honk-dashboard-backup-$STAMP"
mkdir -p "$BACKUP" "$DEST"
TMP="${CONFIG}.honkdash.$$"
cleanup() { [ -n "${TMP:-}" ] && rm -f "$TMP" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

if [ -d "$DEST" ]; then cp -a "$DEST" "$BACKUP/honk-dashboard"; fi
rm -rf "$DEST/assets"
cp "$SOURCE_DIR/index.html" "$DEST/index.html"
cp "$SOURCE_DIR/sha256.js" "$DEST/sha256.js"
cp -R "$SOURCE_DIR/assets" "$DEST/assets"
find "$DEST" -type f -exec chmod 0644 {} +
say "已安装 Honk Dashboard v2 到 $DEST"

# Optional read-only OpenWrt system observations for the "网络与系统" page.
if [ "${HONK_INSTALL_SYSTEM_ADAPTER:-1}" = "1" ] && [ -r "$SOURCE_DIR/honk-sysinfo.cgi" ] && [ -d /www ]; then
  mkdir -p /www/cgi-bin
  if [ -f /www/cgi-bin/honk-sysinfo ]; then cp -p /www/cgi-bin/honk-sysinfo "$BACKUP/honk-sysinfo.before"; fi
  cp "$SOURCE_DIR/honk-sysinfo.cgi" /www/cgi-bin/honk-sysinfo
  chmod 0755 /www/cgi-bin/honk-sysinfo
  : > "$BACKUP/system-adapter-installed"
  say "已安装可选的 OpenWrt 系统适配器：/www/cgi-bin/honk-sysinfo（uhttpd CGI）"
else
  say "未安装 OpenWrt 系统适配器（没有 /www 或已禁用）；网络页会如实显示整机数据不可用。"
fi

cp -p "$CONFIG" "$BACKUP/$(basename "$CONFIG").before-honk-dashboard"
if awk -v dest="$DEST" '
  BEGIN { q = sprintf("%c", 39); changed = 0 }
  { if ($0 ~ /^[[:space:]]*ui[[:space:]]*:/) { match($0, /^[[:space:]]*/); indent = substr($0, RSTART, RLENGTH); print indent "ui: " q dest q; changed++; next } print }
  END { if (changed == 0) exit 3; if (changed > 1) exit 4 }
' "$CONFIG" > "$TMP"; then :; else
  status=$?
  if [ "$status" = 3 ]; then fail "在 $CONFIG 中没有找到独立的 ui: 行；文件已安装，请手动把 native_api.ui 改为 '$DEST' 并重启 Honk。";
  elif [ "$status" = 4 ]; then fail "在 $CONFIG 中找到多个 ui: 行，为避免误改已停止，请手动配置。";
  else fail "修改配置失败（awk 退出码 $status）；原配置未改动。"; fi
fi
OLD_MODE=$(stat -c '%a' "$CONFIG" 2>/dev/null || printf '600'); chmod "$OLD_MODE" "$TMP" 2>/dev/null || true
CHANGED=0
if cmp -s "$CONFIG" "$TMP"; then rm -f "$TMP"; say "$CONFIG 已经指向面板目录，无需改配置。"; else mv "$TMP" "$CONFIG"; CHANGED=1; say "已把 $CONFIG 中的 native_api.ui 改为：$DEST"; fi
if [ "$CHANGED" = "0" ]; then say "新静态文件已就位，无需重启；刷新浏览器缓存即可。"; exit 0; fi

SVC="${HONK_INIT:-}"
if [ -z "$SVC" ]; then for candidate in /etc/init.d/honk /etc/init.d/honk-core; do if [ -x "$candidate" ]; then SVC="$candidate"; break; fi; done; fi
if [ -z "$SVC" ] || [ ! -x "$SVC" ]; then say "配置已改好，但没有找到 Honk init 脚本，请手动重启 Honk。备份：$BACKUP"; exit 0; fi
rollback() {
  say "检测到 Honk 没有成功提供新面板，正在回滚配置与旧界面…"
  cp -p "$BACKUP/$(basename "$CONFIG").before-honk-dashboard" "$CONFIG" 2>/dev/null || true
  rm -rf "$DEST" 2>/dev/null || true
  if [ -d "$BACKUP/honk-dashboard" ]; then cp -a "$BACKUP/honk-dashboard" "$DEST" 2>/dev/null || true; fi
  if [ -f "$BACKUP/system-adapter-installed" ]; then
    if [ -f "$BACKUP/honk-sysinfo.before" ]; then cp -p "$BACKUP/honk-sysinfo.before" /www/cgi-bin/honk-sysinfo 2>/dev/null || true; else rm -f /www/cgi-bin/honk-sysinfo 2>/dev/null || true; fi
  fi
  "$SVC" restart >/dev/null 2>&1 || true
  say "已回滚。备份保留在 $BACKUP，请检查 Honk 日志后重试。"; exit 1
}
say "正在重启 Honk 使新面板生效…"
if ! "$SVC" restart; then say "重启命令返回失败。"; rollback; fi
VERIFY_URL="${HONK_VERIFY_URL:-http://127.0.0.1:9099/ui/}"
fetch_ui() {
  if command -v curl >/dev/null 2>&1; then curl -fsS --max-time 3 "$VERIFY_URL" 2>/dev/null
  elif command -v wget >/dev/null 2>&1; then wget -q -T 3 -O - "$VERIFY_URL" 2>/dev/null
  elif command -v uclient-fetch >/dev/null 2>&1; then uclient-fetch -q -T 3 -O - "$VERIFY_URL" 2>/dev/null
  else return 127; fi
}
if [ "$SKIP_VERIFY" = "1" ]; then say "已跳过 HTTP 验证（测试模式）。"; else
  OK=0; TRIES=0
  while [ "$TRIES" -lt 20 ]; do
    TRIES=$((TRIES + 1))
    if fetch_ui > "$TMP" 2>/dev/null; then if grep -q 'Honk Dashboard' "$TMP" 2>/dev/null; then OK=1; break; fi; fi
    TOOL_STATUS=0; fetch_ui >/dev/null 2>&1 || TOOL_STATUS=$?
    if [ "$TOOL_STATUS" = 127 ]; then say "路由器上没有 curl/wget，无法自动验证；请手动打开面板确认。"; OK=1; break; fi
    sleep 1
  done
  rm -f "$TMP" 2>/dev/null || true
  if [ "$OK" != "1" ]; then say "尝试访问 $VERIFY_URL 没有得到新面板页面。"; rollback; fi
  say "HTTP 验证通过：Honk 正在提供 Honk Dashboard v2。"
fi
LAN_IP="${HONK_PANEL_LAN_IP:-}"
if [ -z "$LAN_IP" ] && command -v uci >/dev/null 2>&1; then LAN_IP=$(uci -q get network.lan.ipaddr 2>/dev/null || true); fi
say ""
if [ -n "$LAN_IP" ]; then say "安装完成。请在浏览器打开： http://$LAN_IP:9099/ui/"; else say "安装完成。请在浏览器打开： http://<路由器IP>:9099/ui/"; fi
say "用原来的 Honk 管理员用户名和密码登录。旧文件与配置备份： $BACKUP"
say "面板完全由路由器上的 Honk 提供。"
