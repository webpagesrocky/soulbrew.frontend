import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { CashPanel } from "../components/internal/CashPanel";
import { CatalogPanel } from "../components/internal/CatalogPanel";
import { HistoryPanel } from "../components/internal/HistoryPanel";
import { MonthClosePanel } from "../components/internal/MonthClosePanel";
import { OrdersPanel } from "../components/internal/OrdersPanel";
import { ReportsPanel } from "../components/internal/ReportsPanel";
import { TeamPanel } from "../components/internal/TeamPanel";
import { Icon } from "../components/Icon";

type Tab = "orders" | "history" | "close" | "catalog" | "cash" | "reports" | "team";

export function InternalView() {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<Tab>("orders");
  if (!user) return null;

  const canManage = user.role === "ADMIN" || user.role === "SUPERVISOR";
  return (
    <main className="internal-shell reference-shell">
      <aside className="sidebar reference-sidebar">
        <Link to="/" className="reference-brand"><span><Icon name="coffee" size={17}/></span><strong>Soul Brew</strong></Link>
        <nav>
          <button className={tab === "orders" ? "active" : ""} onClick={() => setTab("orders")}><Icon name="orders"/> Pedidos</button>
          <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}><Icon name="clock"/> Historial</button>
          {canManage && <button className={tab === "close" ? "active" : ""} onClick={() => setTab("close")}><Icon name="trend"/> Cierre de mes</button>}
          {canManage && <button className={tab === "catalog" ? "active" : ""} onClick={() => setTab("catalog")}><Icon name="menu"/> Menú</button>}
          <button className={tab === "cash" ? "active" : ""} onClick={() => setTab("cash")}><Icon name="cash"/> Caja</button>
          {canManage && <button className={tab === "reports" ? "active" : ""} onClick={() => setTab("reports")}><Icon name="coffee"/> Inventario</button>}
          {canManage && <button className={tab === "team" ? "active" : ""} onClick={() => setTab("team")}><Icon name="team"/> Configuración</button>}
        </nav>
        <div className="reference-sidebar-footer"><Link to="/" target="_blank">Vista previa <Icon name="external" size={14}/></Link><button onClick={logout}><span>{user.name.slice(0, 1).toUpperCase()}</span><Icon name="logout" size={17}/> Cerrar sesión</button></div>
      </aside>
      <div className="internal-content">
        <header className="mobile-header"><span className="reference-brand"><span><Icon name="coffee" size={16}/></span><strong>Soul Brew</strong></span><button onClick={logout}>Salir</button></header>
        {tab === "orders" && <OrdersPanel user={user} />}
        {tab === "history" && <HistoryPanel user={user} />}
        {tab === "cash" && <CashPanel user={user} />}
        {tab === "close" && canManage && <MonthClosePanel />}
        {tab === "catalog" && canManage && <CatalogPanel user={user} />}
        {tab === "reports" && canManage && <ReportsPanel user={user} />}
        {tab === "team" && canManage && <TeamPanel actor={user} />}
      </div>
    </main>
  );
}
