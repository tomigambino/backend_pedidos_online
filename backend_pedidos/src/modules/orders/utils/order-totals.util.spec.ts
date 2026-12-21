import { computeOrderTotals } from './order-totals.util';

describe('computeOrderTotals', () => {
  it('suma productos, envío y recargos, y resta descuentos', () => {
    expect(
      computeOrderTotals({
        items: [
          { price: '1500.00', quantity: 2 },
          { price: 800, quantity: 1 },
        ],
        deliveryFee: 500,
        adjustments: [{ amount: '100.50' }, { amount: -380 }],
      }),
    ).toEqual({ subtotal: 3800, total: 4020.5 });
  });

  it('un envío a coordinar no suma', () => {
    expect(
      computeOrderTotals({
        items: [{ price: 0.1, quantity: 3 }],
        deliveryFee: null,
        adjustments: [],
      }),
    ).toEqual({ subtotal: 0.3, total: 0.3 });
  });
});
