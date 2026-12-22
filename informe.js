// Arma el informe PDF en el navegador (jsPDF + autoTable), con el mismo contenido que la versión de PC.
"use strict";

const MESES_PDF = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre",
  "Octubre", "Noviembre", "Diciembre"];

// Las fuentes del PDF no tienen emojis ni algunos signos: se limpian.
const limpio = (s) => String(s ?? "").replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
  .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "").trim();

function plataPDF(n) {
  const neg = n < 0; n = Math.abs(Math.round(n * 100) / 100);
  const [ent, dec] = n.toFixed(2).split(".");
  const s = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (dec === "00" ? "" : "," + dec);
  return (neg ? "-$ " : "$ ") + s;
}
const fechaPDF = (iso) => iso.split("-").reverse().join("/");

async function generarPDF(anio) {
  if (!window.jspdf) throw new Error("No se cargó la parte que arma el PDF. Cerrá la página, abrila de nuevo y probá otra vez.");
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), M = 50;
  const VERDE = [47, 111, 79], ROJO = [176, 58, 46], GRIS = [107, 99, 88], FONDO = [241, 237, 230];
  const res = resumen(anio);
  const periodo = anio ? `Año ${anio}` : "Todos los años";
  const titulo = "Contabilidad Pan de Azúcar";
  let y = 60;

  doc.setFont("helvetica", "bold").setFontSize(20).setTextColor(30).text(titulo, M, y);
  y += 20;
  doc.setFont("helvetica", "normal").setFontSize(13).text(`Informe de cuentas - ${periodo}`, M, y);
  y += 15;
  const h = new Date();
  doc.setFontSize(10).setTextColor(...GRIS).text(`Generado el ${String(h.getDate()).padStart(2, "0")}/${String(h.getMonth() + 1).padStart(2, "0")}/${h.getFullYear()}`, M, y);
  y += 18;

  // Caja de totales
  const cw = (W - 2 * M) / 3;
  doc.setDrawColor(216, 208, 196).setFillColor(251, 249, 245).rect(M, y, W - 2 * M, 58, "FD");
  [["Entró", res.ingresos, VERDE], ["Salió", res.gastos, ROJO], ["Quedó", res.saldo, res.saldo >= 0 ? VERDE : ROJO]]
    .forEach(([et, n, col], i) => {
      const cx = M + cw * i + cw / 2;
      doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...GRIS).text(et, cx, y + 18, { align: "center" });
      doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(...col).text(plataPDF(n), cx, y + 42, { align: "center" });
    });
  y += 74;
  const hi = res.historico;
  doc.setFont("helvetica", "bold").setFontSize(10.5).setTextColor(30)
    .text(`Plata puesta en la casa desde el principio: ${plataPDF(hi.invertido)}`, M, y);
  y += 14;
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...GRIS)
    .text(`Se gastó ${plataPDF(hi.gastos)} y se cobró ${plataPDF(hi.ingresos)} de alquiler.`, M, y);
  y += 26;

  const estiloBase = {
    margin: { left: M, right: M }, theme: "plain",
    styles: { font: "helvetica", fontSize: 9.5, cellPadding: 4, lineColor: [216, 208, 196], lineWidth: { bottom: 0.4 } },
    headStyles: { fillColor: FONDO, fontStyle: "bold", textColor: 30 },
  };
  const subtitulo = (t) => {
    if (y > doc.internal.pageSize.getHeight() - 100) { doc.addPage(); y = 60; }
    doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(...VERDE).text(t, M, y);
    y += 8;
  };
  const tabla = (head, body, opciones = {}) => {
    const cs = opciones.columnStyles || {}, propio = opciones.didParseCell;
    doc.autoTable({ ...estiloBase, startY: y, head: [head], body, ...opciones,
      didParseCell: (d) => {
        if (d.section === "head" && cs[d.column.index] && cs[d.column.index].halign) d.cell.styles.halign = cs[d.column.index].halign;
        if (propio) propio(d);
      } });
    y = doc.lastAutoTable.finalY + 24;
  };
  const derecha = (cols) => Object.fromEntries(cols.map((c) => [c, { halign: "right" }]));
  const filaTotal = (data) => { if (data.section === "body" && data.row.index === data.table.body.length - 1) { data.cell.styles.fontStyle = "bold"; } };

  if (anio) {
    subtitulo("Mes a mes");
    const filas = res.meses.filter((m) => m.ingresos || m.gastos)
      .map((m) => [MESES_PDF[m.mes - 1], plataPDF(m.ingresos), plataPDF(m.gastos), plataPDF(m.saldo)]);
    filas.push(["Total", plataPDF(res.ingresos), plataPDF(res.gastos), plataPDF(res.saldo)]);
    tabla(["Mes", "Entró", "Salió", "Quedó"], filas, { columnStyles: derecha([1, 2, 3]), didParseCell: filaTotal });
  }

  subtitulo("En qué se gastó");
  const gastos = res.categorias.filter((c) => c.tipo === "gasto");
  if (gastos.length) {
    const filas = gastos.map((c) => [limpio(c.categoria), String(c.cantidad), plataPDF(c.total),
      `${res.gastos ? Math.round(c.total / res.gastos * 100) : 0} %`]);
    filas.push(["Total", "", plataPDF(res.gastos), "100 %"]);
    tabla(["Categoría", "Veces", "Total", "%"], filas, { columnStyles: derecha([1, 2, 3]), didParseCell: filaTotal });
  } else {
    doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...GRIS).text("No hay gastos anotados.", M, y + 10);
    y += 30;
  }

  const personas = personasConTotales();
  for (const [tipo, tit, cab] of [
    ["me_prestaron", "Préstamos que pedí (todos los años)", ["Préstamo", "Me prestaron", "Pagué", "Me falta pagar"]],
    ["le_di", "Plata que di (todos los años)", ["Persona", "Le di", "Me devolvió", "Me deben"]]]) {
    const grupo = personas.filter((p) => p.tipo === tipo);
    if (!grupo.length) continue;
    subtitulo(tit);
    tabla(cab, grupo.map((p) => [limpio(p.nombre), plataPDF(p.dado), plataPDF(p.devuelto), plataPDF(p.dado - p.devuelto)]),
      { columnStyles: derecha([1, 2, 3]) });
  }

  // Detalle
  doc.addPage(); y = 60;
  subtitulo("Todo lo anotado");
  const movs = movimientosFiltrados({ anio }).reverse();
  if (movs.length) {
    tabla(["Fecha", "Categoría", "Detalle", "Factura", "Monto"],
      movs.map((m) => [fechaPDF(m.fecha), limpio(m.categoria), limpio(m.detalle), limpio(m.factura),
        plataPDF(m.tipo === "ingreso" ? m.monto : -m.monto)]),
      { styles: { ...estiloBase.styles, fontSize: 8.5 },
        columnStyles: { 0: { cellWidth: 58 }, 1: { cellWidth: 100 }, 3: { cellWidth: 62 }, 4: { halign: "right", cellWidth: 72 } },
        didParseCell: (d) => {
          if (d.section === "body" && d.column.index === 4) d.cell.styles.textColor = movs[d.row.index].tipo === "ingreso" ? VERDE : ROJO;
        } });
  } else {
    doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...GRIS).text("No hay nada anotado en este período.", M, y + 10);
  }

  const ET = { le_di: { di: "Le di", devolvio: "Me devolvió" }, me_prestaron: { di: "Me prestaron", devolvio: "Pagué" } };
  for (const p of personas) {
    const lista = vivos(S.prest).filter((x) => x.persona_id === p.id).sort((a, b) => (a.fecha > b.fecha ? 1 : -1));
    if (!lista.length) continue;
    subtitulo((p.tipo === "me_prestaron" ? "Préstamo que pedí - " : "Plata dada - ") + limpio(p.nombre));
    tabla(["Fecha", "Movimiento", "Detalle", "Monto"],
      lista.map((x) => [fechaPDF(x.fecha), ET[p.tipo][x.tipo], limpio(x.detalle), plataPDF(x.monto)]),
      { columnStyles: { 0: { cellWidth: 62 }, 1: { cellWidth: 80 }, 3: { halign: "right", cellWidth: 80 } } });
  }

  // Pie de página
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(138, 129, 116);
    const yy = doc.internal.pageSize.getHeight() - 28;
    doc.text(`${titulo} - ${periodo}`, M, yy);
    doc.text(`Página ${i} de ${n}`, W - M, yy, { align: "right" });
  }
  doc.setProperties({ title: `${titulo} - Informe ${periodo}`, author: "Hayde" });
  return { blob: doc.output("blob"), nombre: `Informe ${anio || "completo"} - Pan de Azucar.pdf` };
}
