import { configDotenv } from "dotenv";
configDotenv({ quiet: true, path: "./config.env" });
import { openSpectraDb } from "../lib/spectra/db.js";
import { backfillEmbeddings, createEmbedder, staleEmbeddingCount } from "../lib/spectra/embeddings.js";

/**
 * Backfill vectors for memories saved before embeddings were configured, or after the
 * model changed. Safe to stop and rerun: each batch is committed and the next run only
 * picks up rows still missing a vector from the current model.
 *
 * Nothing here runs on the bot's own path. Without SPECTRA_EMBED_MODEL and a key this
 * prints one line and exits, because the feature is simply off.
 */
const db = openSpectraDb();
const embedder = createEmbedder({ env: process.env });

if (!embedder) {
  console.log("Embeddings are not configured: set SPECTRA_EMBED_MODEL and a key (SPECTRA_EMBED_API_KEY or OPENROUTER_API_KEY). Nothing was changed.");
  process.exit(0);
}

const total = staleEmbeddingCount(db, embedder.model);
console.log(`Embedding model: ${embedder.model}. Memories needing a vector: ${total}.`);

const result = await backfillEmbeddings({
  db,
  embedder,
  batchSize: Number(process.env.SPECTRA_EMBED_BATCH) || 32,
  delayMs: Number(process.env.SPECTRA_EMBED_DELAY_MS ?? 250),
  onProgress: ({ embedded, batches, remaining }) =>
    console.log(`batch ${batches}: ${embedded} embedded, ${remaining} remaining`),
});

console.log(`Done: ${result.embedded} memories embedded. Stale vectors left: ${staleEmbeddingCount(db, embedder.model)}.`);
db.close();
