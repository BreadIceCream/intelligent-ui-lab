import type { UINode } from '@iui/protocol';
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';

type DiagramProps = Omit<Extract<UINode, { type: 'Diagram' }>['props'], 'levels' | 'edges'> & {
  levels: readonly (readonly string[])[];
  edges: readonly (readonly string[])[];
};

export function Diagram({ label, levels, edges, tone }: DiagramProps) {
  const titleId = useId();
  const arrowId = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const links = useMemo(() => {
    const levelByNode = new Map(levels.flatMap((nodes, level) => nodes.map((name) => [name, level] as const)));
    return edges.flatMap(([from, to]) => {
      const sourceLevel = levelByNode.get(from);
      const targetLevel = levelByNode.get(to);
      return sourceLevel !== undefined && targetLevel !== undefined && sourceLevel < targetLevel
        ? [{ from, to, skipsLevel: targetLevel - sourceLevel > 1 }]
        : [];
    });
  }, [levels, edges]);
  const gutter = 8 * links.filter(({ skipsLevel }) => skipsLevel).length;
  const columns = levels.reduce((count, nodes) => Math.max(count, nodes.length), 0);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const nodes = Array.from(canvas.querySelectorAll<HTMLElement>('[data-node-name]'));
    const nodeElements = new Map(nodes.map((node) => [node.dataset.nodeName, node]));

    function drawEdges() {
      if (!canvas) return;
      const bounds = canvas.getBoundingClientRect();
      const positions = new Map(Array.from(nodeElements, ([name, node]) => {
        const rect = node.getBoundingClientRect();
        return [name, {
          x: rect.left + rect.width / 2 - bounds.left,
          top: rect.top - bounds.top,
          bottom: rect.bottom - bounds.top,
        }];
      }));
      let lane = bounds.width - gutter;
      const nextPaths = links.flatMap(({ from, to, skipsLevel }) => {
        const source = positions.get(from);
        const target = positions.get(to);
        if (!source || !target) return [];
        const start = `M ${source.x} ${source.bottom}`;
        const end = `V ${target.top - 1}`;
        if (skipsLevel) {
          lane += 8;
          return [`${start} v 12 H ${lane - 4} V ${target.top - 12} H ${target.x} ${end}`];
        }
        return [`${start} V ${(source.bottom + target.top) / 2} H ${target.x} ${end}`];
      });
      setPaths((previous) => previous.length === nextPaths.length && previous.every((path, index) => path === nextPaths[index])
        ? previous : nextPaths);
    }

    drawEdges();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(drawEdges);
    observer.observe(canvas);
    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  }, [links, gutter]);

  return (
    <figure className="iui-chart iui-diagram" aria-labelledby={titleId} data-tone={tone}>
      <figcaption id={titleId}>{label}</figcaption>
      {columns === 0 ? <p className="iui-chart-empty">暂无节点</p> : (
        <div className="iui-diagram-viewport" role="region" aria-labelledby={titleId} tabIndex={0}>
          <div
            className="iui-diagram-canvas"
            ref={canvasRef}
            style={{
              '--iui-diagram-min-width': `calc(${columns * 7 + 1}rem + ${gutter}px)`,
              '--iui-diagram-gutter': `${gutter}px`,
            } as CSSProperties}
          >
            <svg className="iui-diagram-edges" aria-hidden="true" focusable="false">
              <defs>
                <marker id={arrowId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                  <path className="iui-diagram-arrow" d="M 0 0 L 8 4 L 0 8 Z" />
                </marker>
              </defs>
              {paths.map((path, index) => (
                <path className="iui-diagram-edge" key={index} d={path} markerEnd={`url(#${arrowId})`} />
              ))}
            </svg>
            {levels.map((nodes, level) => (
              <div className="iui-diagram-level" key={level}>
                {nodes.map((name) => <div className="iui-diagram-node" data-node-name={name} key={name}>{name}</div>)}
              </div>
            ))}
          </div>
        </div>
      )}
      {links.length > 0 && (
        <details className="iui-chart-details">
          <summary>查看连线</summary>
          <ul className="iui-diagram-links">
            {links.map(({ from, to }, index) => <li key={index}>{from} → {to}</li>)}
          </ul>
        </details>
      )}
    </figure>
  );
}
