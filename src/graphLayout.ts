/** All pure layout / tree helpers — no React. */

export type KmsNode = {
  id: string;
  name: string;
  type: string;
  url?: string;
  children?: KmsNode[];
};

export type KmsData = {
  kms: { sources: KmsNode[] };
};

export type Point = { x: number; y: number };
export type PositionMap = Record<string, Point>;
export type ParentMap = Record<string, string | null>;
export type NodeMap = Record<string, KmsNode>;

// ── tree index ─────────────────────────────────────────────────────────────

export function buildIndexes(root: KmsNode): { nodes: NodeMap; parents: ParentMap } {
  const nodes: NodeMap = {};
  const parents: ParentMap = {};
  function walk(node: KmsNode, parentId: string | null) {
    nodes[node.id] = node;
    parents[node.id] = parentId;
    (node.children ?? []).forEach((c) => walk(c, node.id));
  }
  walk(root, null);
  return { nodes, parents };
}

export function getDepth(nodeId: string, parents: ParentMap): number {
  let depth = 0;
  let cur: string | null | undefined = nodeId;
  while (cur && parents[cur] !== null) { depth++; cur = parents[cur] ?? null; }
  return depth;
}

export function getPathToRoot(nodeId: string, parents: ParentMap, nodes: NodeMap): KmsNode[] {
  const path: KmsNode[] = [];
  let cur: string | null | undefined = nodeId;
  while (cur) {
    const n = nodes[cur]; if (!n) break;
    path.push(n); cur = parents[cur] ?? null;
  }
  return path.reverse();
}

export function collectDescendantIds(node: KmsNode): string[] {
  const ids: string[] = [];
  function walk(n: KmsNode) {
    (n.children ?? []).forEach((c) => { ids.push(c.id); walk(c); });
  }
  walk(node);
  return ids;
}

export function hasChildren(node: KmsNode): boolean {
  return Array.isArray(node.children) && node.children.length > 0;
}

// ── position helpers ───────────────────────────────────────────────────────

/** Place count items evenly on a circle of radius around (cx, cy). */
export function circleLayout(count: number, cx: number, cy: number, radius: number): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
  });
}

/**
 * Expand parent children outward in the direction of the parent relative
 * to the origin (0,0). Children fan around the parent's outward angle with
 * a spread angle that shrinks at deeper levels.
 */
export function placeChildren(
  parent: KmsNode,
  parentPos: Point,
  currentPositions: PositionMap,
  parents: ParentMap,
): PositionMap {
  const children = parent.children ?? [];
  if (!children.length) return currentPositions;

  const next = { ...currentPositions };
  const depth = getDepth(parent.id, parents);

  // Outward angle from origin → parent
  const outwardAngle =
    parent.id === "kms-root"
      ? 0 // doesn't matter, full circle
      : Math.atan2(parentPos.y, parentPos.x);

  const isRoot = parent.id === "kms-root";

  // Spread: full circle for root, narrower fan for deeper nodes
  const spread = isRoot ? 2 * Math.PI : Math.PI * Math.max(0.55, 1.1 - depth * 0.18);

  // Distance from parent to child
  const dist = Math.max(140, 200 - depth * 18);

  const step = children.length > 1 ? spread / (children.length - 1) : 0;
  const start = isRoot ? -Math.PI : outwardAngle - spread / 2;

  children.forEach((child, i) => {
    if (next[child.id]) return; // already placed — don't move

    const angle = children.length === 1 ? outwardAngle : start + i * step;

    // nudge overlapping nodes farther out
    let d = dist;
    let candidate: Point = {
      x: parentPos.x + d * Math.cos(angle),
      y: parentPos.y + d * Math.sin(angle),
    };
    let tries = 0;
    while (
      Object.values(next).some((p) => Math.hypot(p.x - candidate.x, p.y - candidate.y) < 120) &&
      tries < 10
    ) {
      d += 30; tries++;
      candidate = {
        x: parentPos.x + d * Math.cos(angle),
        y: parentPos.y + d * Math.sin(angle),
      };
    }
    next[child.id] = candidate;
  });

  return next;
}

// ── node-type meta ─────────────────────────────────────────────────────────

export type TypeMeta = { color: string; accent: string; symbol: string };

const TYPE_META: Record<string, TypeMeta> = {
  root:       { color: "#ff6f3c", accent: "#ff4500", symbol: "⬡" },
  source:     { color: "#0ea5e9", accent: "#0369a1", symbol: "◈" },
  folder:     { color: "#8b5cf6", accent: "#6d28d9", symbol: "◫" },
  subfolder:  { color: "#a855f7", accent: "#7e22ce", symbol: "◫" },
  page:       { color: "#ec4899", accent: "#be185d", symbol: "◻" },
  repository: { color: "#f59e0b", accent: "#b45309", symbol: "◳" },
  document:   { color: "#10b981", accent: "#065f46", symbol: "◱" },
};

export function typeMeta(type: string): TypeMeta {
  return TYPE_META[type.toLowerCase()] ?? { color: "#94a3b8", accent: "#475569", symbol: "●" };
}
