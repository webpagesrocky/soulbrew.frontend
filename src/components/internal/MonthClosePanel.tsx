import { useEffect, useMemo, useState } from "react";
import {
  addMonths,
  fetchCashSessionsBetween,
  fetchMonthlySales,
  fetchOrdersBetween,
  startOfMonth,
  type MonthSales,
} from "../../api/collections";
import { errorMessage } from "../../api/errors";
import type { CashSession, Order } from "../../types";
import { Icon } from "../Icon";

const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const entero = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });

/** "noviembre de 2026" -> "Noviembre de 2026", sólo la primera letra. */
function monthLabel(date: Date): string {
  const text = date.toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Días que tiene el mes al que pertenece `date`. */
function daysInMonth(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

/**
 * Cuánto cambió `ahora` respecto de `antes`, en porcentaje.
 *
 * Devuelve null cuando no hay con qué comparar: sin mes anterior, o con un mes
 * anterior en cero, cualquier porcentaje sería inventado.
 */
function variacion(ahora: number, antes: number | null): number | null {
  if (antes === null || antes === 0) return null;
  return ((ahora - antes) / antes) * 100;
}

function Variacion({ valor }: { valor: number | null }) {
  if (valor === null) return <small className="close-flat">sin mes anterior</small>;
  const redondeado = Math.round(valor * 10) / 10;
  if (Math.abs(redondeado) < 0.05) return <small className="close-flat">igual que el mes pasado</small>;
  const sube = redondeado > 0;
  return (
    <small className={sube ? "close-up" : "close-down"}>
      {sube ? "▲" : "▼"} {Math.abs(redondeado).toFixed(1)}% vs mes pasado
    </small>
  );
}

const PAGO = { CASH: "Efectivo", CARD: "Tarjeta", TRANSFER: "Transferencia" } as const;
const SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/**
 * Cómo cerró cada mes.
 *
 * Se calcula al vuelo, no se congela: si mañana se corrige un pedido viejo,
 * el cierre de ese mes se corrige solo. Sin Cloud Functions no hay forma de
 * congelarlo a fin de mes sin depender de que alguien se acuerde de picar un
 * botón, y un mes que se les pasara quedaría sin cierre para siempre.
 */
export function MonthClosePanel() {
  const [months, setMonths] = useState<MonthSales[] | null>(null);
  const [month, setMonth] = useState<Date>(() => startOfMonth());
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [previos, setPrevios] = useState<Order[] | null>(null);
  const [sessions, setSessions] = useState<CashSession[] | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    fetchMonthlySales(12)
      .then((rows) => vigente && setMonths(rows))
      .catch(() => vigente && setMonths(null));
    return () => {
      vigente = false;
    };
  }, []);

  // El mes y el anterior: el anterior es lo que convierte una cifra suelta en
  // una noticia. Sin él, "$90,870" no dice si fue buen mes o malo.
  useEffect(() => {
    let vigente = true;
    setCargando(true);
    setError("");
    const hasta = addMonths(month, 1);
    const antes = addMonths(month, -1);
    Promise.all([
      fetchOrdersBetween(month, hasta),
      fetchOrdersBetween(antes, month),
      fetchCashSessionsBetween(month, hasta),
    ])
      .then(([delMes, delAnterior, cortes]) => {
        if (!vigente) return;
        setOrders(delMes);
        setPrevios(delAnterior);
        setSessions(cortes);
      })
      .catch((reason) => {
        if (!vigente) return;
        setOrders(null);
        setPrevios(null);
        setSessions(null);
        setError(errorMessage(reason, "No se pudo cargar el cierre del mes"));
      })
      .finally(() => vigente && setCargando(false));
    return () => {
      vigente = false;
    };
  }, [month]);

  const datos = useMemo(() => {
    if (!orders || !sessions) return null;

    const pagados = orders.filter((order) => order.status === "PAID");
    const total = pagados.reduce((suma, order) => suma + order.total, 0);
    const porMetodo = { CASH: 0, CARD: 0, TRANSFER: 0 };
    const porDia = new Map<number, number>();
    const porSemana = new Map<number, { total: number; dias: Set<number> }>();
    const productos = new Map<string, number>();

    for (const order of pagados) {
      if (order.paymentMethod) porMetodo[order.paymentMethod] += order.total;
      const fecha = order.createdAt;
      if (fecha) {
        porDia.set(fecha.getDate(), (porDia.get(fecha.getDate()) ?? 0) + order.total);
        const semana = porSemana.get(fecha.getDay()) ?? { total: 0, dias: new Set<number>() };
        semana.total += order.total;
        semana.dias.add(fecha.getDate());
        porSemana.set(fecha.getDay(), semana);
      }
      for (const item of order.items) {
        productos.set(item.productName, (productos.get(item.productName) ?? 0) + item.quantity);
      }
    }

    const pagadosAntes = (previos ?? []).filter((order) => order.status === "PAID");
    const productosAntes = new Map<string, number>();
    for (const order of pagadosAntes) {
      for (const item of order.items) {
        productosAntes.set(
          item.productName,
          (productosAntes.get(item.productName) ?? 0) + item.quantity,
        );
      }
    }

    const dias = [...porDia.entries()].sort((a, b) => b[1] - a[1]);
    const semanas = [...porSemana.entries()]
      .map(([dia, info]) => ({ dia, promedio: info.total / info.dias.size }))
      .sort((a, b) => b.promedio - a.promedio);

    // Cortes: lo que de verdad se viene a ver aquí.
    const cerrados = sessions.filter(
      (session) => session.status === "CLOSED" && session.differenceAmount !== null,
    );
    const sobrantes = cerrados.filter((session) => (session.differenceAmount ?? 0) > 0.009);
    const faltantes = cerrados.filter((session) => (session.differenceAmount ?? 0) < -0.009);
    const suma = (lista: CashSession[]) =>
      lista.reduce((acc, session) => acc + (session.differenceAmount ?? 0), 0);

    // El mes en curso sólo lleva los días transcurridos.
    const hoy = new Date();
    const enCurso =
      month.getFullYear() === hoy.getFullYear() && month.getMonth() === hoy.getMonth();
    const diasDelMes = daysInMonth(month);
    const diasCorridos = enCurso ? hoy.getDate() : diasDelMes;
    const diasConVenta = porDia.size;
    const porDiaPromedio = diasConVenta ? total / diasConVenta : 0;


    return {
      enCurso,
      diasDelMes,
      diasCorridos,
      diasConVenta,
      total,
      pedidos: pagados.length,
      ticket: pagados.length ? total / pagados.length : 0,
      porDiaPromedio,
      proyeccion: enCurso ? porDiaPromedio * diasDelMes : null,
      porMetodo,
      mejorDia: dias[0] ?? null,
      peorDia: dias.length > 1 ? dias[dias.length - 1] : null,
      mejorSemana: semanas[0] ?? null,
      sinVenta: diasCorridos - diasConVenta,
      top: [...productos.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([nombre, cantidad]) => ({
          nombre,
          cantidad,
          antes: productosAntes.get(nombre) ?? 0,
        })),
      cortes: sessions.length,
      cerrados: cerrados.length,
      descuadre: suma(cerrados),
      sobrante: { dias: sobrantes.length, monto: suma(sobrantes) },
      faltante: { dias: faltantes.length, monto: suma(faltantes) },
      // Las cifras del mes anterior salen de sus propios pedidos, no de un
      // agregado aparte, para que comparen exactamente lo mismo.
      antes: pagadosAntes.length
        ? {
            total: pagadosAntes.reduce((s, order) => s + order.total, 0),
            pedidos: pagadosAntes.length,
          }
        : null,
    };
  }, [orders, previos, sessions, month]);

  const anterior = datos?.antes ?? null;
  const tarjetas = datos && [
    {
      label: "Venta del mes",
      value: money.format(datos.total),
      cambio: variacion(datos.total, anterior?.total ?? null),
      icon: "sales" as const,
      tone: "green",
    },
    {
      label: "Pedidos cobrados",
      value: entero.format(datos.pedidos),
      cambio: variacion(datos.pedidos, anterior?.pedidos ?? null),
      icon: "orders" as const,
      tone: "brown",
    },
    {
      label: "Ticket promedio",
      value: money.format(datos.ticket),
      cambio: variacion(
        datos.ticket,
        anterior && anterior.pedidos ? anterior.total / anterior.pedidos : null,
      ),
      icon: "trend" as const,
      tone: "green",
    },
    {
      label: "Venta por día",
      value: money.format(datos.porDiaPromedio),
      cambio: null,
      icon: "clock" as const,
      tone: "amber",
    },
  ];


  return (
    <section className="reference-panel">
      <div className="reference-heading">
        <h1>Cierre de mes</h1>
        <p>Cómo cerró cada mes. Se calcula al momento, así que una corrección vieja se refleja sola.</p>
      </div>

      <div className="filter-pills month-tabs">
        {(months ?? [])
          .filter((row) => row.count > 0)
          .map((row) => (
            <button
              type="button"
              key={row.from.toISOString()}
              className={row.from.getTime() === month.getTime() ? "active" : ""}
              onClick={() => setMonth(row.from)}
            >
              {monthLabel(row.from)}
            </button>
          ))}
      </div>

      {error && <div className="notice error">{error}</div>}
      {cargando && <div className="empty-state">Juntando el cierre de {monthLabel(month)}…</div>}

      {!cargando && datos && datos.pedidos === 0 && (
        <div className="empty-state">No hubo ventas en {monthLabel(month)}.</div>
      )}

      {!cargando && datos && datos.pedidos > 0 && (
        <>
          <div className="close-head">
            <h2>{monthLabel(month)}</h2>
            {datos.enCurso ? (
              <span className="close-badge open">
                En curso · {datos.diasCorridos} de {datos.diasDelMes} días
              </span>
            ) : (
              <span className="close-badge done">Mes cerrado · {datos.diasConVenta} días con venta</span>
            )}
          </div>

          {datos.enCurso && datos.proyeccion !== null && (
            <p className="close-projection">
              A este ritmo el mes cerraría cerca de <strong>{money.format(datos.proyeccion)}</strong>.
              Es una estimación: lo que lleva vendido entre los días con venta, por los días del mes.
            </p>
          )}

          <div className="metric-grid close-metrics">
            {tarjetas?.map((card) => (
              <article className="metric-card" key={card.label}>
                <div className={`metric-icon ${card.tone}`}>
                  <Icon name={card.icon} size={22} />
                </div>
                <div>
                  <span>{card.label}</span>
                  <strong>{card.value}</strong>
                  <Variacion valor={card.cambio} />
                </div>
              </article>
            ))}
          </div>

          <div className="close-grid">
            <article className="reference-card">
              <div className="card-heading">
                <h2>De dónde vino el dinero</h2>
                <span>{money.format(datos.total)}</span>
              </div>
              {(["CASH", "CARD", "TRANSFER"] as const).map((metodo) => {
                const monto = datos.porMetodo[metodo];
                const parte = datos.total ? (monto / datos.total) * 100 : 0;
                return (
                  <div className="close-bar" key={metodo}>
                    <div className="close-bar-head">
                      <span>{PAGO[metodo]}</span>
                      <strong>
                        {money.format(monto)} <small>{parte.toFixed(0)}%</small>
                      </strong>
                    </div>
                    <div className="close-bar-track">
                      <div className={`close-bar-fill ${metodo.toLowerCase()}`} style={{ width: `${parte}%` }} />
                    </div>
                  </div>
                );
              })}
            </article>

            <article className="reference-card">
              <div className="card-heading">
                <h2>Cómo cerró la caja</h2>
                <span>
                  {datos.cerrados} de {datos.cortes} cortes
                </span>
              </div>
              <div className="close-big">
                <span>Descuadre del mes</span>
                <strong className={datos.descuadre >= 0 ? "close-up" : "close-down"}>
                  {datos.descuadre >= 0 ? "+" : "−"}
                  {money.format(Math.abs(datos.descuadre))}
                </strong>
              </div>
              <div className="report-line">
                <span>
                  Sobró en {datos.sobrante.dias} {datos.sobrante.dias === 1 ? "día" : "días"}
                </span>
                <strong className="close-up">+{money.format(datos.sobrante.monto)}</strong>
              </div>
              <div className="report-line">
                <span>
                  Faltó en {datos.faltante.dias} {datos.faltante.dias === 1 ? "día" : "días"}
                </span>
                <strong className="close-down">−{money.format(Math.abs(datos.faltante.monto))}</strong>
              </div>
              <div className="report-line">
                <span>Cuadró exacto</span>
                <strong>
                  {datos.cerrados - datos.sobrante.dias - datos.faltante.dias}{" "}
                  {datos.cerrados - datos.sobrante.dias - datos.faltante.dias === 1 ? "día" : "días"}
                </strong>
              </div>
            </article>
          </div>

          <div className="close-grid">
            <article className="reference-card">
              <h2>El mes por dentro</h2>
              {datos.mejorDia && (
                <div className="report-line">
                  <span>Mejor día · {datos.mejorDia[0]} de {month.toLocaleDateString("es-MX", { month: "long" })}</span>
                  <strong>{money.format(datos.mejorDia[1])}</strong>
                </div>
              )}
              {datos.peorDia && (
                <div className="report-line">
                  <span>Día más flojo · {datos.peorDia[0]} de {month.toLocaleDateString("es-MX", { month: "long" })}</span>
                  <strong>{money.format(datos.peorDia[1])}</strong>
                </div>
              )}
              {datos.mejorSemana && (
                <div className="report-line">
                  <span>Mejor día de la semana · {SEMANA[datos.mejorSemana.dia]}</span>
                  <strong>{money.format(datos.mejorSemana.promedio)} <small>en promedio</small></strong>
                </div>
              )}
              <div className="report-line">
                <span>Días sin una sola venta</span>
                <strong>{datos.sinVenta}</strong>
              </div>
            </article>

            <article className="reference-card">
              <div className="card-heading">
                <h2>Lo más vendido</h2>
                <span>contra el mes pasado</span>
              </div>
              {datos.top.map((row) => {
                const delta = row.cantidad - row.antes;
                return (
                  <div className="report-line" key={row.nombre}>
                    <span>{row.nombre}</span>
                    <strong>
                      {row.cantidad}
                      {anterior && (
                        <small className={delta > 0 ? "close-up" : delta < 0 ? "close-down" : "close-flat"}>
                          {" "}
                          {delta > 0 ? `▲ +${delta}` : delta < 0 ? `▼ ${delta}` : "igual"}
                        </small>
                      )}
                    </strong>
                  </div>
                );
              })}
            </article>
          </div>

        </>
      )}
    </section>
  );
}
