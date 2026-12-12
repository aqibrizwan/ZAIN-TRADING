# ZAIN TRADING — Khata (Customer Ledger)

A mobile-first customer ledger app: record items per customer, track payments and
remaining balances, print receipts and share them on WhatsApp. Everything is stored
on the device through `localStorage`.

## Stack

- React 18 + Vite 6
- Tailwind CSS 3 (design tokens defined once in `tailwind.config.js`)
- Framer Motion 12 (all animation uses transform / opacity only, 0.15–0.35s)
- lucide-react icons

## Run

```bash
npm install
npm run dev      # development
npm run build    # production build in dist/
```

## Default account

| Field    | Value   |
| -------- | ------- |
| Username | `Rizwan` |
| Password | `5158`  |

The username is pre-filled. The password is never displayed; only a one-way
fingerprint of it is kept on the device. "Stay Logged In" (on by default) keeps the
session in `localStorage`; turning it off moves the session to `sessionStorage` so the
next visit asks for a login.

## Screens

1. **Login** — brand panel, shake + inline error on a wrong password.
2. **Khata** — customer details (auto customer number, date), item rows with live
   subtotals, totals with count-up numbers, sticky action bar (Calculator / Receipt /
   Save Khata).
3. **Customers** — outstanding + today summary cards, search, balance filter,
   per-customer history with edit / delete / receipt.
4. **Calculator** — bottom sheet; copies the result into a Quantity or Price field.
5. **Receipt** — printable sheet (print stylesheet isolates it) and WhatsApp share.
6. **Settings** — change password, JSON backup / restore, log out.

## Notes

- Money is always formatted as `Rs 12,500`.
- Destructive actions (delete entry, log out, restore) ask for confirmation.
- Save / delete / error feedback is delivered with toasts and an animated checkmark.
- Backups are plain JSON and can be restored from Settings → Data → Restore.
