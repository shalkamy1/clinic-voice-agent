'use client';

import { useSyncExternalStore } from 'react';

/** Browsers block sound until the visitor clicks, so it only starts from `turnSoundOn`. */
let audio: AudioContext | undefined;
const listeners = new Set<() => void>();
const isOn = () => audio?.state === 'running';

export function chime(): void {
  if (!audio || !isOn()) return;
  for (const [index, frequency] of [784, 622, 784].entries()) {
    const start = audio.currentTime + index * 0.28;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.25, start + 0.02);
    volume.gain.linearRampToValueAtTime(0, start + 0.24);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.25);
  }
}

/** Plays the sound once, so the person knows what to listen for. */
export async function turnSoundOn(): Promise<void> {
  if (!audio) {
    audio = new AudioContext();
    audio.onstatechange = () => listeners.forEach((listener) => listener());
  }
  await audio.resume();
  chime();
}

export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isOn,
    () => false,
  );
}
