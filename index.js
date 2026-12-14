const fs = require("fs");
const path = require("path");
const readline = require("readline");

const RUTA_ANIMALES = path.join(__dirname, "datos", "animales.json");
fs.mkdirSync(path.dirname(RUTA_ANIMALES), { recursive: true });
if (!fs.existsSync(RUTA_ANIMALES)) {
  fs.writeFileSync(RUTA_ANIMALES, "[]", "utf8");
}

const animales = JSON.parse(fs.readFileSync(RUTA_ANIMALES, "utf8"));

function agregarAnimal(animal) {
  const existe = animales.some((a) => Number(a.numero) === Number(animal.numero));

  if (existe) {
    console.log(`Error: ya existe un animal con el número ${animal.numero}. No se guardó.`);
    return;
  }

  animales.push(animal);
  fs.writeFileSync(RUTA_ANIMALES, JSON.stringify(animales, null, 2));
  console.log(`Animal guardado: ${animal.nombre}`);
}

function buscarAnimal(numero) {
  const animal = animales.find((a) => Number(a.numero) === Number(numero));

  if (!animal) {
    console.log(`No existe ningún animal con el número ${numero}.`);
    return;
  }

  console.log(`Encontrado: #${animal.numero} - ${animal.nombre} (${animal.raza}, ${animal.sexo}) - ${animal.proposito} - Nació: ${animal.nacimiento}`);
}

console.log("Animales registrados en BOROS:");

for (const animal of animales) {
  console.log(`#${animal.numero} - ${animal.nombre} (${animal.raza}, ${animal.sexo}) - ${animal.proposito} - Nació: ${animal.nacimiento}`);
}

const deLeche = animales.filter((animal) => animal.proposito === "Leche");
const deCrecimiento = animales.filter((animal) => animal.proposito === "Crecimiento");

console.log("");
console.log("--- Ganado de leche ---");
for (const animal of deLeche) {
  console.log(`#${animal.numero} - ${animal.nombre}`);
}

console.log("");
console.log("--- Ganado de crecimiento ---");
for (const animal of deCrecimiento) {
  console.log(`#${animal.numero} - ${animal.nombre}`);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function preguntar(texto) {
  return new Promise((resolver) => rl.question(texto, resolver));
}

async function registrarDesdeTerminal() {
  console.log("");
  console.log("--- Registrar animal nuevo ---");

  const numero = Number(await preguntar("Número del animal: "));
  if (!Number.isInteger(numero) || numero <= 0) {
    console.log("Error: el número debe ser un entero mayor que 0. No se guardó.");
    return;
  }
  if (animales.some((a) => Number(a.numero) === numero)) {
    console.log(`Error: ya existe un animal con el número ${numero}. No se guardó.`);
    return;
  }

  const nombre = (await preguntar("Nombre: ")).trim();
  if (nombre === "") {
    console.log("Error: el nombre no puede estar vacío. No se guardó.");
    return;
  }

  const raza = (await preguntar("Raza: ")).trim();
  if (raza === "") {
    console.log("Error: la raza no puede estar vacía. No se guardó.");
    return;
  }

  const opcionSexo = (await preguntar("Sexo (1 = Hembra, 2 = Macho): ")).trim();
  if (opcionSexo !== "1" && opcionSexo !== "2") {
    console.log("Error: escribe 1 o 2 para el sexo. No se guardó.");
    return;
  }
  const sexo = opcionSexo === "1" ? "Hembra" : "Macho";

  const nacimiento = (await preguntar("Fecha de nacimiento (AAAA-MM-DD): ")).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nacimiento)) {
    console.log("Error: la fecha debe verse así: 2024-05-10. No se guardó.");
    return;
  }

  const opcionProposito = (await preguntar("Propósito (1 = Leche, 2 = Crecimiento): ")).trim();
  if (opcionProposito !== "1" && opcionProposito !== "2") {
    console.log("Error: escribe 1 o 2 para el propósito. No se guardó.");
    return;
  }
  const proposito = opcionProposito === "1" ? "Leche" : "Crecimiento";

  agregarAnimal({ numero, nombre, raza, sexo, nacimiento, proposito });
}

async function menu() {
  console.log("");
  console.log("¿Qué quieres hacer?");
  console.log("1 - Buscar un animal");
  console.log("2 - Registrar un animal nuevo");

  const opcion = (await preguntar("Escribe 1 o 2: ")).trim();

  if (opcion === "1") {
    const numero = Number(await preguntar("¿Qué número de animal quieres buscar? "));
    buscarAnimal(numero);
  } else if (opcion === "2") {
    await registrarDesdeTerminal();
  } else {
    console.log("Opción no válida.");
  }

  rl.close();
}

menu();