# Articulate | Sources and version pins

## Runtime, models and data

| Component | Upstream | Notes |
| --- | --- | --- |
| Windows speech CLI, VAD tool and DLLs | [whisper.cpp b5907](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) | CPU subset. Original ZIP SHA-256 ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b. |
| English base model | [ggml-base.en.bin](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin) | 147964211 bytes. Upstream SHA-1 137c40403d78fd54d454da0f9bd998f78703390c. |
| Voice activity detection | [Silero v6.2.0](https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin) | SHA-256 2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987. |
| Body landmarks | [Google MediaPipe Lite float16 v1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) | Local task file. |
| JFK speech excerpt | [whisper.cpp sample](https://github.com/ggml-org/whisper.cpp/blob/5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec/samples/jfk.wav) | Short transcription fixture. |

## Development references


See the separate toolkit for the reference projects and inactive skill guides. The npm dependency versions, source URLs and integrity values are in desktop/package-lock.json. SHA256.json records the original file hashes for detecting transfer errors. It is local to this archive and is not a publisher signature. Check upstream licenses and model terms before distributing a finished product.
