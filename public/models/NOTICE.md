# MediaPipe Hand Landmarker

`hand_landmarker.task` is the unmodified MediaPipe Hand Landmarker (Full), FP16, version 1 from Google. SHA-256: `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`.

The model and the MediaPipe Tasks Vision runtime are distributed under the [Apache License, Version 2.0](./LICENSE.txt).

- [Official model download](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task)
- [Model card and license](https://huggingface.co/litert-community/MediaPipe-HandLandmarker-Full)
- [MediaPipe source](https://github.com/google-ai-edge/mediapipe)

# PaddleOCR

`pp-ocrv5-rec.onnx` is the unmodified PP-OCRv5 mobile recognition model from PaddlePaddle. SHA-256 `da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092`.

`pp-ocrv5-dict.json` is derived from the same archive's `inference.yml`. The ordered `PostProcess.character_dict` is converted to UTF-8 JSON with an initial blank token and a final space token for CTC decoding.

- [Official model archive](https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv5_mobile_rec_onnx_infer.tar)
- [PaddlePaddle model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx) · [Apache License 2.0](./LICENSE.txt)
- The recognition worker runs [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) under the [MIT license](./ONNXRUNTIME-LICENSE.txt).
