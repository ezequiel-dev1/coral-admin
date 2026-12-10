// Retypes employee documents of type "constanciaRegistroPoblacion" to "curp"
// (same document, deprecated duplicate type). Backs up the table to tmp/ first.
//
// Usage: node scripts/migrate-constancia-registro-to-curp.mjs <uat|production> [--dry-run]
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/migrate-constancia-registro-to-curp.mjs <uat|production> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');
const TableName = env === 'production' ? 'coral-prod-employees' : 'coral-employees';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const OLD = 'constanciaRegistroPoblacion';
const items = [];
let ExclusiveStartKey;
do {
  const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
  items.push(...(page.Items ?? []));
  ExclusiveStartKey = page.LastEvaluatedKey;
} while (ExclusiveStartKey);

const toMigrate = items.filter((e) => (e.documents ?? []).some((d) => d.type === OLD));
const docCount = toMigrate.reduce((n, e) => n + e.documents.filter((d) => d.type === OLD).length, 0);
console.log(`${TableName}: ${items.length} employees, ${toMigrate.length} with ${OLD} (${docCount} documents)`);
if (!toMigrate.length) process.exit(0);

if (!dryRun) {
  mkdirSync('tmp', { recursive: true });
  const backup = `tmp/${TableName}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backup, JSON.stringify(items, null, 1));
  console.log(`Backed up ${items.length} employees to ${backup}`);
}
for (const e of toMigrate) {
  const documents = e.documents.map((d) => (d.type === OLD ? { ...d, type: 'curp' } : d));
  console.log(`${dryRun ? 'Would update' : 'Updating'} ${e.id} ${e.fullName ?? ''}`);
  if (dryRun) continue;
  await db.send(new UpdateCommand({
    TableName,
    Key: { id: e.id },
    UpdateExpression: 'SET documents = :d',
    ConditionExpression: 'attribute_exists(id)',
    ExpressionAttributeValues: { ':d': documents },
  }));
}
console.log(`${dryRun ? 'Would migrate' : 'Migrated'} ${toMigrate.length} employees`);
