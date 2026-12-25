/**
 * heatmap.js
 * Renders a minimal Bauhaus-styled combined Codeforces + CodeChef contribution heatmap.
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

    function computeStats(cfDaily, ccDaily, mode, todayUtc, startUtc) {
        let total = 0;
        let activeDays = 0;
        let maxStreak = 0;
        let running = 0;

        for (let d = new Date(startUtc); d <= todayUtc; d = addDays(d, 1)) {
            const key = d.toISOString().slice(0, 10);
            const cf = cfDaily[key] || 0;
            const cc = ccDaily[key] || 0;
            const val = mode === "cf" ? cf : mode === "cc" ? cc : cf + cc;

            total += val;
            if (val > 0) {
                activeDays++;
                running++;
                if (running > maxStreak) maxStreak = running;
            } else {
                running = 0;
            }
        }

        // Current streak (counting backwards from today, or yesterday if 0 today)
        let currentStreak = 0;
        let cursor = new Date(todayUtc);
        const todayKey = cursor.toISOString().slice(0, 10);
        const todayVal =
            mode === "cf" ? (cfDaily[todayKey] || 0) :
            mode === "cc" ? (ccDaily[todayKey] || 0) :
            (cfDaily[todayKey] || 0) + (ccDaily[todayKey] || 0);

        if (todayVal === 0) {
            cursor = addDays(cursor, -1);
        }
        while (cursor >= startUtc) {
            const key = cursor.toISOString().slice(0, 10);
            const val =
                mode === "cf" ? (cfDaily[key] || 0) :
                mode === "cc" ? (ccDaily[key] || 0) :
                (cfDaily[key] || 0) + (ccDaily[key] || 0);
            if (val > 0) {
                currentStreak++;
                cursor = addDays(cursor, -1);
            } else {
                break;
            }
        }

        return { total, activeDays, maxStreak, currentStreak };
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

            const todayKey = toISTDateKey(new Date());
            const todayUtc = fromDateKey(todayKey);
            // 52 full weeks + current week (Sunday-Saturday)
            const endDayOfWeek = todayUtc.getUTCDay(); // 0=Sun..6=Sat
            const startUtc = addDays(todayUtc, -(52 * 7 + endDayOfWeek));

            const stats = computeStats(cfDaily, ccDaily, mode, todayUtc, addDays(todayUtc, -364));

            const cfLink = cfMeta.url || "https://codeforces.com/profile/dragonfly_44";
            const ccLink = ccMeta.url || "https://www.codechef.com/users/dragonfly_44";
            const cfLabel = cfMeta.rating ? `CF ${cfMeta.rating}` : "CF";
            const ccLabel = ccMeta.rating
                ? `CC ${ccMeta.rating}${ccMeta.stars ? ` &middot; ${ccMeta.stars}&#9733;` : ""}`
                : "CC";

            // Build week columns and month labels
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
                        const count = mode === "cf" ? cf : mode === "cc" ? cc : cf + cc;
                        days.push({ date: new Date(cur), key, count, cf, cc });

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

            // Avoid overlapping first month label if second month starts right at week 1
            if (monthPositions.length >= 2 && monthPositions[1].week - monthPositions[0].week < 3) {
                monthPositions.shift();
            }

            const updatedDate = data.updatedAt ? data.updatedAt.slice(0, 10) : "";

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
                        <span><strong>${stats.total}</strong> submissions (1y)</span>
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
                                                    const detail =
                                                        mode === "all" && cell.count > 0
                                                            ? ` (CF: ${cell.cf}, CC: ${cell.cc})`
                                                            : "";
                                                    const tip = `${formatDateLabel(cell.date)}: ${cell.count} ${noun}${detail}`;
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
            `;

            root.querySelectorAll(".cp-tab").forEach((btn) => {
                btn.addEventListener("click", () => {
                    mode = btn.dataset.mode;
                    hideTooltip();
                    render();
                });
            });

            root.querySelectorAll(".cp-cell[data-tip]").forEach((cell) => {
                cell.addEventListener("mouseenter", (e) => showTooltip(e, cell.dataset.tip));
                cell.addEventListener("mouseleave", hideTooltip);
                cell.addEventListener("click", (e) => showTooltip(e, cell.dataset.tip));
            });
        }

        render();

        // Optional live Codeforces refresh when hosted over HTTP(S)
        if (window.location.protocol.startsWith("http") && data.platforms.codeforces?.handle) {
            const handle = encodeURIComponent(data.platforms.codeforces.handle);
            fetch(`https://codeforces.com/api/user.status?handle=${handle}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((res) => {
                    if (!res || res.status !== "OK" || !Array.isArray(res.result)) return;
                    const fresh = {};
                    for (const sub of res.result) {
                        if (!sub.creationTimeSeconds) continue;
                        const key = toISTDateKey(new Date(sub.creationTimeSeconds * 1000));
                        fresh[key] = (fresh[key] || 0) + 1;
                    }
                    data.platforms.codeforces.daily = fresh;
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
