"use strict";
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

/* Lector mínimo de .env (sin dependencias): no pisa variables ya definidas */
try {
  fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/).forEach((l) => {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l);
    if (m && !l.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  });
} catch (_) {}

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------- Base de datos en archivo JSON ---------- */
let db = { secret: "", seq: 1000, usuarios: [], solicitudes: [], animales: [], lotes: [], liquidaciones: [], leche: [], papelera: [], kv: {}, importado: false };
if (fs.existsSync(DB_FILE)) db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, "utf8")));
function guardar() {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
const nuevoId = () => ++db.seq;
db.noticias = db.noticias || []; db.actividad = db.actividad || [];
const registrar = (cat, titulo, detalle, userId) => db.actividad.push({ id: nuevoId(), cat, titulo, detalle: txt(detalle, 500), userId: userId || null, fecha: Date.now() });
const noticiaPara = (u, tipo, titulo, cuerpo) => db.noticias.push({ id: nuevoId(), paraId: u.id, para: u.nombre, tipo, titulo: txt(titulo), cuerpo: txt(cuerpo, 3000), fecha: Date.now(), leida: false, historial: [] });
function editar(item, cambios, quien) {
  const antes = Object.assign({}, item); delete antes.historial;
  (item.historial = item.historial || []).push({ fecha: Date.now(), txt: "Editado por " + quien, antes: JSON.parse(JSON.stringify(antes)) });
  Object.assign(item, cambios);
}

/* Primer arranque: importa los animales del sistema anterior (datos/animales.json) */
if (!db.importado) {
  db.importado = true;
  try {
    const viejo = path.join(__dirname, "datos", "animales.json");
    if (!db.animales.length && fs.existsSync(viejo)) {
      JSON.parse(fs.readFileSync(viejo, "utf8")).forEach((a) => db.animales.push({
        chapeta: String(a.numero), nombre: a.nombre || "", raza: a.raza || "", proposito: a.proposito || "", nacimiento: a.nacimiento || "",
        genero: a.sexo === "Macho" ? "Macho" : "Hembra", peso: "", compra: "", estado: "Vivo" }));
      console.log("Importados " + db.animales.length + " animales de datos/animales.json");
    }
  } catch (e) { console.error("No se pudo importar animales:", e.message); }
  guardar();
}

/* ---------- Contraseñas y tokens ---------- */
function hashClave(c) {
  const s = crypto.randomBytes(16).toString("hex");
  return s + ":" + crypto.scryptSync(c, s, 64).toString("hex");
}
function verClave(c, h) {
  const [s, k] = String(h).split(":");
  if (!s || !k) return false;
  const a = crypto.scryptSync(c, s, 64), b = Buffer.from(k, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
if (!db.secret) { db.secret = process.env.SECRET || crypto.randomBytes(32).toString("hex"); guardar(); }
const firma = (b) => crypto.createHmac("sha256", db.secret).update(b).digest("base64url");
function crearToken(u) {
  const b = Buffer.from(JSON.stringify({ id: u.id, exp: Date.now() + 7 * 864e5 })).toString("base64url");
  return b + "." + firma(b);
}
function leerToken(t) {
  const [b, s] = String(t).split(".");
  if (!b || !s) return null;
  const e = firma(b);
  if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return null;
  try { const p = JSON.parse(Buffer.from(b, "base64url").toString()); return p.exp > Date.now() ? p : null; } catch (_) { return null; }
}

/* ---------- Primer arranque: crea el administrador ---------- */
if (!db.usuarios.length) {
  const clave = process.env.ADMIN_PASS || "098";
  db.usuarios.push({ id: nuevoId(), nombre: "Administrador BOROS", usuario: "admin", hash: hashClave(clave), rol: "Administrador", tema: "verde", capitalAportado: 0, capitalDisponible: 0 });
  guardar();
  console.log("\n=== Usuario inicial: admin / " + clave + "  (cámbiala desde Personas y dueños) ===\n");
}

if (db.kv && db.kv.boros_notas_v3 !== undefined) { delete db.kv.boros_notas_v3; guardar(); } // se eliminaron las notas

/* ---------- App ---------- */
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => { res.set("X-Content-Type-Options", "nosniff"); next(); });
app.use(express.static(path.join(__dirname, "public")));

const intentos = new Map();
function limitarLogin(req, res, next) {
  const ip = req.ip, ahora = Date.now();
  const r = intentos.get(ip) || { n: 0, t: ahora };
  if (ahora - r.t > 15 * 60e3) { r.n = 0; r.t = ahora; }
  if (r.n >= 10) return res.status(429).json({ error: "Demasiados intentos. Espera unos minutos." });
  r.n++; intentos.set(ip, r); next();
}
function auth(req, res, next) {
  const m = /^Bearer (.+)$/.exec(req.get("Authorization") || "");
  const p = m && leerToken(m[1]);
  const u = p && db.usuarios.find((x) => x.id === p.id);
  if (!u) return res.status(401).json({ error: "Sesión no válida" });
  req.user = u; next();
}
function admin(req, res, next) {
  if (req.user.rol !== "Administrador") return res.status(403).json({ error: "Sin permiso" });
  next();
}
const publico = (u) => ({ id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, tema: u.tema, capitalAportado: u.capitalAportado, capitalDisponible: u.capitalDisponible, perfil: u.perfil || {} });
const txt = (v, n) => String(v == null ? "" : v).trim().slice(0, n || 200);
const monto = (v) => { const n = parseFloat(String(v == null ? "" : v).replace(",", ".")); return n > 0 ? n : 0; };

/* ---------- Login y perfil ---------- */
app.post("/api/login", limitarLogin, (req, res) => {
  const usuario = txt(req.body.usuario).toLowerCase(), clave = String(req.body.clave || "");
  const u = db.usuarios.find((x) => x.usuario.toLowerCase() === usuario);
  if (!u || !verClave(clave, u.hash)) return res.status(401).json({ error: "Usuario o contraseña incorrectos." });
  intentos.delete(req.ip);
  res.json(Object.assign({ token: crearToken(u), usuario_nombre: u.usuario }, publico(u)));
});
app.get("/api/perfil", auth, (req, res) => res.json(publico(req.user)));
app.put("/api/perfil", auth, (req, res) => {
  const b = req.body || {}, p = req.user.perfil = req.user.perfil || {};
  ["acento", "fondo"].forEach((k) => { if (/^#[0-9a-fA-F]{6}$/.test(b[k] || "")) p[k] = b[k]; });
  ["correo", "telefono"].forEach((k) => { if (b[k] !== undefined) p[k] = txt(b[k], 80); });
  if (b.compacto !== undefined) p.compacto = !!b.compacto;
  if (txt(b.nombre, 80)) req.user.nombre = txt(b.nombre, 80);
  guardar(); res.json(publico(req.user));
});
app.put("/api/perfil/tema", auth, (req, res) => {
  if (!["verde", "morado"].includes(req.body.tema)) return res.status(400).json({ error: "Tema no válido" });
  req.user.tema = req.body.tema; guardar(); res.json({ ok: true });
});

/* ---------- Usuarios (solo admin) ---------- */
app.get("/api/usuarios", auth, admin, (req, res) => res.json(db.usuarios.map(publico)));
function datosUsuario(b, parcial) {
  const d = { nombre: txt(b.nombre), usuario: txt(b.usuario, 40), rol: b.rol === "Administrador" ? "Administrador" : "Contribuyente",
    capitalAportado: Math.round(monto(b.capitalAportado)), capitalDisponible: Math.round(monto(b.capitalDisponible)) };
  if (!d.usuario) throw new Error("Falta el usuario");
  if (!d.nombre) d.nombre = d.usuario;
  if (!parcial && String(b.clave || "").length < 4) throw new Error("La contraseña debe tener al menos 4 caracteres");
  return d;
}
app.post("/api/usuarios", auth, admin, (req, res) => {
  try {
    const d = datosUsuario(req.body, false);
    if (db.usuarios.some((x) => x.usuario.toLowerCase() === d.usuario.toLowerCase())) throw new Error("Ese usuario ya existe");
    const u = Object.assign({ id: nuevoId(), hash: hashClave(String(req.body.clave)), tema: "verde" }, d);
    db.usuarios.push(u); guardar(); res.json(publico(u));
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.put("/api/usuarios/:id", auth, admin, (req, res) => {
  const u = db.usuarios.find((x) => String(x.id) === req.params.id);
  if (!u) return res.status(404).json({ error: "No existe" });
  try {
    const d = datosUsuario(req.body, true);
    if (db.usuarios.some((x) => x !== u && x.usuario.toLowerCase() === d.usuario.toLowerCase())) throw new Error("Ese usuario ya existe");
    if (u.rol === "Administrador" && d.rol !== "Administrador" && db.usuarios.filter((x) => x.rol === "Administrador").length < 2) throw new Error("Debe quedar un administrador");
    Object.assign(u, d);
    if (req.body.clave) { if (String(req.body.clave).length < 4) throw new Error("Contraseña muy corta"); u.hash = hashClave(String(req.body.clave)); }
    guardar(); res.json(publico(u));
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.delete("/api/usuarios/:id", auth, admin, (req, res) => {
  const u = db.usuarios.find((x) => String(x.id) === req.params.id);
  if (!u) return res.status(404).json({ error: "No existe" });
  if (u.id === req.user.id) return res.status(400).json({ error: "No puedes eliminar tu propio usuario" });
  db.usuarios = db.usuarios.filter((x) => x !== u); guardar(); res.json({ ok: true });
});

/* ---------- Solicitudes ---------- */
app.get("/api/solicitudes", auth, (req, res) => {
  const l = req.user.rol === "Administrador" ? db.solicitudes : db.solicitudes.filter((s) => s.userId === req.user.id);
  res.json(l.slice().reverse());
});
app.post("/api/solicitudes", auth, (req, res) => {
  const b = req.body, m = Math.round(monto(b.monto));
  if (!["Retirar", "Abonar"].includes(b.tipo)) return res.status(400).json({ error: "Tipo no válido" });
  if (!m) return res.status(400).json({ error: "Monto no válido" });
  const s = { id: nuevoId(), userId: req.user.id, usuario: req.user.usuario, nombre: req.user.nombre, tipo: b.tipo, monto: m,
    fecha: txt(b.fecha, 10) || new Date().toISOString().slice(0, 10), motivo: txt(b.motivo), finalidad: txt(b.finalidad), notas: txt(b.notas, 1000) || "—", estado: "pendiente", aviso: "", respuesta: "", historial: [{ fecha: Date.now(), txt: "Solicitud creada" }] };
  db.solicitudes.push(s); registrar("Solicitudes", "Nueva solicitud de " + s.nombre, s.tipo + " por $" + s.monto, req.user.id); guardar(); res.json(s);
});
app.put("/api/solicitudes/:id", auth, admin, (req, res) => {
  const s = db.solicitudes.find((x) => String(x.id) === req.params.id);
  if (!s) return res.status(404).json({ error: "No existe" });
  const b = req.body || {}, h = s.historial = s.historial || [];
  let cambio = false;
  if (b.estado !== undefined) {
    if (!["aprobada", "rechazada", "pendiente"].includes(b.estado)) return res.status(400).json({ error: "Estado no válido" });
    if (b.estado !== s.estado) { h.push({ fecha: Date.now(), txt: "Estado: " + s.estado + " → " + b.estado }); cambio = true; }
    s.estado = b.estado;
  }
  if (b.aviso !== undefined) s.aviso = txt(b.aviso, 300);
  const r = txt(b.respuesta, 600);
  if (r) { s.respuesta = r; h.push({ fecha: Date.now(), txt: "Respuesta del administrador: " + r }); cambio = true; }
  const u = db.usuarios.find((x) => x.id === s.userId);
  if (cambio && u) {
    noticiaPara(u, s.tipo === "Retirar" ? "Solicitud de retiro" : "Confirmación de abono", "Tu solicitud de " + s.tipo.toLowerCase() + " está " + s.estado,
      "Monto: $" + s.monto + "\nFecha: " + s.fecha + "\nEstado: " + s.estado + (s.aviso ? "\n" + s.aviso : "") + (r ? "\nRespuesta: " + r : ""));
    registrar("Movimientos", s.tipo + " " + s.estado + " · " + s.nombre, "$" + s.monto + " · " + s.fecha, s.userId);
  }
  guardar(); res.json(s);
});

/* ---------- Papelera ---------- */
function aPapelera(col, item, titulo, tipo) {
  db[col] = db[col].filter((x) => x !== item);
  db.papelera.push({ id: nuevoId(), col, tipo, titulo, borrado: Date.now(), data: item });
}
app.get("/api/papelera", auth, admin, (req, res) => res.json(db.papelera.map(({ data, ...p }) => p)));
app.post("/api/papelera/:id/restaurar", auth, admin, (req, res) => {
  const p = db.papelera.find((x) => String(x.id) === req.params.id);
  if (!p) return res.status(404).json({ error: "No existe" });
  db[p.col].push(p.data); db.papelera = db.papelera.filter((x) => x !== p); guardar(); res.json({ ok: true });
});
app.delete("/api/papelera/:id", auth, admin, (req, res) => {
  db.papelera = db.papelera.filter((x) => String(x.id) !== req.params.id); guardar(); res.json({ ok: true });
});

/* ---------- Animales ---------- */
app.get("/api/animales", auth, admin, (req, res) => res.json(db.animales));
app.post("/api/animales", auth, admin, (req, res) => {
  const chapeta = txt(req.body.chapeta, 30);
  if (!chapeta) return res.status(400).json({ error: "Falta la chapeta" });
  if (db.animales.some((a) => a.chapeta.toLowerCase() === chapeta.toLowerCase())) return res.status(400).json({ error: "Esa chapeta ya existe" });
  const a = { chapeta, genero: req.body.genero === "Macho" ? "Macho" : "Hembra", peso: txt(req.body.peso, 12), compra: txt(req.body.compra, 10), estado: "Vivo" };
  ["nombre", "raza", "proposito", "nacimiento"].forEach((k) => { if (req.body[k]) a[k] = txt(req.body[k], 60); });
  db.animales.push(a); guardar(); res.json(a);
});
app.put("/api/animales/:chapeta", auth, admin, (req, res) => {
  const a = db.animales.find((x) => x.chapeta === req.params.chapeta);
  if (!a) return res.status(404).json({ error: "No existe" });
  if (req.body.peso !== undefined) a.peso = txt(req.body.peso, 12);
  if (["Vivo", "Vendido", "Muerto"].includes(req.body.estado)) a.estado = req.body.estado;
  guardar(); res.json(a);
});
app.delete("/api/animales/:chapeta", auth, admin, (req, res) => {
  const a = db.animales.find((x) => x.chapeta === req.params.chapeta);
  if (!a) return res.status(404).json({ error: "No existe" });
  aPapelera("animales", a, "Animal " + a.chapeta, "Animales"); guardar(); res.json({ ok: true });
});

/* ---------- Lotes ---------- */
app.get("/api/lotes", auth, admin, (req, res) => res.json(db.lotes));
app.post("/api/lotes", auth, admin, (req, res) => {
  const b = req.body;
  if (!["recuento", "venta", "compra", "reparto"].includes(b.tipo)) return res.status(400).json({ error: "Tipo de lote no válido" });
  const l = { id: nuevoId(), tipo: b.tipo, lote: txt(b.lote), fecha: txt(b.fecha, 10), tercero: txt(b.tercero), precio: txt(b.precio, 15), tol: txt(b.tol, 8),
    filas: (Array.isArray(b.filas) ? b.filas : []).slice(0, 2000).map((f) => ({ c: txt(f.c, 30), p: txt(f.p, 12), d: txt(f.d, 60), o: txt(f.o, 200) })),
    personas: (Array.isArray(b.personas) ? b.personas : []).slice(0, 200).map((p) => ({ n: txt(p.n, 60), m: txt(p.m, 12) })) };
  db.lotes.push(l); guardar(); res.json(l);
});
app.delete("/api/lotes/:id", auth, admin, (req, res) => {
  const l = db.lotes.find((x) => String(x.id) === req.params.id);
  if (!l) return res.status(404).json({ error: "No existe" });
  if (req.query.definitivo) db.lotes = db.lotes.filter((x) => x !== l);
  else aPapelera("lotes", l, l.lote || "Lote sin nombre", "Pesajes");
  guardar(); res.json({ ok: true });
});

/* ---------- Liquidaciones y leche ---------- */
const CAMPOS = {
  liquidaciones: ["venta", "compra", "bruta", "gastos", "retencion", "administracion", "ganancia", "gastos_externos", "invertir"],
  leche: ["litros", "dinero"]
};
Object.keys(CAMPOS).forEach((col) => {
  app.get("/api/r/" + col, auth, admin, (req, res) => res.json(db[col]));
  app.post("/api/r/" + col, auth, admin, (req, res) => {
    const r = { id: nuevoId(), fecha: txt(req.body.fecha, 10) };
    if (col === "liquidaciones") r.titulo = txt(req.body.titulo) || "Liquidación";
    CAMPOS[col].forEach((k) => { r[k] = Number(req.body[k]) || 0; });
    db[col].push(r); guardar(); res.json(r);
  });
  app.delete("/api/r/" + col + "/:id", auth, admin, (req, res) => {
    const r = db[col].find((x) => String(x.id) === req.params.id);
    if (!r) return res.status(404).json({ error: "No existe" });
    aPapelera(col, r, r.titulo || "Registro de " + col, col === "leche" ? "Leche" : "Liquidaciones");
    guardar(); res.json({ ok: true });
  });
});

/* ---------- Datos sincronizados (notas, alimentación, compras, ventas) ---------- */
const KV_OK = ["boros_reportes_v3", "boros_alimentacion_v3", "boros_compras_v3", "boros_ventas_v3"];
app.get("/api/kv/:k", auth, admin, (req, res) => {
  if (!KV_OK.includes(req.params.k)) return res.status(404).json({ error: "Clave no válida" });
  res.json({ valor: db.kv[req.params.k] === undefined ? null : db.kv[req.params.k] });
});
app.put("/api/kv/:k", auth, admin, (req, res) => {
  if (!KV_OK.includes(req.params.k)) return res.status(404).json({ error: "Clave no válida" });
  db.kv[req.params.k] = req.body.valor; guardar(); res.json({ ok: true });
});

/* ---------- Edición con historial (lotes, liquidaciones, leche) ---------- */
app.put("/api/lotes/:id", auth, admin, (req, res) => {
  const l = db.lotes.find((x) => String(x.id) === req.params.id), b = req.body || {};
  if (!l) return res.status(404).json({ error: "No existe" });
  editar(l, { lote: txt(b.lote), fecha: txt(b.fecha, 10), tercero: txt(b.tercero), precio: txt(b.precio, 15), tol: txt(b.tol, 8),
    filas: (Array.isArray(b.filas) ? b.filas : l.filas).slice(0, 2000).map((f) => ({ c: txt(f.c, 30), p: txt(f.p, 12), d: txt(f.d, 60), o: txt(f.o, 200) })),
    personas: (Array.isArray(b.personas) ? b.personas : l.personas).slice(0, 200).map((p) => ({ n: txt(p.n, 60), m: txt(p.m, 12) })) }, req.user.nombre);
  registrar("Lotes", "Lote editado: " + (l.lote || l.id), "Edición por " + req.user.nombre, req.user.id);
  guardar(); res.json(l);
});
Object.keys(CAMPOS).forEach((col) => app.put("/api/r/" + col + "/:id", auth, admin, (req, res) => {
  const r = db[col].find((x) => String(x.id) === req.params.id), b = req.body || {};
  if (!r) return res.status(404).json({ error: "No existe" });
  const c = { fecha: txt(b.fecha, 10) || r.fecha }; if (col === "liquidaciones") c.titulo = txt(b.titulo) || r.titulo;
  CAMPOS[col].forEach((k) => { if (b[k] !== undefined) c[k] = Number(b[k]) || 0; });
  editar(r, c, req.user.nombre); registrar(col === "leche" ? "Leche" : "Ganancias", "Registro editado: " + (r.titulo || col), "Edición por " + req.user.nombre, req.user.id);
  guardar(); res.json(r);
}));

/* ---------- Noticias (privadas por destinatario) ---------- */
app.get("/api/noticias", auth, (req, res) => {
  const adm = req.user.rol === "Administrador";
  res.json(db.noticias.filter((n) => adm || n.paraId === req.user.id).slice().reverse());
});
app.post("/api/noticias", auth, admin, (req, res) => {
  const b = req.body || {}, titulo = txt(b.titulo), cuerpo = txt(b.cuerpo, 3000);
  if (!titulo || !cuerpo) return res.status(400).json({ error: "Escribe título y mensaje" });
  const dest = b.paraId === "todos" ? db.usuarios.filter((u) => u.rol !== "Administrador") : db.usuarios.filter((u) => String(u.id) === String(b.paraId));
  if (!dest.length) return res.status(400).json({ error: "Elige un destinatario" });
  dest.forEach((u) => noticiaPara(u, txt(b.tipo, 60) || "Nota informativa", titulo, cuerpo));
  registrar("Reportes", "Noticia enviada: " + titulo, "Para " + dest.map((u) => u.nombre).join(", "), req.user.id);
  guardar(); res.json({ ok: true, enviadas: dest.length });
});
app.put("/api/noticias/:id", auth, (req, res) => {
  const n = db.noticias.find((x) => String(x.id) === req.params.id);
  if (!n) return res.status(404).json({ error: "No existe" });
  if (req.user.rol === "Administrador") {
    const b = req.body || {};
    if (txt(b.titulo) && txt(b.cuerpo, 3000)) { editar(n, { titulo: txt(b.titulo), cuerpo: txt(b.cuerpo, 3000), leida: false }, req.user.nombre); registrar("Reportes", "Noticia editada: " + n.titulo, "Para " + n.para, req.user.id); }
  } else if (n.paraId === req.user.id) n.leida = true;
  else return res.status(403).json({ error: "Sin permiso" });
  guardar(); res.json(n);
});

/* ---------- Biblioteca (archivo histórico) ---------- */
app.get("/api/biblioteca", auth, admin, (req, res) => {
  const it = [], add = (cat, titulo, detalle, fecha, ref) => it.push({ cat, titulo: String(titulo || "Sin título"), detalle: String(detalle || ""), fecha: fecha || "", ref });
  db.lotes.forEach((l) => add("Lotes", l.lote || "Lote sin nombre", l.tipo + " · " + l.fecha, l.fecha, l));
  db.liquidaciones.forEach((x) => add("Ganancias", x.titulo, "Ganancia $" + x.ganancia, x.fecha, x));
  db.leche.forEach((x) => add("Leche", "Leche " + x.fecha, x.litros + " L · $" + x.dinero, x.fecha, x));
  db.solicitudes.forEach((x) => add("Solicitudes", x.nombre + " · " + x.tipo + " $" + x.monto, x.estado, x.fecha, x));
  db.animales.forEach((a) => add("Animales", "Chapeta " + a.chapeta + (a.nombre ? " · " + a.nombre : ""), a.estado, a.nacimiento, a));
  db.usuarios.forEach((u) => add(u.rol === "Administrador" ? "Administración" : "Contribuyentes", u.nombre, u.usuario + " · " + u.rol, "", publico(u)));
  db.noticias.forEach((n) => add("Reportes", n.titulo + " → " + n.para, n.tipo, new Date(n.fecha).toISOString().slice(0, 10), n));
  db.actividad.forEach((a) => add(a.cat, a.titulo, a.detalle, new Date(a.fecha).toISOString().slice(0, 10), a));
  const kv = (k, cat, f) => (Array.isArray(db.kv[k]) ? db.kv[k] : []).forEach((x) => { const r = f(x); add(cat, r[0], r[1], r[2], x); });
  kv("boros_alimentacion_v3", "Gastos", (x) => ["Alimentación " + x.desde + " a " + x.hasta, "Total $" + x.total, x.desde]);
  kv("boros_compras_v3", "Gastos", (x) => ["Compras semana " + x.semana, x.notas, x.semana]);
  kv("boros_ventas_v3", "Ganancias", (x) => [(x.modalidad || "Venta") + ": " + x.resumen, "$" + x.total, x.fecha]);
  kv("boros_reportes_v3", "Reportes", (x) => [x.persona + " — " + x.cantidad, "", x.fecha]);
  res.json(it);
});

/* ---------- Chat con BOROS (usa la API de Anthropic) ---------- */
app.post("/api/chat", auth, admin, async (req, res) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.json({ texto: "El chat aún no está configurado: falta ANTHROPIC_API_KEY en el servidor." });
  const mensajes = (Array.isArray(req.body.mensajes) ? req.body.mensajes : []).slice(-20)
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!mensajes.length || mensajes[mensajes.length - 1].role !== "user") return res.status(400).json({ error: "Mensaje vacío" });
  const vivos = db.animales.filter((a) => a.estado === "Vivo");
  const system = "Eres BOROS, el asistente de una finca ganadera en Colombia. Responde en español, breve y claro. " +
    "Datos actuales: " + vivos.length + " animales vivos (" + vivos.filter((a) => a.genero === "Hembra").length + " hembras, " +
    vivos.filter((a) => a.genero === "Macho").length + " machos), " + db.lotes.length + " lotes, " + db.solicitudes.filter((s) => s.estado === "pendiente").length + " solicitudes pendientes.";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.CHAT_MODEL || "claude-sonnet-5-5", max_tokens: 800, system, messages: mensajes })
    });
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || "Error del modelo");
    res.json({ texto: (j.content || []).map((c) => c.text || "").join("") || "..." });
  } catch (e) { console.error("chat:", e.message); res.status(502).json({ error: "No pude consultar al modelo" }); }
});

app.use((err, req, res, next) => { console.error(err.message); res.status(400).json({ error: "Solicitud no válida" }); });
app.use("/api", (req, res) => res.status(404).json({ error: "Ruta no encontrada" }));
app.listen(PORT, () => console.log("BOROS escuchando en http://localhost:" + PORT));