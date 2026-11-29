// Pruebas de la canasta familiar: lectura de tamaños, ruido y plan de compra (sin internet).
// Ejecutar:  deno test --allow-read supabase/functions/_shared
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { clasificar, D1, EXITO_CANASTA, leerTamano, OLIMPICA, rangoTamanos } from "./canasta.ts";
import { calcularPlan, type ItemParaPlan, mejoresPorTienda } from "./canasta_plan.ts";
import { productoAOfertas } from "./vtex.ts";
import type { Oferta } from "./tipos.ts";

// Respuestas reales de las tres cadenas (2026-11-29), recortadas a los campos que usamos.
const real = JSON.parse(Deno.readTextFileSync(new URL("./fixtures/vtex_canasta_real.json", import.meta.url)));
const ofertas = (consulta: string): Oferta[] =>
  [D1, OLIMPICA, EXITO_CANASTA].flatMap((t) => (real[`${t.id}:${consulta}`] ?? []).flatMap((p: unknown) => productoAOfertas(p, t)));

Deno.test("tamaño: peso, volumen, unidades y metros como los escriben las cadenas", () => {
  const casos: [string, number, string][] = [
    ["Arroz DIANA blanco vitamor (5000  gr)", 5000, "g"],
    ["Arroz Diana 5 Kg", 5000, "g"],
    ["Arroz Diana 500 G", 500, "g"],
    ["ACEITE GIRASOL LAGRIMAS DEL SOL 1500ML", 1500, "ml"],
    ["ACEITE GIRASOL PREMIER LINE 900 ML.", 900, "ml"],
    ["Leche Colanta Entera 1 Lt", 1000, "ml"],
    ["Leche Entera Supercremosa Alqueria 1.3L x 6unds", 7800, "ml"],
    ["Leche Alpina 1,1 L", 1100, "ml"],
    ["Huevo Tipo Aa 30 Und", 30, "und"],
    ["Huevo AAX30 Libres de Jaula Sol Naciente", 30, "und"],
    ["Huevo Acondesa Rojo AA X45 Unds", 45, "und"],
    ["Huevos AA NAPOLES rojo (30  und)", 30, "und"],
    ["Papel Higiénico 3 H 18 Un Rendy 33 Mts", 594, "m"],
    ["Papel Higiénico Scott Triple Hoja X12 Unds", 12, "und"],
    ["Bebida Energizante Red Bull sin Azúcar 250 Ml X4 Unds", 1000, "ml"],
    ["ATUN DICOMER LOMOS EN AGUA X 160G", 160, "g"],
    ["Atún Van Camp's 3x160g", 480, "g"],
    ["Chocolate Sol 50% Menos Azucar 280 Gr", 280, "g"],
    // Pacas: la medida ya es el total (25 bolsas de 454 g = 11,35 kg), no 25 × 11,35 kg.
    ["Arroz Mi Arroz Paca Económica 11,35 Kg x25 Unds", 11350, "g"],
    ["Arroz ROA paca (12500  gr)", 12500, "g"],
    ["Azúcar Manuelita 5 Kg X 10 Unds", 5000, "g"], // 50 kg no es creíble: era el total
    ["Arroz Diana 500 G x 25 Unds", 12500, "g"],
  ];
  for (const [t, cantidad, base] of casos) assertEquals(leerTamano(t), { cantidad, base }, t);
  assertEquals(leerTamano("Mesa Auxiliar Forma Huevo 30 Cm"), null);
  assertEquals(leerTamano("Lenteja a Granel"), null);
});

Deno.test("huevos: compara por huevo y aparta sartenes, porta huevos y huevos de chocolate", () => {
  const { unidad, candidatos } = clasificar(ofertas("huevo"), "huevo");
  assertEquals(unidad, "und");
  const buenos = candidatos.filter((c) => !c.ruido);
  const ruido = candidatos.filter((c) => c.ruido).map((c) => c.titulo);
  assert(ruido.some((t) => t.startsWith("Huevo Sorpresa")), "huevo de chocolate se vende por peso");
  assert(ruido.some((t) => t.startsWith("Porta Huevo")));
  assert(ruido.some((t) => t.startsWith("Sartén")));
  assert(ruido.some((t) => t.startsWith("Mesa Auxiliar")));
  // El más barato por huevo es el tipo B de D1; el AA de D1 sale a $532 por huevo.
  assertEquals(buenos[0].titulo, "Huevo Tipo B 30 Und");
  const aa = buenos.find((c) => c.titulo === "Huevo Tipo Aa 30 Und")!;
  assertAlmostEquals(aa.precioUnidad!, 531.67, 0.01);
  const napoles = buenos.find((c) => c.titulo.includes("NAPOLES"))!;
  assertEquals(napoles.precioAntes, 24500); // promoción visible
});

Deno.test("aceite girasol: el atún en aceite de girasol es ruido; compara por litro", () => {
  const { unidad, candidatos } = clasificar(ofertas("aceite girasol"), "aceite girasol");
  assertEquals(unidad, "L");
  const buenos = candidatos.filter((c) => !c.ruido);
  assert(buenos.every((c) => /^aceite/i.test(c.titulo)), buenos.map((c) => c.titulo).join(" | "));
  assertEquals(buenos[0].titulo, "Aceite de Girasol Don Olio 2000 Ml"); // $8.495 por litro
  assertAlmostEquals(buenos[0].precioUnidad!, 8495, 0.5);
  const atunes = candidatos.filter((c) => /at[uú]n/i.test(c.titulo));
  assert(atunes.length >= 2 && atunes.every((c) => c.ruido?.startsWith("Parece otro producto")));
});

Deno.test("azúcar: aparta Red Bull, chocolates, glucómetros de marketplace y el azúcar de palito", () => {
  const { unidad, candidatos } = clasificar(ofertas("azucar"), "azúcar");
  assertEquals(unidad, "kg");
  const buenos = candidatos.filter((c) => !c.ruido).map((c) => c.titulo);
  assertEquals(buenos.sort(), [
    "Azúcar Blanca 1000 Grs",
    "Azúcar MANUELITA morena (1000  gr)",
    "Azúcar MANUELITA morena (2000  gr)",
    "Azúcar MAYAGUEZ blanco (2500  gr)",
    "Azúcar Morena 1000 Grs",
  ]);
  const palito = candidatos.find((c) => c.titulo.includes("PALITO"))!;
  assert(palito.ruido?.includes("muy distinto"), String(palito.ruido));
  assert(candidatos.filter((c) => c.tienda === "Olímpica").every((c) => c.ruido));
});

Deno.test("unidad fija: con unidad kg, un producto por unidades queda como ruido", () => {
  const { candidatos } = clasificar(ofertas("huevo"), "huevo", { unidad: "kg" });
  const sorpresa = candidatos.find((c) => c.titulo.startsWith("Huevo Sorpresa"))!;
  assertEquals(sorpresa.ruido, null);
  assertEquals(sorpresa.tamano, 0.02);
  assert(candidatos.find((c) => c.titulo === "Huevo Tipo Aa 30 Und")!.ruido?.startsWith("Se vende por unidades"));
});

Deno.test("rango de tamaños para descubrir equivalentes nuevos", () => {
  assertEquals(rangoTamanos([1, 2.5]), { min: 0.5, max: 5 });
  assertEquals(rangoTamanos([]), null);
});

// ---------------------------------------------------------------------------
// Plan de compra
// ---------------------------------------------------------------------------
const it = (id: string, cantidad: number, precios: Record<string, number>): ItemParaPlan => ({
  id,
  nombre: id,
  cantidad,
  unidad: "kg",
  mejorPorTienda: Object.fromEntries(Object.entries(precios).map(([t, p]) => [t, { precioUnidad: p, titulo: `${id} ${t}` }])),
});
const TIENDAS = ["D1", "Olímpica", "Éxito"];

Deno.test("plan: cada cosa en su tienda más barata si cada parada ahorra más del mínimo", () => {
  const items = [
    it("arroz", 50, { D1: 3440, "Olímpica": 3757, "Éxito": 4093 }), // D1 ahorra 15.850
    it("panela", 10, { D1: 6500, "Olímpica": 5000, "Éxito": 8880 }), // Olímpica ahorra 15.000
  ];
  const p = calcularPlan(items, TIENDAS, 10_000);
  assertEquals(p.paradas.map((x) => x.tienda).sort(), ["D1", "Olímpica"]);
  assertEquals(p.total, 3440 * 50 + 5000 * 10);
  assertEquals(p.paradas.find((x) => x.tienda === "D1")!.ahorro, 15_850);
  assertEquals(p.paradas.find((x) => x.tienda === "Olímpica")!.ahorro, 15_000);
});

Deno.test("plan: junta tiendas cuando dividir ahorra menos que el mínimo", () => {
  const items = [
    it("arroz", 5, { D1: 3440, "Olímpica": 3757 }),
    it("panela", 2, { D1: 6500, "Olímpica": 5591 }),
  ];
  // Dividir ahorra $1.585 (arroz en D1) o $1.818 (panela en Olímpica): no vale el viaje.
  // Se junta donde cuesta menos juntar: el arroz pasa a Olímpica.
  const p = calcularPlan(items, TIENDAS, 10_000);
  assertEquals(p.paradas.length, 1);
  assertEquals(p.paradas[0].tienda, "Olímpica");
  assertEquals(p.total, 3757 * 5 + 5591 * 2);
  assertEquals(p.totalSinJuntar, 3440 * 5 + 5591 * 2);
  // Con mínimo 0 sí divide.
  assertEquals(calcularPlan(items, TIENDAS, 0).paradas.length, 2);
});

Deno.test("plan: una tienda que trae algo que no hay en otra no se puede juntar", () => {
  const items = [
    it("arroz", 5, { D1: 3440, "Olímpica": 3757 }),
    it("lenteja", 1, { "Olímpica": 3800 }),
  ];
  const p = calcularPlan(items, TIENDAS, 10_000);
  // Lo más barato es juntar todo en Olímpica (extra 1.585) en vez de dos paradas.
  assertEquals(p.paradas.map((x) => x.tienda), ["Olímpica"]);
  const sinArrozEnOli = calcularPlan([it("arroz", 5, { D1: 3440 }), it("lenteja", 1, { "Olímpica": 3800 })], TIENDAS, 10_000);
  assertEquals(sinArrozEnOli.paradas.length, 2);
  assert(sinArrozEnOli.paradas.every((x) => x.ahorro === null && x.soloAqui.length === 1));
});

Deno.test("plan: totales por tienda con lo que falta, y productos sin ningún precio", () => {
  const items = [it("arroz", 1, { D1: 3440 }), it("cafe", 1, {})];
  const p = calcularPlan(items, TIENDAS, 10_000);
  assertEquals(p.sinPrecio.map((x) => x.id), ["cafe"]);
  assertEquals(p.porTienda.find((x) => x.tienda === "Éxito")!.faltan, ["arroz", "cafe"]);
});

Deno.test("mejores por tienda: solo aceptados y con stock", () => {
  const r = mejoresPorTienda([
    { tienda: "D1", precioUnidad: 500, elegido: false, disponible: true, titulo: "a" },
    { tienda: "D1", precioUnidad: 600, elegido: true, disponible: false, titulo: "b" },
    { tienda: "D1", precioUnidad: 700, elegido: true, disponible: true, titulo: "c" },
  ]);
  assertEquals(r, { D1: { precioUnidad: 700, titulo: "c" } });
});
