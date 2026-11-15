/**
 * One voice, with a stand-in.
 *
 * Groq is her voice. When it refuses — usually the free-tier quota — the
 * OpenRouter voice speaks instead, so an instruction to reply in voice notes
 * holds on the days Groq is out. If both fail the primary error is thrown, so
 * the owner is told about the voice that was actually meant to speak.
 */

const NOT_WORTH_RETRYING = new Set(["INVALID_TTS_TEXT"]);

export function createTtsChain({ primary, fallback = null } = {}) {
  if (!primary) throw new Error("A primary voice provider is required.");
  return {
    name: primary.name,
    hasFallback: Boolean(fallback),
    async synthesize(args = {}) {
      try {
        return await primary.synthesize(args);
      } catch (error) {
        const code = String(error?.code || "TTS_FAILED");
        if (!fallback || NOT_WORTH_RETRYING.has(code)) throw error;
        let spoken;
        try {
          spoken = await fallback.synthesize(args);
        } catch {
          throw error;
        }
        return { ...spoken, fallbackFrom: primary.name, primaryFailure: code };
      }
    },
  };
}
