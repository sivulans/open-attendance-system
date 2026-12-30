import hashlib
import json
from pathlib import Path
import sys

MODELS = {
    "face_detection_yunet_2023mar.onnx": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    "face_recognition_sface_2021dec.onnx": "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
}

def sha256(path):
    with Path(path).open('rb') as inp:
        return hashlib.file_digest(inp, 'sha256').hexdigest()

def check(app):
    import cv2
    import numpy
    models = Path(app) / 'face_models'
    for name, expected in MODELS.items():
        if sha256(models / name) != expected:
            raise ValueError('Checksum model tidak cocok: ' + name)
    detector = cv2.FaceDetectorYN.create(str(models / 'face_detection_yunet_2023mar.onnx'), '', (320,320), .85, .3, 5)
    recognizer = cv2.FaceRecognizerSF.create(str(models / 'face_recognition_sface_2021dec.onnx'), '')
    if detector is None or recognizer is None:
        raise RuntimeError('OpenCV belum dapat membuka kedua model wajah.')
    print(json.dumps({'hasil':'MODEL_SIAP','opencv':cv2.__version__,'numpy':numpy.__version__,'kamera':'uji melalui browser perangkat karyawan'}))

if __name__ == '__main__':
    check(sys.argv[1])
