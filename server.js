// BOROS - servidor. Se ejecuta con: node server.js
const http = require("http");
const fs = require("fs");
const path = require("path");

const RAIZ = __dirname;
const DATOS = path.join(RAIZ, "datos");
const PUB = path.join(RAIZ, "public");
fs.mkdirSync(DATOS, { recursive: true });

// Lee la clave de la API desde el archivo .env (si existe)
try {
  for (const l of fs.readFileSync(path.join(RAIZ, ".env"), "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch (e) {}

// Si ya tenías animales.json en la carpeta del proyecto, se copia a datos/ (una sola vez)
const viejo = path.join(RAIZ, "animales.json");
const nuevo = path.join(DATOS, "animales.json");
if (!fs.existsSync(nuevo) && fs.existsSync(viejo)) fs.copyFileSync(viejo, nuevo);

function leer(nombre) {
  try { return JSON.parse(fs.readFileSync(path.join(DATOS, nombre + ".json"), "utf8")); }
  catch (e) { return []; }
}
function guardar(nombre, datos) {
  fs.writeFileSync(path.join(DATOS, nombre + ".json"), JSON.stringify(datos, null, 2));
}
const COLS = ["leche", "salud", "reproduccion", "potreros", "alimentacion", "compras", "ventas", "personas", "liquidaciones"];
const animales = () => leer("animales").map((a) => ({ ...a, estado: a.estado || "Vivo" }));

function responder(res, codigo, objeto) {
  res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(objeto));
}
function cuerpo(req) {
  return new Promise((ok) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch (e) { ok({}); } });
  });
}

const SISTEMA = "Eres BOROS, el asistente de una finca ganadera en Colombia. Responde en español, claro y breve. " +
  "Usa solo los datos que te doy; si falta información, dilo. Todavía no puedes modificar datos: " +
  "si te piden un cambio, explica qué cambio harías y que lo haga el usuario desde el menú.";

async function chat(mensajes) {
  const lista = Array.isArray(mensajes)
    ? mensajes.filter((m) => m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant")).slice(-20)
    : [];
  if (!lista.length) return "No recibí ninguna pregunta.";
  const todos = animales();
  const key = process.env.ANTHROPIC_API_KEY;
  const gem = process.env.GEMINI_API_KEY;

  if (!key && !gem) {
    const q = lista[lista.length - 1].content.toLowerCase();
    const v = todos.filter((a) => a.estado === "Vivo");
    if (/cu[aá]nt/.test(q)) {
      return `Tienes ${v.length} animales vivos: ${v.filter((a) => a.proposito === "Leche").length} de leche y ${v.filter((a) => a.proposito === "Crecimiento").length} de crecimiento.`;
    }
    return "Aún no tengo conectada mi inteligencia completa. Crea el archivo .env con tu clave (GEMINI_API_KEY o ANTHROPIC_API_KEY) para que pueda analizar y responder cualquier pregunta. Por ahora solo respondo cuántos animales hay.";
  }

  if (gem) {
    // Gemini (plan gratis). No se envían los datos de "personas" (teléfonos) por privacidad.
    const modelo = process.env.GEMINI_MODELO || "gemini-3.8-flash";
    const base = process.env.GEMINI_BASE || "https://generativelanguage.googleapis.com/v1beta";
    const ctx = "ANIMALES:\n" + JSON.stringify(todos) + "\nLOTES PESADOS:\n" + JSON.stringify(leer("lotes")) +
      "\nREGISTROS POR MODULO:\n" + JSON.stringify(Object.fromEntries(COLS.filter((c) => c !== "personas").map((c) => [c, leer(c)])));
    try {
      const r = await fetch(`${base}/models/${modelo}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": gem },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SISTEMA + "\n\n" + ctx }] },
          contents: lista.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        }),
      });
      const j = await r.json();
      if (!r.ok) return "Gemini respondió con un error: " + ((j.error && j.error.message) || r.status);
      const partes = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      return partes.map((p) => p.text || "").join("\n").trim() || "Gemini no devolvió texto. Intenta de nuevo.";
    } catch (e) {
      return "No pude conectarme a internet para consultar Gemini.";
    }
  }

  const contexto = "ANIMALES:\n" + JSON.stringify(todos) + "\nPESAJES DE LOTE:\n" + JSON.stringify(leer("lotes")) +
    "\nREGISTROS POR MODULO:\n" + JSON.stringify(Object.fromEntries(COLS.map((c) => [c, leer(c)])));
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: process.env.BOROS_MODELO || "claude-sonnet-5-5",
        max_tokens: 1000,
        system: SISTEMA + "\n\n" + contexto,
        messages: lista,
      }),
    });
    const j = await r.json();
    if (!r.ok) return "El servicio de IA respondió con un error: " + ((j.error && j.error.message) || r.status);
    return j.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  } catch (e) {
    return "No pude conectarme a internet para consultar la IA.";
  }
}

async function api(req, res, url) {
  const partes = url.split("/").filter(Boolean); // ["api","animales","5"]
  const recurso = partes[1];
  const id = partes[2];

  if (recurso === "animales") {
    if (req.method === "GET") return responder(res, 200, animales());

    if (req.method === "POST") {
      const d = await cuerpo(req);
      const lista = animales();
      const numero = Number(d.numero);
      if (!Number.isInteger(numero) || numero <= 0) return responder(res, 400, { error: "El número debe ser un entero mayor que 0." });
      if (lista.some((a) => a.numero === numero)) return responder(res, 400, { error: `Ya existe un animal con el número ${numero}.` });
      const nombre = String(d.nombre || "").trim();
      const raza = String(d.raza || "").trim();
      if (!nombre) return responder(res, 400, { error: "El nombre no puede estar vacío." });
      if (!raza) return responder(res, 400, { error: "La raza no puede estar vacía." });
      if (!["Hembra", "Macho"].includes(d.sexo)) return responder(res, 400, { error: "Sexo no válido." });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.nacimiento || "")) return responder(res, 400, { error: "La fecha de nacimiento no es válida." });
      if (!["Leche", "Crecimiento"].includes(d.proposito)) return responder(res, 400, { error: "Propósito no válido." });
      const animal = { numero, nombre, raza, sexo: d.sexo, nacimiento: d.nacimiento, proposito: d.proposito, estado: "Vivo" };
      lista.push(animal);
      guardar("animales", lista);
      return responder(res, 201, animal);
    }

    if (req.method === "PUT" && id) {
      const d = await cuerpo(req);
      const lista = animales();
      const a = lista.find((x) => x.numero === Number(id));
      if (!a) return responder(res, 404, { error: "No existe ese animal." });
      if (d.estado !== undefined) {
        if (!["Vivo", "Vendido", "Muerto"].includes(d.estado)) return responder(res, 400, { error: "Estado no válido." });
        a.estado = d.estado;
      }
      guardar("animales", lista);
      return responder(res, 200, a);
    }
  }

  if (recurso === "pesajes") {
    if (req.method === "GET") return responder(res, 200, leer("pesajes"));
    if (req.method === "POST") {
      const d = await cuerpo(req);
      const filas = (Array.isArray(d.filas) ? d.filas : []).filter((f) => Number(f.p) > 0);
      if (!filas.length) return responder(res, 400, { error: "No hay pesos para guardar." });
      const lista = leer("pesajes");
      const total = filas.reduce((s, f) => s + Number(f.p), 0);
      const lote = { id: Date.now(), lote: String(d.lote || ""), chapeta: String(d.chapeta || ""), fecha: String(d.fecha || ""), filas, total };
      lista.push(lote);
      guardar("pesajes", lista);
      return responder(res, 201, lote);
    }
  }

  if (recurso === "r" && COLS.includes(partes[2])) {
    const col = partes[2];
    if (req.method === "GET") return responder(res, 200, leer(col));
    if (req.method === "POST") {
      const d = await cuerpo(req);
      const reg = { id: Date.now() };
      for (const [k, v] of Object.entries(d)) {
        if (/^[a-z]{2,20}$/.test(k) && (typeof v === "string" || typeof v === "number")) reg[k] = String(v).trim().slice(0, 500);
      }
      if (Object.values(reg).slice(1).every((v) => v === "") || Object.keys(reg).length < 2) {
        return responder(res, 400, { error: "El registro está vacío." });
      }
      if (col === "ventas" && reg.animal) {
        const an = animales();
        const a = an.find((x) => x.numero === Number(reg.animal));
        if (!a) return responder(res, 400, { error: `No existe el animal ${reg.animal}.` });
        a.estado = "Vendido";
        guardar("animales", an);
      }
      const lista = leer(col);
      lista.push(reg);
      guardar(col, lista);
      return responder(res, 201, reg);
    }
    if (req.method === "DELETE" && partes[3]) {
      guardar(col, leer(col).filter((r) => String(r.id) !== partes[3]));
      return responder(res, 200, { ok: true });
    }
  }

  if (recurso === "lotes") {
    if (req.method === "GET") return responder(res, 200, leer("lotes"));
    if (req.method === "DELETE" && id) {
      guardar("lotes", leer("lotes").filter((l) => String(l.id) !== id));
      return responder(res, 200, { ok: true });
    }
    if (req.method === "POST") {
      const d = await cuerpo(req);
      if (!["recuento", "venta", "compra", "reparto"].includes(d.tipo)) return responder(res, 400, { error: "Tipo de lote no válido." });
      const t = (v) => String(v == null ? "" : v).slice(0, 500);
      const filas = (Array.isArray(d.filas) ? d.filas : [])
        .map((f) => ({ c: t(f.c), p: t(f.p), d: t(f.d), o: t(f.o) }))
        .filter((f) => parseFloat(f.p.replace(",", ".")) > 0);
      if (!filas.length) return responder(res, 400, { error: "No hay pesos para guardar." });
      const personas = (Array.isArray(d.personas) ? d.personas : []).map((p) => ({ n: t(p.n).trim(), m: t(p.m) })).filter((p) => p.n);
      const lote = { id: Date.now(), tipo: d.tipo, lote: t(d.lote), fecha: t(d.fecha), tercero: t(d.tercero), precio: t(d.precio), tol: t(d.tol), filas, personas };
      const lista = leer("lotes");
      lista.push(lote);
      guardar("lotes", lista);
      return responder(res, 201, lote);
    }
  }

  if (recurso === "chat" && req.method === "POST") {
    const d = await cuerpo(req);
    return responder(res, 200, { texto: await chat(d.mensajes) });
  }

  responder(res, 404, { error: "No encontrado." });
}

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".webmanifest": "application/manifest+json", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
};

http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(req.url.split("?")[0]);
    if (url.startsWith("/api/")) return await api(req, res, url);
    const archivo = path.normalize(path.join(PUB, url === "/" ? "index.html" : url));
    if (!archivo.startsWith(PUB) || !fs.existsSync(archivo) || !fs.statSync(archivo).isFile()) {
      res.writeHead(404);
      return res.end("No encontrado");
    }
    res.writeHead(200, { "Content-Type": TIPOS[path.extname(archivo)] || "application/octet-stream" });
    fs.createReadStream(archivo).pipe(res);
  } catch (e) {
    responder(res, 500, { error: "Error interno." });
  }
}).listen(3000, () => console.log("BOROS listo. Abre http://localhost:3000 en tu navegador."));
