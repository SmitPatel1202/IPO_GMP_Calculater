"""
Build & verification script for IPO Pulse (Flask + Vercel).
Usage: python build.py

Steps:
  1. Syntax-checks app.py and api/index.py
  2. Validates vercel.json
  3. Syncs static/ -> public/static/ (for Vercel Edge CDN)
  4. Generates build/index.html (self-contained HTML snapshot with CSS + JS)
  5. Smoke-tests all core Flask routes under simulated VERCEL=1 mode
"""

import importlib.util
import json
import os
import py_compile
import shutil
import sys

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(ROOT_DIR, "static")
PUBLIC_STATIC_DIR = os.path.join(ROOT_DIR, "public", "static")
BUILD_DIR = os.path.join(ROOT_DIR, "build")


def main():
    print("=== [1/5] Syntax-checking Python files ===")
    for rel in ("app.py", os.path.join("api", "index.py")):
        target = os.path.join(ROOT_DIR, rel)
        py_compile.compile(target, doraise=True)
        print(f"  OK: {rel}")

    print("=== [2/5] Validating vercel.json ===")
    vercel_path = os.path.join(ROOT_DIR, "vercel.json")
    with open(vercel_path, "r", encoding="utf-8") as f:
        vj = json.load(f)
    assert "rewrites" in vj, "vercel.json missing 'rewrites'"
    print(f"  OK: {vercel_path}")

    print("=== [3/5] Syncing static/ -> public/static/ ===")
    os.makedirs(PUBLIC_STATIC_DIR, exist_ok=True)
    for fname in os.listdir(STATIC_DIR):
        src = os.path.join(STATIC_DIR, fname)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(PUBLIC_STATIC_DIR, fname))
            print(f"  Synced: public/static/{fname}")

    print("=== [4/5] Creating build/ output ===")
    os.makedirs(os.path.join(BUILD_DIR, "static"), exist_ok=True)
    for fname in os.listdir(STATIC_DIR):
        src = os.path.join(STATIC_DIR, fname)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(BUILD_DIR, "static", fname))

    os.environ["VERCEL"] = "1"
    sys.modules.pop("app", None)
    spec = importlib.util.spec_from_file_location("vercel_entry", os.path.join(ROOT_DIR, "api", "index.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    client = mod.app.test_client()

    home_resp = client.get("/")
    assert home_resp.status_code == 200, f"GET / failed: {home_resp.status_code}"
    html_out = home_resp.data.decode("utf-8")
    out_html = os.path.join(BUILD_DIR, "index.html")
    with open(out_html, "w", encoding="utf-8") as f:
        f.write(html_out)
    print(f"  Created: build/index.html ({len(html_out):,} bytes)")

    print("=== [5/5] Smoke-testing core Flask endpoints ===")
    health = client.get("/api/health").get_json()
    assert health["status"] == "ok" and health["css_loaded"] and health["js_loaded"], health
    assert client.get("/api/sample-rhp").status_code == 200
    assert client.post("/api/calculate-gmp", json={"issue_price": 425, "lot_size": 35, "lots": 1, "gmp": 97}).status_code == 200
    assert client.post("/api/allotment-odds", json={"sub_multiple": 7.84, "applications": 3}).status_code == 200
    assert client.get("/favicon.ico").status_code == 204
    print(f"  OK: /api/health -> {health}")
    print("\n[SUCCESS] Build completed cleanly!")


if __name__ == "__main__":
    main()
