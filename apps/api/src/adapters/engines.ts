export interface EngineOutcome {
  verdict: "PASS" | "FAIL" | "INCONCLUSIVE" | "NOT_CONFIGURED";
  /** Null unless the engine itself returned a number. */
  score: number | null;
  engine: string;
  engineVersion: string | null;
  modelVersion: string | null;
  thresholdVersion: string | null;
  codes: string[];
}

export interface BiometricEngine {
  /** `images` are the decrypted originals, in the order the engine's contract names them. */
  evaluate(images: Buffer[]): Promise<EngineOutcome>;
}

/**
 * Stands in until a licensed engine is contracted (Phase 5). It says that nothing was
 * checked, which sends the step to a person. There is deliberately no fake "pass" engine.
 */
export const notConfigured: BiometricEngine = {
  evaluate: async () => ({
    verdict: "NOT_CONFIGURED", score: null, engine: "none", engineVersion: null, modelVersion: null, thresholdVersion: null, codes: [],
  }),
};
