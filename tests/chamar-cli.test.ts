import { describe, expect, it } from 'vitest';
import { parseChamarArgs } from '../src/chamar-args.js';

describe('parseChamarArgs', () => {
  it('parses destino, paradas, produto and confirm', () => {
    expect(
      parseChamarArgs([
        '--origem',
        'Rua Herval, 1211',
        '--destino',
        'Rua Herval, 1211',
        '--paradas',
        'Rua Júlio de Castilhos, 1067',
        '--produto',
        'Comfort',
        '--confirm',
      ]),
    ).toEqual({
      origem: 'Rua Herval, 1211',
      destino: 'Rua Herval, 1211',
      paradas: ['Rua Júlio de Castilhos, 1067'],
      produto: 'Comfort',
      confirm: true,
    });
  });

  it('leaves confirm false unless --confirm is passed', () => {
    expect(parseChamarArgs(['--destino', 'Xereta'])).toEqual({
      destino: 'Xereta',
      paradas: [],
      confirm: false,
    });
  });

  it('throws when destino is missing', () => {
    expect(() => parseChamarArgs(['--produto', 'Comfort'])).toThrow(
      'destino is required (got missing). Expected --destino <endereço>.',
    );
  });
});
