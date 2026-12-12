'use strict';
/* global pup, voiceInput */

((root) => {
  function createRoomAssistantPanel({ apply, isBusy }) {
    const $ = id => document.getElementById(id);
    const input = $('assistantInput'), form = $('assistantForm'), panel = $('assistantPanel');
    const mic = $('assistantMic'), cancel = $('assistantCancel'), submit = $('assistantRun');
    const message = $('assistantMessage'), interpreted = $('assistantHeard');
    let running = false, voiceState = '', original = '';
    const listening = () => Boolean(voiceState);

    function feedback(text, tone = '') {
      message.textContent = text;
      message.dataset.tone = tone;
    }

    function reflectVoice(state) {
      voiceState = state;
      panel.dataset.listening = String(state === 'listening');
      mic.textContent = listening() ? 'Stop' : 'Microphone';
      mic.disabled = running || state === 'processing';
      cancel.hidden = !listening() || state === 'processing';
      input.readOnly = listening();
      submit.disabled = listening() || running;
    }

    async function display(inputText, result, external = false) {
      if (!result) return;
      panel.open = true;
      if (external) {
        interpreted.textContent = inputText;
        input.value = '';
      }
      feedback(result.message, result.status);
      await apply(result);
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      const text = input.value.trim();
      if (running || listening() || isBusy() || !text) return;
      interpreted.textContent = text;
      running = true;
      reflectVoice('');
      feedback('Running command…');
      try {
        const result = await pup.roomAssistant(text);
        if (result?.status === 'ok' || result?.status === 'clarify') input.value = '';
        await display(text, result ?? { status: 'error', message: 'That command could not be read.' });
      } catch {
        feedback('The Room Planner assistant could not complete that command.', 'error');
      } finally { running = false; reflectVoice(''); }
    });

    mic.addEventListener('click', async () => {
      if (listening()) { await voiceInput.stop(voiceState !== 'listening'); return; }
      if (running || isBusy() || voiceInput.busy) return;
      original = input.value;
      interpreted.textContent = '';
      await voiceInput.start({
        status(state) {
          reflectVoice(state);
          feedback({
            loading: 'Loading the offline voice model…', starting: 'Starting the microphone…',
            listening: 'Listening…', processing: 'Reading the transcription…',
          }[state]);
        },
        partial(text) { input.value = text; },
        async complete(text, cancelled, raw) {
          reflectVoice('');
          if (cancelled || !(raw || text)?.trim()) {
            input.value = original;
            feedback(cancelled ? 'Recording cancelled.' : 'No speech recognized. Try again or type a command.', cancelled ? '' : 'error');
            return;
          }
          input.value = raw || text;
          const review = await pup.roomAssistant(input.value, true).catch(() => null);
          interpreted.textContent = 'Heard: ' + (review?.transcript ?? input.value);
          feedback('Review or correct the transcription, then choose Run.');
          input.focus();
          input.select();
        },
        error(text) { reflectVoice(''); input.value = original; feedback(text, 'error'); },
      });
    });
    cancel.addEventListener('click', () => void voiceInput.stop(true));
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape' && listening()) { event.preventDefault(); void voiceInput.stop(true); }
    });
    panel.addEventListener('toggle', () => { if (!panel.open && listening()) void voiceInput.stop(true); });
    for (const button of form.querySelectorAll('[data-assistant-example]')) {
      button.addEventListener('click', () => { input.value = button.dataset.assistantExample; input.focus(); });
    }
    pup.onRoomAssistant(({ input: text, result }) => { void display(text, result, true); });
  }

  root.roomAssistant = { createRoomAssistantPanel };
})(globalThis);
