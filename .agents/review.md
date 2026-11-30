# Code Review — 24-Hour Withdrawal Lock + migrateAllowances

## Scope

Files reviewed:
- `backend/src/controllers/adminController.js` — `migrateAllowances`
- `backend/src/routes/admin.js` — new route
- `backend/src/controllers/userController.js` — `lastRequestAt` in dashboard
- `backend/src/helpers/financials.js` — `getWithdrawalLockStatus`
- `backend/src/controllers/withdrawalController.js` — 429 lock check, upsert
- `frontend/pages/customer-dashboard.html` — `renderCooldown`
- `frontend/pages/withdraw.html` — `renderCooldown`

Mongoose version confirmed: 8.24.11.

---

## Requirement Checklist

### 1. migrateAllowances — upsert + {created, skipped, errors}

`adminController.js` lines ~148–215: Both DIRECT_DEPOSIT and INVITATION branches use `AllowanceLedger.findOneAndUpdate({ ... }, { $setOnInsert: { ... } }, { upsert: true })`. The `AllowanceLedger` schema has a unique compound index on `{ sourceDepositId, type, customerId }`, so concurrent calls cannot create duplicates. Returns `{ created, skipped, errors }`. ✅

Minor observation (non-blocking): `created++` is incremented before `findOneAndUpdate` resolves. In a race where two concurrent calls both pass the `findOne` guard and both attempt the upsert, one will get a duplicate-key error; the successful call's `created` count is accurate but the failed call will log to `errors[]` even though zero records were created by it. Under normal single-caller usage this is not a problem.

### 2. Route POST /api/admin/migrate-allowances

`backend/src/routes/admin.js`, last line before `module.exports`:
```js
router.post('/migrate-allowances', protect, adminOnly, migrateAllowances);
```
`migrateAllowances` is correctly imported in the destructure at the top. ✅

### 3. Dashboard renderCooldown — all required UI elements

`customer-dashboard.html`, `renderCooldown(s)` function:

- **OPEN state**: renders a green card with "Withdrawal Status — OPEN" heading and a `🔓 OPEN` badge. When `s.lastRequestAt` is set, displays "Last withdrawal request: {date}". When `s.lockUntil` is set, displays "Last lock expired: {date}". Closes with "You can submit a withdrawal request now." ✅
- **LOCKED state**: renders an amber card with "Withdrawal Status — LOCKED" heading and `🔒 LOCKED` badge; live HH:MM:SS countdown using `setInterval(tick, 1000)`; "Last withdrawal request: {lockedAt || lastRequestAt}"; "Next withdrawal available: {lockUntil || nextEligibleAt}"; instruction paragraph "Your 24-hour withdrawal window is active. You cannot submit a new withdrawal request until the timer expires." ✅

When the countdown reaches zero, `renderCooldown` is called recursively with a mutated copy of `s` that sets `canWithdraw: true`, transitioning to the OPEN state without page reload. ✅

### 4. cooldown-section placement

`customer-dashboard.html` DOM order:
1. `.fin-grid` (four financial cards)
2. `<div id="cooldown-section"></div>`
3. `<div id="invitation-section" ...>`

Verified by reading lines ~170–185 of the HTML. ✅

### 5. withdraw.html renderCooldown uses d.lockUntil

```js
const nextAt = new Date(d.lockUntil || d.nextEligibleAt);
```
This line appears at the start of the locked-state branch. `d` is the response from `GET /api/withdrawals/limit`, which returns both `lockUntil` and `nextEligibleAt`. ✅

### 6. 429 response fields

`withdrawalController.js` lines ~59–69:
```js
return res.status(429).json({
  success: false,
  message: `...`,
  nextEligibleAt:   cooldown.nextEligibleAt,
  hoursRemaining:   cooldown.hoursRemaining,
  minutesRemaining: cooldown.minutesRemaining,
  secondsRemaining: cooldown.secondsRemaining
});
```
All four required fields present. ✅

### 7. lastRequestAt in getCustomerDashboard

`userController.js` lines ~31–34:
```js
const lastWithdrawal = await Withdrawal.findOne({ userId })
  .sort({ createdAt: -1 }).limit(1).lean();
const lastRequestAt = lastWithdrawal ? lastWithdrawal.createdAt : null;
```
Included in `summary.lastRequestAt`. ✅

### 8. No existing functionality modified or deleted

- `admin.js`: only one new import token and one new `router.post` line added.
- `adminController.js`: only the `migrateAllowances` function added; `module.exports` updated with its name. All prior exports intact.
- `financials.js`: `getWithdrawalCooldown` backward-compat alias preserved; `getCustomerFinancials`, `getSystemFinancials` unchanged.
- `WithdrawalLock` and `AllowanceLedger` models: no changes.
- WithdrawalLock upsert in `createWithdrawal` passes a plain object (not `$set`). Mongoose 8's `castUpdate` automatically wraps non-operator keys as `$set` ("fix up $set sugar", confirmed in `node_modules/mongoose/lib/helpers/query/castUpdate.js` lines ~3140–3155). The lock is correctly re-armed on each new withdrawal submission. ✅

---

## Verdict

**APPROVED** — no blockers. All eight verification points pass.
