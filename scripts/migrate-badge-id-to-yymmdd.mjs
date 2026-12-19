// Rewrites employee badge IDs from CRAL-YYYYMMDD-XX to CRAL-YYMMDD-XX.
// Writes a JSON backup of the table to tmp/ before changing anything.
//
// Usage: node scripts/migrate-badge-id-to-yymmdd.mjs <uat|production> [--dry-run]
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/migrate-badge-id-to-yymmdd.mjs <uat|production> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');
const TableName = env === 'production' ? 'coral-prod-employees' : 'coral-employees';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
const { Items = [] } = await db.send(new ScanCommand({ TableName }));
if (!dryRun) {
  mkdirSync('tmp', { recursive: true });
  const file = `tmp/${TableName}-backup-${Date.now()}.json`;
  writeFileSync(file, JSON.stringify(Items, null, 2));
  console.log(`Backup: ${file}`);
}
for (const e of Items) {
  const m = /^CRAL-(\d{2})(\d{6})(-.*)$/.exec(e.badgeId ?? '');
  if (!m) continue;
  const next = `CRAL-${m[2]}${m[3]}`;
  console.log(`${e.id}: ${e.badgeId} -> ${next}`);
  if (dryRun) continue;
  await db.send(new UpdateCommand({
    TableName,
    Key: { id: e.id },
    UpdateExpression: 'SET badgeId = :n',
    ConditionExpression: 'badgeId = :o',
    ExpressionAttributeValues: { ':n': next, ':o': e.badgeId },
  }));
}
