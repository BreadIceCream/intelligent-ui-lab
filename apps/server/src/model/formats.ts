import { componentTopics, componentTypes, type ModelProtocol } from '@iui/protocol';
import type OpenAI from 'openai';

const blockKinds = ['md', 'js', 'jsx'] as const;

export type OutputBlock = {
  kind: typeof blockKinds[number];
  body: string;
};

export const renderToolName = 'render_ui';
export const lookupToolName = 'get_component_docs';
const lookupTargets = [...componentTypes, ...Object.keys(componentTopics)];

// Keep the anchors and free text in the same terminal so the greedy lexer
// can't consume the closing marker. The body allows isolated @ characters.
const grammar = String.raw`start: BLOCK+
BLOCK: /@@(md|js|jsx)\n(?:@|(?:[^@]|@[^@])+@?)\n@@end\n/`;

type FormatOptions = Pick<
  OpenAI.Responses.ResponseCreateParamsStreaming,
  'tools' | 'tool_choice' | 'parallel_tool_calls' | 'text'
>;

export function requestFormat(protocol: ModelProtocol): FormatOptions {
  switch (protocol) {
    case 'cfg':
      return {
        tools: [{
          type: 'custom',
          name: renderToolName,
          description: 'Render an ordered answer as Markdown, JavaScript and JSX blocks.',
          format: { type: 'grammar', syntax: 'lark', definition: grammar },
        }],
        tool_choice: { type: 'custom', name: renderToolName },
        parallel_tool_calls: false,
      };
    case 'json':
      return {
        text: {
          format: {
            type: 'json_schema',
            name: 'ui_blocks',
            strict: true,
            schema: {
              type: 'object',
              required: ['blocks'],
              additionalProperties: false,
              properties: {
                blocks: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    anyOf: blockKinds.map(kind => ({
                      type: 'object',
                      required: [kind],
                      additionalProperties: false,
                      properties: { [kind]: { type: 'string', minLength: 1 } },
                    })),
                  },
                },
              },
            },
          },
        },
      };
    case 'legacy':
      return {};
  }
}

export function generationFormat(protocol: ModelProtocol, allowLookup = true): FormatOptions {
  const final = requestFormat(protocol);
  if (!allowLookup) return final;
  return {
    ...final,
    tools: [{
      type: 'function',
      name: lookupToolName,
      description: '查阅组件详表。targets 可混用准确的组件名和功能小组名。返回首次查阅的字段与用例，已读组件只返回名称。',
      strict: true,
      parameters: {
        type: 'object', additionalProperties: false, required: ['targets'],
        properties: {
          targets: { type: 'array', minItems: 1, maxItems: lookupTargets.length, items: { type: 'string', enum: lookupTargets } },
        },
      },
    }, ...(final.tools ?? [])],
    tool_choice: protocol === 'cfg' ? 'required' : 'auto',
    parallel_tool_calls: false,
  };
}

export function encodeCfgBlock({ kind, body }: OutputBlock): string {
  return `@@${kind}\n${body}\n@@end\n`;
}

export function encodeJsonBlock({ kind, body }: OutputBlock): string {
  return JSON.stringify({ [kind]: body });
}

export function encodeExample(protocol: ModelProtocol, blocks: OutputBlock[]): string {
  switch (protocol) {
    case 'cfg': return blocks.map(encodeCfgBlock).join('');
    case 'json': return `{"blocks":[${blocks.map(encodeJsonBlock).join(',')}]}`;
    case 'legacy':
      return blocks.map(({ kind, body }) => kind === 'js' ? `\`\`\`js live\n${body}\n\`\`\`` : body).join('\n');
  }
}
