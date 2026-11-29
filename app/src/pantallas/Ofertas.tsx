// Pestaña "Ofertas": el censo diario por áreas. El usuario elige tiendas y áreas, cuánto debe
// haber bajado el precio y contra qué se compara (ver _shared/censo.ts).
import { useEffect, useMemo, useState } from "react";
import type { AreaCenso, BaseCenso, ModoCenso, OfertaCenso, SeguimientoCenso } from "../api/index.ts";
import { api } from "../api/index.ts";
import { Spark } from "../componentes/Grafico.tsx";
import { IcBuscar } from "../componentes/Iconos.tsx";
import { colorTienda, fmt, haceCuanto } from "../util.ts";

const UMBRALES = [0.1, 0.2, 0.3];
const BASES: { id: ModoCenso; texto: string; explica: string }[] = [
  {
    id: "real",
    texto: "Descuento real",
    explica: "Contra el precio usual que hemos registrado nosotros (mediana de hasta 30 días, sin contar hoy). " +
      "Solo productos con 7 días o más de historia: es el descuento que de verdad notamos.",
  },
  {
    id: "anterior",
    texto: "Último cambio",
    explica: "Contra el precio que tenía antes de su último cambio. Sirve para ver lo que acaba de bajar, aunque el producto lleve pocos días.",
  },
  {
    id: "normal",
    texto: "Según la tienda",
    explica: "Contra el precio tachado que declara la tienda. Ojo: a veces lo inflan para que el descuento parezca mayor.",
  },
];
const ETIQUETA_BASE: Record<BaseCenso, string> = { mediana: "usual", anterior: "antes", normal: "tachado" };
const DIAS_PARA_MEDIANA = 7; // igual que DIAS_MINIMOS_MEDIANA en _shared/censo.ts

export function Ofertas({ avisar }: { avisar: (t: string) => void }) {
  const [areas, setAreas] = useState<AreaCenso[] | null>(null);
  const [tienda, setTienda] = useState<string>("Todas");
  const [umbral, setUmbral] = useState(0.1);
  const [base, setBase] = useState<ModoCenso>("real");
  const [ofertas, setOfertas] = useState<OfertaCenso[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [abierta, setAbierta] = useState<number | null>(null); // tarjeta con el seguimiento desplegado
  const [busqueda, setBusqueda] = useState(""); // texto ya "asentado" (300 ms sin teclear)

  useEffect(() => {
    const t = setTimeout(() => setBusqueda(texto.trim()), 300);
    return () => clearTimeout(t);
  }, [texto]);

  useEffect(() => {
    api.areasCenso().then(setAreas).catch((e) => setError((e as Error).message));
  }, []);

  const tiendas = useMemo(() => ["Todas", ...new Set((areas ?? []).map((a) => a.tienda))], [areas]);
  const visibles = (areas ?? []).filter((a) => tienda === "Todas" || a.tienda === tienda);
  const elegidas = visibles.filter((a) => a.interesa).map((a) => a.id);
  const claveElegidas = elegidas.join(",");

  useEffect(() => {
    if (!areas) return;
    let vigente = true;
    setOfertas(null);
    api.ofertasCenso({ areas: elegidas, umbral, base, texto: busqueda })
      .then((xs) => vigente && setOfertas(xs))
      .catch((e) => vigente && setError((e as Error).message));
    return () => {
      vigente = false; // si cambió el filtro mientras cargaba, ignorar la respuesta vieja
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveElegidas, umbral, base, busqueda, areas === null]);

  const alternar = async (a: AreaCenso) => {
    const nuevo = !a.interesa;
    setAreas((xs) => xs?.map((x) => (x.id === a.id ? { ...x, interesa: nuevo } : x)) ?? null);
    try {
      await api.cambiarInteres(a.id, nuevo);
      if (nuevo && !a.ultimaPasada) avisar(`${a.nombre}: la primera pasada empieza en los próximos minutos`);
    } catch (e) {
      setError((e as Error).message);
      setAreas((xs) => xs?.map((x) => (x.id === a.id ? { ...x, interesa: !nuevo } : x)) ?? null);
    }
  };

  const nombreArea = (id: string) => areas?.find((a) => a.id === id)?.nombre ?? id;
  const pendientes = visibles.filter((a) => a.interesa && !a.ultimaPasada);

  return (
    <>
      <div className="top">
        <h2>Ofertas</h2>
        <div className="sub">Precios que bajaron de verdad · censo diario de las áreas que elijas</div>
      </div>
      <div className="pad">
        {error && <div className="err">{error}</div>}

        <div className="chips" role="group" aria-label="Tienda">
          {tiendas.map((t) => (
            <button key={t} className={`chip ${tienda === t ? "on" : ""}`} onClick={() => setTienda(t)}>{t}</button>
          ))}
        </div>

        <div className="card" style={{ display: "grid", gap: 10 }}>
          <b>Tus áreas</b>
          {!areas && <div className="esqueleto" style={{ height: 40 }} />}
          {[...new Set(visibles.map((a) => a.tienda))].map((t) => (
            <div key={t} style={{ display: "grid", gap: 6 }}>
              {tienda === "Todas" && <small style={{ color: "var(--muted)", fontWeight: 600 }}>{t}</small>}
              <div className="chips">
                {visibles.filter((a) => a.tienda === t).map((a) => (
                  <button
                    key={a.id}
                    className={`chip ${a.interesa ? "on" : ""}`}
                    aria-pressed={a.interesa}
                    title={a.ultimaPasada ? `${a.nProductos.toLocaleString("es-CO")} productos · ${haceCuanto(a.ultimaPasada)}` : "Aún sin recorrer"}
                    onClick={() => alternar(a)}
                  >
                    {a.interesa ? "✓ " : ""}{a.nombre}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <small style={{ color: "var(--muted)" }}>
            Cada área elegida se recorre completa una vez al día. Un área nueva entra en "Descuento real" cuando
            sus productos completan 7 días de precios; mientras tanto, usa "Último cambio" o "Según la tienda".
          </small>
          {pendientes.length > 0 && (
            <div className="aviso">Recorriendo por primera vez: {pendientes.map((a) => a.nombre).join(", ")}. Se hace en tandas cada 5 minutos.</div>
          )}
        </div>

        <div className="card" style={{ display: "grid", gap: 10 }}>
          <div className="row" style={{ alignItems: "center" }}>
            <b>Bajó al menos</b>
            <div className="chips">
              {UMBRALES.map((u) => (
                <button key={u} className={`chip ${umbral === u ? "on" : ""}`} onClick={() => setUmbral(u)}>{Math.round(u * 100)} %</button>
              ))}
            </div>
          </div>
          <div className="chips" role="group" aria-label="Comparar con">
            {BASES.map((b) => (
              <button key={b.id} className={`chip ${base === b.id ? "on" : ""}`} onClick={() => setBase(b.id)}>{b.texto}</button>
            ))}
          </div>
          <small style={{ color: "var(--muted)" }}>{BASES.find((b) => b.id === base)!.explica}</small>
        </div>

        {elegidas.length > 0 && (
          <form className="search" onSubmit={(e) => { e.preventDefault(); setBusqueda(texto.trim()); }}>
            <IcBuscar />
            <input
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              placeholder="Buscar en las ofertas: nevera, taladro, Samsung…"
              aria-label="Buscar en las ofertas"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
            />
            {texto && <button type="button" className="clear" aria-label="Borrar" onClick={() => setTexto("")}>×</button>}
          </form>
        )}

        {elegidas.length === 0 && areas && <div className="empty">Elige al menos un área para ver sus ofertas.</div>}
        {elegidas.length > 0 && !ofertas && <div className="cargando"><div className="esqueleto" /><div className="esqueleto" /></div>}
        {ofertas && elegidas.length > 0 && ofertas.length === 0 && (
          <div className="empty">
            {busqueda
              ? `Ningún producto con "${busqueda}" bajó ${Math.round(umbral * 100)} % o más en estas áreas. Prueba con otra palabra o un umbral menor.`
              : `Hoy no hay productos que hayan bajado ${Math.round(umbral * 100)} % o más en estas áreas.`}
            {base === "real" && " Descuento real solo cuenta productos con 7 días o más de historia."}
          </div>
        )}

        {ofertas?.map((o) => (
          <TarjetaOferta
            key={o.id}
            o={o}
            base={base}
            abierta={abierta === o.id}
            alternar={() => setAbierta((x) => (x === o.id ? null : o.id))}
            areasTexto={o.areas.map(nombreArea).join(", ")}
          />
        ))}
      </div>
    </>
  );
}

const fecha = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("es-CO", { day: "numeric", month: "short" });
const diasDesde = (iso: string) => Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 86_400_000) + 1);

/** Tarjeta de una oferta. Al tocarla se despliega desde cuándo se sigue y sus cambios de precio;
 *  el enlace a la tienda queda como botón aparte (antes la tarjeta entera abría la tienda). */
function TarjetaOferta({ o, base, abierta, alternar, areasTexto }: {
  o: OfertaCenso;
  base: ModoCenso;
  abierta: boolean;
  alternar: () => void;
  areasTexto: string;
}) {
  const [seg, setSeg] = useState<SeguimientoCenso | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (abierta && !seg) api.seguimientoCenso(o.id).then(setSeg).catch((e) => setError((e as Error).message));
  }, [abierta, seg, o.id]);

  const min30 = Math.min(...o.precios30d), max30 = Math.max(...o.precios30d);
  return (
    <div className="card" style={{ display: "grid", gap: 10, padding: 0 }}>
      <button
        className="watch"
        aria-expanded={abierta}
        onClick={alternar}
        style={{ color: "inherit", textAlign: "left", font: "inherit", background: "none", border: 0, width: "100%", cursor: "pointer" }}
      >
        <span className="name">{o.titulo}</span>
        <span>
          <span className="big num">{fmt(o.precio)}</span>
          <span className="meta">
            <span className="delta down">↓ {Math.round(o.bajada * 100)} %</span>
            <span>{ETIQUETA_BASE[o.base]} {fmt(o.referencia)}</span>
            {base !== "real" && o.precios30d.length <= DIAS_PARA_MEDIANA && (
              <span className="pill" title="Días con precio registrado. Desde el 8.º entra en Descuento real.">
                día {o.precios30d.length} de historia
              </span>
            )}
          </span>
          <span className="meta" style={{ marginTop: 2 }}>
            <span className="dot" style={{ background: colorTienda(o.tienda) }} />
            <span style={{ flex: 1, minWidth: 0 }}>{o.tienda} · {areasTexto}{o.marca ? ` · ${o.marca}` : ""}</span>
          </span>
        </span>
        {o.precios30d.length > 1
          ? <Spark valores={o.precios30d} color="var(--down)" />
          : o.imagen ? <img src={o.imagen} alt="" loading="lazy" style={{ width: 72, height: 72, objectFit: "contain", justifySelf: "end", background: "#fff", borderRadius: 10 }} /> : <span />}
      </button>

      {abierta && (
        <div style={{ display: "grid", gap: 8, padding: "0 16px 16px" }}>
          {error && <div className="err">{error}</div>}
          {!seg && !error && <div className="esqueleto" style={{ height: 48 }} />}
          {seg && (
            <>
              <span>
                <b>En seguimiento desde el {fecha(seg.primerVisto)}</b>
                <span style={{ color: "var(--muted)" }}>
                  {" "}· {diasDesde(seg.primerVisto)} {diasDesde(seg.primerVisto) === 1 ? "día" : "días"}, {o.precios30d.length} con precio · última lectura {haceCuanto(seg.vistoEn)}
                </span>
              </span>
              {o.precios30d.length > 1 && (
                <small style={{ color: "var(--muted)" }}>
                  {min30 === max30 ? `Precio estable en ${fmt(min30)} todo este tiempo.` : `Rango en el periodo: ${fmt(min30)} a ${fmt(max30)}.`}
                  {o.base === "normal" && " El descuento que ves lo calcula la tienda contra su precio tachado."}
                </small>
              )}
              {seg.cambios.length > 0 && (
                <div style={{ display: "grid", gap: 2 }}>
                  <small style={{ color: "var(--muted)", fontWeight: 600 }}>Cambios de precio</small>
                  {seg.cambios.slice(-6).map((c, i, xs) => (
                    <small key={c.dia} className="num" style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>{fecha(c.dia)}{i === 0 && seg.cambios.length <= 6 ? " (primer precio)" : ""}</span>
                      <span>{fmt(c.precio)}{i > 0 ? (c.precio < xs[i - 1].precio ? " ↓" : " ↑") : ""}</span>
                    </small>
                  ))}
                </div>
              )}
            </>
          )}
          <a className="chip on" href={o.url} target="_blank" rel="noopener noreferrer" style={{ justifySelf: "start", textDecoration: "none" }}>
            Ver en {o.tienda} ↗
          </a>
        </div>
      )}
    </div>
  );
}
