# Payroll debt repayment setup

This feature is intentionally server-to-server. Never expose `WORK_TRACKING_API_KEY` in a `VITE_*` variable or browser code.

## Required server environment variables

Configure these on the Work Tracking server:

- `DEBT_API_BASE_URL`: base URL of the Income-and-expenses backend, without a trailing slash.
- `WORK_TRACKING_API_KEY`: shared secret; it must exactly match the value configured on the Income-and-expenses backend.

Configure the same `WORK_TRACKING_API_KEY` on the Income-and-expenses backend. Its `DEBT_SPREADSHEET_ID` must point to the existing debt spreadsheet.

## Debt spreadsheet tabs

The backend creates these tabs and headers if they do not exist:

- `Debts`: Debt ID, Creditor, Description, Principal, Outstanding Balance, Status, Created At, Updated At.
- `Repayments`: Transaction ID, Debt ID, Date, Amount, Deduction Type, Basis, Rate, Gross Pay, Payroll ID, Note.

Add each debt as a row in `Debts`. Use a unique Debt ID and enter the original principal in the Principal column. Outstanding balance is recalculated from the repayment ledger.

## Payroll rules

- Payroll dates are selected manually for each pay run.
- Gross pay is base wage + OT + travel + food + other income, before deductions.
- Each selected debt can use a fixed amount or a percentage of gross pay.
- Existing non-debt deductions are entered separately.
- A repayment uses one stable transaction ID across the debt ledger and the existing income/expense sheet.
- The existing income/expense sheet receives each repayment as a `รายจ่าย` transaction in category `ชำระหนี้`.

Apply the new Supabase migration before enabling the payroll tab in a deployed environment. This branch has not been deployed.
