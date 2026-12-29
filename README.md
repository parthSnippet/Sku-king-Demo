# Sky King Packing portal

One place for a customer order from the first estimate to the last payment: cost estimate, approval, purchases, production, quality check, packing, dispatch, delivery and payments, with stock, employees, machines and reports.

Live: https://sku-king-demo.onrender.com

## How an order runs

Every order page shows the next step, who does it, and a button that opens the right form.

1. Order: add the customer and the order.
2. Cost estimate: material, labour, machines, other costs and the expected profit.
3. Approval: ten points to check, then the plan is locked and the material is reserved.
4. Material: request what is short, order it, enter the receipt.
5. Production: release the work order, issue the material, enter the daily progress.
6. Quality check: accepted pieces go to the finished goods, the others are held.
7. Packing
8. Dispatch
9. Delivery
10. Payment, then the order is closed.

## Where the data is

- Everything is saved in the browser (localStorage). There is no server and no database.
- Each browser and each device has its own data and its own logins.
- "Backup & data" in the menu saves everything to a file and brings it back, also on another device. Take a backup once a week.

## Work on the code

Needs Node.js.

| Command | What it does |
| --- | --- |
| `npm install` | Installs what the portal needs |
| `npm run dev` | Starts it on http://localhost:3000 |
| `npm test` | Runs the tests of the calculations and the workflow |
| `npm run lint` | Checks the types |
| `npm run build` | Builds the site into `dist` |

A push to `main` puts the new version online.

- `src/actions`: every change of the data, with its checks
- `src/utils`: costs, estimates, progress, permissions, saving
- `src/pages` and `src/components`: the screens
- `src/data`: the demo data of a new browser

The project was started in AI Studio: https://ai.studio/apps/84f6a701-6f24-4692-a33b-7af7e34a4c7e
