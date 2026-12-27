// Load purchase lines from a JSON file (see scripts/extract-purchases-xlsx.py).
//
//   node infra/seed-purchases.mjs infra/seed-purchases-nov2026.json                 # dry run
//   node infra/seed-purchases.mjs infra/seed-purchases-nov2026.json --apply         # UAT  (coral-purchases)
//   node infra/seed-purchases.mjs infra/seed-purchases-nov2026.json --apply --production   # coral-prod-purchases
//
// Ids are derived from the file name and line number, so re-running overwrites the same
// items instead of duplicating them.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, BatchWriteCommand } from "@aws-sdk/lib-dynamodb";

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error("usage: node infra/seed-purchases.mjs <file.json> [--apply] [--production]");
  process.exit(1);
}
const apply = flags.includes("--apply");
const table = flags.includes("--production") ? "coral-prod-purchases" : "coral-purchases";
const batchName = basename(file, ".json").replace(/^seed-purchases-/, "");
const lines = JSON.parse(readFileSync(file, "utf8"));
const items = lines.map((l, i) => ({ id: `pur-${batchName}-${String(i + 1).padStart(3, "0")}`, ...l }));
const total = items.reduce((s, i) => s + Number(i.total), 0);
console.log(`${items.length} lines, total ${total.toFixed(2)} -> ${table}${apply ? "" : " (dry run, pass --apply to write)"}`);
if (!apply) process.exit(0);

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" }));
for (let i = 0; i < items.length; i += 25) {
  const chunk = items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
  let request = { [table]: chunk };
  while (Object.keys(request).length) {
    const res = await client.send(new BatchWriteCommand({ RequestItems: request }));
    request = res.UnprocessedItems ?? {};
  }
}
console.log("done");
