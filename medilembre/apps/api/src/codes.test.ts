import { canReserveTransition, reserveSources } from "@medilembre/shared";
import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, CODE_LENGTH, generateCode } from "./codes.js";

describe("generateCode", () => {
  it("tem o tamanho certo e só usa o alfabeto sem ambíguos", () => {
    for (let i = 0; i < 500; i++) {
      const c = generateCode();
      expect(c).toHaveLength(CODE_LENGTH);
      expect([...c].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
    }
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });
  it("não repete em 2000 geradas", () => {
    expect(new Set(Array.from({ length: 2000 }, () => generateCode())).size).toBe(2000);
  });
});

describe("transições de reserva", () => {
  it("pendente decide-se; confirmada só cancela; finais não mudam", () => {
    expect(canReserveTransition("pendente", "confirmada")).toBe(true);
    expect(canReserveTransition("pendente", "recusada")).toBe(true);
    expect(canReserveTransition("pendente", "cancelada")).toBe(false);
    expect(canReserveTransition("confirmada", "cancelada")).toBe(true);
    expect(canReserveTransition("confirmada", "recusada")).toBe(false);
    expect(canReserveTransition("recusada", "confirmada")).toBe(false);
    expect(canReserveTransition("cancelada", "pendente")).toBe(false);
  });
  it("origens permitidas para cada destino", () => {
    expect(reserveSources("confirmada")).toEqual(["pendente"]);
    expect(reserveSources("cancelada")).toEqual(["confirmada"]);
  });
});
