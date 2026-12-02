# The Weekly Pot

A small app that plans our meals for the week.

I built it for my wife. Every week she planned our meals in four separate notes on her
phone, and added up the grocery prices with a calculator. I wanted to make her life easier.

<p>
  <img src="docs/screenshots/choose-meals.jpg" alt="The Choose Meals screen, showing photos of meals to pick from" width="320">
  <img src="docs/screenshots/menu.png" alt="The Menu screen, showing breakfast, dinner and lunch for each day" width="320">
</p>

## What it does

- **Choose meals.** Pick seven dinners and seven breakfasts from our own list of meals.
- **Menu.** The app spreads them across the week. Tap two dinners to swap their days.
  Each day's lunch is the dinner from the night before, unless you type something else.
- **Budget.** Tick the groceries you need and type what each one costs. The app adds
  them up and shows how much of the week's money is left.
- **Summary.** See the whole week and the shopping list on one screen, then save it.
- **History.** Look back at the weeks you saved.

Two people use it, and both sign in with the same account. The week looks the same on
both phones.

## Try it

The app lives at <https://benmuiruri.github.io/meal-plan/>. You need our household login
to get in.

## For developers

The app is one web page, `index.html`, with the meal-planning rules in `src/domain.js`.
The data is kept in Supabase, an online database, and `schema.sql` sets up its tables.

To run it on your own computer:

```bash
python3 -m http.server 8765
```

Then open <http://localhost:8765> in your browser.

To run the tests:

```bash
npm install
npm test
npm run test:old
```

The thinking behind the design is written down in
[weekly-pot-execution-plan.md](weekly-pot-execution-plan.md).
