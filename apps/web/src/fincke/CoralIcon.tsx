// apps/web/src/fincke/CoralIcon.tsx
// renders coral's colony logo in its coral reef colors
import type { Icon } from "../components/Icons";

// coral/src/tui/shell/welcome.ts owns the full grid; src/tui/themes.ts owns the colors
export const CoralIcon: Icon = (props) => (
  <svg {...props} viewBox="0 0 19 18" fill="none" shapeRendering="crispEdges">
    <path
      fill="#ffbda5"
      d="M10 0h1v1H10zM2 3h1v1H2zM15 3h1v1H15zM6 4h1v1H6zM0 9h1v1H0zM18 9h1v1H18z"
    />
    <path fill="#ff9974" d="M9 1h2v1H9z" />
    <path fill="#ff936c" d="M9 2h2v1H9z" />
    <path fill="#ff8d63" d="M9 3h2v1H9z" />
    <path
      fill="#c76d48"
      d="M2 4h2v1H2zM14 4h2v1H14zM2 5h2v1H2zM14 5h2v1H14zM2 6h2v1H2zM14 6h2v1H14zM2 7h3v1H2zM13 7h3v1H13zM2 8h3v1H2zM13 8h3v1H13zM3 9h3v1H3zM12 9h3v1H12zM4 10h2v1H4zM12 10h2v1H12z"
    />
    <path fill="#fe885d" d="M9 4h2v1H9z" />
    <path fill="#fe895d" d="M6 5h2v1H6zM9 5h2v1H9z" />
    <path fill="#fd8a5e" d="M6 6h2v1H6zM9 6h2v1H9z" />
    <path fill="#fc8c5e" d="M6 7h5v1H6z" />
    <path fill="#fb8d5f" d="M7 8h4v1H7z" />
    <path fill="#fa9060" d="M9 9h2v1H9z" />
    <path fill="#f89262" d="M0 10h2v1H0zM9 10h2v1H9zM17 10h2v1H17z" />
    <path fill="#f69563" d="M0 11h6v1H0zM9 11h2v1H9zM12 11h7v1H12z" />
    <path fill="#f49865" d="M1 12h6v1H1zM9 12h2v1H9zM12 12h6v1H12z" />
    <path fill="#f29c67" d="M2 13h15v1H2z" />
    <path fill="#efa069" d="M4 14h11v1H4z" />
    <path fill="#eda46b" d="M6 15h7v1H6z" />
    <path fill="#e0b875" d="M2 16h15v1H2zM0 17h1v1H0zM2 17h15v1H2zM18 17h1v1H18z" />
  </svg>
);
