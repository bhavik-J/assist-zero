# Speech files

These files run speech recognition and the app's voice in the student's browser. None of them talks to a server.

| File | What it is | Source | Licence |
|---|---|---|---|
| `tinyasr.wasm.gz`, `tinyasr-relaxed.wasm.gz`, `asr-en.tzf.gz` | tinyasr recogniser and its `en-ru-uk` model (used for English only) | [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr), commit `c2e03f2` | Apache-2.0; trained on YODAS v3 (CC BY 3.0) |
| `vad.onnx.gz` | Silero voice activity detector | [snakers4/silero-vad](https://github.com/snakers4/silero-vad), copy from tinyasr | MIT |
| `voice-en.onnx.gz`, `voice-en.json` | Piper voice "Cori" (en_GB, medium, int8) | [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices), int8 copy from [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models) | Public domain |
| `ort.wasm.gz` | ONNX Runtime Web, same version as the npm package | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) | MIT |

The voice also uses the npm package `phonemizer`, which contains [eSpeak NG](https://github.com/espeak-ng/espeak-ng) (GPL-3.0).

Hosted sites fetch these files from this repository on GitHub, and from their own copy if that fails. After changing a
file here, update its fingerprint and the commit in `src/voice/files.ts`. A test checks the fingerprints.
