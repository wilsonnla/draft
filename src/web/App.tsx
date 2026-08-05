import { Board } from './views/Board';
import { Phone } from './views/Phone';
import { Admin } from './views/Admin';
import { Home } from './views/Home';

/**
 * Path-based routing without a router dependency.
 *
 * There are four static routes and no nested navigation, so a lookup table is
 * the whole requirement — pulling in a routing library would be more code to
 * understand, not less.
 */
export function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';

  switch (path) {
    case '/board':
      return <Board />;
    case '/phone':
      return <Phone />;
    case '/admin':
      return <Admin />;
    default:
      return <Home />;
  }
}
