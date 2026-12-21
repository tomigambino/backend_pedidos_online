type OrderTotalsInput = {
  items: { price: number | string; quantity: number }[];
  deliveryFee: number | null;
  adjustments: { amount: number | string }[];
};

export type OrderTotals = { subtotal: number; total: number };

const toCents = (amount: number | string) => Math.round(Number(amount) * 100);

/**
 * Único lugar donde se calcula el total de un pedido:
 * productos + envío + recargos - descuentos. Suma en centavos para no arrastrar
 * errores de redondeo.
 */
export function computeOrderTotals(input: OrderTotalsInput): OrderTotals {
  const subtotal = input.items.reduce(
    (sum, item) => sum + toCents(item.price) * item.quantity,
    0,
  );
  const adjustments = input.adjustments.reduce(
    (sum, adjustment) => sum + toCents(adjustment.amount),
    0,
  );
  const total = subtotal + toCents(input.deliveryFee ?? 0) + adjustments;
  return { subtotal: subtotal / 100, total: total / 100 };
}
