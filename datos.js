// Capa de datos: guarda y lee todo en Supabase.
// La pantalla llama a api("/api/...") igual que en la versión de PC, y acá se resuelve cada ruta.
"use strict";

// Si internet está muy lento, corta la espera en vez de dejar la pantalla trabada.
function fetchConLimite(url, op = {}) {
  const dir = String(url && url.url ? url.url : url);
  const c = new AbortController();
  const reloj = setTimeout(() => c.abort(), dir.includes("/functions/") ? 90000 : 25000);
  if (op.signal) op.signal.addEventListener("abort", () => c.abort());
  return fetch(url, { ...op, signal: c.signal }).finally(() => clearTimeout(reloj));
}

// Si no cargó la librería o config.js, sb queda en null y la pantalla muestra un aviso claro.
const sb = window.supabase && window.CONFIG
  ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
      global: { fetch: fetchConLimite },
    })
  : null;

const S = { t: 0, movs: [], cats: [], personas: [], prest: [], ajustes: {} };

function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function errorLindo(e) {
  const m = String((e && (e.message || e.error_description)) || "");
  if (e && e.code === "23505") return new Error("Ya existe uno con ese nombre.");
  if (/jwt|session|not authenticated|refresh token/i.test(m)) return new Error("Se cerró la sesión. Volvé a entrar con tu PIN.");
  if (/fetch|network|load failed|abort|timeout|timed out/i.test(m) || (e && [540, 502, 503, 504].includes(e.status))) {
    S.t = 0; // no se sabe si llegó a guardarse: la próxima vez se vuelve a leer todo
    return new Error(navigator.onLine === false
      ? "No hay conexión a internet. Probá de nuevo en un rato."
      : "No se pudo conectar. Fijate si te anda internet y probá de nuevo. Si internet anda bien, avisale a Caetano.");
  }
  if (/row-level security|permission/i.test(m)) return new Error("Esta cuenta no tiene permiso para ver las cuentas.");
  console.error(e);
  return new Error("No se pudo completar. Probá de nuevo.");
}

async function q(promesa) {
  let r;
  try { r = await promesa; } catch (e) { throw errorLindo(e); }
  if (r.error) throw errorLindo({ code: r.error.code, message: r.error.message, status: r.status });
  return r.data;
}

async function listar(tabla) {
  const orden = tabla === "ajustes" ? "clave" : "id";
  let todo = [];
  for (let desde = 0; ; desde += 1000) {
    const d = await q(sb.from(tabla).select("*").order(orden).range(desde, desde + 999));
    todo = todo.concat(d);
    if (d.length < 1000) break;
  }
  return todo;
}

// Para comparar sin importar mayúsculas ni tildes ("jardineria" = "Jardinería")
const simple = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const conMonto = (r) => ({ ...r, monto: Number(r.monto) });

async function cargarTodo() {
  const [m, c, p, x, a] = await Promise.all(["movimientos", "categorias", "personas", "prestamos", "ajustes"].map(listar));
  S.movs = m.map(conMonto);
  S.cats = c;
  S.personas = p;
  S.prest = x.map(conMonto);
  S.ajustes = Object.fromEntries(a.map((r) => [r.clave, r.valor]));
  S.t = Date.now();
}

let cargando = null; // si dos pantallas piden los datos a la vez, se leen una sola vez
async function fresco() {
  if (Date.now() - S.t <= 20000) return;
  cargando = cargando || cargarTodo().finally(() => { cargando = null; });
  await cargando;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) S.t = 0; });

function reemplazar(lista, fila) {
  const i = lista.findIndex((x) => x.id === fila.id);
  if (i >= 0) lista[i] = fila; else lista.push(fila);
}

// ---------- validación
function fechaValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) throw new Error("La fecha no es válida.");
  const d = new Date(s + "T12:00");
  if (isNaN(d)) throw new Error("La fecha no es válida.");
  return s;
}
function montoValido(v) {
  const n = Math.round(Number(v) * 100) / 100;
  if (!(n > 0) || n > 1e10) throw new Error("El monto tiene que ser mayor que cero.");
  return n;
}
const txt = (v, max = 300) => String(v ?? "").trim().slice(0, max);

function datosMovimiento(b) {
  if (!["gasto", "ingreso"].includes(b.tipo)) throw new Error("Tipo no válido.");
  const categoria = txt(b.categoria, 60);
  if (!categoria) throw new Error("Falta elegir la categoría.");
  return { fecha: fechaValida(b.fecha), tipo: b.tipo, categoria, monto: montoValido(b.monto),
           detalle: txt(b.detalle), factura: txt(b.factura, 60) };
}

// ---------- cálculos
const vivos = (l) => l.filter((x) => !x.borrado);

function movimientosFiltrados(f) {
  let l = vivos(S.movs);
  if (f.anio) l = l.filter((m) => m.fecha.startsWith(f.anio));
  if (f.tipo === "gasto" || f.tipo === "ingreso") l = l.filter((m) => m.tipo === f.tipo);
  if (f.buscar) {
    const palabras = simple(f.buscar).split(/\s+/).filter(Boolean);
    l = l.filter((m) => {
      const texto = simple([m.detalle, m.categoria, m.factura].join(" "));
      const montos = [String(m.monto), String(m.monto).replace(".", ","), m.monto.toLocaleString("es-UY")];
      return palabras.every((p) => texto.includes(p) || montos.includes(p));
    });
  }
  return l.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id));
}

function historico() {
  let ingresos = 0, gastos = 0;
  for (const m of vivos(S.movs)) m.tipo === "ingreso" ? (ingresos += m.monto) : (gastos += m.monto);
  return { ingresos, gastos, invertido: gastos - ingresos };
}

function resumen(anio) {
  const l = vivos(S.movs);
  const anios = [...new Set(l.map((m) => m.fecha.slice(0, 4)))].sort().reverse();
  const meses = [];
  for (let k = 1; k <= 12; k++) {
    const pref = `${anio}-${String(k).padStart(2, "0")}`;
    let ingresos = 0, gastos = 0;
    for (const m of l) if (m.fecha.startsWith(pref)) m.tipo === "ingreso" ? (ingresos += m.monto) : (gastos += m.monto);
    meses.push({ mes: k, ingresos, gastos, saldo: ingresos - gastos });
  }
  const cats = {};
  for (const m of l) if (!anio || m.fecha.startsWith(anio)) {
    const k = m.tipo + "|" + m.categoria;
    cats[k] = cats[k] || { tipo: m.tipo, categoria: m.categoria, total: 0, cantidad: 0 };
    cats[k].total += m.monto; cats[k].cantidad++;
  }
  const categorias = Object.values(cats).sort((a, b) => b.total - a.total);
  const ingresos = anio ? meses.reduce((s, m) => s + m.ingresos, 0) : categorias.filter((c) => c.tipo === "ingreso").reduce((s, c) => s + c.total, 0);
  const gastos = anio ? meses.reduce((s, m) => s + m.gastos, 0) : categorias.filter((c) => c.tipo === "gasto").reduce((s, c) => s + c.total, 0);
  return { anio, anios, ingresos, gastos, saldo: ingresos - gastos, meses: anio ? meses : [], categorias, historico: historico() };
}

function personasConTotales() {
  return vivos(S.personas).map((p) => {
    let dado = 0, devuelto = 0;
    for (const x of vivos(S.prest)) if (x.persona_id === p.id) x.tipo === "di" ? (dado += x.monto) : (devuelto += x.monto);
    return { id: p.id, nombre: p.nombre, tipo: p.tipo, dado, devuelto };
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

// La categoría del alquiler se reconoce aunque le cambien el nombre.
function categoriaAlquiler() {
  const l = S.cats.filter((c) => c.tipo === "ingreso");
  return l.find((c) => c.id === S.ajustes.categoria_alquiler) || l.find((c) => c.nombre === "Alquiler")
    || l.find((c) => simple(c.nombre).includes("alquiler")) || null;
}

function ultimoAlquiler() {
  const cat = categoriaAlquiler();
  if (!cat) return null;
  const l = vivos(S.movs).filter((m) => m.tipo === "ingreso" && m.categoria === cat.nombre)
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id));
  return l.length ? l[0].monto : null;
}

// ---------- ayudas para anotar
const MESES_MIN = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre",
  "octubre", "noviembre", "diciembre"];
const isoDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const diasAntes = (iso, n) => { const d = new Date(iso + "T12:00"); d.setDate(d.getDate() - n); return isoDe(d); };
const sumarMeses = (ym, n) => { const [a, m] = ym.split("-").map(Number); return isoDe(new Date(a, m - 1 + n, 1, 12)).slice(0, 7); };
const MES_RE = /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/gi;
const mesesNombrados = (t) => [...new Set((String(t || "").match(MES_RE) || [])
  .map((x) => MESES_MIN.indexOf(x.toLowerCase().replace("septiembre", "setiembre"))))];

// ¿Falta anotar el alquiler? Devuelve "2026-12", o null si no hay nada que avisar.
// Un alquiler cuenta para el mes que nombra el detalle ("Alquiler de noviembre") y, si no nombra ninguno, para el de la fecha.
function alquilerQueFalta() {
  const cat = categoriaAlquiler();
  if (!cat || cat.oculta) return null;
  const hoy = hoyISO(), ym = hoy.slice(0, 7);
  const cobros = vivos(S.movs).filter((m) => m.tipo === "ingreso" && m.categoria === cat.nombre && m.fecha <= hoy)
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id));
  // Sin alquileres en los últimos 100 días, la casa no está alquilada: no se molesta
  if (!cobros.length || cobros[0].fecha < diasAntes(hoy, 100)) return null;
  const cubiertos = new Set();
  for (const c of cobros) {
    const mc = c.fecha.slice(0, 7), nombrados = mesesNombrados(c.detalle);
    if (!nombrados.length) { cubiertos.add(mc); continue; }
    for (const i of nombrados) // el mes nombrado más cercano a la fecha en que se cobró
      cubiertos.add([0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, 6].map((n) => sumarMeses(mc, n)).find((x) => Number(x.slice(5)) === i + 1));
  }
  const omitidos = S.ajustes.alquiler_omitido || [];
  const falta = (x) => !cubiertos.has(x) && !omitidos.includes(x);
  const anterior = sumarMeses(ym, -1);
  if (cobros.some((c) => c.fecha.slice(0, 7) < anterior) && falta(anterior)) return anterior;
  // El de este mes se avisa desde el día en que se suele cobrar
  const dia = Math.min(10, Number(cobros[0].fecha.slice(8)));
  return Number(hoy.slice(8)) >= dia && falta(ym) ? ym : null;
}

// Gastos que se repiten mes a mes, sacados de lo que ya está anotado. No hay que configurar nada.
function loDeSiempre() {
  const hoy = hoyISO(), ym = hoy.slice(0, 7), desde = diasAntes(hoy, 190), reciente = diasAntes(hoy, 100);
  const molde = (t) => simple(t).replace(/\(fecha aproximada\)/g, "").replace(MES_RE, "{mes}").replace(/\b20\d\d\b/g, "{año}").replace(/\s+/g, " ").trim();
  const mesesDe = (l) => new Set(l.map((m) => m.fecha.slice(0, 7)));
  const juntar = (l, f) => l.reduce((o, m) => { (o[f(m)] = o[f(m)] || []).push(m); return o; }, {});
  const nuevos = vivos(S.movs).filter((m) => m.tipo === "gasto" && m.fecha >= desde && m.fecha <= hoy)
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id));
  const grupos = [];
  for (const cat of S.cats.filter((c) => c.tipo === "gasto" && !c.oculta)) {
    const l = nuevos.filter((m) => m.categoria === cat.nombre);
    const porDetalle = Object.values(juntar(l, (m) => molde(m.detalle)));
    // Como OSE o UTE: más o menos una vez por mes, aunque el detalle cambie. Si no, tiene que repetirse el mismo detalle.
    if (l.length / mesesDe(l).size <= 1.5) grupos.push({ cat, l, detalle: (porDetalle.find((x) => x.length > 1 && molde(x[0].detalle)) || [])[0] });
    else for (const x of porDetalle) if (molde(x[0].detalle)) grupos.push({ cat, l: x, detalle: x[0] });
  }
  return grupos.filter((g) => mesesDe(g.l).size >= 2 && g.l[0].fecha >= reciente)
    .sort((a, b) => mesesDe(b.l).size - mesesDe(a.l).size || (a.l[0].fecha < b.l[0].fecha ? 1 : -1)).slice(0, 4)
    .map((g) => {
      let detalle = g.detalle ? g.detalle.detalle.replace(/\s*\(fecha aproximada\)/gi, "") : "";
      const nombrados = mesesNombrados(detalle);
      if (nombrados.length === 1) detalle = detalle.replace(MES_RE, MESES_MIN[Number(ym.slice(5)) - 1]).replace(/\b20\d\d\b/g, ym.slice(0, 4));
      return { id: g.l[0].id, categoria: g.cat.nombre, icono: g.cat.icono, detalle, monto: g.l[0].monto, fecha: g.l[0].fecha,
               esteMes: g.l[0].fecha.slice(0, 7) === ym };
    });
}

// ¿Ya está anotado lo mismo? (evita repetidos si se guardó pero se cortó internet)
async function movimientoRepetido(d) {
  await fresco();
  return vivos(S.movs).find((m) => m.tipo === d.tipo && m.categoria === d.categoria && m.fecha === d.fecha && m.monto === montoValido(d.monto)) || null;
}
async function prestamoRepetido(d) {
  await fresco();
  return vivos(S.prest).find((x) => x.persona_id === Number(d.persona_id) && x.tipo === d.tipo && x.fecha === d.fecha && x.monto === montoValido(d.monto)) || null;
}

async function asegurarCategoria(tipo, nombre) {
  if (S.cats.some((c) => c.tipo === tipo && c.nombre === nombre)) return;
  S.cats.push(await q(sb.from("categorias").insert({ tipo, nombre, orden: 1000 }).select().single()));
}

// Los nombres de personas no se pueden repetir ni con las borradas: a la borrada se le cambia el nombre.
async function liberarNombre(p) {
  const base = p.nombre.slice(0, 45);
  let n = 1, nombre;
  do { nombre = `${base} (anterior${n > 1 ? " " + n : ""})`; n++; }
  while (S.personas.some((x) => simple(x.nombre) === simple(nombre)));
  reemplazar(S.personas, await q(sb.from("personas").update({ nombre }).eq("id", p.id).select().single()));
}

function papelera() {
  const nuevo = (a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id);
  const viva = (id) => vivos(S.personas).find((p) => p.id === id);
  return {
    movimientos: S.movs.filter((m) => m.borrado).sort(nuevo),
    // Los de una persona borrada vuelven al recuperar a la persona
    prestamos: S.prest.filter((x) => x.borrado && viva(x.persona_id)).sort(nuevo)
      .map((x) => ({ ...x, persona: viva(x.persona_id) })),
    personas: S.personas.filter((p) => p.borrado)
      .map((p) => ({ ...p, cosas: vivos(S.prest).filter((x) => x.persona_id === p.id).length })),
  };
}

// ---------- rutas
async function servidor(ruta, op = {}) {
  const metodo = (op.method || "GET").toUpperCase();
  const b = op.body || {};
  const u = new URL(ruta, "http://x");
  const p = u.pathname.replace(/\/$/, "");
  const qs = Object.fromEntries(u.searchParams);
  const m = p.match(/^\/api\/(movimientos|prestamos|personas|categorias)\/(\d+)(\/restaurar)?$/);

  await fresco();

  if (metodo === "GET" && p === "/api/info") return { hoy: hoyISO(), ultimo_alquiler: ultimoAlquiler() };
  if (metodo === "GET" && p === "/api/categorias")
    return [...S.cats].sort((a, b) => a.tipo.localeCompare(b.tipo) || a.orden - b.orden || a.id - b.id);
  if (metodo === "GET" && p === "/api/movimientos") return movimientosFiltrados(qs);
  if (metodo === "GET" && p === "/api/resumen") return resumen(qs.anio || hoyISO().slice(0, 4));
  if (metodo === "GET" && p === "/api/papelera") return papelera();
  if (metodo === "GET" && p === "/api/siempre") return loDeSiempre();
  if (metodo === "GET" && p === "/api/alquiler") return { falta: alquilerQueFalta() };
  if (metodo === "POST" && p === "/api/alquiler/omitir") {
    if (!/^\d{4}-\d{2}$/.test(String(b.mes || ""))) throw new Error("Mes no válido.");
    const antes = S.ajustes.alquiler_omitido || [];
    const lista = b.deshacer ? antes.filter((x) => x !== b.mes) : [...new Set([...antes, b.mes])].slice(-24);
    await q(sb.from("ajustes").upsert({ clave: "alquiler_omitido", valor: lista }));
    S.ajustes.alquiler_omitido = lista;
    return { ok: true };
  }
  if (metodo === "GET" && p === "/api/personas") return personasConTotales();
  if (metodo === "GET" && p === "/api/prestamos")
    return vivos(S.prest).filter((x) => String(x.persona_id) === String(qs.persona_id))
      .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id));
  // El correo de siempre se guarda en la base (no en el código, que es público).
  // Si todavía no se eligió uno, se ofrece el último que se usó.
  if (metodo === "GET" && p === "/api/correo") {
    const recientes = S.ajustes.correos_recientes || [];
    return { desde: CONFIG.CORREO_REMITENTE || "el correo configurado",
             fijo: S.ajustes.correo_predeterminado || "",
             para_predeterminado: S.ajustes.correo_predeterminado || recientes[0] || "", recientes };
  }
  if (metodo === "POST" && p === "/api/correo") {
    const para = txt(b.para, 200);
    if (!EMAIL_RE.test(para)) throw new Error("El correo no parece válido. Revisá que esté bien escrito.");
    await q(sb.from("ajustes").upsert({ clave: "correo_predeterminado", valor: para }));
    S.ajustes.correo_predeterminado = para;
    return { ok: true };
  }

  if (metodo === "POST" && p === "/api/movimientos") {
    const d = datosMovimiento(b);
    await asegurarCategoria(d.tipo, d.categoria);
    const fila = conMonto(await q(sb.from("movimientos").insert(d).select().single()));
    S.movs.push(fila);
    return { id: fila.id };
  }

  if (metodo === "POST" && p === "/api/categorias") {
    if (!["gasto", "ingreso"].includes(b.tipo)) throw new Error("Tipo no válido.");
    const nombre = txt(b.nombre, 60), icono = txt(b.icono, 8) || "•";
    if (!nombre) throw new Error("Escribí el nombre de la categoría.");
    const ex = S.cats.find((c) => c.tipo === b.tipo && c.nombre.toLowerCase() === nombre.toLowerCase());
    if (ex) {
      reemplazar(S.cats, await q(sb.from("categorias").update({ oculta: false }).eq("id", ex.id).select().single()));
      return { id: ex.id };
    }
    const orden = Math.max(0, ...S.cats.filter((c) => c.tipo === b.tipo && c.orden < 1000).map((c) => c.orden)) + 1;
    const c = await q(sb.from("categorias").insert({ tipo: b.tipo, nombre, icono, orden }).select().single());
    S.cats.push(c);
    return { id: c.id };
  }

  if (metodo === "POST" && p === "/api/personas") {
    const nombre = txt(b.nombre, 60), tipo = b.tipo || "le_di";
    if (!nombre) throw new Error("Falta el nombre.");
    if (!["le_di", "me_prestaron"].includes(tipo)) throw new Error("Tipo no válido.");
    const ex = S.personas.find((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
    if (ex && !ex.borrado) throw new Error("Ese nombre ya está en la lista.");
    if (ex) {
      const suyas = S.prest.filter((x) => x.persona_id === ex.id), cosas = vivos(suyas).length;
      if (!suyas.length || b.modo === "recuperar") {
        // Al recuperar se respeta el tipo de antes: si no, "le di" pasaría a ser "me prestaron"
        const cambios = suyas.length ? { borrado: false } : { borrado: false, tipo };
        reemplazar(S.personas, await q(sb.from("personas").update(cambios).eq("id", ex.id).select().single()));
        return { id: ex.id };
      }
      if (cosas && b.modo !== "cero") return { existe: { nombre: ex.nombre, tipo: ex.tipo, cosas } };
      await liberarNombre(ex);
    }
    const fila = await q(sb.from("personas").insert({ nombre, tipo }).select().single());
    S.personas.push(fila);
    return { id: fila.id };
  }

  if (metodo === "POST" && p === "/api/prestamos") {
    if (!["di", "devolvio"].includes(b.tipo)) throw new Error("Tipo no válido.");
    if (!vivos(S.personas).some((x) => x.id === Number(b.persona_id))) throw new Error("No se encontró la persona.");
    const fila = conMonto(await q(sb.from("prestamos").insert({
      persona_id: Number(b.persona_id), tipo: b.tipo, fecha: fechaValida(b.fecha),
      monto: montoValido(b.monto), detalle: txt(b.detalle) }).select().single()));
    S.prest.push(fila);
    return { id: fila.id };
  }

  if (m) {
    const [, tabla, idTxt, restaurar] = m;
    const id = Number(idTxt);
    const cache = { movimientos: S.movs, prestamos: S.prest, personas: S.personas, categorias: S.cats }[tabla];
    const guardar = async (cambios) => {
      let fila = await q(sb.from(tabla).update(cambios).eq("id", id).select().single());
      if ("monto" in fila) fila = conMonto(fila);
      reemplazar(cache, fila);
      return { ok: true };
    };
    if (metodo === "DELETE" && tabla !== "categorias") return guardar({ borrado: true });
    if (metodo === "POST" && restaurar && tabla !== "categorias") {
      const fila = cache.find((x) => x.id === id);
      if (tabla === "movimientos" && fila) await asegurarCategoria(fila.tipo, fila.categoria);
      return guardar({ borrado: false });
    }
    if (metodo === "PUT" && tabla === "movimientos") {
      const d = datosMovimiento(b);
      await asegurarCategoria(d.tipo, d.categoria);
      return guardar(d);
    }
    if (metodo === "PUT" && tabla === "prestamos") {
      if (!["di", "devolvio"].includes(b.tipo)) throw new Error("Tipo no válido.");
      return guardar({ tipo: b.tipo, fecha: fechaValida(b.fecha), monto: montoValido(b.monto), detalle: txt(b.detalle) });
    }
    if (metodo === "PUT" && tabla === "personas") {
      const nombre = txt(b.nombre, 60);
      if (!nombre) throw new Error("Falta el nombre.");
      const otro = S.personas.find((x) => x.id !== id && x.nombre.toLowerCase() === nombre.toLowerCase());
      if (otro && !otro.borrado) throw new Error("Ya hay otro con ese nombre.");
      if (otro) await liberarNombre(otro);
      return guardar({ nombre });
    }
    if (metodo === "PUT" && tabla === "categorias") {
      const cat = S.cats.find((c) => c.id === id);
      if (!cat) throw new Error("No se encontró la categoría.");
      const cambios = {};
      if (b.nombre !== undefined) {
        const nombre = txt(b.nombre, 60);
        if (!nombre) throw new Error("Escribí el nombre de la categoría.");
        if (nombre !== cat.nombre) {
          if (S.cats.some((c) => c.id !== id && c.tipo === cat.tipo && c.nombre.toLowerCase() === nombre.toLowerCase()))
            throw new Error("Ya hay una categoría con ese nombre.");
          if (cat === categoriaAlquiler() && S.ajustes.categoria_alquiler !== cat.id) {
            await q(sb.from("ajustes").upsert({ clave: "categoria_alquiler", valor: cat.id }));
            S.ajustes.categoria_alquiler = cat.id;
          }
          await q(sb.from("movimientos").update({ categoria: nombre }).eq("tipo", cat.tipo).eq("categoria", cat.nombre));
          for (const mv of S.movs) if (mv.tipo === cat.tipo && mv.categoria === cat.nombre) mv.categoria = nombre;
          cambios.nombre = nombre;
        }
      }
      if (b.icono !== undefined) cambios.icono = txt(b.icono, 8) || "•";
      if (b.oculta !== undefined) cambios.oculta = !!b.oculta;
      if (!Object.keys(cambios).length) return { ok: true };
      return guardar(cambios);
    }
  }

  const mb = p.match(/^\/api\/categorias\/(\d+)\/borrar$/);
  if (metodo === "POST" && mb) {
    const cat = S.cats.find((c) => c.id === Number(mb[1]));
    if (!cat) throw new Error("No se encontró la categoría.");
    const deEsta = (mv) => mv.tipo === cat.tipo && mv.categoria === cat.nombre;
    if (b.modo === "mover") {
      const destino = S.cats.find((c) => c.tipo === cat.tipo && c.nombre === b.destino && c.id !== cat.id);
      if (!destino) throw new Error("Elegí a qué categoría pasar lo anotado.");
      await q(sb.from("movimientos").update({ categoria: destino.nombre }).eq("tipo", cat.tipo).eq("categoria", cat.nombre));
      for (const mv of S.movs) if (deEsta(mv)) mv.categoria = destino.nombre;
    } else if (b.modo === "todo") {
      await q(sb.from("movimientos").delete().eq("tipo", cat.tipo).eq("categoria", cat.nombre));
      S.movs = S.movs.filter((mv) => !deEsta(mv));
    } else if (vivos(S.movs).some(deEsta)) { // lo de la papelera no traba: al recuperarlo se vuelve a crear la categoría
      throw new Error("Esta categoría tiene cosas anotadas.");
    }
    await q(sb.from("categorias").delete().eq("id", cat.id));
    S.cats = S.cats.filter((c) => c.id !== cat.id);
    return { ok: true };
  }

  if (metodo === "POST" && p === "/api/enviar") return enviarPorMail(b);

  throw new Error("Acción no reconocida.");
}

// ---------- mail
const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[A-Za-z]{2,}$/;

function aBase64(blob) {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1]);
    r.onerror = mal;
    r.readAsDataURL(blob);
  });
}

async function enviarPorMail(b) {
  const para = txt(b.para, 200);
  if (!EMAIL_RE.test(para)) throw new Error("El correo no parece válido. Revisá que esté bien escrito.");
  const anio = /^\d{4}$/.test(String(b.anio || "")) ? String(b.anio) : "";
  const periodo = anio ? `año ${anio}` : "todos los años";
  const { blob, nombre } = await generarPDF(anio);
  const mensaje = txt(b.mensaje, 1000);
  const cuerpo = `Hola,\n\nTe envío el informe de cuentas de la casa de Pan de Azúcar (${periodo}).\n`
    + (mensaje ? `\n${mensaje}\n` : "") + "\nSaludos,\nHayde";
  let r;
  try {
    r = await sb.functions.invoke("enviar-informe", {
      body: { para, asunto: `Informe de cuentas Pan de Azúcar – ${periodo}`, cuerpo,
              nombre_pdf: nombre, pdf_base64: await aBase64(blob) },
    });
  } catch (e) { throw new Error("No se pudo enviar. Revisá que haya internet e intentá de nuevo."); }
  if (r.error) {
    let msg = "";
    try { msg = (await r.error.context.json()).error; } catch (e) { /* sin detalle */ }
    throw new Error(msg || "No se pudo enviar el mail. Probá de nuevo, o descargá el PDF y mandalo a mano.");
  }
  const recientes = [para, ...(S.ajustes.correos_recientes || []).filter((x) => x.toLowerCase() !== para.toLowerCase())].slice(0, 8);
  try {
    await q(sb.from("ajustes").upsert({ clave: "correos_recientes", valor: recientes }));
    S.ajustes.correos_recientes = recientes;
  } catch (e) { /* no es grave */ }
  return { ok: true, para };
}

// ---------- descargas (los enlaces /informe.pdf y /exportar.csv de la pantalla)
function bajarArchivo(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function generarCSV(anio) {
  const fmt = (n) => n.toFixed(2).replace(".", ",");
  const f = (iso) => iso.split("-").reverse().join("/");
  const c = (v) => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const filas = [["Fecha", "Tipo", "Categoría", "Detalle", "Factura", "Entró", "Salió"]];
  for (const m of movimientosFiltrados({ anio }).reverse())
    filas.push([f(m.fecha), m.tipo === "ingreso" ? "Cobro" : "Gasto", m.categoria, m.detalle, m.factura,
                m.tipo === "ingreso" ? fmt(m.monto) : "", m.tipo === "gasto" ? fmt(m.monto) : ""]);
  filas.push([], ["Préstamos"], ["Persona", "Fecha", "Movimiento", "Detalle", "Monto"]);
  const ET = { le_di: { di: "Le di", devolvio: "Me devolvió" }, me_prestaron: { di: "Me prestaron", devolvio: "Pagué" } };
  for (const p of personasConTotales())
    for (const x of vivos(S.prest).filter((x) => x.persona_id === p.id).sort((a, b) => (a.fecha > b.fecha ? 1 : -1)))
      filas.push([p.nombre, f(x.fecha), ET[p.tipo][x.tipo], x.detalle, fmt(x.monto)]);
  return new Blob(["\ufeff" + filas.map((r) => r.map(c).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
}

async function descargar(href) {
  const u = new URL(href, "http://x");
  const anio = u.searchParams.get("anio") || "";
  try {
    aviso("Preparando el archivo…");
    await fresco();
    if (u.pathname === "/informe.pdf") {
      const { blob, nombre } = await generarPDF(anio);
      bajarArchivo(blob, nombre);
    } else {
      bajarArchivo(generarCSV(anio), `contabilidad_${anio || "todo"}.csv`);
    }
    aviso("✅ Listo. Quedó en Descargas.");
  } catch (e) { aviso(e.message || "No se pudo generar el archivo."); }
}

document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href^="/informe.pdf"], a[href^="/exportar.csv"]');
  if (!a) return;
  e.preventDefault();
  descargar(a.getAttribute("href"));
});

async function compartirPDF(anio) {
  try {
    const { blob, nombre } = await generarPDF(anio || "");
    const archivo = new File([blob], nombre, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
      await navigator.share({ files: [archivo], title: nombre });
    } else {
      bajarArchivo(blob, nombre);
      aviso("Este dispositivo no permite compartir directo; el PDF quedó en Descargas.");
    }
  } catch (e) { if (e.name !== "AbortError") aviso("No se pudo compartir."); }
}

// ---------- sesión
async function haySesion() {
  const { data } = await sb.auth.getSession();
  return !!(data && data.session);
}

async function entrar(email, pin) {
  const { error } = await sb.auth.signInWithPassword({ email, password: pin });
  if (error) {
    if (/invalid|credentials/i.test(error.message)) throw new Error("El PIN no es correcto. Probá de nuevo.");
    if (/rate|too many/i.test(error.message)) throw new Error("Demasiados intentos. Esperá unos minutos.");
    throw errorLindo(error);
  }
  const { data: ok, error: e2 } = await sb.rpc("es_permitido");
  if (e2 || !ok) {
    await sb.auth.signOut();
    throw new Error("Esta cuenta no tiene permiso para ver las cuentas.");
  }
  S.t = 0;
}

async function salir() {
  await sb.auth.signOut();
  S.t = 0; S.movs = []; S.prest = []; S.personas = []; S.cats = [];
}
