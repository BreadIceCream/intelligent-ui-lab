import ReactMarkdown from 'react-markdown';
import type { UINode } from '@iui/protocol';

const allowedElements = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 'br', 'hr', 'pre', 'code',
  'a', 'img',
];

export function Markdown({ content, density }: Extract<UINode, { type: 'Markdown' }>['props']) {
  return (
    <div className="iui-markdown" data-density={density}>
      <ReactMarkdown
        allowedElements={allowedElements}
        components={{
          a: ({ children }) => <>{children}</>,
          img: ({ alt }) => <>{alt}</>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
