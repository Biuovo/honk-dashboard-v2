#!/bin/sh
# Honk Dashboard optional OpenWrt system adapter (pure shell + busybox awk).
# Install as /www/cgi-bin/honk-sysinfo (executable). Returns a bounded JSON snapshot.
# It never reads Honk credentials or configuration. CORS defaults to the router's LAN IP on :9099.
set -eu
ORIGIN_ALLOW="${HONK_SYSINFO_ALLOW_ORIGIN:-}"
if [ -z "$ORIGIN_ALLOW" ] && command -v uci >/dev/null 2>&1; then
  LAN_IP=$(uci -q get network.lan.ipaddr 2>/dev/null || true)
  [ -n "$LAN_IP" ] && ORIGIN_ALLOW="http://$LAN_IP:9099"
fi
printf 'Content-Type: application/json; charset=utf-8\r\n'
printf 'Cache-Control: no-store\r\n'
printf 'X-Content-Type-Options: nosniff\r\n'
if [ -n "$ORIGIN_ALLOW" ] && [ "${HTTP_ORIGIN:-}" = "$ORIGIN_ALLOW" ]; then
  printf 'Access-Control-Allow-Origin: %s\r\n' "$ORIGIN_ALLOW"
  printf 'Vary: Origin\r\n'
fi
printf '\r\n'

TMPROOT="${TMPDIR:-/tmp}"
WORK=$(mktemp -d "$TMPROOT/honk-sysinfo.XXXXXX")
trap 'rm -rf "$WORK"' EXIT INT TERM
DATA="$WORK/records"
: > "$DATA"

MODEL="OpenWrt"
[ -r /tmp/sysinfo/model ] && MODEL=$(cat /tmp/sysinfo/model 2>/dev/null | tr '\r\n' '  ')
[ "$MODEL" = "OpenWrt" ] && [ -r /proc/device-tree/model ] && MODEL=$(tr -d '\000' < /proc/device-tree/model 2>/dev/null || printf 'OpenWrt')
HOST=$(cat /proc/sys/kernel/hostname 2>/dev/null || printf 'OpenWrt')
KERNEL=$(uname -r 2>/dev/null || printf 'unknown')
OBS=$(date -u +%Y-%m-%dT%H:%M:%SZ)
UPTIME=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || printf '0')
LOAD=$(awk '{print $1" "$2" "$3}' /proc/loadavg 2>/dev/null || printf '0 0 0')

# CPU and interface rates over one second. /proc/stat is read twice.
grep '^cpu[0-9]' /proc/stat > "$WORK/cpu1" 2>/dev/null || true
awk '/^ *[^ ]+:/{n=$1; sub(":", "", n); print n, $2, $10}' /proc/net/dev 2>/dev/null > "$WORK/net1" || true
sleep 1
grep '^cpu[0-9]' /proc/stat > "$WORK/cpu2" 2>/dev/null || true
awk '/^ *[^ ]+:/{n=$1; sub(":", "", n); print n, $2, $10}' /proc/net/dev 2>/dev/null > "$WORK/net2" || true

# max frequency per logical CPU (may be absent on some targets)
for cpudir in /sys/devices/system/cpu/cpu[0-9]*; do
  [ -d "$cpudir" ] || continue
  id=${cpudir##*/cpu}
  freq=$(cat "$cpudir/cpufreq/cpuinfo_max_freq" 2>/dev/null || printf '0')
  printf 'FREQ\t%s\t%s\n' "$id" "$freq" >> "$DATA"
done

awk 'NR==FNR { id=$1; sub(/^cpu/,"",id); total=0; for(i=2;i<=9;i++) total+=$i; prevT[id]=total; prevI[id]=$5+$6; seen[id]=1; next }
{ id=$1; sub(/^cpu/,"",id); total=0; for(i=2;i<=9;i++) total+=$i; if(seen[id]){dt=total-prevT[id]; di=$5+$6-prevI[id]; u=dt>0?(dt-di)*100/dt:0; if(u<0)u=0; if(u>100)u=100; printf "%s %.0f\n",id,u } }' "$WORK/cpu1" "$WORK/cpu2" > "$WORK/cpuusage" || true
awk '$1=="FREQ"{print $2, $3}' "$DATA" > "$WORK/freq"
FREQMODE=$(awk '{if($2+0>max)max=$2+0; if(min==0||$2+0<min)min=$2+0} END{print (max>min?"hybrid":"single")}' "$WORK/freq" 2>/dev/null || printf 'single')
awk -v mode="$FREQMODE" 'NR==FNR {f[$1]=$2+0; if($2+0>max)max=$2+0; next} {perf=(mode=="hybrid" && f[$1]>=max && f[$1]>0)?"true":"false"; printf "CORE\t%s\t%.0f\t%s\n",$1,$2,perf}' "$WORK/freq" "$WORK/cpuusage" >> "$DATA" 2>/dev/null || true

# Temperatures: thermal zones first, then hwmon inputs when readable.
for zone in /sys/class/thermal/thermal_zone[0-9]*; do
  [ -d "$zone" ] || continue
  raw=$(cat "$zone/temp" 2>/dev/null || true); [ -n "$raw" ] || continue
  label=$(cat "$zone/type" 2>/dev/null || true); [ -n "$label" ] || label=${zone##*/}
  c=$(awk -v t="$raw" 'BEGIN{if(t>1000||t<-1000)t=t/1000; printf "%.1f",t}')
  printf 'TEMP\t%s\t%s\n' "$label" "$c" >> "$DATA"
done
for hw in /sys/class/hwmon/hwmon[0-9]*; do
  [ -r "$hw/name" ] || continue
  hwlabel=$(cat "$hw/name" 2>/dev/null || printf 'hwmon')
  for input in "$hw"/temp[0-9]*_input; do
    [ -r "$input" ] || continue
    raw=$(cat "$input" 2>/dev/null || true); [ -n "$raw" ] || continue
    c=$(awk -v t="$raw" 'BEGIN{printf "%.1f",t/1000}')
    printf 'TEMP\t%s\t%s\n' "$hwlabel" "$c" >> "$DATA"
  done
done

# Memory: bytes, available falls back to free+buffers+cached on older kernels.
awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} /^MemFree:/{f=$2} /^Buffers:/{b=$2} /^Cached:/{c=$2} END{if(a=="")a=f+b+c; printf "MEM\t%.0f\t%.0f\n",t*1024,a*1024}' /proc/meminfo >> "$DATA"

# Interfaces with one-second RX/TX byte rates.
while read -r name rx tx; do
  [ "$name" = "lo" ] || [ -z "$name" ] && continue
  prev=$(awk -v n="$name" '$1==n{print $2" "$3}' "$WORK/net1" | head -n1)
  prx=${prev%% *}; ptx=${prev##* }
  [ -n "$prx" ] || prx=$rx
  [ -n "$ptx" ] || ptx=$tx
  rrate=$((rx - prx)); [ "$rrate" -ge 0 ] || rrate=0
  trat=$((tx - ptx)); [ "$trat" -ge 0 ] || trat=0
  state=$(cat "/sys/class/net/$name/operstate" 2>/dev/null || true)
  [ "$state" = "up" ] || state="down"
  addrs=""
  if command -v ip >/dev/null 2>&1; then
    addrs=$(ip -4 -o addr show dev "$name" 2>/dev/null | awk '{print $4}' | tr '\n' ',' | sed 's/,$//' || true)
  fi
  printf 'IFACE\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$state" "$addrs" "$rx" "$tx" "$rrate" "$trat" >> "$DATA"
done < "$WORK/net2"

awk -F '\t' -v host="$HOST" -v model="$MODEL" -v kernel="$KERNEL" -v obs="$OBS" -v uptime="$UPTIME" -v load="$LOAD" '
  function esc(s){gsub(/\\/,"\\\\",s); gsub(/"/,"\\\"",s); gsub(/\t/," ",s); gsub(/\r/,"",s); return s}
  BEGIN{print "{"}
  $1=="CORE"{cores[++nc]=$2; usage[nc]=$3; perf[nc]=$4}
  $1=="TEMP"{temps[++nt]=$2; tempv[nt]=$3}
  $1=="MEM"{memtotal=$2; memavail=$3}
  $1=="IFACE"{inames[++ni]=$2; istate[ni]=$3; iaddr[ni]=$4; irx[ni]=$5; itx[ni]=$6; irate[ni]=$7}
  END{
    printf "\"observed_at\":\"%s\",\"hostname\":\"%s\",\"model\":\"%s\",\"kernel\":\"%s\",\"uptime_seconds\":\"%s\",\"load\":[%s],",obs,esc(host),esc(model),esc(kernel),uptime,load
    printf "\"cpu\":{\"cores\":["
    for(i=1;i<=nc;i++) printf "%s{\"id\":%d,\"usage_percent\":%.0f,\"performance\":%s}",(i>1?",":""),cores[i]+0,usage[i]+0,perf[i]
    printf "]},\"memory\":{\"total_bytes\":\"%.0f\",\"available_bytes\":\"%.0f\"},\"temperature_c\":[",memtotal+0,memavail+0
    for(i=1;i<=nt;i++) printf "%s{\"label\":\"%s\",\"celsius\":%.1f}",(i>1?",":""),esc(temps[i]),tempv[i]+0
    printf "],\"interfaces\":["
    for(i=1;i<=ni;i++) {
      printf "%s{\"name\":\"%s\",\"state\":\"%s\",\"addresses\":[",(i>1?",":""),esc(inames[i]),istate[i]
      na=split(iaddr[i],A,","); for(j=1;j<=na;j++){gsub(/^ +| +$/,"",A[j]); printf "%s\"%s\"",(j>1?",":""),esc(A[j])}
      printf "],\"rx_bytes\":\"%.0f\",\"tx_bytes\":\"%.0f\",\"rx_bytes_per_second\":\"%.0f\",\"tx_bytes_per_second\":\"%.0f\"}",irx[i]+0,itx[i]+0,irate[i]+0,0
    }
    print "]}"
  }' "$DATA"
