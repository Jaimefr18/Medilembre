import { randomInt } from "node:crypto";

// Sem 0/O/1/I/L: o código é ditado ou digitado no telemóvel por pessoas.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 8;

/** Código aleatório criptográfico (randomInt é uniforme, sem viés de módulo). */
export function generateCode(len = CODE_LENGTH): string {
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}
export const CODE_ALPHABET = ALPHABET;
