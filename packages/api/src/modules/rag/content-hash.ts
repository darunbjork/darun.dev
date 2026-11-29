import { createHash } from "node:crypto"
import { CHUNK_SIZE, OVERLAP } from "./chunk.js"
import { EMBEDDING_MODEL, EXPECTED_DIM } from "./embed.js"

// ! The settings are part of the hash: a new embedding model, dimension or chunking
// ! changes every hash, so the next ingest re-embeds everything once.
const SETTINGS = `v1|${EMBEDDING_MODEL}|${EXPECTED_DIM}|${CHUNK_SIZE}|${OVERLAP}`

/** sha256 (hex) of a source's full text, as stored on each of its chunks. */
export function contentHash(text: string): string {
  return createHash("sha256").update(SETTINGS).update("\n").update(text).digest("hex")
}
