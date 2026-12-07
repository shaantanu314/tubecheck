/**
 * Browser-only reader for AI-provenance signals. The C2PA WASM module and `exifr` are loaded with dynamic
 * imports on the first file, so they are never part of the landing page or /check bundles. Files are read
 * from the Blob in this tab; nothing here makes a request that carries file bytes.
 */
import { buildSignals, isImageFile, parseManifestStore, parseXmpDigitalSourceType, type ProvenanceSignals } from "./provenance";

type C2paModule = typeof import("@contentauth/c2pa-web");
type C2paInstance = Awaited<ReturnType<C2paModule["createC2pa"]>>;

let loading: Promise<{ lib: C2paModule; c2pa: C2paInstance }> | null = null;

function loadC2pa() {
  if (!loading) {
    loading = (async () => {
      const lib = await import("@contentauth/c2pa-web");
      // The 9 MB WASM binary is emitted as a static asset and fetched here, only once a file has been dropped.
      const wasmSrc = new URL("../../node_modules/@contentauth/c2pa-web/dist/resources/c2pa_bg.wasm", import.meta.url).toString();
      const c2pa = await lib.createC2pa({ wasmSrc });
      return { lib, c2pa };
    })();
    // Allow a retry if loading failed (offline, blocked worker…).
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

async function readC2pa(file: File) {
  const { lib, c2pa } = await loadC2pa();
  const reader = await lib.Reader.fromBlob(c2pa, file.type || undefined, file).catch((err: unknown) => {
    // A file without a manifest is normal. The library may throw for it instead of returning null.
    if (err instanceof Error && /no (c2pa|jumbf|manifest)|jumbf not found|claim not found/i.test(err.message)) return null;
    throw err;
  });
  if (!reader) return null;
  try {
    return parseManifestStore(await reader.manifestStore());
  } finally {
    await reader.free();
  }
}

export async function readIptc(file: File): Promise<string | null> {
  if (!isImageFile(file.name)) return null;
  try {
    const { default: exifr } = await import("exifr");
    const xmp = await exifr.parse(file, { xmp: true, tiff: false, exif: false, gps: false, interop: false, iptc: false, icc: false, jfif: false, ihdr: false, mergeOutput: true });
    return parseXmpDigitalSourceType(xmp);
  } catch {
    return null; // unreadable metadata means "no IPTC signal", not a failed file
  }
}

/** Reads the AI-provenance signals from one file. Rejects with an Error whose message is safe to show. */
export async function readFileSignals(file: File): Promise<ProvenanceSignals> {
  let c2pa: Awaited<ReturnType<typeof readC2pa>>;
  try {
    c2pa = await readC2pa(file);
  } catch {
    throw new Error("Could not read this file. It may be damaged or in an unsupported format.");
  }
  const iptc = await readIptc(file);
  return buildSignals(c2pa, iptc);
}
