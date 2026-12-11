// Substituto local e mínimo do "@hatch/space-sdk" — SÓ para rodar a Conecta
// fora do Muse (num servidor normal, ex.: Railway).
//
// A Conecta nasceu dentro do Muse e o actions.ts original importa
// defineAction / z / Ctx de "@hatch/space-sdk". Esse pacote só existe
// dentro do Muse, então aqui a gente recria só o pedacinho que o
// actions.ts realmente usa, sem mudar nenhuma regra do aplicativo:
//
//   - z: o zod de verdade (validação dos dados que entram e saem).
//   - defineAction(def): só devolve a definição como ela é; quem valida
//     e chama o handler é o server/standalone.ts.
//   - Ctx: o contexto que cada ação recebe — banco (db), arquivos de
//     mídia (blobs) e invalidateQueries (aqui não faz nada, porque fora
//     do Muse não há cache de consultas para invalidar).
//
// Nenhuma função do aplicativo foi alterada. A única linha mudada no
// actions.ts foi o import, que passou a apontar para este arquivo.

import { z } from "zod";

export { z };

export type ActionsModule = Record<string, unknown>;

export interface Ctx {
  db: <T>() => any;
  blobs: {
    put: (key: string, bytes: Uint8Array, opts: { contentType: string }) => Promise<void>;
    getUrl: (key: string) => Promise<string>;
    delete: (key: string) => Promise<void>;
  };
  invalidateQueries: () => void;
}

export function defineAction<T extends object>(def: T): T {
  return def;
}
