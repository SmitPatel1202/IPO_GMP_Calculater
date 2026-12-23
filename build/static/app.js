/* ==========================================================================
   IPO Pulse — Verified Interactive Controller (IPO Premium Suite)
   ========================================================================== */

(() => {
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

    let lastSummary = null;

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
    // GMP, Kostak, Subject-to-Sauda, HNI & Tax Calculator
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

    const syncSliderRange = (price, currentGmp = null) => {
        const p = Math.max(10, Number(price || 100));
        let minVal = Math.round(-0.5 * p);
        let maxVal = Math.round(1.0 * p);
        if (currentGmp !== null) {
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

        // Charges & Tax
        document.getElementById("outChargesTax").textContent = fmtINR(totalCharges, 0);
        const parts = [];
        if (hniOn) parts.push(`HNI ${fmtINR(fundingCost, 0)}`);
        if (taxOn) parts.push(`STT+Brok ${fmtINR(sttBrok, 0)} · Tax ${fmtINR(estTax, 0)}`);
        document.getElementById("outChargesDetail").textContent = parts.length ? parts.join(" · ") : "No extra charges enabled";

        const npEl = document.getElementById("outNetProfit");
        npEl.textContent = `${netProfit > 0 ? "+" : ""}${fmtINR(netProfit, 0)}`;
        npEl.className = netProfit > 0 ? "text-gain" : (netProfit < 0 ? "text-loss" : "");
        document.getElementById("outBreakeven").textContent = `Break-even ${fmtINR(breakeven, 2)}`;

        // Toggle optional field containers
        document.getElementById("hniFields").hidden = !hniOn;
        document.getElementById("taxFields").hidden = !taxOn;

        // Kostak & Subject to Sauda Comparison
        document.getElementById("outKostak").textContent = fmtINR(kostak, 0);
        document.getElementById("outSauda").textContent = fmtINR(sauda, 0);
        const verdictEl = document.getElementById("outKostakVerdict");
        const diffEl = document.getElementById("outKostakDiff");
        if (sauda > 0) {
            const diff = profitPerLot - sauda;
            if (diff >= 0) {
                verdictEl.textContent = "Hold for Listing";
                verdictEl.className = "text-gain";
                diffEl.textContent = `+${fmtINR(diff, 0)} more than Sauda`;
            } else {
                verdictEl.textContent = "Sauda Higher";
                verdictEl.className = "text-loss";
                diffEl.textContent = `Sauda leads by ${fmtINR(Math.abs(diff), 0)}/lot`;
            }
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

    elPrice.addEventListener("input", () => {
        syncSliderRange(elPrice.value, Number(elGmp.value));
        updateCalculator();
    });
    elGmp.addEventListener("input", () => {
        syncSliderRange(elPrice.value, Number(elGmp.value));
        elSlider.value = elGmp.value;
        updateCalculator();
    });
    elSlider.addEventListener("input", () => {
        elGmp.value = elSlider.value;
        updateCalculator();
    });
    [elLotSize, elLots, elKostak, elSauda, elHniToggle, elHniRate, elHniDays, elTaxToggle, elTaxType, elBrokerage].forEach(el => {
        el.addEventListener("input", updateCalculator);
        el.addEventListener("change", updateCalculator);
    });

    // Category Presets
    document.querySelectorAll("[data-lots-preset]").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-lots-preset]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            const price = Math.max(1, Number(elPrice.value) || 100);
            const lotSize = Math.max(1, Number(elLotSize.value) || 1);
            const oneLotAmt = price * lotSize;
            const mode = btn.dataset.lotsPreset;
            if (mode === "1") elLots.value = "1";
            else if (mode === "shni") elLots.value = String(Math.max(2, Math.ceil(200001 / oneLotAmt)));
            else if (mode === "bhni") elLots.value = String(Math.max(2, Math.ceil(1000001 / oneLotAmt)));
            updateCalculator();
        });
    });

    // Helper to update the #estGmpPanel card from either live GMP or heuristic estimate
    const renderEstimateCard = (est, priceHigh) => {
        const estPanel = document.getElementById("estGmpPanel");
        if (!est || !estPanel) return;
        estPanel.hidden = false;
        const isLive = est.source === "live";
        document.getElementById("estGmpKicker").textContent = est.source_label || (isLive ? "Live Market GMP" : "Indicative RHP Estimate");
        document.getElementById("estGmpNote").innerHTML = isLive
            ? `<strong>Verified Live GMP:</strong> Pulled from InvestorGain public feed${est.updated_on ? ` (updated ${escapeHtml(est.updated_on)})` : ""}. Unofficial grey market data — informational only.`
            : `<strong>Indicative Estimate:</strong> No live quote matched this filing, so GMP is estimated from RHP fundamentals (fresh/OFS mix, growth, objects, risk cues). You can search a live name or enter GMP manually below.`;

        const toneCls = est.estimated_pct >= 12 ? "strong" : (est.estimated_pct <= -2 ? "negative" : "neutral");
        const rsEl = document.getElementById("estGmpRs");
        rsEl.textContent = priceHigh ? `${est.estimated_gmp > 0 ? "+" : ""}${fmtINR(est.estimated_gmp, 0)}` : "Enter Price Band";
        rsEl.className = priceHigh ? (est.estimated_gmp > 0 ? "text-gain" : (est.estimated_gmp < 0 ? "text-loss" : "")) : "";

        const pctEl = document.getElementById("estGmpPct");
        pctEl.textContent = `${est.estimated_pct > 0 ? "+" : ""}${Number(est.estimated_pct).toFixed(2)}%`;
        pctEl.className = `gain-badge ${toneCls}`;

        document.getElementById("estGmpListing").textContent = est.est_listing_price ? fmtINR(est.est_listing_price, 2) : "—";
        document.getElementById("estGmpRange").textContent = isLive
            ? `Day High GMP: ₹${est.range_high_gmp} · Subscription: ${est.sub_label || "—"}`
            : (priceHigh
                ? `Indicative Range: ${est.range_low_gmp >= 0 ? "+" : ""}${fmtINR(est.range_low_gmp, 0)} to ${est.range_high_gmp >= 0 ? "+" : ""}${fmtINR(est.range_high_gmp, 0)} (${est.range_low_pct > 0 ? "+" : ""}${est.range_low_pct}% to ${est.range_high_pct > 0 ? "+" : ""}${est.range_high_pct}%)`
                : `Indicative Gain Range: ${est.range_low_pct > 0 ? "+" : ""}${est.range_low_pct}% to ${est.range_high_pct > 0 ? "+" : ""}${est.range_high_pct}%`);

        document.getElementById("estGmpScoreLbl").textContent = isLive ? "Data Source" : "Fundamental Score";
        document.getElementById("estGmpScore").textContent = isLive ? "Live Feed" : `${est.score ?? 50}/100`;
        document.getElementById("estGmpConf").textContent = isLive ? (est.updated_on || "Today") : `Confidence: ${est.confidence}`;
        document.getElementById("estGmpFactors").innerHTML = (est.factors || [])
            .map(f => `<span class="factor-chip ${f.tone}"><strong>${escapeHtml(f.label)}:</strong> <b>${escapeHtml(f.impact)}</b> · ${escapeHtml(f.detail)}</span>`)
            .join("");
    };

    // Estimate from RHP Button (keeps Summary card + Calculator synced!)
    document.getElementById("autoEstimateBtn")?.addEventListener("click", async () => {
        const price = Number(elPrice.value) || 0;
        if (price <= 0) {
            showToast("Enter an Upper Price Band first.");
            return;
        }
        const payload = {
            issue_price: price,
            issue_type: lastSummary?.issue_type || (Number(elLotSize.value) >= 400 ? "SME" : "Mainboard"),
            fresh_issue: lastSummary?.fresh_issue || "",
            offer_for_sale: lastSummary?.offer_for_sale || "",
            total_issue_size: lastSummary?.total_issue_size || "",
            financials: lastSummary?.financials || [],
            objects: lastSummary?.objects || [],
            risks: lastSummary?.risks || [],
        };
        const res = await fetch("/api/estimate-gmp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            showToast("Could not estimate GMP.");
            return;
        }
        const est = await res.json();
        est.source = "estimate";
        est.source_label = "Indicative Fundamental Estimate";
        syncSliderRange(price, est.estimated_gmp);
        elGmp.value = est.estimated_gmp;
        elSlider.value = est.estimated_gmp;
        document.getElementById("calcActiveLabel").textContent = `Indicative Est. GMP (${est.estimated_pct > 0 ? "+" : ""}${est.estimated_pct}%)`;
        if (lastSummary) renderEstimateCard(est, price);
        updateCalculator();
        showToast(`Indicative GMP: ${est.estimated_gmp >= 0 ? "+" : ""}₹${est.estimated_gmp} (${est.estimated_pct >= 0 ? "+" : ""}${est.estimated_pct}%)`);
    });

    // Live + Past IPO GMP Lookup by Name
    const runLiveLookup = async (overrideName = null) => {
        const inputEl = document.getElementById("liveLookupInput");
        const q = (overrideName !== null ? overrideName : (inputEl?.value || "")).trim();
        if (overrideName !== null && inputEl) inputEl.value = overrideName;
        if (!q) {
            showToast("Type any live or past IPO name to fetch GMP.");
            return;
        }
        const btn = document.getElementById("liveLookupBtn");
        const card = document.getElementById("lookupResultCard");
        btn.disabled = true;
        btn.textContent = "Checking...";
        try {
            const res = await fetch("/api/lookup-gmp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ company_name: q, refresh: false }),
            });
            const data = await res.json();
            if (!data.found) {
                if (card) {
                    card.hidden = false;
                    card.className = "lookup-result-card is-past";
                    card.innerHTML = `<strong>No match found</strong> — ${escapeHtml(data.message || data.error || "Try a shorter company keyword.")}`;
                }
                showToast(data.message || data.error || "No GMP found.");
                return;
            }
            const ipo = data.ipo;
            const isPast = Boolean(data.is_past);
            const gmpVal = Number(ipo.gmp || 0);
            const gmpPct = Number(ipo.gain_pct || 0);
            const gmpCls = gmpVal > 0 ? "text-gain" : (gmpVal < 0 ? "text-loss" : "");
            const sign = gmpVal > 0 ? "+" : "";

            // Render detailed result card (supports both LIVE and PAST/LISTED IPOs!)
            if (card) {
                card.hidden = false;
                card.className = `lookup-result-card ${isPast ? "is-past" : ""}`;
                const extraStats = isPast
                    ? `
                        <div class="lr-stat"><span>Actual Listing</span><strong class="${(ipo.actual_listing_gain_pct ?? 0) >= 0 ? "text-gain" : "text-loss"}">${ipo.actual_listing_price != null ? `${fmtINR(ipo.actual_listing_price, 2)} (${ipo.actual_listing_gain_pct > 0 ? "+" : ""}${ipo.actual_listing_gain_pct ?? 0}%)` : "—"}</strong></div>
                        <div class="lr-stat"><span>Day Close / LTP</span><strong>${ipo.ltp != null ? `${fmtINR(ipo.ltp, 2)} (${ipo.ltp_gain_pct > 0 ? "+" : ""}${ipo.ltp_gain_pct ?? 0}%)` : (ipo.listing_day_close != null ? fmtINR(ipo.listing_day_close, 2) : "—")}</strong></div>
                        <div class="lr-stat"><span>Listed On</span><strong>${escapeHtml(ipo.listing_date || "—")}</strong></div>
                    `
                    : `
                        <div class="lr-stat"><span>Lot Size</span><strong>${ipo.lot_size ? `${ipo.lot_size} shares` : "—"}</strong></div>
                        <div class="lr-stat"><span>Subscription</span><strong>${escapeHtml(ipo.sub_label || "—")}</strong></div>
                        <div class="lr-stat"><span>Open → Close</span><strong>${escapeHtml(ipo.open_date)} → ${escapeHtml(ipo.close_date)}</strong></div>
                    `;
                const otherMatches = (data.matches || []).filter(m => m.name.toLowerCase() !== ipo.name.toLowerCase()).slice(0, 4);
                const matchesHtml = otherMatches.length
                    ? `<div class="lr-matches"><small>Also matched:</small>${otherMatches.map(m => `<button type="button" class="lr-match-chip" data-lookup-pick="${escapeHtml(m.name)}">${escapeHtml(m.name)} (${escapeHtml(m.status)})</button>`).join("")}</div>`
                    : "";

                card.innerHTML = `
                    <div class="lr-head">
                        <div>
                            <strong style="font-size:0.95rem;">${escapeHtml(ipo.name)}</strong>
                            <small style="display:block;color:var(--ink-muted);">${escapeHtml(ipo.category)}${ipo.symbol ? ` · ${escapeHtml(ipo.symbol)}` : ""}${ipo.issue_size_cr ? ` · ₹${ipo.issue_size_cr} Cr` : ""}</small>
                        </div>
                        <span class="lr-badge">${isPast ? `Past · Listed ${escapeHtml(ipo.year || "")}` : `Live · ${escapeHtml(ipo.status)}`}</span>
                    </div>
                    <div class="lr-grid">
                        <div class="lr-stat"><span>Issue Price</span><strong>${fmtINR(ipo.price_high, 2)}</strong></div>
                        <div class="lr-stat"><span>${isPast ? "Final GMP" : "Live GMP"}</span><strong class="${gmpCls}">${sign}${fmtINR(gmpVal, 1)} (${sign}${gmpPct.toFixed(2)}%)</strong></div>
                        <div class="lr-stat"><span>Est. Listing</span><strong>${fmtINR(ipo.est_listing_price, 2)}</strong></div>
                        ${extraStats}
                    </div>
                    ${ipo.lot_size_missing ? `<div style="margin-top:0.45rem;font-size:0.74rem;color:var(--ink-muted);">Note: Lot size isn't listed in the archive feed — enter your lot size in the calculator below to see per-lot profit.</div>` : ""}
                    ${matchesHtml}
                `;
            }

            elPrice.value = ipo.price_high;
            if (ipo.lot_size && ipo.lot_size > 0) elLotSize.value = ipo.lot_size;
            elLots.value = "1";
            syncSliderRange(ipo.price_high, gmpVal);
            elGmp.value = gmpVal;
            elSlider.value = gmpVal;
            elKostak.value = "0";
            elSauda.value = "0";
            if (ipo.sub_retail > 0) {
                elAllotSub.value = ipo.sub_retail;
                updateAllotment();
            }
            document.getElementById("calcActiveLabel").textContent = `${ipo.name} (${isPast ? "Past Listed GMP" : "Live GMP"})`;
            updateCalculator();
            showToast(`${isPast ? "Past" : "Live"} GMP for ${ipo.name}: ${sign}₹${gmpVal} (${sign}${gmpPct.toFixed(2)}%)`);
        } catch {
            showToast("Could not reach GMP feed.");
        } finally {
            btn.disabled = false;
            btn.textContent = "Fetch GMP";
        }
    };
    document.getElementById("liveLookupBtn")?.addEventListener("click", () => runLiveLookup());
    document.getElementById("liveLookupInput")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); runLiveLookup(); }
    });

    // ----------------------------------------------------------------------
    // Allotment Probability Calculator
    // ----------------------------------------------------------------------
    const elAllotSub = document.getElementById("allotSub");
    const elAllotApps = document.getElementById("allotApps");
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
    elAllotSub.addEventListener("input", updateAllotment);
    elAllotApps.addEventListener("input", updateAllotment);

    // ----------------------------------------------------------------------
    // RHP Summary Rendering (No stale data leak!)
    // ----------------------------------------------------------------------
    const renderSummary = (s) => {
        lastSummary = s;
        document.getElementById("summarySection").hidden = false;
        document.getElementById("sumCompanyName").textContent = s.company_name;
        document.getElementById("sumTypeBadge").textContent = `${s.issue_type} · ${s.exchange}`;
        document.getElementById("sumSourceBadge").textContent = s.is_sample ? "Sample Filing" : "Uploaded RHP";
        document.getElementById("sumMetaLine").textContent = `${s.filename} · ${s.pages_total} pages total (${s.pages_scanned} key pages analyzed)`;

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

        const est = s.gmp_estimate;
        renderEstimateCard(est, s.price_high);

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
            ["Open Date", d.open_date],
            ["Close Date", d.close_date],
            ["Allotment", d.allotment_date],
            ["Refunds", d.refund_date],
            ["Demat Credit", d.credit_date],
            ["Listing Date", d.listing_date],
        ].map(([lbl, val]) => `<div class="tl-item"><span>${lbl}</span><strong>${escapeHtml(val || "TBA")}</strong></div>`).join("");

        document.getElementById("sumObjectsList").innerHTML = (s.objects || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");
        document.getElementById("sumStrengthsList").innerHTML = (s.strengths || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");
        document.getElementById("sumRisksList").innerHTML = (s.risks || []).map(x => `<li>${escapeHtml(x)}</li>`).join("");

        const finWrap = document.getElementById("sumFinancialsWrap");
        if (s.financials && s.financials.length) {
            const maxRev = Math.max(...s.financials.map(f => Number(f.revenue_num || 0)), 1);
            finWrap.innerHTML = `
                <table class="data-table">
                    <thead><tr><th>Period</th><th>Revenue</th><th>PAT / Profit</th><th>EPS</th></tr></thead>
                    <tbody>
                        ${s.financials.map(f => `
                            <tr>
                                <td><strong>${escapeHtml(f.period)}</strong></td>
                                <td class="num">${escapeHtml(f.revenue)}</td>
                                <td class="num">${escapeHtml(f.pat)}</td>
                                <td class="num">${escapeHtml(f.eps || "—")}</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
                <div class="fin-bars">
                    ${s.financials.map(f => `
                        <div class="fin-bar-row">
                            <span>${escapeHtml(f.period)}</span>
                            <div class="cbar-track"><div class="fin-bar-fill" style="width:${Math.max(5, ((f.revenue_num || 0) / maxRev) * 100)}%"></div></div>
                            <strong class="num">${escapeHtml(f.revenue)}</strong>
                        </div>
                    `).join("")}
                </div>
            `;
        } else {
            finWrap.innerHTML = `<p class="muted" style="font-size:0.86rem;">Tabular financials could not be reliably extracted from this PDF layout — review the Restated Financial Information section in your RHP.</p>`;
        }

        // Sync to calculator cleanly WITHOUT carrying over stale NovaGrid values
        elLots.value = "1";
        elKostak.value = "0";
        elSauda.value = "0";
        if (s.price_high) {
            elPrice.value = s.price_high;
            elLotSize.value = s.lot_size || 1;
            const autoGmp = est ? est.estimated_gmp : (s.suggested_gmp ?? 0);
            syncSliderRange(s.price_high, autoGmp);
            elGmp.value = autoGmp;
            elSlider.value = autoGmp;
            document.getElementById("calcActiveLabel").textContent = `${s.company_name} (Auto-Est. GMP)`;
        } else {
            document.getElementById("calcActiveLabel").textContent = `${s.company_name} — Enter Price Band`;
            if (s.lot_size) elLotSize.value = s.lot_size;
            elGmp.value = "0";
            elSlider.value = "0";
        }
        updateCalculator();
        document.getElementById("summarySection").scrollIntoView({ behavior: "smooth", block: "start" });
    };

    // ----------------------------------------------------------------------
    // Upload, Sample, Clear, Copy, Print
    // ----------------------------------------------------------------------
    const dropZone = document.getElementById("dropZone");
    const fileInput = document.getElementById("rhpFileInput");
    const statusBox = document.getElementById("uploadStatus");

    const setStatus = (cls, text) => {
        statusBox.hidden = false;
        statusBox.className = `upload-status ${cls}`;
        statusBox.textContent = text;
    };

    const uploadRhpFile = async (file) => {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith(".pdf")) {
            setStatus("error", "Please select a valid .pdf RHP or DRHP file.");
            return;
        }
        document.getElementById("dropTitle").textContent = file.name;
        setStatus("loading", "Scanning RHP PDF chapters and estimating GMP...");

        const formData = new FormData();
        formData.append("rhp_pdf", file);
        try {
            const res = await fetch("/api/upload-rhp", { method: "POST", body: formData });
            const data = await res.json();
            if (!res.ok) {
                setStatus("error", data.error || "Could not summarize this PDF.");
                return;
            }
            setStatus("success", `Summarized "${data.filename}" (${data.pages_scanned}/${data.pages_total} key pages analyzed).`);
            renderSummary(data);
            showToast("RHP summary & GMP estimate ready!");
        } catch {
            setStatus("error", "Network error while uploading PDF.");
        }
    };

    document.getElementById("browseRhpBtn").addEventListener("click", () => fileInput.click());
    dropZone.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => uploadRhpFile(fileInput.files?.[0]));

    ["dragenter", "dragover"].forEach(ev => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach(ev => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove("dragover"); }));
    dropZone.addEventListener("drop", (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) uploadRhpFile(f);
    });

    document.getElementById("loadSampleBtn").addEventListener("click", async () => {
        setStatus("loading", "Loading sample RHP summary...");
        const res = await fetch("/api/sample-rhp");
        const data = await res.json();
        setStatus("success", "Loaded sample NovaGrid Energy RHP summary.");
        renderSummary(data);
    });

    document.getElementById("clearSummaryBtn").addEventListener("click", () => {
        lastSummary = null;
        document.getElementById("summarySection").hidden = true;
        document.getElementById("dropTitle").textContent = "Drop your RHP / DRHP PDF here";
        statusBox.hidden = true;
        fileInput.value = "";
        showToast("Cleared RHP summary.");
    });

    document.getElementById("printSummaryBtn").addEventListener("click", () => window.print());
    document.getElementById("copySummaryBtn").addEventListener("click", async () => {
        if (!lastSummary) return;
        const est = lastSummary.gmp_estimate;
        const lines = [
            `${lastSummary.company_name} (${lastSummary.issue_type} · ${lastSummary.exchange})`,
            `Issue Size: ${lastSummary.total_issue_size} | Price Band: ₹${lastSummary.price_low || "?"} - ₹${lastSummary.price_high || "?"} | Lot: ${lastSummary.lot_size || "?"}`,
            est ? `Auto-Est GMP: ${est.estimated_gmp >= 0 ? "+" : ""}₹${est.estimated_gmp} (${est.estimated_pct >= 0 ? "+" : ""}${est.estimated_pct}%)` : "",
            `Open: ${lastSummary.dates?.open_date} | Close: ${lastSummary.dates?.close_date} | Listing: ${lastSummary.dates?.listing_date}`,
        ].filter(Boolean).join("\n");
        try {
            await navigator.clipboard.writeText(lines);
            showToast("Summary copied!");
        } catch {
            showToast("Clipboard unavailable.");
        }
    });

    // ----------------------------------------------------------------------
    // Watchlist, Search, Status Filter & Category Tabs
    // ----------------------------------------------------------------------
    let watchlist = new Set();
    try {
        watchlist = new Set(JSON.parse(localStorage.getItem("ipopulse_watchlist") || "[]"));
    } catch {}
    const saveWatchlist = () => {
        try { localStorage.setItem("ipopulse_watchlist", JSON.stringify([...watchlist])); } catch {}
    };

    const syncWatchStars = () => {
        document.querySelectorAll("[data-watch]").forEach(btn => {
            const saved = watchlist.has(btn.dataset.watch);
            btn.textContent = saved ? "★" : "☆";
            btn.classList.toggle("saved", saved);
        });
    };

    let activeCatTab = "All";
    let showingPastArchive = false;
    const pastYearSelect = document.getElementById("pastYearSelect");

    const loadPastArchiveTable = async (year = "2026", force = false) => {
        const tbody = document.getElementById("ipoTableBody");
        const feedLbl = document.getElementById("trackerFeedSource");
        feedLbl.textContent = `Loading Past / Listed ${year} IPO Archive...`;
        try {
            const res = await fetch(`/api/past-ipos?year=${encodeURIComponent(year)}&refresh=${force ? "1" : "0"}`);
            const data = await res.json();
            feedLbl.textContent = `Past / Listed Archive (${year}) · ${data.count} IPOs · Click Check GMP to see final GMP`;
            tbody.innerHTML = (data.ipos || []).map(ipo => {
                const actPct = ipo.actual_listing_gain_pct;
                const actCls = (actPct ?? 0) > 0 ? "text-gain" : ((actPct ?? 0) < 0 ? "text-loss" : "");
                const sign = (actPct ?? 0) > 0 ? "+" : "";
                return `
                    <tr data-id="${escapeHtml(ipo.id)}" data-name="${escapeHtml(String(ipo.name).toLowerCase())}" data-cat="${escapeHtml(ipo.category)}" data-status="Listed">
                        <td><button type="button" class="star-watch" data-watch="${escapeHtml(ipo.id)}" aria-label="Toggle watchlist">☆</button></td>
                        <td><strong class="ipo-name">${escapeHtml(ipo.name)}</strong><span class="ipo-sub-pill">${escapeHtml(ipo.category)}${ipo.symbol ? ` · ${escapeHtml(ipo.symbol)}` : ""} · ₹${ipo.issue_size_cr} Cr</span></td>
                        <td><span class="status-pill status-listed">Listed</span></td>
                        <td class="num">₹${ipo.price_high}<br><small>Issue</small></td>
                        <td class="num"><small class="muted">Click Check</small></td>
                        <td class="num ${actCls} fw-700">${ipo.actual_listing_price != null ? `₹${ipo.actual_listing_price}` : "—"}<br><small>${actPct != null ? `${sign}${actPct}%` : ""}</small></td>
                        <td class="num">${ipo.ltp != null ? `₹${ipo.ltp}` : "—"}</td>
                        <td><small>Sub: ${escapeHtml(ipo.sub_label || "—")}</small></td>
                        <td><small>${escapeHtml(ipo.listing_date || "—")}</small></td>
                        <td class="no-print"><button type="button" class="btn btn-primary btn-xs" data-lookup-pick="${escapeHtml(ipo.name)}">Check GMP</button></td>
                    </tr>
                `;
            }).join("");
            syncWatchStars();
            filterTracker();
        } catch {
            feedLbl.textContent = "Could not load past archive.";
        }
    };

    const filterTracker = () => {
        const q = (document.getElementById("trackerSearch").value || "").trim().toLowerCase();
        const st = document.getElementById("trackerStatusFilter").value;
        document.querySelectorAll("#ipoTableBody tr").forEach(row => {
            const catMatch =
                activeCatTab === "All" ||
                activeCatTab === "Past" ||
                (activeCatTab === "Watchlist" && watchlist.has(row.dataset.id)) ||
                row.dataset.cat === activeCatTab;
            const stMatch = st === "All" || row.dataset.status === st;
            const qMatch = !q || (row.dataset.name || "").includes(q);
            row.style.display = (catMatch && stMatch && qMatch) ? "" : "none";
        });
    };

    document.getElementById("ipoTabs").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-ipo-cat]");
        if (!btn) return;
        document.querySelectorAll("#ipoTabs .chip").forEach(c => c.classList.remove("active"));
        btn.classList.add("active");
        activeCatTab = btn.dataset.ipoCat;
        if (activeCatTab === "Past") {
            showingPastArchive = true;
            if (pastYearSelect) pastYearSelect.hidden = false;
            loadPastArchiveTable(pastYearSelect?.value || "2026");
        } else {
            if (showingPastArchive) {
                showingPastArchive = false;
                if (pastYearSelect) pastYearSelect.hidden = true;
                document.getElementById("refreshLiveBtn")?.click();
            } else {
                filterTracker();
            }
        }
    });
    pastYearSelect?.addEventListener("change", () => loadPastArchiveTable(pastYearSelect.value));
    document.getElementById("trackerSearch").addEventListener("input", filterTracker);
    document.getElementById("trackerStatusFilter").addEventListener("change", filterTracker);

    // Refresh Live GMP Feed Table
    document.getElementById("refreshLiveBtn")?.addEventListener("click", async () => {
        const btn = document.getElementById("refreshLiveBtn");
        btn.disabled = true;
        btn.textContent = "Refreshing...";
        try {
            const res = await fetch("/api/ipos?refresh=1");
            const data = await res.json();
            document.getElementById("trackerFeedSource").textContent = `${data.source} · Star to Save to Watchlist`;
            const tbody = document.getElementById("ipoTableBody");
            tbody.innerHTML = (data.ipos || []).map(ipo => {
                const subHtml = (ipo.sub_qib > 0 || ipo.sub_nii > 0)
                    ? `<div class="sub-bars">
                        <div class="sb-row"><span>Q</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_qib * 2.5)}%" class="sb-q"></i></div><b>${ipo.sub_qib}x</b></div>
                        <div class="sb-row"><span>N</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_nii * 2.5)}%" class="sb-n"></i></div><b>${ipo.sub_nii}x</b></div>
                        <div class="sb-row"><span>R</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_retail * 2)}%" class="sb-r"></i></div><b>${ipo.sub_retail}x</b></div>
                      </div>`
                    : (ipo.sub_retail > 0
                        ? `<div class="sub-bars"><div class="sb-row"><span>All</span><div class="sb-track"><i style="width:${Math.min(100, ipo.sub_retail * 10)}%" class="sb-r"></i></div><b>${ipo.sub_retail}x</b></div></div>`
                        : `<small class="muted">${escapeHtml(ipo.sub_label || "Opens soon")}</small>`);
                const gmpCls = ipo.gmp > 0 ? "text-gain" : (ipo.gmp < 0 ? "text-loss" : "");
                const sign = ipo.gmp > 0 ? "+" : "";
                const payload = escapeHtml(JSON.stringify(ipo));
                return `
                    <tr data-id="${escapeHtml(ipo.id)}" data-name="${escapeHtml(String(ipo.name).toLowerCase())}" data-cat="${escapeHtml(ipo.category)}" data-status="${escapeHtml(ipo.status)}">
                        <td><button type="button" class="star-watch" data-watch="${escapeHtml(ipo.id)}" aria-label="Toggle watchlist">☆</button></td>
                        <td><strong class="ipo-name">${escapeHtml(ipo.name)}</strong><span class="ipo-sub-pill">${escapeHtml(ipo.category)} · ₹${ipo.issue_size_cr} Cr${ipo.pe_ratio ? ` · P/E ${ipo.pe_ratio}x` : ""}</span></td>
                        <td><span class="status-pill status-${escapeHtml(String(ipo.status).toLowerCase())}">${escapeHtml(ipo.status)}</span></td>
                        <td class="num">₹${ipo.price_low}–₹${ipo.price_high}<br><small>Lot: ${ipo.lot_size}</small></td>
                        <td class="num"><span class="${gmpCls} fw-700">${sign}₹${Math.round(ipo.gmp)}</span><br><small class="${gmpCls}">${sign}${Number(ipo.gain_pct).toFixed(2)}%</small></td>
                        <td class="num fw-700">₹${Math.round(ipo.est_listing_price)}</td>
                        <td class="num ${gmpCls} fw-700">${sign}${fmtINR(ipo.profit_per_lot, 0)}</td>
                        <td>${subHtml}</td>
                        <td><small>${escapeHtml(ipo.open_date)}<br>→ ${escapeHtml(ipo.close_date)}</small></td>
                        <td class="no-print"><button type="button" class="btn btn-primary btn-xs" data-load-ipo="${payload}">Calculate</button></td>
                    </tr>
                `;
            }).join("");
            syncWatchStars();
            filterTracker();
            showToast(`Updated ${data.ipos.length} live IPOs from ${data.source}`);
        } catch {
            showToast("Refresh failed — keeping current data.");
        } finally {
            btn.disabled = false;
            btn.textContent = "↻ Refresh Live GMP";
        }
    });

    document.addEventListener("click", (e) => {
        const pickBtn = e.target.closest("[data-lookup-pick]");
        if (pickBtn) {
            const name = pickBtn.dataset.lookupPick;
            document.getElementById("gmp-calculator").scrollIntoView({ behavior: "smooth" });
            runLiveLookup(name);
            return;
        }

        const wBtn = e.target.closest("[data-watch]");
        if (wBtn) {
            const id = wBtn.dataset.watch;
            if (watchlist.has(id)) {
                watchlist.delete(id);
                showToast("Removed from Watchlist");
            } else {
                watchlist.add(id);
                showToast("Saved to Watchlist");
            }
            saveWatchlist();
            syncWatchStars();
            filterTracker();
            return;
        }

        const btn = e.target.closest("[data-load-ipo]");
        if (!btn) return;
        try {
            const ipo = JSON.parse(btn.dataset.loadIpo);
            elPrice.value = ipo.price_high;
            elLotSize.value = ipo.lot_size;
            elLots.value = "1";
            syncSliderRange(ipo.price_high, ipo.gmp);
            elGmp.value = ipo.gmp;
            elSlider.value = ipo.gmp;
            elKostak.value = ipo.kostak || 0;
            elSauda.value = ipo.subject_to_sauda || 0;
            if (ipo.sub_retail > 0) {
                elAllotSub.value = ipo.sub_retail;
                updateAllotment();
            }
            document.getElementById("calcActiveLabel").textContent = ipo.name;
            updateCalculator();
            document.getElementById("gmp-calculator").scrollIntoView({ behavior: "smooth" });
            showToast(`Loaded "${ipo.name}" into Calculator & Allotment tool`);
        } catch {}
    });

    // Boot
    syncWatchStars();
    syncSliderRange(elPrice.value, Number(elGmp.value));
    updateCalculator();
    updateAllotment();
})();
