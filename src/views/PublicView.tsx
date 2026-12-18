import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  subscribeCategories,
  subscribeOptionGroups,
  subscribeOptionImages,
  subscribePublicProducts,
} from "../api/collections";
import { errorMessage } from "../api/errors";
import { resolveOptionGroups } from "../api/options";
import { createPublicOrder, MAX_ITEMS } from "../api/transactions";
import { Icon } from "../components/Icon";
import { ProductCustomizer } from "../components/ProductCustomizer";
import type { ChosenOption, Category, OptionGroup, OptionImage, Product, ProductCategory } from "../types";

const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

/**
 * Tope de unidades por producto en un pedido. El stock real ya no limita la
 * venta (sólo el interruptor manual "agotado" lo hace); este número evita
 * carritos absurdos, no representa inventario disponible.
 */
const MAX_QTY = 20;

/**
 * Un renglón del carrito. Lleva su propia personalización, así que el mismo
 * producto puede estar dos veces con opciones distintas.
 */
interface CartLine {
  id: string;
  productId: string;
  quantity: number;
  options: ChosenOption[];
  /** Lo que el cliente escribio para esta bebida. */
  note: string;
}

/** Identidad de un renglón: mismo producto y mismas opciones se suman. */
function lineKey(productId: string, options: ChosenOption[], note: string) {
  // La nota entra en la identidad del renglon a proposito: dos bebidas
  // iguales con notas distintas son dos cosas distintas para la barra, y
  // fundirlas perderia una de las dos notas sin avisar.
  return `${productId}|${options.map((option) => option.optionId).sort().join(",")}|${note}`;
}

export function PublicView() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState<ProductCategory | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [groups, setGroups] = useState<OptionGroup[]>([]);
  const [optionImages, setOptionImages] = useState<OptionImage[]>([]);
  const [customizing, setCustomizing] = useState<{ product: Product; line: CartLine | null } | null>(
    null,
  );
  const [customerName, setCustomerName] = useState("");
  /** Orden recién enviada. Mientras exista, el cajón muestra el recibo. */
  const [receipt, setReceipt] = useState<{ code: string; total: number; name: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);

  // El menú se mantiene en vivo: si en el panel interno agotan o desactivan un
  // producto, desaparece de la carta sin que nadie recargue la página.
  useEffect(
    () =>
      subscribePublicProducts(
        (rows) => {
          setProducts(rows);
          setLoading(false);
        },
        (reason) => {
          setError(errorMessage(reason, "No pudimos cargar el menú"));
          setLoading(false);
        },
      ),
    [],
  );

  useEffect(
    () =>
      subscribeCategories(
        (rows) => setCategories(rows.filter((item) => item.active)),
        (reason) => setError(errorMessage(reason, "No pudimos cargar las categorías")),
      ),
    [],
  );

  // Las personalizaciones son un extra: si no se pueden leer, el menú sigue
  // funcionando y los productos se agregan con su precio de lista. No se le
  // enseña un error al cliente por algo que no le impide pedir.
  useEffect(
    () =>
      subscribeOptionGroups(setGroups, () => setGroups([])),
    [],
  );

  useEffect(
    () => subscribeOptionImages(setOptionImages, () => setOptionImages([])),
    [],
  );

  // La primera categoría se elige sola en cuanto llegan: cuáles existen ya no
  // se sabe hasta que Firestore responde.
  useEffect(() => {
    setCategory((current) => {
      if (current && categories.some((item) => item.id === current)) return current;
      return categories[0]?.id ?? null;
    });
  }, [categories]);

  const activeCategory = categories.find((item) => item.id === category) ?? null;
  // Lo agotado se va al final: el cliente ve primero lo que sí puede pedir.
  // El orden del catálogo se respeta dentro de cada grupo porque sort() es
  // estable, así que esto no revuelve el menú, sólo baja los agotados.
  const categoryProducts = products
    .filter((product) => product.category === category)
    .sort((a, b) => Number(a.soldOut ?? false) - Number(b.soldOut ?? false));

  const productOf = (id: string) => products.find((product) => product.id === id);

  /** Precio de un renglón: el del producto más lo que cobren sus opciones. */
  const linePrice = (line: CartLine) => {
    const base = productOf(line.productId)?.price ?? 0;
    return line.options.reduce((sum, option) => sum + option.priceDelta, base);
  };

  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const total = useMemo(
    () => cart.reduce((sum, line) => sum + linePrice(line) * line.quantity, 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cart, products],
  );

  /**
   * Abre la ventana de personalización. Si el producto no tiene grupos, se va
   * derecho al carrito: no tiene caso enseñar una ventana sin nada que elegir.
   */
  function openProduct(product: Product) {
    // Antes, un producto sin personalizaciones se agregaba directo al carrito.
    // Con la nota eso dejaria a las galletas y las gomitas sin forma de pedir
    // nada a mano, asi que ahora todo pasa por la ventana: ahi estan la foto,
    // la descripcion, la cantidad y la nota.
    setCustomizing({ product, line: null });
  }

  function addLine(productId: string, options: ChosenOption[], quantity: number, note = "") {
    const key = lineKey(productId, options, note);
    setCart((current) => {
      const existing = current.find(
        (line) => lineKey(line.productId, line.options, line.note) === key,
      );
      if (existing) {
        return current.map((line) =>
          line === existing
            ? { ...line, quantity: Math.min(MAX_QTY, line.quantity + quantity) }
            : line,
        );
      }
      // El tope se avisa aquí y no al enviar: antes la orden se armaba entera
      // y reventaba hasta el final, cuando ya habían escrito su nombre.
      if (current.length >= MAX_ITEMS) {
        setError(
          `Una orden admite hasta ${MAX_ITEMS} bebidas distintas. Envía ésta y haz otra para el resto.`,
        );
        return current;
      }
      setError("");
      return [...current, { id: `${key}-${Date.now()}`, productId, options, quantity, note }];
    });
  }

  function changeQuantity(lineId: string, difference: number) {
    setCart((current) =>
      current
        .map((line) =>
          line.id === lineId
            ? { ...line, quantity: Math.max(0, Math.min(MAX_QTY, line.quantity + difference)) }
            : line,
        )
        .filter((line) => line.quantity > 0),
    );
  }

  function removeLine(lineId: string) {
    setCart((current) => current.filter((line) => line.id !== lineId));
  }

  /** Cierra el cajón y borra lo de la orden anterior (recibo y errores). */
  function closeCart() {
    setCartOpen(false);
    setReceipt(null);
    setError("");
  }

  async function placeOrder(event: React.FormEvent) {
    event.preventDefault();
    if (!cart.length) return setError("Elige al menos un producto.");
    if (customerName.trim().length < 2) return setError("Escribe tu nombre.");
    setSending(true);
    setError("");
    // El recibo de la vez pasada se queda colgado si no se limpia, y un
    // intento fallido parecía exitoso.
    setReceipt(null);
    try {
      const order = await createPublicOrder({
        customerName,
        items: cart.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          options: line.options,
          note: line.note,
        })),
      });
      // El cajón NO se cierra: el código es lo único que el cliente necesita
      // decir en caja, y antes se pintaba en un aviso arriba de la página,
      // lejos de donde estaba parado. Se quedaba sin saber si entró su orden.
      setReceipt({ code: order.code, total: order.total, name: customerName.trim() });
      setCustomerName("");
      setCart([]);
    } catch (reason) {
      setError(errorMessage(reason, "No pudimos crear tu orden"));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="sb-page">
      <header className="sb-header">
        <span className="sb-logo">Soul Brew</span>
        <nav className="sb-nav">
          <a href="#menu">Menú</a>
          <a href="#follow">Síguenos</a>
        </nav>
        <button className="sb-cart-btn" onClick={() => setCartOpen(true)} aria-label="Ver mi orden">
          <Icon name="bag" size={18} />
          {itemCount > 0 && <span className="sb-cart-badge">{itemCount}</span>}
        </button>
      </header>

      <section className="sb-hero">
        {/* Si aún no se ha subido el archivo del logo, se cae al título de
            texto en vez de dejar una imagen rota. */}
        {logoBroken ? (
          <h1>Soul Brew</h1>
        ) : (
          <img
            className="sb-hero-logo"
            // Con BASE_URL y no con "/": en GitHub Pages el sitio cuelga de
            // /soulbrew.frontend/, así que la ruta absoluta se iba a la raíz
            // del dominio y el logo caía siempre al título de respaldo.
            src={`${import.meta.env.BASE_URL}logo-light.png`}
            alt="Soul Brew"
            onError={() => setLogoBroken(true)}
          />
        )}
        <div className="sb-hero-actions">
          <a href="#menu" className="sb-btn sb-btn-light">Ver menú</a>
          <a href="#menu" className="sb-btn sb-btn-outline">Ordenar</a>
        </div>
      </section>

      {error && <div className="notice error sb-notice">{error}</div>}

      <section className="sb-menu" id="menu">
        <p className="sb-eyebrow">Nuestro menú</p>
        <h2>Elige tu categoría</h2>

        <div className="sb-pills">
          {categories.map((item) => (
            <button
              key={item.id}
              className={category === item.id ? "active" : ""}
              onClick={() => setCategory(item.id)}
            >
              {item.name}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="sb-loading">Cargando el menú…</p>
        ) : (
          <div className="sb-product-list">
            {categoryProducts.map((product) => {
              // La disponibilidad la decide sólo el interruptor manual
              // "agotado"; el stock es un dato contable, no un bloqueo de venta.
              const outOfStock = product.soldOut;
              return (
                <article
                  className={`sb-product-item ${outOfStock ? "sold-out" : ""}`}
                  key={product.id}
                  onClick={() => !outOfStock && openProduct(product)}
                >
                  <div className="sb-product-art">
                    {product.imageUrl ? (
                      <img src={product.imageUrl} alt={product.name} loading="lazy" />
                    ) : (
                      (activeCategory?.emoji ?? "☕")
                    )}
                    {outOfStock && <span className="sb-stock-label">Agotado</span>}
                  </div>
                  <div className="sb-product-body">
                    <h3>{product.name}</h3>
                    <p>{product.description || "Preparado al momento con ingredientes de la casa."}</p>
                    <strong>{money.format(product.price)}</strong>
                  </div>
                  {!outOfStock && (
                    <button
                      className="sb-add-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        openProduct(product);
                      }}
                      aria-label={`Agregar ${product.name}`}
                    >
                      +
                    </button>
                  )}
                </article>
              );
            })}
            {!categoryProducts.length && <p className="sb-empty">Próximamente en esta categoría.</p>}
          </div>
        )}
      </section>

      <section className="sb-follow" id="follow">
        <p className="sb-eyebrow">Síguenos</p>
        <a className="sb-social" href="https://www.instagram.com/soulbrewmxl/?hl=es" target="_blank" rel="noreferrer" aria-label="Instagram de Soul Brew">
          <Icon name="instagram" size={20} />
        </a>
      </section>

      <footer className="sb-footer">
        <div>
          <strong>Soul Brew</strong>
          <p>Av. Acatita de Bajan 1299, Independencia, 21290<br />Mexicali, B.C.</p>
          <p>+52 686 000 0000</p>
          <a className="sb-map-link" href="https://maps.google.com/?q=Av.+Acatita+de+Bajan+1299,+Mexicali" target="_blank" rel="noreferrer">
            Ver ubicación en el mapa
          </a>
        </div>
        <div className="sb-footer-links">
          <strong>Soul Brew</strong>
          <a href="#menu">Menú</a>
          <a href="https://www.instagram.com/soulbrewmxl/?hl=es" target="_blank" rel="noreferrer">Instagram</a>
          <Link to="/login">Acceso administrador</Link>
        </div>
        <p className="sb-copy">© {new Date().getFullYear()} Soul Brew. Todos los derechos reservados.</p>
      </footer>

      {itemCount > 0 && !cartOpen && (
        <button className="sb-cart-bar" onClick={() => setCartOpen(true)}>
          <span>{itemCount} {itemCount === 1 ? "producto" : "productos"}</span>
          <strong>{money.format(total)}</strong>
          <span>Ver orden →</span>
        </button>
      )}

      {cartOpen && (
        <div className="sb-drawer-backdrop" onClick={closeCart}>
          <div className="sb-drawer" onClick={(event) => event.stopPropagation()}>
            <div className="sb-drawer-handle" />
            <div className="sb-drawer-head">
              <h2>{receipt ? "Orden recibida" : "Tu orden"}</h2>
              <button onClick={closeCart} aria-label="Cerrar">✕</button>
            </div>
            {receipt ? (
              <div className="sb-receipt">
                <p className="sb-receipt-eyebrow">Tu código</p>
                <p className="sb-receipt-code">{receipt.code}</p>
                <p className="sb-receipt-name">A nombre de {receipt.name}</p>
                <div className="sb-receipt-total">
                  <span>Paga en caja</span>
                  <strong>{money.format(receipt.total)}</strong>
                </div>
                <p className="sb-receipt-hint">Di tu código o tu nombre en la barra.</p>
                <button type="button" className="primary-button" onClick={closeCart}>
                  Hacer otro pedido
                </button>
              </div>
            ) : (
            <>
            <div className="sb-drawer-lines">
              {cart.map((line) => {
                const product = productOf(line.productId);
                if (!product) return null;
                return (
                  <div className="sb-drawer-line" key={line.id}>
                    <div className="sb-drawer-line-info">
                      <strong>{product.name}</strong>
                      <small>{money.format(linePrice(line))} c/u</small>
                      {line.options.length > 0 && (
                        <ul className="sb-line-options">
                          {line.options.map((option) => (
                            <li key={option.optionId}>
                              {option.groupName}: {option.optionName}
                              {option.priceDelta > 0 && ` (+${money.format(option.priceDelta)})`}
                            </li>
                          ))}
                        </ul>
                      )}
                      {line.note && <p className="sb-line-note">“{line.note}”</p>}
                      {/* El boton va siempre: con la nota, hasta una galleta sin
                          opciones necesita poder corregirse. Antes solo salia si
                          el producto tenia grupos y la nota quedaba sin arreglo. */}
                      <button
                        type="button"
                        className="sb-line-edit"
                        onClick={() => setCustomizing({ product, line })}
                      >
                        Editar
                      </button>
                    </div>
                    <button
                      className="sb-drawer-remove"
                      onClick={() => removeLine(line.id)}
                      aria-label={`Quitar ${product.name} de la orden`}
                    >
                      ✕
                    </button>
                    <div className="sb-qty">
                      <button
                        onClick={() => changeQuantity(line.id, -1)}
                        aria-label={`Una unidad menos de ${product.name}`}
                      >
                        −
                      </button>
                      <span>{line.quantity}</span>
                      <button
                        onClick={() => changeQuantity(line.id, 1)}
                        disabled={line.quantity >= MAX_QTY}
                        aria-label={`Una unidad más de ${product.name}`}
                      >
                        +
                      </button>
                    </div>
                    <strong className="sb-drawer-line-total">
                      {money.format(linePrice(line) * line.quantity)}
                    </strong>
                  </div>
                );
              })}
              {!cart.length && <p className="muted">Aún no eliges nada.</p>}
            </div>
            <div className="sb-drawer-total"><span>Total</span><strong>{money.format(total)}</strong></div>
            {/* El aviso va DENTRO del cajón. Estaba sólo en el cuerpo de la
                página, detrás de esta ventana: si la orden fallaba, el botón
                volvía de "Enviando…" a "Enviar orden" y el cliente no veía
                absolutamente nada que le dijera qué pasó. */}
            {error && <div className="notice error sb-drawer-error">{error}</div>}
            <form onSubmit={placeOrder}>
              <label>Tu nombre</label>
              <input
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
                minLength={2}
                required
                placeholder="¿A nombre de quién?"
              />
              <button className="primary-button" disabled={sending || !cart.length}>{sending ? "Enviando…" : "Enviar orden"}</button>
            </form>
            <small>
              El método de pago se elige directamente en caja.
            </small>
            </>
            )}
          </div>
        </div>
      )}

      {customizing && (
        <ProductCustomizer
          product={customizing.product}
          groups={groups}
          images={optionImages}
          initial={customizing.line?.options ?? []}
          editing={Boolean(customizing.line)}
          initialQuantity={customizing.line?.quantity ?? 1}
          initialNote={customizing.line?.note ?? ""}
          onClose={() => setCustomizing(null)}
          onConfirm={(options, quantity, note) => {
            // Editar un renglón lo reemplaza: se quita el viejo y se agrega con
            // lo nuevo, que de paso lo funde con otro igual si ya existía.
            const veniaDelCarrito = Boolean(customizing.line);
            if (customizing.line) removeLine(customizing.line.id);
            addLine(customizing.product.id, options, quantity, note);
            setCustomizing(null);
            // Agregar NO abre el carrito: el cliente se queda en el menú para
            // seguir echando bebidas a la bolsa. Antes el cajón saltaba encima
            // despues de cada producto y la orden se sentia de una en una.
            // Si venía de "Editar" sí se regresa, que es de donde salió.
            if (veniaDelCarrito) setCartOpen(true);
          }}
        />
      )}

    </div>
  );
}
