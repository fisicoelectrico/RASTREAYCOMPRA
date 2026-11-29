// Edge Function "canasta"
//
// POST { accion: "buscar", consulta: "azúcar", unidad?: "kg" }   (usuario con sesión)
//   → busca en D1, Olímpica y Éxito y devuelve candidatos con precio por unidad y ruido marcado.
//     La app guarda el producto y los candidatos que el usuario acepte (tablas con RLS).
//
// POST { accion: "revisar" }   (pg_cron cada 6 h con x-cron-secret, o un usuario desde la app)
//   1. Pide el precio actual de cada candidato a su cadena y lo guarda en el historial.
//   2. Repite la búsqueda de cada producto y suma equivalentes nuevos que pasen los mismos
//      filtros (no ruido, misma unidad, tamaño dentro del rango, con stock), máximo 5 por
//      producto. Lo que el usuario descartó queda guardado con elegido = false y no vuelve.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  baseDe,
  clasificar,
  enUnidad,
  leerTamano,
  type ResultadoCanasta,
  TIENDAS_CANASTA,
  type UnidadCanasta,
} from "../_shared/canasta.ts";
import { CORS, error, json } from "../_shared/http.ts";
import type { Oferta, Revision } from "../_shared/tipos.ts";
import { crearConectorVtex } from "../_shared/vtex.ts";

/** Límite de tiempo por tienda (copia local para no arrastrar los conectores de MercadoLibre y Homecenter). */
const conTiempoLimite = <T>(p: Promise<T>, ms: number, quien: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`${quien} tardó más de ${ms / 1000} s`)), ms))]);

const UNIDADES: UnidadCanasta[] = ["kg", "L", "und", "m"];
const conectores = () => TIENDAS_CANASTA.map((t) => crearConectorVtex(t));

/** Busca en las tres cadenas a la vez; una cadena lenta o caída no frena a las demás. */
async function buscarEnCadenas(consulta: string) {
  const cs = conectores();
  const r = await Promise.allSettled(cs.map((c) => conTiempoLimite(c.buscar(consulta, "nueva"), 12_000, c.tienda)));
  const ofertas: Oferta[] = [];
  const errores: ResultadoCanasta["errores"] = [];
  r.forEach((x, i) => {
    if (x.status === "fulfilled") ofertas.push(...x.value);
    else errores.push({ tienda: cs[i].tienda, mensaje: String(x.reason?.message ?? x.reason) });
  });
  return { ofertas, errores };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return error("Usa POST", 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let cuerpo: { accion?: string; consulta?: string; unidad?: string };
  try {
    cuerpo = await req.json();
  } catch {
    return error("Cuerpo JSON inválido");
  }

  // ¿Quién llama? pg_cron (solo puede revisar) o un usuario.
  const secreto = req.headers.get("x-cron-secret");
  const { data: esCron } = secreto ? await admin.rpc("cron_secreto_valido", { secreto }) : { data: false };
  let usuario: string | null = null;
  if (esCron !== true) {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return error("Inicia sesión", 401);
    usuario = user.id;
  }

  if (cuerpo.accion === "buscar") {
    if (!usuario) return error("La búsqueda es para usuarios", 403);
    const consulta = (cuerpo.consulta ?? "").trim().replace(/\s+/g, " ");
    if (consulta.length < 2 || consulta.length > 120) return error("Escribe entre 2 y 120 caracteres");
    const unidad = UNIDADES.includes(cuerpo.unidad as UnidadCanasta) ? cuerpo.unidad as UnidadCanasta : undefined;
    const { ofertas, errores } = await buscarEnCadenas(consulta);
    const { unidad: u, candidatos } = clasificar(ofertas, consulta, { unidad });
    const resultado: ResultadoCanasta = { consulta, unidad: u, candidatos, errores };
    return json(resultado);
  }

  if (cuerpo.accion === "revisar") {
    const resumen = await revisar(admin, usuario);
    return json({ origen: usuario ? "usuario" : "pg_cron", ...resumen });
  }

  return error('accion debe ser "buscar" o "revisar"');
});

interface FilaCandidato {
  id: string;
  item_id: string;
  conector: string;
  id_externo: string;
  precio: number;
  tamano: number;
  titulo: string;
  errores_seguidos: number;
  canasta_items: { unidad: UnidadCanasta } | null;
}

/** Tamaño leído otra vez del nombre: corrige filas guardadas con una versión anterior del lector. */
function tamanoActual(f: FilaCandidato): number | null {
  const t = leerTamano(f.titulo);
  const u = f.canasta_items?.unidad;
  if (!t || !u || t.base !== baseDe(u)) return null;
  const n = enUnidad(t, u);
  return Math.abs(n - Number(f.tamano)) > 1e-9 ? n : null;
}
interface FilaItem {
  id: string;
  user_id: string;
  consulta: string;
  unidad: UnidadCanasta;
  tam_min: number | null;
  tam_max: number | null;
  canasta_candidatos: { conector: string; id_externo: string }[];
}

async function revisar(admin: SupabaseClient, usuario: string | null) {
  const resumen = { revisados: 0, cambiaron: 0, sin_respuesta: 0, descubiertos: 0, errores: [] as string[] };
  const ahora = new Date().toISOString();

  // 1. Precio actual de cada candidato (también los descartados: su historial sirve después).
  let q = admin.from("canasta_candidatos").select("id, item_id, conector, id_externo, precio, tamano, titulo, errores_seguidos, canasta_items(unidad)");
  if (usuario) q = q.eq("user_id", usuario);
  const { data: filas, error: e1 } = await q;
  if (e1) {
    resumen.errores.push(e1.message);
    return resumen;
  }

  for (const c of conectores()) {
    const suyos = (filas as unknown as FilaCandidato[]).filter((f) => f.conector === c.id);
    if (!suyos.length) continue;
    let revisiones: Revision[];
    try {
      revisiones = await conTiempoLimite(c.revisar([...new Set(suyos.map((f) => f.id_externo))]), 60_000, c.tienda);
    } catch (e) {
      resumen.errores.push(`${c.tienda}: ${(e as Error).message}`);
      continue; // se reintenta en la próxima revisión
    }
    const porId = new Map(revisiones.map((r) => [r.idExterno, r]));
    const historial = [];
    for (const f of suyos) {
      const r = porId.get(f.id_externo);
      if (!r) {
        resumen.sin_respuesta++;
        const fallos = f.errores_seguidos + 1;
        await admin.from("canasta_candidatos").update({
          errores_seguidos: fallos,
          ...(fallos >= 3 ? { disponible: false } : {}),
        }).eq("id", f.id);
        continue;
      }
      if (r.precio !== f.precio) resumen.cambiaron++;
      historial.push({ candidato_id: f.id, precio: r.precio, disponible: r.disponible, capturado_en: ahora });
      await admin.from("canasta_candidatos").update({
        precio: r.precio,
        precio_antes: r.precioAntes ?? null,
        disponible: r.disponible,
        revisado_en: ahora,
        errores_seguidos: 0,
        ...(tamanoActual(f) != null ? { tamano: tamanoActual(f) } : {}),
      }).eq("id", f.id);
      resumen.revisados++;
    }
    if (historial.length) {
      const { error: eh } = await admin.from("canasta_historial").insert(historial);
      if (eh) resumen.errores.push(`historial ${c.tienda}: ${eh.message}`);
    }
  }

  // 2. Equivalentes nuevos: una búsqueda por consulta aunque varios productos la compartan.
  let qi = admin.from("canasta_items").select("id, user_id, consulta, unidad, tam_min, tam_max, canasta_candidatos(conector, id_externo)");
  if (usuario) qi = qi.eq("user_id", usuario);
  const { data: items, error: e2 } = await qi;
  if (e2) {
    resumen.errores.push(e2.message);
    return resumen;
  }
  const busquedas = new Map<string, Promise<Oferta[]>>();
  for (const it of items as FilaItem[]) {
    const clave = it.consulta.toLowerCase();
    if (!busquedas.has(clave)) busquedas.set(clave, buscarEnCadenas(it.consulta).then((r) => r.ofertas));
    let ofertas: Oferta[];
    try {
      ofertas = await busquedas.get(clave)!;
    } catch {
      continue;
    }
    const ya = new Set(it.canasta_candidatos.map((c) => `${c.conector}:${c.id_externo}`));
    const nuevos = clasificar(ofertas, it.consulta, { unidad: it.unidad }).candidatos
      .filter((c) =>
        !c.ruido && c.disponible && c.tamano != null && !ya.has(`${c.conector}:${c.idExterno}`) &&
        (it.tam_min == null || c.tamano >= it.tam_min) && (it.tam_max == null || c.tamano <= it.tam_max)
      )
      .slice(0, 5);
    if (!nuevos.length) continue;
    const { error: e3 } = await admin.from("canasta_candidatos").insert(nuevos.map((c) => ({
      item_id: it.id,
      user_id: it.user_id,
      tienda: c.tienda,
      conector: c.conector,
      id_externo: c.idExterno,
      titulo: c.titulo,
      url: c.url,
      imagen: c.imagen,
      marca: c.marca,
      tamano: c.tamano,
      precio: c.precio,
      precio_antes: c.precioAntes,
      disponible: c.disponible,
      elegido: true,
      descubierto: true,
    })));
    if (e3) resumen.errores.push(`descubrir: ${e3.message}`);
    else resumen.descubiertos += nuevos.length;
  }
  return resumen;
}
