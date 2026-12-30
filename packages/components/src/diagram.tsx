import type { UINode } from '@iui/protocol';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import './diagram.css';

type DiagramProps = Omit<Extract<UINode, { type: 'Diagram' }>['props'], 'levels' | 'edges'> & {
  levels: readonly (readonly string[])[];
  edges: readonly (readonly string[])[];
};

type DiagramPath = { key: string; d: string };

export function Diagram({ label, levels, edges, tone, gap, radius, defaultOpen }: DiagramProps) {
  const titleId = useId();
  const diagramId = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<DiagramPath[]>([]);
  const [scrollable, setScrollable] = useState(false);
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(defaultOpen ?? false);
  const { connections, gutter } = useMemo(() => {
    const levelByNode = new Map(levels.flatMap((nodes, level) => nodes.map((name) => [name, level] as const)));
    let lanes = 0;
    const connections = edges.flatMap(([from, to], index) => {
      const sourceLevel = levelByNode.get(from);
      const targetLevel = levelByNode.get(to);
      if (sourceLevel === undefined || targetLevel === undefined || sourceLevel >= targetLevel) return [];
      const lane = targetLevel - sourceLevel > 1 ? lanes++ : undefined;
      return [{ from, to, key: JSON.stringify([from, to, index]), lane }];
    });
    return { connections, gutter: lanes * 8 };
  }, [levels, edges]);
  const activeConnection = connections.find(({ key }) => key === hovered)
    ?? connections.find(({ key }) => key === focused)
    ?? connections.find(({ key }) => key === selected);
  const activePath = paths.find(({ key }) => key === activeConnection?.key);
  const orderedPaths = activePath ? [...paths.filter(({ key }) => key !== activePath.key), activePath] : paths;
  const columns = levels.reduce((count, nodes) => Math.max(count, nodes.length), 0);

  useEffect(() => {
    const keys = new Set(connections.map(({ key }) => key));
    const retain = (key?: string) => key !== undefined && keys.has(key) ? key : undefined;
    setHovered(retain);
    setFocused(retain);
    setSelected(retain);
  }, [connections]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const viewport = canvas?.parentElement;
    if (!canvas || !viewport) return;
    const nodes = Array.from(canvas.querySelectorAll<HTMLElement>('[data-node-name]'));
    const nodeElements = new Map(nodes.map((node) => [node.dataset.nodeName, node]));

    function drawEdges() {
      if (!canvas || !viewport) return;
      const bounds = canvas.getBoundingClientRect();
      setScrollable(viewport.scrollWidth > viewport.clientWidth);
      const positions = new Map(Array.from(nodeElements, ([name, node]) => {
        const rect = node.getBoundingClientRect();
        return [name, {
          x: rect.left + rect.width / 2 - bounds.left,
          top: rect.top - bounds.top,
          bottom: rect.bottom - bounds.top,
        }];
      }));
      const nextPaths = connections.flatMap(({ from, to, key, lane }) => {
        const source = positions.get(from);
        const target = positions.get(to);
        if (!source || !target) return [];
        const start = `M ${source.x} ${source.bottom}`;
        const end = target.top - 3;
        const bend = lane === undefined
          ? `V ${(source.bottom + target.top) / 2}`
          : `v 8 H ${bounds.width - gutter + lane * 8 + 4} V ${target.top - 10}`;
        return [{ key, d: `${start} ${bend} H ${target.x} V ${end} m -3 -4 l 3 4 3 -4` }];
      });
      setPaths((previous) => previous.length === nextPaths.length && previous.every(({ key, d }, index) =>
        key === nextPaths[index].key && d === nextPaths[index].d)
        ? previous : nextPaths);
    }

    drawEdges();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(drawEdges);
    observer.observe(viewport);
    observer.observe(canvas);
    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  }, [connections, gutter, gap]);

  return (
    <figure className="iui-chart iui-diagram" aria-labelledby={titleId} data-tone={tone} data-gap={gap}>
      <figcaption id={titleId}>{label}</figcaption>
      {columns === 0 ? <p className="iui-chart-empty">暂无节点</p> : (
        <div id={diagramId} className="iui-diagram-viewport" role="region" aria-labelledby={titleId} tabIndex={scrollable ? 0 : undefined}>
          <div
            className="iui-diagram-canvas"
            ref={canvasRef}
            style={{
              '--iui-diagram-columns': columns,
              '--iui-diagram-gutter': `${gutter}px`,
            } as CSSProperties}
          >
            <svg className="iui-diagram-edges" aria-hidden="true" focusable="false">
              {orderedPaths.map(({ key, d }) => (
                <path className="iui-diagram-edge" key={key} d={d} data-active={key === activeConnection?.key || undefined} />
              ))}
            </svg>
            {levels.map((nodes, level) => (
              <div className="iui-diagram-level" key={level}>
                {nodes.map((name) => (
                  <div
                    className="iui-diagram-node"
                    data-node-name={name}
                    data-endpoint={name === activeConnection?.from ? 'source' : name === activeConnection?.to ? 'target' : undefined}
                    data-radius={radius}
                    key={name}
                  >{name}</div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {connections.length > 0 && (
        <details className="iui-chart-details" open={detailsOpen} onToggle={(event) => {
          const open = event.currentTarget.open;
          setDetailsOpen(open);
          if (open) return;
          setHovered(undefined);
          setFocused(undefined);
          setSelected(undefined);
        }}>
          <summary><span>查看连线</span><span className="iui-chart-count">{connections.length}</span></summary>
          <div className="iui-diagram-link-labels" aria-hidden="true"><span>起点</span><span>终点</span></div>
          <ul className="iui-diagram-links" role="list">
            {connections.map(({ from, to, key }) => (
              <li key={key}>
                <button
                  type="button"
                  className="iui-diagram-link"
                  aria-controls={diagramId}
                  aria-label={`在图中标记 ${from} → ${to}`}
                  aria-pressed={selected === key}
                  data-active={activeConnection?.key === key || undefined}
                  onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(key); }}
                  onPointerLeave={() => setHovered(undefined)}
                  onFocus={() => setFocused(key)}
                  onBlur={() => setFocused(undefined)}
                  onClick={(event) => {
                    if (event.detail > 0) setFocused(undefined);
                    setSelected((previous) => previous === key ? undefined : key);
                  }}
                >
                  <span>{from}</span>
                  <span className="iui-diagram-direction" aria-hidden="true"> → </span>
                  <span>{to}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </figure>
  );
}
