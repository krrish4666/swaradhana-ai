let sharedCtx: AudioContext | null = null;

/** Play a clean short reference tone at `hz` using Web Audio API. */
export function playReferenceTone(hz: number, durationS = 0.65): void {
  if (!Number.isFinite(hz) || hz <= 0) return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }

  const now = sharedCtx.currentTime;
  const gain = sharedCtx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.16, now + durationS * 0.75);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationS);
  gain.connect(sharedCtx.destination);

  const osc1 = sharedCtx.createOscillator();
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(hz, now);
  osc1.connect(gain);
  osc1.start(now);
  osc1.stop(now + durationS + 0.02);

  // Subtle second harmonic for clearer pitch perception on laptop speakers
  const harmGain = sharedCtx.createGain();
  harmGain.gain.value = 0.22;
  harmGain.connect(gain);

  const osc2 = sharedCtx.createOscillator();
  osc2.type = "triangle";
  osc2.frequency.setValueAtTime(hz * 2, now);
  osc2.connect(harmGain);
  osc2.start(now);
  osc2.stop(now + durationS + 0.02);
}
