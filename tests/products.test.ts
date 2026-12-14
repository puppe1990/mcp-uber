import { describe, expect, it } from 'vitest';
import { parseFareTickets, parseProducts, pickFareTicket } from '../src/products.js';

const envelope = {
  data: {
    products: {
      defaultVVID: 20021715,
      productsUnavailableMessage: 'Unfortunately, Uber is currently unavailable in your area.',
      tiers: [
        {
          title: 'Economy',
          products: [
            {
              id: 20058125,
              displayName: 'Wait & Save',
              isAvailable: true,
              estimatedTripTime: 4562,
              etaInMin: 5,
              currencyCode: 'BRL',
              fares: [
                {
                  fare: 'R$66.90',
                  fareAmountE5: 6690000,
                  capacity: 4,
                  hasPromo: false,
                  preAdjustmentValue: null,
                },
              ],
            },
          ],
        },
        {
          title: 'Popular',
          products: [
            {
              id: 20064809,
              displayName: 'Electric',
              isAvailable: true,
              estimatedTripTime: 3600,
              etaInMin: 4,
              currencyCode: 'BRL',
              fares: [
                {
                  fare: 'R$72.93',
                  fareAmountE5: 7293000,
                  capacity: 4,
                  hasPromo: true,
                  preAdjustmentValue: 'R$78.93',
                },
              ],
            },
            {
              id: 20025455,
              displayName: 'Táxi Promo',
              isAvailable: false,
              estimatedTripTime: 3664,
              etaInMin: null,
              currencyCode: 'BRL',
              fares: [
                {
                  fare: 'R$140.12',
                  fareAmountE5: 14012000,
                  capacity: 4,
                  hasPromo: true,
                  preAdjustmentValue: 'R$148.12',
                },
              ],
            },
          ],
        },
      ],
    },
  },
};

describe('parseProducts', () => {
  it('flattens tiers into produtos with BRL from fareAmountE5', () => {
    expect(parseProducts(envelope)).toEqual({
      default_vvid: '20021715',
      produtos: [
        {
          id: '20058125',
          nome: 'Wait & Save',
          faixa: 'Economy',
          preco: 'R$66.90',
          preco_e5: 6690000,
          preco_reais: 66.9,
          capacidade: 4,
          eta_min: 5,
          tempo_viagem_s: 4562,
          disponivel: true,
          promo: false,
        },
        {
          id: '20064809',
          nome: 'Electric',
          faixa: 'Popular',
          preco: 'R$72.93',
          preco_e5: 7293000,
          preco_reais: 72.93,
          capacidade: 4,
          eta_min: 4,
          tempo_viagem_s: 3600,
          disponivel: true,
          promo: true,
          de: 'R$78.93',
        },
        {
          id: '20025455',
          nome: 'Táxi Promo',
          faixa: 'Popular',
          preco: 'R$140.12',
          preco_e5: 14012000,
          preco_reais: 140.12,
          capacidade: 4,
          eta_min: null,
          tempo_viagem_s: 3664,
          disponivel: false,
          promo: true,
          de: 'R$148.12',
        },
      ],
    });
  });

  it('throws the GraphQL message when products are missing', () => {
    expect(() => parseProducts({ errors: [{ message: 'UNAUTHORIZED' }] })).toThrow(/UNAUTHORIZED/);
  });
});

const ticketsEnvelope = {
  data: {
    products: {
      defaultVVID: 3825,
      tiers: [
        {
          title: 'Economy',
          products: [
            {
              id: 3825,
              displayName: 'UberX',
              isAvailable: true,
              fares: [{ fare: 'R$21.93', fareAmountE5: 2193000, capacity: 4, meta: '{}' }],
            },
            {
              id: 1214,
              displayName: 'Black',
              isAvailable: true,
              fares: [{ fare: 'R$24.99', fareAmountE5: 2499000, capacity: 4, meta: '{}' }],
            },
          ],
        },
      ],
    },
  },
};

describe('pickFareTicket', () => {
  const tickets = parseFareTickets(ticketsEnvelope);

  it('accepts the X alias for UberX', () => {
    expect(pickFareTicket(tickets.produtos, tickets.default_vvid, 'X').nome).toBe('UberX');
  });

  it('lists the available products when the name does not match', () => {
    expect(() => pickFareTicket(tickets.produtos, tickets.default_vvid, 'Moto')).toThrow(
      'Não achei o produto "Moto" na grade da Uber. Disponíveis: UberX (3825), Black (1214).',
    );
  });
});
