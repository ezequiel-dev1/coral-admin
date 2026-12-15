// Backfills statusChangedAt (and version) on kitchen print jobs created before the print queue
// dashboard. The location-status-index is keyed on statusChangedAt, so jobs without it are
// invisible to the new queries. Run this AFTER the table's indexes are ACTIVE and BEFORE
// deploying the new API code.
// Writes a JSON backup of the table to tmp/ before changing anything.
//
// Usage: node scripts/migrate-print-job-status-changed.mjs <uat|production> [--dry-run]
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/migrate-print-job-status-changed.mjs <uat|production> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');
const TableName = env === 'production' ? 'coral-prod-kitchen-print-jobs' : 'coral-kitchen-print-jobs';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const items = [];
let ExclusiveStartKey;
do {
  const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
  items.push(...(page.Items ?? []));
  ExclusiveStartKey = page.LastEvaluatedKey;
} while (ExclusiveStartKey);

const toMigrate = items.filter((i) => !i.statusChangedAt);
console.log(`${TableName}: ${items.length} jobs, ${toMigrate.length} need statusChangedAt${dryRun ? ' (dry run)' : ''}`);
if (dryRun || toMigrate.length === 0) process.exit(0);

mkdirSync('tmp', { recursive: true });
const backup = `tmp/${TableName}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(backup, JSON.stringify(items, null, 2));
console.log(`Backup written to ${backup}`);

const now = Math.floor(Date.now() / 1000);
for (const job of toMigrate) {
  const changedAt = job.updatedAt ?? job.createdAt;
  // Old printed jobs are terminal and expire an hour from now; everything else stays active.
  const expire = job.status === 'printed';
  await db.send(new UpdateCommand({
    TableName,
    Key: { idempotencyKey: job.idempotencyKey },
    ConditionExpression: 'attribute_exists(idempotencyKey) AND attribute_not_exists(statusChangedAt)',
    UpdateExpression: `SET statusChangedAt = :changed, version = if_not_exists(version, :zero)${expire ? ', completedAt = :changed, expiresAt = :exp' : ''}`,
    ExpressionAttributeValues: { ':changed': changedAt, ':zero': 0, ...(expire ? { ':exp': now + 3600 } : {}) },
  }));
}
console.log(`Updated ${toMigrate.length} jobs.`);
