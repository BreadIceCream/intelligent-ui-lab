import { componentTopics } from '@iui/protocol';
import { BookOpen, ChevronRight } from 'lucide-react';
import { memo, useId, useRef, useState } from 'react';
import './lookup-activity.css';

type Props = { components: readonly string[]; pending?: boolean };

function TopicList({ components }: Props) {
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

// 只依赖已经确认的公开组件名。正文增量、用户操作和检查器开合均不重建活动行。
export const LookupActivity = memo(function LookupActivity({ components, pending = false }: Props) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  if (!pending && !components.length) return null;

  const caption = (
    <>
      <BookOpen size={17} strokeWidth={1.7} aria-hidden="true" />
      <span className={pending ? 'lookup-pending' : undefined}>
        {pending ? '正在查阅组件' : `已查阅 ${components.length} 个组件`}
      </span>
    </>
  );
  return (
    <div className="lookup-activity" data-testid="model-lookup-activity" onKeyDown={event => {
      if (event.key !== 'Escape' || !expanded) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      trigger.current?.focus({ preventScroll: true });
    }}>
      <div aria-live="polite" aria-atomic="true">
        {components.length > 0 ? (
          <button type="button" ref={trigger} className="lookup-caption" aria-expanded={expanded}
            aria-controls={expanded ? id : undefined} onClick={() => setExpanded(open => !open)}>
            {caption}
            <ChevronRight className="lookup-chevron" size={14} strokeWidth={1.8} aria-hidden="true" />
          </button>
        ) : <span className="lookup-caption">{caption}</span>}
      </div>
      {expanded && (
        <div className="lookup-topics" id={id} tabIndex={0} role="region" aria-label="已查阅的组件">
          <TopicList components={components} />
        </div>
      )}
    </div>
  );
});
