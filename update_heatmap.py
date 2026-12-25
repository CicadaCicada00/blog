#!/usr/bin/env python3
"""
update_heatmap.py
Fetches submission activity, accepted counts, and problem rating distributions
from Codeforces and CodeChef, caches CodeChef history/ratings in cc-cache.json,
and writes heatmap-data.js.
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

CF_HANDLE = "dragonfly_44"
CC_HANDLE = "dragonfly_44"

IST = timezone(timedelta(hours=5, minutes=30))
ROOT_DIR = Path(__file__).resolve().parent
OUTPUT_FILE = ROOT_DIR / "heatmap-data.js"
CC_CACHE_FILE = ROOT_DIR / "cc-cache.json"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


def http_get(url: str, timeout: int = 25, retries: int = 3) -> str:
    delay = 2.0
    for attempt in range(retries):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            if exc.code == 429 and attempt < retries - 1:
                time.sleep(delay)
                delay *= 2
                continue
            raise


def normalize_date(date_str: str) -> str:
    parts = date_str.strip().split("-")
    if len(parts) != 3:
        raise ValueError(f"Unexpected date format: {date_str!r}")
    year, month, day = (int(p) for p in parts)
    return f"{year:04d}-{month:02d}-{day:02d}"


def fetch_codeforces(handle: str) -> tuple[dict[str, int], dict[str, int], dict]:
    counts: dict[str, int] = defaultdict(int)
    accepted_counts: dict[str, int] = defaultdict(int)
    solved_problems: dict[str, int | None] = {}
    total_accepted = 0

    info_url = f"https://codeforces.com/api/user.info?handles={handle}"
    info_json = json.loads(http_get(info_url))
    if info_json.get("status") != "OK" or not info_json.get("result"):
        raise RuntimeError(f"Codeforces user.info failed: {info_json}")
    user = info_json["result"][0]

    status_url = f"https://codeforces.com/api/user.status?handle={handle}"
    status_json = json.loads(http_get(status_url, timeout=35))
    if status_json.get("status") != "OK":
        raise RuntimeError(f"Codeforces user.status failed: {status_json}")

    results = status_json.get("result", [])
    for sub in results:
        ts = sub.get("creationTimeSeconds")
        if ts is None:
            continue
        date_key = datetime.fromtimestamp(ts, tz=IST).strftime("%Y-%m-%d")
        counts[date_key] += 1

        if sub.get("verdict") == "OK":
            accepted_counts[date_key] += 1
            total_accepted += 1
            prob = sub.get("problem", {})
            pid = f"{prob.get('contestId', '')}{prob.get('index', '')}:{prob.get('name', '')}"
            if pid not in solved_problems:
                solved_problems[pid] = prob.get("rating")

    rating_dist: dict[str, int] = defaultdict(int)
    for r in solved_problems.values():
        if r is not None:
            rating_dist[str(r)] += 1

    sorted_dist = dict(sorted(rating_dist.items(), key=lambda kv: int(kv[0])))

    meta = {
        "handle": user.get("handle", handle),
        "url": f"https://codeforces.com/profile/{user.get('handle', handle)}",
        "rating": user.get("rating"),
        "maxRating": user.get("maxRating"),
        "rank": user.get("rank"),
        "solved": len(solved_problems),
        "totalSubmissions": len(results),
        "totalAccepted": total_accepted,
        "ratingDist": sorted_dist,
    }
    return dict(sorted(counts.items())), dict(sorted(accepted_counts.items())), meta


def parse_cc_relative_or_abs_date(time_str: str, now_ist: datetime) -> str | None:
    s = time_str.strip()
    # Absolute format: "04:05 AM 24/12/26"
    abs_match = re.search(r"(\d{2})/(\d{2})/(\d{2})$", s)
    if abs_match:
        day, month, yy = (int(x) for x in abs_match.groups())
        return f"{2000 + yy:04d}-{month:02d}-{day:02d}"

    # Relative formats: "15 hours ago", "30 mins ago", "2 days ago", "just now"
    lower = s.lower()
    if "just" in lower or "sec" in lower:
        return now_ist.strftime("%Y-%m-%d")
    m = re.match(r"(\d+)\s+(min|mins|minute|minutes|hour|hours|day|days)\s+ago", lower)
    if m:
        num = int(m.group(1))
        unit = m.group(2)
        if unit.startswith("min"):
            dt = now_ist - timedelta(minutes=num)
        elif unit.startswith("hour"):
            dt = now_ist - timedelta(hours=num)
        else:
            dt = now_ist - timedelta(days=num)
        return dt.strftime("%Y-%m-%d")
    return None


def load_cc_cache() -> dict:
    if CC_CACHE_FILE.exists():
        try:
            return json.loads(CC_CACHE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"submissions": {}, "problemRatings": {}}


def save_cc_cache(cache: dict) -> None:
    CC_CACHE_FILE.write_text(json.dumps(cache, indent=2) + "\n", encoding="utf-8")


def bucket_cc_rating(rating: int) -> str:
    if rating < 1000:
        return "<1000"
    if rating < 1200:
        return "1000-1199"
    if rating < 1400:
        return "1200-1399"
    if rating < 1600:
        return "1400-1599"
    if rating < 1800:
        return "1600-1799"
    return "1800+"


def fetch_codechef(handle: str) -> tuple[dict[str, int], dict[str, int], dict]:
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

    # Incrementally sync recent submissions into cc-cache.json
    cache = load_cc_cache()
    sub_cache: dict[str, dict] = cache.setdefault("submissions", {})
    prob_ratings: dict[str, int | None] = cache.setdefault("problemRatings", {})
    backfill_done: bool = bool(cache.get("backfillDone", False))
    next_backfill_page: int = int(cache.get("nextBackfillPage", 0))

    now_ist = datetime.now(IST)

    def fetch_pages(start_page: int, stop_on_known: bool) -> tuple[int, bool]:
        p = start_page
        mp = start_page
        completed = True
        while p <= mp:
            recent_url = f"https://www.codechef.com/recent/user?page={p}&user_handle={handle}"
            try:
                recent_json = json.loads(http_get(recent_url, timeout=20, retries=3))
            except Exception as exc:
                print(f"[WARN] CodeChef recent page {p} stopped: {exc}", file=sys.stderr)
                completed = False
                break

            mp = int(recent_json.get("max_page", 0))
            rows = re.findall(r"<tr[^>]*>(.*?)</tr>", recent_json.get("content", ""), re.DOTALL)
            if len(rows) <= 1:
                break

            hit_known = False
            for row in rows[1:]:
                sid_m = re.search(r"/viewsolution/(\d+)", row)
                if not sid_m:
                    continue
                sid = sid_m.group(1)
                if sid in sub_cache:
                    if stop_on_known:
                        hit_known = True
                        break
                    continue

                time_m = re.search(r"<td\s+title='([^']+)'", row)
                prob_m = re.search(r"/problems/([A-Z0-9_]+)", row)
                accepted = "title='accepted'" in row or 'title="accepted"' in row
                date_key = parse_cc_relative_or_abs_date(time_m.group(1), now_ist) if time_m else None

                sub_cache[sid] = {
                    "date": date_key,
                    "problem": prob_m.group(1) if prob_m else None,
                    "accepted": accepted,
                }

            p += 1
            if hit_known:
                break
            if p <= mp:
                time.sleep(0.85)
        return p, completed

    # 1) Always fetch newest submissions from page 0 until we hit known cache
    fetch_pages(0, stop_on_known=True)

    # 2) If initial backfill didn't finish all pages yet, resume from nextBackfillPage
    if not backfill_done:
        start_p = max(next_backfill_page, 0)
        end_p, completed = fetch_pages(start_p, stop_on_known=False)
        cache["nextBackfillPage"] = end_p
        cache["backfillDone"] = completed

    # Fetch ratings for any newly solved CodeChef problems not in cache
    solved_codes = sorted({
        v["problem"]
        for v in sub_cache.values()
        if v.get("accepted") and v.get("problem") and v["problem"] not in prob_ratings
    })

    for idx, code in enumerate(solved_codes):
        prob_url = f"https://www.codechef.com/api/contests/PRACTICE/problems/{code}"
        try:
            p_json = json.loads(http_get(prob_url, timeout=15, retries=3))
            raw_r = p_json.get("difficulty_rating")
            prob_ratings[code] = int(raw_r) if raw_r and str(raw_r).isdigit() else None
        except Exception as exc:
            print(f"[WARN] CodeChef problem {code} rating fetch failed: {exc}", file=sys.stderr)
            break
        if idx < len(solved_codes) - 1:
            time.sleep(0.3)

    save_cc_cache(cache)

    # Aggregate dailyAccepted, totalAccepted, and ratingDist from cache
    daily_accepted: dict[str, int] = defaultdict(int)
    total_accepted = 0
    unique_solved = set()
    for sub in sub_cache.values():
        if sub.get("accepted"):
            total_accepted += 1
            if sub.get("date"):
                daily_accepted[sub["date"]] += 1
            if sub.get("problem"):
                unique_solved.add(sub["problem"])

    bucket_order = ["<1000", "1000-1199", "1200-1399", "1400-1599", "1600-1799", "1800+"]
    rating_dist = {b: 0 for b in bucket_order}
    for code in unique_solved:
        r = prob_ratings.get(code)
        if r is not None:
            rating_dist[bucket_cc_rating(r)] += 1

    # Drop leading/trailing empty buckets if desired, or keep clean non-zero buckets
    rating_dist = {k: v for k, v in rating_dist.items() if v > 0}

    meta = {
        "handle": handle,
        "url": url,
        "rating": int(rating_match.group(1)) if rating_match else None,
        "maxRating": int(max_rating_match.group(1)) if max_rating_match else None,
        "stars": stars,
        "solved": int(solved_match.group(1)) if solved_match else len(unique_solved),
        "totalSubmissions": sum(counts.values()),
        "totalAccepted": total_accepted,
        "ratingDist": rating_dist,
    }
    return dict(sorted(counts.items())), dict(sorted(daily_accepted.items())), meta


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

    cf_data, cf_acc, cf_meta = None, None, None
    cc_data, cc_acc, cc_meta = None, None, None
    errors = []

    try:
        cf_data, cf_acc, cf_meta = fetch_codeforces(CF_HANDLE)
        print(
            f"[OK] Codeforces: {sum(cf_data.values())} submissions "
            f"({cf_meta['totalAccepted']} correct), {cf_meta['solved']} solved"
        )
    except Exception as exc:
        errors.append(f"Codeforces: {exc}")
        print(f"[WARN] Codeforces fetch failed: {exc}", file=sys.stderr)
        prev_cf = prev_platforms.get("codeforces", {})
        if prev_cf:
            cf_data = prev_cf.get("daily", {})
            cf_acc = prev_cf.get("dailyAccepted", {})
            cf_meta = {k: v for k, v in prev_cf.items() if k not in ("daily", "dailyAccepted")}

    try:
        cc_data, cc_acc, cc_meta = fetch_codechef(CC_HANDLE)
        print(
            f"[OK] CodeChef:   {sum(cc_data.values())} submissions "
            f"({cc_meta['totalAccepted']} correct), {cc_meta['solved']} solved"
        )
    except Exception as exc:
        errors.append(f"CodeChef: {exc}")
        print(f"[WARN] CodeChef fetch failed: {exc}", file=sys.stderr)
        prev_cc = prev_platforms.get("codechef", {})
        if prev_cc:
            cc_data = prev_cc.get("daily", {})
            cc_acc = prev_cc.get("dailyAccepted", {})
            cc_meta = {k: v for k, v in prev_cc.items() if k not in ("daily", "dailyAccepted")}

    if cf_data is None and cc_data is None:
        print("[ERROR] Both fetches failed and no previous data exists.", file=sys.stderr)
        return 1

    output = {
        "updatedAt": datetime.now(IST).isoformat(timespec="seconds"),
        "platforms": {
            "codeforces": {
                **(cf_meta or {"handle": CF_HANDLE, "url": f"https://codeforces.com/profile/{CF_HANDLE}"}),
                "daily": cf_data or {},
                "dailyAccepted": cf_acc or {},
            },
            "codechef": {
                **(cc_meta or {"handle": CC_HANDLE, "url": f"https://www.codechef.com/users/{CC_HANDLE}"}),
                "daily": cc_data or {},
                "dailyAccepted": cc_acc or {},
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
