"""ถอดเสียงในเครื่องด้วย faster-whisper
stdout: JSON ต่อบรรทัด {"seg": {...}} และบรรทัดสุดท้าย {"done": true, "language": ..., "duration": ...}
stderr: PROGRESS <0-100> และข้อความ error (MODEL_ERROR / ERROR)
"""
import argparse, json, sys

ap = argparse.ArgumentParser()
ap.add_argument("--audio", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--language", default="")
ap.add_argument("--download-root", default="")
ap.add_argument("--vad", default="1")
a = ap.parse_args()

try:
    from faster_whisper import WhisperModel
except Exception as e:  # noqa
    print(f"MISSING_PACKAGE: {e}", file=sys.stderr); sys.exit(2)

try:
    kw = {"device": "cpu", "compute_type": "int8"}
    if a.download_root:
        kw["download_root"] = a.download_root
    model = WhisperModel(a.model, **kw)
except Exception as e:  # noqa
    print(f"MODEL_ERROR: {type(e).__name__}: {str(e)[:400]}", file=sys.stderr); sys.exit(3)

try:
    segs, info = model.transcribe(a.audio, language=a.language or None, vad_filter=(a.vad == "1"), beam_size=5, condition_on_previous_text=False)
    dur = max(info.duration or 0.0, 0.001)
    for s in segs:
        print(json.dumps({"seg": {"start": round(s.start, 3), "end": round(s.end, 3), "text": s.text.strip(),
                                  "noSpeechProb": round(float(s.no_speech_prob), 3) if s.no_speech_prob is not None else None,
                                  "avgLogprob": round(float(s.avg_logprob), 3) if s.avg_logprob is not None else None}}, ensure_ascii=False), flush=True)
        print(f"PROGRESS {min(99, int(s.end / dur * 100))}", file=sys.stderr, flush=True)
    print(json.dumps({"done": True, "language": info.language, "languageProbability": round(float(info.language_probability), 3), "duration": info.duration}), flush=True)
except Exception as e:  # noqa
    print(f"ERROR: {type(e).__name__}: {str(e)[:400]}", file=sys.stderr); sys.exit(4)
