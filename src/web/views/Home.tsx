import { getPasscode } from '../lib/passcode';

/**
 * Landing page. Exists so the bare URL is useful rather than a 404 — hand
 * someone the root link and they can find the view they want.
 */
export function Home() {
  const key = getPasscode();
  const suffix = key ? `?key=${encodeURIComponent(key)}` : '';

  return (
    <div className="page">
      <h1>Draft War Room</h1>
      <p className="muted">A live companion board for the ESPN draft.</p>

      <h2>Open</h2>
      <div className="link-list">
        <a href={`/board${suffix}`}>
          Big board
          <span>For the TV. Live picks, roster grid, and who&rsquo;s on the clock.</span>
        </a>
        <a href={`/phone${suffix}`}>
          Phone companion
          <span>Your roster and how many picks until you&rsquo;re up.</span>
        </a>
        <a href={`/admin${suffix}`}>
          Admin
          <span>Feed health and manual pick entry.</span>
        </a>
      </div>

      <h2>Drafting</h2>
      <div className="card">
        <p style={{ margin: 0 }} className="muted">
          Keep drafting in the ESPN app as usual — this board only watches. It never makes
          a pick for you.
        </p>
      </div>
    </div>
  );
}
