import { useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getToken } from '../lib/api';

export function useSocket(onEvent: (event: string, payload: any) => void, deps: any[] = []) {
  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const socket: Socket = io('/', { auth: { token }, transports: ['websocket', 'polling'] });
    const events = ['customer:changed', 'loan:changed', 'payment:changed', 'expense:changed', 'notification:changed', 'force:logout'];
    events.forEach((ev) => socket.on(ev, (payload) => onEvent(ev, payload)));
    socket.on('force:logout', () => { localStorage.removeItem('financepro_token'); window.location.href = '/login'; });
    return () => { socket.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
