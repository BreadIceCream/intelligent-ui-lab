import { lazy, Suspense, type ReactElement } from 'react';

// 只在首次遇到重型控件时加载相应模块。单个控件等待期间，同一回答的其他部分仍可用。
function defer<P extends { label: string }>(load: () => Promise<(props: P) => ReactElement>) {
  const View = lazy<(props: P) => ReactElement>(async () => {
    try { return { default: await load() }; }
    catch {
      return { default: ({ label }) => (
        <span role="status" className="iui-text" data-color="secondary">{label}加载失败，请刷新页面。</span>
      ) };
    }
  });
  return function DeferredControl(props: P) {
    return (
      <Suspense fallback={<span className="iui-control-pending" aria-busy="true">{props.label}</span>}>
        <View {...props} />
      </Suspense>
    );
  };
}

const controls = () => import('./advanced-controls');
const layers = () => import('./layers');
export const NumberInput = defer(async () => (await controls()).NumberInput);
export const RangeSlider = defer(async () => (await controls()).RangeSlider);
export const Combobox = defer(async () => (await controls()).Combobox);
export const MultiSelect = defer(async () => (await controls()).MultiSelect);
export const Tabs = defer(async () => (await controls()).Tabs);
export const Tooltip = defer(async () => (await layers()).Tooltip);
export const Dialog = defer(async () => (await layers()).Dialog);
export const Popover = defer(async () => (await layers()).Popover);
