# Ingredient Stock and Dish Cost Plan

## Purpose

Give Coral a practical way to record how much raw material is on hand, identify ingredients that need restocking, and calculate what a dish costs using its existing recipe and the latest ingredient purchase price.

Build this progressively, starting with a small manual workflow. This document is a plan; it does not describe functionality that is already implemented.

## Existing architecture

- Ingredients already have an ID, name, category, purchase unit size, unit type, price, availability and notes in `coral-menu-ingredients`.
- Recipes in `coral-recipes` contain ingredient portions and can link to menu items and supplement recipes.
- Menu items have their own ingredient links and availability controls. These links do not contain portion quantities; recipe lines are the source for costing.
- Assets are managed separately and are not part of the initial food inventory scope.
- Data is stored in DynamoDB and the existing ingredient and recipe screens access it through `app/lib/dynamodb.ts`.

Reuse the existing ingredient and recipe records and IDs. Do not create a second ingredient catalog or require all ingredients to be configured at once.

## Decisions

- **Cost basis:** use the latest entered purchase price, rather than a weighted average. The price applies to the entered purchase quantity, not automatically to one kilogram or litre.
- **Stock:** initially, staff enter and update the quantity on hand manually. Sales do not automatically reduce it.
- **Minimum:** allow an optional minimum quantity per ingredient. Flag an ingredient when its known quantity is less than or equal to its configured minimum.
- **Unknown is not zero:** show stock or cost as not configured when required information is missing. A zero stock quantity or zero price is an explicit value.
- **Availability:** keep the existing manual availability control separate from stock alerts; a low quantity does not automatically make an item unavailable.

## Stage 1: Ingredient stock and purchase cost

Extend the existing Ingredients screen so a manager can enter:

- Quantity currently on hand and its unit.
- Minimum quantity and its unit.
- Latest purchase quantity, unit and total purchase price, using the existing purchase fields where they fit.

Show the calculated price per kilogram, litre or unit. Support conversions within the same measurement type, such as grams to kilograms and millilitres to litres. Do not infer conversions between weight, volume and individual units without an explicit ingredient-specific conversion.

Example: a 2 kg purchase costs $240. The current cost is $120 per kg; 150 g costs $18. An ingredient can have 5 kg on hand and a 2 kg minimum, independently of its 2 kg purchase size.

**Complete when:** a manager can set and update these values for selected existing ingredients, see the calculated unit cost, and distinguish missing values from zero. Existing records continue to work without inventory setup.

## Stage 2: Low-stock alerts

Show a low-stock indicator on the ingredient list and a concise list or count of ingredients to restock. Each alert should show the ingredient, current quantity and minimum in understandable units. Clear the alert when the recorded stock rises above the minimum or the minimum is removed. Show incomplete setup separately so missing values do not generate false alerts.

Initially these are in-app alerts based on manually entered stock. Decide later whether to add dashboard, email or push notifications.

**Complete when:** updating stock or minimum immediately changes the alert state, including at the exact minimum, and unconfigured ingredients are not falsely flagged.

## Stage 3: Dish cost from recipes

For a dish, calculate each ingredient's cost as its recipe portion multiplied by the latest purchase price per compatible unit. Display the ingredient portions and individual costs alongside the total. If a linked menu item has a selling price, optionally show the difference and food-cost percentage, clearly labelled as ingredient cost rather than full profitability.

Include linked supplement recipes by calculating their ingredient cost for the quantity used by the dish. This requires a numeric, unit-aware supplement yield; existing free-text yields must be reviewed or converted explicitly. Detect invalid or cyclic recipe links.

Never silently omit an ingredient or supplement from a displayed total. Identify missing ingredient links, prices, purchase quantities, portions, yields and incompatible units, and mark the total incomplete until they are resolved. Review legacy free-text quantities rather than guessing their meaning.

**Complete when:** a dish and a dish with a supplement show a verifiable cost breakdown, changing an ingredient's latest price updates the displayed cost, and incomplete recipes are clearly identified.

## Later stages

1. Add receiving and adjustment history so stock changes can be traced, with corrections instead of overwriting history.
2. Consider automatic depletion when orders are committed to the kitchen, after recipe quantities and order lifecycle rules are reliable. Handle retries and reversals safely.
3. Consider providers, suggested purchase orders, purchasing history and more advanced reports after stock and costing are in regular use.

Purchase orders, supplier integration, multi-location stock and forecasting are outside the initial release.

## Implementation and verification notes

- Add optional inventory fields compatibly; preserve existing ingredient IDs and the distinction between manual availability and stock quantity.
- Define a consistent quantity precision and rounding policy. Convert units before comparisons and calculations; round displayed currency, not intermediate values.
- Validate nonnegative stock, minimum and price, and a positive purchase quantity. Explain validation errors in the interface.
- Restrict changes using the app's existing authorization model and verify permissions at the data access boundary.
- Test unit conversion, zero and missing values, threshold equality, ingredient price changes, incomplete recipes and supplement yield calculations. Verify desktop and mobile layouts in both supported languages.
- Roll out with a small set of ingredients and dishes, compare calculated costs against actual purchase invoices and recipe portions, then expand coverage.

## Open design choices

- Where should the low-stock list appear: Ingredients only, or also the main dashboard?
- Which roles should be able to update stock, prices and minimums?
- What units and precision are needed for the first ingredients, especially liquids and items bought by the case?
