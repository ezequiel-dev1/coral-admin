// Converts recipe amounts saved in kilograms to grams.
//   0.005 kg -> 5 g        0.400 kg -> 400 g        1.250 kg stays 1.250 kg (1000 g or more stays in kg)
// Covers every recipe line and every supplement amount. Units, and amounts already in grams, are untouched.
// Writes a JSON backup of the table to tmp/ before changing anything. Safe to re-run: converted rows are skipped.
//
// Usage: node scripts/migrate-recipe-units-to-grams.mjs <uat|production> [--dry-run]
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/migrate-recipe-units-to-grams.mjs <uat|production> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');
const TableName = env === 'production' ? 'coral-prod-recipes' : 'coral-recipes';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const KG_UNITS = ['kg', 'kgs', 'kilo', 'kilos', 'kilogramo', 'kilogramos'];

/** Returns the converted amount, or null when it needs no change. */
function convert(amount) {
  if (!amount || !KG_UNITS.includes(String(amount.unit ?? '').trim().toLowerCase())) return null;
  const kg = Number(String(amount.quantity ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(kg) || kg <= 0) return null;
  const grams = Math.round(kg * 1000);
  // 1000 g or more stays as kilograms, so the value is already in its final form.
  return grams >= 1000 ? { ...amount, quantity: grams / 1000, unit: 'kg' } : { ...amount, quantity: grams, unit: 'g' };
}

const items = [];
let ExclusiveStartKey;
do {
  const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
  items.push(...(page.Items ?? []));
  ExclusiveStartKey = page.LastEvaluatedKey;
} while (ExclusiveStartKey);

const changes = [];
const updates = [];
for (const recipe of items) {
  let touched = false;
  const lines = (recipe.lines ?? []).map((l) => {
    const next = convert(l);
    if (!next) return l;
    touched = true;
    changes.push(`${recipe.name} / ${l.ingredientName}: ${l.quantity} ${l.unit} -> ${next.quantity} ${next.unit}`);
    return next;
  });
  const supplementAmounts = Object.fromEntries(
    Object.entries(recipe.supplementAmounts ?? {}).map(([id, a]) => {
      const next = convert(a);
      if (!next) return [id, a];
      touched = true;
      changes.push(`${recipe.name} / supplement ${id}: ${a.quantity} ${a.unit} -> ${next.quantity} ${next.unit}`);
      return [id, next];
    }),
  );
  if (touched) updates.push({ id: recipe.id, lines, supplementAmounts, hasSupplementAmounts: Boolean(recipe.supplementAmounts) });
}

console.log(`${TableName}: ${items.length} recipes, ${updates.length} to convert, ${changes.length} amounts`);
changes.forEach((c) => console.log('  ' + c));
if (dryRun || !updates.length) process.exit(0);

mkdirSync('tmp', { recursive: true });
const backup = `tmp/${TableName}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(backup, JSON.stringify(items, null, 1));
console.log(`Backed up ${items.length} recipes to ${backup}`);

for (const u of updates) {
  await db.send(new UpdateCommand({
    TableName,
    Key: { id: u.id },
    UpdateExpression: u.hasSupplementAmounts ? 'SET #l = :l, supplementAmounts = :s' : 'SET #l = :l',
    ExpressionAttributeNames: { '#l': 'lines' },
    ExpressionAttributeValues: u.hasSupplementAmounts ? { ':l': u.lines, ':s': u.supplementAmounts } : { ':l': u.lines },
  }));
}
console.log(`Converted ${updates.length} recipes`);
