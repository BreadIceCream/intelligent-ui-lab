import { Fragment, useRef, type UIEvent } from 'react';

const jsonToken = /(?<key>"(?:\\.|[^"\\])*")(?=\s*:)|(?<string>"(?:\\.|[^"\\])*")|(?<value>-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b)/gu;

export function JsonText({ source }: { source: string }) {
  let offset = 0;
  const tokens = Array.from(source.matchAll(jsonToken), (match) => {
    const start = match.index;
    const precedingText = source.slice(offset, start);
    const kind = match.groups?.key ? 'key' : match.groups?.string ? 'string' : 'value';
    offset = start + match[0].length;

    return (
      <Fragment key={start}>
        {precedingText}
        <span className={`json-${kind}`}>{match[0]}</span>
      </Fragment>
    );
  });

  return <>{tokens}{source.slice(offset)}</>;
}

export function SourceEditor({ value, label = '节点树 JSON', onChange }: {
  value: string;
  label?: string;
  onChange: (value: string) => void;
}) {
  const numbers = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLPreElement>(null);

  function syncScroll(event: UIEvent<HTMLTextAreaElement>) {
    const { scrollTop, scrollLeft } = event.currentTarget;
    if (numbers.current) numbers.current.style.transform = `translateY(${-scrollTop}px)`;
    if (highlight.current) {
      highlight.current.style.transform = `translate(${-scrollLeft}px, ${-scrollTop}px)`;
    }
  }

  return (
    <div className="source-editor">
      <div className="source-editor__numbers" aria-hidden="true">
        <div ref={numbers}>
          {value.split('\n').map((_, index) => <div key={index}>{index + 1}</div>)}
        </div>
      </div>
      <div className="source-editor__input">
        <pre className="source-editor__highlight" ref={highlight} aria-hidden="true">
          <JsonText source={value} />{'\n'}
        </pre>
        <textarea
          aria-label={label}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          wrap="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onScroll={syncScroll}
        />
      </div>
    </div>
  );
}
