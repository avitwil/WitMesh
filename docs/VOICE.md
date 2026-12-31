# The voice conversation

WitMesh's voice conversation is a copy of WitBox's (`web/voice.js`, `tts/blue_server.py` there), run on this computer.

## How a turn goes (ui/voice.js)

1. You talk. One second of silence ends your turn; turning it into text (core/voice.mjs, whisper.cpp) starts already
   during that silence.
2. The agent answers aloud, a sentence at a time, while the answer is still being written. Each sentence's audio is
   prepared the moment the sentence exists, so sentences follow one another without gaps.
3. While the agent thinks or talks the microphone is not listened to. Tapping the face cuts the agent off and gives
   the turn back to you. When it waits for an approval it listens for a spoken yes / no.
4. When it finished talking it listens again by itself.

## The voices (core/tts.mjs, core/tts_server.py)

WitBox's BlueTTS voices, Hebrew and English: **Jonathan** (the default) and **Shira**; chosen in Settings › General.
A worker in Python is started when a conversation opens and kept loaded; it listens on 127.0.0.1 only, under a path
that is a secret of the run. Where the voices are not installed, the computer's own voice reads.

The folder (`tts/` in an installed WitMesh, `vendor/tts/` in the source tree):

    bundle/onnx/        duration_predictor_style, text_encoder, vector_estimator.int8, vocoder, stats, uncond, tts.json, vocab.json
    bundle/frontend/    renikud/model.onnx (Hebrew pronunciation), polyg2p_data/en.* (English)
    bundle/voices/      jonathan.json, shira.json
    py/                 Python 3.14 (Windows: install/windows/voice.sh; packages at the versions in voice.pins)

The bundle is WitBox's (BlueV3-onnx at the revision its install.sh names) with one change, to keep the installer
small: the Hebrew pronunciation model is stored with 8-bit weights (1.23 GB → 318 MB), made with

    onnxruntime.quantization.quantize_dynamic(model, out, weight_type=QInt8, op_types_to_quantize=['MatMul', 'Gemm'])

after clearing the model's `value_info`. On 16 test sentences it gave the same pronunciation as the original in 14;
the two differences were one vowel each.
