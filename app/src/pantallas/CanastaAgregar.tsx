// Agregar a la canasta: buscar "azúcar" en las tres cadenas, apartar el ruido (Red Bull sin azúcar,
// chocolates…) y marcar qué productos cuentan como equivalentes. Se compara por la unidad elegida.
import { useEffect, useState } from "react";
import { api, type CandidatoCanasta, type ResultadoCanasta, type UnidadCanasta } from "../api/index.ts";
import { IcAtras, IcBuscar, IcCheck, IcFoco } from "../componentes/Iconos.tsx";
import { colorTienda, fmt, fmtUnidad, POR_UNIDAD } from "../util.ts";

const UNIDADES: { id: UnidadCanasta; texto: string; paso: number; inicial: number }[] = [
  { id: "kg", texto: "Kilo", paso: 0.5, inicial: 1 },
  { id: "L", texto: "Litro", paso: 1, inicial: 2 },
  { id: "und", texto: "Unidad", paso: 6, inicial: 30 },
  { id: "m", texto: "Metro", paso: 50, inicial: 300 },
];
const clave = (c: CandidatoCanasta) => `${c.conector}:${c.idExterno}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function CanastaAgregar({ inicial, volver, alAgregar }: {
  inicial: string;
  volver: () => void;
  alAgregar: (nombre: string) => void;
}) {
  const [texto, setTexto] = useState(inicial);
  const [res, setRes] = useState<ResultadoCanasta | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [verRuido, setVerRuido] = useState(false);
  const [nombre, setNombre] = useState("");
  const [cantidad, setCantidad] = useState(1);
  const [guardando, setGuardando] = useState(false);

  const buscar = async (consulta: string, unidad?: UnidadCanasta) => {
    if (consulta.trim().length < 2) return;
    setCargando(true);
    setError(null);
    try {
      const r = await api.buscarCanasta(consulta.trim(), unidad);
      setRes(r);
      // Por defecto se aceptan todos los equivalentes que no son ruido; el usuario quita los que no.
      setMarcados(new Set(r.candidatos.filter((c) => !c.ruido).map(clave)));
      if (!unidad) setCantidad(UNIDADES.find((u) => u.id === r.unidad)!.inicial);
      setNombre((n) => n || capital(consulta.trim()));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (inicial) buscar(inicial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buenos = res?.candidatos.filter((c) => !c.ruido) ?? [];
  const ruido = res?.candidatos.filter((c) => c.ruido) ?? [];
  const unidad = res?.unidad ?? "kg";
  const u = UNIDADES.find((x) => x.id === unidad)!;
  const aceptados = buenos.filter((c) => marcados.has(clave(c)));
  const tiendasConPrecio = new Set(aceptados.map((c) => c.tienda));

  const alternar = (c: CandidatoCanasta) => {
    const k = clave(c);
    setMarcados((m) => {
      const n = new Set(m);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  };

  const guardar = async () => {
    if (!res || !aceptados.length) return;
    setGuardando(true);
    try {
      await api.agregarCanasta({
        nombre: nombre.trim() || capital(res.consulta),
        consulta: res.consulta,
        unidad,
        cantidad,
        aceptados,
        descartados: buenos.filter((c) => !marcados.has(clave(c))),
      });
      alAgregar(nombre.trim() || capital(res.consulta));
    } catch (e) {
      setError((e as Error).message);
      setGuardando(false);
    }
  };

  const fila = (c: CandidatoCanasta, esRuido: boolean) => {
    const on = !esRuido && marcados.has(clave(c));
    const promo = c.precioAntes && c.precioAntes > c.precio ? Math.round((1 - c.precio / c.precioAntes) * 100) : 0;
    return (
      <button
        key={clave(c)}
        className={`pick ${on ? "on" : ""} ${esRuido ? "ruido" : ""}`}
        onClick={() => !esRuido && alternar(c)}
        disabled={esRuido}
        aria-pressed={on}
      >
        <span className="box">{on && <IcCheck />}</span>
        <span style={{ minWidth: 0 }}>
          <b>{c.titulo}</b>
          <small>
            <span className="dot" style={{ background: colorTienda(c.tienda), display: "inline-block" }} /> {c.tienda}
            {c.precioUnidad != null && !esRuido && <> · {fmtUnidad(c.precioUnidad)} {POR_UNIDAD[unidad]}</>}
            {promo > 0 && <> · <span className="promo">−{promo} %</span></>}
            {!c.disponible && " · agotado"}
            {esRuido && <> · {c.ruido}</>}
          </small>
        </span>
        <b className="num">{fmt(c.precio)}</b>
      </button>
    );
  };

  return (
    <>
      <div className="top">
        <button className="back" onClick={volver}><IcAtras />Canasta</button>
        <h2>Agregar</h2>
        <form className="search" onSubmit={(e) => { e.preventDefault(); setNombre(""); buscar(texto); }}>
          <IcBuscar />
          <input
            id="canasta-q"
            type="search"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Ej: huevo aa, arroz, aceite girasol…"
            aria-label="Producto de la canasta"
            autoComplete="off"
          />
        </form>
      </div>
      <div className="pad">
        {error && <div className="err">{error}</div>}
        {cargando && <div className="cargando"><div className="esqueleto" /><div className="esqueleto" /></div>}
        {!res && !cargando && (
          <small style={{ color: "var(--muted)" }}>
            Escribe el producto como lo pedirías en la tienda, sin marca. Buscamos en D1, Olímpica y Éxito.
          </small>
        )}

        {res && !cargando && (
          <>
            {res.errores.length > 0 && <div className="aviso">No respondió: {res.errores.map((e) => e.tienda).join(", ")}. Puedes intentar de nuevo.</div>}

            <div className="card" style={{ display: "grid", gap: 8 }}>
              <div className="row"><b>Comparar por</b><small style={{ color: "var(--muted)" }}>detectado del tamaño</small></div>
              <div className="chips">
                {UNIDADES.map((x) => (
                  <button
                    key={x.id}
                    className={`chip ${unidad === x.id ? "on" : ""}`}
                    onClick={() => { setCantidad(x.inicial); buscar(res.consulta, x.id); }}
                  >
                    {x.texto}
                  </button>
                ))}
              </div>
            </div>

            <div className="row">
              <div className="lbl">¿Cuáles cuentan como "{res.consulta}"?</div>
              <small style={{ color: "var(--muted)" }}>{aceptados.length} de {buenos.length}</small>
            </div>
            {buenos.length === 0 && <div className="empty">Ninguna cadena tiene algo que parezca "{res.consulta}". Prueba con otro nombre.</div>}
            {buenos.map((c) => fila(c, false))}

            {ruido.length > 0 && (
              <div className="hint">
                <IcFoco />
                <span>
                  Aparté {ruido.length} resultado{ruido.length > 1 ? "s" : ""} que no parecen "{res.consulta}" o no dicen el tamaño.{" "}
                  <button className="link" onClick={() => setVerRuido(!verRuido)}>{verRuido ? "Ocultar" : "Ver por qué"}</button>
                </span>
              </div>
            )}
            {verRuido && ruido.map((c) => fila(c, true))}

            {buenos.length > 0 && (
              <div className="card" style={{ display: "grid", gap: 12 }}>
                <label className="campo">
                  <b>Nombre en tu lista</b>
                  <input id="canasta-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} />
                </label>
                <div className="row">
                  <span><b>Cuánto compras</b><small>al mes, en {u.texto.toLowerCase()}s</small></span>
                  <div className="stepper" style={{ width: 160 }}>
                    <button onClick={() => setCantidad((c) => Math.max(u.paso, +(c - u.paso).toFixed(2)))} aria-label="Menos">−</button>
                    <input
                      id="canasta-cantidad"
                      className="num"
                      inputMode="decimal"
                      value={String(cantidad).replace(".", ",")}
                      onChange={(e) => {
                        const n = Number(e.target.value.replace(",", "."));
                        if (n > 0) setCantidad(n);
                      }}
                      aria-label="Cantidad"
                      style={{ fontSize: 18 }}
                    />
                    <button onClick={() => setCantidad((c) => +(c + u.paso).toFixed(2))} aria-label="Más">+</button>
                  </div>
                </div>
                {tiendasConPrecio.size < 3 && aceptados.length > 0 && (
                  <small style={{ color: "var(--muted)" }}>
                    Sin equivalente en {["D1", "Olímpica", "Éxito"].filter((t) => !tiendasConPrecio.has(t)).join(" ni ")}. Esa cadena
                    quedará "sin precio" para este producto.
                  </small>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {res && buenos.length > 0 && (
        <div className="footer">
          <button className="cta" disabled={!aceptados.length || guardando} onClick={guardar}>
            {guardando ? "Guardando…" : aceptados.length ? `Agregar con ${aceptados.length} equivalente${aceptados.length > 1 ? "s" : ""}` : "Marca al menos un producto"}
          </button>
        </div>
      )}
    </>
  );
}
