'use strict';
/* global Vosk, pup */
const voiceInput = (() => {
  const modelUrl = 'deskpup://app/models/vosk-model-small-en-in-0.4.tar.gz';
  let modelPromise, active, starting = false, cancelStart = false;

  function getModel() {
    if (!modelPromise) {
      let timer;
      modelPromise = Promise.race([
        Vosk.createModel(modelUrl),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Voice model took too long to load')), 60000); }),
      ]).catch(error => { modelPromise = null; throw error; }).finally(() => clearTimeout(timer));
    }
    return modelPromise;
  }

  async function start({ status, partial, complete, error }) {
    if (active || starting) return;
    starting = true;
    cancelStart = false;
    let stream, context, recognizer;
    try {
      status(modelPromise ? 'starting' : 'loading');
      const [model, words] = await Promise.all([getModel(), pup.voiceWords()]);
      if (cancelStart) return await complete('', true);
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (cancelStart) {
        stream.getTracks().forEach(track => track.stop());
        return await complete('', true);
      }
      context = new AudioContext({ sampleRate: 16000 });
      recognizer = new model.KaldiRecognizer(16000, JSON.stringify(words));
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const frames = [];
      let interim = '', resolveFinal, stopping = false, lastActivity = Date.now(), heard = false;
      const started = lastActivity;
      const transcript = () => [...frames, interim].filter(Boolean).join(' ');
      const update = () => {
        const text = transcript().replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
        if (text) { heard = true; lastActivity = Date.now(); }
        if (!stopping) partial(text);
      };

      recognizer.on('result', ({ result }) => {
        if (result?.text) frames.push(result.text);
        interim = '';
        update();
        resolveFinal?.();
      });
      recognizer.on('partialresult', ({ result }) => {
        const text = result?.partial || '';
        if (text !== interim) { interim = text; update(); }
      });
      processor.onaudioprocess = event => {
        if (stopping) return;
        const samples = event.inputBuffer.getChannelData(0);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        if (Math.sqrt(energy / samples.length) > 0.015) lastActivity = Date.now();
        recognizer.acceptWaveformFloat(new Float32Array(samples), 16000);
      };
      source.connect(processor);
      processor.connect(context.destination);
      const timer = setInterval(() => {
        const now = Date.now();
        if (now - started > 15000 || (heard ? now - lastActivity > 1500 : now - started > 7000)) {
          void stop();
        }
      }, 150);
      active = async cancel => {
        if (stopping) return;
        stopping = true;
        clearInterval(timer);
        source.disconnect();
        processor.disconnect();
        stream.getTracks().forEach(track => track.stop());
        if (!cancel) {
          status('processing');
          await new Promise(resolve => {
            const timeout = setTimeout(resolve, 2000);
            resolveFinal = () => { clearTimeout(timeout); resolve(); };
            try { recognizer.retrieveFinalResult(); } catch { resolveFinal(); }
          });
        }
        void context.close().catch(() => {});
        recognizer.remove();
        try {
          const raw = cancel ? '' : transcript().replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
          const text = raw ? await pup.voiceClean(raw) : '';
          active = null;
          await complete(text, cancel, raw);
        } catch (err) {
          active = null;
          error(err.message);
        }
      };
      status('listening');
    } catch (err) {
      stream?.getTracks().forEach(track => track.stop());
      if (context) void context.close().catch(() => {});
      try { recognizer?.remove(); } catch { /* worker already closed */ }
      active = null;
      if (cancelStart) return await complete('', true);
      const blocked = ['NotAllowedError', 'SecurityError'].includes(err.name);
      const preferences = blocked ? await pup.getSettings().catch(() => null) : null;
      const messages = {
        NotFoundError: 'No microphone found.',
        OverconstrainedError: 'No compatible microphone found.',
      };
      error(blocked ? preferences?.microphoneHelp || 'Check your system microphone permissions.' :
        messages[err.name] || err.message || 'Voice input failed.');
    } finally {
      starting = false;
    }
  }

  async function stop(cancel = false) {
    if (cancel && starting) cancelStart = true;
    await active?.(cancel);
  }
  return { start, stop, get busy() { return !!active || starting; }, get recording() { return !!active; } };
})();
