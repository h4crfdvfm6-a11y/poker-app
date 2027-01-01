import "./straddle-tag.css";

/** Sea-blue ribbon on the cards of a player who straddled. Stays for the whole hand, until they fold. */
export function StraddleTag() {
  return (
    <span className="cs-straddle">
      <svg viewBox="0 0 16 10" aria-hidden="true">
        <path d="M0 8c2.6 0 2.6-2 5-2s2.6 2 5.400 2 2.600-2 5.600-2v4H0z" />
        <path d="M5 5C6 2.500 8 .8 11 .5 9.800 2 9.800 3.600 10.600 5z" />
      </svg>
      Straddle
    </span>
  );
}
