"""Open Attendance Face Service -- bind to localhost only.
1:1 biometric matching via OpenCV YuNet+SFace; automatic frontal face match; there is NO validated PAD/liveness.
No image frames persisted by this service.
"""
import os, sys, json, base64, hmac, math
from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
MODEL = ROOT / 'face_models'
DETECT = MODEL / 'face_detection_yunet_2023mar.onnx'
RECOG = MODEL / 'face_recognition_sface_2021dec.onnx'
TOKEN = DATA / 'face_service_token'

try:
    import cv2
    import numpy as np
except ImportError:
    print('Periksa dependensi OpenCV dan NumPy dari instalasi server.', file=sys.stderr)
    raise

if not (DETECT.is_file() and RECOG.is_file()):
    sys.exit('ERROR: Face models missing. Periksa hasil pemasangan model di server.')
if not TOKEN.is_file():
    sys.exit('ERROR: Face token missing. Periksa direktori data dan hasil instalasi.')

AUTH = TOKEN.read_text('ascii').strip()
DETECTOR = cv2.FaceDetectorYN.create(str(DETECT), '', (320, 320), 0.85, 0.3, 5)
RECOGNIZER = cv2.FaceRecognizerSF.create(str(RECOG), '')

def fail(message):
    raise ValueError(message)

def analyze(frame):
    if not isinstance(frame,str) or not frame.startswith('data:image/jpeg;base64,'):
        fail('Frame harus JPEG dari kamera.')
    raw = base64.b64decode(frame.split(',',1)[1], validate=True)
    if not (2000 <= len(raw) <= 450000):
        fail('Ukuran frame tidak valid.')
    img = cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_COLOR)
    if img is None:
        fail('Gambar tidak dapat dibaca.')
    h,w=img.shape[:2]
    if w < 240 or h < 180 or w > 1400 or h > 1400:
        fail('Resolusi kamera tidak sesuai.')
    DETECTOR.setInputSize((w,h))
    _,found=DETECTOR.detect(img)
    if found is None or len(found)!=1:
        fail('Pastikan tepat satu wajah terlihat jelas di kamera.')
    f=found[0]
    if float(f[-1]) < 0.85 or min(float(f[2]),float(f[3])) < 75:
        fail('Wajah terlalu kecil atau tidak jelas. Dekatkan kamera.')
    aligned=RECOGNIZER.alignCrop(img, f)
    v=RECOGNIZER.feature(aligned).flatten().astype(np.float64)
    norm=np.linalg.norm(v)
    if norm < 1e-10 or not np.isfinite(norm):
        fail('Gagal menghitung fitur wajah.')
    v=v/norm
    # Five YuNet landmarks: eyes (4..7), nose (8..9). Normalized asymmetry
    # is a rough head-turn cue, NOT robust anti-spoofing.
    eye_gap=abs(float(f[4]-f[6]))
    if eye_gap < 12: fail('Posisi mata tidak jelas.')
    pose=(float(f[8])-float(f[4]+f[6])/2)/eye_gap
    return v,pose

def process(payload):
    frames=payload.get('frames')
    mode=payload.get('mode')
    if mode not in ('enroll','verify','single-verify') or not isinstance(frames,list):
        fail('Permintaan tidak valid.')
    expected=1 if mode=='single-verify' else 3
    if len(frames)!=expected:
        fail(f'Dibutuhkan {expected} frame kamera.')
    vectors=[];poses=[]
    for f in frames:
        v,pose=analyze(f)
        vectors.append(v);poses.append(pose)
    ref=vectors[0]
    scores=[float(np.dot(ref,v)) for v in vectors]
    if min(scores) < 0.40:
        fail('Ada frame dengan wajah yang tidak konsisten. Ulangi pengambilan.')
    # Auto-scan pilot: only face consistency. NOT proof of liveness; photos/replay may pass.
    if mode in ('verify','single-verify') and max(abs(p) for p in poses) > 0.75:
        fail('Hadapkan wajah lebih lurus ke kamera.')
    avg=np.mean(vectors,axis=0)
    avg=avg/max(float(np.linalg.norm(avg)),1e-9)
    return {'ok':True,'embedding':[round(float(x),7) for x in avg],
            'passive_face_match':mode in ('verify','single-verify'),'min_consistency':round(min(scores),4)}

class Handler(BaseHTTPRequestHandler):
    def log_message(self,format,*args):
        print('FACE-SERVICE',format%args)
    def reply(self,status,body):
        bs=json.dumps(body,ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(bs)))
        self.end_headers()
        self.wfile.write(bs)
    def authorized(self):
        return hmac.compare_digest(self.headers.get('X-Face-Key',''),AUTH)
    def do_GET(self):
        if not self.authorized(): return self.reply(403,{'error':'Forbidden'})
        if self.path=='/health':return self.reply(200,{'ready':True,'engine':'opencv-yunet-sface','challenge':'passive-frontal-pilot-no-pad','expected_frames':3,'version':'6.4.3'})
        return self.reply(404,{'error':'Not found'})
    def do_POST(self):
        if not self.authorized():return self.reply(403,{'error':'Forbidden'})
        if self.path!='/process':return self.reply(404,{'error':'Not found'})
        n=int(self.headers.get('Content-Length','0'))
        if n<1 or n>4_000_000:return self.reply(413,{'error':'Payload terlalu besar'})
        try:
            payload=json.loads(self.rfile.read(n))
            result=process(payload)
            return self.reply(200,result)
        except (ValueError, TypeError, json.JSONDecodeError) as e:
            return self.reply(422,{'error':str(e)[:250]})
        except Exception:
            return self.reply(500,{'error':'Kesalahan internal face service'})

if __name__=='__main__':
    port = int(os.environ.get('OPENATTENDANCE_FACE_PORT', 18765))
    print(f'OPENATTENDANCE Face Service: 127.0.0.1:{port} -- model YuNet + SFace; automatic frontal match, NO certified PAD/liveness.')
    HTTPServer(('127.0.0.1',port),Handler).serve_forever()
