import { Badge, Stack } from '@iui/components';
import { validateProgram, type Diagnostic, type UIEvent, type UINode } from '@iui/protocol';
import { prepareTree, TreeRenderer } from '@iui/renderer-react';
import {
  Activity,
  Check,
  ChevronRight,
  CodeXml,
  Moon,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Sun,
  TriangleAlert,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import { useSettings } from '../settings/context';
import { coffeeFestivalSample, defaultSample, evaluationSample, SampleDirectory, type Sample } from './SampleDirectory';
import { JsonText, SourceEditor } from './SourceEditor';
import { useProgramPreview } from './useProgramPreview';
import './preview-examples.css';

const defaultSource = JSON.stringify(defaultSample.tree, null, 2);
const evaluationSource = JSON.stringify(evaluationSample.program, null, 2);
const coffeeFestivalSource = JSON.stringify(coffeeFestivalSample.program, null, 2);
const ReplayPage = lazy(async () => ({ default: (await import('../runtime/ReplayPage')).ReplayPage }));
const StreamReplayPage = lazy(async () => ({ default: (await import('../stream/StreamReplayPage')).StreamReplayPage }));
const ModelPage = lazy(async () => ({ default: (await import('../model/ModelPage')).ModelPage }));
const labPages = {
  '#runtime': ReplayPage,
  '#stream': StreamReplayPage,
  '#model': ModelPage,
};
type Route = keyof typeof labPages | '#components' | '#lab' | '#coffee-festival';
const drawerQuery = '(width < 48rem)';

function readRoute(hash = window.location.hash): Route {
  if (!hash) return '#model';
  if (hash === '#lab' || hash === '#coffee-festival') return hash;
  return Object.hasOwn(labPages, hash) ? hash as keyof typeof labPages : '#components';
}
type Theme = 'light' | 'dark';
const presets = { default: '默认', custom: '自定义' } as const;
type Preset = keyof typeof presets;

interface Selection {
  sample: Sample;
  preset: Preset;
}

interface PendingSelection {
  selection: Selection;
  action: 'switch' | 'restore';
}

interface Session {
  tree: UINode | null;
  previewRevision: number;
  appliedSource: string | null;
  error: { diagnostic: Diagnostic; source: string } | null;
  latestEvent: UIEvent | null;
  eventCount: number;
}

const emptySession: Session = {
  tree: null,
  previewRevision: 0,
  appliedSource: null,
  error: null,
  latestEvent: null,
  eventCount: 0,
};

function parseSource(source: string): { ok: true; data: unknown } | { ok: false; error: Diagnostic } {
  try {
    return { ok: true, data: JSON.parse(source) };
  } catch (error) {
    const details = error instanceof Error ? error.message : '';
    return { ok: false, error: { path: '$', message: `JSON 格式无效。${details}` } };
  }
}

function readSource(source: string, session = emptySession): Session {
  const parsed = parseSource(source);
  const result = parsed.ok ? prepareTree(parsed.data) : parsed;
  if (result.ok) {
    return {
      ...emptySession,
      tree: result.tree,
      appliedSource: source,
      previewRevision: session.previewRevision + 1,
    };
  }

  return { ...session, error: { diagnostic: result.error, source } };
}

function updateControl(node: UINode, event: Exclude<UIEvent, { type: 'click' }>): UINode {
  if (node.id !== event.nodeId) {
    return node.children ? { ...node, children: node.children.map((child) => updateControl(child, event)) } : node;
  }

  switch (event.type) {
    case 'change':
      return node.type === 'Slider' || node.type === 'Stepper' || node.type === 'NumberInput'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'input':
      return node.type === 'Input' || node.type === 'Textarea' || node.type === 'DatePicker'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'check':
      return node.type === 'Checkbox' || node.type === 'Switch'
        ? { ...node, props: { ...node.props, checked: event.value } }
        : node;
    case 'select':
      return node.type === 'Select' || node.type === 'RadioGroup' || node.type === 'SegmentedControl' ||
        node.type === 'Combobox' || node.type === 'Tabs'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'range':
      return node.type === 'RangeSlider'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'multiSelect':
      return node.type === 'MultiSelect'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
  }
}

function StaticPreview({ tree, onEvent, showSampleContext }: {
  tree: UINode; onEvent: (event: UIEvent) => void; showSampleContext: boolean;
}) {
  const preview = <TreeRenderer tree={tree} onEvent={onEvent} />;
  if (!showSampleContext) return preview;
  if (tree.type === 'AspectRatio') return <div className="preview__ratio-example">{preview}</div>;
  if (tree.type !== 'Spacer') return preview;
  return (
    <Stack direction={tree.props.orientation === 'horizontal' ? 'row' : 'column'} gap="none" align="start" wrap>
      <Badge tone="info" content="称粉" />
      {preview}
      <Badge tone="success" content="润湿滤纸" />
    </Stack>
  );
}

function useThemeToggle() {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
  );
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-color-scheme: dark)');
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    preference?.addEventListener('change', update);
    return () => preference?.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (theme === null) return;
    const { dataset } = document.documentElement;
    const previous = dataset.theme;
    dataset.theme = theme;
    return () => {
      if (previous === undefined) delete dataset.theme;
      else dataset.theme = previous;
    };
  }, [theme]);

  const isDark = theme === 'dark' || (theme === null && systemDark);
  const title = isDark ? '切换浅色主题' : '切换深色主题';
  const Icon = isDark ? Sun : Moon;

  return (
    <button
      className="catalog__entry catalog__theme"
      type="button"
      aria-label={title}
      title={title}
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

function useSampleWorkspace(initialSample: Sample, initialSource: string, active = false) {
  const [selection, setSelection] = useState<Selection>({ sample: initialSample, preset: 'default' });
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [{ draft, revision }, setEditor] = useState({ draft: initialSource, revision: 0 });
  const [session, setSession] = useState(() => initialSample.program ? emptySession : readSource(initialSource));
  const started = useRef(false);
  const programPreview = useProgramPreview();
  const { sample } = selection;
  const hasDraft = draft !== (session.appliedSource ?? initialSource);

  function applySource(source: string, isProgram = sample.program !== undefined) {
    setPending(null);
    if (!isProgram) {
      programPreview.clear();
      setSession((current) => readSource(source, current));
      return;
    }

    const parsed = parseSource(source);
    const checked = parsed.ok ? validateProgram(parsed.data) : parsed;
    if (!checked.ok) {
      programPreview.cancel();
      setSession((current) => ({ ...current, error: { diagnostic: checked.error, source } }));
      return;
    }
    void programPreview.run(checked.program, (result) => {
      setSession((current) => result.ok
        ? { ...emptySession, appliedSource: source, previewRevision: current.previewRevision + 1 }
        : { ...current, error: { diagnostic: result.diagnostic, source } });
    });
  }

  useEffect(() => {
    if (!active || !initialSample.program || started.current) return;
    let cancelled = false;
    // 等待首次挂载稳定后再启动 Worker，以免 StrictMode 重放时重复初始化。
    queueMicrotask(() => {
      if (cancelled) return;
      started.current = true;
      applySource(initialSource, true);
    });
    return () => { cancelled = true; };
  }, [active, initialSample, initialSource]);

  function loadPreset(next: Selection) {
    const content = next.sample.program ?? (next.preset === 'custom' ? next.sample.customTree ?? next.sample.tree : next.sample.tree);
    const source = JSON.stringify(content, null, 2);
    setSelection(next);
    setEditor((current) => ({ draft: source, revision: current.revision + 1 }));
    if (next.sample.program) {
      programPreview.clear();
      setSession((current) => ({ ...emptySession, appliedSource: source, previewRevision: current.previewRevision + 1 }));
    }
    applySource(source, next.sample.program !== undefined);
  }

  function requestPreset(next: Selection, action: PendingSelection['action'] = 'switch') {
    if (hasDraft) {
      setPending({ selection: next, action });
      return;
    }
    loadPreset(next);
  }

  function receiveEvent(event: UIEvent) {
    setSession((current) => ({
      ...current,
      tree: current.tree && event.type !== 'click' ? updateControl(current.tree, event) : current.tree,
      latestEvent: event,
      eventCount: current.eventCount + 1,
    }));
  }

  return {
    selection, pending, setPending, draft, revision, setEditor, session, programPreview,
    hasDraft, applySource, loadPreset, requestPreset, receiveEvent,
  };
}

export function Playground({ initialSource = defaultSource }: { initialSource?: string }) {
  const themeToggle = useThemeToggle();
  const { openSettings } = useSettings();
  const [route, setRoute] = useState(() => readRoute());
  const [modelVisited, setModelVisited] = useState(route === '#model');
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(drawerQuery).matches ?? false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopCatalog, setDesktopCatalog] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const catalogOpen = narrow ? drawerOpen : desktopCatalog;
  useEffect(() => {
    function navigate() {
      const next = readRoute();
      if (next === '#model') setModelVisited(true);
      setRoute(next);
      setDrawerOpen(false);
      window.scrollTo({ top: 0 });
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  useEffect(() => {
    const query = window.matchMedia?.(drawerQuery);
    function update(event: MediaQueryListEvent) {
      setNarrow(event.matches);
      setDrawerOpen(false);
      if (event.matches && document.activeElement?.closest('#component-directory')) {
        catalogToggle.current?.focus({ preventScroll: true });
      }
    }
    query?.addEventListener('change', update);
    return () => query?.removeEventListener('change', update);
  }, []);

  const visualLab = route === '#lab' || route === '#coffee-festival';
  const components = useSampleWorkspace(defaultSample, initialSource);
  const evaluation = useSampleWorkspace(evaluationSample, evaluationSource, route === '#lab');
  const coffeeFestival = useSampleWorkspace(coffeeFestivalSample, coffeeFestivalSource, route === '#coffee-festival');
  const { selection, pending, setPending, draft, revision, setEditor, session, programPreview,
    hasDraft, applySource, loadPreset, requestPreset, receiveEvent } = route === '#coffee-festival' ? coffeeFestival
      : route === '#lab' ? evaluation : components;
  const catalogToggle = useRef<HTMLButtonElement>(null);
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const focusAfterNavigation = useRef(false);
  const discardNotice = useRef<HTMLDivElement>(null);

  const { sample, preset } = selection;
  const { tree, previewRevision, error } = session;
  const latestEvent = programPreview.snapshot?.lastEvent ?? session.latestEvent;
  const eventCount = programPreview.snapshot?.eventCount ?? session.eventCount;
  const sourceLabel = sample.program ? '程序快照 JSON' : '节点树 JSON';

  useLayoutEffect(() => {
    if (!focusAfterNavigation.current) return;
    focusAfterNavigation.current = false;
    catalogToggle.current?.focus({ preventScroll: true });
  }, [route]);

  useEffect(() => {
    if (!pending) return;
    discardNotice.current?.scrollIntoView?.({ block: 'nearest' });
    discardNotice.current?.focus({ preventScroll: true });
  }, [pending]);

  function setCatalogOpen(open: boolean) {
    if (narrow) setDrawerOpen(open);
    else setDesktopCatalog(open);
  }

  function closeCatalog() {
    setCatalogOpen(false);
    catalogToggle.current?.focus({ preventScroll: true });
  }

  function selectFromDirectory(next: Sample) {
    if (narrow) closeCatalog();
    if (route === '#components') {
      if (narrow) window.scrollTo({ top: 0 });
    } else {
      focusAfterNavigation.current = true;
      window.location.hash = '#components';
      setRoute('#components');
    }
    components.requestPreset({ sample: next, preset: 'default' });
  }

  function followDirectoryLink(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const next = readRoute(event.currentTarget.hash);
    if (next !== route) focusAfterNavigation.current = true;
    if (narrow) closeCatalog();
  }

  const label = catalogOpen ? '收起组件目录' : '打开组件目录';
  const directoryToggle = (
    <button className="toolbar-button catalog-toggle" type="button" ref={catalogToggle}
      aria-label={label} title={label} aria-controls="component-directory" aria-expanded={catalogOpen}
      onClick={() => catalogOpen ? closeCatalog() : setCatalogOpen(true)}>
      <PanelLeft size={20} strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
  const directory = (
    <SampleDirectory sample={sample} route={route} open={catalogOpen} themeToggle={themeToggle}
      onSelect={selectFromDirectory} onNavigate={followDirectoryLink} onClose={closeCatalog} onSettings={openSettings} />
  );
  const drawer = narrow && catalogOpen;
  function dismissDrawer(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (drawer) {
      event.preventDefault();
      closeCatalog();
    } else if (!LabPage && inspecting) {
      event.preventDefault();
      setInspecting(false);
      inspectorToggle.current?.focus({ preventScroll: true });
    }
  }
  const scrim = drawer && (
    <div className="catalog-scrim" aria-hidden="true" onClick={closeCatalog} />
  );
  const LabPage = route === '#components' || visualLab ? undefined : labPages[route];
  const pendingAction = pending?.action === 'restore' ? '还原' : '切换';
  const inspectorCoversPreview = narrow && inspecting;
  const notice = pending && (
    <div
      className="preset-notice"
      role="group"
      aria-label={`确认${pendingAction}样本`}
      aria-describedby="preset-notice-text"
      tabIndex={-1}
      ref={discardNotice}
    >
      <p id="preset-notice-text">有未应用的 JSON 修改，{pendingAction}样本会丢弃草稿。</p>
      <div className="preset-notice__actions">
        <button className="restore-button" type="button" onClick={() => setPending(null)}>取消</button>
        <button className="apply-button" type="button" onClick={() => loadPreset(pending.selection)}>
          放弃草稿并{pendingAction}
        </button>
      </div>
    </div>
  );
  const diagnostic = error && (
    <div className="diagnostic" role="alert">
      <TriangleAlert size={18} strokeWidth={1.75} aria-hidden="true" />
      <div>
        <strong>{draft === error.source ? `${sample.program ? '程序快照' : '节点树'}无法应用` : '上次提交失败'}</strong>
        <p>{error.diagnostic.message}</p>
        <code>{error.diagnostic.path}</code>
        {error.diagnostic.nodeId && <code>{error.diagnostic.nodeId}</code>}
        {(tree ?? programPreview.snapshot?.tree) && <p>保留上次有效预览。</p>}
      </div>
    </div>
  );

  return (
    <div className={LabPage ? 'runtime-shell' : 'lab'} data-catalog-open={catalogOpen} onKeyDown={dismissDrawer}>
      {directoryToggle}
      {directory}
      {scrim}
      <header className={LabPage ? 'runtime-bar' : 'lab-bar'} inert={drawer}>
        {LabPage ? <div className="toolbar__actions"><div id="runtime-toolbar-actions" ref={setToolbar} /></div> : (
          <div className="toolbar">
            <div className="breadcrumb">
              <span>{sample.category}</span>
              <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
              <h1>{sample.label}</h1>
            </div>
            <div className="toolbar__actions">
              <button
                ref={inspectorToggle}
                className="toolbar-button inspector-toggle"
                type="button"
                aria-label={inspecting ? '收起检查器' : '打开检查器'}
                title={inspecting ? '收起检查器' : '打开检查器'}
                aria-controls="inspector"
                aria-expanded={inspecting}
                onClick={() => setInspecting(!inspecting)}
              >
                <PanelRight size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>检查器</span>
              </button>
            </div>
          </div>
        )}
      </header>
      {modelVisited && (
        <div className={route === '#model' ? 'runtime-content' : undefined} hidden={route !== '#model'} inert={drawer || route !== '#model'}>
          <Suspense fallback={<p role="status" className="runtime-loading">正在加载…</p>}>
            <ModelPage visible={route === '#model'} toolbar={toolbar} />
          </Suspense>
        </div>
      )}
      {route === '#model' ? null : LabPage ? (
        <div className="runtime-content" inert={drawer}>
          <Suspense fallback={<p role="status" className="runtime-loading">正在加载…</p>}>
            <LabPage />
          </Suspense>
        </div>
      ) : (
        <main className={visualLab ? 'workspace visual-lab' : 'workspace'} data-inspecting={inspecting} inert={drawer}>
          <section className="preview" aria-label="预览" inert={inspectorCoversPreview}>
            {!inspecting && diagnostic}
            {sample.intro && (
              <header className="preview__intro">
                {tree?.type === sample.id && (
                  <div className="preview__copy">
                    <h2>{sample.intro.title}</h2>
                    <p>{sample.intro.description}</p>
                  </div>
                )}
                <div className="preset-switch" role="group" aria-label="样本外观">
                  {(Object.keys(presets) as Preset[]).map((option) => (
                    <button
                      type="button"
                      key={option}
                      aria-pressed={preset === option}
                      onClick={() => {
                        if (preset !== option) requestPreset({ sample, preset: option });
                      }}
                    >
                      {presets[option]}
                    </button>
                  ))}
                </div>
              </header>
            )}
            {!inspectorCoversPreview && notice}
            {tree && (
              <div className="preview__document" data-testid="tree-preview">
                <StaticPreview key={`${sample.id}:${previewRevision}`} tree={tree} onEvent={receiveEvent} showSampleContext={tree.type === sample.id} />
              </div>
            )}
            {programPreview.controller && (
              <div className="preview__document" data-testid="tree-preview">
                <RuntimeTree key={`${sample.id}:${previewRevision}`} controller={programPreview.controller} />
              </div>
            )}
            {programPreview.snapshot?.diagnostic && <p role="alert">{programPreview.snapshot.diagnostic.message}</p>}
            <div className="preview__feedback" role="status">
              {programPreview.loading ? '正在运行实验…' : latestEvent?.type === 'click' && (
                <><Check size={16} strokeWidth={1.75} aria-hidden="true" />已触发点击事件（第 {eventCount} 次）</>
              )}
            </div>
          </section>

          <aside className="inspector" id="inspector" aria-label="检查器" data-open={inspecting} aria-hidden={!inspecting} inert={!inspecting}>
            <section className="source-panel" aria-labelledby="source-heading">
              <div className="inspector__heading">
                <h2 id="source-heading"><CodeXml size={16} strokeWidth={1.75} aria-hidden="true" />{sourceLabel}</h2>
                {hasDraft && <span className="source-status">未应用</span>}
              </div>
              <SourceEditor
                key={`${sample.id}:${revision}`}
                value={draft}
                label={sourceLabel}
                onChange={(source) => setEditor((current) => ({ ...current, draft: source }))}
              />
              {inspectorCoversPreview && notice}
              {inspecting && diagnostic}
              <div className="source-panel__actions">
                <button className="restore-button" type="button" onClick={() => requestPreset(selection, 'restore')}>
                  <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
                  还原样本
                </button>
                <button className="apply-button" type="button" onClick={() => applySource(draft)}>
                  应用到预览
                </button>
              </div>
            </section>

            <section className="event-panel" aria-labelledby="event-heading">
              <div className="inspector__heading">
                <h2 id="event-heading"><Activity size={16} strokeWidth={1.75} aria-hidden="true" />最近一次事件</h2>
                <span className="event-panel__count">共 <span data-testid="event-count">{eventCount}</span> 次</span>
              </div>
              <div className="event-panel__value" aria-live="polite">
                {latestEvent ? (
                  <pre data-testid="latest-event"><JsonText source={JSON.stringify(latestEvent, null, 2)} /></pre>
                ) : (
                  <p>操作预览中的控件以查看事件。</p>
                )}
              </div>
            </section>
          </aside>
        </main>
      )}
    </div>
  );
}
