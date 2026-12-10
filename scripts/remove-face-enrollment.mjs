// Removes the deprecated `attendanceEnrollment` (face enrollment) attribute from every
// employee record. Backs up the table to tmp/ first. Does not touch any other field.
//
// Usage: node scripts/remove-face-enrollment.mjs <uat|production> [--dry-run]
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/remove-face-enrollment.mjs <uat|production> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');
const TableName = env === 'production' ? 'coral-prod-employees' : 'coral-employees';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
const items = [];
let ExclusiveStartKey;
do {
  const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
  items.push(...(page.Items ?? []));
  ExclusiveStartKey = page.LastEvaluatedKey;
} while (ExclusiveStartKey);
const targets = items.filter((e) => 'attendanceEnrollment' in e);
console.log(`${TableName}: ${items.length} employees, ${targets.length} with attendanceEnrollment`);
if (!targets.length) process.exit(0);
if (!dryRun) {
  mkdirSync('tmp', { recursive: true });
  const backup = `tmp/${TableName}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backup, JSON.stringify(items, null, 1));
  console.log(`Backed up ${items.length} employees to ${backup}`);
}
for (const e of targets) {
  console.log(`${dryRun ? 'Would update' : 'Updating'} ${e.id} ${e.fullName ?? ''}`);
  if (dryRun) continue;
  await db.send(new UpdateCommand({ TableName, Key: { id: e.id }, UpdateExpression: 'REMOVE attendanceEnrollment' }));
}
console.log(dryRun ? 'Dry run: no changes made.' : `Removed attendanceEnrollment from ${targets.length} employees.`);
