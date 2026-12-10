import { useEffect, useRef, useState } from 'react';
import { SerialScale } from '@/lib/serialScale';

export default function useSerialScale(config, scopeKey) {
  const clientRef = useRef(null), generation = useRef(0);
  const releaseRef = useRef(Promise.resolve(null));
  const busyRef = useRef(false);
  const [connected, setConnected] = useState(false), [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(null), [error, setError] = useState('');
  const supported = typeof navigator !== 'undefined' && Boolean(navigator.serial) && globalThis.isSecureContext === true;
  const signature = JSON.stringify([config?.protocol, config?.baudRate, config?.format, config?.enabled, scopeKey]);
  const release = client => {
    if (!client) return releaseRef.current;
    const previous = releaseRef.current;
    releaseRef.current = Promise.all([previous, client.close()]).then(([error]) => error || (client.closeFailed ? new Error('The previous scale port could not close cleanly. Reload POS before reconnecting.') : null));
    return releaseRef.current;
  };

  useEffect(() => {
    setConnected(false); setReading(null); setError(''); setBusy(false);
    busyRef.current = false;
    return () => {
      ++generation.current;
      const client = clientRef.current; clientRef.current = null;
      void release(client);
    };
  }, [signature]);

  const disconnect = async () => {
    ++generation.current;
    const client = clientRef.current; clientRef.current = null;
    busyRef.current = false;
    setConnected(false); setReading(null); setBusy(false); setError('');
    await release(client);
  };

  const read = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    const operation = generation.current;
    setBusy(true); setError(''); setReading(null);
    try {
      if (!supported) throw new Error('Use desktop Chrome or Edge over HTTPS for a connected scale. You can still enter weight manually.');
      let client = clientRef.current;
      if (!client) {
        client = new SerialScale(navigator.serial, config, {beforeOpen: async () => { const error = await releaseRef.current; if (error) throw error; }, onDisconnect: failure => {
          if (clientRef.current !== client) return;
          setConnected(false); setReading(null); setError(failure.message);
        }});
        clientRef.current = client;
      }
      if (!client.port) await client.connect();
      if (operation !== generation.current) return;
      setConnected(true);
      const value = await client.readWeight();
      if (operation === generation.current) setReading(value);
    } catch (failure) {
      if (operation !== generation.current) return;
      setReading(null); setConnected(Boolean(clientRef.current?.active));
      setError(failure.name === 'NotFoundError' ? 'No scale was selected. Choose its USB/serial port, or enter the weight manually.' : failure.message || 'Scale reading failed.');
    } finally { if (operation === generation.current) { setBusy(false); busyRef.current = false; } }
  };

  return {supported, connected, busy, reading, error, read, disconnect, clearReading: () => setReading(null)};
}
