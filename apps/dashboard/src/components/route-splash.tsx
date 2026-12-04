// Trace both edges of each stroke in logo.png from its left cap to its right cap.
const logoStrokes = [
  {
    name: "top",
    edges: [
      "M28 58.5 36 48 C87 94.5 167 95 218.5 49 L227 59",
      "M28 58.5 19.5 69 C82 121 173 121 235 69 L227 59",
    ],
  },
  {
    name: "center",
    edges: ["M3 130.5 V119 H253 V130.5", "M3 130.5 V142 H253 V130.5"],
  },
  {
    name: "bottom",
    edges: [
      "M28 198 19.5 188.5 C80 139.5 171 139.5 233.5 188 L225.5 197.5",
      "M28 198 36 208 C85 165.5 168 166 217.5 207 L225.5 197.5",
    ],
  },
];

export function RouteSplash() {
  return (
    <div role="status" className="route-splash">
      <svg
        aria-hidden="true"
        className="route-splash-mark"
        viewBox="0 0 256 256"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {logoStrokes.map(({ name, edges }) => (
          <g key={name} className="route-splash-stroke">
            {edges.map((edge) => (
              <path key={edge} d={edge} className="route-splash-outline" />
            ))}
            {edges.map((edge) => (
              <path
                key={edge}
                d={edge}
                className="route-splash-highlight"
                pathLength={1}
              />
            ))}
          </g>
        ))}
      </svg>
      <span className="sr-only">Loading page</span>
    </div>
  );
}
