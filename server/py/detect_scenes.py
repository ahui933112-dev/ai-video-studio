#!/usr/bin/env python3
"""ตรวจจับจุดตัดฉากด้วย PySceneDetect. พิมพ์ JSON ผลลัพธ์ทาง stdout และ progress ทาง stderr (PROGRESS <0-100>)"""
import argparse, json, sys

ap = argparse.ArgumentParser()
ap.add_argument('--input', required=True)
ap.add_argument('--start', type=float, default=0.0)
ap.add_argument('--end', type=float, required=True)
ap.add_argument('--threshold', type=float, default=27.0)
ap.add_argument('--min-scene-len', type=float, default=0.5)
ap.add_argument('--detector', choices=['content', 'adaptive'], default='content')
a = ap.parse_args()

from scenedetect import open_video, SceneManager
from scenedetect.detectors import ContentDetector, AdaptiveDetector

video = open_video(a.input)
fps = float(video.frame_rate)
min_len = max(1, int(round(a.min_scene_len * fps)))
sm = SceneManager()
if a.detector == 'adaptive':
    sm.add_detector(AdaptiveDetector(adaptive_threshold=a.threshold, min_scene_len=min_len))
else:
    sm.add_detector(ContentDetector(threshold=a.threshold, min_scene_len=min_len))

if a.start > 0:
    video.seek(a.start)
total = max(1, int(round((a.end - a.start) * fps)))
state = {'n': 0, 'last': -1}

def cb(img, frame_num):
    state['n'] += 1
    pct = min(99, int(state['n'] * 100 / total))
    if pct != state['last']:
        state['last'] = pct
        print(f'PROGRESS {pct}', file=sys.stderr, flush=True)

sm.detect_scenes(video=video, end_time=a.end, callback=cb, show_progress=False)
cuts = [round(float(c.get_seconds()), 4) for c in sm.get_cut_list()]
cuts = [c for c in cuts if a.start < c < a.end]
print(json.dumps({'fps': fps, 'cuts': cuts, 'detector': a.detector}))
