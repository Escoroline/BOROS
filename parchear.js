// Uso: node parchear.js   (con tu index.html original en public/index.html)
const fs = require("fs");
const F = "public/index.html";
let h = fs.readFileSync(F, "utf8");
fs.writeFileSync(F + ".bak", h);

function cambiar(desc, viejo, nuevo) {
  if (typeof viejo === "string") {
    if (!h.includes(viejo)) { console.log("✗ NO ENCONTRADO: " + desc); return; }
    h = h.replace(viejo, () => nuevo);
  } else {
    if (!viejo.test(h)) { console.log("✗ NO ENCONTRADO: " + desc); return; }
    h = h.replace(viejo, () => nuevo);
  }
  console.log("✓ " + desc);
}

cambiar("escape de HTML completo",
  '.replace(/"/g, "&quot;"); }',
  '.replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\'/g, "&#39;"); }');

cambiar("cerrar sesión si el token expira",
  '  if (!r.ok) throw new Error(j.error || "Error");',
  '  if (r.status === 401 && u !== "/api/login" && SESION) { cerrarSesion(); throw new Error("Sesión expirada"); }\n  if (!r.ok) throw new Error(j.error || "Error");');

cambiar("exigir usuario Y contraseña",
  'if (!clave && !usuario) {',
  'if (!clave || !usuario) {');

cambiar("quitar el login local que saltaba la verificación del servidor",
  /  \} catch \(e\) \{\n    var usuarios = obtenerUsuarios\(\);[\s\S]*?(?=\/\* ---------- NAVEGACI)/,
  '  } catch (e) {\n    $("leLogin").textContent = (e instanceof TypeError) ? "No se pudo conectar con el servidor." : (e.message || "Usuario o contraseña incorrectos.");\n  }\n};\n\n');

cambiar("quitar usuarios y claves de ejemplo del navegador",
  /lista = \[\s*\{ id: "u-admin"[\s\S]*?\];/,
  'lista = [];');

cambiar("quitar capitales inventados",
  /(\|\||:) (3000000|2500000)/g,
  '$1 0');

cambiar("evitar error al instalar la app antes del login",
  '$("ins").style.display = "block"; });',
  'if ($("ins")) $("ins").style.display = "block"; });');

const EXTRA = `
/* ---------- PARCHE: acciones que faltaban ---------- */
document.addEventListener("click", function (e) {
  var b = e.target.closest("button"); if (!b) return;
  if (b.dataset.irV) { ir({ lotes: "pesajes" }[b.dataset.irV] || b.dataset.irV); return; }
  if (b.dataset.borrar) {
    var url = b.dataset.borrar;
    pedirConfirmacion("Confirmar", "¿Mover este registro a la papelera?", async function () {
      try { await api(url, "DELETE"); } catch (err) { alert(err.message); }
      ir(ACTUAL);
    });
    return;
  }
  if (b.dataset.r) {
    api("/api/papelera/" + encodeURIComponent(b.dataset.r) + "/restaurar", "POST")
      .then(function () { ir("papelera"); }).catch(function (err) { alert(err.message); });
    return;
  }
  if (b.dataset.e) {
    pedirConfirmacion("Eliminar definitivamente", "Esta acción no se puede deshacer.", async function () {
      try { await api("/api/papelera/" + encodeURIComponent(b.dataset.e), "DELETE"); } catch (err) { alert(err.message); }
      ir("papelera");
    });
  }
});
document.addEventListener("change", function (e) {
  var t = e.target, p = t.getAttribute("data-p"), n = t.getAttribute("data-n");
  if (p === null && n === null) return;
  var chap = p !== null ? p : n;
  api("/api/animales/" + encodeURIComponent(chap), "PUT", p !== null ? { peso: t.value } : { estado: t.value })
    .then(function () {
      var a = LA.filter(function (x) { return x.chapeta === chap; })[0];
      if (a) { if (p !== null) a.peso = t.value; else a.estado = t.value; }
      pintarA();
    }).catch(function (err) { alert(err.message); });
});

/* Personas y dueños: ahora guarda en el servidor */
VISTAS.personas = async function () {
  var usuarios = [], editId = null;
  try { usuarios = await api("/api/usuarios"); } catch (e) {}
  function vacio() { return { nombre: "", usuario: "", clave: "", rol: "Contribuyente", capitalAportado: "0", capitalDisponible: "0" }; }
  var form = vacio();
  function render() {
    var rows = usuarios.map(function (u) {
      return "<tr><td>" + esc(u.nombre) + "</td><td>" + esc(u.usuario) + "</td><td><strong>" + esc(u.rol) + "</strong></td><td>" + din(u.capitalDisponible) +
        '</td><td><button class="g" data-u-edit="' + u.id + '">Editar</button> <button class="g" data-u-del="' + u.id + '">Eliminar</button></td></tr>';
    }).join("");
    $("vista").innerHTML = "<h2>Personas y dueños — Administración de usuarios</h2>" +
      '<div class="aviso"><strong>Administrador</strong> gestiona todo BOROS. <strong>Contribuyente</strong> solo ve su cuenta y crea solicitudes.</div>' +
      '<div class="cj">' +
      '<div><label>Nombre</label><input id="puNombre" value="' + esc(form.nombre) + '"></div>' +
      '<div><label>Usuario de acceso</label><input id="puUser" value="' + esc(form.usuario) + '"></div>' +
      '<div><label>' + (editId !== null ? "Contraseña (vacía = no cambiar)" : "Contraseña") + '</label><input id="puClave" type="password" autocomplete="new-password" value="' + esc(form.clave) + '"></div>' +
      '<div><label>Rol</label><select id="puRol"><option' + (form.rol === "Administrador" ? " selected" : "") + '>Administrador</option><option' + (form.rol === "Contribuyente" ? " selected" : "") + '>Contribuyente</option></select></div>' +
      '<div><label>Capital aportado ($)</label><input id="puCapAp" inputmode="decimal" value="' + esc(form.capitalAportado) + '"></div>' +
      '<div><label>Capital disponible ($)</label><input id="puCapDisp" inputmode="decimal" value="' + esc(form.capitalDisponible) + '"></div>' +
      '<div><label>&nbsp;</label><button class="k" id="puGuardar">' + (editId !== null ? "Guardar cambios" : "Agregar usuario") + "</button></div></div>" +
      '<div class="er" id="puErr"></div>' +
      '<div class="w"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Capital disp.</th><th>Acciones</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
    [["puNombre", "nombre"], ["puUser", "usuario"], ["puClave", "clave"], ["puCapAp", "capitalAportado"], ["puCapDisp", "capitalDisponible"]].forEach(function (p) {
      $(p[0]).oninput = function () { form[p[1]] = this.value; };
    });
    $("puRol").onchange = function () { form.rol = this.value; };
    $("puGuardar").onclick = async function () {
      try {
        if (editId !== null) await api("/api/usuarios/" + editId, "PUT", form);
        else await api("/api/usuarios", "POST", form);
        VISTAS.personas();
      } catch (err) { $("puErr").textContent = err.message; }
    };
    Array.prototype.forEach.call($("vista").querySelectorAll("[data-u-edit]"), function (b) {
      b.onclick = function () {
        editId = b.getAttribute("data-u-edit");
        var u = usuarios.filter(function (x) { return String(x.id) === editId; })[0];
        form = { nombre: u.nombre, usuario: u.usuario, clave: "", rol: u.rol, capitalAportado: String(u.capitalAportado || 0), capitalDisponible: String(u.capitalDisponible || 0) };
        render();
      };
    });
    Array.prototype.forEach.call($("vista").querySelectorAll("[data-u-del]"), function (b) {
      b.onclick = function () {
        pedirConfirmacion("Eliminar usuario", "¿Seguro que quieres eliminar este usuario?", async function () {
          try { await api("/api/usuarios/" + b.getAttribute("data-u-del"), "DELETE"); VISTAS.personas(); }
          catch (err) { $("puErr").textContent = err.message; }
        });
      };
    });
  }
  render();
};

`;
const marca = "\nobtenerUsuarios();\n(function () {";
if (h.includes(marca)) { h = h.replace(marca, () => EXTRA + marca); console.log("✓ acciones faltantes + personas conectadas al servidor"); }
else console.log("✗ NO ENCONTRADO: punto de inserción del parche final");

fs.writeFileSync(F, h);
console.log("\nListo. Copia de seguridad en " + F + ".bak");
