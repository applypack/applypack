# Vendored browser libraries

The one place `src/web/public/` holds code we did not write, served as it came
from npm, byte for byte. docx-preview and JSZip are loaded by the Tailor page's
document pane (`../doc-pane.mjs`) when that pane opens; Transformers.js and the
ONNX Runtime by the worker that hears spoken answers
(`../practice-ears-worker.mjs`), and only once its model is installed.
`src/web/vendor.test.ts` holds each file to the hash below, so an edit or an
upgrade cannot land without this table changing with it.

| File | Package | Version | Licence | SHA-256 |
| --- | --- | --- | --- | --- |
| `docx-preview.min.js` | [docx-preview](https://www.npmjs.com/package/docx-preview) (`dist/docx-preview.min.js`) | 0.4.1 | Apache-2.0 (`LICENSE-docx-preview.txt`) | `c4a133c65a112799e35b143c572dfff9e923a3bf39b5fd3b07a06aa0f8f530c2` |
| `jszip.min.js` | [jszip](https://www.npmjs.com/package/jszip) (`dist/jszip.min.js`) | 3.10.2 | MIT, chosen from MIT or GPLv3 (`LICENSE-jszip.md`) | `7f839b2d4688b845c105ebf5d2f9803075f91ea0fe72bdaac176c3a04dd3d2c1` |
| `transformers.js` | [@huggingface/transformers](https://www.npmjs.com/package/@huggingface/transformers) (`dist/transformers.js`) | 4.4.0 | Apache-2.0 (`LICENSE-transformers.txt`) | `ff40d3336e41e0706e681cfed48932ca8c878b8f8ccdb4787e8db087a1929fda` |
| `ort-wasm-simd-threaded.asyncify.mjs` | [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web) (`dist/ort-wasm-simd-threaded.asyncify.mjs`) | 1.31.1 | MIT (`LICENSE-onnxruntime.txt`) | `59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302` |

docx-preview reads a `.docx` and draws it as HTML: pages, tables, tab stops,
formulas, the document's own fonts and colours. It needs JSZip on
`window.JSZip`, which is why the UMD builds are used and loaded in that order.
JSZip is the same version the server already depends on (`package.json`).

Transformers.js runs the speech model and ONNX Runtime is what it runs on. Its
WebAssembly half (29 MB) is not here: it is downloaded with the model, from the
same release (`src/practice/speech-pack.ts`), so the two change together. The
library can fetch models by itself; the worker switches that off, and the
worker's own policy lets it reach this dashboard and nothing else (ADR 0071).

To upgrade: `npm pack docx-preview@<version>`, copy `package/dist/docx-preview.min.js`
here, and update the version and the hash in this table and in the test.
