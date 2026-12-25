/**
 * heatmap.js
 * Renders a minimal Bauhaus-styled combined Codeforces + CodeChef contribution heatmap,
 * accepted vs total submission stats, and separate rating distribution bar charts.
 */
(function () {
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

    function toISTDateKey(dateObj) {
        const ist = new Date(dateObj.getTime() + IST_OFFSET_MS);
        const y = ist.getUTCFullYear();
        const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
        const d = String(ist.getUTCDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    function fromDateKey(key) {
        const [y, m, d] = key.split("-").map(Number);
        return new Date(Date.UTC(y, m - 1, d));
    }

    function addDays(utcDate, days) {
        const d = new Date(utcDate.getTime());
        d.setUTCDate(d.getUTCDate() + days);
        return d;
    }

    function formatDateLabel(utcDate) {
        return `${utcDate.getUTCDate()} ${MONTHS[utcDate.getUTCMonth()]} ${utcDate.getUTCFullYear()}`;
    }

    function getLevel(count) {
        if (!count || count <= 0) return 0;
        if (count <= 2) return 1;
        if (count <= 6) return 2;
        if (count <= 14) return 3;
        return 4;
    }

    function pickCount(cfMap, ccMap, key, mode) {
        const cf = cfMap[key] || 0;
        const cc = ccMap[key] || 0;
        return mode === "cf" ? cf : mode === "cc" ? cc : cf + cc;
    }

    function computeStats(cfDaily, ccDaily, cfAcc, ccAcc, mode, todayUtc, startUtc) {
        let total = 0;
        let correct = 0;
        let activeDays = 0;
        let maxStreak = 0;
        let running = 0;

        for (let d = new Date(startUtc); d <= todayUtc; d = addDays(d, 1)) {
            const key = d.toISOString().slice(0, 10);
            const val = pickCount(cfDaily, ccDaily, key, mode);
            const acc = pickCount(cfAcc, ccAcc, key, mode);

            total += val;
            correct += acc;
            if (val > 0) {
                activeDays++;
                running++;
                if (running > maxStreak) maxStreak = running;
            } else {
                running = 0;
            }
        }

        let currentStreak = 0;
        let cursor = new Date(todayUtc);
        const todayKey = cursor.toISOString().slice(0, 10);
        if (pickCount(cfDaily, ccDaily, todayKey, mode) === 0) {
            cursor = addDays(cursor, -1);
        }
        while (cursor >= startUtc) {
            const key = cursor.toISOString().slice(0, 10);
            if (pickCount(cfDaily, ccDaily, key, mode) > 0) {
                currentStreak++;
                cursor = addDays(cursor, -1);
            } else {
                break;
            }
        }

        return { total, correct, activeDays, maxStreak, currentStreak };
    }

    function renderRatingChart(title, subtitle, dist, themeClass) {
        const entries = Object.entries(dist || {});
        if (!entries.length) {
            return `
                <div class="cp-chart-card ${themeClass}">
                    <div class="cp-chart-head">
                        <span class="cp-chart-title">${title}</span>
                        <span class="cp-chart-sub">${subtitle}</span>
                    </div>
                    <p class="cp-chart-empty">No rating data yet.</p>
                </div>
            `;
        }

        const maxVal = Math.max(...entries.map(([, v]) => v), 1);

        return `
            <div class="cp-chart-card ${themeClass}">
                <div class="cp-chart-head">
                    <span class="cp-chart-title">${title}</span>
                    <span class="cp-chart-sub">${subtitle}</span>
                </div>
                <div class="cp-bars" role="img" aria-label="${title} problem rating distribution">
                    ${entries
                        .map(([label, count]) => {
                            const pct = Math.max(4, Math.round((count / maxVal) * 100));
                            return `
                                <div class="cp-bar-col" data-tip="${label}: ${count} solved">
                                    <span class="cp-bar-val">${count}</span>
                                    <div class="cp-bar-track">
                                        <div class="cp-bar-fill" style="height:${pct}%"></div>
                                    </div>
                                    <span class="cp-bar-lbl">${label}</span>
                                </div>
                            `;
                        })
                        .join("")}
                </div>
            </div>
        `;
    }

    function initHeatmap() {
        const root = document.getElementById("cp-heatmap-section");
        const data = window.CP_HEATMAP_DATA;
        if (!root || !data || !data.platforms) return;

        let mode = "all"; // "all" | "cf" | "cc"

        const tooltip = document.createElement("div");
        tooltip.className = "cp-tooltip";
        tooltip.setAttribute("role", "status");
        document.body.appendChild(tooltip);

        function showTooltip(e, text) {
            tooltip.textContent = text;
            tooltip.style.opacity = "1";
            const rect = e.target.getBoundingClientRect();
            const left = Math.min(
                window.innerWidth - tooltip.offsetWidth - 12,
                Math.max(12, rect.left + rect.width / 2 - tooltip.offsetWidth / 2)
            );
            const top = Math.max(8, rect.top - tooltip.offsetHeight - 8);
            tooltip.style.left = `${left + window.scrollX}px`;
            tooltip.style.top = `${top + window.scrollY}px`;
        }

        function hideTooltip() {
            tooltip.style.opacity = "0";
        }

        function render() {
            const cfMeta = data.platforms.codeforces || {};
            const ccMeta = data.platforms.codechef || {};
            const cfDaily = cfMeta.daily || {};
            const ccDaily = ccMeta.daily || {};
            const cfAcc = cfMeta.dailyAccepted || {};
            const ccAcc = ccMeta.dailyAccepted || {};

            const todayKey = toISTDateKey(new Date());
            const todayUtc = fromDateKey(todayKey);
            const endDayOfWeek = todayUtc.getUTCDay();
            const startUtc = addDays(todayUtc, -(52 * 7 + endDayOfWeek));

            const stats = computeStats(cfDaily, ccDaily, cfAcc, ccAcc, mode, todayUtc, addDays(todayUtc, -364));

            // All-time total vs correct submissions for the active filter
            const allTimeSubs =
                mode === "cf" ? (cfMeta.totalSubmissions || 0) :
                mode === "cc" ? (ccMeta.totalSubmissions || 0) :
                (cfMeta.totalSubmissions || 0) + (ccMeta.totalSubmissions || 0);
            const allTimeAcc =
                mode === "cf" ? (cfMeta.totalAccepted || 0) :
                mode === "cc" ? (ccMeta.totalAccepted || 0) :
                (cfMeta.totalAccepted || 0) + (ccMeta.totalAccepted || 0);

            const cfLink = cfMeta.url || "https://codeforces.com/profile/dragonfly_44";
            const ccLink = ccMeta.url || "https://www.codechef.com/users/dragonfly_44";
            const cfLabel = cfMeta.rating ? `CF ${cfMeta.rating}` : "CF";
            const ccLabel = ccMeta.rating
                ? `CC ${ccMeta.rating}${ccMeta.stars ? ` &middot; ${ccMeta.stars}&#9733;` : ""}`
                : "CC";

            const weeks = [];
            const monthPositions = [];
            let lastMonth = -1;

            let cur = new Date(startUtc);
            for (let w = 0; w < 53; w++) {
                const days = [];
                for (let dow = 0; dow < 7; dow++) {
                    if (cur <= todayUtc) {
                        const key = cur.toISOString().slice(0, 10);
                        const cf = cfDaily[key] || 0;
                        const cc = ccDaily[key] || 0;
                        const cfOk = cfAcc[key] || 0;
                        const ccOk = ccAcc[key] || 0;
                        const count = mode === "cf" ? cf : mode === "cc" ? cc : cf + cc;
                        const okCount = mode === "cf" ? cfOk : mode === "cc" ? ccOk : cfOk + ccOk;
                        days.push({ date: new Date(cur), key, count, okCount, cf, cc });

                        if (dow === 0) {
                            const m = cur.getUTCMonth();
                            if (m !== lastMonth) {
                                monthPositions.push({ week: w, label: MONTHS[m] });
                                lastMonth = m;
                            }
                        }
                    } else {
                        days.push(null);
                    }
                    cur = addDays(cur, 1);
                }
                weeks.push(days);
            }

            if (monthPositions.length >= 2 && monthPositions[1].week - monthPositions[0].week < 3) {
                monthPositions.shift();
            }

            const updatedDate = data.updatedAt ? data.updatedAt.slice(0, 10) : "";

            const cfChartSub = `${cfMeta.solved || 0} solved &middot; ${cfMeta.totalAccepted || 0}/${cfMeta.totalSubmissions || 0} AC`;
            const ccChartSub = `${ccMeta.solved || 0} solved &middot; ${ccMeta.totalAccepted || 0}/${ccMeta.totalSubmissions || 0} AC`;

            root.innerHTML = `
                <div class="cp-head">
                    <h2>CP Activity</h2>
                    <div class="cp-profiles">
                        <a class="cp-badge cp-badge-cf" href="${cfLink}" target="_blank" rel="noopener">${cfLabel}</a>
                        <a class="cp-badge cp-badge-cc" href="${ccLink}" target="_blank" rel="noopener">${ccLabel}</a>
                    </div>
                </div>

                <div class="cp-toolbar">
                    <div class="cp-tabs" role="tablist" aria-label="Platform filter">
                        <button type="button" class="cp-tab ${mode === "all" ? "active" : ""}" data-mode="all">Combined</button>
                        <button type="button" class="cp-tab ${mode === "cf" ? "active" : ""}" data-mode="cf">Codeforces</button>
                        <button type="button" class="cp-tab ${mode === "cc" ? "active" : ""}" data-mode="cc">CodeChef</button>
                    </div>
                    <div class="cp-stats">
                        <span><strong>${stats.total}</strong> submissions (<strong>${stats.correct}</strong> correct, 1y)</span>
                        <span><strong>${allTimeSubs}</strong> all-time (<strong>${allTimeAcc}</strong> AC)</span>
                        <span><strong>${stats.activeDays}</strong> active days</span>
                        <span><strong>${stats.currentStreak}d</strong> streak</span>
                        <span><strong>${stats.maxStreak}d</strong> max</span>
                    </div>
                </div>

                <div class="cp-scroll">
                    <div class="cp-cal cp-theme-${mode}">
                        <div class="cp-months">
                            ${monthPositions
                                .map((m) => `<span style="grid-column-start:${m.week + 1}">${m.label}</span>`)
                                .join("")}
                        </div>
                        <div class="cp-grid-wrap">
                            <div class="cp-days" aria-hidden="true">
                                <span></span>
                                <span>Mon</span>
                                <span></span>
                                <span>Wed</span>
                                <span></span>
                                <span>Fri</span>
                                <span></span>
                            </div>
                            <div class="cp-weeks" role="grid" aria-label="Daily coding submissions heatmap">
                                ${weeks
                                    .map(
                                        (col) =>
                                            `<div class="cp-col">${col
                                                .map((cell) => {
                                                    if (!cell) return `<span class="cp-cell cp-empty"></span>`;
                                                    const lvl = getLevel(cell.count);
                                                    const noun = cell.count === 1 ? "submission" : "submissions";
                                                    const accPart = cell.count > 0 ? ` · ${cell.okCount} correct` : "";
                                                    const detail =
                                                        mode === "all" && cell.count > 0
                                                            ? ` (CF: ${cell.cf}, CC: ${cell.cc})`
                                                            : "";
                                                    const tip = `${formatDateLabel(cell.date)}: ${cell.count} ${noun}${accPart}${detail}`;
                                                    return `<span class="cp-cell cp-l${lvl}" data-tip="${tip}"></span>`;
                                                })
                                                .join("")}</div>`
                                    )
                                    .join("")}
                            </div>
                        </div>
                    </div>
                </div>

                <div class="cp-foot">
                    <span class="cp-updated">${updatedDate ? `Synced ${updatedDate}` : ""}</span>
                    <div class="cp-legend cp-theme-${mode}" aria-hidden="true">
                        <span>Less</span>
                        <span class="cp-cell cp-l0"></span>
                        <span class="cp-cell cp-l1"></span>
                        <span class="cp-cell cp-l2"></span>
                        <span class="cp-cell cp-l3"></span>
                        <span class="cp-cell cp-l4"></span>
                        <span>More</span>
                    </div>
                </div>

                <div class="cp-charts">
                    ${renderRatingChart("Codeforces · Rating Distribution", cfChartSub, cfMeta.ratingDist, "cp-chart-cf")}
                    ${renderRatingChart("CodeChef · Rating Distribution", ccChartSub, ccMeta.ratingDist, "cp-chart-cc")}
                </div>
            `;

            root.querySelectorAll(".cp-tab").forEach((btn) => {
                btn.addEventListener("click", () => {
                    mode = btn.dataset.mode;
                    hideTooltip();
                    render();
                });
            });

            root.querySelectorAll("[data-tip]").forEach((el) => {
                el.addEventListener("mouseenter", (e) => showTooltip(e, el.dataset.tip));
                el.addEventListener("mouseleave", hideTooltip);
                el.addEventListener("click", (e) => showTooltip(e, el.dataset.tip));
            });
        }

        render();

        // Live Codeforces refresh when served over HTTP(S)
        if (window.location.protocol.startsWith("http") && data.platforms.codeforces?.handle) {
            const handle = encodeURIComponent(data.platforms.codeforces.handle);
            fetch(`https://codeforces.com/api/user.status?handle=${handle}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((res) => {
                    if (!res || res.status !== "OK" || !Array.isArray(res.result)) return;
                    const fresh = {};
                    const freshAcc = {};
                    const solvedMap = {};
                    let accTotal = 0;

                    for (const sub of res.result) {
                        if (!sub.creationTimeSeconds) continue;
                        const key = toISTDateKey(new Date(sub.creationTimeSeconds * 1000));
                        fresh[key] = (fresh[key] || 0) + 1;
                        if (sub.verdict === "OK") {
                            freshAcc[key] = (freshAcc[key] || 0) + 1;
                            accTotal++;
                            const p = sub.problem || {};
                            const pid = `${p.contestId || ""}${p.index || ""}:${p.name || ""}`;
                            if (!(pid in solvedMap)) solvedMap[pid] = p.rating ?? null;
                        }
                    }

                    const dist = {};
                    Object.values(solvedMap).forEach((r) => {
                        if (r != null) dist[String(r)] = (dist[String(r)] || 0) + 1;
                    });
                    const sortedDist = {};
                    Object.keys(dist)
                        .sort((a, b) => Number(a) - Number(b))
                        .forEach((k) => { sortedDist[k] = dist[k]; });

                    data.platforms.codeforces.daily = fresh;
                    data.platforms.codeforces.dailyAccepted = freshAcc;
                    data.platforms.codeforces.totalSubmissions = res.result.length;
                    data.platforms.codeforces.totalAccepted = accTotal;
                    data.platforms.codeforces.solved = Object.keys(solvedMap).length;
                    data.platforms.codeforces.ratingDist = sortedDist;
                    data.updatedAt = toISTDateKey(new Date());
                    render();
                })
                .catch(() => {});
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initHeatmap);
    } else {
        initHeatmap();
    }
})();
