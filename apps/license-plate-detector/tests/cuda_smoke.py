r"""Run with: uv run --extra cuda python tests\cuda_smoke.py"""

from pathlib import Path

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]

if __name__ == "__main__":
    assert torch.cuda.is_available(), "CUDA unavailable; install the cuda extra and NVIDIA driver"
    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    for filename in ("LP_detector_nano_61.pt", "LP_ocr_nano_62.pt"):
        model = torch.hub.load(
            str(ROOT / "yolov5"),
            "custom",
            path=str(ROOT / "model" / filename),
            source="local",
            device="0",
        )
        model.eval()
        assert next(model.parameters()).device == torch.device("cuda:0")
        with torch.inference_mode():
            result = model(frame, size=640)
        torch.cuda.synchronize()
        assert result.xyxy[0].shape[1] == 6
        print(f"{filename}: inference passed on {torch.cuda.get_device_name(0)}")
        del model
