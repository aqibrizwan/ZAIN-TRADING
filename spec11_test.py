#!/usr/bin/env python3
"""
Spec section 11 acceptance tests: money-only credit, credit logic, edit/delete,
data safety, backup/restore, login, 360px layout, animations, console errors.
Run: python3 spec11_test.py   (dev server must be on :5173)
"""
import json, os, re, sys, time, tempfile
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright

BASE = "http://localhost:5173"
RESULTS = []
CONSOLE = []


def check(name, cond, detail=""):
    ok = bool(cond)
    RESULTS.append((name, ok, detail))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   [{detail}]"))


def local_today(page):
    return page.evaluate(
        """() => { const d = new Date(); const p = n => String(n).padStart(2,'0');
        return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; }"""
    )


def wait_money(page, testid, expected, timeout=6500):
    """Poll an AnimatedNumber until it settles on the expected text."""
    deadline = time.time() + timeout / 1000.0
    last = ""
    while time.time() < deadline:
        loc = page.get_by_test_id(testid)
        if loc.count():
            last = loc.first.inner_text().strip()
            if last == expected:
                return True, last
        time.sleep(0.12)
    return False, last


def toast_has(page, text, timeout=3000):
    loc = page.get_by_text(text, exact=False)
    try:
        loc.first.wait_for(state="visible", timeout=timeout)
        return True
    except Exception:
        return False


def vis(loc, timeout=3000):
    """Wait for an element to become visible; return True/False."""
    try:
        loc.first.wait_for(state="visible", timeout=timeout)
        return True
    except Exception:
        return False


def open_history(page, customer_name):
    page.get_by_role("button", name="Credit", exact=True).click()
    page.wait_for_timeout(350)
    page.locator("button", has_text=customer_name).first.click()
    page.wait_for_timeout(450)


def go_tab(page, tab):
    page.get_by_role("button", name=tab, exact=True).click()
    page.wait_for_timeout(350)


def go_back(page):
    page.get_by_role("button", name="Back", exact=True).first.click()
    page.wait_for_timeout(350)


def overflow_ok(page):
    return page.evaluate("document.documentElement.scrollWidth <= 361")


# ---------------------------------------------------------------- static checks
def static_checks():
    files = ["/home/user/app.js", "/home/user/style.css", "/home/user/index.html"]
    durs, urdu, biz = [], [], []
    for p in files:
        src = open(p, encoding="utf-8").read()
        if p.endswith(".js"):
            for m in re.finditer(r"duration:\s*(0\.\d+)", src):
                v = float(m.group(1))
                if not (0.15 <= v <= 0.35):
                    durs.append(f"{p}:{v}")
        if p.endswith(".css"):
            for m in re.finditer(r"(?<![\w.])(\d*\.?\d+)s\b", src):
                v = float(m.group(1))
                if not (0.15 <= v <= 0.35):
                    durs.append(f"{p}:{v}")
        if re.search(r"[؀-ۿ]", src):
            urdu.append(p)
        if re.search(r"\b(kiryana|grocery|bakery|pharmacy|shop)\b", src, re.I):
            biz.append(p)
    check("anim: every duration is within 0.15s-0.35s", not durs, str(durs))
    check("language: no Urdu/Arabic script anywhere in the app files", not urdu, str(urdu))
    check("language: no shop/business-type words in the app files", not biz, str(biz))


# ---------------------------------------------------------------- browser flow
def run(page):
    today = local_today(page)

    # ================= 1. Login =================
    page.goto(BASE, wait_until="networkidle")
    check("login: screen shows ZAIN TRADING branding",
          page.get_by_text("Zain Trading", exact=False).first.is_visible())
    uname = page.get_by_label("Username")
    uname.wait_for(state="visible")
    check("login: username prefilled with Rizwan", uname.input_value() == "Rizwan")
    check("login: date-free sign-in card with Login button",
          page.get_by_role("button", name="Login", exact=True).is_visible())

    # wrong password -> inline alert, password cleared, shake, nothing logged in
    page.get_by_label("Password").fill("0000")
    page.get_by_role("button", name="Login", exact=True).click()
    check("login: wrong password shows error",
          toast_has(page, "Incorrect username or password", 2500))
    check("login: password field cleared after failure",
          page.get_by_label("Password").input_value() == "")
    shake_seen = False
    for _ in range(14):
        t = page.evaluate(
            """() => { const el = document.querySelector('.card');
            return el ? getComputedStyle(el).transform : ''; }"""
        )
        if t and t not in ("none", "matrix(1, 0, 0, 1, 0, 0)"):
            shake_seen = True
            break
        page.wait_for_timeout(35)
    check("login: wrong credentials shake the card", shake_seen)

    # correct password
    page.get_by_label("Password").fill("5158")
    page.get_by_role("button", name="Login", exact=True).click()
    page.get_by_role("button", name="Khata", exact=True).wait_for(timeout=5000)
    check("login: correct credentials open the app", True)

    # Stay Logged In: reload keeps the session
    page.reload(wait_until="networkidle")
    page.wait_for_timeout(500)
    check("stay logged in: reload keeps the session (no login screen)",
          page.get_by_role("button", name="Khata", exact=True).is_visible())

    # date defaults to today
    d = page.get_by_label("Date")
    check("form: date defaults to today", d.input_value() == today,
          f"{d.input_value()} vs {today}")

    # chart empty state before any credit data exists
    go_tab(page, "Credit")
    check("chart: empty state on a fresh profile",
          vis(page.get_by_text("No credit data yet"), 4000))
    ok0, val0 = wait_money(page, "total-pending-credit", "Rs 0")
    check("chart: total starts at Rs 0", ok0, val0)
    go_tab(page, "Khata")

    # ================= 2. Money-only credit, new customer =================
    page.get_by_label("Customer Name").fill("Amna Test")
    page.get_by_role("switch").click()                     # Credit ON
    page.get_by_label("Credit Amount").wait_for()
    page.get_by_label("Credit Amount").fill("5000")
    hint = page.get_by_test_id("credit-hint").inner_text()
    check("money-only: hint shows the credit amount",
          "Rs 5,000" in hint, hint)
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("money-only: saved as customer #1 toast",
          toast_has(page, "saved as customer #1", 2500))
    check("money-only: credit saved toast",
          toast_has(page, "added to pending credit for Amna Test", 2500))
    page.wait_for_timeout(1500)                           # success overlay

    # Credit list: number, name, amount, total on top, search
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 5,000")
    check("money-only: pending list total on top = Rs 5,000", ok, val)
    row = page.locator("button", has_text="Amna Test").first
    check("money-only: customer row shows #1 + name + amount",
          row.is_visible() and "Rs 5,000" in row.inner_text() and "No phone" in row.inner_text(),
          row.inner_text() if row.count() else "missing")
    search = page.get_by_label("Search pending credit")
    search.fill("amna")
    page.wait_for_timeout(250)
    check("list: search box finds the customer", row.is_visible())
    search.fill("zzzz")
    page.wait_for_timeout(250)
    check("list: no-match empty state", page.get_by_text("No matching customers").is_visible())
    search.fill("")
    page.wait_for_timeout(250)

    # History shows money-only credit entry
    row.click()
    page.wait_for_timeout(450)
    ok, val = wait_money(page, "history-pending", "Rs 5,000")
    check("history: pending hero = Rs 5,000", ok, val)
    body = page.locator("div.px-4.pb-6").first.inner_text()
    check("history: entry shows Money only", "Money only" in body, body[:300])
    check("history: entry amount Rs 5,000", "Rs 5,000" in body)
    check("history: Receive Payment button present",
          page.get_by_role("button", name="Receive Payment", exact=True).first.is_visible())
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(350)

    # Receipt for the money-only entry
    go_tab(page, "Customers")
    page.locator("button", has_text="Amna Test").first.click()
    page.wait_for_timeout(450)
    detail = page.locator("[class*=overlay], div").filter(has_text="Credit given").first
    check("detail: money-only entry labelled Credit given",
          page.get_by_text("Credit given").first.is_visible())
    page.get_by_role("button", name="Receipt", exact=True).first.click()
    page.wait_for_timeout(500)
    rbody = page.locator("#receipt-print").inner_text()
    check("receipt: ZAIN TRADING letterhead", "ZAIN TRADING" in rbody)
    check("receipt: Credit line with the money", "Money given on credit" in rbody and "Rs 5,000" in rbody)
    check("receipt: customer number shown", "#1" in rbody)
    check("receipt: NO empty items table", "Description" not in rbody and "all amounts in Rs" not in rbody)
    check("receipt: no confusing totals", "Remaining Balance" not in rbody and "Total Balance" not in rbody)
    check("receipt: Print / PDF present",
          page.get_by_role("button", name="Print / PDF", exact=True).is_visible())
    wa = page.get_by_label("Share this receipt on WhatsApp")
    wa.wait_for(state="visible", timeout=5000)
    href = wa.get_attribute("href") or ""
    check("receipt: WhatsApp works", wa.is_visible() and "wa.me" in href, href[:80])
    check("receipt: WhatsApp text contains the Credit line", "Credit" in href, href[:120])
    page.get_by_role("button", name="Back", exact=True).last.click()
    page.wait_for_timeout(300)
    page.get_by_role("button", name="Back", exact=True).first.click()
    page.wait_for_timeout(350)

    # ================= 3. Items + Credit Amount -> only the amount =================
    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("Bilal Test")
    page.get_by_placeholder("Item name or description").first.fill("Cement")
    page.get_by_label("Quantity").first.fill("2")
    page.get_by_label("Price per Unit (Rs)").first.fill("100")
    page.get_by_label("Amount Paid").fill("50")
    page.get_by_role("switch").click()
    page.get_by_label("Credit Amount").fill("750")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("items+amount: save toast", toast_has(page, "saved as customer #2", 2500))
    page.wait_for_timeout(1500)

    # ================= 4. Items, no amount -> only total - paid =================
    page.get_by_label("Customer Name").fill("Casual Test")
    # single row from previous save (form reset) - refill
    page.get_by_placeholder("Item name or description").first.fill("Steel")
    page.get_by_label("Quantity").first.fill("1")
    page.get_by_label("Price per Unit (Rs)").first.fill("1000")
    page.get_by_label("Amount Paid").fill("400")
    page.get_by_role("switch").click()
    hint = page.get_by_test_id("credit-hint").inner_text()
    check("items no amount: hint shows total minus paid (Rs 600)",
          "Rs 600" in hint, hint)
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("items no amount: credit saved", toast_has(page, "added to pending credit for Casual Test", 2500))
    page.wait_for_timeout(1500)

    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 6,350")
    check("logic: total pending = 5000 + 750 + 600 (never both amounts)", ok, val)
    bilal_row = page.locator("button", has_text="Bilal Test").first
    check("logic: Bilal pending is exactly Rs 750 (not 750+150, not 150)",
          "Rs 750" in bilal_row.inner_text(), bilal_row.inner_text())
    cas_row = page.locator("button", has_text="Casual Test").first
    check("logic: Casual pending is exactly Rs 600 (total minus paid)",
          "Rs 600" in cas_row.inner_text(), cas_row.inner_text())
    # highest first
    first_row = page.locator("li button").first.inner_text()
    check("list: highest pending first", "Amna Test" in first_row, first_row)

    # ================= 5. Validation: 0 / negative / empty =================
    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("Dania Test")
    page.get_by_role("switch").click()
    page.get_by_label("Credit Amount").fill("0")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("validation: zero amount shows inline error",
          vis(page.get_by_text("Credit amount must be greater than zero.")))
    page.get_by_label("Credit Amount").fill("-5")
    check("validation: negative stays visible for rejection",
          page.get_by_label("Credit Amount").input_value() == "-5")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("validation: negative amount shows inline error",
          vis(page.get_by_text("Credit amount must be greater than zero.")))
    page.get_by_label("Credit Amount").fill("")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("validation: empty amount with no items shows inline error",
          vis(page.get_by_text("Enter a credit amount, or add items to credit the unpaid balance.")))
    go_tab(page, "Customers")
    check("validation: nothing was saved for Dania",
          page.locator("button", has_text="Dania Test").count() == 0)

    # clean the draft for later tests
    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("")
    if page.get_by_role("switch").get_attribute("aria-checked") == "true":
        page.get_by_role("switch").click()

    # ================= 6. Partial payment =================
    open_history(page, "Amna Test")
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("2000")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    check("payment: partial payment toast", toast_has(page, "Payment received", 2500))
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 3,000")
    check("payment: partial payment drops pending to Rs 3,000", ok, val)
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(400)
    ok, val = wait_money(page, "total-pending-credit", "Rs 4,350")
    check("payment: list total updates to Rs 4,350", ok, val)
    amna_row = page.locator("button", has_text="Amna Test").first
    check("payment: Amna row now Rs 3,000", "Rs 3,000" in amna_row.inner_text(),
          amna_row.inner_text())

    # ================= 7. Full payment leaves list, stays in history =================
    page.locator("button", has_text="Bilal Test").first.click()
    page.wait_for_timeout(450)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("750")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 0")
    check("payment: full payment clears pending", ok, val)
    hist = page.locator("div.px-4.pb-6").first.inner_text()
    check("payment: full payment shows Cleared", "Cleared" in hist)
    check("payment: credit entry stays in history", "With items" in hist, hist[:300])
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(450)
    check("payment: fully paid customer leaves the pending list",
          page.locator("button", has_text="Bilal Test").count() == 0)

    # ================= 8. Overpay blocked =================
    page.locator("button", has_text="Amna Test").first.click()
    page.wait_for_timeout(450)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("4000")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    check("payment: overpay blocked with clear message",
          vis(dlg.get_by_text("Amount cannot be more than Rs 3,000 pending.")))
    check("payment: sheet stays open after overpay", dlg.is_visible())
    dlg.get_by_role("button", name="Cancel", exact=True).click()
    page.wait_for_timeout(350)

    # ================= 9a. Edit credit recalculates =================
    # Amna: credit 5000, payment 2000 -> edit credit to 2500 -> pending 500
    credit_card = page.locator("li", has_text="Money only").first
    credit_card.get_by_role("button", name="Edit", exact=True).click()
    esheet = page.get_by_role("dialog", name="Edit Credit")
    esheet.wait_for()
    esheet.get_by_label("Credit Amount").fill("2500")
    esheet.get_by_role("button", name="Save Changes", exact=True).click()
    check("edit credit: save toast", toast_has(page, "Credit entry updated", 2500))
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 500")
    check("edit credit: amount change recalculates pending (2500-2000=500)", ok, val)

    # ================= 9b. Edit that would go negative -> blocked =================
    credit_card = page.locator("li", has_text="Money only").first
    credit_card.get_by_role("button", name="Edit", exact=True).click()
    esheet = page.get_by_role("dialog", name="Edit Credit")
    esheet.wait_for()
    esheet.get_by_label("Credit Amount").fill("1500")
    esheet.get_by_role("button", name="Save Changes", exact=True).click()
    check("edit credit: negative pending blocked with EXACT message",
          toast_has(page, "Payments received exceed the remaining credit. Edit or delete the related payments first.", 2500))
    check("edit credit: sheet stays open when blocked", esheet.is_visible())
    esheet.get_by_role("button", name="Cancel", exact=True).click()
    page.wait_for_timeout(350)
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(400)

    # ================= 9c. Edit payment =================
    page.locator("button", has_text="Casual Test").first.click()
    page.wait_for_timeout(450)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("100")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 500")
    check("payment: Casual pending after 100 received = Rs 500", ok, val)

    pay_row = page.locator("li", has_text="Payment received").first
    pay_row.get_by_role("button", name="Edit", exact=True).click()
    esheet = page.get_by_role("dialog", name="Edit Payment")
    esheet.wait_for()
    esheet.get_by_label("Amount Received").fill("500")
    esheet.get_by_role("button", name="Save Changes", exact=True).click()
    check("edit payment: save toast", toast_has(page, "Payment updated", 2500))
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 100")
    check("edit payment: recalculates pending (600-500=100)", ok, val)

    pay_row = page.locator("li", has_text="Payment received").first
    pay_row.get_by_role("button", name="Edit", exact=True).click()
    esheet = page.get_by_role("dialog", name="Edit Payment")
    esheet.wait_for()
    esheet.get_by_label("Amount Received").fill("700")
    esheet.get_by_role("button", name="Save Changes", exact=True).click()
    check("edit payment: overpay blocked with EXACT message",
          toast_has(page, "Payments received exceed the remaining credit. Edit or delete the related payments first.", 2500))
    esheet.get_by_role("button", name="Cancel", exact=True).click()
    page.wait_for_timeout(350)

    # ================= 9d. Delete credit while payments exist -> blocked =================
    credit_card = page.locator("li", has_text="With items").first
    credit_card.get_by_role("button", name="Delete", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    check("delete credit: confirmation dialog asks first",
          "Delete this credit entry?" in adlg.inner_text())
    adlg.get_by_role("button", name="Delete", exact=True).click()
    check("delete credit: blocked with EXACT message when payments exist",
          toast_has(page, "Payments received exceed the remaining credit. Edit or delete the related payments first.", 2500))
    page.wait_for_timeout(400)
    ok, val = wait_money(page, "history-pending", "Rs 100")
    check("delete credit: nothing changed while blocked", ok, val)

    # ================= 9e. Delete payment recalculates =================
    pay_row = page.locator("li", has_text="Payment received").first
    pay_row.get_by_role("button", name="Delete", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    check("delete payment: confirmation dialog asks first",
          "Delete this payment?" in adlg.inner_text())
    adlg.get_by_role("button", name="Delete", exact=True).click()
    check("delete payment: toast", toast_has(page, "Payment deleted", 2500))
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 600")
    check("delete payment: pending recalculates to Rs 600", ok, val)
    check("delete payment: empty state appears",
          page.get_by_text("No payments yet").is_visible())

    # ================= 9f. Delete credit (no payments) succeeds =================
    credit_card = page.locator("li", has_text="With items").first
    credit_card.get_by_role("button", name="Delete", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Delete", exact=True).click()
    check("delete credit: success toast", toast_has(page, "Credit entry deleted", 2500))
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 0")
    check("delete credit: pending recalculates to Rs 0", ok, val)
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(450)
    check("delete credit: customer leaves the pending list",
          page.locator("button", has_text="Casual Test").count() == 0)

    # ================= 9g. Money-only credit delete removes its entry too =================
    page.locator("button", has_text="Amna Test").first.click()
    page.wait_for_timeout(450)
    # delete her payment first so credit deletion is allowed
    pay_row = page.locator("li", has_text="Payment received").first
    pay_row.get_by_role("button", name="Delete", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Delete", exact=True).click()
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 2,500")
    check("money-only: pending after payment delete = Rs 2,500", ok, val)

    credit_card = page.locator("li", has_text="Money only").first
    credit_card.get_by_role("button", name="Delete", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Delete", exact=True).click()
    check("money-only: credit delete toast", toast_has(page, "Credit entry deleted", 2500))
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 0")
    check("money-only: pending cleared", ok, val)
    check("money-only: history shows empty state",
          page.get_by_text("No credit entries").is_visible())
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(450)
    check("money-only: customer leaves the pending list",
          page.locator("button", has_text="Amna Test").count() == 0)
    ok, val = wait_money(page, "total-pending-credit", "Rs 0")
    check("list: all cleared, total Rs 0", ok, val)
    check("list: cleared empty state has icon + message",
          vis(page.get_by_text("All credit is cleared"), 4000))

    # Casual's khata entry survived the credit delete (items-mode)
    go_tab(page, "Customers")
    page.locator("button", has_text="Casual Test").first.click()
    page.wait_for_timeout(450)
    check("edit/delete: items entry survives with Paid/Due restored",
          page.get_by_text("Due", exact=False).first.is_visible())
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(350)

    # ================= 10. Reload keeps everything =================
    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("Reload Test")
    page.get_by_role("switch").click()
    page.get_by_label("Credit Amount").fill("900")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("reload setup: saved as customer #4", toast_has(page, "saved as customer #4", 2500))
    page.wait_for_timeout(1500)

    page.reload(wait_until="networkidle")
    page.wait_for_timeout(600)
    check("reload: still logged in", page.get_by_role("button", name="Khata", exact=True).is_visible())
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 900")
    check("reload: credit data kept (Rs 900)", ok, val)
    check("reload: customer row kept",
          page.locator("button", has_text="Reload Test").count() == 1)

    # old entry still opens
    go_tab(page, "Customers")
    page.locator("button", has_text="Casual Test").first.click()
    page.wait_for_timeout(450)
    check("reload: old customer history opens",
          page.get_by_text("Entry History").is_visible())
    page.get_by_role("button", name="Receipt", exact=True).first.click()
    page.locator("#receipt-print").wait_for(state="visible", timeout=6000)
    page.wait_for_timeout(350)
    rbody = page.locator("#receipt-print").inner_text()
    check("reload: old entry receipt opens with its items",
          "Steel" in rbody and "DESCRIPTION" in rbody, rbody[:160])
    check("reload: old entry has no credit line",
          "Money given on credit" not in rbody)
    page.get_by_role("button", name="Back", exact=True).last.click()
    page.wait_for_timeout(300)
    page.get_by_role("button", name="Back", exact=True).first.click()
    page.wait_for_timeout(350)

    # ================= 10b. Automatic migration of older data =================
    # Build an items-based credit, then strip its v2 fields to simulate a
    # genuine pre-update (v1) record - v1 credits were always items-based.
    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("Mig Items")
    page.get_by_placeholder("Item name or description").first.fill("Paint")
    page.get_by_label("Quantity").first.fill("1")
    page.get_by_label("Price per Unit (Rs)").first.fill("400")
    page.get_by_role("switch").click()          # Credit ON, no amount -> items credit
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("migration setup: items credit saved", toast_has(page, "saved as customer #5", 2500))
    page.wait_for_timeout(1500)

    page.evaluate(
        """() => {
          const key = 'zainTrading:credits';
          const list = JSON.parse(localStorage.getItem(key) || '[]');
          list.forEach(c => {
            if (c.name === 'Mig Items') { delete c.mode; delete c.entryId; }
          });
          localStorage.setItem(key, JSON.stringify(list));
          localStorage.setItem('zainTrading:dataVersion', '1');
        }"""
    )
    page.reload(wait_until="networkidle")
    page.wait_for_timeout(600)
    migrated = page.evaluate(
        """() => {
          const list = JSON.parse(localStorage.getItem('zainTrading:credits') || '[]');
          return { allHaveMode: list.every(c => c.mode === 'money' || c.mode === 'items'),
                   version: localStorage.getItem('zainTrading:dataVersion') };
        }"""
    )
    check("migration: old credits gain the new fields automatically",
          migrated["allHaveMode"] and migrated["version"] == "3", str(migrated))
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 1,300")
    check("migration: pending unchanged after migration (900 + 400)", ok, val)
    # legacy items credit displays correctly
    page.locator("button", has_text="Mig Items").first.click()
    check("migration: legacy items credit shows With items",
          vis(page.get_by_text("With items"), 5000))
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(400)
    # money-only record that already had the fields keeps them
    page.locator("button", has_text="Reload Test").first.click()
    check("migration: money-only caption still correct",
          vis(page.get_by_text("Money only"), 5000))
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(400)
    # clean up: delete the migration-test credit so totals return to Rs 900
    page.locator("button", has_text="Mig Items").first.click()
    page.wait_for_timeout(450)
    page.locator("li", has_text="With items").first.get_by_role(
        "button", name="Delete", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Delete", exact=True).click()
    check("migration cleanup: credit deleted", toast_has(page, "Credit entry deleted", 2500))
    page.wait_for_timeout(700)
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(450)
    ok, val = wait_money(page, "total-pending-credit", "Rs 900")
    check("migration cleanup: totals back to Rs 900", ok, val)

    # ================= 10b. Reason + Company Name + Credit graph ==========
    def today_label(dt=None):
        dt = dt or datetime.now()
        return f"{dt.day} {dt.strftime('%b')}"

    def cust_count():
        return page.evaluate(
            "JSON.parse(localStorage.getItem('zainTrading:customers') || '[]').length")

    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("Nadia Khan")
    # typed input is limited to the max length (never silently broken)
    page.get_by_label("Company Name").fill("C" * 100)
    check("limits: company input caps at 80 characters",
          len(page.get_by_label("Company Name").input_value()) == 80)
    page.get_by_label("Company Name").fill("")
    page.get_by_role("switch").click()
    page.get_by_label("Credit Amount").fill("4000")
    page.get_by_label("Reason").fill("R" * 200)
    check("limits: reason input caps at 150 characters",
          len(page.get_by_label("Reason").input_value()) == 150)
    page.get_by_label("Reason").fill("")
    # values forced past the cap must show clear inline messages, not save
    overlong = """(el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }"""
    page.get_by_label("Company Name").evaluate(overlong, "C" * 100)
    page.get_by_label("Reason").evaluate(overlong, "R" * 200)
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("validation: over-long company shows inline message",
          vis(page.get_by_text("Company name cannot be more than 80 characters."), 4000))
    check("validation: over-long reason shows inline message",
          vis(page.get_by_text("Reason cannot be more than 150 characters."), 4000))
    check("validation: invalid entry saves nothing",
          cust_count() == 5, f"customers={cust_count()}")
    page.get_by_label("Company Name").fill("Khan Textiles")
    page.get_by_label("Reason").fill("School fees for the month")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("reason+company: saved as customer #6",
          toast_has(page, "saved as customer #6", 2500))
    page.wait_for_timeout(1600)

    # Customers list shows the company + finds by company search
    go_tab(page, "Customers")
    page.get_by_label("Search customers").fill("Khan Textiles")
    check("customers: found by company search",
          vis(page.locator("button", has_text="Nadia Khan"), 3000))
    row_txt = page.locator("button", has_text="Nadia Khan").first.inner_text()
    check("customers: company shown under name", "Khan Textiles" in row_txt, row_txt)
    page.get_by_label("Search customers").fill("")

    # Pending Credit list: company + total updates immediately
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 4,900")
    check("credit: total updates right after saving a credit", ok, val)
    credit_row = page.locator("button", has_text="Nadia Khan").first
    check("credit: company shown in pending list",
          "Khan Textiles" in credit_row.inner_text())
    page.get_by_label("Search pending credit").fill("Khan Textiles")
    check("credit: found by company search",
          vis(page.locator("button", has_text="Nadia Khan"), 3000))
    page.get_by_label("Search pending credit").fill("")

    # Graph: By Customer - company under label, tap shows exact amount
    chart_card = page.locator("div.card", has_text="Credit Overview")
    nadia_bar = page.get_by_role("button", name="Nadia Khan · Rs 4,000", exact=True)
    check("graph: by-customer bar shows exact amount", vis(nadia_bar, 4000))
    check("graph: company shows under the bar label",
          "Khan Textiles" in chart_card.locator("li", has_text="Nadia Khan").first.inner_text())
    nadia_bar.click()
    page.wait_for_timeout(300)
    sel = page.get_by_test_id("chart-selection")
    check("graph: tapping a bar shows its exact amount",
          vis(sel) and sel.inner_text() == "Nadia Khan · Rs 4,000", sel.inner_text())

    # Graph: Over Time - three periods, taps show exact amounts
    page.get_by_role("button", name="Over Time", exact=True).click()
    page.wait_for_timeout(500)
    credit_hits = page.get_by_role("button", name=re.compile(r".+, Credit Given: "))
    check("graph: 7 Days shows 7 buckets", credit_hits.count() == 7,
          f"count={credit_hits.count()}")
    t_label = today_label()
    hit = page.get_by_role("button", name=f"{t_label}, Credit Given: Rs 5,650", exact=True)
    check("graph: 7-day bar for today sums today's credits", vis(hit, 3000))
    hit.click()
    page.wait_for_timeout(300)
    check("graph: tapping a time bar shows its exact amount",
          sel.inner_text() == f"{t_label} · Credit Given: Rs 5,650", sel.inner_text())

    page.get_by_role("button", name="30 Days", exact=True).click()
    page.wait_for_timeout(500)
    check("graph: 30 Days shows 6 buckets", credit_hits.count() == 6,
          f"count={credit_hits.count()}")
    d30 = today_label(datetime.now() - timedelta(days=4))
    hit = page.get_by_role("button", name=f"{d30}, Credit Given: Rs 5,650", exact=True)
    check("graph: 30-day bucket containing today sums correctly", vis(hit, 3000))
    hit.click()
    page.wait_for_timeout(300)
    check("graph: 30-day tap shows exact amount",
          sel.inner_text() == f"{d30} · Credit Given: Rs 5,650", sel.inner_text())

    page.get_by_role("button", name="6 Months", exact=True).click()
    page.wait_for_timeout(500)
    check("graph: 6 Months shows 6 buckets", credit_hits.count() == 6,
          f"count={credit_hits.count()}")
    mon = datetime.now().strftime("%b")
    hit = page.get_by_role("button", name=f"{mon}, Credit Given: Rs 5,650", exact=True)
    check("graph: month bucket sums today's credits", vis(hit, 3000))
    hit.click()
    page.wait_for_timeout(300)
    check("graph: month tap shows exact amount",
          sel.inner_text() == f"{mon} · Credit Given: Rs 5,650", sel.inner_text())
    check("graph: no horizontal overflow at 360px", overflow_ok(page))

    # Receive a payment: totals and graph update immediately
    page.locator("button", has_text="Nadia Khan").first.click()
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("1000")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 3,000")
    check("payment: pending updates in history", ok, val)
    go_back(page)
    ok, val = wait_money(page, "total-pending-credit", "Rs 3,900")
    check("graph: total updates right after a payment", ok, val)
    page.get_by_role("button", name="By Customer", exact=True).click()
    page.wait_for_timeout(450)
    check("graph: by-customer bar updates after a payment",
          vis(page.get_by_role("button", name="Nadia Khan · Rs 3,000", exact=True), 3000))
    page.get_by_role("button", name="Over Time", exact=True).click()
    page.wait_for_timeout(450)
    pay_hit = page.get_by_role(
        "button", name=f"{mon}, Payments Received: Rs 1,750", exact=True)
    check("graph: payments series updates after a payment", vis(pay_hit, 3000))
    pay_hit.click()
    page.wait_for_timeout(300)
    check("graph: payment tap shows exact amount",
          sel.inner_text() == f"{mon} · Payments Received: Rs 1,750", sel.inner_text())

    # Reason in history (not on receipt); company in history + receipt
    page.locator("button", has_text="Nadia Khan").first.click()
    page.wait_for_timeout(500)
    check("history: reason shown next to the credit entry",
          vis(page.get_by_text("School fees for the month"), 4000))
    check("history: company shown in the header",
          vis(page.get_by_text("Customer #6 · Khan Textiles · Credit history"), 4000))
    go_back(page)
    go_tab(page, "Customers")
    page.locator("button", has_text="Nadia Khan").first.click()
    page.wait_for_timeout(400)
    page.get_by_role("button", name="Receipt", exact=True).click()
    page.wait_for_timeout(600)
    rbody = page.locator("#receipt-print").inner_text()
    check("receipt: company under customer name", "Khan Textiles" in rbody)
    check("receipt: reason is not printed", "School fees" not in rbody)
    page.get_by_role("button", name="Back", exact=True).last.click()   # Receipt
    page.wait_for_timeout(350)
    page.get_by_role("button", name="Back", exact=True).first.click()  # detail
    page.wait_for_timeout(350)

    # Reload: company and reason persist
    page.reload(wait_until="networkidle")
    page.wait_for_timeout(2200)
    check("reload: stays logged in",
          not page.get_by_text("Shop Password", exact=True).is_visible())
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 3,900")
    check("reload: pending credit kept", ok, val)
    go_tab(page, "Customers")
    page.get_by_label("Search customers").fill("Khan Textiles")
    check("reload: company search still finds the customer",
          vis(page.locator("button", has_text="Nadia Khan"), 3000))
    page.get_by_label("Search customers").fill("")
    go_tab(page, "Credit")
    page.locator("button", has_text="Nadia Khan").first.click()
    page.wait_for_timeout(500)
    check("reload: reason kept in history",
          vis(page.get_by_text("School fees for the month"), 4000))
    go_back(page)

    # Overpay guard on new data, then zero Nadia so the suite total stays Rs 900
    page.locator("button", has_text="Nadia Khan").first.click()
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("4000")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(400)
    check("payment: overpay blocked - cannot go below zero",
          vis(page.get_by_text("Amount cannot be more than Rs 3,000 pending."), 4000))
    dlg.get_by_label("Amount Received").fill("3000")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(700)
    check("payment: full payment clears pending",
          vis(page.get_by_text("Pending credit cleared"), 4000))
    go_back(page)
    ok, val = wait_money(page, "total-pending-credit", "Rs 900")
    check("cleanup: Nadia zeroed, suite total back to Rs 900", ok, val)

    # Selecting an existing customer prefills company; number unchanged
    go_tab(page, "Khata")
    page.get_by_label("Customer Name").fill("Nadia")
    page.wait_for_timeout(400)
    page.locator("button", has_text="Nadia Khan").first.click()
    page.wait_for_timeout(400)
    check("suggestion: company prefilled for existing customer",
          page.get_by_label("Company Name").input_value() == "Khan Textiles",
          page.get_by_label("Company Name").input_value())
    check("suggestion: customer number stays the same",
          page.get_by_test_id("customer-number").inner_text() == "#6")
    page.get_by_placeholder("Item name or description").first.fill("Notebook pack")
    page.get_by_label("Quantity").first.fill("2")
    page.get_by_label("Price per Unit (Rs)").first.fill("25")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("suggestion: saving does not create a duplicate customer",
          toast_has(page, "saved as customer #6", 2500) and cust_count() == 6,
          f"customers={cust_count()}")
    page.wait_for_timeout(1400)

    # Spaces-only company counts as empty
    page.get_by_label("Customer Name").fill("Space Test")
    page.get_by_label("Company Name").fill("   ")
    page.get_by_placeholder("Item name or description").first.fill("Pen")
    page.get_by_label("Quantity").first.fill("1")
    page.get_by_label("Price per Unit (Rs)").first.fill("10")
    page.get_by_role("button", name="Save Khata", exact=True).click()
    check("trim: spaces-only company saves as empty",
          toast_has(page, "saved as customer #7", 2500))
    page.wait_for_timeout(1400)
    space_company = page.evaluate(
        "(JSON.parse(localStorage.getItem('zainTrading:customers') || '[]')).find(c => c.name === 'Space Test')?.company ?? null")
    check("trim: spaces-only company stored as empty string",
          space_company == "", repr(space_company))

    go_tab(page, "Credit")
    check("graph: cleared customer leaves the by-customer bars",
          page.get_by_role("button", name="Nadia Khan · Rs 3,000", exact=True).count() == 0)
    ok, val = wait_money(page, "total-pending-credit", "Rs 900")
    check("credit: list total after cleanup", ok, val)

    # ================= 11. Backup & restore =================
    # give Reload a payment so backup includes credits AND payments
    page.locator("button", has_text="Reload Test").first.click()
    page.wait_for_timeout(450)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("300")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 600")
    check("backup setup: pending Rs 600", ok, val)
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(350)

    go_tab(page, "Settings")
    with page.expect_download() as dl_info:
        page.get_by_role("button", name="Backup", exact=True).click()
    dl = dl_info.value
    backup_path = dl.path()
    payload = json.load(open(backup_path, encoding="utf-8"))
    check("backup: includes data version 3", payload.get("dataVersion") == 3)
    check("backup: includes credits + payments",
          len(payload.get("credits", [])) >= 1 and len(payload.get("creditPayments", [])) >= 1,
          f"credits={len(payload.get('credits', []))} payments={len(payload.get('creditPayments', []))}")
    check("backup: includes customers + entries",
          len(payload.get("customers", [])) >= 4 and len(payload.get("entries", [])) >= 3,
          f"customers={len(payload.get('customers', []))} entries={len(payload.get('entries', []))}")
    reasons = [c.get("reason") for c in payload.get("credits", [])]
    companies = [c.get("company") for c in payload.get("customers", [])]
    check("backup: includes reasons",
          "School fees for the month" in reasons, reasons)
    check("backup: includes company names",
          "Khan Textiles" in companies, companies)

    # change state, then restore the backup -> everything comes back
    go_tab(page, "Credit")
    page.locator("button", has_text="Reload Test").first.click()
    page.wait_for_timeout(450)
    page.get_by_role("button", name="Receive Payment", exact=True).first.click()
    dlg = page.get_by_role("dialog", name="Receive Payment")
    dlg.wait_for()
    dlg.get_by_label("Amount Received").fill("100")
    dlg.get_by_role("button", name="Receive Payment", exact=True).click()
    page.wait_for_timeout(700)
    ok, val = wait_money(page, "history-pending", "Rs 500")
    check("restore setup: pending now Rs 500", ok, val)
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(350)

    go_tab(page, "Settings")
    page.set_input_files("input[type=file]", backup_path)
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    check("restore: confirmation dialog shows backup contents",
          "Restore this backup?" in adlg.inner_text())
    adlg.get_by_role("button", name="Restore Data", exact=True).click()
    check("restore: success toast", toast_has(page, "Backup restored", 3000))
    page.wait_for_timeout(500)
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 600")
    check("restore: state rolled back to the backup (Rs 600)", ok, val)
    check("restore: customer list intact",
          page.locator("button", has_text="Reload Test").count() == 1)

    # an older backup made before reason/company existed restores without errors
    old_payload = dict(payload)
    old_payload.pop("credits", None)
    old_payload.pop("creditPayments", None)
    old_payload.pop("dataVersion", None)
    old_payload["customers"] = [dict(c) for c in payload.get("customers", [])]
    for c in old_payload["customers"]:
        c.pop("company", None)
    old_payload["entries"] = [dict(e) for e in payload.get("entries", [])]
    for e in old_payload["entries"]:
        e.pop("company", None)
    old_path = os.path.join(tempfile.gettempdir(), "old_backup.json")
    json.dump(old_payload, open(old_path, "w", encoding="utf-8"))
    go_tab(page, "Settings")
    page.set_input_files("input[type=file]", old_path)
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Restore Data", exact=True).click()
    check("old backup: restores without errors",
          toast_has(page, "Backup restored", 3000))
    page.wait_for_timeout(500)
    go_tab(page, "Credit")
    check("old backup: app still works with empty credit data",
          page.get_by_text("No pending credit yet").is_visible())

    # restore the full backup again so data stays complete
    go_tab(page, "Settings")
    page.set_input_files("input[type=file]", backup_path)
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Restore Data", exact=True).click()
    check("final restore: success", toast_has(page, "Backup restored", 3000))
    page.wait_for_timeout(500)

    # reasons and company names survive the full backup/restore cycle
    restored_reason = page.evaluate(
        "(JSON.parse(localStorage.getItem('zainTrading:credits') || '[]')).map(c => c.reason).find(Boolean) || null")
    check("post-restore: reason kept in restored data",
          restored_reason == "School fees for the month", repr(restored_reason))
    go_tab(page, "Customers")
    page.get_by_label("Search customers").fill("Khan Textiles")
    check("post-restore: company kept in restored data",
          vis(page.locator("button", has_text="Nadia Khan"), 3000))
    page.get_by_label("Search customers").fill("")
    go_tab(page, "Credit")

    # ================= 12. 360px sweep + logout/login =================
    page.wait_for_timeout(2600)   # let any toast finish before measuring
    for tab in ("Khata", "Customers", "Credit", "Settings"):
        go_tab(page, tab)
        page.wait_for_timeout(300)
        check(f"360px: {tab} screen has no horizontal overflow", overflow_ok(page))
    go_tab(page, "Credit")
    page.locator("button", has_text="Reload Test").first.click()
    page.wait_for_timeout(450)
    check("360px: credit history has no horizontal overflow", overflow_ok(page))
    page.get_by_role("button", name="Back", exact=True).click()
    page.wait_for_timeout(350)
    go_tab(page, "Customers")
    page.locator("button", has_text="Casual Test").first.click()
    page.wait_for_timeout(450)
    check("360px: customer detail has no horizontal overflow", overflow_ok(page))
    page.get_by_role("button", name="Receipt", exact=True).first.click()
    page.wait_for_timeout(450)
    check("360px: receipt has no horizontal overflow", overflow_ok(page))
    page.get_by_role("button", name="Back", exact=True).last.click()
    page.wait_for_timeout(300)
    page.get_by_role("button", name="Back", exact=True).first.click()
    page.wait_for_timeout(350)

    # logout -> redesigned login -> login again
    go_tab(page, "Settings")
    page.get_by_role("button", name="Log Out", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Log Out", exact=True).click()
    page.wait_for_timeout(500)
    check("logout: login screen appears", page.get_by_label("Username").is_visible())
    check("360px: login screen has no horizontal overflow", overflow_ok(page))
    check("login: card and Login button present after redesign",
          page.get_by_role("button", name="Login", exact=True).is_visible())
    page.get_by_label("Password").fill("5158")
    page.get_by_role("button", name="Login", exact=True).click()
    page.get_by_role("button", name="Khata", exact=True).wait_for(timeout=5000)
    check("login: second login works", True)
    go_tab(page, "Credit")
    ok, val = wait_money(page, "total-pending-credit", "Rs 600")
    check("data: still intact after logout/login cycle", ok, val)

    # ================= 13. Desktop login layout =================
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_timeout(400)
    go_tab(page, "Settings")
    page.get_by_role("button", name="Log Out", exact=True).click()
    adlg = page.get_by_role("alertdialog")
    adlg.wait_for()
    adlg.get_by_role("button", name="Log Out", exact=True).click()
    page.wait_for_timeout(900)   # entrance animation settles
    layout = page.evaluate(
        """() => {
          const card = document.querySelector('.card');
          const cr = card.getBoundingClientRect();
          const inputs = [...document.querySelectorAll('input')].map(i => Math.round(i.getBoundingClientRect().width));
          const btn = [...document.querySelectorAll('button')]
            .find(b => b.textContent.trim().includes('Login') && b.type === 'submit');
          const br = btn.getBoundingClientRect();
          return {
            centerDelta: Math.abs((cr.x + cr.width / 2) - window.innerWidth / 2),
            cardWidth: Math.round(cr.width),
            inputWidths: inputs,
            buttonWidth: Math.round(br.width),
            scrollW: document.documentElement.scrollWidth,
            logoVisible: !!document.querySelector('h1'),
          };
        }"""
    )
    check("desktop login: card is centered",
          layout["centerDelta"] <= 2, str(layout))
    check("desktop login: fields and button have equal width",
          len(set(layout["inputWidths"] + [layout["buttonWidth"]])) == 1, str(layout))
    check("desktop login: no horizontal overflow", layout["scrollW"] <= 1281, str(layout["scrollW"]))
    check("desktop login: brand and card visible", layout["logoVisible"])
    page.get_by_label("Password").fill("5158")
    page.get_by_role("button", name="Login", exact=True).click()
    page.get_by_role("button", name="Khata", exact=True).wait_for(timeout=5000)
    check("desktop login: default credentials work", True)
    page.set_viewport_size({"width": 360, "height": 740})
    page.wait_for_timeout(400)
    check("back at 360px: app still clean",
          page.get_by_role("button", name="Khata", exact=True).is_visible() and overflow_ok(page))


def main():
    static_checks()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 360, "height": 740})
        page = ctx.new_page()
        page.on("console", lambda m: CONSOLE.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: CONSOLE.append(str(e)))
        try:
            run(page)
        except Exception as exc:
            check("suite: ran to completion", False, repr(exc))
            try:
                page.screenshot(path="/home/user/spec11_fail.png", full_page=True)
            except Exception:
                pass
        browser.close()

    real = [c for c in CONSOLE if "favicon" not in c.lower()]
    check("console: no errors during the whole run", not real, str(real[:5]))

    passed = sum(1 for _, ok, _ in RESULTS if ok)
    total = len(RESULTS)
    print(f"\n{'='*60}\nRESULT: {passed}/{total} passed, {total - passed} failed")
    fails = [n for n, ok, _ in RESULTS if not ok]
    if fails:
        print("Failed checks:")
        for f in fails:
            print("  -", f)
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
