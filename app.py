"""
IPO Pulse — RHP PDF Summarizer & IPO Premium Suite (Flask Backend, Port 5001)

Features:
  - Smart RHP/DRHP PDF Summarizer (TOC-aware scanning via pypdf, multi-unit financial parser)
  - Multi-factor Auto GMP Estimator (transparent heuristic from RHP fundamentals)
  - Full IPO Premium Calculator Engine:
      * Est. Listing Price, Gain %, Investment, Lot Profit/Loss
      * Kostak & Subject-to-Sauda comparison
      * HNI Funding Cost & Break-Even Price
      * STCG (20%) / LTCG (12.5%) Tax & Brokerage/STT Estimator
  - Multi-Account Family Allotment Probability Calculator (exact binomial math)
  - Mainboard & SME IPO Tracker with Watchlist & Subscription Breakdown
  - Optional live-page probe disclaimer (GMP is unofficial unregulated data)
"""

import html as html_lib
import io
import json
import logging
import math
import os
import re
import secrets
import time
import warnings
import requests
from bs4 import BeautifulSoup
from flask import Flask, jsonify, render_template, request
from pypdf import PdfReader
from werkzeug.exceptions import HTTPException

warnings.filterwarnings("ignore")

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ipo_pulse")

IS_VERCEL = bool(os.environ.get("VERCEL") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"))
REQUEST_TIMEOUT = 3.5 if IS_VERCEL else 10.0
PAST_REQUEST_TIMEOUT = 4.5 if IS_VERCEL else 15.0

LIVE_REPORT_URL = "https://www.investorgain.com/report/live-ipo-gmp/331/"
SUB_REPORT_URL = "https://www.investorgain.com/report/ipo-subscription-live/333/"
PAST_REPORT_URL = "https://www.investorgain.com/report/ipo-gmp-performance-tracker/377/"
LIVE_BASE_URL = "https://www.investorgain.com"
LIVE_CACHE = {"ts": 0.0, "ipos": [], "source": "Offline Sample", "error": None}
PAST_CACHE = {}  # year -> {"ts": float, "ipos": list}
LIVE_CACHE_TTL = 300  # 5 minutes cache
PAST_CACHE_TTL = 600  # 10 minutes cache

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# Vercel / serverless deployment bundles are read-only; only /tmp is writable.
UPLOAD_DIR = "/tmp/ipo_pulse_uploads" if IS_VERCEL else os.path.join(BASE_DIR, "uploads")
try:
    os.makedirs(UPLOAD_DIR, exist_ok=True)
except OSError as exc:
    logger.warning("Could not create UPLOAD_DIR %s: %s (PDF uploads stay in-memory)", UPLOAD_DIR, exc)

app = Flask(
    __name__,
    template_folder=os.path.join(BASE_DIR, "templates"),
    static_folder=os.path.join(BASE_DIR, "static"),
)
app.secret_key = os.environ.get("FLASK_SECRET_KEY") or secrets.token_hex(24)
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024  # 50 MB RHP PDF limit


def _load_asset_text(rel_path: str) -> str:
    """Reads a static asset from static/ or public/static/ for bulletproof Vercel inlining."""
    for base in (os.path.join(BASE_DIR, "static"), os.path.join(BASE_DIR, "public", "static")):
        full = os.path.join(base, rel_path)
        if os.path.exists(full):
            try:
                with open(full, "r", encoding="utf-8") as f:
                    return f.read()
            except OSError as exc:
                logger.warning("Failed reading asset %s: %s", full, exc)
    return ""


INLINED_CSS = _load_asset_text("style.css") if IS_VERCEL else ""
INLINED_JS = _load_asset_text("app.js") if IS_VERCEL else ""


# ==============================================================================
# 1. IPO PREMIUM-STYLE TRACKER DATASET (Illustrative Offline Snapshot)
# ==============================================================================
SAMPLE_IPOS = [
    {
        "id": "demo-nova-tech",
        "name": "NovaGrid Energy Systems Ltd.",
        "category": "Mainboard",
        "status": "Open",
        "open_date": "18 Dec 2026",
        "close_date": "22 Dec 2026",
        "allotment_date": "23 Dec 2026",
        "listing_date": "26 Dec 2026",
        "registrar": "KFin Technologies Ltd.",
        "price_low": 340,
        "price_high": 358,
        "lot_size": 41,
        "issue_size_cr": 1240,
        "fresh_issue_cr": 890,
        "ofs_cr": 350,
        "pe_ratio": 15.6,
        "gmp": 78,
        "kostak": 1800,
        "subject_to_sauda": 2650,
        "sub_qib": 14.8,
        "sub_nii": 22.4,
        "sub_retail": 9.6,
    },
    {
        "id": "demo-aether-pharma",
        "name": "Aether BioPharma India Ltd.",
        "category": "Mainboard",
        "status": "Upcoming",
        "open_date": "24 Dec 2026",
        "close_date": "29 Dec 2026",
        "allotment_date": "30 Dec 2026",
        "listing_date": "02 Jan 2027",
        "registrar": "Link Intime India Pvt. Ltd.",
        "price_low": 490,
        "price_high": 515,
        "lot_size": 29,
        "issue_size_cr": 860,
        "fresh_issue_cr": 520,
        "ofs_cr": 340,
        "pe_ratio": 24.2,
        "gmp": 42,
        "kostak": 900,
        "subject_to_sauda": 1050,
        "sub_qib": 0.0,
        "sub_nii": 0.0,
        "sub_retail": 0.0,
    },
    {
        "id": "demo-kaveri-foods",
        "name": "Kaveri Heritage Foods Ltd.",
        "category": "Mainboard",
        "status": "Closed",
        "open_date": "11 Dec 2026",
        "close_date": "15 Dec 2026",
        "allotment_date": "16 Dec 2026",
        "listing_date": "19 Dec 2026",
        "registrar": "Bigshare Services Pvt. Ltd.",
        "price_low": 210,
        "price_high": 222,
        "lot_size": 67,
        "issue_size_cr": 540,
        "fresh_issue_cr": 300,
        "ofs_cr": 240,
        "pe_ratio": 19.8,
        "gmp": 11,
        "kostak": 250,
        "subject_to_sauda": 520,
        "sub_qib": 3.2,
        "sub_nii": 5.9,
        "sub_retail": 4.1,
    },
    {
        "id": "demo-orion-precision",
        "name": "Orion Precision SME Ltd.",
        "category": "SME",
        "status": "Open",
        "open_date": "19 Dec 2026",
        "close_date": "23 Dec 2026",
        "allotment_date": "24 Dec 2026",
        "listing_date": "29 Dec 2026",
        "registrar": "Maashitla Securities Pvt. Ltd.",
        "price_low": 118,
        "price_high": 124,
        "lot_size": 1000,
        "issue_size_cr": 48,
        "fresh_issue_cr": 48,
        "ofs_cr": 0,
        "pe_ratio": 12.4,
        "gmp": 34,
        "kostak": 0,
        "subject_to_sauda": 28000,
        "sub_qib": 6.4,
        "sub_nii": 38.2,
        "sub_retail": 51.7,
    },
    {
        "id": "demo-velox-logistics",
        "name": "Velox ColdChain SME Ltd.",
        "category": "SME",
        "status": "Upcoming",
        "open_date": "26 Dec 2026",
        "close_date": "30 Dec 2026",
        "allotment_date": "31 Dec 2026",
        "listing_date": "04 Jan 2027",
        "registrar": "Skyline Financial Services",
        "price_low": 88,
        "price_high": 94,
        "lot_size": 1200,
        "issue_size_cr": 36,
        "fresh_issue_cr": 36,
        "ofs_cr": 0,
        "pe_ratio": 31.5,
        "gmp": -6,
        "kostak": 0,
        "subject_to_sauda": 0,
        "sub_qib": 0.0,
        "sub_nii": 0.0,
        "sub_retail": 0.0,
    },
]

REGISTRAR_LINKS = [
    {"name": "KFin Technologies (KFintech)", "url": "https://ris.kfintech.com/ipostatus/"},
    {"name": "Link Intime (MUFG Intime)", "url": "https://in.mpms.mufg.com/Initial_Offer/public-issues.html"},
    {"name": "Bigshare Services", "url": "https://ipo.bigshareonline.com/ipo_status.html"},
    {"name": "BSE India Allotment Check", "url": "https://www.bseindia.com/investors/appli_check.aspx"},
    {"name": "NSE India Bid Verification", "url": "https://www.nseindia.com/products/dynaContent/equities/ipos/ipo_login.jsp"},
]

SAMPLE_RHP_SUMMARY = {
    "filename": "Sample_NovaGrid_Energy_RHP.pdf",
    "pages_total": 348,
    "pages_scanned": 348,
    "is_sample": True,
    "company_name": "NovaGrid Energy Systems Limited",
    "issue_type": "Mainboard",
    "exchange": "NSE & BSE",
    "overview": (
        "NovaGrid Energy Systems Limited designs, manufactures, and deploys grid-scale battery storage systems, "
        "smart solar inverters, and industrial energy management software across India. Operating 3 ISO-certified "
        "manufacturing units in Gujarat and Pune, the company serves utilities, commercial campuses, and renewable IPPs."
    ),
    "price_low": 340,
    "price_high": 358,
    "lot_size": 41,
    "fresh_issue": "₹890.00 Cr",
    "offer_for_sale": "₹350.00 Cr",
    "total_issue_size": "₹1,240.00 Cr",
    "face_value": "₹10 per Equity Share",
    "registrar": "KFin Technologies Limited",
    "lead_managers": "ICICI Securities, Kotak Mahindra Capital, JM Financial",
    "suggested_gmp": 78,
    "dates": {
        "open_date": "18 Dec 2026",
        "close_date": "22 Dec 2026",
        "allotment_date": "23 Dec 2026",
        "refund_date": "24 Dec 2026",
        "credit_date": "24 Dec 2026",
        "listing_date": "26 Dec 2026",
    },
    "objects": [
        "Capital expenditure of ₹460 Cr for expanding lithium-iron-phosphate (LFP) battery pack capacity in Gujarat.",
        "Repayment or prepayment of certain outstanding borrowings amounting to ₹240 Cr to reduce finance costs.",
        "Investment of ₹95 Cr in R&D for next-generation grid-forming inverters and cloud EMS analytics.",
        "General corporate purposes and working capital requirements.",
    ],
    "financials": [
        {"period": "FY 2024", "revenue": "₹612.4 Cr", "revenue_num": 612.4, "pat": "₹48.2 Cr", "pat_num": 48.2, "net_worth": "₹294.0 Cr", "eps": "₹8.12"},
        {"period": "FY 2025", "revenue": "₹948.7 Cr", "revenue_num": 948.7, "pat": "₹96.5 Cr", "pat_num": 96.5, "net_worth": "₹418.6 Cr", "eps": "₹14.48"},
        {"period": "FY 2026", "revenue": "₹1,384.2 Cr", "revenue_num": 1384.2, "pat": "₹168.9 Cr", "pat_num": 168.9, "net_worth": "₹612.3 Cr", "eps": "₹22.90"},
    ],
    "risks": [
        "Raw material concentration: Over 58% of battery cell procurement relies on imported suppliers subject to FX volatility.",
        "Customer concentration: Top 5 utility clients contributed roughly 46% of FY 2026 operating revenue.",
        "Working capital intensity: Long utility tender cycles and warranty reserves may pressure near-term operating cash flows.",
        "Pending regulatory and indirect tax proceedings disclosed in the Outstanding Litigation section.",
    ],
    "strengths": [
        "Consistent top-line growth (~50% CAGR from FY 2024 to FY 2026) with expanding PAT margins from 7.9% to 12.2%.",
        "Strong order book visibility backed by multi-year renewable grid storage contracts.",
        "Planned debt reduction of ₹240 Cr post-IPO expected to strengthen interest coverage and ROE.",
    ],
    "executive_summary": [
        "NovaGrid Energy Systems is raising ₹1,240.00 Cr (₹890 Cr Fresh + ₹350 Cr OFS) at a price band of ₹340 – ₹358 per share.",
        "Minimum retail application is 1 lot of 41 shares (₹14,678 at the upper band).",
        "Revenue grew from ₹612.4 Cr (FY24) to ₹1,384.2 Cr (FY26), while PAT rose more than 3.5× to ₹168.9 Cr.",
        "Proceeds primarily fund manufacturing expansion (₹460 Cr) and debt repayment (₹240 Cr).",
    ],
}


# ==============================================================================
# 1B. REAL LIVE IPO & GMP FEED (InvestorGain Public HTML + Safe Fallback)
# ==============================================================================
_STATUS_MAP = {
    "O": "Open",
    "U": "Upcoming",
    "C": "Closed",
    "CT": "Closed",
    "L": "Listed",
    "LT": "Listed",
    "LP": "Listed",
    "LN": "Listed",
}


def fetch_subscription_map():
    """Fetches exact QIB / NII / Retail subscription breakdown by IPO ~id from report 333."""
    try:
        r = requests.get(SUB_REPORT_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=REQUEST_TIMEOUT)
        if r.status_code != 200:
            return {}
        rows = _extract_json_rows_from_report(r.text)
        sub_map = {}
        for obj in rows:
            ipo_id = obj.get("~id")
            if not ipo_id:
                continue
            sub_map[str(ipo_id)] = {
                "sub_qib": round(_parse_float(obj.get("QIB"), 0.0), 2),
                "sub_nii": round(_parse_float(obj.get("NII"), 0.0), 2),
                "sub_retail": round(_parse_float(obj.get("RII"), 0.0), 2),
                "sub_total": round(_parse_float(obj.get("Total"), 0.0), 2),
            }
        return sub_map
    except Exception:
        return {}


def _clean_html_text(raw: str) -> str:
    if not raw:
        return ""
    txt = html_lib.unescape(str(raw))
    return re.sub(r"\s+", " ", BeautifulSoup(txt, "html.parser").get_text(" ", strip=True)).strip()


def _parse_float(raw, default=0.0) -> float:
    if raw is None:
        return default
    # MUST unescape HTML entities (e.g. &#8377; for ₹) BEFORE stripping non-digits!
    txt = html_lib.unescape(str(raw))
    txt = BeautifulSoup(txt, "html.parser").get_text(" ", strip=True)
    m = re.search(r"-?\d[\d,]*(?:\.\d+)?", txt)
    if not m:
        return default
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return default


def _parse_int(raw, default=0) -> int:
    if raw is None:
        return default
    m = re.search(r"(\d+)", str(raw).replace(",", ""))
    return int(m.group(1)) if m else default


def _extract_json_rows_from_report(page_html: str):
    """Decodes the Next.js flight payload containing 'reportTableData' using strict JSON parsing."""
    decoder = json.JSONDecoder()
    for m in re.finditer(r"self\.__next_f\.push\(\[\d+,\s*", page_html):
        pos = m.end()
        if pos >= len(page_html) or page_html[pos] != '"':
            continue
        try:
            payload, _ = decoder.raw_decode(page_html, pos)
        except json.JSONDecodeError:
            continue
        if "reportTableData" not in payload:
            continue
        key_idx = payload.find('"reportTableData":')
        if key_idx == -1:
            continue
        arr_idx = payload.find("[", key_idx)
        if arr_idx == -1:
            continue
        try:
            rows, _ = decoder.raw_decode(payload, arr_idx)
            if isinstance(rows, list) and rows:
                return rows
        except json.JSONDecodeError:
            continue
    return []


def fetch_exact_detail_gmp(detail_path: str):
    """Fetches exact 'GMP Today is ₹X' from an IPO's public InvestorGain detail page."""
    if not detail_path:
        return None
    url = detail_path if detail_path.startswith("http") else (LIVE_BASE_URL + detail_path)
    try:
        r = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=REQUEST_TIMEOUT)
        if r.status_code != 200:
            return None
        m = re.search(r"GMP\s+Today\s+is\s*₹?\s*(-?\d+(?:\.\d+)?)", r.text, re.I)
        if m:
            return float(m.group(1))
        meta = re.search(r'<meta\s+name="description"\s+content="([^"]+)"', r.text, re.I)
        if meta:
            m2 = re.search(r"₹\s*(-?\d+(?:\.\d+)?)", meta.group(1))
            if m2:
                return float(m2.group(1))
    except Exception:
        return None
    return None


def fetch_live_ipos(force: bool = False):
    """Returns real current Indian IPOs + live GMP (cached 5 min), with clean fallback."""
    now = time.time()
    if not force and LIVE_CACHE["ipos"] and (now - LIVE_CACHE["ts"] < LIVE_CACHE_TTL):
        return LIVE_CACHE["ipos"], LIVE_CACHE["source"], None

    try:
        r = requests.get(LIVE_REPORT_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=REQUEST_TIMEOUT)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")

        raw_rows = _extract_json_rows_from_report(r.text)
        sub_map = fetch_subscription_map()
        live_list = []
        for obj in raw_rows:
            name_html = obj.get("Name", "")
            href_m = re.search(r'href="([^"]+)"', name_html)
            detail_path = href_m.group(1) if href_m else ""
            raw_name = obj.get("~ipo_name") or _clean_html_text(name_html)
            raw_name = re.sub(r"\s+", " ", html_lib.unescape(raw_name)).strip()
            if not raw_name:
                continue

            status_code = str(obj.get("~ipo_status1", "U")).upper()
            status = _STATUS_MAP.get(status_code, "Upcoming")
            cat_code = str(obj.get("~ipo_category1", "IPO")).upper()
            category = "SME" if "SME" in cat_code else "Mainboard"

            price = _parse_float(obj.get("Price (₹)"), 0.0)
            lot = _parse_int(obj.get("Lot"), 0)
            if price <= 0 and status != "Upcoming":
                continue

            gmp_pct_calc = _parse_float(obj.get("~gmp_percent_calc"), 0.0)
            gmp_rs = round(price * (gmp_pct_calc / 100.0)) if price > 0 else 0
            max_gmp = _parse_float(obj.get("~max_gmp1"), 0.0)
            issue_size_cr = _parse_float(obj.get("IPO Size"), 0.0)
            pe_val = _parse_float(obj.get("~P/E"), 0.0)
            sub_text = _clean_html_text(obj.get("Sub", "-"))
            sub_num = _parse_float(sub_text, 0.0)
            updated_on = _clean_html_text(obj.get("Updated-On", ""))

            ipo_id_str = str(obj.get("~id", ""))
            sub_detail = sub_map.get(ipo_id_str, {})
            sub_qib = sub_detail.get("sub_qib", 0.0)
            sub_nii = sub_detail.get("sub_nii", 0.0)
            sub_retail = sub_detail.get("sub_retail", 0.0) or round(sub_num, 2)
            sub_total = sub_detail.get("sub_total", 0.0) or round(sub_num, 2)

            live_list.append({
                "id": f"live-{ipo_id_str or secrets.token_hex(3)}",
                "name": raw_name,
                "category": category,
                "status": status,
                "open_date": _clean_html_text(obj.get("Open", "TBA")),
                "close_date": _clean_html_text(obj.get("Close", "TBA")),
                "allotment_date": _clean_html_text(obj.get("BoA Dt", "TBA")),
                "listing_date": _clean_html_text(obj.get("Listing", "TBA")),
                "registrar": "Check Official Portal",
                "price_low": price,
                "price_high": price,
                "lot_size": lot,
                "issue_size_cr": round(issue_size_cr, 2),
                "pe_ratio": round(pe_val, 2) if pe_val > 0 else 0,
                "gmp": gmp_rs,
                "gmp_pct_live": round(gmp_pct_calc, 2),
                "max_gmp": round(max_gmp, 2),
                "kostak": 0,
                "subject_to_sauda": 0,
                "sub_qib": sub_qib,
                "sub_nii": sub_nii,
                "sub_retail": sub_retail,
                "sub_label": f"{sub_total}x" if sub_total > 0 else (sub_text if sub_text and sub_text != "-" else "0x"),
                "updated_on": updated_on,
                "detail_path": detail_path,
                "is_live": True,
                "is_past": status == "Listed",
            })

        if not live_list:
            raise RuntimeError("No IPO rows parsed from live page")

        order_rank = {"Open": 0, "Closed": 1, "Upcoming": 2, "Listed": 3}
        live_list.sort(key=lambda x: order_rank.get(x["status"], 4))
        LIVE_CACHE["ts"] = now
        LIVE_CACHE["ipos"] = live_list
        LIVE_CACHE["source"] = "Live Market Feed (InvestorGain)"
        LIVE_CACHE["error"] = None
        return LIVE_CACHE["ipos"], LIVE_CACHE["source"], None
    except Exception as exc:
        LIVE_CACHE["error"] = str(exc)
        if LIVE_CACHE["ipos"]:
            return LIVE_CACHE["ipos"], LIVE_CACHE["source"] + " (cached)", str(exc)
        return SAMPLE_IPOS, "Offline Sample Data", str(exc)


def _parse_price_and_pct(raw_html: str):
    """Extracts (price_float_or_None, pct_float_or_None) from HTML like '₹112.00 (1.82%)'."""
    txt = _clean_html_text(raw_html)
    if not txt or "₹-" in txt or txt == "-":
        return None, None
    pm = re.search(r"₹\s*([\d,]+(?:\.\d+)?)", txt)
    pctm = re.search(r"\((-?\d+(?:\.\d+)?)\s*%\)", txt)
    price = _parse_float(pm.group(1), None) if pm else None
    pct = _parse_float(pctm.group(1), None) if pctm else None
    return price, pct


def fetch_past_ipos(year: str = "2026", force: bool = False):
    """Fetches real past/listed IPOs from InvestorGain Performance Tracker (report 377)."""
    year = str(year) if str(year) in ("2026", "2025", "2024") else "2026"
    now = time.time()
    cached = PAST_CACHE.get(year)
    if not force and cached and cached["ipos"] and (now - cached["ts"] < PAST_CACHE_TTL):
        return cached["ipos"], None

    url = f"{PAST_REPORT_URL}?year={year}" if year != "2026" else PAST_REPORT_URL
    try:
        r = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=PAST_REQUEST_TIMEOUT)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        raw_rows = _extract_json_rows_from_report(r.text)
        past_list = []
        for obj in raw_rows:
            raw_name = _clean_html_text(obj.get("IPO", ""))
            # Strip trailing badge text like "SME" that comes from embedded span
            raw_name = re.sub(r"\s+(SME|IPO|NSE SME|BSE SME)$", "", raw_name, flags=re.I).strip()
            if not raw_name:
                continue
            issue_price = _parse_float(obj.get("Price"), 0.0)
            if issue_price <= 0:
                continue
            cat_code = str(obj.get("~IPO_Category", "IPO")).upper()
            category = "SME" if "SME" in cat_code else "Mainboard"
            listing_price, listing_gain_pct = _parse_price_and_pct(obj.get("Listing Price", ""))
            close_price, close_gain_pct = _parse_price_and_pct(obj.get("Listing Day Close", ""))
            ltp_price, ltp_gain_pct = _parse_price_and_pct(obj.get("Closing Price (LTP)", ""))
            if listing_gain_pct is None and obj.get("~str_listing_gain_in_per") not in (None, ""):
                listing_gain_pct = _parse_float(obj.get("~str_listing_gain_in_per"), None)

            past_list.append({
                "id": f"past-{obj.get('~id', secrets.token_hex(3))}",
                "name": raw_name,
                "symbol": _clean_html_text(obj.get("Symbol", "")),
                "category": category,
                "status": "Listed",
                "is_past": True,
                "year": year,
                "listing_date": _clean_html_text(obj.get("Listing Dt", "—")),
                "open_date": "Listed",
                "close_date": _clean_html_text(obj.get("Listing Dt", "—")),
                "allotment_date": "Completed",
                "price_low": issue_price,
                "price_high": issue_price,
                "lot_size": 0,  # report 377 doesn't include lot size
                "issue_size_cr": round(_parse_float(obj.get("Size"), 0.0), 2),
                "sub_label": _clean_html_text(obj.get("Sub", "-")) or "—",
                "sub_retail": _parse_float(obj.get("Sub"), 0.0),
                "sub_qib": 0.0,
                "sub_nii": 0.0,
                "actual_listing_price": listing_price,
                "actual_listing_gain_pct": round(listing_gain_pct, 2) if listing_gain_pct is not None else None,
                "listing_day_close": close_price,
                "listing_day_close_pct": round(close_gain_pct, 2) if close_gain_pct is not None else None,
                "ltp": ltp_price,
                "ltp_gain_pct": round(ltp_gain_pct, 2) if ltp_gain_pct is not None else None,
                "gmp": None,
                "gmp_pct_live": None,
                "updated_on": _clean_html_text(obj.get("~Last Updated", "")),
                "detail_path": str(obj.get("~URLRewrite_Folder_Name", "") or ""),
            })

        PAST_CACHE[year] = {"ts": now, "ipos": past_list}
        return past_list, None
    except Exception as exc:
        if cached and cached["ipos"]:
            return cached["ipos"], str(exc)
        return [], str(exc)


def _score_name_match(query: str, candidate: str) -> float:
    stop = {"limited", "ltd", "india", "private", "pvt", "ipo", "sme", "nse", "bse", "the", "of", "and", "company"}
    q_raw = re.sub(r"\s+", " ", query.lower()).strip()
    c_raw = re.sub(r"\s+", " ", candidate.lower()).strip()
    if not q_raw or not c_raw:
        return 0.0
    if q_raw == c_raw:
        return 1.0
    if q_raw in c_raw or c_raw in q_raw:
        return 0.92

    def tokenize(s):
        return {w for w in re.findall(r"[a-z0-9]+", s) if len(w) >= 2 and w not in stop}

    qt = tokenize(q_raw) or set(re.findall(r"[a-z0-9]+", q_raw))
    ct = tokenize(c_raw) or set(re.findall(r"[a-z0-9]+", c_raw))
    inter = len(qt & ct)
    if inter == 0:
        return 0.0
    return round(inter / max(1, min(len(qt), len(ct))), 3)


def search_ipos_live_and_past(company_name: str, force_fetch: bool = False, include_past: bool = True, max_suggestions: int = 5):
    """
    Searches BOTH live/current IPOs (report 331) and past/listed IPO archives (report 377: 2026, 2025, 2024).
    Returns (best_enriched_match_or_None, suggestions_list).
    """
    if not company_name:
        return None, []

    pool = []
    live_ipos, source, _ = fetch_live_ipos(force=force_fetch)
    if live_ipos and source != "Offline Sample Data":
        for x in live_ipos:
            item = dict(x)
            item["is_past"] = item.get("status") == "Listed"
            pool.append(item)

    if include_past:
        for yr in ("2026", "2025", "2024"):
            # Stop loading older years early if we already have an exact match in current/recent year
            if yr != "2026" and any(_score_name_match(company_name, p["name"]) >= 0.92 for p in pool):
                break
            past_rows, _ = fetch_past_ipos(year=yr, force=force_fetch if yr == "2026" else False)
            pool.extend(past_rows)

    # Merge live + past records for the same IPO name so Listed IPOs keep BOTH lot_size AND actual_listing_price!
    merged_by_name = {}
    for p in pool:
        key = p["name"].lower().strip()
        if key not in merged_by_name:
            merged_by_name[key] = dict(p)
        else:
            existing = merged_by_name[key]
            # Always enrich with report 377 actual listing / LTP data and report 331 lot_size / Q-N-R subscription!
            if p.get("actual_listing_price") is not None and existing.get("actual_listing_price") is None:
                for k in (
                    "actual_listing_price",
                    "actual_listing_gain_pct",
                    "listing_day_close",
                    "listing_day_close_pct",
                    "ltp",
                    "ltp_gain_pct",
                    "symbol",
                    "year",
                ):
                    if p.get(k) is not None:
                        existing[k] = p[k]
                existing["status"] = "Listed"
                existing["is_past"] = True
            elif p.get("is_past") and not existing.get("is_past"):
                combined = dict(p)
                if not combined.get("lot_size") and existing.get("lot_size"):
                    combined["lot_size"] = existing["lot_size"]
                for k in ("open_date", "close_date", "allotment_date", "pe_ratio", "max_gmp", "sub_qib", "sub_nii"):
                    if existing.get(k) and (not combined.get(k) or combined.get(k) in ("Listed", "Completed", "—", 0)):
                        combined[k] = existing[k]
                if existing.get("issue_size_cr") and not combined.get("issue_size_cr"):
                    combined["issue_size_cr"] = existing["issue_size_cr"]
                merged_by_name[key] = combined
            if not existing.get("lot_size") and p.get("lot_size"):
                existing["lot_size"] = p["lot_size"]
            for k in ("sub_qib", "sub_nii"):
                if not existing.get(k) and p.get(k):
                    existing[k] = p[k]

    scored = []
    for key, p in merged_by_name.items():
        sc = _score_name_match(company_name, p["name"])
        if sc >= 0.5:
            scored.append((sc, 0 if not p.get("is_past") else 1, p))

    if not scored:
        return None, []

    # Sort by highest match score, preferring live/current over past if tied
    scored.sort(key=lambda t: (-t[0], t[1]))
    best_score, _, best_raw = scored[0]
    if best_score < 0.6:
        return None, []

    result = dict(best_raw)
    exact_gmp = fetch_exact_detail_gmp(result.get("detail_path", ""))
    if exact_gmp is not None:
        result["gmp"] = exact_gmp
        if result["price_high"] > 0:
            result["gmp_pct_live"] = round((exact_gmp / result["price_high"]) * 100.0, 2)
        result["detail_verified"] = True
    else:
        if result.get("gmp") is None:
            result["gmp"] = 0.0
            result["gmp_pct_live"] = 0.0
        result["detail_verified"] = False

    result["match_confidence"] = best_score
    result["est_listing_price"] = round(result["price_high"] + float(result["gmp"] or 0), 2)
    result["gain_pct"] = round((float(result["gmp"] or 0) / result["price_high"]) * 100.0, 2) if result["price_high"] > 0 else 0.0

    suggestions = [
        {"name": p["name"], "status": p["status"], "year": p.get("year", "2026"), "is_past": bool(p.get("is_past"))}
        for _, _, p in scored[:max_suggestions]
    ]
    return result, suggestions


def match_live_ipo_by_name(company_name: str, force_fetch: bool = False):
    """Finds the closest live or past/listed IPO matching an uploaded RHP company name."""
    best, _ = search_ipos_live_and_past(company_name, force_fetch=force_fetch, include_past=True)
    return best


# ==============================================================================
# 2. GMP, TAX, BROKERAGE & ALLOTMENT CALCULATOR ENGINES
# ==============================================================================
def _extract_cr_value(amount_str: str):
    if not amount_str or "not specified" in amount_str.lower():
        return None
    m = re.search(r"([\d,]+(?:\.\d+)?)", amount_str)
    if not m:
        return None
    val = float(m.group(1).replace(",", ""))
    low = amount_str.lower()
    if "lakh" in low:
        return val / 100.0
    if "million" in low or "mn" in low:
        return val * 0.1
    return val


def estimate_gmp_from_rhp(
    price_high: float | None,
    issue_type: str = "Mainboard",
    fresh_issue_str: str = "",
    ofs_str: str = "",
    total_issue_str: str = "",
    financials: list | None = None,
    objects: list | None = None,
    risks: list | None = None,
    full_text: str = "",
):
    """Multi-factor heuristic GMP estimator derived strictly from RHP disclosures."""
    financials = financials or []
    objects = objects or []
    risks = risks or []
    corpus = " ".join([str(x) for x in objects + risks] + [full_text[:18000]]).lower()

    pct = 8.0
    factors = []
    score = 50
    signals_found = 0

    fresh_cr = _extract_cr_value(fresh_issue_str)
    ofs_cr = _extract_cr_value(ofs_str)
    total_cr = _extract_cr_value(total_issue_str)
    if fresh_cr is not None and (ofs_cr is not None or total_cr is not None):
        denom = total_cr if (total_cr and total_cr > 0) else (fresh_cr + (ofs_cr or 0))
        if denom > 0:
            fresh_ratio = max(0.0, min(1.0, fresh_cr / denom))
            signals_found += 1
            if fresh_ratio >= 0.70:
                delta, score_d, detail = 9.0, 14, f"High fresh issue ({fresh_ratio*100:.0f}%) funds growth"
            elif fresh_ratio >= 0.40:
                delta, score_d, detail = 4.5, 7, f"Balanced fresh/OFS mix ({fresh_ratio*100:.0f}% fresh)"
            else:
                delta, score_d, detail = -2.5, -5, f"Mostly OFS ({(1-fresh_ratio)*100:.0f}% exit by existing holders)"
            pct += delta
            score += score_d
            factors.append({"label": "Issue Structure", "impact": f"{delta:+.1f}%", "tone": "pos" if delta >= 0 else "neg", "detail": detail})

    if len(financials) >= 2:
        first_rev = float(financials[0].get("revenue_num") or 0)
        last_rev = float(financials[-1].get("revenue_num") or 0)
        first_pat = float(financials[0].get("pat_num") or 0)
        last_pat = float(financials[-1].get("pat_num") or 0)
        if first_rev > 0 and last_rev > 0:
            signals_found += 1
            rev_growth = ((last_rev - first_rev) / first_rev) * 100.0
            if rev_growth >= 50:
                delta, score_d, detail = 10.0, 16, f"Strong revenue expansion (+{rev_growth:.0f}%)"
            elif rev_growth >= 15:
                delta, score_d, detail = 5.0, 9, f"Healthy revenue growth (+{rev_growth:.0f}%)"
            elif rev_growth >= 0:
                delta, score_d, detail = 1.0, 2, f"Modest revenue growth (+{rev_growth:.0f}%)"
            else:
                delta, score_d, detail = -7.0, -12, f"Revenue declined ({rev_growth:.0f}%)"
            pct += delta
            score += score_d
            factors.append({"label": "Revenue Growth", "impact": f"{delta:+.1f}%", "tone": "pos" if delta >= 0 else "neg", "detail": detail})

        if last_pat > 0 and first_pat > 0:
            signals_found += 1
            pat_growth = ((last_pat - first_pat) / first_pat) * 100.0
            if pat_growth >= 60:
                delta, score_d, detail = 8.0, 12, f"Profit surged (+{pat_growth:.0f}% PAT)"
            elif pat_growth >= 15:
                delta, score_d, detail = 4.0, 6, f"Steady profit growth (+{pat_growth:.0f}%)"
            else:
                delta, score_d, detail = -1.0, -2, f"Soft profit trajectory ({pat_growth:+.0f}%)"
            pct += delta
            score += score_d
            factors.append({"label": "Profitability (PAT)", "impact": f"{delta:+.1f}%", "tone": "pos" if delta >= 0 else "neg", "detail": detail})
        elif last_pat < 0:
            signals_found += 1
            pct -= 10.0
            score -= 18
            factors.append({"label": "Profitability (PAT)", "impact": "-10.0%", "tone": "neg", "detail": "Reported net loss in latest period"})

    obj_text = " ".join(objects).lower()
    if obj_text:
        pos_hits = sum(1 for kw in ("expansion", "capacity", "capex", "repayment", "debt", "r&d", "manufacturing", "research", "technology", "solar", "battery") if kw in obj_text)
        if pos_hits >= 2:
            pct += 4.5
            score += 8
            signals_found += 1
            factors.append({"label": "Use of Proceeds", "impact": "+4.5%", "tone": "pos", "detail": "Growth capex, R&D, or debt repayment focus"})
        elif "general corporate" in obj_text and pos_hits == 0:
            pct -= 1.5
            score -= 3
            factors.append({"label": "Use of Proceeds", "impact": "-1.5%", "tone": "neg", "detail": "Mostly general corporate purposes"})

    risk_keywords = ("loss", "litigation", "penalty", "default", "negative cash", "concentration", "import", "volatility", "regulatory", "pending", "decline")
    pos_keywords = ("leader", "cagr", "order book", "recurring", "margin", "expanding", "award", "certified", "patent", "market share")
    r_hits = sum(1 for kw in risk_keywords if kw in corpus)
    p_hits = sum(1 for kw in pos_keywords if kw in corpus)
    if r_hits > 0 or p_hits > 0:
        signals_found += 1
        kw_delta = max(-7.0, min(6.0, (p_hits * 1.4) - (r_hits * 0.9)))
        if abs(kw_delta) >= 0.8:
            score += int(round(kw_delta * 1.6))
            pct += kw_delta
            factors.append({
                "label": "RHP Risk / Strength Scan",
                "impact": f"{kw_delta:+.1f}%",
                "tone": "pos" if kw_delta >= 0 else "neg",
                "detail": f"{p_hits} strength cues vs. {r_hits} risk cues",
            })

    if issue_type == "SME":
        pct += 4.0
        factors.append({"label": "SME Segment", "impact": "+4.0%", "tone": "pos", "detail": "Smaller float typically sees wider listing swings"})
    elif total_cr and total_cr >= 4000:
        pct -= 3.0
        factors.append({"label": "Large Issue Size", "impact": "-3.0%", "tone": "neg", "detail": f"Large ₹{total_cr:,.0f} Cr supply moderates listing pop"})

    est_pct = round(max(-15.0, min(65.0, pct)), 1)
    score = max(15, min(95, int(score)))
    band_spread = 5.5 if signals_found >= 3 else 8.5
    low_pct = round(max(-20.0, est_pct - band_spread), 1)
    high_pct = round(min(80.0, est_pct + band_spread), 1)

    confidence = "High" if signals_found >= 4 else ("Medium" if signals_found >= 2 else "Indicative")

    if price_high and price_high > 0:
        est_gmp = round(price_high * (est_pct / 100.0))
        low_gmp = round(price_high * (low_pct / 100.0))
        high_gmp = round(price_high * (high_pct / 100.0))
        est_listing_price = round(price_high + est_gmp, 2)
    else:
        est_gmp = low_gmp = high_gmp = 0
        est_listing_price = None

    return {
        "estimated_gmp": est_gmp,
        "estimated_pct": est_pct,
        "range_low_gmp": low_gmp,
        "range_high_gmp": high_gmp,
        "range_low_pct": low_pct,
        "range_high_pct": high_pct,
        "est_listing_price": est_listing_price,
        "score": score,
        "confidence": confidence,
        "factors": factors or [
            {"label": "Baseline Model", "impact": f"{est_pct:+.1f}%", "tone": "pos", "detail": "Limited numeric cues; baseline estimate applied"}
        ],
        "disclaimer": "Auto-estimated from RHP disclosures & fundamentals — not live unofficial grey market data.",
    }


def compute_gmp_metrics(
    issue_price: float,
    lot_size: int,
    lots: int,
    gmp: float,
    kostak: float = 0.0,
    subject_to_sauda: float = 0.0,
    hni_enabled: bool = False,
    hni_interest_rate: float = 10.5,
    hni_days: int = 7,
    tax_enabled: bool = False,
    tax_rate: float = 20.0,
    brokerage: float = 20.0,
):
    issue_price = max(0.01, float(issue_price))
    lot_size = max(1, int(lot_size))
    lots = max(1, int(lots))
    gmp = float(gmp)

    total_shares = lot_size * lots
    investment = issue_price * total_shares
    est_listing_price = issue_price + gmp
    gain_pct = (gmp / issue_price) * 100.0
    est_profit = gmp * total_shares
    profit_per_lot = gmp * lot_size

    # HNI funding cost
    funding_cost = 0.0
    if hni_enabled and hni_interest_rate > 0 and hni_days > 0:
        funding_cost = investment * (hni_interest_rate / 100.0) * (hni_days / 365.0)

    # Approximate sell-side charges (STT 0.1% + flat brokerage + GST/stamp estimate)
    sell_value = max(0.0, est_listing_price * total_shares)
    stt_charges = (sell_value * 0.001) + float(brokerage) if tax_enabled else 0.0
    pre_tax_net = est_profit - funding_cost - stt_charges
    est_tax = (pre_tax_net * (float(tax_rate) / 100.0)) if (tax_enabled and pre_tax_net > 0) else 0.0
    post_tax_profit = pre_tax_net - est_tax

    breakeven_price = issue_price + ((funding_cost + stt_charges) / total_shares)

    if gain_pct >= 30:
        sentiment, sentiment_key = "Strong Positive", "strong"
    elif gain_pct >= 12:
        sentiment, sentiment_key = "Moderate Positive", "positive"
    elif gain_pct > -2:
        sentiment, sentiment_key = "Flat / Neutral", "neutral"
    else:
        sentiment, sentiment_key = "Possible Discount", "negative"

    return {
        "issue_price": round(issue_price, 2),
        "lot_size": lot_size,
        "lots": lots,
        "total_shares": total_shares,
        "investment": round(investment, 2),
        "gmp": round(gmp, 2),
        "est_listing_price": round(est_listing_price, 2),
        "gain_pct": round(gain_pct, 2),
        "profit_per_lot": round(profit_per_lot, 2),
        "est_profit": round(est_profit, 2),
        "kostak": round(float(kostak), 2),
        "subject_to_sauda": round(float(subject_to_sauda), 2),
        "hni_funding_cost": round(funding_cost, 2),
        "stt_charges": round(stt_charges, 2),
        "est_tax": round(est_tax, 2),
        "net_profit": round(post_tax_profit, 2),
        "breakeven_price": round(breakeven_price, 2),
        "sentiment": sentiment,
        "sentiment_key": sentiment_key,
    }


def compute_allotment_probability(sub_multiple: float, applications: int = 1):
    """Exact binomial allotment chance for retail (1-lot lottery per unique PAN)."""
    sub_multiple = max(0.0, float(sub_multiple))
    applications = max(1, min(50, int(applications)))
    if sub_multiple <= 1.0:
        p_single = 1.0
    else:
        p_single = 1.0 / sub_multiple
    p_at_least_one = 1.0 - math.pow(1.0 - p_single, applications)
    expected_lots = p_single * applications
    return {
        "sub_multiple": round(sub_multiple, 2),
        "applications": applications,
        "single_chance_pct": round(p_single * 100.0, 2),
        "at_least_one_pct": round(p_at_least_one * 100.0, 2),
        "expected_lots": round(expected_lots, 2),
        "one_in_x": round(sub_multiple, 1) if sub_multiple > 1.0 else 1.0,
    }


# ==============================================================================
# 3. SMART RHP / DRHP PDF EXTRACTOR v2 (pypdf)
# ==============================================================================
SKIP_NAME_PATTERNS = re.compile(
    r"SECURITIES\s+AND\s+EXCHANGE|COMPANIES\s+ACT|MINISTRY\s+OF|GOVERNMENT\s+OF|"
    r"STOCK\s+EXCHANGE|DEPOSITORY|REGISTRAR|NATIONAL\s+STOCK|BOMBAY\s+STOCK|"
    r"TABLE\s+OF\s+CONTENTS|RED\s+HERRING|GENERAL\s+INFORMATION",
    re.I,
)


def _clean_ws(text: str) -> str:
    return re.sub(r"[ \t]+", " ", text).replace("\xa0", " ").strip()


def _extract_pdf_text_smart(pdf_bytes: bytes, max_pages: int = 120):
    """
    Fast keyword-guided scan for large SEBI RHP PDFs (300–600 pages):
      - Always extracts first 30 pages (cover, offer summary, definitions, risk factors)
      - Scans remaining pages lightly for high-value section headers (Objects, Financials, Offer Structure, Timetable)
    """
    reader = PdfReader(io.BytesIO(pdf_bytes))
    total_pages = len(reader.pages)
    head_pages = min(30, total_pages)
    selected_indices = list(range(head_pages))

    section_hits = re.compile(
        r"OBJECTS\s+OF\s+THE\s+(?:OFFER|ISSUE)|RESTATED\s+(?:CONSOLIDATED\s+)?FINANCIAL|"
        r"SUMMARY\s+OF\s+FINANCIAL|PRICE\s+BAND|BID\s*/?\s*OFFER\s+PROGRAMME|"
        r"BASIS\s+OF\s+ALLOTMENT|RISK\s+FACTORS|FINANCIAL\s+INFORMATION",
        re.I,
    )

    page_texts = {}
    for idx in selected_indices:
        try:
            page_texts[idx] = reader.pages[idx].extract_text() or ""
        except Exception:
            page_texts[idx] = ""

    if total_pages > head_pages:
        budget = max(0, max_pages - head_pages)
        # Scan up to 180 additional evenly-spaced pages checking for key headings
        remaining = list(range(head_pages, total_pages))
        step = max(1, len(remaining) // 180)
        for idx in remaining[::step]:
            if len(selected_indices) - head_pages >= budget:
                break
            try:
                txt = reader.pages[idx].extract_text() or ""
            except Exception:
                continue
            if section_hits.search(txt[:1200]):
                selected_indices.append(idx)
                page_texts[idx] = txt

    selected_indices.sort()
    chunks = [page_texts[i] for i in selected_indices if page_texts.get(i, "").strip()]
    cover_text = "\n".join(page_texts.get(i, "") for i in range(min(5, total_pages)))
    full_text = "\n\n".join(chunks)
    return total_pages, len(selected_indices), cover_text, full_text


def _first_match(patterns, text: str, flags=re.IGNORECASE):
    for pat in patterns:
        m = re.search(pat, text, flags)
        if m:
            return m
    return None


def _extract_company_name(cover_text: str, filename: str) -> str:
    lines = [_clean_ws(ln) for ln in cover_text.splitlines() if len(_clean_ws(ln)) >= 6]
    # Prefer standalone uppercase lines ending in LIMITED / LTD.
    for ln in lines[:60]:
        if SKIP_NAME_PATTERNS.search(ln):
            continue
        m = re.match(r"^([A-Z][A-Za-z0-9 &.,'()-]{3,78}?(?:LIMITED|LTD\.?|PVT\.?\s*LTD\.?))$", ln)
        if m:
            cand = _clean_ws(m.group(1))
            if not SKIP_NAME_PATTERNS.search(cand):
                return cand

    # Fallback regex search on compact cover text
    cover_compact = re.sub(r"\s+", " ", cover_text)
    for m in re.finditer(r"([A-Z][A-Za-z0-9 &.,'-]{3,75}?(?:LIMITED|LTD\.))", cover_compact):
        cand = _clean_ws(m.group(1))
        if not SKIP_NAME_PATTERNS.search(cand) and len(cand.split()) <= 10:
            return cand

    return os.path.splitext(filename)[0].replace("_", " ").replace("-", " ").title()


def _extract_sentences_after_heading(text: str, heading_patterns, max_items: int = 4, min_len: int = 34):
    for pat in heading_patterns:
        for m in re.finditer(pat, text, re.IGNORECASE):
            snippet = text[m.end(): m.end() + 2800]
            if snippet.count("....") >= 3:
                continue  # skip TOC entry
            lines = re.split(r"[\n•●▪]+|\s+\d+\.\s+", snippet)
            cleaned = []
            for ln in lines:
                s = _clean_ws(ln)
                if len(s) < min_len or len(s) > 260:
                    continue
                if "....." in s or re.match(r"^(page\s+\d+|table\s+of\s+contents)$", s, re.I):
                    continue
                cleaned.append(s)
                if len(cleaned) >= max_items:
                    break
            if cleaned:
                return cleaned
    return []


def _parse_number(s: str):
    if not s:
        return None
    val = s.replace(",", "").strip()
    try:
        return float(val)
    except ValueError:
        return None


def _extract_financials_v2(full_text: str):
    """Detects restated/summary financials in ₹ Cr, ₹ Million, or ₹ Lakhs."""
    unit_match = re.search(r"\(\s*(?:in|₹|rs\.?|inr)\s*(?:₹|rs\.?|inr)?\s*(crores?|cr\.?|millions?|mn|lakhs?)\s*\)", full_text, re.I)
    unit = "Cr"
    if unit_match:
        u = unit_match.group(1).lower()
        unit = "Mn" if ("million" in u or "mn" in u) else ("Lakhs" if "lakh" in u else "Cr")

    financials = []
    seen_fy = set()
    # Pattern 1: FY / Fiscal year followed by Revenue/Income & PAT numbers
    for m in re.finditer(
        r"(FY\s*20\d{2}|Fiscal\s*20\d{2}|FY\s*\d{2}\b)[^.\n]{0,180}?(?:revenue|total\s*income|turnover)?[^\d\-]{0,25}([\d,]+(?:\.\d{1,2})?)[^\d\-]{0,50}(?:pat|profit\s*(?:for|after)?|loss)?[^\d\-]{0,25}(-?[\d,]+(?:\.\d{1,2})?)",
        full_text,
        re.IGNORECASE,
    ):
        fy_lbl = re.sub(r"\s+", " ", m.group(1).upper()).replace("FISCAL", "FY")
        if re.match(r"^FY\s?\d{2}$", fy_lbl):
            fy_lbl = "FY 20" + fy_lbl[-2:]
        if fy_lbl in seen_fy:
            continue
        rev_n = _parse_number(m.group(2))
        pat_n = _parse_number(m.group(3))
        if rev_n is None or rev_n <= 0 or rev_n > 10_000_000:
            continue
        seen_fy.add(fy_lbl)
        financials.append(
            {
                "period": fy_lbl,
                "revenue": f"₹{m.group(2)} {unit}",
                "revenue_num": rev_n,
                "pat": f"₹{m.group(3)} {unit}" if pat_n is not None else "—",
                "pat_num": pat_n if pat_n is not None else 0,
                "net_worth": "—",
                "eps": "—",
            }
        )
        if len(financials) >= 3:
            break

    financials.sort(key=lambda x: x["period"])
    return financials


def summarize_rhp_pdf(pdf_bytes: bytes, filename: str):
    total_pages, scanned_pages, cover_text, full_text = _extract_pdf_text_smart(pdf_bytes)
    compact = re.sub(r"\s+", " ", full_text)

    if len(compact) < 60:
        raise ValueError(
            "This PDF appears to be scanned/image-only with no selectable text. Please upload a text-based RHP/DRHP PDF."
        )

    company_name = _extract_company_name(cover_text, filename)

    # Price Band (explicitly ignores placeholder [●] brackets in unpriced DRHPs)
    price_low = price_high = None
    pm = _first_match(
        [
            r"price\s*band[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:to|-|–|—)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)",
            r"(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:to|-|–|—)\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*per\s*equity\s*share",
            r"(?:floor|cap|issue)\s*price[:\s]*(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)",
        ],
        compact,
    )
    if pm:
        if pm.lastindex and pm.lastindex >= 2:
            pl, ph = _parse_number(pm.group(1)), _parse_number(pm.group(2))
            if pl and ph and 1 <= pl <= ph <= 50000:
                price_low, price_high = pl, ph
        else:
            val = _parse_number(pm.group(1))
            if val and 1 <= val <= 50000:
                price_low = price_high = val

    # Lot Size
    lot_size = None
    lm = _first_match(
        [
            r"(?:minimum\s*bid\s*lot|bid\s*lot|lot\s*size|market\s*lot)[:\s]*(?:of\s*)?(\d{1,5})\s*(?:equity\s*)?shares?",
            r"multiples\s*of\s*(\d{1,5})\s*(?:equity\s*)?shares?",
        ],
        compact,
    )
    if lm:
        val = int(lm.group(1))
        if 1 <= val <= 20000:
            lot_size = val

    def find_amount(patterns):
        m = _first_match(patterns, compact)
        if not m:
            return "Not specified"
        num = m.group(1).strip()
        unit = m.group(2).strip().lower() if (m.lastindex and m.lastindex >= 2 and m.group(2)) else "cr"
        if "million" in unit or "mn" in unit:
            unit_lbl = "Mn"
        elif "lakh" in unit:
            unit_lbl = "Lakhs"
        else:
            unit_lbl = "Cr"
        return f"₹{num} {unit_lbl}"

    total_issue_size = find_amount([
        r"(?:total\s*issue\s*size|issue\s*size|offer\s*size|aggregating\s*(?:up\s*to|to))[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crores?|cr\.?|millions?|mn|lakhs?)",
    ])
    fresh_issue = find_amount([
        r"fresh\s*issue\s*(?:of\s*equity\s*shares\s*)?(?:aggregating\s*(?:up\s*to|to)|of)?[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crores?|cr\.?|millions?|mn|lakhs?)",
    ])
    offer_for_sale = find_amount([
        r"offer\s*for\s*sale\s*(?:aggregating\s*(?:up\s*to|to)|of)?[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)\s*(crores?|cr\.?|millions?|mn|lakhs?)",
    ])

    fvm = _first_match([r"face\s*value\s*(?:of)?\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d{1,2})?)\s*(?:each|per\s*equity\s*share)?"], compact)
    face_value = f"₹{fvm.group(1)} per Equity Share" if fvm else "Not specified"

    has_nse = bool(re.search(r"\bNSE\b|National Stock Exchange", compact, re.I))
    has_bse = bool(re.search(r"\bBSE\b|Bombay Stock Exchange", compact, re.I))
    is_sme = bool(re.search(r"\bSME\s*(?:Platform|Exchange|IPO|Emerge)\b|BSE\s*SME|NSE\s*Emerge", compact, re.I))
    exchange = "NSE & BSE" if (has_nse and has_bse) else ("NSE Emerge" if (has_nse and is_sme) else ("NSE" if has_nse else ("BSE SME" if (has_bse and is_sme) else ("BSE" if has_bse else "NSE / BSE"))))
    issue_type = "SME" if (is_sme or (lot_size and lot_size >= 400)) else "Mainboard"

    date_pat = r"([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})"

    def find_date(label_regex):
        m = re.search(label_regex + r"[^\dA-Za-z]{0,28}" + date_pat, compact, re.I)
        return m.group(1).strip() if m else "TBA"

    dates = {
        "open_date": find_date(r"(?:bid\s*/?\s*offer\s*opens?\s*(?:on)?|issue\s*opens?\s*(?:on)?|open\s*date)"),
        "close_date": find_date(r"(?:bid\s*/?\s*offer\s*closes?\s*(?:on)?|issue\s*closes?\s*(?:on)?|close\s*date)"),
        "allotment_date": find_date(r"(?:basis\s*of\s*allotment|finalisation\s*of\s*basis\s*of\s*allotment|allotment\s*date)"),
        "refund_date": find_date(r"(?:initiation\s*of\s*refunds?|refund\s*date)"),
        "credit_date": find_date(r"(?:credit\s*of\s*equity\s*shares|demat\s*credit)"),
        "listing_date": find_date(r"(?:listing\s*date|proposed\s*listing|commencement\s*of\s*trading)"),
    }

    reg_m = _first_match(
        [r"registrar\s*to\s*the\s*(?:offer|issue)[:\s-]*([A-Z][A-Za-z0-9 &.,()-]{4,68}?(?:Private Limited|Limited|Ltd\.?))"],
        compact,
    )
    registrar = _clean_ws(reg_m.group(1)) if reg_m else "Not clearly detected"

    blrm_m = _first_match(
        [r"book\s*running\s*lead\s*managers?[:\s-]*([A-Z][A-Za-z0-9 &.,()-]{5,110}?(?:Private Limited|Limited|Ltd\.?))"],
        compact,
    )
    lead_managers = _clean_ws(blrm_m.group(1)) if blrm_m else "Not clearly detected"

    overview_items = _extract_sentences_after_heading(
        full_text,
        [r"SUMMARY\s+OF\s+(?:THE\s+)?BUSINESS", r"OUR\s+BUSINESS", r"COMPANY\s+OVERVIEW"],
        max_items=2,
        min_len=48,
    )
    overview = " ".join(overview_items) if overview_items else _clean_ws(compact[:360]) + "..."

    objects = _extract_sentences_after_heading(
        full_text, [r"OBJECTS\s+OF\s+THE\s+(?:OFFER|ISSUE)"], max_items=4, min_len=28
    ) or ["Working capital requirements, business expansion, and general corporate purposes (exact split not auto-parsed from this PDF)."]

    risks = _extract_sentences_after_heading(
        full_text, [r"INTERNAL\s+RISK\s+FACTORS", r"RISK\s+FACTORS"], max_items=5, min_len=36
    ) or ["Review the Risk Factors chapter in your full RHP for litigation, concentration, and sector risks."]

    financials = _extract_financials_v2(full_text)

    live_match = match_live_ipo_by_name(company_name)
    if live_match:
        # Prefer verified live market data where RHP is unpriced or lacks GMP
        if not price_high and live_match.get("price_high"):
            price_low = live_match["price_low"]
            price_high = live_match["price_high"]
        if not lot_size and live_match.get("lot_size"):
            lot_size = live_match["lot_size"]
        if dates["open_date"] == "TBA" and live_match.get("open_date"):
            dates["open_date"] = live_match["open_date"]
        if dates["close_date"] == "TBA" and live_match.get("close_date"):
            dates["close_date"] = live_match["close_date"]
        if dates["allotment_date"] == "TBA" and live_match.get("allotment_date"):
            dates["allotment_date"] = live_match["allotment_date"]
        if dates["listing_date"] == "TBA" and live_match.get("listing_date"):
            dates["listing_date"] = live_match["listing_date"]

        live_gmp = float(live_match["gmp"])
        live_pct = round((live_gmp / price_high) * 100.0, 2) if price_high else live_match["gmp_pct_live"]
        est_listing = round(price_high + live_gmp, 2) if price_high else None
        is_past_ipo = bool(live_match.get("is_past"))
        lbl_prefix = "Past / Listed Final GMP" if is_past_ipo else "Live Market GMP"
        factors = [
            {"label": lbl_prefix, "impact": f"{live_gmp:+.1f} ₹ ({live_pct:+.2f}%)", "tone": "pos" if live_gmp >= 0 else "neg", "detail": f"Matched '{live_match['name']}'"},
        ]
        if is_past_ipo and live_match.get("actual_listing_price") is not None:
            act_pct = live_match.get("actual_listing_gain_pct")
            factors.append({
                "label": "Actual Listing",
                "impact": f"₹{live_match['actual_listing_price']:.2f} ({act_pct:+.2f}%)" if act_pct is not None else f"₹{live_match['actual_listing_price']:.2f}",
                "tone": "pos" if (act_pct or 0) >= 0 else "neg",
                "detail": f"Listed on {live_match.get('listing_date', '—')}",
            })
        factors.append({"label": "Subscription", "impact": live_match.get("sub_label", "—"), "tone": "pos", "detail": f"Status: {live_match.get('status')}"})
        if live_match.get("updated_on"):
            factors.append({"label": "Updated On", "impact": live_match["updated_on"], "tone": "pos", "detail": "InvestorGain public archive"})

        gmp_estimate = {
            "source": "live",
            "is_past": is_past_ipo,
            "source_label": f"{lbl_prefix} · InvestorGain ({'verified' if live_match.get('detail_verified') else 'archive'})",
            "matched_name": live_match["name"],
            "updated_on": live_match.get("updated_on", ""),
            "estimated_gmp": live_gmp,
            "estimated_pct": live_pct,
            "range_low_gmp": live_gmp,
            "range_high_gmp": round(max(live_gmp, live_match.get("max_gmp", live_gmp)), 2),
            "range_low_pct": live_pct,
            "range_high_pct": round((max(live_gmp, live_match.get("max_gmp", live_gmp)) / price_high) * 100.0, 2) if price_high else live_pct,
            "est_listing_price": est_listing,
            "actual_listing_price": live_match.get("actual_listing_price"),
            "actual_listing_gain_pct": live_match.get("actual_listing_gain_pct"),
            "score": None,
            "confidence": "Listed Archive" if is_past_ipo else "Live Feed",
            "sub_label": live_match.get("sub_label", "0x"),
            "pe_ratio": live_match.get("pe_ratio", 0),
            "factors": factors,
            "disclaimer": "Historical/live unofficial grey market premium fetched from InvestorGain — strictly for informational purposes.",
        }
    else:
        gmp_estimate = estimate_gmp_from_rhp(
            price_high=price_high,
            issue_type=issue_type,
            fresh_issue_str=fresh_issue,
            ofs_str=offer_for_sale,
            total_issue_str=total_issue_size,
            financials=financials,
            objects=objects,
            risks=risks,
            full_text=compact,
        )
        gmp_estimate["source"] = "estimate"
        gmp_estimate["source_label"] = "Indicative Fundamental Estimate (No Live Quote Found)"

    exec_bullets = [
        f"{company_name} ({issue_type} · {exchange}) — scanned {scanned_pages} key pages out of {total_pages}."
    ]
    if price_high:
        pb = f"₹{price_low:g} – ₹{price_high:g}" if (price_low and price_low != price_high) else f"₹{price_high:g}"
        exec_bullets.append(f"Price Band: {pb} per equity share (synced to GMP Calculator).")
    else:
        exec_bullets.append("Price Band is not printed yet (typical in DRHPs / unpriced RHPs) — enter the announced upper band manually in the calculator.")
    if lot_size and price_high:
        exec_bullets.append(f"Minimum Bid Lot: {lot_size} shares (approx. ₹{price_high * lot_size:,.0f} per retail lot).")
    elif lot_size:
        exec_bullets.append(f"Minimum Bid Lot: {lot_size} shares.")
    if total_issue_size != "Not specified":
        exec_bullets.append(f"Issue Size: {total_issue_size} (Fresh: {fresh_issue} | OFS: {offer_for_sale}).")
    if live_match and price_high:
        exec_bullets.append(
            f"Live Market GMP Found ({live_match['name']}): {gmp_estimate['estimated_gmp']:+.0f} ₹ ({gmp_estimate['estimated_pct']:+.2f}% → Est. Listing ₹{gmp_estimate['est_listing_price']:,.2f})."
        )
    elif price_high:
        exec_bullets.append(
            f"No live GMP quote matched — Indicative Estimate: {gmp_estimate['estimated_gmp']:+d} ₹ ({gmp_estimate['estimated_pct']:+.1f}%)."
        )
    else:
        exec_bullets.append(f"Estimated Gain % based on RHP cues: {gmp_estimate['estimated_pct']:+.1f}% (enter Price Band to convert to ₹).")

    strengths = [f"SEBI filing structured for {exchange} ({issue_type}) listing."]
    if total_issue_size != "Not specified":
        strengths.append(f"Offering size identified at {total_issue_size}.")
    if fresh_issue != "Not specified":
        strengths.append(f"Includes Fresh Issue capital ({fresh_issue}) for company growth.")

    return {
        "filename": filename,
        "pages_total": total_pages,
        "pages_scanned": scanned_pages,
        "is_sample": False,
        "company_name": company_name,
        "issue_type": issue_type,
        "exchange": exchange,
        "overview": overview,
        "price_low": price_low,
        "price_high": price_high,
        "lot_size": lot_size,
        "fresh_issue": fresh_issue,
        "offer_for_sale": offer_for_sale,
        "total_issue_size": total_issue_size,
        "face_value": face_value,
        "registrar": registrar,
        "lead_managers": lead_managers,
        "suggested_gmp": gmp_estimate["estimated_gmp"],
        "gmp_estimate": gmp_estimate,
        "dates": dates,
        "objects": objects,
        "financials": financials,
        "risks": risks,
        "strengths": strengths,
        "executive_summary": exec_bullets,
    }


# ==============================================================================
# 4. FLASK ROUTES
# ==============================================================================
@app.route("/favicon.ico")
def favicon():
    return "", 204


@app.route("/api/health")
def api_health():
    return jsonify({
        "status": "ok",
        "service": "ipo-pulse",
        "vercel": IS_VERCEL,
        "css_loaded": bool(INLINED_CSS) if IS_VERCEL else os.path.exists(os.path.join(BASE_DIR, "static", "style.css")),
        "js_loaded": bool(INLINED_JS) if IS_VERCEL else os.path.exists(os.path.join(BASE_DIR, "static", "app.js")),
        "template_exists": os.path.exists(os.path.join(BASE_DIR, "templates", "index.html")),
        "live_cache_count": len(LIVE_CACHE["ipos"]),
        "live_source": LIVE_CACHE["source"],
        "live_error": LIVE_CACHE["error"],
    })


@app.errorhandler(HTTPException)
def handle_http_exception(exc: HTTPException):
    if request.path.startswith("/api/"):
        return jsonify({"error": exc.description, "code": exc.code}), exc.code
    return exc


@app.errorhandler(Exception)
def handle_unexpected_exception(exc: Exception):
    logger.exception("Unhandled error on %s %s: %s", request.method, request.path, exc)
    if request.path.startswith("/api/"):
        return jsonify({"error": "Internal server error. Check server logs for details."}), 500
    return (
        "<h2>Something went wrong</h2><p>The server hit an unexpected error. Please refresh and try again.</p>",
        500,
    )


@app.route("/")
def index():
    raw_ipos, source_label, feed_error = fetch_live_ipos(force=False)
    enriched_ipos = []
    for ipo in raw_ipos:
        metrics = compute_gmp_metrics(
            issue_price=max(0.01, ipo["price_high"]),
            lot_size=ipo["lot_size"] or 1,
            lots=1,
            gmp=ipo["gmp"],
            kostak=ipo.get("kostak", 0),
            subject_to_sauda=ipo.get("subject_to_sauda", 0),
        )
        item = dict(ipo)
        item.update(metrics)
        enriched_ipos.append(item)
    return render_template(
        "index.html",
        ipos=enriched_ipos,
        feed_source=source_label,
        feed_error=feed_error,
        registrar_links=REGISTRAR_LINKS,
        inlined_css=INLINED_CSS,
        inlined_js=INLINED_JS,
    )


@app.route("/api/ipos")
def api_ipos():
    category = request.args.get("category", "All").strip()
    force = request.args.get("refresh", "0") == "1"
    raw_ipos, source_label, feed_error = fetch_live_ipos(force=force)
    out = []
    for ipo in raw_ipos:
        if category != "All" and ipo["category"].lower() != category.lower():
            continue
        metrics = compute_gmp_metrics(
            issue_price=max(0.01, ipo["price_high"]),
            lot_size=ipo["lot_size"] or 1,
            lots=1,
            gmp=ipo["gmp"],
            kostak=ipo.get("kostak", 0),
            subject_to_sauda=ipo.get("subject_to_sauda", 0),
        )
        item = dict(ipo)
        item.update(metrics)
        out.append(item)
    return jsonify({"source": source_label, "error": feed_error, "ipos": out})


@app.route("/api/past-ipos")
def api_past_ipos():
    year = request.args.get("year", "2026").strip()
    query = request.args.get("q", "").strip().lower()
    force = request.args.get("refresh", "0") == "1"
    rows, err = fetch_past_ipos(year=year, force=force)
    if query:
        rows = [r for r in rows if query in r["name"].lower() or query in r.get("symbol", "").lower()]
    return jsonify({"year": year, "error": err, "count": len(rows), "ipos": rows[:80]})


@app.route("/api/lookup-gmp", methods=["POST"])
def api_lookup_gmp():
    data = request.get_json(silent=True) or {}
    company_name = str(data.get("company_name") or "").strip()
    if not company_name:
        return jsonify({"found": False, "error": "Enter an IPO company name (live or past)."}), 400
    matched, suggestions = search_ipos_live_and_past(
        company_name,
        force_fetch=bool(data.get("refresh", False)),
        include_past=True,
    )
    if not matched:
        return jsonify({
            "found": False,
            "message": f'No live or past (2024–2026) IPO GMP found for "{company_name}".',
        })
    lot_for_calc = matched["lot_size"] if matched.get("lot_size", 0) > 0 else 1
    metrics = compute_gmp_metrics(
        issue_price=matched["price_high"],
        lot_size=lot_for_calc,
        lots=1,
        gmp=float(matched["gmp"] or 0),
    )
    matched["calc_lot_size"] = lot_for_calc
    matched["lot_size_missing"] = matched.get("lot_size", 0) == 0
    matched["est_listing_price"] = metrics["est_listing_price"]
    matched["gain_pct"] = metrics["gain_pct"]
    matched["profit_per_lot"] = metrics["profit_per_lot"]
    return jsonify({
        "found": True,
        "is_past": bool(matched.get("is_past")),
        "ipo": matched,
        "matches": suggestions,
    })


@app.route("/api/sample-rhp")
def api_sample_rhp():
    sample = dict(SAMPLE_RHP_SUMMARY)
    est = estimate_gmp_from_rhp(
        price_high=sample["price_high"],
        issue_type=sample["issue_type"],
        fresh_issue_str=sample["fresh_issue"],
        ofs_str=sample["offer_for_sale"],
        total_issue_str=sample["total_issue_size"],
        financials=sample["financials"],
        objects=sample["objects"],
        risks=sample["risks"],
        full_text=sample["overview"] + " " + " ".join(sample["strengths"]),
    )
    sample["gmp_estimate"] = est
    sample["suggested_gmp"] = est["estimated_gmp"]
    return jsonify(sample)


@app.route("/api/upload-rhp", methods=["POST"])
def api_upload_rhp():
    file = request.files.get("rhp_pdf")
    if not file or not file.filename:
        return jsonify({"error": "Please select an RHP or DRHP PDF file to upload."}), 400
    if not file.filename.lower().endswith(".pdf"):
        return jsonify({"error": "Only PDF files (.pdf) are supported."}), 400

    try:
        pdf_bytes = file.read()
        if not pdf_bytes:
            return jsonify({"error": "The uploaded PDF file is empty."}), 400
        return jsonify(summarize_rhp_pdf(pdf_bytes, filename=os.path.basename(file.filename)))
    except ValueError as ve:
        return jsonify({"error": str(ve)}), 400
    except Exception as exc:
        return jsonify({"error": f"Failed to parse PDF: {exc}"}), 500


@app.route("/api/estimate-gmp", methods=["POST"])
def api_estimate_gmp():
    data = request.get_json(silent=True) or {}
    try:
        price_high = float(data.get("issue_price") or 0)
        est = estimate_gmp_from_rhp(
            price_high=price_high if price_high > 0 else None,
            issue_type=str(data.get("issue_type") or "Mainboard"),
            fresh_issue_str=str(data.get("fresh_issue") or ""),
            ofs_str=str(data.get("offer_for_sale") or ""),
            total_issue_str=str(data.get("total_issue_size") or ""),
            financials=data.get("financials") or [],
            objects=data.get("objects") or [],
            risks=data.get("risks") or [],
        )
        return jsonify(est)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid inputs for GMP estimation."}), 400


@app.route("/api/calculate-gmp", methods=["POST"])
def api_calculate_gmp():
    data = request.get_json(silent=True) or {}
    try:
        result = compute_gmp_metrics(
            issue_price=float(data.get("issue_price", 0)),
            lot_size=int(data.get("lot_size", 1)),
            lots=int(data.get("lots", 1)),
            gmp=float(data.get("gmp", 0)),
            kostak=float(data.get("kostak", 0) or 0),
            subject_to_sauda=float(data.get("subject_to_sauda", 0) or 0),
            hni_enabled=bool(data.get("hni_enabled", False)),
            hni_interest_rate=float(data.get("hni_interest_rate", 10.5) or 0),
            hni_days=int(data.get("hni_days", 7) or 0),
            tax_enabled=bool(data.get("tax_enabled", False)),
            tax_rate=float(data.get("tax_rate", 20.0) or 0),
            brokerage=float(data.get("brokerage", 20.0) or 0),
        )
        return jsonify(result)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid numeric inputs for GMP calculation."}), 400


@app.route("/api/allotment-odds", methods=["POST"])
def api_allotment_odds():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(
            compute_allotment_probability(
                sub_multiple=float(data.get("sub_multiple", 1)),
                applications=int(data.get("applications", 1)),
            )
        )
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid allotment inputs."}), 400


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5001))
    debug_mode = os.environ.get("FLASK_DEBUG", "0") == "1"
    print("=== IPO PULSE — RHP SUMMARIZER & IPO PREMIUM SUITE ===")
    print(f"PC URL:     http://127.0.0.1:{port}")
    print(f"Mobile URL: http://<YOUR-PC-IP>:{port} (same Wi-Fi)")
    app.run(debug=debug_mode, host="0.0.0.0", port=port, use_reloader=False)
