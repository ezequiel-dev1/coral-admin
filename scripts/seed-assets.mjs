// Seeds the assets table from the company inventory sheet ("Inventario", Assets tab).
// Totals are stored exactly as in the sheet: furniture rows include 8% tax, so total can
// differ from quantity x unitPrice.
//
// Usage: node scripts/seed-assets.mjs <uat|production> [--replace]
//   --replace  deletes every existing asset in the table first (writes a JSON backup to tmp/).
// Without --replace it upserts by fixed id, so re-running never duplicates rows.
// Uses the default AWS credential chain.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand, BatchWriteCommand } from '@aws-sdk/lib-dynamodb';

const env = process.argv[2];
if (!['uat', 'production'].includes(env)) throw new Error('Usage: node scripts/seed-assets.mjs <uat|production> [--replace]');
const replace = process.argv.includes('--replace');
const TableName = env === 'production' ? 'coral-prod-assets' : 'coral-assets';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const assets = [
 {
  "id": "asset-seed-001",
  "description": "campana con extractor",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 50650.38,
  "total": 50650.38
 },
 {
  "id": "asset-seed-002",
  "description": "refrigerador gris de una puerta",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 20400.0,
  "total": 22032.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-003",
  "description": "congelador de una puerta",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 23800.0,
  "total": 25704.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-004",
  "description": "estufa con 6 quemadores plancha con salamandra y gril y 2 hornos",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 40800.0,
  "total": 44064.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-005",
  "description": "mesa de trabajo",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 2550.0,
  "total": 2754.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-006",
  "description": "mesa de trabajo",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 3740.0,
  "total": 4039.2,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-007",
  "description": "estante grande",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 1700.0,
  "total": 1836.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-008",
  "description": "estante chico",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 1190.0,
  "total": 1285.2,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-009",
  "description": "freidora de 22 litros",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 12750.0,
  "total": 13770.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-010",
  "description": "Tarja Individual Con Escurridor",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 5950.0,
  "total": 6426.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-011",
  "description": "Sink Lavamanos",
  "quantity": 1,
  "unit": "pz",
  "category": "kitchenFurniture",
  "unitPrice": 1700.0,
  "total": 1836.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-012",
  "description": "Banco",
  "quantity": 3,
  "unit": "pz",
  "category": "diningFurniture",
  "unitPrice": 1360.0,
  "total": 4406.4,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-013",
  "description": "Mesa Madera",
  "quantity": 1,
  "unit": "pz",
  "category": "diningFurniture",
  "unitPrice": 4500.0,
  "total": 4860.0,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-014",
  "description": "Silla Madera",
  "quantity": 4,
  "unit": "pz",
  "category": "diningFurniture",
  "unitPrice": 2160.0,
  "total": 9331.2,
  "taxRate": 0.08
 },
 {
  "id": "asset-seed-015",
  "description": "sarten 10-1 de 5x2 de aluminio con mango hueco",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 638.0,
  "total": 1914.0
 },
 {
  "id": "asset-seed-016",
  "description": "olla con tapa 12 qt acero inoxidable winco",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 2118.52,
  "total": 6355.56
 },
 {
  "id": "asset-seed-017",
  "description": "cucharon de 8-1/3oz acero inoxidable uso rudo",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 166.67,
  "total": 833.35
 },
 {
  "id": "asset-seed-018",
  "description": "cucharas de acero inoxidable 15 \"",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 98.15,
  "total": 490.75
 },
 {
  "id": "asset-seed-019",
  "description": "bowl de acero inoxidable para mezclar de 12-2/5",
  "quantity": 4,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 216.67,
  "total": 866.68
 },
 {
  "id": "asset-seed-020",
  "description": "bowl de acero inoxidable para mezclar de 10-1/4",
  "quantity": 4,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 151.85,
  "total": 607.4
 },
 {
  "id": "asset-seed-021",
  "description": "bowl de acero inoxidable para mezclar de 8-2/3",
  "quantity": 4,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 114.81,
  "total": 459.24
 },
 {
  "id": "asset-seed-022",
  "description": "cacerola con tapa cap.8l mango hueco aluminio",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 1451.85,
  "total": 4355.55
 },
 {
  "id": "asset-seed-023",
  "description": "tabla de corte plastico verde 12x18",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 322.22,
  "total": 322.22
 },
 {
  "id": "asset-seed-024",
  "description": "tabla de corte plastico amarillo 12x18",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 322.22,
  "total": 322.22
 },
 {
  "id": "asset-seed-025",
  "description": "tabla de corte plastico rojo 15x20",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 438.89,
  "total": 438.89
 },
 {
  "id": "asset-seed-026",
  "description": "colador chino 7\" malla fina acero inoxidable",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 443.52,
  "total": 443.52
 },
 {
  "id": "asset-seed-027",
  "description": "pinza cocina chef recta 10\" acero inoxidable winco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 304.63,
  "total": 304.63
 },
 {
  "id": "asset-seed-028",
  "description": "bascula digital 5kg plastico blanco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 240.74,
  "total": 240.74
 },
 {
  "id": "asset-seed-029",
  "description": "cuchillo santoku 7\"cafe stal-winco",
  "quantity": 2,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 341.67,
  "total": 683.34
 },
 {
  "id": "asset-seed-030",
  "description": "cuchillo chef 8\"amarillo stal-winco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 415.74,
  "total": 415.74
 },
 {
  "id": "asset-seed-031",
  "description": "cuchillo chef 8\"rojo stal-winco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 415.74,
  "total": 415.74
 },
 {
  "id": "asset-seed-032",
  "description": "juego de pinzas metal bbq table king 89615",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 79.63,
  "total": 79.63
 },
 {
  "id": "asset-seed-033",
  "description": "inserto medio policarbonato 12 3/3 x4\"cap.qts",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 218.52,
  "total": 1092.6
 },
 {
  "id": "asset-seed-034",
  "description": "tapa de policarbonato para inserto medio",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 144.44,
  "total": 722.2
 },
 {
  "id": "asset-seed-035",
  "description": "exprimidor de plastico para limon japt13",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 43.52,
  "total": 43.52
 },
 {
  "id": "asset-seed-036",
  "description": "espumadera de malla fina redonda de 8\" acero inoxidable",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 118.52,
  "total": 118.52
 },
 {
  "id": "asset-seed-037",
  "description": "maldil tela corto 3bolsas medianas y pechera azul mediano",
  "quantity": 2,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 77.78,
  "total": 155.56
 },
 {
  "id": "asset-seed-038",
  "description": "espatulas de plastico 16\"estilo miserable resistente al calor",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 98.15,
  "total": 294.45
 },
 {
  "id": "asset-seed-039",
  "description": "cambro cuadrado policarbonato transparente de 6qt",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 294.44,
  "total": 883.32
 },
 {
  "id": "asset-seed-040",
  "description": "tapa plastico rojo cambro cuadrado de 6/8",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 62.96,
  "total": 188.88
 },
 {
  "id": "asset-seed-041",
  "description": "plato redondo 7.5 degradado azul centinela melamina yanco",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 117.59,
  "total": 587.95
 },
 {
  "id": "asset-seed-042",
  "description": "plato redondo 10.25\" diceño degradado azul centinela melamina yanco",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 211.11,
  "total": 1055.55
 },
 {
  "id": "asset-seed-043",
  "description": "bowl ensalada cap 18 oz diseño degradado azul centinela melanina yanco",
  "quantity": 5,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 146.3,
  "total": 731.5
 },
 {
  "id": "asset-seed-044",
  "description": "plato salsa 1oz estilo universo porcelana yanco",
  "quantity": 6,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 54.63,
  "total": 327.78
 },
 {
  "id": "asset-seed-045",
  "description": "tazon de ceramica azul 6.3 in",
  "quantity": 4,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 81.48,
  "total": 325.92
 },
 {
  "id": "asset-seed-046",
  "description": "paquete de 24 tenedores acero inoxidable dominion 7-1/8 winco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 322.22,
  "total": 322.22
 },
 {
  "id": "asset-seed-047",
  "description": "paquete de 24 cucharas de acero inoxidable 7\"windsor winco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 322.22,
  "total": 322.22
 },
 {
  "id": "asset-seed-048",
  "description": "abrelatas giratorio cromado 8 8/4 con manivela winco",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 637.96,
  "total": 637.96
 },
 {
  "id": "asset-seed-049",
  "description": "espatula para parrilla 5.25 x 3 de acero inoxodable y mango de madera",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 99.07,
  "total": 99.07
 },
 {
  "id": "asset-seed-050",
  "description": "atomizador pet botella 120ml transparente",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 26.0,
  "total": 26.0
 },
 {
  "id": "asset-seed-051",
  "description": "raspador para parrilla 4-3/5 de acero inoxidable y mango de plastico",
  "quantity": 2,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 62.04,
  "total": 124.08
 },
 {
  "id": "asset-seed-052",
  "description": "cortador de masa mango de plastico 6x3",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 98.15,
  "total": 98.15
 },
 {
  "id": "asset-seed-053",
  "description": "tortilladora de fierro grande 19 cm",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 314.0,
  "total": 314.0
 },
 {
  "id": "asset-seed-054",
  "description": "licuadora con procesador de alimentos oster blanco 2 en 1",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 1831.48,
  "total": 1831.48
 },
 {
  "id": "asset-seed-055",
  "description": "rallador 9\" 4lados inoxidable",
  "quantity": 1,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 178.7,
  "total": 178.7
 },
 {
  "id": "asset-seed-056",
  "description": "mostacero boca ancha 32 oz plastico transparente",
  "quantity": 3,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 65.74,
  "total": 197.22
 },
 {
  "id": "asset-seed-057",
  "description": "mostacero3 boquillas 32oz de plastico transparente",
  "quantity": 2,
  "unit": "pz",
  "category": "utensil",
  "unitPrice": 75.0,
  "total": 150.0
 },
 {
  "id": "asset-seed-058",
  "description": "cinta masking uso general 36x50",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 68.43,
  "total": 68.43
 },
 {
  "id": "asset-seed-059",
  "description": "combo marcador inkzall doble punta de 4pz",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 182.41,
  "total": 182.41
 },
 {
  "id": "asset-seed-060",
  "description": "tope de cuña pz plastico negra",
  "quantity": 2,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 22.22,
  "total": 44.44
 },
 {
  "id": "asset-seed-061",
  "description": "bateria hdx 3a 6pz",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 92.59,
  "total": 92.59
 },
 {
  "id": "asset-seed-062",
  "description": "cinta de montaje extrema 25mlm 1.5m",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 157.41,
  "total": 157.41
 },
 {
  "id": "asset-seed-063",
  "description": "perchero metal 4 ganchos nickel",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 369.44,
  "total": 369.44
 },
 {
  "id": "asset-seed-064",
  "description": "placa baños 11x 11cm",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 217.59,
  "total": 217.59
 },
 {
  "id": "asset-seed-065",
  "description": "espejo esmerirado 40 x60",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 739.81,
  "total": 739.81
 },
 {
  "id": "asset-seed-066",
  "description": "hdx pisos madera",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 162.04,
  "total": 162.04
 },
 {
  "id": "asset-seed-067",
  "description": "limpiador de vidrios",
  "quantity": 2,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 50.93,
  "total": 101.86
 },
 {
  "id": "asset-seed-068",
  "description": "letrero lava manos 5x20",
  "quantity": 1,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 42.59,
  "total": 42.59
 },
 {
  "id": "asset-seed-069",
  "description": "letrero enpuje",
  "quantity": 2,
  "unit": "pz",
  "category": "consumable",
  "unitPrice": 42.6,
  "total": 85.2
 }
];

if (replace) {
  const existing = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
    existing.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  mkdirSync('tmp', { recursive: true });
  const backup = `tmp/${TableName}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backup, JSON.stringify(existing, null, 1));
  console.log(`Backed up ${existing.length} existing assets to ${backup}`);
  for (let i = 0; i < existing.length; i += 25) {
    let RequestItems = { [TableName]: existing.slice(i, i + 25).map((a) => ({ DeleteRequest: { Key: { id: a.id } } })) };
    while (RequestItems && Object.keys(RequestItems).length) {
      const res = await db.send(new BatchWriteCommand({ RequestItems }));
      RequestItems = res.UnprocessedItems;
    }
  }
  console.log(`Deleted ${existing.length} assets from ${TableName}`);
}

const createdAt = new Date().toISOString();
for (const asset of assets) await db.send(new PutCommand({ TableName, Item: { ...asset, createdAt } }));
console.log(`Seeded ${assets.length} assets into ${TableName}`);
