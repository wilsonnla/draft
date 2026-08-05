import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftSnapshot, Pick, ServerMessage } from '../../shared/types';
import { getPasscode } from './passcode';

/** How long a freshly-landed pick stays highlighted on the board. */
const HIGHLIGHT_MS = 12_000;
const MAX_RECONNECT_DELAY_MS = 10_000;

export type ConnectionState = 'connecting' | 'open' | 'closed' | 'unauthorized';

export interface DraftFeed {
  snapshot: DraftSnapshot | null;
  connection: ConnectionState;
  /** Overall pick numbers that arrived recently, for entry animations. */
  highlighted: Set<number>;
  /** Server-client clock offset in ms; add to Date.now() for server time. */
  clockOffset: number;
}

/**
 * Subscribes to the live draft feed.
 *
 * Reconnection is the whole job here. Over a three-hour draft a phone will
 * sleep, someone will walk out of wifi range, and the host laptop may suspend.
 * Every one of those looks like a dead socket, so we retry with backoff
 * forever and let the server's snapshot-on-connect resync us — there is no
 * partial-state recovery path to get wrong.
 */
export function useDraft(): DraftFeed {
  const [snapshot, setSnapshot] = useState<DraftSnapshot | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [highlighted, setHighlighted] = useState<Set<number>>(new Set());
  const [clockOffset, setClockOffset] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const attemptRef = useRef(0);
  const reconnectRef = useRef<number | null>(null);
  const timersRef = useRef<number[]>([]);
  const closedByUsRef = useRef(false);

  const clearHighlightLater = useCallback((overall: number) => {
    const timer = window.setTimeout(() => {
      setHighlighted((prev) => {
        if (!prev.has(overall)) return prev;
        const next = new Set(prev);
        next.delete(overall);
        return next;
      });
    }, HIGHLIGHT_MS);
    timersRef.current.push(timer);
  }, []);

  const connect = useCallback(() => {
    const passcode = getPasscode();
    if (!passcode) {
      setConnection('unauthorized');
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws?key=${encodeURIComponent(passcode)}`;

    setConnection((prev) => (prev === 'open' ? prev : 'connecting'));

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      setConnection('closed');
      return;
    }
    socketRef.current = socket;

    socket.onopen = () => {
      attemptRef.current = 0;
      setConnection('open');
    };

    socket.onmessage = (event: MessageEvent<string>) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      if (message.type !== 'update') return;

      setSnapshot(message.snapshot);
      setClockOffset(message.snapshot.serverTime - Date.now());

      if (message.newPicks.length > 0) {
        setHighlighted((prev) => {
          const next = new Set(prev);
          for (const pick of message.newPicks) next.add(pick.overall);
          return next;
        });
        for (const pick of message.newPicks) clearHighlightLater(pick.overall);
      }
    };

    socket.onclose = (event: CloseEvent) => {
      socketRef.current = null;
      if (closedByUsRef.current) return;

      // 1008/4401-style auth rejections are not worth retrying — the passcode
      // is wrong and only the user can fix it.
      if (event.code === 1008) {
        setConnection('unauthorized');
        return;
      }

      setConnection('closed');
      attemptRef.current += 1;
      const delay = Math.min(
        500 * 2 ** Math.min(attemptRef.current, 5),
        MAX_RECONNECT_DELAY_MS,
      );
      reconnectRef.current = window.setTimeout(connect, delay);
    };

    socket.onerror = () => {
      // `onclose` always follows, so reconnection is handled there.
      socket.close();
    };
  }, [clearHighlightLater]);

  useEffect(() => {
    closedByUsRef.current = false;
    connect();

    // A phone that wakes up mid-draft often has a socket that is dead but not
    // yet reported as closed. Nudging it on visibility change makes the board
    // catch up the moment someone looks at their screen.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const socket = socketRef.current;
      if (!socket || socket.readyState > WebSocket.OPEN) {
        attemptRef.current = 0;
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      closedByUsRef.current = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (reconnectRef.current) window.clearTimeout(reconnectRef.current);
      for (const timer of timersRef.current) window.clearTimeout(timer);
      timersRef.current = [];
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [connect]);

  return { snapshot, connection, highlighted, clockOffset };
}

/** Picks made by a team, in draft order. */
export function picksForTeam(snapshot: DraftSnapshot, teamId: number): Pick[] {
  return snapshot.picks.filter((pick) => pick.teamId === teamId);
}

export function teamById(snapshot: DraftSnapshot, teamId: number | null | undefined) {
  if (teamId === null || teamId === undefined) return null;
  return snapshot.teams.find((team) => team.id === teamId) ?? null;
}
