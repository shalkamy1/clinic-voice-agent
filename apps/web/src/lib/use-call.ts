'use client';

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { CallSummary } from '@/api/types';
import { CallSound, type Microphone } from './call-sound';

export type CallKind = 'voice' | 'chat';
export type Turn = 'listening' | 'thinking' | 'speaking';

export type Trouble =
  | 'offline'
  | 'cut'
  | 'microphone_refused'
  | 'no_microphone'
  | 'busy'
  | 'no_session'
  | 'api_down'
  | 'no_hearing'
  | 'visitor_limit_reached'
  | 'daily_limit_reached'
  | 'other';

export interface Said {
  id: number;
  by: 'patient' | 'reception';
  text: string;
  /** It could not be read aloud. */
  silent?: boolean;
}

// A person who speaks near a working microphone is far above this, from 0 to 1.
const VOICE_LEVEL = 0.01;
const NO_VOICE_MS = 5000;

/** What services/ai/src/clinic_ai/voice_server.py sends. */
type Told =
  | { type: 'ready'; callId: string; seconds: number }
  | { type: 'say'; id?: number; text: string }
  | { type: 'said'; id: number }
  | { type: 'unspoken'; id: number }
  | { type: 'stop'; again?: boolean }
  | { type: 'heard'; text: string }
  | { type: 'refused'; code: string; resetsAt?: string | null }
  | { type: 'ended'; callId: string; saved: boolean; result?: CallSummary['result'] };

export interface Call {
  phase: 'idle' | 'opening' | 'live' | 'closing' | 'over';
  kind: CallKind;
  turn: Turn;
  lines: Said[];
  /** `performance.now()` when the time of the call runs out */
  endsAt: number;
  trouble: { code: Trouble; resetsAt?: string } | null;
  ended: { callId: string; result: CallSummary['result'] } | null;
  microphones: Microphone[];
  microphone: string;
  /** Nothing comes from the microphone, or the one just chosen did not open. */
  microphoneTrouble: 'quiet' | 'failed' | null;
}

const NOTHING: Call = {
  phase: 'idle',
  kind: 'voice',
  turn: 'listening',
  lines: [],
  endsAt: 0,
  trouble: null,
  ended: null,
  microphones: [],
  microphone: '',
  microphoneTrouble: null,
};

const KNOWN: ReadonlySet<string> = new Set<Trouble>([
  'busy', 'no_session', 'api_down', 'no_hearing', 'visitor_limit_reached', 'daily_limit_reached',
]);

const address = (kind: CallKind) =>
  `${process.env.NEXT_PUBLIC_VOICE_URL ?? `ws://${window.location.hostname}:3102`}/${kind}`;

export function useCall(level: RefObject<HTMLElement | null>) {
  const [call, setCall] = useState<Call>(NOTHING);
  const socket = useRef<WebSocket | null>(null);
  const sound = useRef<CallSound | null>(null);
  // Changes with each call, so that an old one cannot write into the new one.
  const run = useRef(0);
  // `performance.now()` since when the patient could speak and nothing was heard. Infinity: not their turn.
  const quietSince = useRef(Infinity);

  const letGo = useCallback(() => {
    run.current++;
    sound.current?.close();
    socket.current?.close();
    sound.current = socket.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);

  const start = async (kind: CallKind) => {
    letGo();
    const mine = run.current;
    quietSince.current = Infinity;
    setCall({ ...NOTHING, kind, phase: 'opening' });
    const change = (next: (old: Call) => Partial<Call>) => {
      if (mine === run.current) setCall((old) => ({ ...old, ...next(old) }));
    };
    const fail = (code: Trouble, resetsAt?: string | null) => {
      change(() => ({ phase: 'over', trouble: { code, ...(resetsAt ? { resetsAt } : {}) } }));
      if (mine === run.current) letGo();
    };

    if (kind === 'voice') {
      try {
        const opened = await CallSound.open((piece, loudness) => {
          const now = socket.current;
          if (now?.readyState === WebSocket.OPEN) now.send(piece);
          level.current?.style.setProperty('transform', `scaleX(${Math.min(1, loudness * 8)})`);
          const time = performance.now();
          if (loudness >= VOICE_LEVEL) {
            if (quietSince.current === -Infinity) change(() => ({ microphoneTrouble: null }));
            if (quietSince.current !== Infinity) quietSince.current = time;
          } else if (quietSince.current !== -Infinity && time - quietSince.current > NO_VOICE_MS) {
            quietSince.current = -Infinity; // said once
            change(() => ({ microphoneTrouble: 'quiet' }));
          }
        });
        if (mine !== run.current) return opened.close();
        sound.current = opened;
        const { all, used } = await opened.microphones();
        change(() => ({ microphones: all, microphone: used }));
        if (mine !== run.current) return;
      } catch (error) {
        const refused = error instanceof DOMException && error.name === 'NotAllowedError';
        return fail(refused ? 'microphone_refused' : 'no_microphone');
      }
    }

    const page = new WebSocket(address(kind));
    page.binaryType = 'arraybuffer';
    socket.current = page;
    let ready = false;
    let next = 0;
    const add = (by: Said['by'], text: string, old: Call, id = --next): Said[] => [...old.lines, { id, by, text }];
    page.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (mine !== run.current) return;
      if (typeof data !== 'string') return sound.current?.play(data);
      const told = JSON.parse(data) as Told;
      if (told.type === 'say' || told.type === 'heard') {
        quietSince.current = Infinity;
        if (told.type === 'heard') change(() => ({ microphoneTrouble: null }));
      }
      switch (told.type) {
        case 'ready':
          ready = true;
          return change(() => ({ phase: 'live', endsAt: performance.now() + told.seconds * 1000 }));
        case 'say':
          return change((old) => ({
            lines: add('reception', told.text, old, told.id),
            turn: kind === 'voice' ? 'speaking' : 'listening',
          }));
        case 'said':
          return sound.current?.whenHeard(() => {
            if (page.readyState === WebSocket.OPEN) page.send(JSON.stringify({ type: 'played', id: told.id }));
            change(() => ({ turn: 'listening' }));
            quietSince.current = performance.now();
          });
        case 'unspoken':
          return change((old) => ({
            lines: old.lines.map((line) => (line.id === told.id ? { ...line, silent: true } : line)),
            turn: 'listening',
          }));
        case 'stop':
          sound.current?.stop();
          return change(() => ({ turn: told.again ? 'speaking' : 'listening' }));
        case 'heard':
          return change((old) => ({ lines: add('patient', told.text, old), turn: 'thinking' }));
        case 'refused':
          return fail(KNOWN.has(told.code) ? (told.code as Trouble) : 'other', told.resetsAt);
        case 'ended':
          change(() => ({ phase: 'over', ended: { callId: told.callId, result: told.result ?? null } }));
          return letGo();
      }
    };
    page.onclose = () => fail(ready ? 'cut' : 'offline');
  };

  const write = (text: string) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ type: 'typed', text }));
    // In a spoken call the server says what it heard, and that includes what was typed.
    if (call.kind === 'chat') {
      setCall((old) => ({
        ...old,
        turn: 'thinking',
        lines: [...old.lines, { id: -1000 - old.lines.length, by: 'patient', text }],
      }));
    }
  };

  const chooseMicrophone = async (id: string) => {
    const mine = run.current;
    let failed = false;
    try {
      await sound.current?.useMicrophone(id);
    } catch {
      failed = true;
    }
    if (mine !== run.current) return;
    if (!failed && quietSince.current !== Infinity) quietSince.current = performance.now();
    setCall((old) => ({ ...old, microphone: failed ? old.microphone : id, microphoneTrouble: failed ? 'failed' : null }));
  };

  const hangUp = () => {
    sound.current?.close();
    sound.current = null;
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'hangup' }));
    setCall((old) => ({ ...old, phase: 'closing' }));
  };

  return { call, start, write, hangUp, chooseMicrophone };
}
