/* ==========================================================================
   IPO Pulse — 100% Pure HTML/CSS/JS Controller
   - Client-side RHP/DRHP PDF Summarizer using PDF.js (zero server required)
   - Auto-loads real snapshot from ./ipos-data.json (40 live + 150 past IPOs)
   - Optionally calls /api/live-gmp ONLY for CORS-free live InvestorGain refresh
   - Full IPO Premium suite: GMP, Kostak, Sauda, HNI Cost, STCG/LTCG Tax,
     Family Allotment Odds, Watchlist, Search, Dark Mode, Print/PDF
   ========================================================================== */

(() => {
    const state = {
        liveIpos: [],
        pastIpos: [],
        sampleRhp: null,
        dataSource: "Snapshot (ipos-data.json)",
        generatedAt: "",
        lastSummary: null,
        activeCatTab: "All",
        watchlist: new Set(),
    };

    try {
        state.watchlist = new Set(JSON.parse(localStorage.getItem("ipopulse_watchlist") || "[]"));
    } catch {}

    const saveWatchlist = () => {
        try { localStorage.setItem("ipopulse_watchlist", JSON.stringify([...state.watchlist])); } catch {}
    };

    const fmtINR = (val, decimals = 0) => {
        const n = Number(val || 0);
        const abs = Math.abs(n);
        const formatted = abs.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
        return `${n < 0 ? "-" : ""}₹${formatted}`;
    };

    const escapeHtml = (text) => {
        const d = document.createElement("div");
        d.textContent = text == null ? "" : String(text);
        return d.innerHTML;
    };

    const showToast = (msg) => {
        const wrap = document.getElementById("toastContainer");
        if (!wrap) return;
        const el = document.createElement("div");
        el.className = "toast";
        el.textContent = msg;
        wrap.appendChild(el);
        setTimeout(() => {
            el.style.opacity = "0";
            el.style.transition = "opacity 0.25s ease";
            setTimeout(() => el.remove(), 260);
        }, 2800);
    };

    // ----------------------------------------------------------------------
    // Theme Toggle
    // ----------------------------------------------------------------------
    const applyTheme = (theme) => {
        document.body.dataset.theme = theme;
        const lbl = document.getElementById("themeToggleLabel");
        if (lbl) lbl.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
        try { localStorage.setItem("ipopulse_theme", theme); } catch {}
    };
    const savedTheme = (() => {
        try { return localStorage.getItem("ipopulse_theme") || "light"; } catch { return "light"; }
    })();
    applyTheme(savedTheme);
    document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
        applyTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
    });

    // ----------------------------------------------------------------------
    // Calculator Elements
    // ----------------------------------------------------------------------
    const elPrice = document.getElementById("calcPrice");
    const elLotSize = document.getElementById("calcLotSize");
    const elLots = document.getElementById("calcLots");
    const elGmp = document.getElementById("calcGmp");
    const elSlider = document.getElementById("calcGmpSlider");
    const elKostak = document.getElementById("calcKostak");
    const elSauda = document.getElementById("calcSauda");
    const elHniToggle = document.getElementById("hniToggle");
    const elHniRate = document.getElementById("hniRate");
    const elHniDays = document.getElementById("hniDays");
    const elTaxToggle = document.getElementById("taxToggle");
    const elTaxType = document.getElementById("taxType");
    const elBrokerage = document.getElementById("calcBrokerage");
    const elAllotSub = document.getElementById("allotSub");
    const elAllotApps = document.getElementById("allotApps");

    const syncSliderRange = (price, currentGmp = null) => {
        const p = Math.max(10, Number(price || 100));
        let minVal = Math.round(-0.5 * p);
        let maxVal = Math.round(1.0 * p);
        if (currentGmp !== null && !Number.isNaN(currentGmp)) {
            minVal = Math.min(minVal, Math.floor(currentGmp - 10));
            maxVal = Math.max(maxVal, Math.ceil(currentGmp + 10));
        }
        elSlider.min = String(minVal);
        elSlider.max = String(maxVal);
    };

    const updateCalculator = () => {
        const issuePrice = Math.max(0.01, Number(elPrice.value) || 0.01);
        const lotSize = Math.max(1, Math.floor(Number(elLotSize.value) || 1));
        const lots = Math.max(1, Math.floor(Number(elLots.value) || 1));
        const gmp = Number(elGmp.value) || 0;
        const kostak = Math.max(0, Number(elKostak.value) || 0);
        const sauda = Math.max(0, Number(elSauda.value) || 0);
        const hniOn = Boolean(elHniToggle.checked);
        const hniRate = Math.max(0, Number(elHniRate.value) || 0);
        const hniDays = Math.max(0, Math.floor(Number(elHniDays.value) || 0));
        const taxOn = Boolean(elTaxToggle.checked);
        const taxRate = Math.max(0, Number(elTaxType.value) || 0);
        const brokerage = Math.max(0, Number(elBrokerage.value) || 0);

        const totalShares = lotSize * lots;
        const investment = issuePrice * totalShares;
        const estListing = issuePrice + gmp;
        const gainPct = (gmp / issuePrice) * 100;
        const profitPerLot = gmp * lotSize;
        const estProfit = gmp * totalShares;

        const fundingCost = hniOn ? investment * (hniRate / 100) * (hniDays / 365) : 0;
        const sellValue = Math.max(0, estListing * totalShares);
        const sttBrok = taxOn ? (sellValue * 0.001) + brokerage : 0;
        const preTaxNet = estProfit - fundingCost - sttBrok;
        const estTax = (taxOn && preTaxNet > 0) ? preTaxNet * (taxRate / 100) : 0;
        const netProfit = preTaxNet - estTax;
        const totalCharges = fundingCost + sttBrok + estTax;
        const breakeven = issuePrice + ((fundingCost + sttBrok) / totalShares);

        let sentiment = "Flat / Neutral";
        let sentCls = "neutral";
        if (gainPct >= 30) { sentiment = "Strong Positive"; sentCls = "strong"; }
        else if (gainPct >= 12) { sentiment = "Moderate Positive"; sentCls = "positive"; }
        else if (gainPct <= -2) { sentiment = "Possible Discount"; sentCls = "negative"; }

        document.getElementById("outListingPrice").textContent = fmtINR(estListing, 2);
        const gainBadge = document.getElementById("outGainPct");
        gainBadge.textContent = `${gainPct > 0 ? "+" : ""}${gainPct.toFixed(2)}%`;
        gainBadge.className = `gain-badge ${sentCls}`;

        const sentBadge = document.getElementById("outSentiment");
        sentBadge.textContent = sentiment;
        sentBadge.className = `sentiment-badge ${sentCls}`;

        document.getElementById("outInvestment").textContent = fmtINR(investment, 0);
        document.getElementById("outShares").textContent = `${totalShares.toLocaleString("en-IN")} shares (${lots} lot${lots > 1 ? "s" : ""})`;

        const profEl = document.getElementById("outProfit");
        profEl.textContent = `${estProfit > 0 ? "+" : ""}${fmtINR(estProfit, 0)}`;
        profEl.className = estProfit > 0 ? "text-gain" : (estProfit < 0 ? "text-loss" : "");
        document.getElementById("outProfitLot").textContent = `${profitPerLot > 0 ? "+" : ""}${fmtINR(profitPerLot, 0)} / lot`;

        document.getElementById("outChargesTax").textContent = fmtINR(totalCharges, 0);
        const parts = [];
        if (hniOn) parts.push(`HNI ${fmtINR(fundingCost, 0)}`);
        if (taxOn) parts.push(`STT+Brok ${fmtINR(sttBrok, 0)} · Tax ${fmtINR(estTax, 0)}`);
        document.getElementById("outChargesDetail").textContent = parts.length ? parts.join(" · ") : "No extra charges enabled";

        const npEl = document.getElementById("outNetProfit");
        npEl.textContent = `${netProfit > 0 ? "+" : ""}${fmtINR(netProfit, 0)}`;
        npEl.className = netProfit > 0 ? "text-gain" : (netProfit < 0 ? "text-loss" : "");
        document.getElementById("outBreakeven").textContent = `Break-even ${fmtINR(breakeven, 2)}`;

        document.getElementById("hniFields").hidden = !hniOn;
        document.getElementById("taxFields").hidden = !taxOn;

        // Kostak & Subject to Sauda
        document.getElementById("outKostak").textContent = fmtINR(kostak, 0);
        document.getElementById("outSauda").textContent = fmtINR(sauda, 0);
        const verdictEl = document.getElementById("outKostakVerdict");
        const diffEl = document.getElementById("outKostakDiff");
        if (sauda > 0) {
            const diff = profitPerLot - sauda;
            verdictEl.textContent = diff >= 0 ? "Hold for Listing" : "Sauda Higher";
            verdictEl.className = diff >= 0 ? "text-gain" : "text-loss";
            diffEl.textContent = diff >= 0 ? `+${fmtINR(diff, 0)} more than Sauda` : `Sauda leads by ${fmtINR(Math.abs(diff), 0)}/lot`;
        } else if (kostak > 0) {
            verdictEl.textContent = profitPerLot >= kostak ? "Listing Upside" : "Kostak Safer";
            verdictEl.className = profitPerLot >= kostak ? "text-gain" : "text-loss";
            diffEl.textContent = `vs. ${fmtINR(kostak, 0)} Kostak`;
        } else {
            verdictEl.textContent = sentiment;
            verdictEl.className = gainPct >= 0 ? "text-gain" : "text-loss";
            diffEl.textContent = "Enter Kostak/Sauda to compare";
        }

        // Comparison bars
        const maxBar = Math.max(issuePrice, estListing, 1);
        document.getElementById("barIssue").style.width = `${Math.max(4, (issuePrice / maxBar) * 100)}%`;
        document.getElementById("barListing").style.width = `${Math.max(4, (Math.max(0, estListing) / maxBar) * 100)}%`;
        document.getElementById("barListing").style.background = gmp < 0 ? "var(--loss)" : "var(--gain)";
        document.getElementById("lblBarIssue").textContent = fmtINR(issuePrice, 2);
        document.getElementById("lblBarListing").textContent = fmtINR(estListing, 2);

        // Scenario matrix
        const scenarios = [
            { label: "Discount (−20%)", pct: -20 },
            { label: "Flat (0%)", pct: 0 },
            { label: "Current GMP", pct: gainPct, highlight: true },
            { label: "Strong (+30%)", pct: 30 },
            { label: "Bumper (+60%)", pct: 60 },
            { label: "Multibagger (+100%)", pct: 100 },
        ];
        document.getElementById("scenarioTableBody").innerHTML = scenarios.map(s => {
            const sgmp = (issuePrice * s.pct) / 100;
            const sPrice = issuePrice + sgmp;
            const sProf = sgmp * totalShares;
            const cls = sProf > 0 ? "text-gain" : (sProf < 0 ? "text-loss" : "");
            return `
                <tr style="${s.highlight ? "background: var(--accent-soft); font-weight:700;" : ""}">
                    <td>${escapeHtml(s.label)}</td>
                    <td class="num">${sgmp > 0 ? "+" : ""}${fmtINR(sgmp, 1)}</td>
                    <td class="num">${fmtINR(sPrice, 2)}</td>
                    <td class="num ${cls}">${s.pct > 0 ? "+" : ""}${s.pct.toFixed(1)}%</td>
                    <td class="num ${cls}">${sProf > 0 ? "+" : ""}${fmtINR(sProf, 0)}</td>
                </tr>
            `;
        }).join("");
    };

    const updateAllotment = () => {
        const sub = Math.max(0.1, Number(elAllotSub.value) || 1);
        const apps = Math.max(1, Math.min(50, Math.floor(Number(elAllotApps.value) || 1)));
        const pSingle = sub <= 1 ? 1 : (1 / sub);
        const pAtLeastOne = 1 - Math.pow(1 - pSingle, apps);
        const expLots = pSingle * apps;

        document.getElementById("outSingleChance").textContent = `${(pSingle * 100).toFixed(2)}%`;
        document.getElementById("outOneInX").textContent = sub <= 1 ? "Guaranteed (≤1x)" : `~1 in ${sub.toFixed(1)} apps`;
        document.getElementById("outFamilyChance").textContent = `${(pAtLeastOne * 100).toFixed(2)}%`;
        document.getElementById("outExpectedLots").textContent = `Expected: ${expLots.toFixed(2)} lots`;
        document.getElementById("allotBar").style.width = `${Math.min(100, Math.max(3, pAtLeastOne * 100))}%`;
    };

    // ----------------------------------------------------------------------
    // Pure JS Name Matcher & Local + Optional Live Lookup
    // ----------------------------------------------------------------------
    const STOP_WORDS = new Set(["limited", "ltd", "india", "private", "pvt", "ipo", "sme", "nse", "bse", "the", "of", "and", "company"]);
    const scoreName = (query, candidate) => {
        const q = String(query || "").toLowerCase().replace(/\s+/g, " ").trim();
        const c = String(candidate || "").toLowerCase().replace(/\s+/g, " ").trim();
        if (!q || !c) return 0;
        if (q === c) return 1.0;
        if (q.includes(c) || c.includes(q)) return 0.92;
        const tok = (s) => new Set((s.match(/[a-z0-9]+/g) || []).filter(w => w.length >= 2 && !STOP_WORDS.has(w)));
        const qt = tok(q);
        const ct = tok(c);
        if (!qt.size || !ct.size) return 0;
        let inter = 0;
        qt.forEach(w => { if (ct.has(w)) inter++; });
        return inter ? inter / Math.min(qt.size, ct.size) : 0;
    };

    const searchLocalPool = (query) => {
        const merged = new Map();
        const all = [...state.liveIpos, ...state.pastIpos];
        all.forEach(item => {
            const key = String(item.name || "").toLowerCase().trim();
            if (!merged.has(key)) {
                merged.set(key, { ...item });
            } else {
                const ex = merged.get(key);
                if (item.actual_listing_price != null && ex.actual_listing_price == null) {
                    Object.assign(ex, {
                        actual_listing_price: item.actual_listing_price,
                        actual_listing_gain_pct: item.actual_listing_gain_pct,
                        ltp: item.ltp,
                        ltp_gain_pct: item.ltp_gain_pct,
                        symbol: item.symbol || ex.symbol,
                        status: "Listed",
                        is_past: true,
                    });
                }
                if (!ex.lot_size && item.lot_size) ex.lot_size = item.lot_size;
            }
        });
        const scored = [];
        merged.forEach(item => {
            const s = scoreName(query, item.name);
            if (s >= 0.5) scored.push({ s, pastRank: item.is_past ? 1 : 0, item });
        });
        scored.sort((a, b) => (b.s - a.s) || (a.pastRank - b.pastRank));
        if (!scored.length || scored[0].s < 0.6) return { found: false, matches: [] };
        const best = scored[0].item;
        const gmp = Number(best.gmp || 0);
        const price = Number(best.price_high || 0);
        best.est_listing_price = price + gmp;
        best.gain_pct = price > 0 ? (gmp / price) * 100 : 0;
        return {
            found: true,
            is_past: Boolean(best.is_past || best.status === "Listed"),
            ipo: best,
            matches: scored.slice(0, 5).map(x => ({ name: x.item.name, status: x.item.status })),
        };
    };

    const runLiveLookup = async (overrideName = null) => {
        const inputEl = document.getElementById("liveLookupInput");
        const q = (overrideName !== null ? overrideName : (inputEl?.value || "")).trim();
        if (overrideName !== null && inputEl) inputEl.value = overrideName;
        if (!q) {
            showToast("Type any live or past IPO name.");
            return;
        }
        const btn = document.getElementById("liveLookupBtn");
        const card = document.getElementById("lookupResultCard");
        btn.disabled = true;
        btn.textContent = "Checking...";
        try {
            // Try optional CORS-free live endpoint first, then seamlessly fall back to local ipos-data.json!
            let data = null;
            try {
                const res = await fetch(`/api/live-gmp?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(4500) });
                if (res.ok) {
                    const j = await res.json();
                    if (j && j.found) data = j;
                }
            } catch {
                // Static hosting / offline — pure JS fallback
            }
            if (!data) data = searchLocalPool(q);

            if (!data.found) {
                card.hidden = false;
                card.className = "lookup-result-card is-past";
                card.innerHTML = `<strong>No match found</strong> — No live or past IPO found for "${escapeHtml(q)}". Try a shorter keyword like "Carlsberg", "Supreet", or "Svatantra".`;
                return;
            }

            const ipo = data.ipo;
            const isPast = Boolean(data.is_past || ipo.status === "Listed");
            const gmpVal = Number(ipo.gmp || 0);
            const gmpPct = Number(ipo.gain_pct ?? (ipo.price_high > 0 ? (gmpVal / ipo.price_high) * 100 : 0));
            const gmpCls = gmpVal > 0 ? "text-gain" : (gmpVal < 0 ? "text-loss" : "");
            const sign = gmpVal > 0 ? "+" : "";

            const extraStats = isPast
                ? `
                    <div class="lr-stat"><span>Actual Listing</span><strong class="${(ipo.actual_listing_gain_pct ?? 0) >= 0 ? "text-gain" : "text-loss"}">${ipo.actual_listing_price != null ? `${fmtINR(ipo.actual_listing_price, 2)} (${ipo.actual_listing_gain_pct > 0 ? "+" : ""}${ipo.actual_listing_gain_pct ?? 0}%)` : "—"}</strong></div>
                    <div class="lr-stat"><span>Day Close / LTP</span><strong>${ipo.ltp != null ? `${fmtINR(ipo.ltp, 2)} (${ipo.ltp_gain_pct > 0 ? "+" : ""}${ipo.ltp_gain_pct ?? 0}%)` : "—"}</strong></div>
                    <div class="lr-stat"><span>Listed On</span><strong>${escapeHtml(ipo.listing_date || "—")}</strong></div>
                `
                : `
                    <div class="lr-stat"><span>Lot Size</span><strong>${ipo.lot_size ? `${ipo.lot_size} shares` : "—"}</strong></div>
                    <div class="lr-stat"><span>Subscription</span><strong>${escapeHtml(ipo.sub_label || "—")}</strong></div>
                    <div class="lr-stat"><span>Open → Close</span><strong>${escapeHtml(ipo.open_date)} → ${escapeHtml(ipo.close_date)}</strong></div>
                `;
            const others = (data.matches || []).filter(m => m.name.toLowerCase() !== ipo.name.toLowerCase()).slice(0, 4);
            const matchesHtml = others.length
                ? `<div class="lr-matches"><small>Also matched:</small>${others.map(m => `<button type="button" class="lr-match-chip" data-lookup-pick="${escapeHtml(m.name)}">${escapeHtml(m.name)} (${escapeHtml(m.status)})</button>`).join("")}</div>`
                : "";

            card.hidden = false;
            card.className = `lookup-result-card ${isPast ? "is-past" : ""}`;
            card.innerHTML = `
                <div class="lr-head">
                    <div>
                        <strong style="font-size:0.95rem;">${escapeHtml(ipo.name)}</strong>
                        <small style="display:block;color:var(--ink-muted);">${escapeHtml(ipo.category || "Mainboard")}${ipo.symbol ? ` · ${escapeHtml(ipo.symbol)}` : ""}${ipo.issue_size_cr ? ` · ₹${ipo.issue_size_cr} Cr` : ""}</small>
                    </div>
                    <span class="lr-badge">${isPast ? "Past · Listed" : `Live · ${escapeHtml(ipo.status)}`}</span>
                </div>
                <div class="lr-grid">
                    <div class="lr-stat"><span>Issue Price</span><strong>${fmtINR(ipo.price_high, 2)}</strong></div>
                    <div class="lr-stat"><span>${isPast ? "Final GMP" : "GMP"}</span><strong class="${gmpCls}">${sign}${fmtINR(gmpVal, 1)} (${sign}${gmpPct.toFixed(2)}%)</strong></div>
                    <div class="lr-stat"><span>Est. Listing</span><strong>${fmtINR(ipo.est_listing_price ?? (ipo.price_high + gmpVal), 2)}</strong></div>
                    ${extraStats}
                </div>
                ${matchesHtml}
            `;

            if (ipo.price_high > 0) elPrice.value = ipo.price_high;
            if (ipo.lot_size > 0) elLotSize.value = ipo.lot_size;
            elLots.value = "1";
            syncSliderRange(ipo.price_high || 100, gmpVal);
            elGmp.value = gmpVal;
            elSlider.value = gmpVal;
            if (ipo.sub_retail > 0) {
                elAllotSub.value = ipo.sub_retail;
                updateAllotment();
            }
            document.getElementById("calcActiveLabel").textContent = `${ipo.name} (${isPast ? "Past Listed" : "Live"})`;
            updateCalculator();
            showToast(`${isPast ? "Past" : "Live"} GMP for ${ipo.name}: ${sign}₹${gmpVal} (${sign}${gmpPct.toFixed(2)}%)`);
        } finally {
            btn.disabled = false;
            btn.textContent = "Fetch GMP";
        }
    };

    // ----------------------------------------------------------------------
    // Pure JS Multi-Factor Fundamental GMP Estimator
    // ----------------------------------------------------------------------
    const extractCr = (s) => {
        if (!s || /not specified/i.test(s)) return null;
        const m = String(s).match(/([\d,]+(?:\.\d+)?)/);
        if (!m) return null;
        const v = Number(m[1].replace(/,/g, ""));
        const l = s.toLowerCase();
        if (l.includes("lakh")) return v / 100;
        if (l.includes("million") || l.includes("mn")) return v * 0.1;
        return v;
    };

    const estimateGmpFromRhp = ({ price_high, issue_type = "Mainboard", fresh_issue = "", offer_for_sale = "", total_issue_size = "", financials = [], objects = [], risks = [], text = "" }) => {
        let pct = 8.0;
        let score = 50;
        let signals = 0;
        const factors = [];
        const corpus = `${objects.join(" ")} ${risks.join(" ")} ${text.slice(0, 12000)}`.toLowerCase();

        const freshCr = extractCr(fresh_issue);
        const ofsCr = extractCr(offer_for_sale);
        const totalCr = extractCr(total_issue_size);
        if (freshCr != null && (ofsCr != null || totalCr != null)) {
            const denom = (totalCr && totalCr > 0) ? totalCr : (freshCr + (ofsCr || 0));
            if (denom > 0) {
                const ratio = Math.max(0, Math.min(1, freshCr / denom));
                signals++;
                const [d, sd, det] = ratio >= 0.7 ? [9, 14, `High fresh issue (${Math.round(ratio * 100)}%)`]
                    : (ratio >= 0.4 ? [4.5, 7, `Balanced fresh/OFS (${Math.round(ratio * 100)}% fresh)`]
                        : [-2.5, -5, `Mostly OFS (${Math.round((1 - ratio) * 100)}% exit)`]);
                pct += d; score += sd;
                factors.push({ label: "Issue Structure", impact: `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`, tone: d >= 0 ? "pos" : "neg", detail: det });
            }
        }
        if (financials.length >= 2) {
            const r0 = Number(financials[0].revenue_num || 0);
            const r1 = Number(financials[financials.length - 1].revenue_num || 0);
            const p0 = Number(financials[0].pat_num || 0);
            const p1 = Number(financials[financials.length - 1].pat_num || 0);
            if (r0 > 0 && r1 > 0) {
                signals++;
                const rg = ((r1 - r0) / r0) * 100;
                const [d, sd] = rg >= 50 ? [10, 16] : (rg >= 15 ? [5, 9] : (rg >= 0 ? [1, 2] : [-7, -12]));
                pct += d; score += sd;
                factors.push({ label: "Revenue Growth", impact: `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`, tone: d >= 0 ? "pos" : "neg", detail: `${rg >= 0 ? "+" : ""}${rg.toFixed(0)}% across filings` });
            }
            if (p0 > 0 && p1 > 0) {
                signals++;
                const pg = ((p1 - p0) / p0) * 100;
                const [d, sd] = pg >= 60 ? [8, 12] : (pg >= 15 ? [4, 6] : [-1, -2]);
                pct += d; score += sd;
                factors.push({ label: "Profitability (PAT)", impact: `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`, tone: d >= 0 ? "pos" : "neg", detail: `${pg >= 0 ? "+" : ""}${pg.toFixed(0)}% PAT growth` });
            } else if (p1 < 0) {
                signals++; pct -= 10; score -= 18;
                factors.push({ label: "Profitability (PAT)", impact: "-10.0%", tone: "neg", detail: "Net loss reported" });
            }
        }
        const objText = objects.join(" ").toLowerCase();
        const posObj = ["expansion", "capacity", "capex", "repayment", "debt", "r&d", "manufacturing", "solar", "battery"].filter(k => objText.includes(k)).length;
        if (posObj >= 2) {
            signals++; pct += 4.5; score += 8;
            factors.push({ label: "Use of Proceeds", impact: "+4.5%", tone: "pos", detail: "Growth capex / debt repayment" });
        }
        const rHits = ["loss", "litigation", "penalty", "default", "concentration", "import", "volatility", "regulatory", "pending", "decline"].filter(k => corpus.includes(k)).length;
        const pHits = ["leader", "cagr", "order book", "recurring", "margin", "expanding", "award", "certified", "patent", "market share"].filter(k => corpus.includes(k)).length;
        if (rHits || pHits) {
            signals++;
            const kw = Math.max(-7, Math.min(6, pHits * 1.4 - rHits * 0.9));
            if (Math.abs(kw) >= 0.8) {
                pct += kw; score += Math.round(kw * 1.6);
                factors.push({ label: "Risk / Strength Scan", impact: `${kw >= 0 ? "+" : ""}${kw.toFixed(1)}%`, tone: kw >= 0 ? "pos" : "neg", detail: `${pHits} strength vs ${rHits} risk cues` });
            }
        }
        if (issue_type === "SME") {
            pct += 4;
            factors.push({ label: "SME Segment", impact: "+4.0%", tone: "pos", detail: "Smaller float sees wider swings" });
        } else if (totalCr && totalCr >= 4000) {
            pct -= 3;
            factors.push({ label: "Large Issue Size", impact: "-3.0%", tone: "neg", detail: `₹${totalCr.toLocaleString("en-IN")} Cr supply` });
        }

        const estPct = Number(Math.max(-15, Math.min(65, pct)).toFixed(1));
        score = Math.max(15, Math.min(95, Math.round(score)));
        const spread = signals >= 3 ? 5.5 : 8.5;
        const lowPct = Number(Math.max(-20, estPct - spread).toFixed(1));
        const highPct = Number(Math.min(80, estPct + spread).toFixed(1));
        const confidence = signals >= 4 ? "High" : (signals >= 2 ? "Medium" : "Indicative");

        return {
            source: "estimate",
            source_label: "Indicative Fundamental Estimate",
            estimated_gmp: price_high ? Math.round(price_high * estPct / 100) : 0,
            estimated_pct: estPct,
            range_low_gmp: price_high ? Math.round(price_high * lowPct / 100) : 0,
            range_high_gmp: price_high ? Math.round(price_high * highPct / 100) : 0,
            range_low_pct: lowPct,
            range_high_pct: highPct,
            est_listing_price: price_high ? Number((price_high + Math.round(price_high * estPct / 100)).toFixed(2)) : null,
            score,
            confidence,
            factors: factors.length ? factors : [{ label: "Baseline", impact: `${estPct >= 0 ? "+" : ""}${estPct}%`, tone: "pos", detail: "Limited numeric cues found" }],
        };
    };

    // ----------------------------------------------------------------------
    // Pure Browser-Side RHP PDF Summarizer (PDF.js — zero Python!)
    // ----------------------------------------------------------------------
    const SKIP_NAME = /SECURITIES\s+AND\s+EXCHANGE|COMPANIES\s+ACT|MINISTRY\s+OF|GOVERNMENT\s+OF|STOCK\s+EXCHANGE|DEPOSITORY|REGISTRAR|TABLE\s+OF\s+CONTENTS|RED\s+HERRING|GENERAL\s+INFORMATION/i;

    const parseRhpPdfInBrowser = async (file) => {
        if (!window.pdfjsLib) {
            throw new Error("PDF.js library failed to load. Check your internet connection and refresh.");
        }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        const buf = await file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
        const totalPages = pdf.numPages;

        // Read first 35 pages + evenly sampled later pages (fast even on 400-page RHPs!)
        const headCount = Math.min(35, totalPages);
        const indices = [];
        for (let i = 1; i <= headCount; i++) indices.push(i);
        if (totalPages > headCount) {
            const rem = totalPages - headCount;
            const step = Math.max(1, Math.floor(rem / 55));
            for (let i = headCount + 1; i <= totalPages; i += step) {
                indices.push(i);
                if (indices.length >= 90) break;
            }
        }

        const chunks = [];
        for (const pNum of indices) {
            try {
                const page = await pdf.getPage(pNum);
                const tc = await page.getTextContent();
                const txt = tc.items.map(it => it.str).join(" ").replace(/\s+/g, " ").trim();
                if (txt) chunks.push(txt);
            } catch {}
        }

        const fullText = chunks.join("\n\n");
        const coverText = chunks.slice(0, 4).join("\n");
        if (fullText.length < 60) {
            throw new Error("This PDF appears to be scanned/image-only with no selectable text.");
        }

        // Company Name
        let companyName = file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ");
        const nameMatches = coverText.match(/[A-Z][A-Za-z0-9 &.,'-]{3,75}?(?:LIMITED|LTD\.)/g) || [];
        for (const cand of nameMatches) {
            const clean = cand.trim();
            if (!SKIP_NAME.test(clean) && clean.split(/\s+/).length <= 10) {
                companyName = clean;
                break;
            }
        }

        // Price Band
        let priceLow = null;
        let priceHigh = null;
        const pm = fullText.match(/price\s*band[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:to|-|–|—)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i)
            || fullText.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:to|-|–|—)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*per\s*equity\s*share/i);
        if (pm) {
            const pl = Number(pm[1].replace(/,/g, ""));
            const ph = Number(pm[2].replace(/,/g, ""));
            if (pl >= 1 && ph >= pl && ph <= 50000) { priceLow = pl; priceHigh = ph; }
        }

        // Lot Size
        const lm = fullText.match(/(?:minimum\s*bid\s*lot|bid\s*lot|lot\s*size|market\s*lot)[:\s]*(?:of\s*)?(\d{1,5})\s*(?:equity\s*)?shares?/i);
        const lotSize = lm ? Number(lm[1]) : null;

        // Amounts
        const findAmt = (re) => {
            const m = fullText.match(re);
            if (!m) return "Not specified";
            const u = (m[2] || "cr").toLowerCase();
            const unit = u.includes("lakh") ? "Lakhs" : ((u.includes("million") || u.includes("mn")) ? "Mn" : "Cr");
            return `₹${m[1]} ${unit}`;
        };
        const totalSize = findAmt(/(?:total\s*issue\s*size|issue\s*size|offer\s*size)[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crores?|cr\.?|millions?|mn|lakhs?)/i);
        const freshIssue = findAmt(/fresh\s*issue(?:\s*of\s*equity\s*shares)?[:\s]*(?:aggregating\s*(?:up\s*to|to)|of)?[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crores?|cr\.?|millions?|mn|lakhs?)/i);
        const ofs = findAmt(/offer\s*for\s*sale[:\s]*(?:aggregating\s*(?:up\s*to|to)|of)?[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crores?|cr\.?|millions?|mn|lakhs?)/i);
        const fvm = fullText.match(/face\s*value(?:\s*of)?\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d{1,2})?)/i);
        const faceValue = fvm ? `₹${fvm[1]} per Equity Share` : "Not specified";

        const isSme = /\bSME\s*(?:Platform|Exchange|IPO|Emerge)\b|BSE\s*SME|NSE\s*Emerge/i.test(fullText) || (lotSize && lotSize >= 400);
        const hasNse = /\bNSE\b|National Stock Exchange/i.test(fullText);
        const hasBse = /\bBSE\b|Bombay Stock Exchange/i.test(fullText);
        const exchange = (hasNse && hasBse) ? "NSE & BSE" : (hasNse ? "NSE" : (hasBse ? "BSE" : "NSE / BSE"));
        const issueType = isSme ? "SME" : "Mainboard";

        const datePat = /([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/;
        const findDate = (lbl) => {
            const m = fullText.match(new RegExp(`${lbl}[^\\dA-Za-z]{0,28}${datePat.source}`, "i"));
            return m ? m[1].trim() : "TBA";
        };
        const dates = {
            open_date: findDate("(?:bid\\s*/?\\s*offer\\s*opens?\\s*(?:on)?|issue\\s*opens?)"),
            close_date: findDate("(?:bid\\s*/?\\s*offer\\s*closes?\\s*(?:on)?|issue\\s*closes?)"),
            allotment_date: findDate("(?:basis\\s*of\\s*allotment|allotment\\s*date)"),
            refund_date: findDate("(?:initiation\\s*of\\s*refunds?|refund\\s*date)"),
            credit_date: findDate("(?:credit\\s*of\\s*equity\\s*shares|demat\\s*credit)"),
            listing_date: findDate("(?:listing\\s*date|proposed\\s*listing)"),
        };

        const regM = fullText.match(/registrar\s*to\s*the\s*(?:offer|issue)[:\s-]*([A-Z][A-Za-z0-9 &.,()-]{4,68}?(?:Private Limited|Limited|Ltd\.?))/i);
        const blrmM = fullText.match(/book\s*running\s*lead\s*managers?[:\s-]*([A-Z][A-Za-z0-9 &.,()-]{5,110}?(?:Private Limited|Limited|Ltd\.?))/i);

        const sliceAfter = (pat, max = 4) => {
            const m = fullText.match(pat);
            if (!m) return [];
            const seg = fullText.slice(m.index + m[0].length, m.index + m[0].length + 1800);
            return seg.split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(x => x.length >= 36 && x.length <= 240 && !x.includes("....")).slice(0, max);
        };

        const objects = sliceAfter(/OBJECTS\s+OF\s+THE\s+(?:OFFER|ISSUE)/i, 4);
        const risks = sliceAfter(/(?:INTERNAL\s+)?RISK\s+FACTORS/i, 4);
        const overviewArr = sliceAfter(/OUR\s+BUSINESS|COMPANY\s+OVERVIEW/i, 2);

        // Match against loaded live/past IPOs!
        const match = searchLocalPool(companyName);
        let gmpEstimate;
        if (match.found) {
            const ipo = match.ipo;
            if (!priceHigh && ipo.price_high > 0) { priceLow = ipo.price_low; priceHigh = ipo.price_high; }
            if (!lotSize && ipo.lot_size > 0) { /* keep extracted or matched */ }
            const gVal = Number(ipo.gmp || 0);
            const gPct = priceHigh ? Number(((gVal / priceHigh) * 100).toFixed(2)) : 0;
            gmpEstimate = {
                source: "live",
                is_past: match.is_past,
                source_label: match.is_past ? "Past / Listed Final GMP · InvestorGain" : "Live Market GMP · InvestorGain",
                estimated_gmp: gVal,
                estimated_pct: gPct,
                range_low_gmp: gVal,
                range_high_gmp: Math.max(gVal, Number(ipo.max_gmp || gVal)),
                est_listing_price: priceHigh ? Number((priceHigh + gVal).toFixed(2)) : null,
                sub_label: ipo.sub_label || "—",
                updated_on: ipo.updated_on || state.generatedAt,
                factors: [
                    { label: match.is_past ? "Final GMP" : "Live GMP", impact: `${gVal >= 0 ? "+" : ""}₹${gVal} (${gPct >= 0 ? "+" : ""}${gPct}%)`, tone: gVal >= 0 ? "pos" : "neg", detail: `Matched '${ipo.name}'` },
                    { label: "Subscription", impact: ipo.sub_label || "—", tone: "pos", detail: `Status: ${ipo.status}` },
                ],
            };
        } else {
            gmpEstimate = estimateGmpFromRhp({
                price_high: priceHigh,
                issue_type: issueType,
                fresh_issue: freshIssue,
                offer_for_sale: ofs,
                total_issue_size: totalSize,
                objects,
                risks,
                text: fullText,
            });
        }

        return {
            filename: file.name,
            pages_total: totalPages,
            pages_scanned: indices.length,
            is_sample: false,
            company_name: companyName,
            issue_type: issueType,
            exchange,
            overview: overviewArr.join(" ") || fullText.slice(0, 320) + "...",
            price_low: priceLow,
            price_high: priceHigh,
            lot_size: lotSize || (match.found ? match.ipo.lot_size : null),
            fresh_issue: freshIssue,
            offer_for_sale: ofs,
            total_issue_size: totalSize,
            face_value: faceValue,
            registrar: regM ? regM[1].trim() : "Check RHP filing",
            lead_managers: blrmM ? blrmM[1].trim() : "Check RHP filing",
            dates,
            objects: objects.length ? objects : ["Working capital, business expansion, and general corporate purposes."],
            financials: [],
            risks: risks.length ? risks : ["Review the Risk Factors section inside the full RHP PDF."],
            strengths: [`SEBI filing structured for ${exchange} (${issueType}).`, totalSize !== "Not specified" ? `Issue size detected: ${totalSize}.` : "Business disclosures extracted cleanly in-browser."],
            executive_summary: [
                `${companyName} (${issueType} · ${exchange}) — ${indices.length} key pages analyzed out of ${totalPages} in-browser.`,
                priceHigh ? `Price Band: ₹${priceLow || priceHigh} – ₹${priceHigh}` : "Price Band not printed in PDF — enter it manually in the calculator.",
                totalSize !== "Not specified" ? `Total Issue Size: ${totalSize} (Fresh: ${freshIssue} | OFS: ${ofs}).` : "Verify exact Fresh/OFS split inside the cover page.",
            ],
            gmp_estimate: gmpEstimate,
            suggested_gmp: gmpEstimate.estimated_gmp,
        };
    };

    // ----------------------------------------------------------------------
    // Summary Rendering
    // ----------------------------------------------------------------------
    const renderEstimateCard = (est, priceHigh) => {
        const estPanel = document.getElementById("estGmpPanel");
        if (!est || !estPanel) return;
        estPanel.hidden = false;
        const isLive = est.source === "live";
        document.getElementById("estGmpKicker").textContent = est.source_label || (isLive ? "Live Market GMP" : "Indicative RHP Estimate");
        document.getElementById("estGmpNote").innerHTML = isLive
            ? `<strong>Matched Market GMP:</strong> From ${escapeHtml(state.dataSource)}${est.updated_on ? ` (${escapeHtml(est.updated_on)})` : ""}. Informational only.`
            : `<strong>Indicative Estimate:</strong> Estimated from RHP disclosures in your browser (not live grey market data).`;

        const toneCls = est.estimated_pct >= 12 ? "strong" : (est.estimated_pct <= -2 ? "negative" : "neutral");
        const rsEl = document.getElementById("estGmpRs");
        rsEl.textContent = priceHigh ? `${est.estimated_gmp > 0 ? "+" : ""}${fmtINR(est.estimated_gmp, 0)}` : "Enter Price Band";
        rsEl.className = priceHigh ? (est.estimated_gmp > 0 ? "text-gain" : (est.estimated_gmp < 0 ? "text-loss" : "")) : "";

        const pctEl = document.getElementById("estGmpPct");
        pctEl.textContent = `${est.estimated_pct > 0 ? "+" : ""}${Number(est.estimated_pct).toFixed(2)}%`;
        pctEl.className = `gain-badge ${toneCls}`;

        document.getElementById("estGmpListing").textContent = est.est_listing_price ? fmtINR(est.est_listing_price, 2) : "—";
        document.getElementById("estGmpRange").textContent = isLive
            ? `High GMP: ₹${est.range_high_gmp} · Subscription: ${est.sub_label || "—"}`
            : `Indicative Range: ${est.range_low_pct > 0 ? "+" : ""}${est.range_low_pct}% to ${est.range_high_pct > 0 ? "+" : ""}${est.range_high_pct}%`;

        document.getElementById("estGmpScoreLbl").textContent = isLive ? "Data Source" : "Fundamental Score";
        document.getElementById("estGmpScore").textContent = isLive ? (est.is_past ? "Listed Archive" : "Live Feed") : `${est.score ?? 50}/100`;
        document.getElementById("estGmpConf").textContent = isLive ? (est.updated_on || "Snapshot") : `Confidence: ${est.confidence}`;
        document.getElementById("estGmpFactors").innerHTML = (est.factors || [])
            .map(f => `<span class="factor-chip ${f.tone}"><strong>${escapeHtml(f.label)}:</strong> <b>${escapeHtml(f.impact)}</b> · ${escapeHtml(f.detail)}</span>`)
            .join("");
    };

    const renderSummary = (s) => {
        state.lastSummary = s;
        document.getElementById("summarySection").hidden = false;
        document.getElementById("sumCompanyName").textContent = s.company_name;
        document.getElementById("sumTypeBadge").textContent = `${s.issue_type} · ${s.exchange}`;
        document.getElementById("sumSourceBadge").textContent = s.is_sample ? "Sample Filing" : "Uploaded RHP";
        document.getElementById("sumMetaLine").textContent = `${s.filename} · ${s.pages_total} pages (${s.pages_scanned} key pages analyzed)`;

        const priceBandText = s.price_high
            ? (s.price_low && s.price_low !== s.price_high ? `₹${s.price_low} – ₹${s.price_high}` : `₹${s.price_high}`)
            : "Not listed in PDF";
        const minLotAmt = (s.price_high && s.lot_size) ? fmtINR(s.price_high * s.lot_size, 0) : "—";

        document.getElementById("sumKpiGrid").innerHTML = `
            <div class="kpi-tile"><span>Total Issue Size</span><strong>${escapeHtml(s.total_issue_size || "—")}</strong></div>
            <div class="kpi-tile"><span>Fresh Issue</span><strong>${escapeHtml(s.fresh_issue || "—")}</strong></div>
            <div class="kpi-tile"><span>Price Band</span><strong>${escapeHtml(priceBandText)}</strong></div>
            <div class="kpi-tile"><span>Lot Size</span><strong>${s.lot_size ? `${s.lot_size} shares` : "—"}</strong></div>
            <div class="kpi-tile"><span>Min Retail Amount</span><strong>${escapeHtml(minLotAmt)}</strong></div>
        `;

        renderEstimateCard(s.gmp_estimate, s.price_high);

        document.getElementById("sumExecList").innerHTML = (s.executive_summary || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");
        document.getElementById("sumOverview").textContent = s.overview || "";
        document.getElementById("sumIntermediaries").innerHTML = `
            <div><strong>Registrar</strong><span>${escapeHtml(s.registrar || "—")}</span></div>
            <div><strong>Lead Managers</strong><span>${escapeHtml(s.lead_managers || "—")}</span></div>
            <div><strong>Face Value</strong><span>${escapeHtml(s.face_value || "—")}</span></div>
            <div><strong>Offer for Sale</strong><span>${escapeHtml(s.offer_for_sale || "—")}</span></div>
        `;
        const d = s.dates || {};
        document.getElementById("sumDatesGrid").innerHTML = [
            ["Open Date", d.open_date], ["Close Date", d.close_date], ["Allotment", d.allotment_date],
            ["Refunds", d.refund_date], ["Demat Credit", d.credit_date], ["Listing Date", d.listing_date],
        ].map(([lbl, val]) => `<div class="tl-item"><span>${lbl}</span><strong>${escapeHtml(val || "TBA")}</strong></div>`).join("");
        document.getElementById("sumObjectsList").innerHTML = (s.objects || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");
        document.getElementById("sumStrengthsList").innerHTML = (s.strengths || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");
        document.getElementById("sumRisksList").innerHTML = (s.risks || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");

        const finWrap = document.getElementById("sumFinancialsWrap");
        if (s.financials && s.financials.length) {
            const maxRev = Math.max(...s.financials.map(f => Number(f.revenue_num || 0)), 1);
            finWrap.innerHTML = `
                <table class="data-table"><thead><tr><th>Period</th><th>Revenue</th><th>PAT</th><th>EPS</th></tr></thead>
                <tbody>${s.financials.map(f => `<tr><td><strong>${escapeHtml(f.period)}</strong></td><td class="num">${escapeHtml(f.revenue)}</td><td class="num">${escapeHtml(f.pat)}</td><td class="num">${escapeHtml(f.eps || "—")}</td></tr>`).join("")}</tbody></table>
                <div class="fin-bars">${s.financials.map(f => `<div class="fin-bar-row"><span>${escapeHtml(f.period)}</span><div class="cbar-track"><div class="fin-bar-fill" style="width:${Math.max(5, ((f.revenue_num || 0) / maxRev) * 100)}%"></div></div><strong class="num">${escapeHtml(f.revenue)}</strong></div>`).join("")}</div>
            `;
        } else {
            finWrap.innerHTML = `<p class="muted" style="font-size:0.86rem;">Review the Restated Financial Information chapter in your PDF for exact multi-year tables.</p>`;
        }

        elLots.value = "1";
        elKostak.value = "0";
        elSauda.value = "0";
        if (s.price_high) {
            elPrice.value = s.price_high;
            if (s.lot_size) elLotSize.value = s.lot_size;
            const g = s.gmp_estimate ? s.gmp_estimate.estimated_gmp : 0;
            syncSliderRange(s.price_high, g);
            elGmp.value = g;
            elSlider.value = g;
            document.getElementById("calcActiveLabel").textContent = `${s.company_name}`;
        }
        updateCalculator();
        document.getElementById("summarySection").scrollIntoView({ behavior: "smooth", block: "start" });
    };

    // ----------------------------------------------------------------------
    // Tracker Rendering (Live + Past Archive + Watchlist)
    // ----------------------------------------------------------------------
    const renderTracker = () => {
        const tbody = document.getElementById("ipoTableBody");
        const feedLbl = document.getElementById("trackerFeedSource");
        const isPastTab = state.activeCatTab === "Past";
        const q = (document.getElementById("trackerSearch").value || "").trim().toLowerCase();
        const st = document.getElementById("trackerStatusFilter").value;

        const baseRows = isPastTab ? state.pastIpos : state.liveIpos;
        const rows = baseRows.filter(ipo => {
            const catMatch = isPastTab
                || state.activeCatTab === "All"
                || (state.activeCatTab === "Watchlist" && state.watchlist.has(ipo.id))
                || ipo.category === state.activeCatTab;
            const stMatch = isPastTab || st === "All" || ipo.status === st;
            const qMatch = !q || String(ipo.name || "").toLowerCase().includes(q) || String(ipo.symbol || "").toLowerCase().includes(q);
            return catMatch && stMatch && qMatch;
        });

        feedLbl.textContent = isPastTab
            ? `Past / Listed 2026 Archive · ${rows.length} IPOs`
            : `${state.dataSource} · ${rows.length} IPOs${state.generatedAt ? ` · ${state.generatedAt}` : ""}`;

        if (!rows.length) {
            tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:1.5rem;color:var(--ink-muted);">No matching IPOs found.</td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map(ipo => {
            const saved = state.watchlist.has(ipo.id);
            const gmp = Number(ipo.gmp || 0);
            const gmpPct = ipo.gain_pct ?? (ipo.price_high > 0 ? (gmp / ipo.price_high) * 100 : 0);
            const gmpCls = gmp > 0 ? "text-gain" : (gmp < 0 ? "text-loss" : "");
            const gSign = gmp > 0 ? "+" : "";
            const subHtml = (ipo.sub_qib > 0 || ipo.sub_nii > 0)
                ? `<div class="sub-bars">
                    <div class="sb-row"><span>Q</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_qib * 2.5)}%" class="sb-q"></i></div><b>${ipo.sub_qib}x</b></div>
                    <div class="sb-row"><span>N</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_nii * 2.5)}%" class="sb-n"></i></div><b>${ipo.sub_nii}x</b></div>
                    <div class="sb-row"><span>R</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_retail * 2)}%" class="sb-r"></i></div><b>${ipo.sub_retail}x</b></div>
                  </div>`
                : `<small class="muted">${escapeHtml(ipo.sub_label || "—")}</small>`;

            const listingCell = isPastTab
                ? `<span class="${(ipo.actual_listing_gain_pct ?? 0) >= 0 ? "text-gain" : "text-loss"} fw-700">${ipo.actual_listing_price != null ? fmtINR(ipo.actual_listing_price, 2) : "—"}</span><br><small>${ipo.actual_listing_gain_pct != null ? `${ipo.actual_listing_gain_pct > 0 ? "+" : ""}${ipo.actual_listing_gain_pct}%` : ""}</small>`
                : `<strong class="num">${ipo.est_listing_price ? fmtINR(ipo.est_listing_price, 0) : "—"}</strong>`;

            const profitCell = isPastTab
                ? (ipo.ltp != null ? `${fmtINR(ipo.ltp, 2)}<br><small>LTP</small>` : "—")
                : `<span class="${gmpCls} fw-700">${gmp ? `${gSign}${fmtINR(ipo.profit_per_lot || 0, 0)}` : "₹0"}</span>`;

            return `
                <tr>
                    <td><button type="button" class="star-watch ${saved ? "saved" : ""}" data-watch="${escapeHtml(ipo.id)}" aria-label="Toggle watchlist">${saved ? "★" : "☆"}</button></td>
                    <td><strong class="ipo-name">${escapeHtml(ipo.name)}</strong><span class="ipo-sub-pill">${escapeHtml(ipo.category || "Mainboard")}${ipo.symbol ? ` · ${escapeHtml(ipo.symbol)}` : ""}${ipo.issue_size_cr ? ` · ₹${ipo.issue_size_cr} Cr` : ""}${ipo.pe_ratio ? ` · P/E ${ipo.pe_ratio}x` : ""}</span></td>
                    <td><span class="status-pill status-${escapeHtml(String(ipo.status || "listed").toLowerCase())}">${escapeHtml(ipo.status || "Listed")}</span></td>
                    <td class="num">₹${ipo.price_high}<br><small>${ipo.lot_size ? `Lot: ${ipo.lot_size}` : "Issue"}</small></td>
                    <td class="num">${isPastTab && ipo.gmp == null ? `<small class="muted">Click Check</small>` : `<span class="${gmpCls} fw-700">${gSign}₹${Math.round(gmp)}</span><br><small class="${gmpCls}">${gSign}${Number(gmpPct).toFixed(2)}%</small>`}</td>
                    <td class="num">${listingCell}</td>
                    <td class="num">${profitCell}</td>
                    <td>${subHtml}</td>
                    <td><small>${isPastTab ? escapeHtml(ipo.listing_date || "—") : `${escapeHtml(ipo.open_date)}<br>→ ${escapeHtml(ipo.close_date)}`}</small></td>
                    <td class="no-print"><button type="button" class="btn btn-primary btn-xs" data-lookup-pick="${escapeHtml(ipo.name)}">${isPastTab ? "Check GMP" : "Calculate"}</button></td>
                </tr>
            `;
        }).join("");
    };

    const loadInitialData = async (tryLiveApi = false) => {
        if (tryLiveApi) {
            try {
                const res = await fetch("/api/live-gmp", { signal: AbortSignal.timeout(5000) });
                if (res.ok) {
                    const live = await res.json();
                    if (live.live_ipos?.length) {
                        state.liveIpos = live.live_ipos;
                        state.dataSource = live.source || "Live Market Feed (InvestorGain)";
                        state.generatedAt = live.updated_at || "Just now";
                        renderTracker();
                        showToast(`Refreshed ${state.liveIpos.length} live IPOs!`);
                        return;
                    }
                }
            } catch {
                // fall back to static ipos-data.json
            }
        }
        try {
            const res = await fetch("./ipos-data.json");
            const data = await res.json();
            state.liveIpos = data.live_ipos || [];
            state.pastIpos = data.past_ipos || [];
            state.sampleRhp = data.sample_rhp || null;
            state.dataSource = data.source || "InvestorGain Snapshot";
            state.generatedAt = data.generated_at || "";
            renderTracker();
            if (tryLiveApi) showToast("Loaded bundled IPO snapshot (no live proxy available).");
        } catch {
            document.getElementById("trackerFeedSource").textContent = "Offline mode — use Calculator or Upload RHP PDF";
        }
    };

    // ----------------------------------------------------------------------
    // Event Wiring
    // ----------------------------------------------------------------------
    elPrice.addEventListener("input", () => { syncSliderRange(elPrice.value, Number(elGmp.value)); updateCalculator(); });
    elGmp.addEventListener("input", () => { syncSliderRange(elPrice.value, Number(elGmp.value)); elSlider.value = elGmp.value; updateCalculator(); });
    elSlider.addEventListener("input", () => { elGmp.value = elSlider.value; updateCalculator(); });
    [elLotSize, elLots, elKostak, elSauda, elHniToggle, elHniRate, elHniDays, elTaxToggle, elTaxType, elBrokerage].forEach(el => {
        el.addEventListener("input", updateCalculator);
        el.addEventListener("change", updateCalculator);
    });
    elAllotSub.addEventListener("input", updateAllotment);
    elAllotApps.addEventListener("input", updateAllotment);

    document.querySelectorAll("[data-lots-preset]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-lots-preset]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            const oneLot = Math.max(1, Number(elPrice.value) || 100) * Math.max(1, Number(elLotSize.value) || 1);
            const mode = btn.dataset.lotsPreset;
            elLots.value = mode === "1" ? "1" : String(Math.max(2, Math.ceil((mode === "shni" ? 200001 : 1000001) / oneLot)));
            updateCalculator();
        });
    });

    document.getElementById("autoEstimateBtn").addEventListener("click", () => {
        const price = Number(elPrice.value) || 0;
        if (price <= 0) { showToast("Enter an Upper Price Band first."); return; }
        const est = estimateGmpFromRhp({
            price_high: price,
            issue_type: state.lastSummary?.issue_type || (Number(elLotSize.value) >= 400 ? "SME" : "Mainboard"),
            fresh_issue: state.lastSummary?.fresh_issue || "",
            offer_for_sale: state.lastSummary?.offer_for_sale || "",
            total_issue_size: state.lastSummary?.total_issue_size || "",
            financials: state.lastSummary?.financials || [],
            objects: state.lastSummary?.objects || [],
            risks: state.lastSummary?.risks || [],
        });
        syncSliderRange(price, est.estimated_gmp);
        elGmp.value = est.estimated_gmp;
        elSlider.value = est.estimated_gmp;
        document.getElementById("calcActiveLabel").textContent = `Indicative Est. GMP (${est.estimated_pct > 0 ? "+" : ""}${est.estimated_pct}%)`;
        if (state.lastSummary) renderEstimateCard(est, price);
        updateCalculator();
        showToast(`Indicative GMP: ${est.estimated_gmp >= 0 ? "+" : ""}₹${est.estimated_gmp} (${est.estimated_pct}%)`);
    });

    document.getElementById("liveLookupBtn").addEventListener("click", () => runLiveLookup());
    document.getElementById("liveLookupInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); runLiveLookup(); }
    });

    // RHP Upload via PDF.js
    const dropZone = document.getElementById("dropZone");
    const fileInput = document.getElementById("rhpFileInput");
    const statusBox = document.getElementById("uploadStatus");
    const setStatus = (cls, text) => {
        statusBox.hidden = false;
        statusBox.className = `upload-status ${cls}`;
        statusBox.textContent = text;
    };

    const handleFile = async (file) => {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith(".pdf")) {
            setStatus("error", "Please choose a valid .pdf RHP or DRHP file.");
            return;
        }
        document.getElementById("dropTitle").textContent = file.name;
        setStatus("loading", "Reading RHP PDF privately inside your browser...");
        try {
            const summary = await parseRhpPdfInBrowser(file);
            setStatus("success", `Summarized "${file.name}" (${summary.pages_scanned}/${summary.pages_total} key pages).`);
            renderSummary(summary);
            showToast("RHP summary ready!");
        } catch (err) {
            setStatus("error", err.message || "Could not read this PDF.");
        }
    };

    document.getElementById("browseRhpBtn").addEventListener("click", () => fileInput.click());
    dropZone.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => handleFile(fileInput.files?.[0]));
    ["dragenter", "dragover"].forEach(ev => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach(ev => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove("dragover"); }));
    dropZone.addEventListener("drop", (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) handleFile(f);
    });

    document.getElementById("loadSampleBtn").addEventListener("click", () => {
        if (!state.sampleRhp) { showToast("Sample data loading..."); return; }
        setStatus("success", "Loaded sample NovaGrid Energy RHP summary.");
        renderSummary(state.sampleRhp);
    });
    document.getElementById("clearSummaryBtn").addEventListener("click", () => {
        state.lastSummary = null;
        document.getElementById("summarySection").hidden = true;
        document.getElementById("dropTitle").textContent = "Drop your RHP / DRHP PDF here";
        statusBox.hidden = true;
        fileInput.value = "";
    });
    document.getElementById("printSummaryBtn").addEventListener("click", () => window.print());
    document.getElementById("copySummaryBtn").addEventListener("click", async () => {
        if (!state.lastSummary) return;
        const s = state.lastSummary;
        const est = s.gmp_estimate;
        const text = [
            `${s.company_name} (${s.issue_type} · ${s.exchange})`,
            `Issue Size: ${s.total_issue_size} | Price Band: ₹${s.price_low || "?"} - ₹${s.price_high || "?"} | Lot: ${s.lot_size || "?"}`,
            est ? `GMP: ${est.estimated_gmp >= 0 ? "+" : ""}₹${est.estimated_gmp} (${est.estimated_pct}%)` : "",
        ].filter(Boolean).join("\n");
        try { await navigator.clipboard.writeText(text); showToast("Summary copied!"); } catch { showToast("Clipboard unavailable."); }
    });

    document.getElementById("refreshLiveBtn").addEventListener("click", () => loadInitialData(true));
    document.getElementById("trackerSearch").addEventListener("input", renderTracker);
    document.getElementById("trackerStatusFilter").addEventListener("change", renderTracker);
    document.getElementById("ipoTabs").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-ipo-cat]");
        if (!btn) return;
        document.querySelectorAll("#ipoTabs .chip").forEach(c => c.classList.remove("active"));
        btn.classList.add("active");
        state.activeCatTab = btn.dataset.ipoCat;
        renderTracker();
    });

    document.addEventListener("click", (e) => {
        const pick = e.target.closest("[data-lookup-pick]");
        if (pick) {
            document.getElementById("gmp-calculator").scrollIntoView({ behavior: "smooth" });
            runLiveLookup(pick.dataset.lookupPick);
            return;
        }
        const w = e.target.closest("[data-watch]");
        if (w) {
            const id = w.dataset.watch;
            if (state.watchlist.has(id)) { state.watchlist.delete(id); showToast("Removed from Watchlist"); }
            else { state.watchlist.add(id); showToast("Saved to Watchlist"); }
            saveWatchlist();
            renderTracker();
        }
    });

    // Boot
    syncSliderRange(elPrice.value, Number(elGmp.value));
    updateCalculator();
    updateAllotment();
    loadInitialData(false);
})();
