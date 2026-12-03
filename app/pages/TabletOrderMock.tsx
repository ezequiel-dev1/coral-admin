"use client";

import type { CSSProperties, Dispatch, RefObject, SetStateAction } from "react";
import { parsePrice } from "../lib/orders";
import type { MenuItem } from "../lib/dynamodb";

/**
 * Restaurant-side tablet order mock (Uber Eats, DiDi Food and Rappi styles, generic look, no logos).
 * Ported from the standalone mock HTML so the page needs no extra web files.
 * Items text format, one per line:  qty | name | unit price | modifier; modifier
 */

export type PlatformStyle = "uber" | "didi" | "rappi";

export type MockForm = {
  plat: PlatformStyle;
  rest: string; num: string; type: "delivery" | "pickup"; cust: string; status: "new" | "prep" | "ready";
  placed: string; eta: string; courier: string; prep: string; items: string;
  instr: string; allergy: string; tx: string; promo: string; cur: string;
};

type Labels = Record<"ord" | "ns" | "ps" | "rs" | "dl" | "pk" | "pl" | "eta" | "cr" | "pt" | "it" | "ins" | "al" | "sm" | "sb" | "tx" | "pm" | "tt" | "a1" | "a2" | "a3" | "cn" | "min", string>;
type Platform = { pc: string; lang: "es"; L: Labels };

const PL: Record<PlatformStyle, Platform> = {
  uber: { pc: "#06c167", lang: "es", L: { ord: "Pedidos activos", ns: "Nuevo pedido", ps: "En preparación", rs: "Listo para recoger", dl: "Entrega a domicilio", pk: "Para recoger", pl: "Recibido", eta: "Recolección", cr: "Repartidor", pt: "Preparación", it: "artículos", ins: "Instrucciones", al: "Alergia", sm: "Resumen del pedido", sb: "Subtotal", tx: "Impuestos", pm: "Promoción", tt: "Total", a1: "Aceptar", a2: "Marcar como listo", a3: "Entregado", cn: "Cancelar pedido", min: "min" } },
  didi: { pc: "#ff7a1a", lang: "es", L: { ord: "Pedidos", ns: "Nuevos", ps: "En preparación", rs: "Listos", dl: "Entrega a domicilio", pk: "Recoger en tienda", pl: "Recibido", eta: "Recolección estimada", cr: "Repartidor", pt: "Preparación", it: "artículos", ins: "Notas del cliente", al: "Alergia", sm: "Resumen", sb: "Subtotal", tx: "IVA", pm: "Descuento", tt: "Total", a1: "Aceptar pedido", a2: "Listo para recoger", a3: "Entregado", cn: "Rechazar", min: "min" } },
  rappi: { pc: "#ff441f", lang: "es", L: { ord: "Pedido", ns: "NUEVO", ps: "EN PREPARACIÓN", rs: "LISTO", dl: "Domicilio", pk: "Para llevar", pl: "Hora del pedido", eta: "Entrega estimada", cr: "Repartidor", pt: "Tiempo de preparación", it: "productos", ins: "Comentarios", al: "Alergias", sm: "Resumen", sb: "Subtotal", tx: "Impoconsumo", pm: "Descuento", tt: "Total a cobrar", a1: "Aceptar", a2: "Marcar como listo", a3: "Entregado al repartidor", cn: "Cancelar pedido", min: "min" } },
};

/** Fallback orders shown when the menu is unavailable. */
export const PRESETS: Record<PlatformStyle, MockForm> = {
  uber: { plat: "uber", rest: "Cocina Dragón Dorado", num: "A7F2", type: "delivery", cust: "María G.", status: "new", placed: "18:27", eta: "18:42", courier: "Daniel K.", prep: "15", items: "2 | Pollo Kung Pao | 13.50 | Extra picante; Sin cacahuate\n1 | Rollitos primavera | 6.25 | Salsa agridulce\n3 | Arroz jazmín | 2.50 |\n1 | Té helado de mango | 4.25 | Poco hielo", instr: "Incluir servilletas y palillos.", allergy: "Alergia al cacahuate", tx: "3.12", promo: "5", cur: "$" },
  didi: { plat: "didi", rest: "Taquería El Güero", num: "48213", type: "delivery", cust: "Valeria R.", status: "new", placed: "18:27", eta: "18:45", courier: "Carlos M.", prep: "15", items: "2 | Tacos al pastor (orden) | 95.00 | Sin cebolla; Extra salsa verde\n1 | Quesadilla de flor de calabaza | 68.00 | Tortilla de maíz\n2 | Agua de jamaica 500 ml | 35.00 |\n1 | Guacamole con totopos | 82.00 | Picante bajo", instr: "Incluir servilletas y cubiertos.", allergy: "Alergia al cacahuate", tx: "47.2", promo: "40", cur: "$" },
  rappi: { plat: "rappi", rest: "Sabor Criollo", num: "384729", type: "delivery", cust: "Andrés P.", status: "new", placed: "18:27", eta: "18:50", courier: "Juliana T.", prep: "20", items: "1 | Bandeja paisa | 32900 | Sin chicharrón; Huevo frito\n2 | Jugo de lulo en leche | 8500 | Poco azúcar\n1 | Empanadas x3 | 9900 | Con ají", instr: "Tocar el citófono, apto 502.", allergy: "", tx: "4900", promo: "4000", cur: "$" },
};

const NAMES = ["Luis M.", "Fernanda S.", "Diego H.", "Camila O.", "Sofía V.", "Mateo R."];
const COURIERS = ["Daniel K.", "Hannah P.", "Marcus V.", "Ines O.", "Tomas J."];
const INSTRUCTIONS = ["Dejar con el portero.", "Empacar salsas por separado.", "", "Servilletas extra, por favor."];
const ALLERGIES = ["", "", "Alergia al cacahuate", "Sensibilidad al gluten"];
const STYLES: PlatformStyle[] = ["uber", "didi", "rappi"];

const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];
const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
const digits = (n: number) => Array.from({ length: n }, () => randInt(0, 9)).join("");
const clock = (offsetMin: number) =>
  new Date(Date.now() + offsetMin * 60000).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });

/** Builds a random order from available menu items, in a random platform style. */
export function buildRandomForm(menu: MenuItem[], style: PlatformStyle = pick(STYLES)): MockForm {
  const chosen = [...menu].sort(() => Math.random() - 0.5).slice(0, randInt(1, Math.min(4, menu.length)));
  const lines = chosen.map((m) => ({ qty: randInt(1, 3), name: m.name, price: parsePrice(m.price) }));
  const subtotal = lines.reduce((sum, l) => sum + l.qty * l.price, 0);
  const tax = style === "rappi" ? Math.round(subtotal * 0.16) : Math.round(subtotal * 16) / 100;
  return {
    plat: style, rest: "Coral",
    num: style === "uber" ? `${digits(1)}7F${digits(1)}` : digits(style === "rappi" ? 6 : 5),
    type: pick(["delivery", "pickup"] as const),
    cust: pick(NAMES),
    status: pick(["new", "prep", "ready"] as const),
    placed: clock(-randInt(0, 9)), eta: clock(20),
    courier: pick(COURIERS), prep: String(randInt(5, 25)),
    items: lines.map((l) => `${l.qty} | ${l.name} | ${l.price} |`).join("\n"),
    instr: pick(INSTRUCTIONS), allergy: pick(ALLERGIES),
    tx: String(tax), promo: "0", cur: "$",
  };
}

type Row = { qty: number; name: string; unit_price: number; line_total: number; modifiers: string[] };

function parseItems(text: string): Row[] {
  const rows: Row[] = [];
  text.split("\n").forEach((line) => {
    const q = line.split("|").map((x) => x.trim());
    if (q.length < 3 || !q[1]) return;
    const qty = parseFloat(q[0]) || 1;
    const unit = parseFloat(q[2]) || 0;
    const modifiers = (q[3] || "").split(";").map((x) => x.trim()).filter(Boolean);
    rows.push({ qty, name: q[1], unit_price: unit, line_total: +(qty * unit).toFixed(2), modifiers });
  });
  return rows;
}

const CSS = `
/* Galaxy Tab 11" class: 1280x800 CSS px screen (16:10) plus a 14px bezel. */
.ptm-tab{width:1308px;height:828px;background:#111;border-radius:26px;padding:14px;margin:auto;flex:none}
.ptm-stage{background:#fff}
.ptm-stage:fullscreen{display:flex;align-items:center;justify-content:center;overflow:auto}
.ptm-stage:fullscreen .ptm-tab{margin:0}
.ptm-screen{background:#f2f2f2;color:#111;border-radius:12px;height:100%;overflow:hidden;font-size:14px;line-height:1.4;display:flex;flex-direction:column}
.ptm-screen *{box-sizing:border-box}
.ptm-screen .top{background:#111;color:#fff;display:flex;justify-content:space-between;align-items:center;padding:0 16px;height:44px;font-size:13px;flex:none}
.ptm-screen .mod{color:#555;font-size:13px}
.ptm-screen .mut{color:#666;font-size:13px}
.ptm-screen .pr{font-variant-numeric:tabular-nums}
.ptm-screen .badge{display:inline-block;color:#fff;border-radius:6px;padding:2px 10px;font-size:12px;font-weight:600}
.ptm-screen .note{background:#fff4d6;border:1px solid #f0d58a;border-radius:8px;padding:8px;font-size:13px}
.ptm-screen .al{background:#fde4e4;border-color:#f0a0a0}
.ptm-screen .ln{display:flex;justify-content:space-between;padding:2px 0}
.ptm-screen .tot{font-weight:700;font-size:16px;border-top:1px solid #ddd;margin-top:4px;padding-top:6px}
.ptm-screen h4.k{margin:12px 0 4px;font-size:11px;color:#777;text-transform:uppercase;letter-spacing:.04em;font-weight:600}
.ptm-screen .btn{padding:10px 20px;border-radius:8px;font-weight:600;border:0;background:#eee;color:#111}
.ptm-screen .btn.m{background:var(--pc);color:#fff}
.ptm-screen .row{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid #f0f0f0}
.ptm-screen .row .q2{font-weight:700;min-width:30px}.ptm-screen .row .nm{flex:1}
.ptm-screen .A{display:grid;grid-template-columns:250px 1fr;flex:1;overflow:hidden}
.ptm-screen .A .q{background:#fff;border-right:1px solid #ddd}
.ptm-screen .A .q h4{margin:0;padding:12px 14px;font-size:12px;color:#777;text-transform:uppercase}
.ptm-screen .qi{padding:10px 14px;border-top:1px solid #eee}.ptm-screen .qi b{display:block}.ptm-screen .qi span{font-size:12px;color:#666}
.ptm-screen .qi.on{background:#e8f5ee;border-left:4px solid var(--pc);padding-left:10px}
.ptm-screen .A .tk{display:flex;flex-direction:column;background:#fff;overflow:hidden}
.ptm-screen .th{padding:14px 20px;border-bottom:1px solid #eee;display:flex;justify-content:space-between}
.ptm-screen .th .n{font-size:26px;font-weight:700}
.ptm-screen .tb{display:grid;grid-template-columns:1fr 250px;flex:1;overflow:hidden}
.ptm-screen .it{padding:14px 20px;overflow:hidden}
.ptm-screen .sd{background:#fafafa;border-left:1px solid #eee;padding:14px 16px}
.ptm-screen .act{padding:12px 20px;border-top:1px solid #eee;display:flex;gap:10px;justify-content:flex-end;background:#fff}
.ptm-screen .B{display:flex;flex-direction:column;flex:1;overflow:hidden}
.ptm-screen .B .tp{background:#fff;border-bottom:3px solid var(--pc);display:flex;justify-content:space-between;align-items:center;padding:0 16px;height:48px;flex:none;font-weight:600}
.ptm-screen .tabs{display:flex;gap:6px;padding:10px 16px;background:#fff;flex:none}
.ptm-screen .tabs span{padding:6px 14px;border-radius:99px;background:#eee;font-size:13px}
.ptm-screen .tabs span.on{background:var(--pc);color:#fff;font-weight:600}
.ptm-screen .B .bd{flex:1;display:grid;grid-template-columns:1fr 280px;gap:12px;padding:12px 16px;overflow:hidden}
.ptm-screen .card{background:#fff;border-radius:12px;padding:14px;border:1px solid #e5e5e5;margin-bottom:10px}
.ptm-screen .B .big{font-size:24px;font-weight:800;color:var(--pc)}
.ptm-screen .chip{display:inline-block;border:1px solid var(--pc);color:var(--pc);border-radius:99px;padding:1px 10px;font-size:12px;margin-left:6px}
.ptm-screen .B .bt{display:flex;gap:10px;padding:10px 16px;background:#fff;flex:none}.ptm-screen .B .bt .btn{flex:1}
.ptm-screen .C{display:flex;flex-direction:column;flex:1;overflow:hidden}
.ptm-screen .C .bn{background:var(--pc);color:#fff;padding:14px 22px;display:flex;justify-content:space-between;align-items:center;flex:none}
.ptm-screen .C .bn .n{font-size:30px;font-weight:800}
.ptm-screen .C .pill{background:#fff;color:var(--pc);border-radius:99px;padding:4px 14px;font-weight:700;font-size:13px}
.ptm-screen .C .bd{flex:1;background:#fff;padding:12px 22px;overflow:hidden;display:grid;grid-template-columns:1fr 260px;gap:22px}
.ptm-screen table{width:100%;border-collapse:collapse}
.ptm-screen th{font-size:11px;text-transform:uppercase;color:#777;text-align:left;border-bottom:2px solid #eee;padding:6px 4px}
.ptm-screen td{padding:8px 4px;border-bottom:1px solid #f0f0f0;vertical-align:top}
.ptm-screen td.n,.ptm-screen th.n{text-align:right}
.ptm-screen em{display:block;color:#666;font-size:12px;font-style:normal}
.ptm-screen .C .bt{padding:12px 22px;background:#fff;border-top:1px solid #eee;display:flex;gap:10px;flex:none}.ptm-screen .C .bt .btn{flex:1;padding:14px}
`;

const field = "w-full rounded-lg border border-input bg-background px-2 py-1.5 text-sm";
const labelCls = "mb-1 mt-3 block text-xs text-[var(--text-muted)]";

type Props = { form: MockForm; setForm: Dispatch<SetStateAction<MockForm>>; tabRef: RefObject<HTMLDivElement | null> };

export function TabletOrderMock({ form, setForm, tabRef }: Props) {
  const p = PL[form.plat];
  const L = p.L;
  const rows = parseItems(form.items);
  const sub = rows.reduce((a, r) => a + r.qty * r.unit_price, 0);
  const tx = +form.tx || 0;
  const pr = +form.promo || 0;
  const tot = sub + tx - pr;
  const cnt = rows.reduce((a, r) => a + r.qty, 0);
  const st = form.status === "new" ? L.ns : form.status === "prep" ? L.ps : L.rs;
  const ty = form.type === "delivery" ? L.dl : L.pk;
  const act = form.status === "new" ? L.a1 : form.status === "prep" ? L.a2 : L.a3;
  const col = form.status === "new" ? p.pc : form.status === "prep" ? "#f5a623" : "#276ef1";
  const m = (n: number) => form.cur + (form.plat === "rappi" ? Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".") : n.toFixed(2));
  const clockNow = clock(0);

  const mods = (r: Row, em = false) => r.modifiers.map((x, i) => (em ? <em key={i}>+ {x}</em> : <div key={i} className="mod">+ {x}</div>));
  const itemRows = (qtySuffix: string) => rows.map((r, i) => (
    <div key={i} className="row"><div className="q2">{r.qty}{qtySuffix}</div><div className="nm"><b>{r.name}</b>{mods(r)}</div><div className="pr">{m(r.line_total)}</div></div>
  ));
  const notes = (
    <>
      {form.instr && <><h4 className="k">{L.ins}</h4><div className="note">{form.instr}</div></>}
      {form.allergy && <><h4 className="k">{L.al}</h4><div className="note al">{form.allergy}</div></>}
    </>
  );
  const sum = (
    <>
      <h4 className="k">{L.sm}</h4>
      <div className="ln"><span>{L.sb}</span><span>{m(sub)}</span></div>
      <div className="ln"><span>{L.tx}</span><span>{m(tx)}</span></div>
      {pr ? <div className="ln"><span>{L.pm}</span><span>-{m(pr)}</span></div> : null}
      <div className="ln tot"><span>{L.tt}</span><span>{m(tot)}</span></div>
    </>
  );
  const info = (
    <>
      <div><b>{form.eta}</b></div>
      <div className="mod">{L.cr}: {form.courier}</div>
      <div className="mod">{L.pt}: {form.prep} {L.min} &middot; {cnt} {L.it}</div>
    </>
  );
  const buttons = (<><button className="btn">{L.cn}</button><button className="btn m">{act}</button></>);

  let screen;
  if (form.plat === "uber") {
    screen = (
      <>
        <div className="top"><span><b>{form.rest}</b> &middot; Pedidos</span><span>Tienda abierta &middot; {clockNow}</span></div>
        <div className="A">
          <div className="q">
            <h4>{L.ord} (3)</h4>
            <div className="qi on"><b>#{form.num} &middot; {form.cust}</b><span>{st} &middot; {ty}</span></div>
            <div className="qi"><b>#4C21 &middot; {NAMES[0]}</b><span>{L.ps} &middot; {L.pk}</span></div>
            <div className="qi"><b>#9E07 &middot; {NAMES[3]}</b><span>{L.rs} &middot; {L.dl}</span></div>
          </div>
          <div className="tk">
            <div className="th">
              <div><div className="n">#{form.num}</div><div>{form.cust} &middot; {ty}</div></div>
              <div style={{ textAlign: "right" }}><span className="badge" style={{ background: col }}>{st}</span><div className="mod">{L.pl} {form.placed}</div></div>
            </div>
            <div className="tb">
              <div className="it">{itemRows("x")}</div>
              <div className="sd"><h4 className="k" style={{ marginTop: 0 }}>{L.eta}</h4>{info}{notes}{sum}</div>
            </div>
            <div className="act">{buttons}</div>
          </div>
        </div>
      </>
    );
  } else if (form.plat === "didi") {
    screen = (
      <div className="B">
        <div className="tp"><span>{form.rest}</span><span className="mut">{clockNow}</span></div>
        <div className="tabs">
          <span className={form.status === "new" ? "on" : ""}>{L.ns} (1)</span>
          <span className={form.status === "prep" ? "on" : ""}>{L.ps} (2)</span>
          <span className={form.status === "ready" ? "on" : ""}>{L.rs} (1)</span>
        </div>
        <div className="bd">
          <div>
            <div className="card"><span className="big">No. {form.num}</span><span className="chip">{ty}</span><div style={{ marginTop: 4 }}>{form.cust} &middot; {L.pl} {form.placed}</div></div>
            <div className="card" style={{ padding: "4px 14px" }}>{itemRows(" x")}</div>
          </div>
          <div>
            <div className="card"><div className="mut">{L.eta}</div>{info}</div>
            {(form.instr || form.allergy) && <div className="card">{notes}</div>}
            <div className="card">{sum}</div>
          </div>
        </div>
        <div className="bt">{buttons}</div>
      </div>
    );
  } else {
    screen = (
      <div className="C">
        <div className="bn">
          <div><div style={{ fontSize: 12, opacity: 0.85 }}>{form.rest}</div><div className="n">{L.ord} {form.num}</div><div>{form.cust} &middot; {ty} &middot; {L.pl}: {form.placed}</div></div>
          <span className="pill">{st}</span>
        </div>
        <div className="bd">
          <div>
            <table>
              <thead><tr><th>Cant.</th><th>Producto</th><th className="n">Precio</th></tr></thead>
              <tbody>{rows.map((r, i) => (<tr key={i}><td><b>{r.qty}</b></td><td><b>{r.name}</b>{mods(r, true)}</td><td className="n pr">{m(r.line_total)}</td></tr>))}</tbody>
            </table>
          </div>
          <div><h4 className="k" style={{ marginTop: 0 }}>{L.eta}</h4>{info}{notes}{sum}</div>
        </div>
        <div className="bt">{buttons}</div>
      </div>
    );
  }

  const groundTruth = JSON.stringify({
    platform_style: form.plat, language: p.lang, restaurant: form.rest, order_number: form.num, order_type: ty, customer: form.cust,
    status: st, placed_at: form.placed, pickup_eta: form.eta, courier: form.courier, prep_minutes: +form.prep, items: rows, item_count: cnt,
    special_instructions: form.instr, allergy: form.allergy, subtotal: +sub.toFixed(2), tax: tx, promo_discount: pr, total: +tot.toFixed(2), displayed_total: m(tot),
  }, null, 1);

  const set = <K extends keyof MockForm>(key: K) => (value: MockForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const text = (key: Exclude<keyof MockForm, "plat" | "type" | "status">, label: string, type = "text") => (
    <div><label className={labelCls}>{label}</label><input className={field} type={type} step={type === "number" ? "0.01" : undefined} value={form[key]} onChange={(e) => set(key)(e.target.value)} /></div>
  );

  return (
    <div className="grid items-start gap-5 p-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <style>{CSS}</style>
      <div className="rounded-xl border border-input bg-[var(--surface)] p-3.5 text-[var(--text)]">
        <label className={labelCls}>Estilo de plataforma</label>
        <select className={field} value={form.plat} onChange={(e) => setForm(PRESETS[e.target.value as PlatformStyle])}>
          <option value="uber">Estilo Uber Eats</option><option value="didi">Estilo DiDi Food</option><option value="rappi">Estilo Rappi</option>
        </select>
        {text("rest", "Nombre del restaurante")}
        <div className="grid grid-cols-2 gap-2">
          {text("num", "Número de pedido")}
          <div><label className={labelCls}>Tipo de pedido</label><select className={field} value={form.type} onChange={(e) => set("type")(e.target.value as MockForm["type"])}><option value="delivery">Domicilio</option><option value="pickup">Para recoger</option></select></div>
          {text("cust", "Cliente")}
          <div><label className={labelCls}>Estado</label><select className={field} value={form.status} onChange={(e) => set("status")(e.target.value as MockForm["status"])}><option value="new">Nuevo</option><option value="prep">En preparación</option><option value="ready">Listo</option></select></div>
          {text("placed", "Hora del pedido")}{text("eta", "Recolección estimada")}
          {text("courier", "Repartidor")}{text("prep", "Preparación (min)", "number")}
        </div>
        <label className={labelCls}>Artículos: cant. | nombre | precio unitario | modificadores (separar con ;)</label>
        <textarea className={`${field} min-h-[130px] font-mono text-xs`} value={form.items} onChange={(e) => set("items")(e.target.value)} />
        {text("instr", "Instrucciones especiales")}
        {text("allergy", "Nota de alergia")}
        <div className="grid grid-cols-2 gap-2">{text("tx", "Impuestos", "number")}{text("promo", "Descuento", "number")}</div>
        {text("cur", "Símbolo de moneda")}
        <label className={labelCls}>Datos de referencia (JSON de lo que muestra la pantalla)</label>
        <textarea className={`${field} min-h-[160px] font-mono text-xs`} readOnly value={groundTruth} />
      </div>
      <div className="overflow-x-auto">
        <div ref={tabRef} className="ptm-stage">
          <div className="ptm-tab">
            <div className="ptm-screen" style={{ "--pc": p.pc } as CSSProperties}>{screen}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
