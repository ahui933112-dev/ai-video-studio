// MOCK AI SERVER — ใช้เพื่อทดสอบระบบเท่านั้น (ไม่ใช่ส่วนของผลิตภัณฑ์)
// จำลอง API 3 รูปแบบ: OpenAI-compatible (/free/v1, /paid/v1), Ollama (/ollama), Gemini (/gemini/v1beta)
// คำตอบเป็น JSON คงที่ที่สร้างจาก prompt (ไม่ได้ดูภาพจริง) ใช้ตรวจ pipeline: parsing, cache, quota, fallback, continuity
import http from 'node:http';

const KEY = 'test-key-1234567890';
const stats = { free: 0, paid: 0, ollama: 0, gemini: 0, asr: 0, asrPaid: 0, keysSeen: [] };
const F = (t, b = 'observed') => ({ text: t, basis: b });

function answer(prompt, images) {
  if (prompt.includes('Analyze this single video frame')) {
    return {
      mainSubject: F('test pattern'), background: F('colorful bars'), environment: F('abstract'), lighting: F('flat'), shadows: F('', 'unknown'),
      colors: F('multi-color'), composition: F('centered'), cameraAngle: F('eye level', 'inferred'), cameraMovement: F('pan left', 'inferred'),
      visualStyle: F('synthetic'), motionChanges: F('moving', 'inferred'),
      objects: [{ name: 'pattern', description: 'moving test pattern', basis: 'observed' }],
      characters: [{ label: 'none', face: '', hair: '', clothing: '', body: '', accessories: '', expression: '', position: '', action: '', basis: 'unknown' }].slice(1),
    };
  }
  const known = [...prompt.matchAll(/^- (C\d+) "/gm)].map((m) => m[1]);
  const knownO = [...prompt.matchAll(/^- (O\d+) "/gm)].map((m) => m[1]);
  return {
    description: F(`scene with ${images} frame(s)`), characterActions: F('person waves', 'inferred'), cameraAngle: F('wide'), cameraMovement: F('static', 'inferred'),
    lighting: F('even'), colorGrading: F('neutral'), background: F('bars'), environment: F('studio'), visualStyle: F('synthetic'),
    characters: [{ ref: known[0] ?? null, name: null, face: 'round face', hairStyle: 'short', hairColor: 'black', clothing: 'red jacket', body: 'average', accessories: 'glasses', personalityEvidence: '', position: 'center', action: 'waving', expression: 'smiling', basis: 'observed' }],
    objects: [{ ref: knownO[0] ?? null, name: 'cup', description: 'white cup', action: 'static', basis: 'observed' }],
  };
}

function reply(kind, model, prompt, images) {
  if (model.includes('bad-json')) return 'sorry I cannot produce json';
  const body = JSON.stringify(answer(prompt, images));
  return model.includes('fenced') ? '```json\n' + body + '\n```' : body;
}

http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const send = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    const url = req.url.split('?')[0];
    if (url === '/_stats') return send(200, stats);
    if (url === '/_reset') { for (const k of ['free', 'paid', 'ollama', 'gemini', 'asr', 'asrPaid']) stats[k] = 0; delete stats.improve; return send(200, {}); }
    let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { /* */ }
    const auth = req.headers['authorization'] ?? req.headers['x-goog-api-key'] ?? '';
    const authed = String(auth).includes(KEY);
    stats.keysSeen.push(String(auth).slice(0, 4));

    // ---- OpenAI-compatible ----
    const m = url.match(/^\/(free|paid)\/v1(\/.*)$/);
    if (m) {
      const tier = m[1];
      if (!authed) return send(401, { error: { message: `Invalid API key provided: ${String(auth).replace('Bearer ', '')}` } });
      if (m[2] === '/models') return send(200, { data: [{ id: 'vision-ok' }, { id: 'limited-model' }, { id: 'bad-json' }, { id: 'fenced' }, { id: 'drop-ref' }] });
      if (m[2] === '/audio/transcriptions') {
        // จำลอง Whisper API: ตอบ segment คงที่ (ไม่ได้ฟังเสียงจริง) ใช้ตรวจ pipeline เท่านั้น
        const model = (raw.match(/name="model"\r\n\r\n([^\r]+)/) ?? [])[1] ?? '';
        if (tier === 'paid') stats.asrPaid++; else stats.asr++;
        if (model.includes('limited')) return send(429, { error: { message: 'rate limit exceeded' } }, { 'retry-after': '1' });
        return send(200, { language: 'english', duration: 12, text: 'hello from mock second line', segments: [
          { start: 0.5, end: 2.0, text: ' hello from mock', no_speech_prob: 0.01 },
          { start: 3.0, end: 3.8, text: ' second line', no_speech_prob: 0.02 },
          { start: 5.0, end: 6.0, text: ' ghost text in silence', no_speech_prob: 0.97 },
        ] });
      }
      if (m[2] === '/chat/completions') {
        stats[tier]++;
        const model = body.model;
        if (model.includes('limited')) return send(429, { error: { message: 'rate limit exceeded' } }, { 'retry-after': '1' });
        const sysTxt = JSON.stringify(body.messages.filter((x) => x.role === 'system'));
        if (sysTxt.includes('prompt editor for AI video generators')) {
          stats[tier]++; stats.improve = (stats.improve ?? 0) + 1;
          const ut = body.messages.find((x) => x.role === 'user').content;
          const utxt = typeof ut === 'string' ? ut : ut.find((c) => c.type === 'text').text;
          const orig = (utxt.match(/Original prompt:\n\"\"\"\n([\s\S]*?)\n\"\"\"/) ?? [])[1] ?? '';
          let out;
          if (sysTxt.includes('\\"issues\\"')) out = { issues: [{ area: 'camera', problem: 'camera movement is vague', suggestion: 'state pan/tilt/dolly explicitly' }], missing: ['shadows'] };
          else {
            let improved = orig + ' The camera holds steady throughout.';
            if (model === 'drop-ref') improved = orig.replace(/C1/g, 'someone').replace(/"[^"]+"/g, 'said something') + ' Brand new character O9 appears.';
            out = { improved, changes: [{ area: 'camera', description: 'made camera behaviour explicit' }], missing: ['shadows'] };
          }
          return send(200, { choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 200, completion_tokens: 80 } });
        }
        const user = body.messages.find((x) => x.role === 'user').content;
        const prompt = user.find((c) => c.type === 'text').text, images = user.filter((c) => c.type === 'image_url').length;
        return send(200, { choices: [{ message: { content: reply('o', model, prompt, images) } }], usage: { prompt_tokens: 100 * (images + 1), completion_tokens: 50 } }, { 'x-ratelimit-remaining-requests': '99' });
      }
    }
    // ---- Ollama ----
    if (url === '/ollama/api/tags') return send(200, { models: [{ name: 'llava:latest' }, { name: 'llama3.2-vision:latest' }] });
    if (url === '/ollama/api/chat') {
      stats.ollama++;
      const user = body.messages.find((x) => x.role === 'user');
      return send(200, { message: { role: 'assistant', content: reply('l', body.model, user.content, (user.images ?? []).length) }, prompt_eval_count: 80, eval_count: 40 });
    }
    // ---- Gemini ----
    if (url.startsWith('/gemini/v1beta')) {
      if (!authed) return send(403, { error: { message: 'API key not valid' } });
      if (url === '/gemini/v1beta/models') return send(200, { models: [{ name: 'models/gemini-mock', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] });
      const mm = url.match(/models\/([^:]+):generateContent/);
      if (mm) {
        stats.gemini++;
        const parts = body.contents[0].parts;
        return send(200, { candidates: [{ content: { parts: [{ text: reply('g', mm[1], parts.find((p) => p.text).text, parts.filter((p) => p.inline_data).length) }] } }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60 } });
      }
    }
    send(404, { error: { message: 'not found ' + url } });
  });
}).listen(9911, '127.0.0.1', () => console.log('mock-ai on :9911'));
