import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { UINode } from '@iui/protocol';

const allowedElements = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 'br', 'hr', 'pre', 'code',
  'a', 'img', 'del', 'input', 'section', 'sup',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
];

const components: Components = {
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <>{alt}</>,
  input: ({ type, checked }) => type === 'checkbox'
    ? <input type="checkbox" checked={!!checked} disabled aria-label="任务状态" />
    : null,
  table: ({ children }) => (
    <div className="iui-markdown-table" tabIndex={0} role="region" aria-label="表格滚动区域">
      <table>{children}</table>
    </div>
  ),
};

export function Markdown({ content, density }: Extract<UINode, { type: 'Markdown' }>['props']) {
  return (
    <div className="iui-markdown" data-density={density}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        remarkRehypeOptions={{ footnoteLabel: '脚注' }}
        allowedElements={allowedElements}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
