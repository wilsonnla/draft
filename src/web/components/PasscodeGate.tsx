import { useState, type FormEvent } from 'react';
import { setPasscode } from '../lib/passcode';

/**
 * Shown when there's no passcode, or the stored one was rejected.
 *
 * The shared link carries `?key=` so most people never see this — it exists
 * for the person who typed the URL from memory, or whose stored code went
 * stale after the host rotated it.
 */
export function PasscodeGate() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const passcode = value.trim();
    if (!passcode) return;

    setChecking(true);
    setError(null);
    try {
      const response = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const body = (await response.json()) as { ok?: boolean };

      if (!body.ok) {
        setError("That passcode didn't work.");
        return;
      }

      setPasscode(passcode);
      // Full reload so every hook re-runs cleanly with the new credential.
      window.location.reload();
    } catch {
      setError('Could not reach the server. Check your connection.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="center-screen">
      <form className="center-screen__inner" onSubmit={onSubmit}>
        <h1>Draft War Room</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Enter the party passcode to join the live board.
        </p>
        <div className="field">
          <label htmlFor="passcode">Passcode</label>
          <input
            id="passcode"
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <div className="button-row">
          <button className="button--primary" type="submit" disabled={checking || !value.trim()}>
            {checking ? 'Checking…' : 'Join'}
          </button>
        </div>
        {error && <div className="notice notice--error">{error}</div>}
      </form>
    </div>
  );
}
