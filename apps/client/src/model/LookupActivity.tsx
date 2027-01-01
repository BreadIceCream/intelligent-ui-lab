import { componentTopics } from '@iui/protocol';
import { BookOpen, ChevronRight } from 'lucide-react';
import { memo, useId, useRef, useState } from 'react';
import './lookup-activity.css';

type Props = { batches: readonly (readonly string[])[]; pending?: boolean };

function TopicList({ components }: { components: readonly string[] }) {
  const names = new Set(components);
  return (
    <dl>
      {Object.entries(componentTopics).map(([topic, members]) => {
        const items = members.filter(member => names.has(member));
        return items.length > 0 && (
          <div key={topic}>
            <dt>{topic}</dt>
            <dd>{items.map(name => <span key={name}>{name}</span>)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

const LookupBatch = memo(function LookupBatch({ components, number }: { components: readonly string[]; number: number }) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  return (
    <div onKeyDown={event => {
      if (event.key !== 'Escape' || !expanded) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      trigger.current?.focus({ preventScroll: true });
    }}>
      <button type="button" ref={trigger} className="lookup-caption" id={`${id}-caption`} aria-expanded={expanded}
        aria-controls={expanded ? id : undefined} onClick={() => setExpanded(open => !open)}>
        <BookOpen size={17} strokeWidth={1.7} aria-hidden="true" />
        <span>第 {number} 批 · 已查阅 {components.length} 个组件</span>
        <ChevronRight className="lookup-chevron" size={14} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {expanded && (
        <div className="lookup-topics" id={id} tabIndex={0} role="region" aria-labelledby={`${id}-caption`}>
          <TopicList components={components} />
        </div>
      )}
    </div>
  );
});

// 每条已确认回执按顺序追加，保留既有摘要的展开状态和焦点。
export const LookupActivity = memo(function LookupActivity({ batches, pending = false }: Props) {
  if (!batches.length && !pending) return null;

  return (
    <div className="lookup-activity" data-testid="model-lookup-activity">
      {batches.map((components, index) => <LookupBatch key={index} number={index + 1} components={components} />)}
      {pending && (
        <span className="lookup-caption" role="status">
          <BookOpen size={17} strokeWidth={1.7} aria-hidden="true" />
          正在查阅组件
        </span>
      )}
    </div>
  );
});
