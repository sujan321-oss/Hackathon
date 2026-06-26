import { useEffect, useMemo, useRef, useState } from "react";
import { useSmoothCamera } from "./useCamera";
import { useGraphState } from "./useGraphState";
import { KmsNode, hasChildren, typeMeta } from "./graphLayout";
// @ts-ignore – CSS side-effect import
import "./App.css";

export default function App() {
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const cx = win.w / 2;
  const cy = win.h / 2;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const drag = useRef({ active: false, moved: false, lx: 0, ly: 0 });
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const pinchDist = useRef(0);

  const { groupRef, moveTo, panBy, zoomBy } = useSmoothCamera();

  const {
    dataRoot,
    expandedIds,
    selectedId,
    enteringIds,
    nodePositions,
    leafUrl,
    leafName,
    error,
    loading,
    selectedPath,
    toggleNode,
    expandToNode,
    resetGraph,
  } = useGraphState(moveTo);

  // ── search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const allNodes = useMemo<KmsNode[]>(() => {
    if (!dataRoot) return [];
    const out: KmsNode[] = [];
    const walk = (n: KmsNode) => { out.push(n); (n.children ?? []).forEach(walk); };
    walk(dataRoot);
    return out;
  }, [dataRoot]);

  // Stop-words that carry no meaning for graph node matching
  const STOP_WORDS = new Set([
    "how","to","a","an","the","is","in","of","for","on","at","by","do",
    "i","you","we","what","where","when","why","can","could","should",
    "will","would","with","and","or","not","be","are","was","were","from",
    "this","that","it","its","if","about","into","using","use","which",
  ]);

  interface SearchHit { node: KmsNode; score: number; matchedTokens: string[] }

  const searchResults = useMemo<SearchHit[]>(() => {
    const raw = searchQuery.trim().toLowerCase();
    if (!raw) return [];

    // Split into meaningful tokens, skip stop-words and blanks
    const tokens = raw
      .split(/[\s,;.!?]+/)
      .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
    if (tokens.length === 0) return [];

    const scored: SearchHit[] = [];

    for (const n of allNodes) {
      const haystack = [
        n.name.toLowerCase(),
        n.type.toLowerCase(),
        (n.url ?? "").toLowerCase(),
      ].join(" ");

      let score = 0;
      const matchedTokens: string[] = [];

      for (const tok of tokens) {
        // Safe regex: escape special chars so user can type partial words freely
        const re = new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

        if (n.name.toLowerCase() === tok) {
          score += 10;          // exact name match
          matchedTokens.push(tok);
        } else if (re.test(n.name)) {
          score += 5;           // partial name match
          matchedTokens.push(tok);
        } else if (re.test(n.type)) {
          score += 3;           // type match
          matchedTokens.push(tok);
        } else if (re.test(n.url ?? "")) {
          score += 2;           // URL match
          matchedTokens.push(tok);
        }
      }

      // Bonus: all tokens matched (AND semantics)
      if (matchedTokens.length === tokens.length) score += 4;

      if (score > 0) scored.push({ node: n, score, matchedTokens });
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 20);
  }, [searchQuery, allNodes]);

  // Highlight matched tokens inside a text string → array of React spans
  function highlightTokens(text: string, tokens: string[]): React.ReactNode {
    if (tokens.length === 0) return text;
    const pattern = tokens
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    const re = new RegExp(`(${pattern})`, "gi");
    const parts = text.split(re);
    return parts.map((part, i) =>
      re.test(part)
        ? <mark key={i} className="search-highlight">{part}</mark>
        : part
    );
  }

  function pxPerWorldUnit() { return 1; }

  function onPointerDown(e: React.PointerEvent) {
    const target = e.target as SVGElement | HTMLElement;
    if ((target as HTMLElement).closest?.(".graph-node")) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size >= 2) {
      const [a, b] = Array.from(ptrs.current.values());
      pinchDist.current = Math.hypot(a.x - b.x, a.y - b.y);
      drag.current.active = false;
      return;
    }
    drag.current = { active: true, moved: false, lx: e.clientX, ly: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size >= 2) {
      const [a, b] = Array.from(ptrs.current.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist.current > 0) zoomBy(d / pinchDist.current);
      pinchDist.current = d;
      return;
    }
    if (!drag.current.active) return;
    const dx = e.clientX - drag.current.lx;
    const dy = e.clientY - drag.current.ly;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.current.moved = true;
    drag.current.lx = e.clientX;
    drag.current.ly = e.clientY;
    const ppu = pxPerWorldUnit();
    panBy(dx / ppu, dy / ppu);
  }

  function onPointerUp(e: React.PointerEvent) {
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size === 0) {
      drag.current.active = false;
      pinchDist.current = 0;
    }
  }

  function onWheel(e: React.WheelEvent) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      zoomBy(e.deltaY < 0 ? 1.12 : 0.9);
    } else {
      const ppu = pxPerWorldUnit();
      panBy(-e.deltaX / ppu, -e.deltaY / ppu);
    }
  }

  if (error) {
    return (
      <main className="page">
        <div className="state-card">
          <h2>Could not load KMS data</h2>
          <p>{error}</p>
        </div>
      </main>
    );
  }

  if (loading || !dataRoot) {
    return (
      <main className="page">
        <div className="state-card">Building knowledge graph&hellip;</div>
      </main>
    );
  }

  const visibleNodes: KmsNode[] = [];
  const edges: Array<{ from: string; to: string }> = [];
  function collectVisible(node: KmsNode) {
    visibleNodes.push(node);
    if (!expandedIds.has(node.id)) return;
    (node.children ?? []).forEach((child) => {
      edges.push({ from: node.id, to: child.id });
      collectVisible(child);
    });
  }
  collectVisible(dataRoot);

  return (
    <main className="page">
      {/* top bar */}
      <div className="top-bar">
        <div className="bar-left">
          <button className="pill-btn" onClick={resetGraph}>&#x2B21; Brain</button>
          <button className="pill-btn" onClick={() => moveTo(0, 0, 1)}>Reset View</button>
          <button className="pill-btn" onClick={() => zoomBy(1.15)}>+</button>
          <button className="pill-btn" onClick={() => zoomBy(0.87)}>&minus;</button>
        </div>
        <nav className="breadcrumbs">
          {selectedPath.map((node, i) => {
            const meta = typeMeta(node.type);
            return (
              <button
                key={node.id}
                className="crumb"
                style={{ "--crumb-color": meta.color } as React.CSSProperties}
                onClick={() => {
                  const pos = nodePositions[node.id] ?? { x: 0, y: 0 };
                  moveTo(pos.x, pos.y, 1.35);
                }}
              >
                {i > 0 && <span className="crumb-sep">&#x203A;</span>}
                {node.name}
              </button>
            );
          })}
        </nav>
      </div>

      {/* search corner */}
      <div className="search-corner">
        <button
          className={"search-fab" + (searchOpen ? " search-fab--active" : "")}
          onClick={() => {
            setSearchOpen((v) => {
              if (!v) setTimeout(() => searchInputRef.current?.focus(), 60);
              else setSearchQuery("");
              return !v;
            });
          }}
          aria-label="Search knowledge graph"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <span>{searchOpen ? "Close" : "Search"}</span>
        </button>

        {searchOpen && (
          <div className="search-panel">
            <input
              ref={searchInputRef}
              className="search-input"
              type="text"
              placeholder={"Search " + allNodes.length + " nodes..."}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery.trim() !== "" && searchResults.length === 0 && (
              <p className="search-empty">No matches found</p>
            )}
            {searchResults.length > 0 && (
              <ul className="search-results">
                {searchResults.map(({ node, matchedTokens }) => {
                  const meta = typeMeta(node.type);
                  return (
                    <li key={node.id}>
                      <button
                        className="search-result-btn"
                        onClick={() => {
                          expandToNode(node.id);
                          setSearchOpen(false);
                          setSearchQuery("");
                        }}
                      >
                        <span
                          className="result-type-chip"
                          style={{
                            background: meta.color + "22",
                            color: meta.color,
                            borderColor: meta.color + "55",
                          } as React.CSSProperties}
                        >
                          {node.type}
                        </span>
                        <span className="result-name">
                          {highlightTokens(node.name, matchedTokens)}
                        </span>
                        {node.url && (
                          <span className="result-url">
                            {highlightTokens(node.url, matchedTokens)}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {searchQuery.trim() === "" && (
              <p className="search-hint">Type to search all {allNodes.length} nodes</p>
            )}
          </div>
        )}
      </div>

      {/* SVG graph */}
      <section
        className="graph-shell"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onWheel={onWheel}
      >
        <svg
          ref={svgRef}
          viewBox={"0 0 " + win.w + " " + win.h}
          preserveAspectRatio="none"
          className="graph-svg"
          aria-label="Knowledge graph"
        >
          <defs>
            <filter id="node-shadow" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="3" stdDeviation="5" floodOpacity="0.4" />
            </filter>
            <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <g ref={groupRef}>
            {edges.map((edge) => {
              const from = nodePositions[edge.from] ?? { x: 0, y: 0 };
              const to = nodePositions[edge.to] ?? { x: 0, y: 0 };
              const x1 = cx + from.x, y1 = cy + from.y;
              const x2 = cx + to.x,   y2 = cy + to.y;
              const fromNode = visibleNodes.find((n) => n.id === edge.from);
              const meta = typeMeta(fromNode?.type ?? "source");
              return (
                <line key={edge.from + ">" + edge.to}
                  x1={x1} y1={y1} x2={x2} y2={y2}
                  className="graph-edge"
                  stroke={meta.color} strokeOpacity="0.35"
                  strokeWidth="1.2" strokeDasharray="5 6"
                />
              );
            })}
            {visibleNodes.map((node) => {
              const pos = nodePositions[node.id] ?? { x: 0, y: 0 };
              const wx = cx + pos.x;
              const wy = cy + pos.y;
              const meta = typeMeta(node.type);
              const isRoot = node.id === dataRoot.id;
              const isSelected = node.id === selectedId;
              const isExpanded = expandedIds.has(node.id);
              const isLeaf = !hasChildren(node);
              const isEntering = enteringIds.has(node.id);
              const r = isRoot ? 36 : isLeaf ? 16 : 24;
              return (
                <g key={node.id}
                  className={"graph-node" + (isEntering ? " node-entering" : "")}
                  onClick={() => toggleNode(node)}
                  style={{ cursor: "pointer" }}
                >
                  {isSelected && (
                    <circle cx={wx} cy={wy} r={r + 8} fill="none"
                      stroke={meta.color} strokeWidth="1" opacity="0.3" className="pulse-ring" />
                  )}
                  <circle cx={wx} cy={wy + 2} r={r} fill="rgba(0,0,0,0.18)" style={{ filter: "blur(6px)" }} />
                  <circle cx={wx} cy={wy} r={r}
                    fill={isRoot ? meta.color : "#1a1a2e"}
                    stroke={meta.color} strokeWidth={isSelected ? 2.5 : 1.5} />
                  {!isRoot && !isLeaf && (
                    <circle cx={wx} cy={wy} r={r * 0.4} fill={meta.color} opacity="0.9" />
                  )}
                  {isLeaf && (
                    <circle cx={wx} cy={wy} r={r * 0.45} fill={meta.color} opacity="0.8" />
                  )}
                  <text x={wx} y={wy} textAnchor="middle" dominantBaseline="central"
                    fontSize={isRoot ? 15 : 9} fill="#ffffff" className="node-sym"
                    style={{ pointerEvents: "none", userSelect: "none" }}>
                    {meta.symbol}
                  </text>
                  {!isLeaf && (
                    <g>
                      <circle cx={wx + r - 1} cy={wy - r + 1} r="6" fill={meta.accent} />
                      <text x={wx + r - 1} y={wy - r + 1} textAnchor="middle"
                        dominantBaseline="central" fontSize="8" fill="#fff" fontWeight="bold"
                        style={{ pointerEvents: "none", userSelect: "none" }}>
                        {isExpanded ? "−" : "+"}
                      </text>
                    </g>
                  )}
                  <text x={wx} y={wy + r + 10} textAnchor="middle"
                    fontSize={isRoot ? 8.5 : 6.5} fill={meta.color} className="node-label"
                    style={{ pointerEvents: "none", userSelect: "none" }}>
                    {node.name.length > 22 ? node.name.slice(0, 21) + "..." : node.name}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </section>

      {/* info panel */}
      <aside className="info-panel">
        {leafUrl ? (
          <>
            <span className="info-type">
              {visibleNodes.find((n) => n.id === selectedId)?.type ?? "page"}
            </span>
            <p className="info-title">{leafName}</p>
            <p className="info-hint">Click the node again to open, or:</p>
            <a className="info-link" href={leafUrl} target="_blank" rel="noreferrer">Open link &rarr;</a>
          </>
        ) : selectedId ? (
          <>
            <span className="info-type">
              {visibleNodes.find((n) => n.id === selectedId)?.type ?? ""}
            </span>
            <p className="info-title">
              {visibleNodes.find((n) => n.id === selectedId)?.name ?? ""}
            </p>
            <p className="info-hint">
              {(() => {
                const sel = visibleNodes.find((n) => n.id === selectedId);
                if (!sel) return "Click any node to explore";
                if (hasChildren(sel))
                  return expandedIds.has(selectedId)
                    ? "Click again to collapse"
                    : "Click to expand children";
                return sel.url ? "Click again to open link" : "No link available";
              })()}
            </p>
          </>
        ) : (
          <p className="info-hint">Click any node to explore</p>
        )}
      </aside>
    </main>
  );
}