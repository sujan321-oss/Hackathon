import { useCallback, useEffect, useRef, useState } from "react";
import {
  KmsNode,
  KmsData,
  PositionMap,
  buildIndexes,
  circleLayout,
  collectDescendantIds,
  getPathToRoot,
  hasChildren,
  placeChildren,
} from "./graphLayout";

// SVG viewBox is 0 0 1000 1000; origin is at (500, 500).
const ORIGIN = { x: 0, y: 0 }; // world-space root position
const SOURCE_RADIUS = 260;       // first ring from root

export type GraphState = {
  dataRoot: KmsNode | null;
  expandedIds: Set<string>;
  selectedId: string;
  enteringIds: Set<string>;
  nodePositions: PositionMap;
  leafUrl: string | null;
  leafName: string;
  error: string;
  loading: boolean;
};

export type GraphActions = {
  toggleNode: (node: KmsNode) => void;
  resetGraph: () => void;
  expandToNode: (nodeId: string) => void;
  selectedPath: KmsNode[];
};

export function useGraphState(
  moveTo: (wx: number, wy: number, z: number) => void
): GraphState & GraphActions {
  const [dataRoot, setDataRoot] = useState<KmsNode | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [nodePositions, setNodePositions] = useState<PositionMap>({});
  const [selectedId, setSelectedId] = useState<string>("kms-root");
  const selectedIdRef = useRef<string>("kms-root");
  const [enteringIds, setEnteringIds] = useState<Set<string>>(new Set());
  const [leafUrl, setLeafUrl] = useState<string | null>(null);
  const [leafName, setLeafName] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Kept stable as a ref-like snapshot for callbacks
  const [indexes, setIndexes] = useState<{
    nodes: Record<string, KmsNode>;
    parents: Record<string, string | null>;
  }>({ nodes: {}, parents: {} });

  // ── load data ───────────────────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;
    fetch("/data.json")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<KmsData>;
      })
      .then((payload) => {
        if (!mounted) return;

        const root: KmsNode = {
          id: "kms-root",
          name: "MAHAVI",
          type: "root",
          children: payload.kms.sources ?? [],
        };

        const idx = buildIndexes(root);
        const sourceCount = root.children?.length ?? 0;
        const sourcePositions = circleLayout(sourceCount, ORIGIN.x, ORIGIN.y, SOURCE_RADIUS);

        const initial: PositionMap = { [root.id]: { ...ORIGIN } };
        (root.children ?? []).forEach((child, i) => {
          initial[child.id] = sourcePositions[i];
        });

        setIndexes(idx);
        setDataRoot(root);
        setNodePositions(initial);
        setExpandedIds(new Set(["kms-root"]));
        setSelectedId("kms-root");
        setLoading(false);
        // Explicitly drive the camera to origin so the callback-ref transform
        // fires even if moveTo was called before the <g> element mounted.
        moveTo(ORIGIN.x, ORIGIN.y, 1);
      })
      .catch((e: unknown) => {
        if (!mounted) return;
        setError(e instanceof Error ? e.message : "Failed to load data");
        setLoading(false);
      });

    return () => { mounted = false; };
  }, []);

  // Keep ref in sync so toggleNode always reads latest selectedId without
  // needing it as a useCallback dependency (avoids stale closure).
  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);

  // ── selected path for breadcrumb ────────────────────────────────────────
  const selectedPath = selectedId && indexes.nodes[selectedId]
    ? getPathToRoot(selectedId, indexes.parents, indexes.nodes)
    : [];

  // ── toggle expand / collapse ─────────────────────────────────────────────
  const toggleNode = useCallback(
    (node: KmsNode) => {
      if (!hasChildren(node)) {
        // Second click on same leaf → open URL immediately
        if (node.url && selectedIdRef.current === node.id) {
          window.open(node.url, "_blank", "noopener,noreferrer");
          return;
        }
        // First click → focus and show URL in info panel
        setLeafUrl(node.url ?? null);
        setLeafName(node.name);
        setSelectedId(node.id);
        selectedIdRef.current = node.id;
        const pos = nodePositions[node.id] ?? ORIGIN;
        moveTo(pos.x, pos.y, 2.2);
        return;
      }

      setLeafUrl(null);
      setLeafName("");
      setSelectedId(node.id);

      const pos = nodePositions[node.id] ?? ORIGIN;
      const alreadyExpanded = expandedIds.has(node.id);

      if (alreadyExpanded) {
        // ── COLLAPSE ───────────────────────────────────────────────────────
        // Move camera back toward the parent so the view "retreats"
        // to where this expansion originally grew from.
        const parentId = indexes.parents[node.id];
        if (parentId && nodePositions[parentId]) {
          const pPos = nodePositions[parentId];
          // Zoom out slightly so parent + its siblings are visible again
          moveTo(pPos.x, pPos.y, 1.0);
        } else {
          // No parent (shouldn't happen for non-root) — go to root
          moveTo(ORIGIN.x, ORIGIN.y, 1.0);
        }

        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.delete(node.id);
          collectDescendantIds(node).forEach((id) => next.delete(id));
          return next;
        });
      } else {
        // ── EXPAND ─────────────────────────────────────────────────────────
        // Pre-compute child positions so we can aim the camera at the
        // midpoint between this node and the centroid of its children.
        const childIds = (node.children ?? []).map((c) => c.id);
        const newPositions = placeChildren(node, pos, nodePositions, indexes.parents);

        // Centroid of newly placed children
        const placed = childIds.map((id) => newPositions[id] ?? pos);
        const cx = placed.reduce((s, p) => s + p.x, 0) / (placed.length || 1);
        const cy = placed.reduce((s, p) => s + p.y, 0) / (placed.length || 1);

        // Camera glides to midpoint between parent and child centroid —
        // this makes the view "open up" in the direction of the expansion.
        moveTo((pos.x + cx) / 2, (pos.y + cy) / 2, 1.15);

        setNodePositions(() => newPositions);
        setExpandedIds((prev) => new Set([...prev, node.id]));

        // Mark children as entering for the pop-in animation
        setEnteringIds((e) => new Set([...e, ...childIds]));
        setTimeout(() => {
          setEnteringIds((e) => {
            const n = new Set(e);
            childIds.forEach((id) => n.delete(id));
            return n;
          });
        }, 700);
      }
    },
    [nodePositions, indexes.parents, moveTo, expandedIds]
  );

  // ── expand to a specific node (used by search) ───────────────────────────
  const expandToNode = useCallback(
    (targetId: string) => {
      const targetNode = indexes.nodes[targetId];
      if (!targetNode) return;

      // Build ancestor chain: [root, …, parent-of-target]
      const ancestorIds: string[] = [];
      let cur: string | null | undefined = indexes.parents[targetId];
      while (cur) {
        ancestorIds.unshift(cur);
        cur = indexes.parents[cur] ?? null;
      }

      // Expand every ancestor + the target itself if it has children
      const toExpand = hasChildren(targetNode)
        ? [...ancestorIds, targetId]
        : ancestorIds;

      // Compute child positions level-by-level
      let positions: PositionMap = { ...nodePositions };
      toExpand.forEach((id) => {
        const n = indexes.nodes[id];
        if (!n) return;
        const p = positions[id] ?? ORIGIN;
        positions = placeChildren(n, p, positions, indexes.parents);
      });

      setNodePositions(positions);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        toExpand.forEach((id) => next.add(id));
        return next;
      });
      setSelectedId(targetId);
      selectedIdRef.current = targetId;

      if (!hasChildren(targetNode)) {
        setLeafUrl(targetNode.url ?? null);
        setLeafName(targetNode.name);
      } else {
        setLeafUrl(null);
        setLeafName("");
      }

      const tPos = positions[targetId] ?? ORIGIN;
      moveTo(tPos.x, tPos.y, hasChildren(targetNode) ? 1.4 : 2.0);
    },
    [nodePositions, indexes, moveTo]
  );

  // ── reset ────────────────────────────────────────────────────────────────
  const resetGraph = useCallback(() => {
    if (!dataRoot) return;
    const sourceCount = dataRoot.children?.length ?? 0;
    const sourcePositions = circleLayout(sourceCount, ORIGIN.x, ORIGIN.y, SOURCE_RADIUS);
    const initial: PositionMap = { [dataRoot.id]: { ...ORIGIN } };
    (dataRoot.children ?? []).forEach((child, i) => {
      initial[child.id] = sourcePositions[i];
    });
    setNodePositions(initial);
    setExpandedIds(new Set(["kms-root"]));
    setSelectedId("kms-root");
    setLeafUrl(null);
    setLeafName("");
    moveTo(ORIGIN.x, ORIGIN.y, 1);
  }, [dataRoot, moveTo]);

  return {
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
  };
}
