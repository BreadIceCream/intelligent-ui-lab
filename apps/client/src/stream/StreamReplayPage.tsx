import { Select } from '@iui/components';
import type { ReplayRequest, StreamMessage } from '@iui/protocol';
import { ArrowRight, Play, RotateCcw, Square } from 'lucide-react';
import { useState } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { useAnswerStream, type AnswerPhase } from './use-answer-stream';
import './stream.css';

const scenarios = {
  温度换算: 'temperature',
  输入框更新: 'input',
  错误与修复: 'repair',
  中途断流: 'interrupt',
} satisfies Record<string, ReplayRequest['scenario']>;
const scenarioOptions = Object.keys(scenarios);

const modes = {
  按阶段: 'unit',
  单字符: 'character',
  固定随机块: 'random',
  逐字节: 'byte',
} satisfies Record<string, ReplayRequest['mode']>;
const modeOptions = Object.keys(modes);

const statusLabels: Record<AnswerPhase, string> = {
  idle: '等待开始',
  running: '正在接收',
  paused: '已暂停',
  complete: '已完成',
  partial: '部分完成',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '回放失败',
};

const messageLabels: Record<Exclude<StreamMessage['type'], 'markdown.delta'>, string> = {
  'model.delta': '模型原文',
  'repair.records': '修复记录',
  'repair.status': '修复状态',
  'repair.decision': '修复决策',
  'repair.baseline': '独立程序',
  'answer.start': '开始生成',
  'program.snapshot': '程序快照',
  diagnostic: '编译诊断',
  'answer.paused': '暂停生成',
  'answer.complete': '生成完成',
  'answer.error': '生成失败',
};

const resultLabels = { committed: '已应用', ignored: '已忽略', rejected: '未应用' };

export function StreamReplayPage() {
  const [scenario, setScenario] = useState<keyof typeof scenarios>('温度换算');
  const [mode, setMode] = useState<keyof typeof modes>('按阶段');
  const replay = useAnswerStream<ReplayRequest>({
    url: '/api/replay',
    resumeUrl: '/api/resume',
    unavailableMessage: '服务器未能开始回放。',
    interruptedMessage: '连接在回放完成前中断。',
  });
  const { phase, controller, version, entries, error } = replay;
  const live = phase === 'running' || phase === 'paused';
  const waiting = phase === 'running';
  const ActionIcon = phase === 'idle' ? Play : live ? ArrowRight : RotateCcw;

  return (
    <main className="stream-page">
      <header className="stream-intro">
        <h1>流式回放</h1>
        <p>观看回答逐步生成，在暂停时操作控件，继续查看后续结果。</p>
      </header>

      <div className="stream-toolbar">
        <div className="stream-settings">
          <Select label="场景" value={scenario} options={scenarioOptions} size="sm" disabled={live}
            onChange={(value) => setScenario(value as keyof typeof scenarios)} />
          <Select label="切分方式" value={mode} options={modeOptions} size="sm" disabled={live}
            onChange={(value) => setMode(value as keyof typeof modes)} />
        </div>
        <div className="stream-actions">
          <button
            className="stream-button stream-button--primary"
            type="button"
            aria-disabled={waiting || undefined}
            onMouseDown={(event) => { if (phase === 'paused') event.preventDefault(); }}
            onClick={() => {
              if (phase === 'paused') void replay.resume();
              else if (!live) replay.start({ scenario: scenarios[scenario], mode: modes[mode] });
            }}
          >
            <ActionIcon size={16} aria-hidden="true" />
            {phase === 'idle' ? '开始回放' : live ? '继续' : '重新开始'}
          </button>
          {live && (
            <button className="stream-button" type="button" onClick={replay.cancel}>
              <Square size={14} aria-hidden="true" />取消
            </button>
          )}
        </div>
      </div>

      <div className="stream-workbench">
        <section className="stream-answer" aria-labelledby="stream-answer-heading">
          <div className="stream-section-head">
            <h2 id="stream-answer-heading">回答</h2>
            <p className="stream-status" data-testid="stream-status" data-phase={phase} role="status">
              {statusLabels[phase]}
            </p>
          </div>
          {error && <p className="stream-error" role="alert">{error}</p>}
          <div className="stream-preview" data-testid="stream-preview">
            {controller && <RuntimeTree key={controller.answerId} controller={controller} />}
            {version === 0 && <p className="stream-empty">{live ? '等待第一个程序版本…' : '开始回放后，回答会显示在这里。'}</p>}
          </div>
        </section>

        <aside className="stream-observations" aria-labelledby="stream-messages-heading">
          <div className="stream-section-head">
            <h2 id="stream-messages-heading">流消息</h2>
            {version > 0 && <span className="stream-version" data-testid="stream-version" aria-label={`当前版本 V${version}`}>V{version}</span>}
          </div>
          {entries.length === 0 ? (
            <p className="stream-empty">等待服务端消息。</p>
          ) : (
            <ol className="stream-messages" aria-label="流消息">
              {entries.map(({ type, version, result, detail, diagnostic }, index) => (
                <li key={index} data-message-type={type} data-version={version} data-result={result}>
                  <div className="stream-message-head">
                    <span>{messageLabels[type]}{version === undefined ? '' : ` V${version}`}</span>
                    {result && <span className="stream-result">{resultLabels[result]}</span>}
                  </div>
                  {diagnostic && (
                    <p data-testid="stream-diagnostic" role="alert">
                      {diagnostic.stage} · 第 {diagnostic.line} 行
                      {diagnostic.column === undefined ? '' : `第 ${diagnostic.column} 列`}：{diagnostic.message}
                    </p>
                  )}
                  {detail && <p>{detail}</p>}
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </main>
  );
}
