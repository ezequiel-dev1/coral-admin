// Moves menu ingredients from the old free-text "percentage" (e.g. "1kg", "0.510kg")
// to unitSize (number) + unitType ("kg" | "lt" | "units"), then removes "percentage".
// Writes a JSON backup of the table to tmp/ before changing anything.
//
// Usage: node scripts/migrate-ingredient-units.mjs <uat|production> [--dry-run]
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/migrate-ingredient-units.mjs <uat|production> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');
const TableName = env === 'production' ? 'coral-prod-menu-ingredients' : 'coral-menu-ingredients';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

// Same rules as parseLegacyUnit in app/lib/dynamodb.ts.
function parseLegacyUnit(text) {
  const m = text.trim().toLowerCase().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*([a-z]*)\.?$/);
  if (!m) return { unitSize: null, unitType: '' };
  const size = Number(m[1]);
  const unit = m[2];
  const round = (n) => Math.round(n * 1000) / 1000;
  if (['kg', 'kgs', 'kilo', 'kilos'].includes(unit)) return { unitSize: round(size), unitType: 'kg' };
  if (['g', 'gr', 'grs', 'gramos'].includes(unit)) return { unitSize: round(size / 1000), unitType: 'kg' };
  if (['l', 'lt', 'lts', 'litro', 'litros'].includes(unit)) return { unitSize: round(size), unitType: 'lt' };
  if (['ml'].includes(unit)) return { unitSize: round(size / 1000), unitType: 'lt' };
  if (['pz', 'pza', 'pzas', 'pieza', 'piezas', 'u', 'un', 'unit', 'units', 'unidad', 'unidades'].includes(unit)) return { unitSize: round(size), unitType: 'units' };
  return { unitSize: round(size), unitType: '' };
}

const items = [];
let ExclusiveStartKey;
do {
  const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
  items.push(...(page.Items ?? []));
  ExclusiveStartKey = page.LastEvaluatedKey;
} while (ExclusiveStartKey);

const toMigrate = items.filter((i) => 'percentage' in i);
console.log(`${TableName}: ${items.length} ingredients, ${toMigrate.length} with "percentage"`);
if (!toMigrate.length) process.exit(0);

if (!dryRun) {
  mkdirSync('tmp', { recursive: true });
  const backup = `tmp/${TableName}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backup, JSON.stringify(items, null, 1));
  console.log(`Backed up ${items.length} ingredients to ${backup}`);
}

const unparsed = [];
for (const item of toMigrate) {
  const text = typeof item.percentage === 'string' ? item.percentage : String(item.percentage ?? '');
  const { unitSize, unitType } = text.trim() ? parseLegacyUnit(text) : { unitSize: null, unitType: '' };
  if (text.trim() && (unitSize === null || unitType === '')) unparsed.push(`${item.name}: "${text}" -> size ${unitSize}, type "${unitType}"`);
  if (dryRun) continue;
  await db.send(new UpdateCommand({
    TableName,
    Key: { id: item.id },
    UpdateExpression: 'SET unitSize = :s, unitType = :t REMOVE percentage',
    ConditionExpression: 'attribute_exists(id)',
    ExpressionAttributeValues: { ':s': unitSize, ':t': unitType },
  }));
}
console.log(`${dryRun ? 'Would migrate' : 'Migrated'} ${toMigrate.length} ingredients`);
if (unparsed.length) console.log('Needs a unit type picked in the app:\n - ' + unparsed.join('\n - '));
