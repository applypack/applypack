/*
 * The speech model a browser hears spoken answers with (ADR 0071): which
 * files it is, where each comes from and what it must be. Pure —
 * speech-store.ts fetches, keeps and removes them. Nothing here is asked for
 * before the person presses Download.
 */

const MODEL_REPO = 'onnx-community/whisper-large-v3-turbo';
const MODEL_REVISION = '20ccdf3fb3c2a33b7f66a4da0ce50b4b1c2db0c0';
/** The runtime's own release: the same version as the vendored module beside it (web/public/vendor/README.md). */
const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';

/** The folder of this model's files: another revision is another folder, never a half-changed one. */
export const PACK_DIR = `whisper-large-v3-turbo-${MODEL_REVISION.slice(0, 8)}`;

/** Free space asked for beyond the files themselves. */
const SPARE_BYTES = 300_000_000;

export interface PackFile {
  /** Its name in the folder and in the address the browser asks for. */
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

const fromModel = (name: string, bytes: number, sha256: string): PackFile => ({
  name,
  url: `https://huggingface.co/${MODEL_REPO}/resolve/${MODEL_REVISION}/${name}`,
  bytes,
  sha256,
});

/** Small files first: a wrong address or a closed network is known in a second, not after 370 MB. */
export const PACK_FILES: readonly PackFile[] = [
  fromModel('config.json', 1_332, '35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1'),
  fromModel('generation_config.json', 3_897, '16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f'),
  fromModel('preprocessor_config.json', 340, '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711'),
  fromModel('tokenizer_config.json', 282_843, '844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389'),
  fromModel('tokenizer.json', 2_480_617, '6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca'),
  {
    name: 'ort-wasm-simd-threaded.asyncify.wasm',
    url: `${RUNTIME}/ort-wasm-simd-threaded.asyncify.wasm`,
    bytes: 28_747_738,
    sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec',
  },
  fromModel('onnx/decoder_model_merged_q4f16.onnx', 193_505_017, '45981cdd958a4c8e1447839850d2e6e27e30974ccbe31b4a1e5ebe9ad8965a5f'),
  fromModel('onnx/encoder_model_q4f16.onnx', 369_974_078, 'aafd3383f1aa372db0825a885730ebbbae7e34871ec0460428663c69641a63d0'),
];

export const PACK_BYTES = PACK_FILES.reduce((sum, file) => sum + file.bytes, 0);

/** The size as a button says it. */
export const PACK_MB = Math.round(PACK_BYTES / 1_000_000);

/** What of the files is still to be fetched needs this much free space. */
export function spaceNeeded(missing: readonly PackFile[]): number {
  return missing.reduce((sum, file) => sum + file.bytes, 0) + SPARE_BYTES;
}

export function packFile(name: string): PackFile | null {
  return PACK_FILES.find((file) => file.name === name) ?? null;
}

/**
 * Whether the download may go to this address: the two hosts named above and
 * the one Hugging Face keeps large files on. A redirect anywhere else is
 * refused — the press agreed to these.
 */
export function allowedSource(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '') return false;
  return url.hostname === 'huggingface.co' || url.hostname === 'cdn.jsdelivr.net' || url.hostname.endsWith('.cdn.hf.co');
}
