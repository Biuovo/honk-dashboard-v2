"""Small stateful fake of the honk native API used only by the panel tests."""
from __future__ import annotations

import hashlib
import json
import math
import mimetypes
import os
import re
import threading
from copy import deepcopy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, unquote, urlsplit

TOKEN = "test-session-token-do-not-use"
USERNAME = "admin"
PASSWORD = "correct horse battery"
MAIN_INITIAL = """# test honk configuration
global {
    log_level: info
}

group {
    Proxy {
        policy: selector
        default: 'HK 01'
    }
    Auto {
        policy: min_moving_avg
        default: 'SG 01'
    }
}
"""


def error(code: str, message: str, details=None):
    return {"error": {"code": code, "message": message, "details": details}}


class MockHonkState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.content = MAIN_INITIAL
        self.revision = "7"
        self.generation = "generation-42"
        self.signed_in = True
        self.requests: list[tuple[str, str]] = []
        self.operation_calls = 0
        self.runtime_calls = 0
        self.probe_calls = 0
        self.probe_operation = None
        self.outbound_calls = 0
        self.memory_calls = 0
        self.geo_update_calls = 0
        self.geo_hashes = {"geosite": hashlib.sha256(b"geosite-v0").hexdigest(), "geoip": hashlib.sha256(b"geoip-v0").hexdigest()}
        self.geo_sizes = {"geosite": 2480120, "geoip": 6920450}
        self.geo_modified_at = "2026-12-14T03:00:00Z"
        self.geo_last_updated_at = "2026-12-14T03:00:00Z"
        self.geo_last_checked_at = "2026-12-20T03:00:00Z"
        self.geo_next_check_at = "2026-12-21T03:00:00Z"
        self.geo_last_error = None
        self.geo_settings = {
            "source": "config",
            "geosite": {"urls": ["https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/geosite.dat"]},
            "geoip": {"urls": ["https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/geoip.dat"]},
            "auto_update": {"enabled": True, "interval_hours": 24, "cron": "0 3 * * *"},
            "download": {"route": "routing", "group_id": None},
            "verify_checksum": True,
        }
        self.runtime_recorders = {
            "source": "config", "record_logs": "auto", "record_dns_log": "auto", "record_flows": "auto",
            "log": {"level": "info", "buffered_records": 512}, "dns_log": {"max_records": 512}, "flows": {"max_flows": 1024, "retention_seconds": 300},
            "recording": {"logs": {"allowed": True, "mode": "auto", "active": True}, "dns_log": {"allowed": True, "mode": "auto", "active": True}, "flows": {"allowed": True, "mode": "auto", "active": True}},
        }
        self.dns_cache_entries = [
            {"entry_id": "cache-geo-google", "domain": "www.google.com.", "type": "A", "class": "IN", "status": "NOERROR", "expires_at": "2026-12-20T02:10:00Z", "stale_until": "2026-12-20T02:20:00Z"},
            {"entry_id": "cache-geo-github", "domain": "github.com.", "type": "A", "class": "IN", "status": "NOERROR", "expires_at": "2026-12-20T02:09:30Z", "stale_until": "2026-12-20T02:19:30Z"},
            {"entry_id": "cache-geo-ipv6", "domain": "www.google.com.", "type": "AAAA", "class": "IN", "status": "NOERROR", "expires_at": "2026-12-20T02:07:00Z", "stale_until": None},
            {"entry_id": "cache-geo-nx", "domain": "notfound.example.", "type": "A", "class": "IN", "status": "NXDOMAIN", "expires_at": "2026-12-20T02:03:00Z", "stale_until": None},
        ]
        self.dns_log_records = [
            {"id": "dnslog-1", "observed_at": "2026-12-20T02:04:16Z", "src": "192.168.100.139:49152", "question": {"name": "www.google.com.", "type": "A", "class": "IN"}, "status": "NOERROR", "cached": True, "upstream": None, "route": {"source": "default", "rule": None}, "elapsed_ms": 1, "answers": [{"type": "A", "ttl": 42, "data": "142.250.72.196"}]},
            {"id": "dnslog-2", "observed_at": "2026-12-20T02:04:12Z", "src": "192.168.100.139:51844", "question": {"name": "github.com.", "type": "A", "class": "IN"}, "status": "NOERROR", "cached": False, "upstream": "AliDNS", "route": {"source": "dns.routing", "rule": "qname(suffix: github.com) -> AliDNS"}, "elapsed_ms": 18, "answers": [{"type": "A", "ttl": 58, "data": "140.82.112.4"}]},
            {"id": "dnslog-3", "observed_at": "2026-12-20T02:04:03Z", "src": "192.168.100.1:52660", "question": {"name": "cdn.jsdelivr.net.", "type": "CNAME", "class": "IN"}, "status": "NOERROR", "cached": False, "upstream": "googledns", "route": {"source": "default", "rule": None}, "elapsed_ms": 34, "answers": [{"type": "CNAME", "ttl": 300, "data": "jsdelivr.map.fastly.net."}]},
            {"id": "dnslog-4", "observed_at": "2026-12-20T02:03:57Z", "src": "192.168.100.139:53611", "question": {"name": "time.cloudflare.com.", "type": "HTTPS", "class": "IN"}, "status": "NOERROR", "cached": False, "upstream": "AliDNS", "route": {"source": "default", "rule": None}, "elapsed_ms": 22, "answers": [{"type": "HTTPS", "ttl": 300, "data": "1 . alpn=h3"}]},
            {"id": "dnslog-5", "observed_at": "2026-12-20T02:03:41Z", "src": "192.168.100.139:43201", "question": {"name": "notfound.example.", "type": "A", "class": "IN"}, "status": "NXDOMAIN", "cached": False, "upstream": "googledns", "route": {"source": "default", "rule": None}, "elapsed_ms": 27, "answers": []},
        ]
        self.providers = [
            {"id": "provider-airport", "name": "airport", "kind": "subscription", "url_redacted": "https://sub.example.net/api/v1/client/subscribe?token=[redacted]", "updated_at": "2026-12-20T01:42:00Z", "expires_at": "2027-01-18T00:00:00Z", "node_count": 3, "status": "ok", "traffic": {"upload_bytes": "210000000", "download_bytes": "3200000000", "total_bytes": "3410000000"}, "last_error": None, "download": {"route": "routing", "group_id": None}},
            {"id": "provider-inline", "name": "inline", "kind": "inline", "url_redacted": None, "updated_at": None, "expires_at": None, "node_count": 0, "status": "ok", "traffic": None, "last_error": None, "download": None},
        ]
        self.outbound_totals = {"HK 01": [210000000, 3200000000], "SG 01": [85000000, 820000000], "direct": [42000000, 255000000], "JP 02": [12000000, 90000000]}
        self.latencies = {"node-hk": 38.4, "node-sg": 128.7, "node-jp": 236.2}
        self.health_observed_at = "2026-12-20T02:00:00Z"
        self.fail_next_reload = False
        self.nodes = {
            "node-hk": {"id": "node-hk", "name": "HK 01", "protocol": "vless", "server": "hk.example", "port": 443, "tls": True, "hops": None, "stream_transport": "tcp", "subscription_tag": "airport", "group_ids": ["group-proxy", "group-auto"], "health": []},
            "node-sg": {"id": "node-sg", "name": "SG 01", "protocol": "trojan", "server": "sg.example", "port": 443, "tls": True, "hops": None, "stream_transport": "tcp", "subscription_tag": "airport", "group_ids": ["group-proxy", "group-auto"], "health": []},
            "node-jp": {"id": "node-jp", "name": "JP 02", "protocol": "hysteria2", "server": "jp.example", "port": 8443, "tls": True, "hops": None, "stream_transport": "udp", "subscription_tag": "airport", "group_ids": ["group-proxy", "group-auto"], "health": []},
        }
        self.groups = {
            # Intentionally not latency-sorted: the panel must order members fastest-first itself.
            "group-proxy": {"id": "group-proxy", "name": "Proxy", "icon": "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='14' fill='%23286983'/%3E%3Cpath d='M24 10l4.2 9.8L38 24l-9.8 4.2L24 38l-4.2-9.8L10 24l9.8-4.2z' fill='%23fffaf3'/%3E%3Ccircle cx='24' cy='24' r='3.4' fill='%23286983'/%3E%3C/svg%3E", "config_revision": "1", "policy": {"kind": "selector", "native": "selector"}, "members": [{"id": n, "name": self.nodes[n]["name"], "kind": "node"} for n in ("node-jp", "node-hk", "node-sg")], "runtime": {"selection": {"tcp": {"member_id": "node-hk", "source": "runtime"}, "udp": {"member_id": "node-hk", "source": "runtime"}}, "health": []}, "capabilities": {"can_select": True, "can_override": False, "supports_nested_groups": True, "mutable_config": [], "probe_transports": []}},
            "group-auto": {"id": "group-auto", "name": "Auto", "icon": None, "config_revision": "1", "policy": {"kind": "urltest", "native": "urltest"}, "members": [{"id": n, "name": self.nodes[n]["name"], "kind": "node"} for n in ("node-jp", "node-hk", "node-sg")], "runtime": {"selection": {"tcp": {"member_id": "node-sg", "source": "policy"}, "udp": {"member_id": "node-sg", "source": "policy"}}, "health": []}, "capabilities": {"can_select": False, "can_override": True, "supports_nested_groups": True, "mutable_config": [], "probe_transports": []}},
        }
        self.refresh_health()
        self.connections = {
            "tcp": [
                {"id": "tcp-1", "flow_id": None, "owner_uid": None, "pname": None, "state": "active", "src": "192.168.100.139:51000", "src_mac": "aa:bb:cc:dd:ee:ff", "dst": "142.250.1.10:443", "domain": "www.google.com", "outbound": "Proxy", "chain": ["group-proxy", "node-hk"], "chain_source": "evaluation", "rule_id": "r1", "rule_expression": "dport(443) && !qname(suffix: cn) -> Proxy", "rule_source": "userspace", "ingress": "lan", "domain_source": "tls_sni", "started_at": "2026-12-20T01:50:00Z", "observed_by": "userspace", "upload_bytes": "1200", "download_bytes": "482344", "upload_bytes_per_second": "120", "download_bytes_per_second": "15200"},
                {"id": "tcp-2", "flow_id": None, "owner_uid": None, "pname": "ssh", "state": "active", "src": "192.168.100.1:52000", "src_mac": None, "dst": "203.0.113.8:22", "domain": None, "outbound": "direct", "chain": [], "chain_source": "unknown", "rule_id": None, "rule_expression": "dip(203.0.113.0/24) -> direct", "rule_source": "kernel", "ingress": "wan", "domain_source": None, "started_at": "2026-12-20T01:51:00Z", "observed_by": "ebpf", "upload_bytes": None, "download_bytes": None, "upload_bytes_per_second": None, "download_bytes_per_second": None},
            ],
            "udp": [
                {"id": "udp-kernel", "flow_id": None, "owner_uid": None, "pname": None, "state": "unknown", "src": "192.168.100.139:5353", "src_mac": None, "dst": "8.8.8.8:53", "domain": "dns.google", "outbound": "direct", "chain": [], "chain_source": "unknown", "rule_id": None, "rule_expression": None, "rule_source": "unknown", "ingress": None, "domain_source": None, "started_at": "2026-12-20T01:52:00Z", "observed_by": "ebpf", "upload_bytes": "100", "download_bytes": "200", "upload_bytes_per_second": None, "download_bytes_per_second": None},
            ],
        }
        if os.environ.get("HONK_MOCK_MANY_CONNECTIONS") == "1":
            # Stress fixture shaped like a busy router: 59 sessions, many LAN devices, eight routed lanes.
            sources = ["192.168.100.139", "2409:8a10:ac14:1be0:a854:74fc:279d:6e71", "2409:8a10:ac14:1be0:6d9b:b17d:b152:28ff", "192.168.100.182", "192.168.100.116", "192.168.100.100", "192.168.100.184", "192.168.100.188", "192.168.100.242", "10.139.63.176", "192.168.100.144"]
            lanes = [("Emby", "Emby", 36), ("direct", "direct", 7), ("Proxy", "node-hk", 4), ("AI", "AI", 4), ("Github", "Github", 3), ("Google", "Google", 2), ("Final", "Final", 2), ("Youtube", "Youtube", 1)]
            sessions = []
            for route, exit_id, count in lanes:
                for _ in range(count):
                    index = len(sessions)
                    src = sources[index % len(sources)] + ":" + str(40000 + index)
                    known = route == "Emby"
                    sessions.append({"id": f"tcp-many-{index}", "flow_id": None, "owner_uid": None, "pname": None, "state": "active", "src": src, "src_mac": None, "dst": f"198.51.100.{index % 230 + 1}:443", "domain": "emby.lan" if known else None, "outbound": route, "chain": [route, exit_id] if route != "direct" else [], "chain_source": "evaluation", "rule_id": f"r{index % 7}", "rule_expression": None, "rule_source": "kernel", "ingress": "lan", "domain_source": "tls_sni" if known else None, "started_at": "2026-12-20T01:50:00Z", "observed_by": "ebpf", "upload_bytes": str(120000 + index * 8500) if known else None, "download_bytes": str(24000000 + index * 14500000) if known else None, "upload_bytes_per_second": None, "download_bytes_per_second": None})
            self.connections["tcp"] = sessions
            self.connections["udp"] = []

    def observation(self, node_id):
        latency = self.latencies.get(node_id)
        healthy = isinstance(latency, (int, float))
        return {"transport": "tcp", "purpose": "data", "ip_version": "ipv4", "warmth": "cold", "measurement": "http_round_trip", "sample_source": "probe", "state": "healthy" if healthy else "unavailable", "latency_ms": round(latency, 1) if healthy else None, "moving_avg_ms": round(latency * 1.06, 1) if healthy else None, "avg10_ms": round(latency * 1.09, 1) if healthy else None, "observed_at": self.health_observed_at, "error": None if healthy else "probe_timeout"}

    def refresh_health(self):
        for node_id, node in self.nodes.items():
            node["health"] = [self.observation(node_id)]
        for group in self.groups.values():
            rows = []
            for member in group["members"]:
                if member["kind"] != "node":
                    continue
                obs = self.observation(member["id"])
                row = dict(obs)
                row.update({"member_id": member["id"], "resolved_leaf_node_id": member["id"], "sorting_latency_ms": obs["latency_ms"], "ranking": None})
                rows.append(row)
            group["runtime"]["health"] = rows

    def _digest(self) -> str:
        return hashlib.sha256(self.content.encode("utf-8")).hexdigest()

    def runtime(self):
        sample = self.runtime_calls
        self.runtime_calls += 1
        # A small deterministic wave makes the panel's real-rate sparklines visible in the mock.
        down_rate = max(0, round(260000 + 105000 * math.sin(sample * 0.82) + 42000 * math.sin(sample * 0.31 + 1.2)))
        up_rate = max(0, round(4200 + 1500 * math.sin(sample * 0.74 + 0.8) + 620 * math.sin(sample * 0.29)))
        cpu = round(3.1 + 1.35 * math.sin(sample * 0.55) + 0.45 * math.sin(sample * 0.21), 2)
        # Runtime totals and the terminal rows of the outbound ledger share one accounting lifetime.
        total_up = sum(pair[0] for pair in self.outbound_totals.values())
        # Optional fixture: simulate Honk runtime traffic that its per-outbound ledger cannot attribute to a leaf.
        total_down = sum(pair[1] for pair in self.outbound_totals.values()) + int(os.environ.get("HONK_MOCK_EXTRA_UNATTRIBUTED", "0"))
        return {"observed_at": "2026-12-20T02:00:00Z", "instance_id": "test-instance", "mode": "rule", "lifecycle": {"state": "running", "started_at": "2026-12-20T01:00:00Z", "uptime_seconds": "3600"}, "generation": {"active_id": self.generation, "config_revision": self.revision, "state": "active", "activated_at": "2026-12-20T01:30:00Z"}, "datapath": {"kind": "ebpf", "state": "active", "visibility": "partial", "ebpf": {"backend": "real", "programs": "loaded", "hooks": "attached", "routing": {"state": "published", "generation_id": self.generation}, "health": "healthy", "last_error": None, "checked_at": "2026-12-20T02:00:00Z"}}, "traffic": {"scope": "visible", "observed_by": "mixed", "counter_since": "2026-12-20T01:00:00Z", "sampled_at": "2026-12-20T02:00:00Z", "connections": {"tcp": len(self.connections["tcp"]), "udp": len(self.connections["udp"]), "total": len(self.connections["tcp"]) + len(self.connections["udp"])}, "bytes": {"upload": str(total_up), "download": str(total_down)}, "rates": {"window_seconds": 1, "upload_bytes_per_second": str(up_rate), "download_bytes_per_second": str(down_rate)}}, "process": {"pid": 1234, "cpu_percent": cpu}, "last_reload": None, "degradations": []}

    def config_snapshot(self):
        return {"generation_id": self.generation, "revision": self.revision, "sources": [{"id": "source-main", "path": "config.dae", "kind": "main", "parent_source_id": None, "content_sha256": self._digest(), "bytes": len(self.content.encode("utf-8")), "writable": True, "loaded_at": "2026-12-20T01:30:00Z", "content": self.content, "line_count": len(self.content.splitlines())}], "diagnostics": [], "secrets_redacted": False}

    def traffic_history(self, window_seconds=300, max_points=96):
        step = 5
        count = max(2, min(max_points, 61, window_seconds // step + 1))
        base = datetime(2026, 12, 20, 2, 0, 0, tzinfo=timezone.utc)
        samples = []
        for i in range(count):
            down = max(14000, round(185000 + 112000 * math.sin(i * 0.29 + 0.3) + 51000 * math.sin(i * 0.63 + 1.25) + 23000 * math.sin(i * 0.17 + (i - count) * 0.05)))
            up = max(1200, round(9800 + 5300 * math.sin(i * 0.34 + 1.1) + 2500 * math.sin(i * 0.77 + 0.4) + 1500 * math.sin(i * 0.19 + 1.7)))
            samples.append({"sampled_at": (base - timedelta(seconds=(count - 1 - i) * step)).strftime("%Y-%m-%dT%H:%M:%SZ"), "upload_bytes_per_second": str(up), "download_bytes_per_second": str(down), "connections": 2 + (i % 4)})
        return {"observed_at": "2026-12-20T02:00:00Z", "window_seconds": window_seconds, "sampled_every_seconds": step, "samples": samples}

    def outbound_usage(self):
        # Group rows are intentionally included: the panel must show final nodes and built-ins, not double-count groups.
        self.outbound_calls += 1
        n = self.outbound_calls
        deltas = {
            "HK 01": max(260000, round(2600000 + 1500000 * math.sin(n * 0.86 + 0.3) + 650000 * math.sin(n * 0.37))),
            "SG 01": max(180000, round(1250000 + 1050000 * math.sin(n * 0.71 + 1.5) + 420000 * math.sin(n * 0.29 + 0.6))),
            "direct": max(90000, round(520000 + 330000 * math.sin(n * 0.93 + 2.2) + 150000 * math.sin(n * 0.43))),
            "JP 02": max(60000, round(310000 + 240000 * math.sin(n * 0.78 + 0.7) + 90000 * math.sin(n * 0.33 + 1.1))),
        }
        for name, delta in deltas.items():
            self.outbound_totals[name][0] += round(delta * 0.08)
            self.outbound_totals[name][1] += delta - round(delta * 0.08)
        def pair(name):
            return str(self.outbound_totals[name][0]), str(self.outbound_totals[name][1])
        hk_u, hk_d = pair("HK 01"); sg_u, sg_d = pair("SG 01"); dr_u, dr_d = pair("direct"); jp_u, jp_d = pair("JP 02")
        # Honk credits the routed group/builtin names for shares; node rows repeat the same traffic and are excluded by clients.
        proxy_u = str(int(hk_u) + int(sg_u)); proxy_d = str(int(hk_d) + int(sg_d))
        rows = [
            {"name": "Proxy", "kind": "group", "active_connections": 2, "total_connections": "98", "upload_bytes": proxy_u, "download_bytes": proxy_d, "errors": "0"},
            {"name": "Auto", "kind": "group", "active_connections": 2, "total_connections": "70", "upload_bytes": jp_u, "download_bytes": jp_d, "errors": "1"},
            {"name": "HK 01", "kind": "node", "active_connections": 2, "total_connections": "61", "upload_bytes": hk_u, "download_bytes": hk_d, "errors": "0"},
            {"name": "SG 01", "kind": "node", "active_connections": 0, "total_connections": "24", "upload_bytes": sg_u, "download_bytes": sg_d, "errors": "0"},
            {"name": "direct", "kind": "builtin", "active_connections": 1, "total_connections": "93", "upload_bytes": dr_u, "download_bytes": dr_d, "errors": "0"},
            {"name": "JP 02", "kind": "node", "active_connections": 0, "total_connections": "13", "upload_bytes": jp_u, "download_bytes": jp_d, "errors": "1"},
            {"name": "block", "kind": "builtin", "active_connections": 0, "total_connections": "5", "upload_bytes": "0", "download_bytes": "0", "errors": "0"},
        ]
        return {"observed_at": "2026-12-20T02:00:00Z", "counter_since": "2026-12-20T01:00:00Z", "outbounds": rows}

    def memory_snapshot(self):
        self.memory_calls += 1
        n = self.memory_calls
        rss = round(88_400_000 + 3_100_000 * math.sin(n * 0.52) + 1_350_000 * math.sin(n * 0.21 + 0.8))
        current = rss + 9_200_000
        return {"observed_at": "2026-12-20T02:00:00Z", "process": {"rss_bytes": str(rss)}, "cgroup": {"scope": "cgroupv2", "current_bytes": str(current), "limit_bytes": "268435456", "events": {"high": "0", "oom": "0", "oom_kill": "0"}}, "kernel": None}

    def memory_history(self, window_seconds=300, max_points=96):
        step = 5
        count = max(2, min(max_points, 61, window_seconds // step + 1))
        base = datetime(2026, 12, 20, 2, 0, 0, tzinfo=timezone.utc)
        samples = []
        for i in range(count):
            rss = round(86_800_000 + 2_900_000 * math.sin(i * 0.19 + 0.5) + 1_100_000 * math.sin(i * 0.47 + 1.4) + i * 18000)
            samples.append({"sampled_at": (base - timedelta(seconds=(count - 1 - i) * step)).strftime("%Y-%m-%dT%H:%M:%SZ"), "rss_bytes": str(rss), "cgroup_current_bytes": str(rss + 9_200_000), "kernel_ebpf_bytes": None})
        return {"observed_at": "2026-12-20T02:00:00Z", "window_seconds": window_seconds, "sampled_every_seconds": step, "samples": samples}

    def geodata_snapshot(self):
        assets = []
        for kind, filename in (("geosite", "geosite.dat"), ("geoip", "geoip.dat")):
            urls = self.geo_settings[kind]["urls"]
            assets.append({"kind": kind, "sha256": self.geo_hashes[kind], "size_bytes": str(self.geo_sizes[kind]), "modified_at": self.geo_modified_at, "source_redacted": urls[0] if urls else None, "fetched_url_redacted": urls[0] if urls else None, "verified": bool(self.geo_settings["verify_checksum"]), "download_route": deepcopy(self.geo_settings["download"])})
        return {"observed_at": "2026-12-20T02:00:00Z", "assets": assets, "last_checked_at": self.geo_last_checked_at, "last_updated_at": self.geo_last_updated_at, "next_check_at": self.geo_next_check_at, "last_error": self.geo_last_error, "required_codes": {"geosite": ["cn", "geolocation-cn", "private"], "geoip": ["cn", "private"]}}

    def apply_geodata_update(self):
        self.geo_update_calls += 1
        n = self.geo_update_calls
        self.geo_hashes = {"geosite": hashlib.sha256(f"geosite-v{n}".encode()).hexdigest(), "geoip": hashlib.sha256(f"geoip-v{n}".encode()).hexdigest()}
        self.geo_sizes = {"geosite": 2480120 + n * 12345, "geoip": 6920450 + n * 23456}
        self.geo_modified_at = "2026-12-20T11:40:00Z"
        self.geo_last_updated_at = "2026-12-20T11:40:00Z"
        self.geo_last_checked_at = "2026-12-20T11:40:00Z"
        self.geo_last_error = None

    def patch_geodata_settings(self, body):
        geo = body.get("geodata") if isinstance(body, dict) else None
        if not isinstance(geo, dict):
            raise ValueError("geodata must be an object")
        next_settings = deepcopy(self.geo_settings)
        for kind in ("geosite", "geoip"):
            if kind in geo:
                urls = geo[kind].get("urls") if isinstance(geo[kind], dict) else None
                if not isinstance(urls, list) or not (1 <= len(urls) <= 4) or len(set(urls)) != len(urls) or not all(isinstance(url, str) and re.match(r"^https?://[^\s]+$", url) for url in urls):
                    raise ValueError(f"{kind}.urls must contain 1 to 4 distinct HTTP(S) URLs")
                next_settings[kind]["urls"] = list(urls)
                next_settings["source"] = "override"
        if "auto_update" in geo:
            incoming = geo["auto_update"]
            if not isinstance(incoming, dict):
                raise ValueError("auto_update must be an object")
            current = next_settings["auto_update"]
            if "enabled" in incoming:
                if not isinstance(incoming["enabled"], bool):
                    raise ValueError("auto_update.enabled must be boolean")
                current["enabled"] = incoming["enabled"]
            if "interval_hours" in incoming and "cron" in incoming:
                raise ValueError("interval_hours and cron are mutually exclusive")
            if "interval_hours" in incoming:
                hours = incoming["interval_hours"]
                if isinstance(hours, bool) or not isinstance(hours, (int, float)) or not (6 <= hours <= 168):
                    raise ValueError("interval_hours must be between 6 and 168")
                current["interval_hours"] = hours
                current["cron"] = None
            if "cron" in incoming:
                current["cron"] = incoming["cron"]
                current["interval_hours"] = 24
        if "verify_checksum" in geo:
            if not isinstance(geo["verify_checksum"], bool):
                raise ValueError("verify_checksum must be boolean")
            next_settings["verify_checksum"] = geo["verify_checksum"]
        if "download" in geo:
            route = geo["download"].get("route") if isinstance(geo["download"], dict) else None
            if route not in ("routing", "direct", "group"):
                raise ValueError("download.route must be routing, direct or group")
            next_settings["download"] = {"route": route, "group_id": geo["download"].get("group_id") if route == "group" else None}
        self.geo_settings = next_settings
        self.geo_next_check_at = "2026-12-21T03:00:00Z" if next_settings["auto_update"]["enabled"] else None


class MockHonkServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address=("127.0.0.1", 0), public_dir: str | None = None):
        self.state = MockHonkState()
        self.public_dir = os.path.realpath(public_dir) if public_dir else None
        super().__init__(address, MockHandler)

    def handle_error(self, request, client_address):
        import sys
        error = sys.exc_info()[1]
        if isinstance(error, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


class MockHandler(BaseHTTPRequestHandler):
    server_version = "MockHonk/1.0"
    protocol_version = "HTTP/1.1"

    @property
    def st(self) -> MockHonkState:
        return self.server.state  # type: ignore[attr-defined]

    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def send_json(self, status, value, headers=None):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def send_empty(self, status):
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return None
        return json.loads(raw)

    def authorized(self):
        return self.headers.get("Authorization") == f"Bearer {TOKEN}"

    def require_auth(self):
        if not self.authorized():
            self.send_json(401, error("authentication_required", "Valid bearer credentials are required."))
            return False
        return True

    def send_mock_log_stream(self):
        events = [
            ("stream.ready", {"stream": "logs", "instance_id": "test-instance"}),
            ("log", {"ts": "2026-12-20T02:05:00Z", "level": "info", "target": "honk::runtime", "message": "engine entered running state", "fields": {"generation": "generation-8", "mode": "rule"}}),
            ("log", {"ts": "2026-12-20T02:05:01Z", "level": "debug", "target": "honk::ebpf", "message": "datapath programs loaded and hooks attached", "fields": {"backend": "real", "hooks": 6}}),
            ("log", {"ts": "2026-12-20T02:05:04Z", "level": "info", "target": "honk::probe", "message": "HTTP probe completed", "fields": {"node": "HK 01", "latency_ms": 35.0}}),
            ("log", {"ts": "2026-12-20T02:05:08Z", "level": "warn", "target": "honk::geodata", "message": "upstream mirror responded slowly; fallback source will be tried", "fields": {"asset": "geoip", "try": 1}}),
            ("log", {"ts": "2026-12-20T02:05:12Z", "level": "error", "target": "honk::provider", "message": "subscription refresh failed: connection_failed", "fields": {"provider": "airport", "stage": "connection_failed"}}),
            ("log", {"ts": "2026-12-20T02:05:17Z", "level": "info", "target": "honk::runtime", "message": "runtime sample updated", "fields": {"tcp": 2, "udp": 1, "cpu_percent": 4.0}}),
            ("log", {"ts": "2026-12-20T02:05:22Z", "level": "debug", "target": "honk::dns", "message": "cache lookup completed", "fields": {"name": "www.google.com.", "cached": True}}),
        ]
        body = "".join("event: " + event + "\nid: " + str(i + 1) + "\ndata: " + json.dumps(data, ensure_ascii=False) + "\n\n" for i, (event, data) in enumerate(events)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_GET(self):  # noqa: N802
        url = urlsplit(self.path)
        path = url.path
        public_dir = getattr(self.server, "public_dir", None)
        if public_dir and path.startswith("/ui/"):
            relative = path[len("/ui/"):] or "index.html"
            target = os.path.realpath(os.path.join(public_dir, relative))
            if target.startswith(public_dir + os.sep) and os.path.isfile(target):
                with open(target, "rb") as handle:
                    body = handle.read()
                mime = mimetypes.guess_type(target)[0] or "application/octet-stream"
                if mime.startswith("text/") or mime.endswith("javascript"):
                    mime += "; charset=utf-8"
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return
            self.send_json(404, error("not_found", "No such static asset."))
            return
        with self.st.lock:
            self.st.requests.append(("GET", path))
            if path == "/clash/version":
                self.send_json(200, {"version": "mock-clash-1.9", "meta": True})
                return
            if path == "/api":
                self.send_json(200, {"api_major": 1, "auth": {"mode": "password", "setup_required": False, "anonymous_loopback": False}, "links": {"auth_login": "/api/v1/auth/login", "auth_setup": "/api/v1/auth/setup"}, "name": "daeuniverse/native"})
                return
            if not self.require_auth():
                return
            if path == "/api/v1/version":
                self.send_json(200, {"version": "honk 0.1.0-beta.7-mock", "engine": {"version": "0.1.0-beta.7-mock"}, "native_contract": {"version": "beta.7"}})
            elif path == "/api/v1/capabilities":
                self.send_json(200, {"observed_at": "2026-12-20T02:00:00Z", "profiles": ["base"], "limits": {"max_request_target_bytes": 65536, "max_header_bytes": 32768, "max_json_body_bytes": 8388608}, "resources": {"runtime": {"available": True}, "runtime_memory": {"available": True, "metrics": ["rss", "cgroup", "cpu"]}, "runtime_outbounds": {"available": True}, "traffic_history": {"available": True, "max_window_seconds": 600, "max_points": 600}, "memory_history": {"available": True, "max_window_seconds": 600, "max_points": 600}, "geodata": {"available": True, "configurable_sources": True, "update": True}, "probes": {"available": True, "ip_versions": ["ipv4", "ipv6"], "limits": {"max_members_per_job": 64, "max_results_per_job": 256, "max_active_jobs": 4, "max_queued_jobs": 16, "max_concurrent_per_target": 10}}, "connections": {"available": True, "can_close": True}, "groups": {"available": True}, "nodes": {"available": True}, "config": {"available": True, "writable": True, "max_bytes": 1048576}, "config_validate": {"available": True, "modes": ["full", "syntax"], "max_bytes": 2097152}, "rules": {"available": True, "max_rules": 4096}, "dns_rules": {"available": True, "max_rules": 4096}, "dns_query": {"available": True, "types": ["A", "AAAA", "NS", "CNAME", "SOA", "PTR", "MX", "TXT", "SRV", "SVCB", "HTTPS", "CAA"]}, "dns_cache": {"available": True, "max_entries": 100000}, "dns_log": {"available": True, "max_records": 512}, "routing_trace": {"available": True, "resolve": ["none"]}, "datapath": {"available": True}, "providers": {"available": True, "max_limit": 1000}, "logs": {"available": True, "max_buffered_records": 512, "retention_seconds": 60}, "runtime_settings": {"available": True, "fields": ["record_logs", "record_dns_log", "record_flows", "log.level", "log.buffered_records", "dns_log.max_records", "flows.max_flows", "flows.retention_seconds", "geodata"]}, "system_adapter": {"available": True}, "operations": {"available": True}}})
            elif path == "/api/v1/runtime":
                self.send_json(200, self.st.runtime())
            elif path == "/api/v1/runtime/traffic/history":
                query = parse_qs(url.query)
                try:
                    window_seconds = int(query.get("window_seconds", ["300"])[0])
                    max_points = int(query.get("max_points", ["96"])[0])
                except ValueError:
                    self.send_json(400, error("invalid_request", "window_seconds and max_points must be integers"))
                    return
                self.send_json(200, self.st.traffic_history(max(1, min(window_seconds, 600)), max(1, min(max_points, 600))))
            elif path == "/api/v1/runtime/outbounds":
                self.send_json(200, self.st.outbound_usage())
            elif path == "/api/v1/runtime/memory":
                self.send_json(200, self.st.memory_snapshot())
            elif path == "/api/v1/runtime/memory/history":
                query = parse_qs(url.query)
                try:
                    window_seconds = int(query.get("window_seconds", ["300"])[0])
                    max_points = int(query.get("max_points", ["96"])[0])
                except ValueError:
                    self.send_json(400, error("invalid_request", "window_seconds and max_points must be integers"))
                    return
                self.send_json(200, self.st.memory_history(max(1, min(window_seconds, 600)), max(1, min(max_points, 600))))
            elif path == "/api/v1/runtime/settings":
                self.send_json(200, {"observed_at": "2026-12-20T02:00:00Z", **deepcopy(self.st.runtime_recorders), "geodata": deepcopy(self.st.geo_settings)})
            elif path == "/api/v1/rules":
                rules = [
                    {"rule_id": "test-instance:gen8:rule:0", "index": 0, "expression": "dport(443) && !qname(suffix: cn, keyword: local) -> Proxy", "outbound": "Proxy", "must": False, "source": {"source_id": "main", "file": "config.dae", "line": 11, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:rule:1", "index": 1, "expression": "geosite(category-cn) || pname(ssh) || dport(22) -> direct", "outbound": "direct", "must": False, "source": {"source_id": "main", "file": "config.dae", "line": 19, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:rule:2", "index": 2, "expression": "geosite(category-ads) || geosite(category-ads-all) -> block", "outbound": "block", "must": False, "source": {"source_id": "main", "file": "config.dae", "line": 25, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:rule:3", "index": 3, "expression": "dip(203.0.113.0/24) && !pname(curl) -> direct", "outbound": "direct", "must": True, "source": {"source_id": "main", "file": "config.dae", "line": 32, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:rule:4", "index": 4, "expression": "fallback: Proxy", "outbound": "Proxy", "must": False, "source": None, "kind": "fallback"},
                ]
                self.send_json(200, {"generation_id": "generation-8", "rules": rules, "fallback": {"outbound": "Proxy", "source": None}})
            elif path == "/api/v1/dns/rules":
                req = [
                    {"rule_id": "test-instance:gen8:dns_request:rule:0", "index": 0, "expression": "qname(suffix: github.com) -> AliDNS", "action": "upstream", "upstream": "alidns", "source": {"source_id": "main", "file": "config.dae", "line": 38, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:dns_request:rule:1", "index": 1, "expression": "qtype(HTTPS) -> googledns", "action": "upstream", "upstream": "googledns", "source": {"source_id": "main", "file": "config.dae", "line": 39, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:dns_request:fallback", "index": 2, "expression": "fallback: default", "action": "upstream", "upstream": "default", "source": None, "kind": "fallback"},
                ]
                resp = [
                    {"rule_id": "test-instance:gen8:dns_response:rule:0", "index": 0, "expression": "upstream(googledns) && !qtype(AAAA) -> accept", "action": "accept", "upstream": None, "source": {"source_id": "main", "file": "config.dae", "line": 43, "column": 5}, "kind": "match"},
                    {"rule_id": "test-instance:gen8:dns_response:fallback", "index": 1, "expression": "fallback: accept", "action": "accept", "upstream": None, "source": None, "kind": "fallback"},
                ]
                self.send_json(200, {"generation_id": "generation-8", "request": req, "response": resp})
            elif path == "/api/v1/dns/cache":
                self.send_json(200, {"observed_at": "2026-12-20T02:05:00Z", "coverage": "runtime_exact", "entries": deepcopy(self.st.dns_cache_entries), "total": len(self.st.dns_cache_entries), "next_cursor": None, "usage": {"entries": "147", "entry_capacity": "8192"}})
            elif path == "/api/v1/dns/log":
                self.send_json(200, {"observed_at": "2026-12-20T02:05:00Z", "total": len(self.st.dns_log_records), "next_cursor": None, "records": deepcopy(self.st.dns_log_records)})
            elif path == "/api/v1/datapath":
                runtime = self.st.runtime()
                dp = deepcopy(runtime["datapath"])
                dp.update({"generation_id": "generation-8", "instance_id": "test-instance", "observed_at": "2026-12-20T02:05:00Z"})
                self.send_json(200, dp)
            elif path == "/api/v1/system/overview":
                self.send_json(200, {"observed_at": "2026-12-20T02:05:00Z", "hostname": "openwrt-router", "model": "Generic OpenWrt · 8-core ARM64", "kernel": "6.6.73", "uptime_seconds": "93842", "load": [0.42, 0.31, 0.26], "cpu": {"cores": [{"id": 0, "usage_percent": 18, "performance": False}, {"id": 1, "usage_percent": 12, "performance": False}, {"id": 2, "usage_percent": 24, "performance": False}, {"id": 3, "usage_percent": 9, "performance": False}, {"id": 4, "usage_percent": 41, "performance": True}, {"id": 5, "usage_percent": 36, "performance": True}, {"id": 6, "usage_percent": 53, "performance": True}, {"id": 7, "usage_percent": 29, "performance": True}]}, "memory": {"total_bytes": "1073741824", "available_bytes": "512229376"}, "temperature_c": [{"label": "SoC", "celsius": 58.2}, {"label": "CPU 大核", "celsius": 64.5}, {"label": "CPU 小核", "celsius": 56.8}], "interfaces": [{"name": "br-lan", "state": "up", "addresses": ["192.168.100.1/24"], "rx_bytes": "9421800432", "tx_bytes": "11394020112", "rx_bytes_per_second": "2820000"}, {"name": "eth0", "state": "up", "addresses": ["WAN · DHCP"], "rx_bytes": "21402834112", "tx_bytes": "3180214355", "rx_bytes_per_second": "3800000"}, {"name": "wg0", "state": "down", "addresses": [], "rx_bytes": "0", "tx_bytes": "0", "rx_bytes_per_second": None}]})
            elif path == "/api/v1/providers":
                self.send_json(200, {"providers": deepcopy(self.st.providers), "next_cursor": None})
            elif path == "/api/v1/logs":
                self.send_mock_log_stream()
            elif path == "/api/v1/geodata":
                self.send_json(200, self.st.geodata_snapshot())
            elif path == "/api/v1/connections":
                with self.st.lock:
                    self.send_json(200, {"observed_at": "2026-12-20T02:00:00Z", "instance_id": "test-instance", "visibility": "partial", "truncated": False, "tcp": self.st.connections["tcp"], "udp": self.st.connections["udp"], "total_tcp": len(self.st.connections["tcp"]), "total_udp": len(self.st.connections["udp"])})
            elif path == "/api/v1/nodes":
                self.send_json(200, {"observed_at": "2026-12-20T02:00:00Z", "nodes": list(self.st.nodes.values()), "next_cursor": None})
            elif path == "/api/v1/groups":
                self.send_json(200, [{"id": g["id"], "name": g["name"], "icon": None, "config_revision": g["config_revision"], "policy": g["policy"], "exit": None, "member_count": len(g["members"]), "selection": {"tcp_member_id": g["runtime"]["selection"]["tcp"]["member_id"] if g["runtime"]["selection"]["tcp"] else None, "udp_member_id": g["runtime"]["selection"]["udp"]["member_id"] if g["runtime"]["selection"]["udp"] else None}} for g in self.st.groups.values()])
            elif path.startswith("/api/v1/groups/"):
                gid = unquote(path[len("/api/v1/groups/"):])
                if gid in self.st.groups:
                    self.send_json(200, self.st.groups[gid])
                else:
                    self.send_json(404, error("resource_not_found", "Group not found."))
            elif path == "/api/v1/config":
                self.send_json(200, self.st.config_snapshot())
            elif path == "/api/v1/operations/probe-op-1":
                op = self.st.probe_operation
                if not op:
                    self.send_json(404, error("resource_not_found", "Probe operation not found."))
                else:
                    if not op["applied"]:
                        for result in op["result"]["results"]:
                            if result["state"] == "healthy" and result["latency_ms"] is not None:
                                self.st.latencies[result["member_id"]] = result["latency_ms"]
                        self.st.health_observed_at = "2026-12-20T02:05:00Z"
                        self.st.refresh_health()
                        op["applied"] = True
                    self.send_json(200, {"operation_id": op["operation_id"], "kind": "probe", "status": "succeeded", "result": op["result"], "error": None}, {"Retry-After": "1"})
            elif path == "/api/v1/operations/geo-op-1":
                self.send_json(200, {"operation_id": "geo-op-1", "kind": "geodata_update", "status": "succeeded", "result": self.st.geodata_snapshot(), "error": None}, {"Retry-After": "1"})
            elif path == "/api/v1/operations/provider-op-1":
                self.send_json(200, {"operation_id": "provider-op-1", "kind": "provider_refresh", "status": "succeeded", "result": {"provider_id": "provider-airport", "node_count": 3}, "error": None}, {"Retry-After": "1"})
            elif path.startswith("/api/v1/operations/"):
                self.st.operation_calls += 1
                if self.st.operation_calls < 2:
                    self.send_json(200, {"operation_id": "op-1", "kind": "reload", "status": "running", "error": None}, {"Retry-After": "1"})
                else:
                    if self.st.fail_next_reload:
                        self.st.fail_next_reload = False
                        self.send_json(200, {"operation_id": "op-1", "kind": "reload", "status": "failed", "error": {"code": "reload_failed", "message": "mock reload failed", "details": {"written": True}}}, {"Retry-After": "1"})
                    else:
                        self.send_json(200, {"operation_id": "op-1", "kind": "reload", "status": "succeeded", "result": {"generation_id": self.st.generation, "config_revision": self.st.revision}, "error": None}, {"Retry-After": "1"})
            else:
                self.send_json(404, error("not_found", "No such mock endpoint."))

    def do_POST(self):  # noqa: N802
        path = urlsplit(self.path).path
        body = self.read_json()
        with self.st.lock:
            self.st.requests.append(("POST", path))
            if path == "/api/v1/auth/login":
                if isinstance(body, dict) and body.get("username") == USERNAME and body.get("password") == PASSWORD:
                    self.send_json(200, {"token": TOKEN, "expires_at": "2099-01-01T00:00:00Z"}, {"Cache-Control": "no-store"})
                else:
                    self.send_json(401, error("invalid_credentials", "The username or password is incorrect."))
                return
            if not self.require_auth():
                return
            if path == "/api/v1/auth/logout":
                self.send_empty(204)
            elif path == "/api/v1/config/validate":
                self.handle_validate(body)
            elif path == "/api/v1/geodata/update":
                self.st.apply_geodata_update()
                self.send_json(202, {"operation_id": "geo-op-1", "kind": "geodata_update", "status": "queued", "href": "/api/v1/operations/geo-op-1"}, {"Retry-After": "1"})
            elif path == "/api/v1/dns/query":
                if not isinstance(body, dict) or not isinstance(body.get("domain"), str) or not body["domain"].strip():
                    self.send_json(400, error("invalid_request", "domain is required"))
                    return
                domain = body["domain"].strip().lower().rstrip(".") + "."
                qtype = (body.get("type") or ["A"])[0]
                mode = body.get("cache_mode", "normal")
                cached = mode == "normal" and domain in ("www.google.com.", "github.com.")
                nx = domain == "notfound.example."
                answers = []
                if not nx:
                    if qtype == "A": answers = [{"name": domain, "type": "A", "class": "IN", "ttl": 42, "data": "142.250.72.196" if "google" in domain else "203.0.113.42"}]
                    elif qtype == "AAAA": answers = [{"name": domain, "type": "AAAA", "class": "IN", "ttl": 128, "data": "2404:6800:4003:c05::64"}]
                    elif qtype == "CNAME": answers = [{"name": domain, "type": "CNAME", "class": "IN", "ttl": 300, "data": "edge.example.net."}]
                    elif qtype == "MX": answers = [{"name": domain, "type": "MX", "class": "IN", "ttl": 300, "data": "10 mail.example.net."}]
                    elif qtype == "TXT": answers = [{"name": domain, "type": "TXT", "class": "IN", "ttl": 300, "data": "\"v=spf1 -all\""}]
                    elif qtype in ("HTTPS", "SVCB"): answers = [{"name": domain, "type": qtype, "class": "IN", "ttl": 300, "data": "1 . alpn=h3,h2"}]
                    else: answers = [{"name": domain, "type": qtype, "class": "IN", "ttl": 300, "data": "mock.example.data"}]
                self.send_json(200, {"domain": domain, "cache_mode": mode, "query_time": "2026-12-20T02:06:00Z", "results": [{"type": qtype, "question": {"name": domain, "type": qtype, "class": "IN"}, "elapsed_ms": 1 if cached else 18, "cached": cached, "cache_entry_id": "cache-geo-google" if cached else None, "upstream": None if cached else (body.get("upstream") or "AliDNS"), "route": {"source": "forced" if body.get("upstream") else "dns.routing", "rule": "qname(suffix: github.com) -> AliDNS" if "github" in domain else None}, "status": "NXDOMAIN" if nx else "NOERROR", "answers": answers}]})
            elif path == "/api/v1/routing/trace":
                if not isinstance(body, dict) or not isinstance(body.get("input"), dict):
                    self.send_json(400, error("invalid_request", "input is required"))
                    return
                inp = body["input"]
                port = inp.get("dst_port")
                if inp.get("network") not in ("tcp", "udp") or not isinstance(port, int) or not (1 <= port <= 65535) or not (inp.get("domain") or inp.get("dst_ip")):
                    self.send_json(400, error("invalid_request", "network, dst_port and one of domain/dst_ip are required"))
                    return
                outbound = "Proxy"
                domain_name = str(inp.get("domain", "")).lower()
                domestic = any(domain_name == d or domain_name.endswith("." + d) for d in ("weixin.qq.com", "qq.com", "bilibili.com", "douyin.com", "taobao.com", "alipay.com", "baidu.com"))
                if port == 22 or inp.get("pname") == "ssh" or domestic: outbound = "direct"
                elif "ads" in str(inp.get("domain", "")): outbound = "block"
                rules_eval = []
                decided = False
                sample = [("test-instance:gen8:rule:0", "dport(443) && !qname(suffix: cn, keyword: local) -> Proxy"), ("test-instance:gen8:rule:1", "geosite(category-cn) || pname(ssh) || dport(22) -> direct"), ("test-instance:gen8:rule:2", "geosite(category-ads) || geosite(category-ads-all) -> block"), ("test-instance:gen8:rule:3", "dip(203.0.113.0/24) && !pname(curl) -> direct")]
                for i, (rid, expr) in enumerate(sample):
                    matched = (i == 0 and outbound == "Proxy") or (i == 1 and outbound == "direct" and port == 22) or (i == 2 and outbound == "block")
                    result = "matched" if matched and not decided else ("skipped" if decided else "not_matched")
                    if matched and not decided: decided = True
                    rules_eval.append({"rule_id": rid, "expression": expr, "result": result, "missing_inputs": [], "conditions": []})
                self.send_json(200, {"mode": "none", "instance_id": "test-instance", "generation_id": "generation-8", "observed_at": "2026-12-20T02:06:00Z", "dns": None, "evaluations": [{"dst_ip": inp.get("dst_ip") or "142.250.72.196", "decision": {"outbound": outbound, "fallback": not decided}, "outbound": outbound, "missing_inputs": [], "rules": rules_eval}]})
            elif path == "/api/v1/dns/cache/flush":
                count = len(self.st.dns_cache_entries); self.st.dns_cache_entries = []
                self.send_json(200, {"matched": count, "deleted": count})
            elif re.fullmatch(r"/api/v1/providers/[^/]+/refresh", path):
                pid = unquote(path.split("/")[4])
                provider = next((p for p in self.st.providers if p["id"] == pid), None)
                if not provider: self.send_json(404, error("resource_not_found", "Provider not found"))
                elif provider["kind"] != "subscription": self.send_json(404, error("capability_not_supported", "Inline provider cannot refresh"))
                else:
                    provider["updated_at"] = "2026-12-20T02:06:00Z"
                    self.send_json(202, {"operation_id": "provider-op-1", "kind": "provider_refresh", "status": "queued", "href": "/api/v1/operations/provider-op-1"}, {"Retry-After": "1"})
            elif path == "/api/v1/probes":
                self.handle_probe(body)
            else:
                self.send_json(404, error("not_found", "No such mock endpoint."))

    def handle_probe(self, body):
        if not isinstance(body, dict) or not isinstance(body.get("target"), dict):
            self.send_json(400, error("invalid_request", "target is required"))
            return
        target = body["target"]
        if body.get("kind") != "http" or body.get("transport") != ["tcp"] or body.get("ip_version") not in ("ipv4", "ipv6", "any") or body.get("warmth") not in ("cold", "warm"):
            self.send_json(422, error("unsupported_value", "mock probe accepts kind=http, transport=[tcp], a supported ip_version and warmth"))
            return
        members_arg = body.get("members", "direct")
        if target.get("type") == "group":
            group = self.st.groups.get(target.get("group_id"))
            if not group:
                self.send_json(404, error("resource_not_found", "Probe target group does not exist."))
                return
            direct = [member["id"] for member in group["members"]]
            if members_arg in ("direct", "leaves"):
                members = direct
            elif isinstance(members_arg, list) and members_arg and all(isinstance(member, str) and member in direct for member in members_arg) and len(set(members_arg)) == len(members_arg):
                members = members_arg
            else:
                self.send_json(422, error("unsupported_value", "members must name direct members without duplicates"))
                return
        elif target.get("type") == "node" and target.get("node_id") in self.st.latencies and "members" not in body:
            group = None
            members = [target["node_id"]]
        else:
            self.send_json(422, error("unsupported_value", "unsupported mock probe target or members supplied for a node"))
            return
        jitters = {"node-hk": -3.4, "node-sg": 4.1, "node-jp": -1.6}
        results = []
        for member_id in members:
            jitter = jitters.get(member_id, 0.0)
            latency = max(3.0, round(self.st.latencies.get(member_id, 100.0) + jitter, 1))
            results.append({"member_id": member_id, "resolved_leaf_node_id": member_id, "kind": "http", "purpose": "data", "transport": "tcp", "ip_version": "ipv4", "warmth": "cold", "state": "healthy", "latency_ms": latency, "health_updated": True, "error": None, "observed_at": "2026-12-20T02:05:00Z"})
        self.st.probe_calls += 1
        result = {"target": target, "selection_changed": {"tcp": False, "udp": False}, "results": results}
        self.st.probe_operation = {"operation_id": "probe-op-1", "result": result, "applied": False}
        self.send_json(202, {"operation_id": "probe-op-1", "kind": "probe", "status": "queued", "href": "/api/v1/operations/probe-op-1"}, {"Retry-After": "1"})

    def handle_validate(self, body):
        sources = body.get("sources") if isinstance(body, dict) else None
        if not isinstance(sources, list) or not sources:
            self.send_json(400, error("invalid_request", "sources is required"))
            return None
        content = str(sources[0].get("content", ""))
        diagnostics = []
        if "INVALID_SYNTAX" in content:
            line = content[:content.index("INVALID_SYNTAX")].count("\n") + 1
            diagnostics.append({"level": "error", "source_id": sources[0].get("id", "source-1"), "line": line, "column": 1, "span": None, "code": "mock_syntax", "message": "mock parser rejected INVALID_SYNTAX"})
        if content.count("{") != content.count("}"):
            diagnostics.append({"level": "error", "source_id": sources[0].get("id", "source-1"), "line": None, "column": None, "span": None, "code": "mock_braces", "message": "unbalanced braces in mock config"})
        if "WARN_ME" in content:
            diagnostics.append({"level": "warning", "source_id": sources[0].get("id", "source-1"), "line": 1, "column": None, "span": None, "code": "mock_warn", "message": "mock warning"})
        result = {"valid": not any(d["level"] == "error" for d in diagnostics), "diagnostics": diagnostics, "generation_id": self.st.generation, "validated_at": "2026-12-20T02:00:00Z"}
        self.send_json(200, result)
        return result

    def do_PUT(self):  # noqa: N802
        path = urlsplit(self.path).path
        body = self.read_json()
        with self.st.lock:
            self.st.requests.append(("PUT", path))
            if not self.require_auth():
                return
            m = re.fullmatch(r"/api/v1/dns/cache/([^/]+)", path)
            if m:
                eid = unquote(m.group(1))
                before = len(self.st.dns_cache_entries)
                self.st.dns_cache_entries = [e for e in self.st.dns_cache_entries if e["entry_id"] != eid]
                self.send_json(200, {"deleted": before - len(self.st.dns_cache_entries)})
                return
            m = re.fullmatch(r"/api/v1/groups/([^/]+)/selection", path)
            if m:
                self.handle_select(unquote(m.group(1)), body)
                return
            m = re.fullmatch(r"/api/v1/config/sources/([^/]+)", path)
            if m:
                self.handle_replace(unquote(m.group(1)), body)
                return
            self.send_json(404, error("not_found", "No such mock endpoint."))

    def do_PATCH(self):  # noqa: N802
        path = urlsplit(self.path).path
        body = self.read_json()
        with self.st.lock:
            self.st.requests.append(("PATCH", path))
            if not self.require_auth():
                return
            if path == "/api/v1/runtime/settings":
                try:
                    if not isinstance(body, dict): raise ValueError("body must be an object")
                    r = self.st.runtime_recorders
                    for key in ("record_logs", "record_dns_log", "record_flows"):
                        if key in body:
                            if body[key] not in ("auto", "on", "off"): raise ValueError(f"{key} must be auto, on or off")
                            r[key] = body[key]
                    if "log" in body:
                        if isinstance(body["log"], dict) and body["log"].get("level") in ("trace", "debug", "info", "warn", "error"): r["log"]["level"] = body["log"]["level"]
                        else: raise ValueError("log.level is invalid")
                    if "flows" in body:
                        seconds = body["flows"].get("retention_seconds") if isinstance(body["flows"], dict) else None
                        if not isinstance(seconds, int) or not 1 <= seconds <= 300: raise ValueError("flows.retention_seconds must be 1..300")
                        r["flows"]["retention_seconds"] = seconds
                    for key in ("logs", "dns_log", "flows"):
                        mode = r["record_" + ("log" if key == "logs" else key)]
                        r["recording"][key]["mode"] = mode
                        r["recording"][key]["active"] = mode != "off"
                    r["source"] = "runtime"
                    if "geodata" in body: self.st.patch_geodata_settings({"geodata": body["geodata"]})
                except ValueError as exc:
                    self.send_json(422, error("unsupported_value", str(exc)))
                    return
                self.send_json(200, {"observed_at": "2026-12-20T02:00:00Z", **deepcopy(self.st.runtime_recorders), "geodata": deepcopy(self.st.geo_settings)})
            else:
                self.send_json(404, error("not_found", "No such mock endpoint."))

    def handle_select(self, gid, body):
        g = self.st.groups.get(gid)
        if not g:
            self.send_json(404, error("resource_not_found", "Group not found."))
            return
        member_id = body.get("member_id") if isinstance(body, dict) else None
        network = body.get("network") if isinstance(body, dict) else None
        if network not in ("tcp", "udp", "both"):
            self.send_json(422, error("unsupported_value", "network must be tcp, udp or both"))
            return
        if member_id not in [m["id"] for m in g["members"]]:
            self.send_json(422, error("unsupported_value", "member is not a direct member of this group"))
            return
        caps = g["capabilities"]
        if not (caps["can_select"] or caps["can_override"]):
            self.send_json(422, error("unsupported_value", "group cannot be selected"))
            return
        source = "override" if caps["can_override"] else "runtime"
        sel = g["runtime"]["selection"]
        for net in (["tcp", "udp"] if network == "both" else [network]):
            sel[net] = {"member_id": member_id, "source": source}
        self.st.generation = f"generation-{int(self.st.revision) + 1}"
        self.send_json(200, {"group_id": gid, "member_id": member_id, "resolved_leaf_node_id": member_id, "network": network, "source": source, "selection_revision": "8", "connections_interrupted": False})

    def handle_replace(self, source_id, body):
        if source_id != "source-main":
            self.send_json(404, error("resource_not_found", "Source not found."))
            return
        expected = f'"{self.st._digest()}"'
        if self.headers.get("If-Match") != expected:
            self.send_json(412, error("stale_revision", "The source changed since it was read."))
            return
        content = body.get("content") if isinstance(body, dict) else None
        if not isinstance(content, str):
            self.send_json(400, error("invalid_request", "content must be a string"))
            return
        if "INVALID_SYNTAX" in content or content.count("{") != content.count("}"):
            self.send_json(422, error("invalid_config", "Configuration validation failed."))
            return
        if "FAIL_RELOAD" in content:
            self.st.fail_next_reload = True
        self.st.content = content
        self.st.revision = str(int(self.st.revision) + 1)
        self.st.operation_calls = 0
        self.send_json(202, {"operation_id": "op-1", "kind": "reload", "status": "queued", "href": "/api/v1/operations/op-1"}, {"Retry-After": "1"})

    def do_DELETE(self):  # noqa: N802
        url = urlsplit(self.path)
        path, query = url.path, parse_qs(url.query)
        with self.st.lock:
            self.st.requests.append(("DELETE", path))
            if not self.require_auth():
                return
            m = re.fullmatch(r"/api/v1/groups/([^/]+)/selection", path)
            if m:
                gid = unquote(m.group(1))
                g = self.st.groups.get(gid)
                if not g:
                    self.send_json(404, error("resource_not_found", "Group not found."))
                elif not g["capabilities"]["can_override"]:
                    self.send_json(409, error("state_conflict", "A manual selector has no override to clear."))
                else:
                    g["runtime"]["selection"] = {"tcp": {"member_id": "node-sg", "source": "policy"}, "udp": {"member_id": "node-sg", "source": "policy"}}
                    self.send_json(200, {"group_id": gid, "network": "both", "selection_revision": "9", "connections_interrupted": False, "selection": g["runtime"]["selection"]})
                return
            m = re.fullmatch(r"/api/v1/connections/(.+)", path)
            if m:
                cid = unquote(m.group(1))
                if cid == "udp-kernel":
                    self.send_json(409, error("state_conflict", "This connection is observed but not closable by userspace."))
                    return
                for proto in ("tcp", "udp"):
                    before = len(self.st.connections[proto])
                    self.st.connections[proto] = [c for c in self.st.connections[proto] if c["id"] != cid]
                    if len(self.st.connections[proto]) < before:
                        self.send_empty(204)
                        return
                self.send_json(404, error("resource_not_found", "Connection is unknown or already gone."))
                return
            self.send_json(404, error("not_found", "No such mock endpoint."))


if __name__ == "__main__":
    server = MockHonkServer(("127.0.0.1", 19099))
    print("Mock honk on http://127.0.0.1:19099", flush=True)
    server.serve_forever()
