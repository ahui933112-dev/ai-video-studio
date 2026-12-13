#!/usr/bin/env python3
"""เทียบวิดีโอที่สร้างใหม่กับต้นฉบับแบบรายฉาก ด้วย OpenCV (เมตริกระดับพิกเซล/สถิติภาพ ไม่ใช่การเข้าใจเนื้อหา)
stdout = JSON ผลลัพธ์, stderr = PROGRESS <0-100>
"""
import argparse, json, os, subprocess, sys, tempfile, wave
import cv2
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('--orig', required=True); ap.add_argument('--rec', required=True)
ap.add_argument('--scenes', required=True)      # JSON file: [{id, idx, start, end}]
ap.add_argument('--out', required=True)          # โฟลเดอร์เก็บภาพเทียบ
ap.add_argument('--samples', type=int, default=5)
ap.add_argument('--offset', type=float, default=0.0)  # วินาทีที่วิดีโอใหม่เริ่มช้ากว่า (+) / เร็วกว่า (-) ต้นฉบับ
ap.add_argument('--ffmpeg', default='ffmpeg')
ap.add_argument('--orig-audio', type=int, default=0); ap.add_argument('--rec-audio', type=int, default=0)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
scenes = json.load(open(a.scenes))

def progress(p): print(f'PROGRESS {int(p)}', file=sys.stderr, flush=True)

co, cr = cv2.VideoCapture(a.orig), cv2.VideoCapture(a.rec)
if not co.isOpened() or not cr.isOpened():
    print('เปิดวิดีโอไม่ได้', file=sys.stderr); sys.exit(2)
def dur(c):
    n, f = c.get(cv2.CAP_PROP_FRAME_COUNT), c.get(cv2.CAP_PROP_FPS)
    return (n / f) if f and n > 0 else 0.0
dur_o, dur_r = dur(co), dur(cr)
if dur_o <= 0 or dur_r <= 0:
    print('อ่านความยาววิดีโอไม่ได้', file=sys.stderr); sys.exit(2)
ratio = dur_r / dur_o

def grab(cap, t):
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, t) * 1000.0)
    ok, fr = cap.read()
    return fr if ok else None

W, H = 320, 180
def fit(img, ar):  # ตัดกลางภาพให้สัดส่วนเท่าต้นฉบับ (cover) แล้วย่อ
    h, w = img.shape[:2]; cur = w / h
    if cur > ar * 1.01: nw = int(h * ar); x = (w - nw) // 2; img = img[:, x:x + nw]
    elif cur < ar / 1.01: nh = int(w / ar); y = (h - nh) // 2; img = img[y:y + nh, :]
    return cv2.resize(img, (W, H), interpolation=cv2.INTER_AREA)

def norm(g):  # ปรับความสว่าง/คอนทราสต์ให้เท่ากันก่อนเทียบโครงสร้าง (แสงมีมิติของตัวเอง)
    g = g.astype(np.float64); sd = g.std()
    return np.clip((g - g.mean()) / (sd if sd > 1e-6 else 1.0) * 40 + 128, 0, 255)

def ssim(a_, b_):
    a_, b_ = norm(a_), norm(b_)
    a_, b_ = a_.astype(np.float64), b_.astype(np.float64)
    C1, C2 = 6.5025, 58.5225
    k = (11, 11)
    mu1, mu2 = cv2.GaussianBlur(a_, k, 1.5), cv2.GaussianBlur(b_, k, 1.5)
    s11 = cv2.GaussianBlur(a_ * a_, k, 1.5) - mu1 ** 2; s22 = cv2.GaussianBlur(b_ * b_, k, 1.5) - mu2 ** 2; s12 = cv2.GaussianBlur(a_ * b_, k, 1.5) - mu1 * mu2
    m = ((2 * mu1 * mu2 + C1) * (2 * s12 + C2)) / ((mu1 ** 2 + mu2 ** 2 + C1) * (s11 + s22 + C2))
    return float(np.clip(m.mean(), 0, 1))

def corr01(x, y):
    x, y = x.ravel().astype(np.float64), y.ravel().astype(np.float64)
    if x.std() < 1e-6 or y.std() < 1e-6:
        return float(max(0.0, 1 - abs(x.mean() - y.mean()) / 255.0))
    return float(np.clip((np.corrcoef(x, y)[0, 1] + 1) / 2, 0, 1))

def hist_sim(a_, b_):
    h = []
    for im in (a_, b_):
        hh = cv2.calcHist([cv2.cvtColor(im, cv2.COLOR_BGR2HSV)], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256])
        h.append(cv2.normalize(hh, hh).flatten())
    return float(max(0.0, cv2.compareHist(h[0], h[1], cv2.HISTCMP_CORREL)))

def stats(im):
    lab = cv2.cvtColor(im, cv2.COLOR_BGR2LAB).astype(np.float64)
    hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV).astype(np.float64)
    L = lab[:, :, 0] * 100 / 255.0
    grid = cv2.resize(L, (3, 3), interpolation=cv2.INTER_AREA)
    return {
        'lab': [float(lab[:, :, 0].mean() * 100 / 255), float(lab[:, :, 1].mean() - 128), float(lab[:, :, 2].mean() - 128)],
        'L': float(L.mean()), 'contrast': float(L.std()), 'sat': float(hsv[:, :, 1].mean() / 255 * 100),
        'warm': float((im[:, :, 2].astype(np.float64) - im[:, :, 0].astype(np.float64)).mean()),  # R-B
        'grid': grid,
    }

def pair_metrics(fo, fr, ar):
    o, r = fit(fo, ar), fit(fr, ar)
    go, gr = cv2.cvtColor(o, cv2.COLOR_BGR2GRAY), cv2.cvtColor(r, cv2.COLOR_BGR2GRAY)
    so, sr = stats(o), stats(r)
    de = float(np.linalg.norm(np.array(so['lab']) - np.array(sr['lab'])))
    hs = hist_sim(o, r)
    return {
        'ssim': ssim(cv2.resize(go, (160, 90)), cv2.resize(gr, (160, 90))),
        'layout': corr01(cv2.resize(go, (16, 9), interpolation=cv2.INTER_AREA), cv2.resize(gr, (16, 9), interpolation=cv2.INTER_AREA)),
        'hist': hs, 'deltaE': de, 'colorScore': float(max(0.0, 1 - de / 50.0)),
        'lightGrid': float(max(0.0, 1 - np.abs(so['grid'] - sr['grid']).mean() / 50.0)),
        'contrastScore': float(max(0.0, 1 - abs(so['contrast'] - sr['contrast']) / 40.0)),
        'o': so, 'r': sr,
    }, o, r

def motion(cap, t0, t1, shift, ar, n=4, step=0.2):
    """พลังงานการเคลื่อนไหว + การเลื่อนภาพทั้งเฟรมโดยประมาณ (phase correlation) ภายในฉาก"""
    span = t1 - t0
    if span < step * 2: return None
    start = t0 + max(0.0, (span - step * n) / 2)
    prev, mags, dxs, dys = None, [], [], []
    for i in range(n + 1):
        fr = grab(cap, start + i * step + shift)
        if fr is None: continue
        g = cv2.cvtColor(fit(fr, ar), cv2.COLOR_BGR2GRAY)
        g = cv2.resize(g, (160, 90)).astype(np.float32)
        if prev is not None:
            mags.append(float(np.abs(g - prev).mean()))
            (dx, dy), resp = cv2.phaseCorrelate(prev, g)
            if resp > 0.05: dxs.append(dx / 160.0); dys.append(dy / 90.0)
        prev = g
    if not mags: return None
    dx = float(np.mean(dxs)) if dxs else 0.0; dy = float(np.mean(dys)) if dys else 0.0
    return {'energy': float(np.mean(mags)), 'dx': dx, 'dy': dy}

def cam_label(m):
    if m is None: return None
    if m['energy'] < 1.0: return 'static'
    mag = (m['dx'] ** 2 + m['dy'] ** 2) ** 0.5
    if mag < 0.004: return 'static_or_subject_motion'
    return ('pan_right' if m['dx'] > 0 else 'pan_left') if abs(m['dx']) >= abs(m['dy']) else ('tilt_down' if m['dy'] > 0 else 'tilt_up')

# ---------- เสียง: โครงความดัง (RMS envelope) ไม่ใช่เนื้อหาเสียง ----------
def envelope(path):
    tmp = tempfile.NamedTemporaryFile(suffix='.wav', delete=False); tmp.close()
    try:
        subprocess.run([a.ffmpeg, '-v', 'error', '-y', '-i', path, '-vn', '-ac', '1', '-ar', '8000', '-f', 'wav', tmp.name], check=True, timeout=1800)
        with wave.open(tmp.name) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768.0
        hop = 2000  # 0.25 วินาที
        n = len(x) // hop
        return np.sqrt((x[:n * hop].reshape(n, hop) ** 2).mean(axis=1) + 1e-12), 0.25
    finally:
        os.unlink(tmp.name)
env_o = env_r = None
if a.orig_audio and a.rec_audio:
    try: env_o, hop = envelope(a.orig); env_r, _ = envelope(a.rec)
    except Exception as e: print(f'AUDIO_ERR {e}', file=sys.stderr)
def env_slice(env, t0, t1, k=24):
    i0, i1 = int(t0 / 0.25), max(int(t0 / 0.25) + 2, int(t1 / 0.25))
    seg = env[max(0, i0):i1]
    if len(seg) < 2: return None
    return np.interp(np.linspace(0, len(seg) - 1, k), np.arange(len(seg)), seg)
def db(x): return 20 * np.log10(np.maximum(x, 1e-5))

ar = None
fo0 = grab(co, 0.0)
if fo0 is None: print('อ่านเฟรมต้นฉบับไม่ได้', file=sys.stderr); sys.exit(2)
ar = fo0.shape[1] / fo0.shape[0]
fr0 = grab(cr, 0.0)
rec_ar = (fr0.shape[1] / fr0.shape[0]) if fr0 is not None else ar

out = []
for si, sc in enumerate(scenes):
    s, e = float(sc['start']), float(sc['end'])
    K = max(1, a.samples); pairs = []; imgs = []
    for k in range(K):
        t = s + (e - s) * (k + 0.5) / K
        tr = t * ratio + a.offset
        fo, fr = grab(co, t), grab(cr, min(max(0.0, tr), dur_r - 0.05))
        if fo is None or fr is None: continue
        m, o, r = pair_metrics(fo, fr, ar); pairs.append(m); imgs.append((o, r, t, tr))
    if not pairs:
        out.append({'sceneId': sc['id'], 'idx': sc['idx'], 'error': 'อ่านเฟรมจากวิดีโอไม่ได้ในช่วงนี้'}); continue
    mean = lambda key: float(np.mean([p[key] for p in pairs]))
    mid = imgs[len(imgs) // 2]
    diff = cv2.applyColorMap(np.clip(cv2.absdiff(mid[0], mid[1]).mean(axis=2) * 2.5, 0, 255).astype(np.uint8), cv2.COLORMAP_INFERNO)
    cv2.imwrite(os.path.join(a.out, f"s{sc['idx']}.jpg"), np.hstack([mid[0], mid[1], diff]), [cv2.IMWRITE_JPEG_QUALITY, 82])
    mo = motion(co, s, e, 0.0, ar); mr = motion(cr, s * ratio + a.offset, e * ratio + a.offset, 0.0, ar)
    rec = {
        'sceneId': sc['id'], 'idx': sc['idx'], 'start': s, 'end': e, 'recStart': s * ratio + a.offset, 'recEnd': e * ratio + a.offset, 'samples': len(pairs),
        'ssim': mean('ssim'), 'layout': mean('layout'), 'hist': mean('hist'), 'deltaE': mean('deltaE'), 'colorScore': mean('colorScore'),
        'lightGrid': mean('lightGrid'), 'contrastScore': mean('contrastScore'),
        'orig': {k: float(np.mean([p['o'][k] for p in pairs])) for k in ('L', 'contrast', 'sat', 'warm')},
        'rec': {k: float(np.mean([p['r'][k] for p in pairs])) for k in ('L', 'contrast', 'sat', 'warm')},
        'motion': None, 'camera': None, 'audio': None,
    }
    if mo and mr:
        hi, lo = max(mo['energy'], mr['energy']), min(mo['energy'], mr['energy'])
        mscore = 1.0 if hi < 1.0 else lo / hi
        rec['motion'] = {'orig': mo['energy'], 'rec': mr['energy'], 'score': float(mscore)}
        lo_, lr_ = cam_label(mo), cam_label(mr)
        mag_o, mag_r = (mo['dx'] ** 2 + mo['dy'] ** 2) ** 0.5, (mr['dx'] ** 2 + mr['dy'] ** 2) ** 0.5
        if lo_ in ('static', 'static_or_subject_motion') and lr_ in ('static', 'static_or_subject_motion'): cs = 1.0
        elif lo_ in ('static', 'static_or_subject_motion') or lr_ in ('static', 'static_or_subject_motion'): cs = 0.3
        else:
            cos = (mo['dx'] * mr['dx'] + mo['dy'] * mr['dy']) / (mag_o * mag_r + 1e-9)
            cs = float(np.clip((cos + 1) / 2, 0, 1) * (min(mag_o, mag_r) / max(mag_o, mag_r, 1e-9)) ** 0.5)
        rec['camera'] = {'orig': lo_, 'rec': lr_, 'score': float(cs)}
    if env_o is not None and env_r is not None:
        eo, er = env_slice(env_o, s, e), env_slice(env_r, s * ratio + a.offset, e * ratio + a.offset)
        if eo is not None and er is not None:
            qo, qr = float(db(eo).mean()), float(db(er).mean())
            silent_o, silent_r = qo < -60, qr < -60
            if silent_o and silent_r: sc_ = 1.0
            elif silent_o != silent_r: sc_ = 0.0
            else: sc_ = float(0.7 * corr01(eo, er) + 0.3 * max(0.0, 1 - abs(qo - qr) / 20.0))
            rec['audio'] = {'origDb': qo, 'recDb': qr, 'score': sc_}
    out.append(rec)
    progress((si + 1) * 100 / len(scenes))

print(json.dumps({'durOrig': dur_o, 'durRec': dur_r, 'ratio': ratio, 'origAspect': ar, 'recAspect': rec_ar, 'scenes': out, 'cv2': cv2.__version__}))
