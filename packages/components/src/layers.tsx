import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import type { UINode } from '@iui/protocol';
import { Info, X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useLayerContainer } from './layer-container';
import './foundations.css';

type Props<Type extends UINode['type']> = Extract<UINode, { type: Type }>['props'];
type Container<Type extends UINode['type']> = Props<Type> & { children: ReactNode };

export function Tooltip({ label, content, placement = 'top', radius }: Props<'Tooltip'>) {
  const triggerId = useId();
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const { container, attachTrigger } = useLayerContainer();
  return (
    <TooltipPrimitive.Root open={open} onOpenChange={setOpen} triggerId={triggerId}>
      <TooltipPrimitive.Trigger type="button" id={triggerId} ref={attachTrigger}
        className="iui-layer-trigger iui-tooltip-trigger" aria-describedby={open ? tooltipId : undefined}
        closeOnClick={false} onClick={() => setOpen(true)}>
        <Info size="1em" aria-hidden="true" />
        {label}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal container={container} className="iui-layer-portal" data-iui-layer-scope="">
        <TooltipPrimitive.Positioner className="iui-layer-positioner" positionMethod="fixed"
          side={placement} sideOffset={6} collisionPadding={8}>
          <TooltipPrimitive.Popup className="iui-tooltip-panel" role="tooltip" id={tooltipId} data-radius={radius}>
            {content}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function Popover({ label, title, placement = 'bottom', radius, children }: Container<'Popover'>) {
  const { container, attachTrigger } = useLayerContainer();
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger type="button" ref={attachTrigger} className="iui-layer-trigger">
        {label}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={container} className="iui-layer-portal" data-iui-layer-scope="">
        <PopoverPrimitive.Positioner className="iui-layer-positioner" positionMethod="fixed"
          side={placement} sideOffset={6} collisionPadding={8}>
          <PopoverPrimitive.Popup className="iui-popover-panel" aria-label={title ? undefined : label} data-radius={radius}>
            <div className="iui-layer-heading">
              {title && <PopoverPrimitive.Title className="iui-layer-title">{title}</PopoverPrimitive.Title>}
              <PopoverPrimitive.Close type="button" aria-label="关闭浮层" className="iui-layer-close">
                <X size="1em" aria-hidden="true" />
              </PopoverPrimitive.Close>
            </div>
            <div className="iui-popover-content">{children}</div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function Dialog({ label, title, description, size = 'md', radius, children }: Container<'Dialog'>) {
  const { container, attachTrigger } = useLayerContainer();
  return (
    <DialogPrimitive.Root>
      <DialogPrimitive.Trigger type="button" ref={attachTrigger} className="iui-layer-trigger" data-size={size}>
        {label}
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal container={container} className="iui-layer-portal" data-iui-layer-scope="">
        <DialogPrimitive.Backdrop className="iui-dialog-backdrop" />
        <DialogPrimitive.Viewport className="iui-dialog-viewport">
          <DialogPrimitive.Popup className="iui-dialog-panel" data-size={size} data-radius={radius} aria-modal="true">
            <div className="iui-layer-heading">
              <DialogPrimitive.Title className="iui-layer-title">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Close type="button" aria-label="关闭对话框" className="iui-layer-close">
                <X size="1em" aria-hidden="true" />
              </DialogPrimitive.Close>
            </div>
            <div className="iui-dialog-content">
              {description && <DialogPrimitive.Description className="iui-dialog-description">{description}</DialogPrimitive.Description>}
              {children}
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
