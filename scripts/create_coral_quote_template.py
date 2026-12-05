from pathlib import Path
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.section import WD_SECTION
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "deliverables" / "Plantilla_Cotizacion_Servicios_Privados_Coral.docx"
LOGO = ROOT / "branding" / "CORAL LOGO" / "Sin Fondo" / "CORAL-Horizontal.png"

BLUE = "3756AA"
SALMON = "F47C59"
PALE_SALMON = "FDE8DF"
PALE_BLUE = "EAF0FC"
INK = "252525"
MUTED = "6E6E6E"
LINE = "D9D9D9"
WHITE = "FFFFFF"

def shade(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    el = OxmlElement("w:shd")
    el.set(qn("w:fill"), fill)
    tc_pr.append(el)

def borders(cell, color=LINE, size="8"):
    tc_pr = cell._tc.get_or_add_tcPr()
    borders_el = tc_pr.first_child_found_in("w:tcBorders")
    if borders_el is None:
        borders_el = OxmlElement("w:tcBorders")
        tc_pr.append(borders_el)
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        tag = "w:" + side
        el = borders_el.find(qn(tag))
        if el is None:
            el = OxmlElement(tag)
            borders_el.append(el)
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), size)
        el.set(qn("w:color"), color)

def margins(cell, top=110, start=120, bottom=110, end=120):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    tcMar = tcPr.first_child_found_in("w:tcMar")
    if tcMar is None:
        tcMar = OxmlElement("w:tcMar")
        tcPr.append(tcMar)
    for m, v in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tcMar.find(qn("w:" + m))
        if node is None:
            node = OxmlElement("w:" + m)
            tcMar.append(node)
        node.set(qn("w:w"), str(v)); node.set(qn("w:type"), "dxa")

def set_repeat_table_header(row):
    trPr = row._tr.get_or_add_trPr()
    tblHeader = OxmlElement("w:tblHeader")
    tblHeader.set(qn("w:val"), "true")
    trPr.append(tblHeader)

def set_cell_text(cell, text, bold=False, color=INK, size=9.5, align=None):
    cell.text = ""
    p = cell.paragraphs[0]
    if align is not None: p.alignment = align
    p.paragraph_format.space_after = Pt(0)
    r = p.add_run(text)
    r.bold = bold; r.font.name = "Arial"; r.font.size = Pt(size); r.font.color.rgb = RGBColor.from_string(color)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER

def add_label(doc, text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(13)
    p.paragraph_format.space_after = Pt(5)
    r = p.add_run(text.upper())
    r.font.name = "Arial"; r.font.size = Pt(8.5); r.bold = True; r.font.color.rgb = RGBColor.from_string(BLUE)
    return p

def add_field_grid(doc, rows):
    table = doc.add_table(rows=0, cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    table.columns[0].width = Inches(1.55); table.columns[1].width = Inches(5.4)
    for label, value in rows:
        cells = table.add_row().cells
        for c in cells: borders(c); margins(c)
        shade(cells[0], PALE_BLUE)
        set_cell_text(cells[0], label, True, BLUE, 9)
        set_cell_text(cells[1], value, False, INK, 9.5)
    return table

def add_footer(section):
    footer = section.footer
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    r = p.add_run("CORAL  |  COTIZACIÓN DE SERVICIOS PRIVADOS  |  Vigencia: [DD/MM/AAAA]")
    r.font.name = "Arial"; r.font.size = Pt(8); r.font.color.rgb = RGBColor.from_string(MUTED)

def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc = Document()
    sec = doc.sections[0]
    sec.top_margin = Inches(.52); sec.bottom_margin = Inches(.55)
    sec.left_margin = Inches(.62); sec.right_margin = Inches(.62)
    sec.page_width = Inches(8.5); sec.page_height = Inches(11)
    normal = doc.styles["Normal"]
    normal.font.name = "Arial"; normal.font.size = Pt(10); normal.font.color.rgb = RGBColor.from_string(INK)
    normal.paragraph_format.space_after = Pt(5)
    add_footer(sec)

    # Brand header
    hdr = doc.add_table(rows=1, cols=2); hdr.autofit = False; hdr.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr.columns[0].width = Inches(4.7); hdr.columns[1].width = Inches(2.25)
    left, right = hdr.rows[0].cells
    for c in (left, right): margins(c, 30, 0, 70, 0)
    p = left.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
    p.add_run().add_picture(str(LOGO), width=Inches(2.4))
    p = right.paragraphs[0]; p.alignment = WD_ALIGN_PARAGRAPH.RIGHT; p.paragraph_format.space_after = Pt(0)
    r = p.add_run("COTIZACIÓN"); r.bold = True; r.font.name = "Arial"; r.font.size = Pt(19); r.font.color.rgb = RGBColor.from_string(BLUE)
    p = right.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.RIGHT; p.paragraph_format.space_after = Pt(0)
    r = p.add_run("SERVICIOS PRIVADOS"); r.bold = True; r.font.name = "Arial"; r.font.size = Pt(8.5); r.font.color.rgb = RGBColor.from_string(SALMON)
    rule = doc.add_table(rows=1, cols=1); c = rule.cell(0,0); shade(c, SALMON); margins(c, 18, 0, 18, 0); c.text = ""

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(12); p.paragraph_format.space_after = Pt(4)
    r = p.add_run("Propuesta para [NOMBRE DEL CLIENTE]"); r.font.name = "Arial"; r.font.size = Pt(15); r.bold = True; r.font.color.rgb = RGBColor.from_string(INK)
    p = doc.add_paragraph("Gracias por considerar a Coral para su evento. Esta cotización resume los servicios, alcances e inversión propuesta.")
    p.paragraph_format.space_after = Pt(8); p.runs[0].font.size = Pt(9.5); p.runs[0].font.color.rgb = RGBColor.from_string(MUTED)

    meta = doc.add_table(rows=2, cols=4); meta.alignment = WD_TABLE_ALIGNMENT.CENTER; meta.autofit = False
    for row in meta.rows:
        for c in row.cells: borders(c); margins(c, 85, 95, 85, 95)
    labels = [("No. COTIZACIÓN", "[COT-000]"), ("FECHA", "[DD/MM/AAAA]"), ("VIGENCIA", "[DD/MM/AAAA]"), ("ASESOR", "[NOMBRE]")]
    for i, (lab, val) in enumerate(labels):
        shade(meta.cell(0,i), BLUE); set_cell_text(meta.cell(0,i), lab, True, WHITE, 7.5, WD_ALIGN_PARAGRAPH.CENTER)
        set_cell_text(meta.cell(1,i), val, True, INK, 9, WD_ALIGN_PARAGRAPH.CENTER)

    add_label(doc, "Datos del evento")
    add_field_grid(doc, [("Cliente", "[Nombre / empresa]"), ("Evento", "[Tipo de evento]"), ("Fecha y horario", "[Día, fecha, hora de inicio y término]"), ("Ubicación", "[Lugar / dirección]"), ("Personas estimadas", "[Número de invitados]")])

    add_label(doc, "Detalle de servicios")
    items = doc.add_table(rows=1, cols=4); items.alignment = WD_TABLE_ALIGNMENT.CENTER; items.autofit = False
    heads = ["SERVICIO O CONCEPTO", "CANTIDAD", "PRECIO UNIT.", "IMPORTE"]
    for i,h in enumerate(heads):
        c=items.cell(0,i); shade(c, BLUE); borders(c); margins(c); set_cell_text(c,h,True,WHITE,8.2,WD_ALIGN_PARAGRAPH.CENTER)
    set_repeat_table_header(items.rows[0])
    for n in range(5):
        cells=items.add_row().cells
        for i,c in enumerate(cells):
            borders(c); margins(c,125,110,125,110)
            if n % 2: shade(c, "F8FAFE")
        vals=["[Descripción del servicio]" if n==0 else "", "[ ]" if n==0 else "", "$[0.00]" if n==0 else "", "$[0.00]" if n==0 else ""]
        for i,v in enumerate(vals): set_cell_text(cells[i],v,False,INK,9, WD_ALIGN_PARAGRAPH.LEFT if i==0 else WD_ALIGN_PARAGRAPH.CENTER)
    totals = doc.add_table(rows=4, cols=2); totals.alignment=WD_TABLE_ALIGNMENT.RIGHT; totals.autofit=True
    for i,(lab,val) in enumerate([("Subtotal", "$[0.00]"),("IVA", "$[0.00]"),("Descuento", "$[0.00]"),("TOTAL", "$[0.00]")]):
        a,b=totals.rows[i].cells
        for c in (a,b): borders(c); margins(c,85,120,85,120)
        if i==3: shade(a,SALMON); shade(b,SALMON); color=WHITE
        else: color=INK
        set_cell_text(a,lab,True,color,9.2,WD_ALIGN_PARAGRAPH.RIGHT); set_cell_text(b,val,True,color,9.2,WD_ALIGN_PARAGRAPH.RIGHT)

    add_label(doc, "Alcances y consideraciones")
    for text in ["Esta cotización incluye: [describir servicios, montaje, personal, materiales y entregables].", "No incluye: [describir exclusiones, traslados, permisos, renta de mobiliario u otros conceptos].", "Cambios en el número de personas, horario, sede o alcance pueden modificar la inversión final."]:
        p=doc.add_paragraph(style="Normal"); p.style = doc.styles["Normal"]; p.paragraph_format.left_indent=Inches(.16); p.paragraph_format.first_line_indent=Inches(-.16); p.add_run("• ").font.color.rgb=RGBColor.from_string(SALMON); p.add_run(text)

    add_label(doc, "Condiciones comerciales")
    conditions = [
        ("Vigencia", "La presente cotización es válida hasta [DD/MM/AAAA]."),
        ("Anticipo", "Para confirmar la fecha se requiere un anticipo de [__]% por un monto de $[0.00]."),
        ("Saldo", "El saldo restante deberá liquidarse a más tardar el [DD/MM/AAAA]."),
        ("Forma de pago", "[Transferencia / efectivo / tarjeta]. Datos bancarios: [indicar]."),
        ("Cancelaciones", "[Indicar política de cambios, cancelaciones y reembolsos]."),
    ]
    cond = doc.add_table(rows=0, cols=2); cond.alignment=WD_TABLE_ALIGNMENT.CENTER; cond.autofit=False
    cond.columns[0].width=Inches(1.35); cond.columns[1].width=Inches(5.6)
    for lab,txt in conditions:
        a,b=cond.add_row().cells
        for c in (a,b): borders(c); margins(c)
        shade(a, PALE_SALMON); set_cell_text(a,lab,True,BLUE,8.8); set_cell_text(b,txt,False,INK,9)

    p=doc.add_paragraph(); p.paragraph_format.space_before=Pt(14); p.paragraph_format.space_after=Pt(2)
    p.alignment=WD_ALIGN_PARAGRAPH.CENTER
    r=p.add_run("Aceptación de cotización"); r.bold=True; r.font.name="Arial"; r.font.size=Pt(11); r.font.color.rgb=RGBColor.from_string(BLUE)
    p=doc.add_paragraph("Al firmar o confirmar por escrito, el cliente acepta los servicios y condiciones descritos en esta cotización.")
    p.alignment=WD_ALIGN_PARAGRAPH.CENTER; p.runs[0].font.size=Pt(8.8); p.runs[0].font.color.rgb=RGBColor.from_string(MUTED)
    sig=doc.add_table(rows=2, cols=2); sig.alignment=WD_TABLE_ALIGNMENT.CENTER; sig.autofit=False
    for row in sig.rows:
        for c in row.cells: margins(c, 160, 80, 70, 80)
    for i,t in enumerate(["________________________________\n[NOMBRE Y FIRMA DEL CLIENTE]", "________________________________\n[NOMBRE Y FIRMA CORAL]"]):
        set_cell_text(sig.cell(0,i),"",False); set_cell_text(sig.cell(1,i),t,False,INK,8.5,WD_ALIGN_PARAGRAPH.CENTER)
    doc.save(OUT)
    print(OUT)

if __name__ == "__main__": main()
