"""
Minimal optional Python serverless function ONLY for CORS-free live InvestorGain fetches.
Everything else (HTML, CSS, JS, RHP PDF.js summarizer, GMP calculator, tax/HNI, allotment odds,
snapshot tracker) runs 100% in pure HTML/CSS/JS with zero Python needed.
"""

from http.server import BaseHTTPRequestHandler
import html as html_lib
import json
import re
import time
from urllib.parse import parse_qs, urlparse
import requests
from bs4 import BeautifulSoup

LIVE_URL = "https://www.investorgain.com/report/live-ipo-gmp/331/"
SUB_URL = "https://www.investorgain.com/report/ipo-subscription-live/333/"
PAST_URL = "https://www.investorgain.com/report/ipo-gmp-performance-tracker/377/"
BASE = "https://www.investorgain.com"

_STATUS_MAP = {"O": "Open", "U": "Upcoming", "C": "Closed", "CT": "Closed", "L": "Listed", "LT": "Listed", "LP": "Listed", "LN": "Listed"}
_CACHE = {"ts": 0.0, "live": [], "past": []}


def _clean(raw):
    if not raw:
        return ""
    return re.sub(r"\s+", " ", BeautifulSoup(html_lib.unescape(str(raw)), "html.parser").get_text(" ", strip=True)).strip()


def _num(raw, default=0.0):
    if raw is None:
        return default
    txt = _clean(raw)
    m = re.search(r"-?\d[\d,]*(?:\.\d+)?", txt)
    try:
        return float(m.group(0).replace(",", "")) if m else default
    except ValueError:
        return default


def _extract_rows(page_html):
    dec = json.JSONDecoder()
    for m in re.finditer(r"self\.__next_f\.push\(\[\d+,\s*", page_html):
        p = m.end()
        if p >= len(page_html) or page_html[p] != '"':
            continue
        try:
            pl, _ = dec.raw_decode(page_html, p)
        except json.JSONDecodeError:
            continue
        ki = pl.find('"reportTableData":')
        if ki == -1:
            continue
        ai = pl.find("[", ki)
        if ai == -1:
            continue
        try:
            rows, _ = dec.raw_decode(pl, ai)
            if isinstance(rows, list) and rows:
                return rows
        except json.JSONDecodeError:
            continue
    return []


def _fetch_all():
    now = time.time()
    if _CACHE["live"] and (now - _CACHE["ts"] < 300):
        return _CACHE["live"], _CACHE["past"]

    live, past = [], []
    sub_map = {}
    try:
        rs = requests.get(SUB_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=4.0)
        if rs.status_code == 200:
            for obj in _extract_rows(rs.text):
                iid = str(obj.get("~id", ""))
                if iid:
                    sub_map[iid] = {
                        "sub_qib": round(_num(obj.get("QIB")), 2),
                        "sub_nii": round(_num(obj.get("NII")), 2),
                        "sub_retail": round(_num(obj.get("RII")), 2),
                        "sub_total": round(_num(obj.get("Total")), 2),
                    }
    except Exception:
        pass

    r = requests.get(LIVE_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=4.5)
    if r.status_code == 200:
        for obj in _extract_rows(r.text):
            name_html = obj.get("Name", "")
            hm = re.search(r'href="([^"]+)"', name_html)
            raw_name = _clean(obj.get("~ipo_name") or name_html)
            if not raw_name:
                continue
            status = _STATUS_MAP.get(str(obj.get("~ipo_status1", "U")).upper(), "Upcoming")
            price = _num(obj.get("Price (₹)"))
            lot = int(_num(obj.get("Lot")))
            if price <= 0 and status != "Upcoming":
                continue
            gmp_pct = _num(obj.get("~gmp_percent_calc"))
            gmp_rs = round(price * gmp_pct / 100.0) if price > 0 else 0
            iid = str(obj.get("~id", ""))
            sd = sub_map.get(iid, {})
            sub_txt = _clean(obj.get("Sub", "-"))
            sub_val = sd.get("sub_total", 0.0) or _num(sub_txt)
            live.append({
                "id": f"live-{iid}",
                "name": raw_name,
                "category": "SME" if "SME" in str(obj.get("~ipo_category1", "")).upper() else "Mainboard",
                "status": status,
                "open_date": _clean(obj.get("Open", "TBA")),
                "close_date": _clean(obj.get("Close", "TBA")),
                "listing_date": _clean(obj.get("Listing", "TBA")),
                "price_low": price,
                "price_high": price,
                "lot_size": lot,
                "issue_size_cr": round(_num(obj.get("IPO Size")), 2),
                "pe_ratio": round(_num(obj.get("~P/E")), 2),
                "gmp": gmp_rs,
                "gain_pct": round(gmp_pct, 2),
                "max_gmp": round(_num(obj.get("~max_gmp1")), 2),
                "est_listing_price": round(price + gmp_rs, 2) if price > 0 else 0,
                "profit_per_lot": round(gmp_rs * lot, 2) if lot > 0 else 0,
                "sub_qib": sd.get("sub_qib", 0.0),
                "sub_nii": sd.get("sub_nii", 0.0),
                "sub_retail": sd.get("sub_retail", 0.0) or round(_num(sub_txt), 2),
                "sub_label": f"{sub_val}x" if sub_val > 0 else "0x",
                "updated_on": _clean(obj.get("Updated-On", "")),
                "detail_path": hm.group(1) if hm else "",
                "is_past": status == "Listed",
            })

    rank = {"Open": 0, "Closed": 1, "Upcoming": 2, "Listed": 3}
    live.sort(key=lambda x: rank.get(x["status"], 4))
    _CACHE["ts"] = now
    _CACHE["live"] = live
    _CACHE["past"] = past
    return live, past


def _score(q, cand):
    stop = {"limited", "ltd", "india", "private", "pvt", "ipo", "sme", "nse", "bse", "the", "of", "and"}
    ql, cl = q.lower().strip(), cand.lower().strip()
    if ql == cl:
        return 1.0
    if ql in cl or cl in ql:
        return 0.92
    qt = {w for w in re.findall(r"[a-z0-9]+", ql) if len(w) >= 2 and w not in stop}
    ct = {w for w in re.findall(r"[a-z0-9]+", cl) if len(w) >= 2 and w not in stop}
    inter = len(qt & ct)
    return inter / max(1, min(len(qt), len(ct))) if (qt and ct and inter) else 0.0


class handler(BaseHTTPRequestHandler):
    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        qs = parse_qs(urlparse(self.path).query)
        q = (qs.get("q", [""])[0] or "").strip()
        try:
            live, _ = _fetch_all()
        except Exception as exc:
            self._send_json(200, {"found": False, "live_ipos": [], "error": str(exc)})
            return

        if not q:
            self._send_json(200, {
                "source": "Live Market Feed (InvestorGain)",
                "updated_at": time.strftime("%Y-%m-%d %H:%M IST"),
                "live_ipos": live,
            })
            return

        scored = sorted(
            ((_score(q, x["name"]), 0 if not x["is_past"] else 1, x) for x in live),
            key=lambda t: (-t[0], t[1]),
        )
        hits = [t for t in scored if t[0] >= 0.6]
        if not hits:
            self._send_json(200, {"found": False, "matches": []})
            return

        best = dict(hits[0][2])
        if best.get("detail_path"):
            try:
                rd = requests.get(BASE + best["detail_path"], headers={"User-Agent": "Mozilla/5.0"}, timeout=3.5)
                if rd.status_code == 200:
                    m = re.search(r"GMP\s+Today\s+is\s*₹?\s*(-?\d+(?:\.\d+)?)", rd.text, re.I)
                    if m:
                        best["gmp"] = float(m.group(1))
                        best["est_listing_price"] = round(best["price_high"] + best["gmp"], 2)
                        best["gain_pct"] = round((best["gmp"] / best["price_high"]) * 100.0, 2) if best["price_high"] > 0 else 0
            except Exception:
                pass

        self._send_json(200, {
            "found": True,
            "is_past": bool(best.get("is_past")),
            "ipo": best,
            "matches": [{"name": t[2]["name"], "status": t[2]["status"]} for t in hits[:5]],
        })
