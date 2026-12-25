#!/usr/bin/env python3
"""
update_heatmap.py
Fetches submission activity and profile stats from Codeforces and CodeChef,
combines them by IST calendar date (YYYY-MM-DD), and writes heatmap-data.js.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

CF_HANDLE = "dragonfly_44"
CC_HANDLE = "dragonfly_44"

IST = timezone(timedelta(hours=5, minutes=30))
OUTPUT_FILE = Path(__file__).resolve().parent / "heatmap-data.js"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


def http_get(url: str, timeout: int = 25) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def normalize_date(date_str: str) -> str:
    parts = date_str.strip().split("-")
    if len(parts) != 3:
        raise ValueError(f"Unexpected date format: {date_str!r}")
    year, month, day = (int(p) for p in parts)
    return f"{year:04d}-{month:02d}-{day:02d}"


def fetch_codeforces(handle: str) -> tuple[dict[str, int], dict]:
    counts: dict[str, int] = defaultdict(int)
    accepted_days: dict[str, set[str]] = defaultdict(set)

    # Fetch profile metadata
    info_url = f"https://codeforces.com/api/user.info?handles={handle}"
    info_json = json.loads(http_get(info_url))
    if info_json.get("status") != "OK" or not info_json.get("result"):
        raise RuntimeError(f"Codeforces user.info failed: {info_json}")
    user = info_json["result"][0]

    # Fetch all submissions
    status_url = f"https://codeforces.com/api/user.status?handle={handle}"
    status_json = json.loads(http_get(status_url, timeout=35))
    if status_json.get("status") != "OK":
        raise RuntimeError(f"Codeforces user.status failed: {status_json}")

    for sub in status_json.get("result", []):
        ts = sub.get("creationTimeSeconds")
        if ts is None:
            continue
        date_key = datetime.fromtimestamp(ts, tz=IST).strftime("%Y-%m-%d")
        counts[date_key] += 1

        if sub.get("verdict") == "OK":
            prob = sub.get("problem", {})
            pid = f"{prob.get('contestId', '')}{prob.get('index', '')}{prob.get('name', '')}"
            accepted_days[date_key].add(pid)

    solved_all = set().union(*accepted_days.values()) if accepted_days else set()

    meta = {
        "handle": user.get("handle", handle),
        "url": f"https://codeforces.com/profile/{user.get('handle', handle)}",
        "rating": user.get("rating"),
        "maxRating": user.get("maxRating"),
        "rank": user.get("rank"),
        "solved": len(solved_all),
    }
    return dict(sorted(counts.items())), meta


def fetch_codechef(handle: str) -> tuple[dict[str, int], dict]:
    url = f"https://www.codechef.com/users/{handle}"
    html = http_get(url, timeout=25)

    match = re.search(r"var\s+userDailySubmissionsStats\s*=\s*(\[.*?\]);", html, re.DOTALL)
    if not match:
        raise RuntimeError("Could not find userDailySubmissionsStats on CodeChef profile page.")

    stats = json.loads(match.group(1))
    counts: dict[str, int] = {}
    for entry in stats:
        raw_date = entry.get("date")
        val = int(entry.get("value", 0) or 0)
        if not raw_date or val <= 0:
            continue
        date_key = normalize_date(raw_date)
        counts[date_key] = counts.get(date_key, 0) + val

    rating_match = re.search(r'<div class="rating-number">\s*(\d+)', html)
    max_rating_match = re.search(r"Highest Rating\s*(\d+)", html)
    solved_match = re.search(r"Total Problems Solved:\s*(\d+)", html)
    star_div_match = re.search(r'<div class="rating-star">(.*?)</div>', html, re.DOTALL)
    stars = star_div_match.group(1).count("&#9733;") if star_div_match else None
    if stars == 0 and star_div_match:
        stars = star_div_match.group(1).count("★") or None

    meta = {
        "handle": handle,
        "url": url,
        "rating": int(rating_match.group(1)) if rating_match else None,
        "maxRating": int(max_rating_match.group(1)) if max_rating_match else None,
        "stars": stars,
        "solved": int(solved_match.group(1)) if solved_match else None,
    }
    return dict(sorted(counts.items())), meta


def load_existing() -> dict:
    if OUTPUT_FILE.exists():
        try:
            raw = OUTPUT_FILE.read_text(encoding="utf-8")
            match = re.search(r"window\.CP_HEATMAP_DATA\s*=\s*(\{.*\});", raw, re.DOTALL)
            if match:
                return json.loads(match.group(1))
        except Exception:
            return {}
    return {}


def main() -> int:
    existing = load_existing()
    prev_platforms = existing.get("platforms", {})

    cf_data, cf_meta = None, None
    cc_data, cc_meta = None, None
    errors = []

    try:
        cf_data, cf_meta = fetch_codeforces(CF_HANDLE)
        print(f"[OK] Codeforces: {sum(cf_data.values())} submissions across {len(cf_data)} days")
    except Exception as exc:
        errors.append(f"Codeforces: {exc}")
        print(f"[WARN] Codeforces fetch failed: {exc}", file=sys.stderr)
        prev_cf = prev_platforms.get("codeforces", {})
        if prev_cf:
            cf_data = prev_cf.get("daily", {})
            cf_meta = {k: v for k, v in prev_cf.items() if k != "daily"}

    try:
        cc_data, cc_meta = fetch_codechef(CC_HANDLE)
        print(f"[OK] CodeChef:   {sum(cc_data.values())} submissions across {len(cc_data)} days")
    except Exception as exc:
        errors.append(f"CodeChef: {exc}")
        print(f"[WARN] CodeChef fetch failed: {exc}", file=sys.stderr)
        prev_cc = prev_platforms.get("codechef", {})
        if prev_cc:
            cc_data = prev_cc.get("daily", {})
            cc_meta = {k: v for k, v in prev_cc.items() if k != "daily"}

    if cf_data is None and cc_data is None:
        print("[ERROR] Both fetches failed and no previous data exists.", file=sys.stderr)
        return 1

    cf_data = cf_data or {}
    cc_data = cc_data or {}

    output = {
        "updatedAt": datetime.now(IST).isoformat(timespec="seconds"),
        "platforms": {
            "codeforces": {
                **(cf_meta or {"handle": CF_HANDLE, "url": f"https://codeforces.com/profile/{CF_HANDLE}"}),
                "daily": cf_data,
            },
            "codechef": {
                **(cc_meta or {"handle": CC_HANDLE, "url": f"https://www.codechef.com/users/{CC_HANDLE}"}),
                "daily": cc_data,
            },
        },
    }

    OUTPUT_FILE.write_text(
        "// Auto-generated by update_heatmap.py — do not edit manually\n"
        f"window.CP_HEATMAP_DATA = {json.dumps(output, indent=2)};\n",
        encoding="utf-8",
    )
    print(f"[OK] Wrote {OUTPUT_FILE.name}")

    if len(errors) == 2:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
