export interface ChamarCliInput {
  destino: string;
  origem?: string;
  paradas: string[];
  produto?: string;
  confirm: boolean;
}

export function parseChamarArgs(argv: string[]): ChamarCliInput {
  const input: ChamarCliInput = { confirm: false, paradas: [], destino: '' };
  for (let i = 0; i < argv.length; i += 1) {
    applyChamarFlag(input, argv[i], argv[i + 1], (skip) => {
      i += skip;
    });
  }
  if (!input.destino) {
    throw new Error('destino is required (got missing). Expected --destino <endereço>.');
  }
  return input;
}

function applyChamarFlag(
  input: ChamarCliInput,
  flag: string,
  next: string | undefined,
  skip: (n: number) => void,
): void {
  if (flag === '--confirm') {
    input.confirm = true;
    return;
  }
  if (!next) return;
  if (flag === '--destino') {
    input.destino = next;
    skip(1);
    return;
  }
  if (flag === '--origem') {
    input.origem = next;
    skip(1);
    return;
  }
  if (flag === '--produto') {
    input.produto = next;
    skip(1);
    return;
  }
  if (flag === '--paradas') {
    input.paradas.push(next);
    skip(1);
  }
}
